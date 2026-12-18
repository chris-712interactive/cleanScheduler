import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { findCustomerByEmail } from '@/lib/booking/confirmInstantBooking';
import {
  amountDueForBooking,
  arrivalPriceDecision,
  largerHomeSqft,
  propertySizeMismatch,
  requiresFirstVisitApproval,
  type HomeSize,
} from '@/lib/booking/bookingSafeguards';
import type { InstantPricingMethod } from '@/lib/booking/priceInstantOffer';
import { prepareProofOrBookingPhoto } from '@/lib/images/prepareUploadedImage';
import { PROOF_PHOTO_MAX_BYTES } from '@/lib/visits/proofPhotoLimits';
import type { Database } from '@/lib/supabase/database.types';

type Admin = SupabaseClient<Database>;

const PHOTO_BUCKET = 'visit_proof_photos';

export async function customerIsRepeat(
  admin: Admin,
  tenantId: string,
  email: string,
): Promise<boolean> {
  const normalized = email.trim().toLowerCase();
  const { count } = await admin
    .from('tenant_instant_bookings')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId)
    .eq('customer_email', normalized)
    .eq('status', 'confirmed');
  if ((count ?? 0) > 0) return true;
  const customerId = await findCustomerByEmail(admin, tenantId, normalized);
  if (!customerId) return false;
  const { count: visits } = await admin
    .from('tenant_scheduled_visits')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId)
    .eq('customer_id', customerId)
    .neq('status', 'cancelled');
  return (visits ?? 0) > 0;
}

export async function loadCachedPropertyRecord(
  admin: Admin,
  tenantId: string,
  addressKey: string,
): Promise<(HomeSize & { fetchedAt: string | null }) | null> {
  const { data } = await admin
    .from('tenant_property_record_cache')
    .select('bedrooms, bathrooms, sqft, fetched_at')
    .eq('tenant_id', tenantId)
    .eq('address_key', addressKey)
    .maybeSingle();
  if (!data) return null;
  return {
    bedrooms: data.bedrooms,
    bathrooms: data.bathrooms == null ? null : Number(data.bathrooms),
    sqft: data.sqft,
    fetchedAt: data.fetched_at,
  };
}

export function firstVisitApprovalForBooking(input: {
  enabled: boolean;
  thresholdSqft: number | null;
  customerSqft: number | null;
  recordSqft: number | null;
  repeatCustomer: boolean;
}): boolean {
  return requiresFirstVisitApproval({
    enabled: input.enabled,
    thresholdSqft: input.thresholdSqft,
    homeSqft: largerHomeSqft(input.customerSqft, input.recordSqft),
    repeatCustomer: input.repeatCustomer,
  });
}

export async function stampBookingHomeSize(
  admin: Admin,
  input: {
    tenantId: string;
    bookingId: string;
    customer: HomeSize;
    record: (HomeSize & { fetchedAt: string | null }) | null;
    termsText: string;
    termsVersion: number;
    quotedAmountCents: number;
    pendingApproval: boolean;
  },
): Promise<void> {
  const mismatch = propertySizeMismatch(input.customer, input.record);
  await admin
    .from('tenant_instant_bookings')
    .update({
      customer_bedrooms: input.customer.bedrooms,
      customer_bathrooms: input.customer.bathrooms,
      customer_sqft: input.customer.sqft,
      record_bedrooms: input.record?.bedrooms ?? null,
      record_bathrooms: input.record?.bathrooms ?? null,
      record_sqft: input.record?.sqft ?? null,
      record_fetched_at: input.record?.fetchedAt ?? null,
      size_mismatch: mismatch.flagged,
      size_mismatch_reasons: mismatch.reasons,
      quoted_amount_cents: input.quotedAmountCents,
      price_terms_text: input.termsText,
      price_terms_version: input.termsVersion,
      price_terms_accepted_at: new Date().toISOString(),
      review_status: input.pendingApproval ? 'pending_approval' : 'none',
    })
    .eq('id', input.bookingId)
    .eq('tenant_id', input.tenantId);
}

export async function saveInstantBookingPhotos(
  admin: Admin,
  input: { tenantId: string; bookingId: string; files: File[] },
): Promise<{ error?: string }> {
  try {
    return await saveInstantBookingPhotoFiles(admin, input);
  } catch {
    return { error: 'Could not save the home photos.' };
  }
}

