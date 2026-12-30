import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import {
  formatJobTypeSettingsPrice,
  type JobTypeQuotePrice,
} from '@/lib/tenant/serviceImport/quotePrefill';
import { isMissingServiceImportSchema } from '@/lib/tenant/serviceImport/schema';

type Admin = SupabaseClient<Database>;

export async function loadJobTypeQuotePrices(
  admin: Admin,
  tenantId: string,
): Promise<Record<string, JobTypeQuotePrice>> {
  const prices: Record<string, JobTypeQuotePrice> = {};
  const templates = await admin
    .from('tenant_service_templates')
    .select('id, amount_cents, pricing_method')
    .eq('tenant_id', tenantId)
    .eq('kind', 'service_line');
  if (templates.error) {
    throw new Error(templates.error.message);
  }
  for (const row of templates.data ?? []) {
    prices[row.id] = {
      pricingMethod: row.pricing_method ?? 'flat',
      amountCents: row.amount_cents,
      hourlyRateCents: row.pricing_method === 'hourly' ? row.amount_cents : null,
      sqftRateCents: null,
      bedroomCents: null,
      bathroomCents: null,
    };
  }

  const offers = await admin
    .from('tenant_instant_booking_offers')
    .select(
      'service_template_id, pricing_method, base_amount_cents, per_sqft_cents, per_bedroom_cents, per_bathroom_cents',
    )
    .eq('tenant_id', tenantId);
  if (offers.error) {
    if (isMissingServiceImportSchema(offers.error)) return prices;
    throw new Error(offers.error.message);
  }
  for (const offer of offers.data ?? []) {
    if (!offer.service_template_id) continue;
    const current = prices[offer.service_template_id] ?? {
      pricingMethod: 'flat' as const,
      amountCents: null,
      hourlyRateCents: null,
      sqftRateCents: null,
      bedroomCents: null,
      bathroomCents: null,
    };
    if (offer.pricing_method === 'per_sqft' && offer.per_sqft_cents > 0) {
      current.pricingMethod = 'per_sqft';
      current.sqftRateCents = offer.per_sqft_cents;
    } else if (offer.pricing_method === 'beds_baths') {
      current.pricingMethod = 'beds_baths';
      current.bedroomCents = offer.per_bedroom_cents;
      current.bathroomCents = offer.per_bathroom_cents;
    } else if (
      offer.pricing_method === 'flat' &&
      offer.base_amount_cents > 0 &&
      !current.amountCents
    ) {
      current.amountCents = offer.base_amount_cents;
    }
    prices[offer.service_template_id] = current;
  }
  return prices;
}

export type UnlinkedOfferPrice = {
  id: string;
  name: string;
  priceLabel: string;
};

export async function loadUnlinkedOfferPrices(
  admin: Admin,
  tenantId: string,
): Promise<UnlinkedOfferPrice[]> {
  const offers = await admin
    .from('tenant_instant_booking_offers')
    .select(
      'id, name, service_template_id, pricing_method, base_amount_cents, per_sqft_cents, per_bedroom_cents, per_bathroom_cents, imported_at',
    )
    .eq('tenant_id', tenantId)
    .is('service_template_id', null)
    .not('imported_at', 'is', null)
    .order('name');
  if (offers.error) {
    if (isMissingServiceImportSchema(offers.error)) return [];
    throw new Error(offers.error.message);
  }
  const rows: UnlinkedOfferPrice[] = [];
  for (const offer of offers.data ?? []) {
    const priceLabel = formatJobTypeSettingsPrice({
      pricingMethod:
        offer.pricing_method === 'per_sqft' || offer.pricing_method === 'beds_baths'
          ? offer.pricing_method
          : 'flat',
      amountCents: offer.base_amount_cents,
      hourlyRateCents: null,
      sqftRateCents: offer.per_sqft_cents,
      bedroomCents: offer.per_bedroom_cents,
      bathroomCents: offer.per_bathroom_cents,
    });
    if (!priceLabel) continue;
    rows.push({ id: offer.id, name: offer.name, priceLabel });
  }
  return rows;
}
