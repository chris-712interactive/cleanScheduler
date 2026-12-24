import { createHash, randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { assertMeteredLimit, isLimitExceededError } from '@/lib/billing/checkLimit';
import { inferInvoicePropertyId } from '@/lib/billing/invoiceProperty';
import {
  propertyHasCoverageSubscription,
  recordCoverageCancellation,
} from '@/lib/billing/applySubscriptionCoverage';
import {
  notifyCustomerOfficeVisitCreated,
  notifyCustomerOfficeVisitRescheduled,
} from '@/lib/email/officeVisitNotifications';
import { emitVisitWebhookEvent } from '@/lib/integrations/emitVisitWebhook';
import {
  parseCancelVisit,
  parseCreateCustomer,
  parseCreateInvoice,
  parseCreateQuote,
  parseCreateVisit,
  parseIdempotencyHeader,
  parseUpdateCustomer,
  parseUpdateInvoice,
  parseUpdateQuote,
  parseUpdateVisit,
} from '@/lib/integrations/tenantApiWriteInput';
import { parseRecordId } from '@/lib/mcp/access';
import { notifyVisitCancelled } from '@/lib/schedule/notifyVisitCancellation';
import { applyVisitScheduleTime } from '@/lib/schedule/applyVisitScheduleTime';
import { loadTenantTimezone } from '@/lib/schedule/memberScheduleProfile';
import type { Database, Json } from '@/lib/supabase/database.types';
import { syncedFullNameFromParts } from '@/lib/tenant/customerIdentityName';
import { defaultPropertyKindForTenant } from '@/lib/tenant/loadTenantServiceSegment';
import { ensureTenantQuotePipelineStages } from '@/lib/tenant/quotePipelineStages';
import { PENDING_PROPERTY_GEOCODE } from '@/lib/geo/propertyGeocodePatch';

type Db = SupabaseClient<Database>;

export type TenantApiWriteAction =
  | 'create_customer'
  | 'update_customer'
  | 'create_visit'
  | 'update_visit'
  | 'cancel_visit'
  | 'create_quote'
  | 'update_quote'
  | 'create_invoice'
  | 'update_invoice';

export type WriteHttpResult = {
  status: number;
  body: Record<string, unknown>;
};

type Claim =
  | { kind: 'fresh'; id: string }
  | { kind: 'replay'; body: Record<string, unknown> }
  | { kind: 'error'; status: number; error: string };

const IDEMPOTENCY_INPUT_MISMATCH = 'That Idempotency-Key was already used with different input.';
const MIGRATION_ERROR = 'Apply migration 0175_tenant_api_writes.sql before using REST writes.';

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}

export function tenantApiWriteFingerprint(body: Record<string, unknown>): string {
  return createHash('sha256').update(canonicalJson(body)).digest('hex');
}

function tableMissing(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false;
  const message = (error.message ?? '').toLowerCase();
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    message.includes('tenant_api_write_requests') ||
    message.includes('0175')
  );
}

function fail(status: number, error: string): WriteHttpResult {
  return { status, body: { error } };
}

