import { PLATFORM_SUPPORT_CATEGORY_LABEL } from '@/lib/admin/platformSupportLabels';
import { emailButtonHtml, wrapTransactionalEmailHtml } from '@/lib/email/transactionalEmailLayout';
import { sendTransactionalEmail } from '@/lib/email/resend';
import { serverEnv } from '@/lib/env';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';
import { isOutboundSuppressed } from '@/lib/outbound/suppression';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function previewBody(body: string, max = 400): string {
  const oneLine = body.replace(/\s+/g, ' ').trim();
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
}

export function platformSupportNotifyAddress(): string | null {
  const raw = serverEnv.PLATFORM_SUPPORT_NOTIFY_EMAIL?.trim().toLowerCase() ?? '';
  return raw || null;
}

async function sendFounderSupportEmail(params: {
  ticketId: string;
  tenantName: string;
  tenantSlug: string;
  subject: string;
  category: string;
  body: string;
  kind: 'opened' | 'reply';
  messageId?: string;
}): Promise<void> {
  const to = platformSupportNotifyAddress();
  if (!to) return;
  if (isOutboundSuppressed()) return;

  const categoryLabel = PLATFORM_SUPPORT_CATEGORY_LABEL[params.category] ?? params.category;
  const preview = previewBody(params.body);
  const inboxUrl = `${getPublicOrigin('admin')}/support`;
  const opened = params.kind === 'opened';
  const subjectLine = opened
    ? `New support ticket: ${params.subject}`
    : `Support ticket reply: ${params.subject}`;
  const action = opened
    ? 'opened a platform support ticket'
    : 'replied on a platform support ticket';
  const text = [
    `${params.tenantName} (${params.tenantSlug}) ${action}.`,
    '',
    `Category: ${categoryLabel}`,
    `Subject: ${params.subject}`,
    '',
    preview,
    '',
    `Open the inbox: ${inboxUrl}`,
  ].join('\n');
  const html = wrapTransactionalEmailHtml({
    preheader: opened
      ? `${params.tenantName} opened a support ticket`
      : `${params.tenantName} replied on a support ticket`,
    bodyHtml: `
        <p><strong>${escapeHtml(params.tenantName)}</strong> (${escapeHtml(params.tenantSlug)}) ${action}.</p>
        <p>${escapeHtml(categoryLabel)} · ${escapeHtml(params.subject)}</p>
        <p>${escapeHtml(preview)}</p>
        ${emailButtonHtml({ href: inboxUrl, label: 'Open support inbox' })}
      `.trim(),
  });

  const idempotencyKey = opened
    ? `platform-support-ticket-${params.ticketId}`
    : `platform-support-ticket-reply-${params.messageId ?? params.ticketId}`;

  const sent = await sendTransactionalEmail({
    to,
    subject: subjectLine,
    text,
    html,
    fromName: 'Clean Scheduler',
    idempotencyKey,
  });
  if (!sent.ok) {
    console.error('[notifyPlatformSupportTicket] email failed:', sent.error);
  }
}

/**
 * Emails the configured founder address when a workspace opens a platform ticket.
 * Mail failure, a missing address, and outbound suppression do not throw.
 */
export async function notifyFounderOfNewPlatformSupportTicket(params: {
  ticketId: string;
  tenantName: string;
  tenantSlug: string;
  subject: string;
  category: string;
  body: string;
}): Promise<void> {
  try {
    await sendFounderSupportEmail({ ...params, kind: 'opened' });
  } catch (err) {
    console.error('[notifyPlatformSupportTicket] email failed:', err);
  }
}

/**
 * Emails the configured founder address when a workspace replies on an existing ticket.
 * Mail failure, a missing address, and outbound suppression do not throw.
 */
export async function notifyFounderOfPlatformSupportTicketReply(params: {
  ticketId: string;
  messageId: string;
  tenantName: string;
  tenantSlug: string;
  subject: string;
  category: string;
  body: string;
}): Promise<void> {
  try {
    await sendFounderSupportEmail({ ...params, kind: 'reply' });
  } catch (err) {
    console.error('[notifyPlatformSupportTicket] email failed:', err);
  }
}
