import type { SupabaseClient } from '@supabase/supabase-js';
import { isFeatureEnabled, resolveTenantEntitlementPlan } from '@/lib/billing/entitlements';
import { loadTextingBilling } from '@/lib/billing/loadTextingBilling';
import { canUseTexting } from '@/lib/billing/tenantSubscriptionAccess';
import type { Database } from '@/lib/supabase/database.types';
import {
  emailDeliveryFields,
  loadTenantEmailBrand,
  tenantEmailBrand,
} from '@/lib/email/emailBrand';
import { escapeHtmlLite } from '@/lib/email/escapeHtml';
import { sendTransactionalEmail, isResendConfigured } from '@/lib/email/resend';
import {
  emailButtonHtml,
  emailFactsHtml,
  wrapTransactionalEmailHtml,
} from '@/lib/email/transactionalEmailLayout';
import { getCustomerPortalOriginForTenant } from '@/lib/portal/customerPortalOrigin';
import { sendTransactionalSms } from '@/lib/sms/sendTransactionalSms';
import { formatUsdFromCents } from '@/lib/format/money';
import { isMissingBillingImportSchema } from '@/lib/tenant/billingImport/schema';
import { formatInvoiceReference } from '@/lib/billing/formatInvoiceReference';

type Admin = SupabaseClient<Database>;

