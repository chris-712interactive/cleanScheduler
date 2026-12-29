import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/supabase/server';
import { isFeatureEnabled, resolveTenantEntitlementPlan } from '@/lib/billing/entitlements';
import { loadTextingBilling } from '@/lib/billing/loadTextingBilling';
import { canUseTexting } from '@/lib/billing/tenantSubscriptionAccess';
import { customerContactForVisit } from '@/lib/customers/customerContact';
import type { Database } from '@/lib/supabase/database.types';
import {
  emailDeliveryFields,
  loadTenantEmailBrand,
  tenantEmailBrand,
} from '@/lib/email/emailBrand';
import { escapeHtmlLite } from '@/lib/email/escapeHtml';
import { isResendConfigured, sendTransactionalEmail } from '@/lib/email/resend';
import { emailFactsHtml, wrapTransactionalEmailHtml } from '@/lib/email/transactionalEmailLayout';
import { sendTransactionalSms } from '@/lib/sms/sendTransactionalSms';
import { isSentDmConfigured } from '@/lib/sms/sentDmServer';

type Admin = SupabaseClient<Database>;

function reminderWindow(): { fromIso: string; toIso: string } {
  const now = Date.now();
  const from = new Date(now + 23 * 60 * 60 * 1000);
  const to = new Date(now + 25 * 60 * 60 * 1000);
  return { fromIso: from.toISOString(), toIso: to.toISOString() };
}

async function reminderAlreadyLogged(
  admin: Admin,
  params: { tenantId: string; visitId: string; channel: 'email' | 'sms' },
): Promise<boolean> {
  const { data } = await admin
    .from('tenant_visit_reminder_log')
    .select('id')
    .eq('tenant_id', params.tenantId)
    .eq('visit_id', params.visitId)
    .eq('channel', params.channel)
    .maybeSingle();
  return !!data;
}

async function logVisitReminder(
  admin: Admin,
  params: { tenantId: string; visitId: string; channel: 'email' | 'sms' },
): Promise<void> {
  await admin.from('tenant_visit_reminder_log').insert({
    tenant_id: params.tenantId,
    visit_id: params.visitId,
    channel: params.channel,
  });
}

