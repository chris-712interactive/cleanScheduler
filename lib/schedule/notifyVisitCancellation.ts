import type { SupabaseClient } from '@supabase/supabase-js';
import { queueCleanerScheduleNotice } from '@/lib/email/notifyCleanerScheduleChanges';
import { notifyCustomerOfficeVisitCancelled } from '@/lib/email/officeVisitNotifications';
import { cancellationNoticeBody, recordVisitAlert } from '@/lib/schedule/visitAlerts';
import { loadCleanerScheduleVisitSnapshots } from '@/lib/schedule/loadCleanerScheduleVisits';
import type { Database } from '@/lib/supabase/database.types';
import { createHash } from 'node:crypto';
import { emailDeliveryFields, platformEmailBrand } from '@/lib/email/emailBrand';
import { emailSubjectLine } from '@/lib/email/emailSubject';
import { escapeHtmlLite } from '@/lib/email/escapeHtml';
import { isResendConfigured, sendTransactionalEmail } from '@/lib/email/resend';
import { isOutboundSuppressed } from '@/lib/outbound/suppression';
import { formatVisitWindow } from '@/lib/datetime/formatInTimeZone';
import { publicEnv } from '@/lib/env';

type Admin = SupabaseClient<Database>;

function officeKey(tenantId: string, visitId: string, kind: string): string {
  const digest = createHash('sha256')
    .update(`${tenantId}|${visitId}|${kind}`)
    .digest('hex')
    .slice(0, 24);
  return `visit-alert-${digest}`;
}

async function officeEmails(admin: Admin, tenantId: string): Promise<string[]> {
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
  const { data: members, error } = await admin
    .from('tenant_memberships')
    .select('user_id')
    .eq('tenant_id', tenantId)
    .eq('is_active', true)
    .in('role', ['owner', 'admin']);
  if (error || !members) return [];
  const emails = new Set<string>();
  if (authAdmin) {
    for (const member of members) {
      try {
        const { data } = await authAdmin.getUserById(member.user_id);
        const email = data.user?.email?.trim().toLowerCase() ?? '';
        if (email) emails.add(email);
      } catch {
        // A missing auth admin in tests must not block the cancellation.
      }
    }
  }
  if (emails.size === 0) {
    const { data } = await admin
      .from('tenant_onboarding_profiles')
      .select('owner_email, company_email')
      .eq('tenant_id', tenantId)
      .maybeSingle();
    for (const raw of [data?.owner_email, data?.company_email]) {
      const email = raw?.trim().toLowerCase() ?? '';
      if (email) emails.add(email);
    }
  }
  return [...emails];
}

async function emailOffice(
  admin: Admin,
  params: {
    tenantId: string;
    visitId: string;
    title: string;
    startsAt: string;
    endsAt: string;
    kind: 'visit_cancelled' | 'payment_failed';
    notice?: string;
  },
): Promise<void> {
  if (!isResendConfigured() && !isOutboundSuppressed()) return;
  const emails = await officeEmails(admin, params.tenantId);
  if (emails.length === 0) return;
  const { data: tenant } = await admin
    .from('tenants')
    .select('slug, name, timezone')
    .eq('id', params.tenantId)
    .maybeSingle();
  const when = formatVisitWindow(params.startsAt, params.endsAt, tenant?.timezone);
  const name = params.title.trim() || 'Visit';
  const cancelled = params.kind === 'visit_cancelled';
  const subject = cancelled ? `Visit cancelled: ${name}` : `Payment failed: ${name}`;
  const intro = cancelled
    ? `${name} was cancelled. ${params.notice ?? cancellationNoticeBody({ customerNotified: false, cleanersNotified: false })}`
    : `${name} is still on the schedule. The card hold failed. Retry the payment, contact the client, or cancel the visit.`;
  let href = '';
  try {
    const host = publicEnv.NEXT_PUBLIC_APP_DOMAIN;
    const proto = host.includes('localhost') || host.includes('lvh.me') ? 'http' : 'https';
    href = tenant?.slug ? `${proto}://${tenant.slug}.${host}/schedule` : '';
  } catch {
    href = '';
  }
  const text = [intro, '', `When: ${when}`, href ? `Schedule: ${href}` : '']
    .filter(Boolean)
    .join('\n');
  const html = `<p>${escapeHtmlLite(intro)}</p><p>${escapeHtmlLite(when)}</p>`;
  await Promise.all(
    emails.map((to) =>
      sendTransactionalEmail({
        to,
        subject: emailSubjectLine(subject),
        text,
        html,
        idempotencyKey: officeKey(params.tenantId, `${params.visitId}:${to}`, params.kind),
        ...emailDeliveryFields(platformEmailBrand()),
      }),
    ),
  );
}

/**
 * Tells the customer, the assigned cleaners, and the office that a visit was cancelled.
 * Callers that already sent the customer or cleaner note pass those flags false.
 * Failures are logged. The cancellation itself is not rolled back.
 */
