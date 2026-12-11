import type { SupabaseClient } from '@supabase/supabase-js';
import { emailDeliveryFields, platformEmailBrand } from '@/lib/email/emailBrand';
import { emailSubjectLine } from '@/lib/email/emailSubject';
import { escapeHtmlLite } from '@/lib/email/escapeHtml';
import { isResendConfigured, sendTransactionalEmail } from '@/lib/email/resend';
import { isOutboundSuppressed } from '@/lib/outbound/suppression';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';
import { isMissingColumnError } from '@/lib/supabase/optionalColumn';
import type { Database } from '@/lib/supabase/database.types';
import { lowScoreAlertDecision } from '@/lib/visits/visitRatingToken';

type Admin = SupabaseClient<Database>;

function isMissingAlerts(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const text = error.message?.toLowerCase() ?? '';
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    error.code === '23514' ||
    (text.includes('tenant_visit_alerts') && text.includes('does not exist'))
  );
}

async function officeRecipientEmails(admin: Admin, tenantId: string): Promise<string[]> {
  const emails = new Set<string>();
  const { data: tenant } = await admin
    .from('tenants')
    .select('business_email')
    .eq('id', tenantId)
    .maybeSingle();
  const office = tenant?.business_email?.trim().toLowerCase() ?? '';
  if (office) emails.add(office);

  const authAdmin = (
    admin as {
      auth?: {
        admin?: {
          getUserById: (
            id: string,
          ) => Promise<{ data: { user?: { email?: string | null } | null } }>;
        };
      };
    }
  ).auth?.admin;
  const { data: members } = await admin
    .from('tenant_memberships')
    .select('user_id')
    .eq('tenant_id', tenantId)
    .eq('is_active', true)
    .in('role', ['owner', 'admin']);
  if (authAdmin) {
    for (const member of members ?? []) {
      try {
        const { data } = await authAdmin.getUserById(member.user_id);
        const email = data.user?.email?.trim().toLowerCase() ?? '';
        if (email) emails.add(email);
      } catch {
        // A missing auth user does not drop the office address.
      }
    }
  }
  return [...emails];
}

/**
 * Records one in-app office alert per visit and emails owners, admins, and the
 * business email when the rating is at or below the workspace threshold.
 * A suppressed environment records the alert and does not call the provider.
 */
export async function notifyLowVisitRating(
  admin: Admin,
  params: {
    tenantId: string;
    visitId: string;
    visitTitle: string;
    tenantSlug: string | null;
    rating: number;
    threshold: number;
    comment: string | null;
  },
): Promise<'sent' | 'skip_score' | 'skip_deduped' | 'skip_suppressed' | 'skip_unconfigured'> {
  const { data: existing } = await admin
    .from('tenant_visit_alerts')
    .select('id')
    .eq('tenant_id', params.tenantId)
    .eq('visit_id', params.visitId)
    .eq('kind', 'low_rating')
    .is('user_id', null)
    .maybeSingle();
  const decision = lowScoreAlertDecision({
    rating: params.rating,
    threshold: params.threshold,
    alreadyAlerted: Boolean(existing?.id),
    suppressed: isOutboundSuppressed(),
  });
  if (decision === 'skip_score') return decision;

  const name = params.visitTitle.trim() || 'Visit';
  const comment = params.comment?.trim() ?? '';
  const title = `Low rating: ${name}`;
  const body = [
    `A client rated this visit ${params.rating} out of 5.`,
    comment ? `Comment: ${comment.slice(0, 500)}` : '',
  ]
    .filter(Boolean)
    .join(' ');
  if (decision === 'skip_deduped') {
    if (existing?.id) {
      await admin
        .from('tenant_visit_alerts')
        .update({ title, body })
        .eq('id', existing.id)
        .eq('tenant_id', params.tenantId)
        .eq('kind', 'low_rating')
        .is('user_id', null);
    }
    return decision;
  }
  const inserted = await admin.from('tenant_visit_alerts').insert({
    tenant_id: params.tenantId,
    visit_id: params.visitId,
    kind: 'low_rating',
    user_id: null,
    title,
    body,
  });
  if (inserted.error) {
    const text = inserted.error.message.toLowerCase();
    if (inserted.error.code === '23505' || text.includes('duplicate')) return 'skip_deduped';
    if (isMissingAlerts(inserted.error) || isMissingColumnError(inserted.error, 'kind')) {
      return 'skip_unconfigured';
    }
    console.error('[visitRating] low score alert failed:', inserted.error.message);
    return 'skip_unconfigured';
  }
  if (decision === 'skip_suppressed') return 'skip_suppressed';
  if (!isResendConfigured()) return 'skip_unconfigured';

  const recipients = await officeRecipientEmails(admin, params.tenantId);
  if (recipients.length === 0) return 'skip_unconfigured';
  let href = '';
  if (params.tenantSlug) {
    href = `${getPublicOrigin(params.tenantSlug)}/schedule/${params.visitId}`;
  }
  const text = [body, href ? `Visit: ${href}` : ''].filter(Boolean).join('\n');
  const html = `<p>${escapeHtmlLite(body)}</p>${
    href ? `<p><a href="${escapeHtmlLite(href)}">Open the visit</a></p>` : ''
  }`;
  await Promise.all(
    recipients.map((to) =>
      sendTransactionalEmail({
        to,
        subject: emailSubjectLine(title),
        text,
        html,
        idempotencyKey: `low-rating-${params.visitId}-${to}`.slice(0, 256),
        ...emailDeliveryFields(platformEmailBrand()),
      }),
    ),
  );
  return 'sent';
}
