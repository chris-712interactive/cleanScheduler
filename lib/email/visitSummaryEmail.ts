import type { SupabaseClient } from '@supabase/supabase-js';
import { isFeatureEnabled, resolveTenantEntitlementPlan } from '@/lib/billing/entitlements';
import { customerContactForVisit } from '@/lib/customers/customerContact';
import { emailDeliveryFields, emailBrandForTenant } from '@/lib/email/emailBrand';
import { escapeHtmlLite } from '@/lib/email/escapeHtml';
import { isResendConfigured, sendTransactionalEmail } from '@/lib/email/resend';
import { wrapTransactionalEmailHtml } from '@/lib/email/transactionalEmailLayout';
import {
  logVisitCustomerEmail,
  visitCustomerEmailAlreadyLogged,
} from '@/lib/email/visitCustomerEmailLog';
import type { Database } from '@/lib/supabase/database.types';
import { isMissingColumnError } from '@/lib/supabase/optionalColumn';
import { parseVisitChecklistItems } from '@/lib/visits/visitChecklist';
import { visitFollowUpCopy, type VisitRatingStarLink } from '@/lib/email/visitRatingEmailCopy';
import { visitRatingLinksForEmail } from '@/lib/visits/issueVisitRatingToken';

type Admin = SupabaseClient<Database>;

export function shouldSendVisitSummary(input: {
  enabled: boolean;
  alreadyLogged: boolean;
  hasEmail: boolean;
  isConsultation: boolean;
}): boolean {
  return input.enabled && !input.alreadyLogged && input.hasEmail && !input.isConsultation;
}

export function buildVisitSummaryBody(input: {
  tenantName: string;
  doneItems: { label: string }[];
  photos: { url: string; label: string }[];
  sharePhotos: boolean;
  reviewUrl?: string | null;
  starLinks?: VisitRatingStarLink[];
}): { subject: string; text: string; htmlBody: string } {
  const subject = `Your visit summary — ${input.tenantName}`;
  const itemLines =
    input.doneItems.length > 0
      ? input.doneItems.map((item) => `- ${item.label}`)
      : ['- No checklist items were marked done.'];
  const photoLines =
    input.sharePhotos && input.photos.length > 0
      ? ['', 'Photos:', ...input.photos.map((photo) => `- ${photo.label}: ${photo.url}`)]
      : [];
  const followUp = visitFollowUpCopy({
    reviewUrl: input.reviewUrl ?? null,
    starLinks: input.starLinks ?? [],
  });
  const text = [
    'Hi,',
    '',
    `Here is a summary of the visit from ${input.tenantName}.`,
    '',
    'Checklist:',
    ...itemLines,
    ...photoLines,
    followUp.text ? '' : null,
    followUp.text ? followUp.text : null,
    '',
    'Thank you,',
    input.tenantName,
  ]
    .filter((line) => line != null)
    .join('\n');

  const itemsHtml =
    input.doneItems.length > 0
      ? `<ul>${input.doneItems
          .map((item) => `<li>${escapeHtmlLite(item.label)}</li>`)
          .join('')}</ul>`
      : '<p>No checklist items were marked done.</p>';
  const photosHtml =
    input.sharePhotos && input.photos.length > 0
      ? `<p>Photos:</p><ul>${input.photos
          .map(
            (photo) =>
              `<li><a href="${escapeHtmlLite(photo.url)}">${escapeHtmlLite(photo.label)}</a></li>`,
          )
          .join('')}</ul>`
      : '';

  const htmlBody = `
    <p>Hi,</p>
    <p>Here is a summary of the visit from <strong>${escapeHtmlLite(input.tenantName)}</strong>.</p>
    <p>Checklist:</p>
    ${itemsHtml}
    ${photosHtml}
    ${followUp.html}
    <p style="margin:0;">Thank you,<br/>${escapeHtmlLite(input.tenantName)}</p>
  `.trim();

  return { subject, text, htmlBody };
}

