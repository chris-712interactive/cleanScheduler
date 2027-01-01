'use server';

import { redirect } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase/server';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { denyUnlessCustomerInvoiceManage } from '@/lib/tenant/assertMembershipPermission';
import { sendTenantInvoiceEmailForInvoice } from '@/lib/billing/sendTenantInvoiceEmail';
import {
  invoiceReminderOnCooldown,
  MANUAL_INVOICE_REMINDER_KIND,
} from '@/lib/billing/invoiceReminderCooldown';

export async function sendTenantInvoiceEmailAction(formData: FormData): Promise<void> {
  const tenantSlug = String(formData.get('tenant_slug') ?? '').trim();
  const invoiceId = String(formData.get('invoice_id') ?? '').trim();
  const membership = await requireTenantPortalAccess(tenantSlug, `/billing/invoices/${invoiceId}`);
  const denied = await denyUnlessCustomerInvoiceManage(membership);
  if (denied) {
    redirect(`/billing/invoices/${invoiceId}?error=${encodeURIComponent(denied)}`);
  }
  const admin = createAdminClient();

  const sent = await sendTenantInvoiceEmailForInvoice(admin, {
    tenantId: membership.tenantId,
    tenantSlug: membership.tenantSlug,
    invoiceId,
  });

  if (!sent.ok) {
    redirect(`/billing/invoices/${invoiceId}?error=${encodeURIComponent(sent.error)}`);
  }

  redirect(`/billing/invoices/${invoiceId}?email=sent`);
}

export async function sendTenantInvoiceReminderAction(formData: FormData): Promise<void> {
  const tenantSlug = String(formData.get('tenant_slug') ?? '').trim();
  const invoiceId = String(formData.get('invoice_id') ?? '').trim();
  const membership = await requireTenantPortalAccess(tenantSlug, `/billing/invoices/${invoiceId}`);
  const denied = await denyUnlessCustomerInvoiceManage(membership);
  if (denied) {
    redirect(`/billing/invoices/${invoiceId}?error=${encodeURIComponent(denied)}`);
  }
  const admin = createAdminClient();

  const { data: lastReminder } = await admin
    .from('tenant_invoice_reminder_log')
    .select('created_at')
    .eq('tenant_id', membership.tenantId)
    .eq('invoice_id', invoiceId)
    .eq('channel', 'email')
    .eq('reminder_kind', MANUAL_INVOICE_REMINDER_KIND)
    .maybeSingle();
  if (invoiceReminderOnCooldown(lastReminder?.created_at)) {
    redirect(
      `/billing/invoices/${invoiceId}?error=${encodeURIComponent('A reminder was already sent for this invoice in the last hour.')}`,
    );
  }

  const sent = await sendTenantInvoiceEmailForInvoice(admin, {
    tenantId: membership.tenantId,
    tenantSlug: membership.tenantSlug,
    invoiceId,
  });

  if (!sent.ok) {
    redirect(`/billing/invoices/${invoiceId}?error=${encodeURIComponent(sent.error)}`);
  }

  if (lastReminder) {
    await admin
      .from('tenant_invoice_reminder_log')
      .update({ created_at: new Date().toISOString() })
      .eq('tenant_id', membership.tenantId)
      .eq('invoice_id', invoiceId)
      .eq('channel', 'email')
      .eq('reminder_kind', MANUAL_INVOICE_REMINDER_KIND);
  } else {
    await admin.from('tenant_invoice_reminder_log').insert({
      tenant_id: membership.tenantId,
      invoice_id: invoiceId,
      channel: 'email',
      reminder_kind: MANUAL_INVOICE_REMINDER_KIND,
    });
  }

  redirect(`/billing/invoices/${invoiceId}?email=sent`);
}
