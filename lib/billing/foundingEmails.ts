import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { emailDeliveryFields, platformEmailBrand } from '@/lib/email/emailBrand';
import { escapeHtmlLite } from '@/lib/email/escapeHtml';
import { sendTransactionalEmail } from '@/lib/email/resend';
import { emailButtonHtml, wrapTransactionalEmailHtml } from '@/lib/email/transactionalEmailLayout';
import { publicEnv } from '@/lib/env';
import { canManagePlatformBilling } from '@/lib/billing/platformBillingAccess';
import { resolveMembershipPermissions } from '@/lib/tenant/resolveMembershipPermissions';
import type { TenantRole } from '@/lib/auth/types';
import {
  FOUNDING_REMINDER_DAYS,
  foundingRegularPriceMonthlyLabel,
  parseFoundingPlan,
  type FoundingOfferRow,
} from '@/lib/billing/foundingOffer';

type Admin = SupabaseClient<Database>;
type EmailKind = 'reminder_21' | 'reminder_3' | 'locked' | 'deletion_warning';

function tenantBillingUrl(slug: string): string {
  const host = publicEnv.NEXT_PUBLIC_APP_DOMAIN;
  const proto =
    host.includes('localhost') || host.includes('127.0.0.1') || host.startsWith('lvh.me')
      ? 'http'
      : 'https';
  return `${proto}://${slug}.${host}/billing`;
}

function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

export async function foundingRecipientEmails(admin: Admin, tenantId: string): Promise<string[]> {
  const emails = new Set<string>();
  const { data: profile } = await admin
    .from('tenant_onboarding_profiles')
    .select('owner_email')
    .eq('tenant_id', tenantId)
    .maybeSingle();
  const owner = profile?.owner_email?.trim().toLowerCase();
  if (owner) emails.add(owner);

  const { data: members } = await admin
    .from('tenant_memberships')
    .select('user_id, role, role_id')
    .eq('tenant_id', tenantId)
    .eq('is_active', true);

  for (const member of members ?? []) {
    const permissions = await resolveMembershipPermissions(admin, {
      tenantId,
      role: member.role as TenantRole,
      roleId: member.role_id,
    });
    if (!canManagePlatformBilling({ role: member.role as TenantRole, permissions })) continue;
    const { data } = await admin.auth.admin.getUserById(member.user_id);
    const email = data.user?.email?.trim().toLowerCase();
    if (email) emails.add(email);
  }
  return [...emails];
}

async function deliveryState(
  admin: Admin,
  tenantId: string,
  kind: EmailKind,
  recipient: string,
): Promise<{ sent: boolean }> {
  const { data } = await admin
    .from('founding_offer_email_deliveries')
    .select('sent_at')
    .eq('tenant_id', tenantId)
    .eq('kind', kind)
    .eq('recipient', recipient)
    .maybeSingle();
  return { sent: Boolean(data?.sent_at) };
}

async function recordDelivery(
  admin: Admin,
  input: { tenantId: string; kind: EmailKind; recipient: string; sent: boolean; error?: string },
): Promise<void> {
  await admin.from('founding_offer_email_deliveries').upsert({
    tenant_id: input.tenantId,
    kind: input.kind,
    recipient: input.recipient,
    sent_at: input.sent ? new Date().toISOString() : null,
    last_error: input.sent ? null : (input.error ?? 'Email send failed.'),
    updated_at: new Date().toISOString(),
  });
}