export async function maybeSendVisitSummaryEmail(
  admin: Admin,
  params: {
    tenantId: string;
    visitId: string;
    customerId: string;
    visitPurpose: string | null;
  },
): Promise<{ sent: boolean; reason: string }> {
  try {
    if (params.visitPurpose === 'consultation') return { sent: false, reason: 'consultation' };

    const plan = await resolveTenantEntitlementPlan(admin, params.tenantId);
    if (!isFeatureEnabled(plan, 'visitChecklists')) return { sent: false, reason: 'plan' };

    const ops = await admin
      .from('tenant_operational_settings')
      .select('email_notify_visit_summary')
      .eq('tenant_id', params.tenantId)
      .maybeSingle();
    if (ops.error && isMissingColumnError(ops.error, 'email_notify_visit_summary')) {
      return { sent: false, reason: 'disabled' };
    }
    if (!ops.data?.email_notify_visit_summary) return { sent: false, reason: 'disabled' };

    const alreadyLogged = await visitCustomerEmailAlreadyLogged(admin, {
      tenantId: params.tenantId,
      visitId: params.visitId,
      kind: 'visit_summary',
    });
    const contact = await customerContactForVisit(admin, params.customerId);
    if (
      !shouldSendVisitSummary({
        enabled: true,
        alreadyLogged,
        hasEmail: Boolean(contact.email),
        isConsultation: false,
      })
    ) {
      return { sent: false, reason: alreadyLogged ? 'already_sent' : 'no_email' };
    }
    if (!isResendConfigured()) return { sent: false, reason: 'not_configured' };

    const { data: state } = await admin
      .from('tenant_visit_checklist_state')
      .select('items')
      .eq('tenant_id', params.tenantId)
      .eq('visit_id', params.visitId)
      .maybeSingle();
    const doneItems = parseVisitChecklistItems(state?.items)
      .filter((item) => item.done)
      .map((item) => ({ id: item.id, label: item.label }));

    const sharePhotos = isFeatureEnabled(plan, 'proofOfServicePortalShare');
    const photos: { url: string; label: string }[] = [];
    if (sharePhotos) {
      const { data: rows } = await admin
        .from('tenant_visit_proof_photos')
        .select('public_url, checklist_item_id, phase')
        .eq('tenant_id', params.tenantId)
        .eq('visit_id', params.visitId)
        .order('created_at', { ascending: true });
      const labels = new Map(doneItems.map((item) => [item.id, item.label]));
      for (const row of rows ?? []) {
        const itemLabel = row.checklist_item_id
          ? (labels.get(row.checklist_item_id) ?? 'Checklist photo')
          : 'Visit photo';
        const phase = row.phase === 'before' ? 'before' : row.phase === 'after' ? 'after' : null;
        photos.push({
          url: row.public_url,
          label: phase ? `${itemLabel} (${phase})` : itemLabel,
        });
      }
    }

    const { data: tenant } = await admin
      .from('tenants')
      .select(
        'name, slug, customer_review_url, brand_color, logo_url, business_phone, business_email, address_line1, city, state, postal_code',
      )
      .eq('id', params.tenantId)
      .maybeSingle();
    if (!tenant || !contact.email) return { sent: false, reason: 'no_email' };

    const starLinks = await visitRatingLinksForEmail(admin, params);
    const brand = await emailBrandForTenant(admin, params.tenantId, tenant);
    const body = buildVisitSummaryBody({
      tenantName: brand.name,
      doneItems,
      photos,
      sharePhotos,
      reviewUrl: tenant.customer_review_url,
      starLinks: starLinks ?? [],
    });
    const html = wrapTransactionalEmailHtml({
      brand,
      preheader: `Visit summary from ${brand.name}`,
      bodyHtml: body.htmlBody,
    });
    const sent = await sendTransactionalEmail({
      to: contact.email,
      subject: body.subject,
      text: body.text,
      html,
      ...emailDeliveryFields(brand),
    });
    if (!sent.ok) return { sent: false, reason: sent.suppressed ? 'suppressed' : 'send_failed' };

    await logVisitCustomerEmail(admin, {
      tenantId: params.tenantId,
      visitId: params.visitId,
      kind: 'visit_summary',
    });
    return { sent: true, reason: 'sent' };
  } catch (err) {
    console.error('[visitSummaryEmail]', err);
    return { sent: false, reason: 'error' };
  }
}
