import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { loadSupportAuthorDisplayName } from '@/lib/messaging/supportMessageAuthor';
import { sendCustomerSupportMessageNotification } from '@/lib/tenant/supportMessageNotifications';
import { notifyTenantOfficeOfCustomerSupportMessage } from '@/lib/messaging/supportPushNotifications';

type AdminClient = SupabaseClient<Database>;

export const CUSTOMER_PORTAL_REQUEST_KINDS = [
  'cleaning',
  'profile_change',
  'property_change',
  'cancel',
] as const;

export type CustomerPortalRequestKind = (typeof CUSTOMER_PORTAL_REQUEST_KINDS)[number];

export const CUSTOMER_PORTAL_CHANGE_FIELDS = [
  'name',
  'email',
  'phone',
  'address',
  'other',
] as const;

export type CustomerPortalChangeField = (typeof CUSTOMER_PORTAL_CHANGE_FIELDS)[number];

export function isCustomerPortalRequestKind(value: string): value is CustomerPortalRequestKind {
  return (CUSTOMER_PORTAL_REQUEST_KINDS as readonly string[]).includes(value);
}

export function isCustomerPortalChangeField(value: string): value is CustomerPortalChangeField {
  return (CUSTOMER_PORTAL_CHANGE_FIELDS as readonly string[]).includes(value);
}

export function customerPortalRequestSubject(input: {
  kind: CustomerPortalRequestKind;
  changeField?: CustomerPortalChangeField | null;
}): string {
  if (input.kind === 'cleaning') return 'Request: cleaning';
  if (input.kind === 'cancel') return 'Request: cancel visit';
  if (input.kind === 'property_change') return 'Request: change property details';
  if (input.changeField === 'phone') return 'Request: change phone number';
  if (input.changeField === 'email') return 'Request: change email';
  if (input.changeField === 'name') return 'Request: change name';
  if (input.changeField === 'address') return 'Request: change address';
  return 'Request: change contact details';
}

export function customerPortalRequestBody(input: {
  kind: CustomerPortalRequestKind;
  propertyLabel?: string | null;
  serviceLabel?: string | null;
  preferredDates?: string | null;
  changeField?: CustomerPortalChangeField | null;
  visitWhen?: string | null;
  details: string;
}): string {
  const lines: string[] = [];
  if (input.kind === 'cleaning') {
    lines.push('The customer asked for a cleaning.');
    if (input.propertyLabel) lines.push(`Property: ${input.propertyLabel}`);
    if (input.serviceLabel) lines.push(`Service: ${input.serviceLabel}`);
    if (input.preferredDates) lines.push(`Preferred days or dates: ${input.preferredDates}`);
  } else if (input.kind === 'cancel') {
    lines.push('The customer asked to cancel a visit. The office approves the cancellation.');
    if (input.visitWhen) lines.push(`Visit: ${input.visitWhen}`);
  } else if (input.kind === 'property_change') {
    lines.push('The customer asked to update property details.');
    if (input.propertyLabel) lines.push(`Property: ${input.propertyLabel}`);
  } else {
    lines.push('The customer asked to update contact details.');
    if (input.changeField) lines.push(`Field: ${input.changeField}`);
  }
  if (input.details.trim()) {
    lines.push('');
    lines.push(input.details.trim());
  }
  return lines.join('\n');
}

export function missingCustomerPortalRequestsTable(
  error: {
    code?: string | null;
    message?: string | null;
  } | null,
): boolean {
  const message = error?.message ?? '';
  return (
    error?.code === '42P01' ||
    error?.code === 'PGRST205' ||
    (/customer_portal_requests/i.test(message) &&
      /schema cache|does not exist|Could not find/i.test(message))
  );
}

export async function createCustomerPortalRequest(
  admin: AdminClient,
  input: {
    tenantId: string;
    customerId: string;
    userId: string;
    kind: CustomerPortalRequestKind;
    propertyId?: string | null;
    visitId?: string | null;
    changeField?: CustomerPortalChangeField | null;
    serviceLabel?: string | null;
    preferredDates?: string | null;
    details: string;
    propertyLabel?: string | null;
    visitWhen?: string | null;
  },
): Promise<{ threadId: string } | { error: string }> {
  const subject = customerPortalRequestSubject({
    kind: input.kind,
    changeField: input.changeField,
  });
  const body = customerPortalRequestBody({
    kind: input.kind,
    propertyLabel: input.propertyLabel,
    serviceLabel: input.serviceLabel,
    preferredDates: input.preferredDates,
    changeField: input.changeField,
    visitWhen: input.visitWhen,
    details: input.details,
  });

  const { data: thread, error: threadError } = await admin
    .from('customer_support_threads')
    .insert({
      tenant_id: input.tenantId,
      customer_id: input.customerId,
      subject,
    })
    .select('id')
    .single();

  if (threadError || !thread) {
    return { error: 'Could not send that request. Try again.' };
  }

  const authorDisplayName = await loadSupportAuthorDisplayName(admin, input.userId);
  const { error: messageError } = await admin.from('customer_support_messages').insert({
    thread_id: thread.id,
    author_user_id: input.userId,
    author_display_name: authorDisplayName,
    body,
    is_from_customer: true,
  });
  if (messageError) {
    return { error: 'Could not send that request. Try again.' };
  }

  const { error: requestError } = await admin.from('customer_portal_requests').insert({
    tenant_id: input.tenantId,
    customer_id: input.customerId,
    property_id: input.propertyId ?? null,
    visit_id: input.visitId ?? null,
    thread_id: thread.id,
    kind: input.kind,
    change_field: input.changeField ?? null,
    service_label: input.serviceLabel ?? null,
    preferred_dates: input.preferredDates ?? null,
    details: input.details,
    status: 'new',
    created_by_user_id: input.userId,
  });

  if (requestError) {
    if (missingCustomerPortalRequestsTable(requestError)) {
      return { error: 'Requests are not available yet. Send a message to your provider instead.' };
    }
    return { error: 'Could not save that request. Try again.' };
  }

  await sendCustomerSupportMessageNotification(admin, 'thread_created', {
    tenantId: input.tenantId,
    threadId: thread.id,
    customerId: input.customerId,
    subject,
    body,
  });
  await notifyTenantOfficeOfCustomerSupportMessage(admin, {
    tenantId: input.tenantId,
    threadId: thread.id,
    authorUserId: input.userId,
    subject,
    body,
  });

  return { threadId: thread.id };
}