export async function notifyVisitCancelled(
  admin: Admin,
  params: {
    tenantId: string;
    visitId: string;
    customerId: string;
    title: string;
    startsAt: string;
    endsAt: string;
    assigneeIds?: string[];
    actorUserId?: string | null;
    notifyCustomer?: boolean;
    notifyCleaners?: boolean;
    /** Set when the caller already sent the customer or cleaner note. */
    customerNotified?: boolean;
    cleanersNotified?: boolean;
  },
): Promise<void> {
  try {
    let customerNotified = params.customerNotified === true;
    if (params.notifyCustomer !== false) {
      const sent = await notifyCustomerOfficeVisitCancelled(admin, {
        tenantId: params.tenantId,
        customerId: params.customerId,
        visitId: params.visitId,
        title: params.title,
        startsAt: params.startsAt,
        endsAt: params.endsAt,
      });
      customerNotified = sent.emailed > 0;
    }

    const assigneeIds = params.assigneeIds ?? [];
    let cleanersNotified = params.cleanersNotified === true;
    if (params.notifyCleaners !== false && assigneeIds.length > 0) {
      cleanersNotified = true;
      const loaded = await loadCleanerScheduleVisitSnapshots(admin, params.tenantId, [
        params.visitId,
      ]);
      const before =
        loaded.ok && loaded.visits.length > 0
          ? loaded.visits
          : [
              {
                id: params.visitId,
                title: params.title,
                customerName: 'Customer',
                startsAt: params.startsAt,
                endsAt: params.endsAt,
                status: 'scheduled',
                routeSequence: null,
                assigneeIds,
              },
            ];
      queueCleanerScheduleNotice(admin, {
        tenantId: params.tenantId,
        actorUserId: params.actorUserId ?? null,
        before,
        after: before.map((row) => ({ ...row, status: 'cancelled' })),
      });
    }

    const notice = cancellationNoticeBody({ customerNotified, cleanersNotified });
    await recordVisitAlert(admin, {
      tenantId: params.tenantId,
      visitId: params.visitId,
      kind: 'visit_cancelled',
      visitTitle: params.title,
      userId: null,
      body: notice,
    });
    for (const userId of assigneeIds) {
      await recordVisitAlert(admin, {
        tenantId: params.tenantId,
        visitId: params.visitId,
        kind: 'visit_cancelled',
        visitTitle: params.title,
        userId,
        body: notice,
      });
    }
    try {
      await emailOffice(admin, {
        tenantId: params.tenantId,
        visitId: params.visitId,
        title: params.title,
        startsAt: params.startsAt,
        endsAt: params.endsAt,
        kind: 'visit_cancelled',
        notice,
      });
    } catch (emailError) {
      console.error(
        '[visitAlert] office email failed:',
        emailError instanceof Error ? emailError.message : 'unknown',
      );
    }
  } catch (error) {
    console.error(
      '[visitAlert] cancel notify failed:',
      error instanceof Error ? error.message : 'unknown',
    );
  }
}

/**
 * Marks a scheduled visit at risk after a card hold fails. The status stays scheduled.
 * A visit that is already at risk is not alerted again.
 */
export async function markVisitPaymentFailed(
  admin: Admin,
  params: { tenantId: string; visitId: string },
): Promise<void> {
  try {
    const { data: visit, error } = await admin
      .from('tenant_scheduled_visits')
      .select('id, title, starts_at, ends_at, status, schedule_risk')
      .eq('id', params.visitId)
      .eq('tenant_id', params.tenantId)
      .maybeSingle();
    if (error || !visit || visit.status !== 'scheduled') return;
    if (visit.schedule_risk === 'payment_failed') return;
    const saved = await admin
      .from('tenant_scheduled_visits')
      .update({ schedule_risk: 'payment_failed' })
      .eq('id', visit.id)
      .eq('tenant_id', params.tenantId)
      .eq('status', 'scheduled');
    if (saved.error) {
      if (!isMissingScheduleRisk(saved.error)) {
        console.error('[visitAlert] risk update failed:', saved.error.message);
      }
      return;
    }
    await emailOffice(admin, {
      tenantId: params.tenantId,
      visitId: visit.id,
      title: visit.title,
      startsAt: visit.starts_at,
      endsAt: visit.ends_at,
      kind: 'payment_failed',
    });
    await recordVisitAlert(admin, {
      tenantId: params.tenantId,
      visitId: visit.id,
      kind: 'payment_failed',
      visitTitle: visit.title,
      userId: null,
    });
  } catch (error) {
    console.error(
      '[visitAlert] payment risk failed:',
      error instanceof Error ? error.message : 'unknown',
    );
  }
}

/** Clears payment_failed after a later hold succeeds, or when the office dismisses it. */
export async function clearVisitPaymentRisk(
  admin: Admin,
  params: { tenantId: string; visitId: string },
): Promise<void> {
  const saved = await admin
    .from('tenant_scheduled_visits')
    .update({ schedule_risk: null })
    .eq('id', params.visitId)
    .eq('tenant_id', params.tenantId)
    .eq('schedule_risk', 'payment_failed');
  if (saved.error && !isMissingScheduleRisk(saved.error)) {
    console.error('[visitAlert] risk clear failed:', saved.error.message);
  }
}

function isMissingScheduleRisk(error: { code?: string; message?: string }): boolean {
  const text = error.message?.toLowerCase() ?? '';
  return error.code === '42703' || error.code === 'PGRST204' || text.includes('schedule_risk');
}
