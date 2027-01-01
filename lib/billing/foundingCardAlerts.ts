import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { emailDeliveryFields, platformEmailBrand } from '@/lib/email/emailBrand';
import { isResendConfigured, sendTransactionalEmail } from '@/lib/email/resend';
import { wrapTransactionalEmailHtml } from '@/lib/email/transactionalEmailLayout';
import { LEGAL_CONTACT_EMAIL } from '@/lib/legal/site';
import { retryPendingFoundingCardShutdowns } from '@/lib/billing/foundingCardShutdown';

type Admin = SupabaseClient<Database>;

export async function deliverFoundingCardAlerts(
  admin: Admin,
): Promise<{ sent: number; failed: number }> {
  await retryPendingFoundingCardShutdowns(admin);
  const { data, error } = await admin.rpc('founding_card_claim_alerts', { p_limit: 20 });
  if (error || !data) return { sent: 0, failed: 0 };

  let sent = 0;
  let failed = 0;
  for (const alert of data) {
    const { data: tenant } = await admin
      .from('tenants')
      .select('slug, name')
      .eq('id', alert.tenant_id)
      .maybeSingle();
    const slug = tenant?.slug ?? alert.tenant_id;
    if (!isResendConfigured()) {
      await admin
        .from('founding_card_alerts')
        .update({ last_error: 'Resend is not configured.' })
        .eq('id', alert.id);
      failed += 1;
      continue;
    }
    const subject = `[Clean Scheduler] Founding card alert — ${slug}`;
    const text = [
      `Workspace: ${tenant?.name ?? slug}`,
      `Slug: ${slug}`,
      `Reason: ${alert.kind}`,
      alert.detail,
      `Admin: /tenants/${slug}`,
    ].join('\n');
    const delivered = await sendTransactionalEmail({
      to: LEGAL_CONTACT_EMAIL,
      subject,
      text,
      html: wrapTransactionalEmailHtml({
        preheader: 'Founding card payments need a review',
        bodyHtml: `<p>${text.replaceAll('\n', '<br/>')}</p>`,
      }),
      ...emailDeliveryFields(platformEmailBrand()),
    });
    if (!delivered.ok) {
      await admin
        .from('founding_card_alerts')
        .update({ last_error: delivered.error.slice(0, 500) })
        .eq('id', alert.id);
      failed += 1;
      continue;
    }
    await admin
      .from('founding_card_alerts')
      .update({ sent_at: new Date().toISOString(), last_error: null })
      .eq('id', alert.id);
    sent += 1;
  }
  return { sent, failed };
}