function formatVisitWhen(startsAt: string): string {
  return new Date(startsAt).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/**
 * Sends ~24h-before visit reminders for all tenants that opted in.
 * Email: all plans with emailVisitReminders. SMS: Pro + paid only.
 */
export async function sendVisitRemindersForAllTenants(): Promise<{
  tenantsChecked: number;
  emailsSent: number;
  smsSent: number;
  skipped: number;
  errors: string[];
}> {
  const admin = createAdminClient();
  const { fromIso, toIso } = reminderWindow();

  const { data: opsRows, error: opsErr } = await admin
    .from('tenant_operational_settings')
    .select('tenant_id, email_notify_visit_reminder, sms_notify_visit_reminder')
    .or('email_notify_visit_reminder.eq.true,sms_notify_visit_reminder.eq.true');

  if (opsErr) {
    throw new Error(opsErr.message);
  }

  let emailsSent = 0;
  let smsSent = 0;
  let skipped = 0;
  const errors: string[] = [];

  for (const row of opsRows ?? []) {
    const tenantId = row.tenant_id;
    const [billing, plan] = await Promise.all([
      loadTextingBilling(admin, tenantId),
      resolveTenantEntitlementPlan(admin, tenantId),
    ]);

    const emailAllowed =
      row.email_notify_visit_reminder && isFeatureEnabled(plan, 'emailVisitReminders');
    const smsAllowed =
      row.sms_notify_visit_reminder &&
      isFeatureEnabled(plan, 'smsCommunication') &&
      canUseTexting(billing.status, billing.rawStripeStatus) &&
      isSentDmConfigured();

    if (!emailAllowed && !smsAllowed) {
      skipped += 1;
      continue;
    }

    const brand =
      (await loadTenantEmailBrand(admin, tenantId)) ??
      tenantEmailBrand({ name: 'Your cleaning provider' });
    const tenantName = brand.name;

    const visitQuery = await admin
      .from('tenant_scheduled_visits')
      .select('id, title, starts_at, customer_id, visit_reminders_enabled')
      .eq('tenant_id', tenantId)
      .eq('status', 'scheduled')
      .gte('starts_at', fromIso)
      .lt('starts_at', toIso);

    let visits: Array<{
      id: string;
      title: string;
      starts_at: string;
      customer_id: string;
      visit_reminders_enabled?: boolean;
    }> | null = visitQuery.data;
    let visitErr = visitQuery.error;
    if (visitErr && /visit_reminders_enabled/i.test(visitErr.message)) {
      const fallback = await admin
        .from('tenant_scheduled_visits')
        .select('id, title, starts_at, customer_id')
        .eq('tenant_id', tenantId)
        .eq('status', 'scheduled')
        .gte('starts_at', fromIso)
        .lt('starts_at', toIso);
      visits = fallback.data;
      visitErr = fallback.error;
    }

    if (visitErr) {
      errors.push(`tenant ${tenantId}: ${visitErr.message}`);
      continue;
    }

    for (const visit of visits ?? []) {
      if ('visit_reminders_enabled' in visit && visit.visit_reminders_enabled === false) {
        skipped += 1;
        continue;
      }
      const contact = await customerContactForVisit(admin, visit.customer_id);
      const when = formatVisitWhen(visit.starts_at);

      if (emailAllowed && contact.email && isResendConfigured()) {
        if (
          await reminderAlreadyLogged(admin, {
            tenantId,
            visitId: visit.id,
            channel: 'email',
          })
        ) {
          skipped += 1;
        } else {
          const subject = `Reminder: upcoming visit with ${tenantName}`;
          const text = `${tenantName}: Reminder — "${visit.title}" is scheduled for ${when}. Reply to this email if you need to reschedule.`;
          const html = wrapTransactionalEmailHtml({
            brand,
            preheader: `${visit.title} is scheduled for ${when}`,
            bodyHtml: `
              <p>This is a reminder from <strong>${escapeHtmlLite(tenantName)}</strong>.</p>
              ${emailFactsHtml([
                { label: 'Visit', value: visit.title },
                { label: 'When', value: when },
              ])}
              <p style="margin:0;">Reply to this email if you need to reschedule.</p>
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
            await logVisitReminder(admin, {
              tenantId,
              visitId: visit.id,
              channel: 'email',
            });
            emailsSent += 1;
          } else {
            errors.push(`visit ${visit.id} email: ${sent.error}`);
          }
        }
      } else if (emailAllowed && !contact.email) {
        skipped += 1;
      }

      if (smsAllowed && contact.phone && !contact.prefersEmailOnly) {
        const { data: alreadySms } = await admin
          .from('tenant_sms_messages')
          .select('id')
          .eq('tenant_id', tenantId)
          .eq('related_visit_id', visit.id)
          .eq('purpose', 'visit_reminder')
          .eq('status', 'sent')
          .maybeSingle();

        if (
          alreadySms ||
          (await reminderAlreadyLogged(admin, {
            tenantId,
            visitId: visit.id,
            channel: 'sms',
          }))
        ) {
          skipped += 1;
          continue;
        }

        const sent = await sendTransactionalSms({
          admin,
          tenantId,
          toPhone: contact.phone,
          payload: {
            purpose: 'visit_reminder',
            tenantName,
            visitTitle: visit.title,
            when,
          },
          relatedVisitId: visit.id,
        });

        if (sent.ok) {
          await logVisitReminder(admin, {
            tenantId,
            visitId: visit.id,
            channel: 'sms',
          });
          smsSent += 1;
        } else if (/duplicate key|unique constraint/i.test(sent.error)) {
          skipped += 1;
        } else {
          errors.push(`visit ${visit.id} sms: ${sent.error}`);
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
