import type { SupabaseClient } from '@supabase/supabase-js';
import { isFeatureEnabled, resolveTenantEntitlementPlan } from '@/lib/billing/entitlements';
import { customerContactForVisit } from '@/lib/customers/customerContact';
import { emailDeliveryFields, emailBrandForTenant } from '@/lib/email/emailBrand';
import { escapeHtmlLite } from '@/lib/email/escapeHtml';
import { reviewRequestSendDecision } from '@/lib/email/reviewRequestPolicy';
import { isResendConfigured, sendTransactionalEmail } from '@/lib/email/resend';
import { emailButtonHtml, wrapTransactionalEmailHtml } from '@/lib/email/transactionalEmailLayout';
import {
  logVisitCustomerEmail,
  visitCustomerEmailAlreadyLogged,
} from '@/lib/email/visitCustomerEmailLog';
import type { Database } from '@/lib/supabase/database.types';
import { isMissingColumnError } from '@/lib/supabase/optionalColumn';

type Admin = SupabaseClient<Database>;

async function loadReviewControls(
  admin: Admin,
  tenantId: string,
): Promise<{ enabled: boolean; delayHours: number; minDaysBetween: number }> {
  const full = await admin
    .from('tenant_operational_settings')
    .select(
      'email_notify_review_request, review_request_delay_hours, review_request_min_days_between',
    )
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (!full.error && full.data) {
    return {
      enabled: Boolean(full.data.email_notify_review_request),
      delayHours: full.data.review_request_delay_hours ?? 0,
      minDaysBetween: full.data.review_request_min_days_between ?? 30,
    };
  }
  const missing =
    isMissingColumnError(full.error, 'review_request_delay_hours') ||
    isMissingColumnError(full.error, 'review_request_min_days_between');
  if (!missing) {
    return { enabled: false, delayHours: 0, minDaysBetween: 30 };
  }
  const legacy = await admin
    .from('tenant_operational_settings')
    .select('email_notify_review_request')
    .eq('tenant_id', tenantId)
    .maybeSingle();
  return {
    enabled: Boolean(legacy.data?.email_notify_review_request),
    delayHours: 0,
    minDaysBetween: 0,
  };
}

async function customerOptedOutOfReviews(
  admin: Admin,
  tenantId: string,
  customerId: string,
): Promise<boolean> {
  const full = await admin
    .from('tenant_customer_profiles')
    .select('review_requests_opt_out')
    .eq('tenant_id', tenantId)
    .eq('customer_id', customerId)
    .maybeSingle();
  if (!full.error) return Boolean(full.data?.review_requests_opt_out);
  if (isMissingColumnError(full.error, 'review_requests_opt_out')) return false;
  return false;
}

async function latestReviewRequestAt(
  admin: Admin,
  tenantId: string,
  customerId: string,
): Promise<string | null> {
  const { data: visits } = await admin
    .from('tenant_scheduled_visits')
    .select('id')
    .eq('tenant_id', tenantId)
    .eq('customer_id', customerId);
  const visitIds = (visits ?? []).map((visit) => visit.id);
  if (visitIds.length === 0) return null;
  const { data: logs } = await admin
    .from('tenant_visit_customer_email_log')
    .select('created_at')
    .eq('tenant_id', tenantId)
    .eq('kind', 'review_request')
    .in('visit_id', visitIds)
    .order('created_at', { ascending: false })
    .limit(1);
  return logs?.[0]?.created_at ?? null;
}

/**
 * Thank-you + review CTA after a completed service visit.
 * A delay of 0 sends now. A delay above 0 is left for the hourly cron.
 */
export async function maybeSendVisitReviewRequestEmail(
  admin: Admin,
  params: {
    tenantId: string;
    visitId: string;
    customerId: string;
    visitPurpose: string | null;
    completedAt?: string;
    delivery?: 'completion' | 'cron';
  },
): Promise<{ sent: boolean }> {
  try {
    if (params.visitPurpose === 'consultation') return { sent: false };
    if (!isResendConfigured()) return { sent: false };

    const plan = await resolveTenantEntitlementPlan(admin, params.tenantId);
    if (!isFeatureEnabled(plan, 'emailReviewRequest')) return { sent: false };

    const controls = await loadReviewControls(admin, params.tenantId);
    if (!controls.enabled) return { sent: false };

    const alreadyLogged = await visitCustomerEmailAlreadyLogged(admin, {
      tenantId: params.tenantId,
      visitId: params.visitId,
      kind: 'review_request',
    });
    const [optedOut, lastSentAt] = await Promise.all([
      customerOptedOutOfReviews(admin, params.tenantId, params.customerId),
      latestReviewRequestAt(admin, params.tenantId, params.customerId),
    ]);
    const decision = reviewRequestSendDecision({
      delivery: params.delivery ?? 'completion',
      delayHours: controls.delayHours,
      minDaysBetween: controls.minDaysBetween,
      completedAt: params.completedAt ?? new Date().toISOString(),
      now: new Date(),
      optedOut,
      alreadyLoggedForVisit: alreadyLogged,
      lastSentAt: alreadyLogged ? null : lastSentAt,
    });
    if (decision !== 'send') return { sent: false };

    const { data: tenant } = await admin
      .from('tenants')
      .select(
        'name, slug, customer_review_url, brand_color, logo_url, business_phone, business_email, address_line1, city, state, postal_code',
      )
      .eq('id', params.tenantId)
      .maybeSingle();

    const reviewUrl = tenant?.customer_review_url?.trim() || null;
    if (!reviewUrl || !tenant) return { sent: false };
    const brand = await emailBrandForTenant(admin, params.tenantId, tenant);

    const contact = await customerContactForVisit(admin, params.customerId);
    if (!contact.email) return { sent: false };

    const tenantName = brand.name;
    const subject = `How did we do? — ${tenantName}`;
    const text = [
      `Hi,`,
      ``,
      `Thank you for choosing ${tenantName}. If you had a great experience, we would really appreciate your feedback.`,
      ``,
      `Leave a review: ${reviewUrl}`,
      ``,
      `Your review helps other customers find reliable cleaning service.`,
      ``,
      `Thank you,`,
      tenantName,
    ].join('\n');

    const html = wrapTransactionalEmailHtml({
      brand,
      preheader: `How did ${tenantName} do?`,
      bodyHtml: `
        <p>Hi,</p>
        <p>Thank you for choosing <strong>${escapeHtmlLite(tenantName)}</strong>. If you had a great experience, we would really appreciate your feedback.</p>
        ${emailButtonHtml({ href: reviewUrl, label: 'Leave a review', color: brand.brandColor })}
        <p>Your review helps other customers find reliable cleaning service.</p>
        <p style="margin:0;">Thank you,<br/>${escapeHtmlLite(tenantName)}</p>
      `.trim(),
    });

    const sent = await sendTransactionalEmail({
      to: contact.email,
      subject,
      text,
      html,
      ...emailDeliveryFields(brand),
    });
    if (!sent.ok) return { sent: false };

    await logVisitCustomerEmail(admin, {
      tenantId: params.tenantId,
      visitId: params.visitId,
      kind: 'review_request',
    });
    return { sent: true };
  } catch (err) {
    console.error('[visitReviewRequestEmail]', err);
    return { sent: false };
  }
}