async function invoiceBlockedByCheckHold(
  admin: Admin,
  invoiceId: string,
  opts: { holdDays: number; holdThroughDeposit: boolean },
): Promise<boolean> {
  const { data: checkPay } = await admin
    .from('tenant_invoice_payments')
    .select('received_at, deposited_at, recorded_at, method')
    .eq('invoice_id', invoiceId)
    .eq('method', 'check')
    .order('recorded_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!checkPay) return false;

  if (opts.holdThroughDeposit && checkPay.received_at && !checkPay.deposited_at) {
    return true;
  }

  if (checkPay.received_at) return false;

  const recordedMs = new Date(checkPay.recorded_at).getTime();
  if (Number.isNaN(recordedMs)) return false;

  const holdUntil = recordedMs + opts.holdDays * 24 * 60 * 60 * 1000;
  return Date.now() < holdUntil;
}

async function loadCustomerContact(
  admin: Admin,
  customerId: string,
): Promise<{ email: string | null; phone: string | null; prefersEmailOnly: boolean }> {
  const { data } = await admin
    .from('customers')
    .select(
      `
      customer_identities ( email, phone ),
      tenant_customer_profiles ( preferred_contact_method )
    `,
    )
    .eq('id', customerId)
    .maybeSingle();

  const identityRaw = data?.customer_identities as
    | { email: string | null; phone: string | null }
    | { email: string | null; phone: string | null }[]
    | null;
  const identity = Array.isArray(identityRaw) ? identityRaw[0] : identityRaw;

  const profileRaw = data?.tenant_customer_profiles as
    | { preferred_contact_method: string | null }
    | { preferred_contact_method: string | null }[]
    | null;
  const profile = Array.isArray(profileRaw) ? profileRaw[0] : profileRaw;

  return {
    email: identity?.email?.trim() || null,
    phone: identity?.phone?.trim() || null,
    prefersEmailOnly: profile?.preferred_contact_method === 'email',
  };
}

async function reminderAlreadySent(
  admin: Admin,
  params: { tenantId: string; invoiceId: string; channel: 'email' | 'sms'; kind: 'overdue' },
): Promise<boolean> {
  const { data } = await admin
    .from('tenant_invoice_reminder_log')
    .select('id')
    .eq('tenant_id', params.tenantId)
    .eq('invoice_id', params.invoiceId)
    .eq('channel', params.channel)
    .eq('reminder_kind', params.kind)
    .maybeSingle();
  return !!data;
}

async function logReminderSent(
  admin: Admin,
  params: { tenantId: string; invoiceId: string; channel: 'email' | 'sms'; kind: 'overdue' },
): Promise<void> {
  await admin.from('tenant_invoice_reminder_log').insert({
    tenant_id: params.tenantId,
    invoice_id: params.invoiceId,
    channel: params.channel,
    reminder_kind: params.kind,
  });
}

export async function sendOverdueInvoiceReminders(admin: Admin): Promise<{
  tenantsChecked: number;
  emailsSent: number;
  smsSent: number;
  skipped: number;
  errors: string[];
}> {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const todayIso = today.toISOString();

  const { data: opsRows, error: opsErr } = await admin
    .from('tenant_operational_settings')
    .select(
      'tenant_id, email_notify_invoice_overdue, sms_notify_invoice_overdue, check_reminder_hold_days, check_hold_through_deposit',
    )
    .or('email_notify_invoice_overdue.eq.true,sms_notify_invoice_overdue.eq.true');

  if (opsErr) throw new Error(opsErr.message);

  let emailsSent = 0;
  let smsSent = 0;
  let skipped = 0;
  const errors: string[] = [];

  for (const ops of opsRows ?? []) {
    const tenantId = ops.tenant_id;

    const [billing, brandLoaded, plan] = await Promise.all([
      loadTextingBilling(admin, tenantId),
      loadTenantEmailBrand(admin, tenantId),
      resolveTenantEntitlementPlan(admin, tenantId),
    ]);

    const emailAllowed =
      ops.email_notify_invoice_overdue && isFeatureEnabled(plan, 'invoiceReminderEmail');
    const smsAllowed =
      ops.sms_notify_invoice_overdue &&
      isFeatureEnabled(plan, 'smsCommunication') &&
      canUseTexting(billing.status, billing.rawStripeStatus);

    if (!emailAllowed && !smsAllowed) {
      skipped += 1;
      continue;
    }

    const invoiceSelect =
      'id, customer_id, title, amount_cents, amount_paid_cents, due_date, status, imported_invoice_id, imported_reminders_enabled';
    const firstInvoiceQuery = await admin
      .from('tenant_invoices')
      .select(invoiceSelect)
      .eq('tenant_id', tenantId)
      .eq('status', 'open')
      .lt('due_date', todayIso);
    let invoices = firstInvoiceQuery.data as Array<{
      id: string;
      customer_id: string;
      title: string;
      amount_cents: number;
      amount_paid_cents: number;
      due_date: string | null;
      status: string;
      imported_invoice_id?: string | null;
      imported_reminders_enabled?: boolean;
    }> | null;
    let invErr = firstInvoiceQuery.error;
    if (invErr && isMissingBillingImportSchema(invErr)) {
      const fallback = await admin
        .from('tenant_invoices')
        .select('id, customer_id, title, amount_cents, amount_paid_cents, due_date, status')
        .eq('tenant_id', tenantId)
        .eq('status', 'open')
        .lt('due_date', todayIso);
      invoices = fallback.data;
      invErr = fallback.error;
    }

    if (invErr) {
      errors.push(`tenant ${tenantId}: ${invErr.message}`);
      continue;
    }

    const brand = brandLoaded ?? tenantEmailBrand({ name: 'Your provider' });
    const tenantName = brand.name;
    const hasCustomerPortal = isFeatureEnabled(plan, 'customerPortal');
    const portalOrigin = hasCustomerPortal
      ? await getCustomerPortalOriginForTenant(admin, tenantId)
      : null;
    const officeContact = brand.email;

    for (const inv of invoices ?? []) {
      const importedId =
        'imported_invoice_id' in inv ? (inv.imported_invoice_id as string | null) : null;
      const remindersEnabled =
        'imported_reminders_enabled' in inv ? Boolean(inv.imported_reminders_enabled) : false;
      if (importedId && !remindersEnabled) {
        skipped += 1;
        continue;
      }
      const invoiceLabel = formatInvoiceReference(inv.id, inv.title, importedId);
      const balance = inv.amount_cents - inv.amount_paid_cents;
      if (balance <= 0) {
        skipped += 1;
        continue;
      }

      if (
        await invoiceBlockedByCheckHold(admin, inv.id, {
          holdDays: ops.check_reminder_hold_days ?? 7,
          holdThroughDeposit: ops.check_hold_through_deposit ?? false,
        })
      ) {
        skipped += 1;
        continue;
      }

      const contact = await loadCustomerContact(admin, inv.customer_id);
      const portalUrl = portalOrigin ? `${portalOrigin}/invoices/${inv.id}` : null;
      const dueLabel = inv.due_date
        ? new Date(String(inv.due_date)).toLocaleDateString()
        : 'the due date';
      const balanceLabel = formatUsdFromCents(balance);

      if (emailAllowed && contact.email) {
        if (
          await reminderAlreadySent(admin, {
            tenantId,
            invoiceId: inv.id,
            channel: 'email',
            kind: 'overdue',
          })
        ) {
          skipped += 1;
        } else if (isResendConfigured()) {
          const subject = `Reminder: invoice from ${tenantName}`;
          const cta = portalUrl
            ? `Pay or view details: ${portalUrl}`
            : officeContact
              ? `Contact ${tenantName} at ${officeContact} to pay or ask questions.`
              : `Contact ${tenantName} to pay or ask questions.`;
          const text = `${tenantName}: Your invoice "${invoiceLabel}" for ${balanceLabel} was due ${dueLabel}. ${cta}`;
          const html = wrapTransactionalEmailHtml({
            brand,
            preheader: `${invoiceLabel} — ${balanceLabel} was due ${dueLabel}`,
            bodyHtml: `
              <p><strong>${escapeHtmlLite(tenantName)}</strong> is following up on an invoice.</p>
              ${emailFactsHtml([
                { label: 'Invoice', value: invoiceLabel },
                { label: 'Balance', value: balanceLabel },
                { label: 'Was due', value: dueLabel },
              ])}
              ${
                portalUrl
                  ? emailButtonHtml({
                      href: portalUrl,
                      label: 'Pay or view details',
                      color: brand.brandColor,
                    })
                  : `<p style="margin:0;">${escapeHtmlLite(cta)}</p>`
              }
            `.trim(),
          });
          const sent = await sendTransactionalEmail({
            to: contact.email,
            subject,
            text,
            html,
            ...emailDeliveryFields(brand),
          });
          if (sent.ok) {
            await logReminderSent(admin, {
              tenantId,
              invoiceId: inv.id,
              channel: 'email',
              kind: 'overdue',
            });
            emailsSent += 1;
          } else {
            errors.push(`invoice ${inv.id} email: ${sent.error}`);
          }
        }
      }

      if (smsAllowed && contact.phone && !contact.prefersEmailOnly) {
        if (
          await reminderAlreadySent(admin, {
            tenantId,
            invoiceId: inv.id,
            channel: 'sms',
            kind: 'overdue',
          })
        ) {
          skipped += 1;
        } else {
          const sent = await sendTransactionalSms({
            admin,
            tenantId,
            toPhone: contact.phone,
            payload: {
              purpose: 'invoice_overdue',
              tenantName,
              invoiceTitle: invoiceLabel,
              balance: balanceLabel,
              portalUrl: portalUrl ?? officeContact ?? tenantName,
            },
          });
          if (sent.ok) {
            await logReminderSent(admin, {
              tenantId,
              invoiceId: inv.id,
              channel: 'sms',
              kind: 'overdue',
            });
            smsSent += 1;
          } else if (!/duplicate key|unique constraint/i.test(sent.error)) {
            errors.push(`invoice ${inv.id} sms: ${sent.error}`);
          }
        }
      }
    }
  }

  return {
    tenantsChecked: opsRows?.length ?? 0,
    emailsSent,
    smsSent,
    skipped,
    errors,
  };
}
