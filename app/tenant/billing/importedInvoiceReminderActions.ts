'use server';

import { revalidatePath } from 'next/cache';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { createAdminClient } from '@/lib/supabase/server';
import { tenantRoleError } from '@/lib/auth/tenantRoleAccess';
import { denyUnlessMembershipPermission } from '@/lib/tenant/assertMembershipPermission';
import {
  BILLING_IMPORT_MIGRATION_MESSAGE,
  isMissingBillingImportSchema,
} from '@/lib/tenant/billingImport/schema';

export async function setImportedInvoiceRemindersAction(formData: FormData): Promise<void> {
  const tenantSlug = String(formData.get('tenant_slug') ?? '').trim();
  const invoiceId = String(formData.get('invoice_id') ?? '').trim();
  const enabled = String(formData.get('enabled') ?? '') === 'on';
  const membership = await requireTenantPortalAccess(tenantSlug, `/billing/invoices/${invoiceId}`);
  if (tenantRoleError(membership.role, 'admin')) return;
  const denied = await denyUnlessMembershipPermission(membership, 'billing.manage');
  if (denied) return;
  const admin = createAdminClient();
  const { error } = await admin
    .from('tenant_invoices')
    .update({ imported_reminders_enabled: enabled })
    .eq('id', invoiceId)
    .eq('tenant_id', membership.tenantId)
    .not('imported_invoice_id', 'is', null);
  if (error && isMissingBillingImportSchema(error)) {
    throw new Error(BILLING_IMPORT_MIGRATION_MESSAGE);
  }
  revalidatePath(`/tenant/billing/invoices/${invoiceId}`, 'page');
}