async function claimWrite(
  admin: Db,
  tenantId: string,
  apiKeyId: string,
  action: TenantApiWriteAction,
  key: string | null,
  body: Record<string, unknown>,
): Promise<Claim> {
  if (!key) return { kind: 'fresh', id: '' };
  const fingerprint = tenantApiWriteFingerprint(body);
  const inserted = await admin
    .from('tenant_api_write_requests')
    .insert({
      tenant_id: tenantId,
      api_key_id: apiKeyId,
      action,
      idempotency_key: key,
      result: {},
      request_fingerprint: fingerprint,
    })
    .select('id')
    .maybeSingle();
  if (inserted.data?.id) return { kind: 'fresh', id: inserted.data.id };
  if (inserted.error && tableMissing(inserted.error)) {
    return { kind: 'error', status: 503, error: MIGRATION_ERROR };
  }
  if (inserted.error && inserted.error.code !== '23505') {
    throw inserted.error;
  }
  const existing = await admin
    .from('tenant_api_write_requests')
    .select('result, completed_at, tenant_id, request_fingerprint')
    .eq('tenant_id', tenantId)
    .eq('api_key_id', apiKeyId)
    .eq('action', action)
    .eq('idempotency_key', key)
    .maybeSingle();
  if (existing.error) throw existing.error;
  const row = existing.data;
  if (!row || row.tenant_id !== tenantId) {
    return {
      kind: 'error',
      status: 409,
      error: 'That request is already running. Retry with the same Idempotency-Key.',
    };
  }
  if (row.request_fingerprint && row.request_fingerprint !== fingerprint) {
    return { kind: 'error', status: 409, error: IDEMPOTENCY_INPUT_MISMATCH };
  }
  if (
    !row.completed_at ||
    !row.result ||
    typeof row.result !== 'object' ||
    Array.isArray(row.result)
  ) {
    return {
      kind: 'error',
      status: 409,
      error: 'That request is already running. Retry with the same Idempotency-Key.',
    };
  }
  return { kind: 'replay', body: { ...(row.result as Record<string, unknown>), replayed: true } };
}

const AUDIT_RESULT_KEYS = new Set([
  'id',
  'customer_id',
  'visit_id',
  'quote_id',
  'invoice_id',
  'status',
  'updated',
  'starts_at',
  'ends_at',
  'amount_cents',
]);

function auditSafeResult(body: Record<string, unknown>): Record<string, unknown> {
  const stored: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (AUDIT_RESULT_KEYS.has(key)) stored[key] = value;
  }
  return stored;
}

async function finishClaim(
  admin: Db,
  tenantId: string,
  apiKeyId: string,
  claim: Claim,
  action: TenantApiWriteAction,
  key: string | null,
  body: Record<string, unknown>,
  targetId: string | null,
): Promise<void> {
  const stored = auditSafeResult(body);
  if (claim.kind === 'fresh' && claim.id) {
    const { error } = await admin
      .from('tenant_api_write_requests')
      .update({
        result: stored as Json,
        target_id: targetId,
        completed_at: new Date().toISOString(),
      })
      .eq('id', claim.id)
      .eq('tenant_id', tenantId);
    if (error) throw error;
    return;
  }
  const auditKey = key ?? `auto_${randomBytes(12).toString('base64url')}`;
  const { error } = await admin.from('tenant_api_write_requests').insert({
    tenant_id: tenantId,
    api_key_id: apiKeyId,
    action,
    idempotency_key: auditKey,
    target_id: targetId,
    result: stored as Json,
    completed_at: new Date().toISOString(),
  });
  if (error && !tableMissing(error)) throw error;
}

async function releaseClaim(admin: Db, tenantId: string, claim: Claim): Promise<void> {
  if (claim.kind !== 'fresh' || !claim.id) return;
  await admin
    .from('tenant_api_write_requests')
    .delete()
    .eq('id', claim.id)
    .eq('tenant_id', tenantId);
}