async function saveInstantBookingPhotoFiles(
  admin: Admin,
  input: { tenantId: string; bookingId: string; files: File[] },
): Promise<{ error?: string }> {
  for (const file of input.files) {
    if (file.size <= 0) continue;
    if (file.size > PROOF_PHOTO_MAX_BYTES) {
      return { error: 'Each photo must be 5MB or smaller.' };
    }
    let prepared: Awaited<ReturnType<typeof prepareProofOrBookingPhoto>>;
    try {
      prepared = await prepareProofOrBookingPhoto(
        Buffer.from(await file.arrayBuffer()),
        PROOF_PHOTO_MAX_BYTES,
      );
    } catch {
      return { error: 'Could not read this image. Use a JPG, PNG, or WebP photo.' };
    }
    if (!prepared.ok) return { error: prepared.error };
    const storagePath = `booking/${input.tenantId}/${input.bookingId}/${randomUUID()}.${prepared.extension}`;
    const uploaded = await admin.storage.from(PHOTO_BUCKET).upload(storagePath, prepared.buffer, {
      contentType: prepared.contentType,
      upsert: false,
      cacheControl: '31536000',
    });
    if (uploaded.error) return { error: 'Could not save the home photos.' };
    const { data: pub } = admin.storage.from(PHOTO_BUCKET).getPublicUrl(storagePath);
    const inserted = await admin.from('tenant_instant_booking_photos').insert({
      tenant_id: input.tenantId,
      booking_id: input.bookingId,
      storage_path: storagePath,
      public_url: pub.publicUrl,
    });
    if (inserted.error) {
      await admin.storage.from(PHOTO_BUCKET).remove([storagePath]);
      return { error: 'Could not save the home photos.' };
    }
  }
  return {};
}

export async function applyArrivalSizeCheck(
  admin: Admin,
  input: {
    tenantId: string;
    visitId: string;
    actorUserId: string;
    bedrooms: number | null;
    bathrooms: number | null;
    sqft: number | null;
  },
): Promise<{ error: string } | { amountCents: number; pricedFromRules: boolean }> {
  const { data: visit } = await admin
    .from('tenant_scheduled_visits')
    .select('id, property_id, expected_amount_cents, recurring_rule_id')
    .eq('id', input.visitId)
    .eq('tenant_id', input.tenantId)
    .maybeSingle();
  if (!visit) return { error: 'Visit not found.' };

  const { data: bookings } = await admin
    .from('tenant_instant_bookings')
    .select(
      'id, offer_id, price_cents, quoted_amount_cents, adjusted_amount_cents, recurring_rule_id',
    )
    .eq('tenant_id', input.tenantId)
    .eq('visit_id', input.visitId)
    .order('created_at', { ascending: false })
    .limit(1);
  const booking = bookings?.[0];
  if (!booking) return { error: 'This visit was not booked online.' };

  let method: InstantPricingMethod = 'flat';
  let base = booking.price_cents;
  let perSqft = 0;
  let perBed = 0;
  let perBath = 0;
  if (booking.offer_id) {
    const { data: offer } = await admin
      .from('tenant_instant_booking_offers')
      .select(
        'pricing_method, base_amount_cents, per_sqft_cents, per_bedroom_cents, per_bathroom_cents',
      )
      .eq('id', booking.offer_id)
      .eq('tenant_id', input.tenantId)
      .maybeSingle();
    if (offer) {
      method = offer.pricing_method;
      base = offer.base_amount_cents;
      perSqft = offer.per_sqft_cents;
      perBed = offer.per_bedroom_cents;
      perBath = offer.per_bathroom_cents;
    }
  }

  const fallback = amountDueForBooking({
    priceCents: booking.price_cents,
    quotedAmountCents: booking.quoted_amount_cents,
    adjustedAmountCents: null,
  });
  const priced = arrivalPriceDecision({
    method,
    baseAmountCents: base,
    perSqftCents: perSqft,
    perBedroomCents: perBed,
    perBathroomCents: perBath,
    bedrooms: input.bedrooms,
    bathrooms: input.bathrooms,
    sqft: input.sqft,
    fallbackAmountCents: fallback,
  });
  const checkedAt = new Date().toISOString();
  await admin
    .from('tenant_instant_bookings')
    .update({
      arrival_bedrooms: input.bedrooms,
      arrival_bathrooms: input.bathrooms,
      arrival_sqft: input.sqft,
      arrival_checked_at: checkedAt,
      arrival_checked_by: input.actorUserId,
      adjusted_amount_cents: priced.amountCents,
      size_mismatch: false,
      size_mismatch_resolved_at: checkedAt,
      size_mismatch_resolved_by: input.actorUserId,
    })
    .eq('id', booking.id)
    .eq('tenant_id', input.tenantId);

  await admin
    .from('tenant_scheduled_visits')
    .update({ expected_amount_cents: priced.amountCents })
    .eq('id', visit.id)
    .eq('tenant_id', input.tenantId);

  const ruleId = booking.recurring_rule_id ?? visit.recurring_rule_id;
  if (ruleId) {
    await admin
      .from('recurring_appointment_rules')
      .update({ expected_amount_cents: priced.amountCents })
      .eq('id', ruleId)
      .eq('tenant_id', input.tenantId);
  }

  if (visit.property_id) {
    await admin
      .from('tenant_customer_properties')
      .update({
        bedrooms: input.bedrooms,
        bathrooms: input.bathrooms,
        sqft: input.sqft,
      })
      .eq('id', visit.property_id)
      .eq('tenant_id', input.tenantId);
  }

  return { amountCents: priced.amountCents, pricedFromRules: priced.pricedFromRules };
}
