import { escapeHtmlLite } from '@/lib/email/escapeHtml';
import { sendTransactionalEmail } from '@/lib/email/resend';
import { wrapTransactionalEmailHtml } from '@/lib/email/transactionalEmailLayout';
import {
  NEW_BUSINESS_LAUNCH_PROGRAM_NAME,
  NEW_BUSINESS_LAUNCH_TERMS_PATH,
} from '@/lib/programs/newBusinessLaunch';

export async function sendLaunchApplicationReceived(input: {
  to: string;
  businessLegalName: string;
  cycleMonth: string;
  applicationId: string;
  origin: string;
}): Promise<'sent' | 'suppressed' | 'failed'> {
  const termsUrl = `${input.origin}${NEW_BUSINESS_LAUNCH_TERMS_PATH}`;
  const cycleLabel = input.cycleMonth.slice(0, 7);
  const subject = `${NEW_BUSINESS_LAUNCH_PROGRAM_NAME}: application received`;
  const text = [
    `We received the ${NEW_BUSINESS_LAUNCH_PROGRAM_NAME} application for ${input.businessLegalName}.`,
    `It is in the ${cycleLabel} review cycle.`,
    'Selection is a monthly score on need, plan quality, and local impact. It is not a drawing.',
    'This email does not mean the business was selected.',
    `Terms: ${termsUrl}`,
  ].join('\n');
  const html = wrapTransactionalEmailHtml({
    preheader: `Application received for ${cycleLabel}.`,
    bodyHtml: `<p>We received the ${escapeHtmlLite(NEW_BUSINESS_LAUNCH_PROGRAM_NAME)} application for <strong>${escapeHtmlLite(input.businessLegalName)}</strong>.</p>
<p>It is in the ${escapeHtmlLite(cycleLabel)} review cycle. Selection is a monthly score on need, plan quality, and local impact. It is not a drawing.</p>
<p>This email does not mean the business was selected.</p>
<p><a href="${escapeHtmlLite(termsUrl)}">Read the program terms</a></p>`,
  });

  const result = await sendTransactionalEmail({
    to: input.to,
    subject,
    text,
    html,
    idempotencyKey: `launch-apply-${input.applicationId}`,
  });
  if (result.ok) return 'sent';
  if (result.suppressed) return 'suppressed';
  return 'failed';
}