async function customerInTenant(admin: Db, tenantId: string, customerId: string): Promise<boolean> {
  const { data, error } = await admin
    .from('customers')
    .select('id, tenant_id')
    .eq('id', customerId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (error) throw error;
  return Boolean(data && data.tenant_id === tenantId);
}

async function rollbackCustomer(
  admin: Db,
  tenantId: string,
  customerId: string,
  identityId: string,
): Promise<void> {
  await admin
    .from('tenant_customer_properties')
    .delete()
    .eq('customer_id', customerId)
    .eq('tenant_id', tenantId);
  await admin
    .from('tenant_customer_profiles')
    .delete()
    .eq('customer_id', customerId)
    .eq('tenant_id', tenantId);
  await admin
    .from('customer_tenant_links')
    .delete()
    .eq('customer_id', customerId)
    .eq('tenant_id', tenantId);
  await admin.from('customers').delete().eq('id', customerId).eq('tenant_id', tenantId);
  await admin.from('customer_identities').delete().eq('id', identityId);
}

export async function executeTenantApiWrite(params: {
  admin: Db;
  tenantId: string;
  apiKeyId: string;
  action: TenantApiWriteAction;
  request: Request;
  body: Record<string, unknown>;
  recordId?: string;
}): Promise<WriteHttpResult> {
  const create = params.action.startsWith('create_');
  const key = parseIdempotencyHeader(params.request, create);
  if (key && typeof key === 'object') return fail(400, key.error);

  const claim = await claimWrite(
    params.admin,
    params.tenantId,
    params.apiKeyId,
    params.action,
    key,
    params.body,
  );
  if (claim.kind === 'error') return fail(claim.status, claim.error);
  if (claim.kind === 'replay') return { status: 200, body: claim.body };

  try {
    const result = await runWrite(params);
    if (result.status >= 400) {
      await releaseClaim(params.admin, params.tenantId, claim);
      return result;
    }
    const targetId =
      typeof result.body.id === 'string'
        ? result.body.id
        : typeof result.body.customer_id === 'string'
          ? result.body.customer_id
          : typeof result.body.visit_id === 'string'
            ? result.body.visit_id
            : typeof result.body.quote_id === 'string'
              ? result.body.quote_id
              : typeof result.body.invoice_id === 'string'
                ? result.body.invoice_id
                : (params.recordId ?? null);
    await finishClaim(
      params.admin,
      params.tenantId,
      params.apiKeyId,
      claim,
      params.action,
      key,
      result.body,
      targetId,
    );
    return result;
  } catch (error) {
    await releaseClaim(params.admin, params.tenantId, claim);
    throw error;
  }
}

async function runWrite(params: {
  admin: Db;
  tenantId: string;
  action: TenantApiWriteAction;
  body: Record<string, unknown>;
  recordId?: string;
}): Promise<WriteHttpResult> {
  switch (params.action) {
    case 'create_customer':
      return createCustomer(params.admin, params.tenantId, params.body);
    case 'update_customer':
      return updateCustomer(params.admin, params.tenantId, params.recordId, params.body);
    case 'create_visit':
      return createVisit(params.admin, params.tenantId, params.body);
    case 'update_visit':
      return updateVisit(params.admin, params.tenantId, params.recordId, params.body);
    case 'cancel_visit':
      return cancelVisit(params.admin, params.tenantId, params.recordId, params.body);
    case 'create_quote':
      return createQuote(params.admin, params.tenantId, params.body);
    case 'update_quote':
      return updateQuote(params.admin, params.tenantId, params.recordId, params.body);
    case 'create_invoice':
      return createInvoice(params.admin, params.tenantId, params.body);
    case 'update_invoice':
      return updateInvoice(params.admin, params.tenantId, params.recordId, params.body);
  }
}

async function createCustomer(
  admin: Db,
  tenantId: string,
  body: Record<string, unknown>,
): Promise<WriteHttpResult> {
  const input = parseCreateCustomer(body);
  if ('error' in input) return fail(400, input.error);
  try {
    await assertMeteredLimit(admin, tenantId, 'maxActiveCustomers', 1);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Plan limit reached.';
    return fail(isLimitExceededError(error) ? 403 : 400, message);
  }
  const fullName = syncedFullNameFromParts(input.firstName, input.lastName);
  const identityInsert = await admin
    .from('customer_identities')
    .insert({
      email: input.email,
      first_name: input.firstName,
      last_name: input.lastName || null,
      full_name: fullName,
      phone: input.phone,
    })
    .select('id')
    .single();
  if (identityInsert.error || !identityInsert.data) {
    return fail(500, 'Could not create that customer.');
  }
  const identityId = identityInsert.data.id;
  const customerInsert = await admin
    .from('customers')
    .insert({
      tenant_id: tenantId,
      customer_identity_id: identityId,
      status: 'active',
    })
    .select('id, tenant_id')
    .single();
  if (customerInsert.error || !customerInsert.data || customerInsert.data.tenant_id !== tenantId) {
    await admin.from('customer_identities').delete().eq('id', identityId);
    return fail(500, 'Could not create that customer in this workspace.');
  }
  const customerId = customerInsert.data.id;
  const linkInsert = await admin.from('customer_tenant_links').insert({
    customer_identity_id: identityId,
    tenant_id: tenantId,
    customer_id: customerId,
    is_primary: true,
  });
  if (linkInsert.error) {
    await rollbackCustomer(admin, tenantId, customerId, identityId);
    return fail(500, 'Could not link that customer to this workspace.');
  }
  const profileInsert = await admin.from('tenant_customer_profiles').insert({
    tenant_id: tenantId,
    customer_id: customerId,
    preferred_payment_method: 'card',
    internal_notes: input.notes,
  });
  if (profileInsert.error) {
    await rollbackCustomer(admin, tenantId, customerId, identityId);
    return fail(500, 'Could not save the customer profile.');
  }
  const propertyKind = await defaultPropertyKindForTenant(admin, tenantId);
  const propertyInsert = await admin.from('tenant_customer_properties').insert({
    tenant_id: tenantId,
    customer_id: customerId,
    label: 'Primary service location',
    property_kind: propertyKind,
    is_primary: true,
    ...PENDING_PROPERTY_GEOCODE,
  });
  if (propertyInsert.error) {
    await rollbackCustomer(admin, tenantId, customerId, identityId);
    return fail(500, 'Could not save the service location.');
  }
  return {
    status: 201,
    body: {
      id: customerId,
      first_name: input.firstName,
      last_name: input.lastName || null,
      display_name: fullName,
      email: input.email,
      phone: input.phone,
      notes: input.notes,
      status: 'active',
    },
  };
}

async function updateCustomer(
  admin: Db,
  tenantId: string,
  recordId: string | undefined,
  body: Record<string, unknown>,
): Promise<WriteHttpResult> {
  const customerId = parseRecordId(recordId ?? null);
  if (typeof customerId !== 'string') return fail(400, customerId.error);
  const input = parseUpdateCustomer(body);
  if ('error' in input) return fail(400, input.error);
  const { data, error } = await admin
    .from('customers')
    .select('id, tenant_id, customer_identity_id')
    .eq('id', customerId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (error) throw error;
  if (!data || data.tenant_id !== tenantId)
    return fail(404, 'That customer was not found in this workspace.');
  if (
    input.firstName != null ||
    input.lastName != null ||
    input.email !== undefined ||
    input.phone !== undefined
  ) {
    const { data: identity, error: identityError } = await admin
      .from('customer_identities')
      .select('id, first_name, last_name')
      .eq('id', data.customer_identity_id)
      .maybeSingle();
    if (identityError) throw identityError;
    if (!identity) return fail(404, 'That customer was not found in this workspace.');
    const firstName = input.firstName ?? identity.first_name ?? '';
    const lastName = input.lastName ?? identity.last_name ?? '';
    const patch: {
      first_name?: string;
      last_name?: string | null;
      full_name?: string | null;
      email?: string | null;
      phone?: string | null;
    } = {};
    if (input.firstName != null || input.lastName != null) {
      patch.first_name = firstName;
      patch.last_name = lastName || null;
      patch.full_name = syncedFullNameFromParts(firstName, lastName);
    }
    if (input.email !== undefined) patch.email = input.email;
    if (input.phone !== undefined) patch.phone = input.phone;
    const updated = await admin.from('customer_identities').update(patch).eq('id', identity.id);
    if (updated.error) return fail(500, 'Could not update that customer.');
  }
  if (input.notes != null) {
    const profile = await admin
      .from('tenant_customer_profiles')
      .update({ internal_notes: input.notes })
      .eq('customer_id', data.id)
      .eq('tenant_id', tenantId)
      .select('customer_id, tenant_id')
      .maybeSingle();
    if (profile.error) return fail(500, 'Could not update that customer.');
    if (!profile.data || profile.data.tenant_id !== tenantId) {
      return fail(404, 'That customer was not found in this workspace.');
    }
  }
  return { status: 200, body: { id: data.id, updated: true } };
}

async function createVisit(
  admin: Db,
  tenantId: string,
  body: Record<string, unknown>,
): Promise<WriteHttpResult> {
  const input = parseCreateVisit(body);
  if ('error' in input) return fail(400, input.error);
  if (!(await customerInTenant(admin, tenantId, input.customerId))) {
    return fail(404, 'That customer was not found in this workspace.');
  }
  const inserted = await admin
    .from('tenant_scheduled_visits')
    .insert({
      tenant_id: tenantId,
      customer_id: input.customerId,
      title: input.title,
      starts_at: input.startsAt,
      ends_at: input.endsAt,
      status: 'scheduled',
      visit_purpose: 'service',
      notes: input.notes,
      staffing_status: 'needs_staffing',
    })
    .select('id, tenant_id')
    .single();
  if (inserted.error || !inserted.data || inserted.data.tenant_id !== tenantId) {
    return fail(500, 'Could not schedule that visit.');
  }
  await emitVisitWebhookEvent(admin, 'visit.scheduled', {
    tenantId,
    visitId: inserted.data.id,
    customerId: input.customerId,
    title: input.title,
    startsAt: input.startsAt,
    status: 'scheduled',
  });
  try {
    await notifyCustomerOfficeVisitCreated(admin, { tenantId, visitId: inserted.data.id });
  } catch {
    // The visit stays scheduled when the customer email throws.
  }
  return {
    status: 201,
    body: {
      id: inserted.data.id,
      visit_id: inserted.data.id,
      status: 'scheduled',
      starts_at: input.startsAt,
      ends_at: input.endsAt,
    },
  };
}

async function updateVisit(
  admin: Db,
  tenantId: string,
  recordId: string | undefined,
  body: Record<string, unknown>,
): Promise<WriteHttpResult> {
  const visitId = parseRecordId(recordId ?? null);
  if (typeof visitId !== 'string') return fail(400, visitId.error);
  const input = parseUpdateVisit(body);
  if ('error' in input) return fail(400, input.error);
  const { data, error } = await admin
    .from('tenant_scheduled_visits')
    .select(
      'id, tenant_id, status, checked_in_at, recurring_rule_id, title, starts_at, ends_at, customer_id',
    )
    .eq('id', visitId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (error) throw error;
  if (!data || data.tenant_id !== tenantId)
    return fail(404, 'That visit was not found in this workspace.');
  if (data.recurring_rule_id) return fail(409, 'Repeating visits are edited in the schedule.');
  if (data.status !== 'scheduled' || data.checked_in_at) {
    return fail(409, 'Only a scheduled visit that has not been checked in can be updated.');
  }
  if (input.startsAt && input.endsAt) {
    const tenantTimezone = await loadTenantTimezone(admin, tenantId);
    const applied = await applyVisitScheduleTime(admin, {
      tenantId,
      visitId: data.id,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      confirmOverlap: false,
      confirmUnavailable: false,
      tenantTimezone,
    });
    if (!applied.ok) return fail(409, applied.error);
    try {
      await notifyCustomerOfficeVisitRescheduled(admin, {
        tenantId,
        visitId: data.id,
        previousStartsAt: data.starts_at,
        previousEndsAt: data.ends_at,
        nextStartsAt: input.startsAt,
        nextEndsAt: input.endsAt,
      });
    } catch {
      // The time change stays saved when the customer email throws.
    }
  }
  const patch: { title?: string; notes?: string | null } = {};
  if (input.title) patch.title = input.title;
  if (input.notes) patch.notes = input.notes;
  if (patch.title || patch.notes) {
    const updated = await admin
      .from('tenant_scheduled_visits')
      .update(patch)
      .eq('id', data.id)
      .eq('tenant_id', tenantId)
      .eq('status', 'scheduled')
      .select('id, tenant_id')
      .maybeSingle();
    if (updated.error || !updated.data || updated.data.tenant_id !== tenantId) {
      return fail(500, 'Could not update that visit.');
    }
  }
  return { status: 200, body: { id: data.id, visit_id: data.id, updated: true } };
}

async function cancelVisit(
  admin: Db,
  tenantId: string,
  recordId: string | undefined,
  body: Record<string, unknown>,
): Promise<WriteHttpResult> {
  const visitId = parseRecordId(recordId ?? null);
  if (typeof visitId !== 'string') return fail(400, visitId.error);
  const input = parseCancelVisit(body);
  if ('error' in input) return fail(400, input.error);
  const { data, error } = await admin
    .from('tenant_scheduled_visits')
    .select(
      'id, tenant_id, status, checked_in_at, recurring_rule_id, title, starts_at, ends_at, customer_id, property_id',
    )
    .eq('id', visitId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (error) throw error;
  if (!data || data.tenant_id !== tenantId)
    return fail(404, 'That visit was not found in this workspace.');
  if (data.recurring_rule_id) return fail(409, 'Repeating visits are cancelled in the schedule.');
  if (data.status !== 'scheduled' || data.checked_in_at) {
    return fail(409, 'Only a scheduled visit that has not been checked in can be cancelled.');
  }
  const needsParty = await propertyHasCoverageSubscription(
    admin,
    tenantId,
    data.customer_id,
    data.property_id,
  );
  if (needsParty && !input.coverageParty) {
    return fail(400, 'Choose whether the company or the customer cancelled this visit.');
  }
  if (input.coverageParty) {
    await recordCoverageCancellation(admin, {
      tenantId,
      visitId: data.id,
      party: input.coverageParty,
    });
  }
  const { data: crew } = await admin
    .from('tenant_scheduled_visit_assignees')
    .select('user_id')
    .eq('visit_id', data.id);
  const updated = await admin
    .from('tenant_scheduled_visits')
    .update({ status: 'cancelled' })
    .eq('id', data.id)
    .eq('tenant_id', tenantId)
    .eq('status', 'scheduled')
    .select('id, tenant_id, status')
    .maybeSingle();
  if (updated.error || !updated.data || updated.data.tenant_id !== tenantId) {
    return fail(500, 'Could not cancel that visit.');
  }
  await notifyVisitCancelled(admin, {
    tenantId,
    visitId: data.id,
    customerId: data.customer_id,
    title: data.title,
    startsAt: data.starts_at,
    endsAt: data.ends_at,
    assigneeIds: (crew ?? []).map((row) => row.user_id),
  });
  return { status: 200, body: { id: data.id, visit_id: data.id, status: 'cancelled' } };
}

function quoteLinePayload(lines: { label: string; amountCents: number }[]): Json {
  return lines.map((line, index) => ({
    sort_order: index,
    service_label: line.label,
    frequency: 'one_time',
    amount_cents: line.amountCents,
    line_discount_kind: 'none',
    line_discount_value: 0,
    pricing_method: 'flat',
    auto_schedule_on_accept: false,
  }));
}

async function createQuote(
  admin: Db,
  tenantId: string,
  body: Record<string, unknown>,
): Promise<WriteHttpResult> {
  const input = parseCreateQuote(body);
  if ('error' in input) return fail(400, input.error);
  if (!(await customerInTenant(admin, tenantId, input.customerId))) {
    return fail(404, 'That customer was not found in this workspace.');
  }
  await ensureTenantQuotePipelineStages(admin, tenantId);
  const rpc = await admin.rpc('tenant_quote_create_with_line_items', {
    p_tenant_id: tenantId,
    p_customer_id: input.customerId,
    p_property_id: null,
    p_title: input.title,
    p_status: 'draft',
    p_amount_cents: input.amountCents,
    p_notes: input.notes,
    p_valid_until: null,
    p_tax_mode: 'none',
    p_tax_rate_bps: 0,
    p_quote_discount_kind: 'none',
    p_quote_discount_value: 0,
    p_line_items: quoteLinePayload(input.lines),
    p_internal_notes: input.internalNotes,
  });
  if (rpc.error || typeof rpc.data !== 'string') {
    const message = rpc.error?.message ?? '';
    if (message.includes('CUSTOMER_NOT_IN_TENANT')) {
      return fail(404, 'That customer was not found in this workspace.');
    }
    return fail(500, 'Could not save that draft quote.');
  }
  const { data: quote, error: quoteError } = await admin
    .from('tenant_quotes')
    .select('id, tenant_id, status')
    .eq('id', rpc.data)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (quoteError) throw quoteError;
  if (!quote || quote.tenant_id !== tenantId || quote.status !== 'draft') {
    return fail(500, 'Could not save that draft quote.');
  }
  return {
    status: 201,
    body: { id: quote.id, quote_id: quote.id, status: 'draft', amount_cents: input.amountCents },
  };
}

async function updateQuote(
  admin: Db,
  tenantId: string,
  recordId: string | undefined,
  body: Record<string, unknown>,
): Promise<WriteHttpResult> {
  const quoteId = parseRecordId(recordId ?? null);
  if (typeof quoteId !== 'string') return fail(400, quoteId.error);
  const input = parseUpdateQuote(body);
  if ('error' in input) return fail(400, input.error);
  const { data, error } = await admin
    .from('tenant_quotes')
    .select('id, tenant_id, status, is_locked')
    .eq('id', quoteId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (error) throw error;
  if (!data || data.tenant_id !== tenantId)
    return fail(404, 'That quote was not found in this workspace.');
  if (data.status !== 'draft' || data.is_locked) {
    return fail(409, 'Only an unlocked draft quote can be updated here.');
  }
  const patch: { title?: string; notes?: string | null; internal_notes?: string | null } = {};
  if (input.title) patch.title = input.title;
  if (input.notes) patch.notes = input.notes;
  if (input.internalNotes) patch.internal_notes = input.internalNotes;
  const updated = await admin
    .from('tenant_quotes')
    .update(patch)
    .eq('id', data.id)
    .eq('tenant_id', tenantId)
    .eq('status', 'draft')
    .select('id, tenant_id, status')
    .maybeSingle();
  if (
    updated.error ||
    !updated.data ||
    updated.data.tenant_id !== tenantId ||
    updated.data.status !== 'draft'
  ) {
    return fail(500, 'Could not update that quote.');
  }
  return { status: 200, body: { id: data.id, quote_id: data.id, status: 'draft', updated: true } };
}

async function resolveInvoiceProperty(
  admin: Db,
  tenantId: string,
  input: { customerId: string; propertyId: string | null; quoteId: string | null },
): Promise<{ propertyId: string | null } | { error: string }> {
  if (input.propertyId) {
    const { data, error } = await admin
      .from('tenant_customer_properties')
      .select('id, tenant_id, customer_id')
      .eq('id', input.propertyId)
      .eq('tenant_id', tenantId)
      .eq('customer_id', input.customerId)
      .maybeSingle();
    if (error) throw error;
    if (!data || data.tenant_id !== tenantId || data.customer_id !== input.customerId) {
      return { error: 'That service location was not found in this workspace.' };
    }
    return { propertyId: data.id };
  }
  const inferred = await inferInvoicePropertyId(admin, {
    tenantId,
    customerId: input.customerId,
    quoteId: input.quoteId,
  });
  const { data: properties, error } = await admin
    .from('tenant_customer_properties')
    .select('id, tenant_id')
    .eq('tenant_id', tenantId)
    .eq('customer_id', input.customerId)
    .limit(2);
  if (error) throw error;
  const owned = (properties ?? []).filter((row) => row.tenant_id === tenantId);
  if (owned.length > 0 && !inferred) {
    return { error: 'Choose a service location for that customer.' };
  }
  return { propertyId: inferred };
}

async function createInvoice(
  admin: Db,
  tenantId: string,
  body: Record<string, unknown>,
): Promise<WriteHttpResult> {
  const input = parseCreateInvoice(body);
  if ('error' in input) return fail(400, input.error);
  if (!(await customerInTenant(admin, tenantId, input.customerId))) {
    return fail(404, 'That customer was not found in this workspace.');
  }
  if (input.quoteId) {
    const { data: quote, error: quoteError } = await admin
      .from('tenant_quotes')
      .select('id, tenant_id, customer_id')
      .eq('id', input.quoteId)
      .eq('tenant_id', tenantId)
      .eq('customer_id', input.customerId)
      .maybeSingle();
    if (quoteError) throw quoteError;
    if (!quote || quote.tenant_id !== tenantId || quote.customer_id !== input.customerId) {
      return fail(404, 'That quote was not found in this workspace.');
    }
  }
  const property = await resolveInvoiceProperty(admin, tenantId, input);
  if ('error' in property) return fail(400, property.error);
  const inserted = await admin
    .from('tenant_invoices')
    .insert({
      tenant_id: tenantId,
      customer_id: input.customerId,
      property_id: property.propertyId,
      quote_id: input.quoteId,
      title: input.title,
      status: 'draft',
      amount_cents: input.amountCents,
      amount_paid_cents: 0,
      due_date: input.dueDate,
      notes: input.notes,
    })
    .select('id, tenant_id, status')
    .maybeSingle();
  if (
    inserted.error ||
    !inserted.data ||
    inserted.data.tenant_id !== tenantId ||
    inserted.data.status !== 'draft'
  ) {
    return fail(500, 'Could not save that draft invoice.');
  }
  return {
    status: 201,
    body: {
      id: inserted.data.id,
      invoice_id: inserted.data.id,
      status: 'draft',
      amount_cents: input.amountCents,
    },
  };
}

async function updateInvoice(
  admin: Db,
  tenantId: string,
  recordId: string | undefined,
  body: Record<string, unknown>,
): Promise<WriteHttpResult> {
  const invoiceId = parseRecordId(recordId ?? null);
  if (typeof invoiceId !== 'string') return fail(400, invoiceId.error);
  const input = parseUpdateInvoice(body);
  if ('error' in input) return fail(400, input.error);
  const { data, error } = await admin
    .from('tenant_invoices')
    .select('id, tenant_id, status')
    .eq('id', invoiceId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (error) throw error;
  if (!data || data.tenant_id !== tenantId)
    return fail(404, 'That invoice was not found in this workspace.');
  if (data.status !== 'draft') return fail(409, 'Only a draft invoice can be updated here.');
  const patch: { title?: string; notes?: string | null; due_date?: string } = {};
  if (input.title) patch.title = input.title;
  if (input.notes) patch.notes = input.notes;
  if (input.dueDate) patch.due_date = input.dueDate;
  const updated = await admin
    .from('tenant_invoices')
    .update(patch)
    .eq('id', data.id)
    .eq('tenant_id', tenantId)
    .eq('status', 'draft')
    .select('id, tenant_id, status')
    .maybeSingle();
  if (
    updated.error ||
    !updated.data ||
    updated.data.tenant_id !== tenantId ||
    updated.data.status !== 'draft'
  ) {
    return fail(500, 'Could not update that invoice.');
  }
  return {
    status: 200,
    body: { id: data.id, invoice_id: data.id, status: 'draft', updated: true },
  };
}