export async function sendFoundingLifecycleEmail(
  admin: Admin,
  input: {
    tenantId: string;
    kind: EmailKind;
    offer: FoundingOfferRow;
  },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data: tenant } = await admin
    .from('tenants')
    .select('slug, name')
    .eq('id', input.tenantId)
    .maybeSingle();
  if (!tenant?.slug) return { ok: false, error: 'Workspace not found.' };
  const plan = parseFoundingPlan(input.offer.plan) ?? 'starter';
  const regular = foundingRegularPriceMonthlyLabel(plan);
  const endLabel = input.offer.offer_ends_at
    ? formatDay(input.offer.offer_ends_at)
    : 'the end date';
  const billingUrl = tenantBillingUrl(tenant.slug);
  const workspace = tenant.name?.trim() || tenant.slug;

  let subject = '';
  let lead = '';
  if (input.kind === 'reminder_21' || input.kind === 'reminder_3') {
    subject = `${workspace}: founding offer ends ${endLabel}`;
    lead = `Your founding offer for ${workspace} ends on ${endLabel}. Nothing more is charged unless you say yes. After that date the regular price is ${regular}.`;
  } else if (input.kind === 'locked') {
    subject = `${workspace}: founding access has ended`;
    lead = `Founding access for ${workspace} ended on ${endLabel}. The workspace is locked. Data is kept for 90 days. Say yes on Billing to restore access at ${regular}.`;
  } else {
    subject = `${workspace}: workspace data will be deleted in 7 days`;
    lead = `If you do not say yes, ${workspace} will be deleted 90 days after the founding offer ended. You can still continue at ${regular} from Billing.`;
  }

  const text = [`Hello,`, '', lead, '', billingUrl, '', '— Clean Scheduler'].join('\n');
  const html = wrapTransactionalEmailHtml({
    preheader: subject,
    bodyHtml: `
      <p>Hello,</p>
      <p>${escapeHtmlLite(lead)}</p>
      ${emailButtonHtml({ href: billingUrl, label: 'Open billing' })}
    `.trim(),
  });

  const recipients = await foundingRecipientEmails(admin, input.tenantId);
  if (recipients.length === 0) return { ok: false, error: 'No owner or billing email is on file.' };

  const errors: string[] = [];
  for (const to of recipients) {
    const state = await deliveryState(admin, input.tenantId, input.kind, to);
    if (state.sent) continue;
    const result = await sendTransactionalEmail({
      to,
      subject,
      text,
      html,
      ...emailDeliveryFields(platformEmailBrand()),
    });
    await recordDelivery(admin, {
      tenantId: input.tenantId,
      kind: input.kind,
      recipient: to,
      sent: result.ok,
      error: result.ok ? undefined : result.error,
    });
    if (!result.ok) errors.push(result.error);
  }
  if (errors.length > 0) return { ok: false, error: errors[0] ?? 'Email send failed.' };
  return { ok: true };
}

export async function sendFoundingOfferReminders(
  admin: Admin,
  now: Date = new Date(),
): Promise<{ sentTenantIds: string[]; failed: Array<{ tenantId: string; error: string }> }> {
  const { data, error } = await admin
    .from('founding_offers')
    .select('*')
    .in('status', ['paid'])
    .is('continue_yes_at', null)
    .not('offer_ends_at', 'is', null);
  if (error) {
    return { sentTenantIds: [], failed: [] };
  }

  const sentTenantIds: string[] = [];
  const failed: Array<{ tenantId: string; error: string }> = [];

  for (const offer of data ?? []) {
    if (!offer.offer_ends_at) continue;
    const endMs = new Date(offer.offer_ends_at).getTime();
    const daysLeft = (endMs - now.getTime()) / (1000 * 60 * 60 * 24);
    if (daysLeft < 0) continue;

    for (const windowDays of FOUNDING_REMINDER_DAYS) {
      if (daysLeft > windowDays) continue;
      const kind = windowDays === 21 ? 'reminder_21' : 'reminder_3';
      const sent = await sendFoundingLifecycleEmail(admin, {
        tenantId: offer.tenant_id,
        kind,
        offer,
      });
      const patch =
        windowDays === 21
          ? {
              reminder_21_sent_at: sent.ok ? now.toISOString() : offer.reminder_21_sent_at,
              reminder_21_error: sent.ok ? null : sent.error,
            }
          : {
              reminder_3_sent_at: sent.ok ? now.toISOString() : offer.reminder_3_sent_at,
              reminder_3_error: sent.ok ? null : sent.error,
            };
      await admin
        .from('founding_offers')
        .update({ ...patch, updated_at: now.toISOString() })
        .eq('tenant_id', offer.tenant_id);
      if (sent.ok) sentTenantIds.push(offer.tenant_id);
      else failed.push({ tenantId: offer.tenant_id, error: sent.error });
    }
  }

  return { sentTenantIds, failed };
}
