import { createHash, randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '@/lib/supabase/database.types';
import { assertMeteredLimit, isLimitExceededError } from '@/lib/billing/checkLimit';
import { addressHasText } from '@/lib/geo/censusGeocode';
import { PENDING_PROPERTY_GEOCODE } from '@/lib/geo/propertyGeocodePatch';
import type { McpActor } from '@/lib/mcp/access';
import { mcpTableMissing } from '@/lib/mcp/store';
import { scopeIncludesWrite } from '@/lib/mcp/scopes';
import { syncedFullNameFromParts } from '@/lib/tenant/customerIdentityName';
import { ensureTenantQuotePipelineStages } from '@/lib/tenant/quotePipelineStages';
import { defaultPropertyKindForTenant } from '@/lib/tenant/loadTenantServiceSegment';
import {
  parseCreateClient,
  parseCreateQuote,
  parseCreateVisit,
  parseUpdateClient,
  parseUpdateQuote,
  parseUpdateVisit,
  visitInsertRow,
  workspaceRow,
  type CreateClientInput,
  type CreateQuoteInput,
  type UpdateClientInput,
} from '@/lib/mcp/writeInput';
import type { McpWriteToolName } from '@/lib/mcp/writeTools';

type Db = SupabaseClient<Database>;
type DbError = { message: string; code?: string } | null;
type Row = Record<string, unknown>;

type Filter = PromiseLike<{ data: Row[] | null; error: DbError }> & {
  eq(column: string, value: string | boolean | null): Filter;
  is(column: string, value: null): Filter;
  select(columns: string): Filter;
  maybeSingle(): Promise<{ data: Row | null; error: DbError }>;
};

type WriteTable = {
  select(columns: string): Filter;
  insert(row: Row): {
    select(columns: string): {
      maybeSingle(): Promise<{ data: Row | null; error: DbError }>;
      single(): Promise<{ data: Row | null; error: DbError }>;
    };
  };
  update(row: Row): Filter;
  delete(): Filter;
};

/**
 * Writes use the service role because an MCP token is not a Supabase JWT.
 * The caller has already re-checked the live membership, role, and mcp:write.
 * Every statement filters tenant_id, and loaded rows are dropped when the
 * tenant does not match. Results stored for replay contain ids only.
 */
function writeTables(admin: Db) {
  return admin as unknown as { from(name: string): WriteTable };
}

export type WriteOutcome =
  { ok: true; body: Record<string, unknown> } | { ok: false; error: string };

const MIGRATION_ERROR = 'Apply migration 0162_mcp_write_tools.sql before using write tools.';

export async function executeMcpWrite(
  admin: Db,
  actor: McpActor,
  tool: McpWriteToolName,
  args: Record<string, unknown>,
): Promise<WriteOutcome> {
  if (!scopeIncludesWrite(actor.scope) || !actor.grantId) {
    return { ok: false, error: 'This connection cannot change records.' };
  }
  try {
    if (tool === 'create_client') return await createClient(admin, actor, args);
    if (tool === 'update_client') return await updateClient(admin, actor, args);
    if (tool === 'create_visit') return await createVisit(admin, actor, args);
    if (tool === 'update_visit') return await updateVisit(admin, actor, args);
    if (tool === 'create_quote') return await createQuote(admin, actor, args);
    if (tool === 'update_quote') return await updateQuote(admin, actor, args);
    if (tool === 'update_website') {
      const { updateWebsite } = await import('@/lib/mcp/websiteWrites');
      return await updateWebsite(admin, actor, args);
    }
    if (tool === 'update_website_page') {
      const { updateWebsitePage } = await import('@/lib/mcp/websiteWrites');
      return await updateWebsitePage(admin, actor, args);
    }
    if (tool === 'create_invoice') {
      const { createInvoice } = await import('@/lib/mcp/billingWrites');
      return await createInvoice(admin, actor, args);
    }
    if (tool === 'update_invoice') {
      const { updateInvoice } = await import('@/lib/mcp/billingWrites');
      return await updateInvoice(admin, actor, args);
    }
    if (tool === 'record_payment') {
      const { recordPayment } = await import('@/lib/mcp/billingWrites');
      return await recordPayment(admin, actor, args);
    }
    if (tool === 'create_message') {
      const { createMessage } = await import('@/lib/mcp/messageWrites');
      return await createMessage(admin, actor, args);
    }
    if (tool === 'send_invoice') {
      const { sendInvoice } = await import('@/lib/mcp/sendWrites');
      return await sendInvoice(admin, actor, args);
    }
    if (tool === 'send_message') {
      const { sendMessage } = await import('@/lib/mcp/sendWrites');
      return await sendMessage(admin, actor, args);
    }
    if (tool === 'charge_saved_payment_method') {
      const { chargeSavedPaymentMethod } = await import('@/lib/mcp/chargeWrites');
      return await chargeSavedPaymentMethod(admin, actor, args);
    }
    if (tool === 'delete_visit') {
      const { deleteVisit } = await import('@/lib/mcp/deleteWrites');
      return await deleteVisit(admin, actor, args);
    }
    if (tool === 'delete_invoice') {
      const { deleteInvoice } = await import('@/lib/mcp/deleteWrites');
      return await deleteInvoice(admin, actor, args);
    }
    return { ok: false, error: 'That tool cannot change records.' };
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
    if (
      mcpTableMissing({ message, code }) ||
      message.includes('mcp_write_requests') ||
      message.includes('0162') ||
      message.includes('0167') ||
      message.includes('0169') ||
      message.includes('0173')
    ) {
      const laterWrite =
        tool === 'send_invoice' ||
        tool === 'send_message' ||
        tool === 'charge_saved_payment_method' ||
        tool === 'delete_visit' ||
        tool === 'delete_invoice';
      const billingOrMessage =
        tool === 'create_invoice' ||
        tool === 'update_invoice' ||
        tool === 'record_payment' ||
        tool === 'create_message';
      return {
        ok: false,
        error: laterWrite
          ? 'Apply migration 0173_mcp_invoice_send_charge_delete_writes.sql before using invoice send, message send, saved-method charge, or delete tools.'
          : billingOrMessage
            ? 'Apply migration 0169_mcp_invoice_message_payment_writes.sql before using invoice, payment, or message write tools.'
            : tool === 'update_website' || tool === 'update_website_page'
              ? 'Apply migration 0167_mcp_website_write_tools.sql before using website write tools.'
              : MIGRATION_ERROR,
      };
    }
    return { ok: false, error: 'The connector could not save that.' };
  }
}

export type Claim =
  { kind: 'fresh'; id: string } | { kind: 'replay'; body: Record<string, unknown> };

const IDEMPOTENCY_INPUT_MISMATCH = 'That idempotency key was already used with different input.';

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}

export function mcpWriteRequestFingerprint(args: Record<string, unknown>): string {
  return createHash('sha256').update(canonicalJson(args)).digest('hex');
}

function missingFingerprintColumn(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false;
  const message = (error.message ?? '').toLowerCase();
  return (
    error.code === 'PGRST204' || error.code === '42703' || message.includes('request_fingerprint')
  );
}

export async function claimWrite(
  admin: Db,
  actor: McpActor,
  tool: McpWriteToolName,
  key: string | null,
  args: Record<string, unknown> = {},
): Promise<Claim | WriteOutcome> {
  if (!key) return { kind: 'fresh', id: '' };
  const fingerprint = mcpWriteRequestFingerprint(args);
  const insertRow: Row = {
    tenant_id: actor.tenantId,
    grant_id: actor.grantId,
    user_id: actor.userId,
    tool,
    idempotency_key: key,
    result: {},
    request_fingerprint: fingerprint,
  };
  let inserted = await writeTables(admin)
    .from('mcp_write_requests')
    .insert(insertRow)
    .select('id')
    .maybeSingle();
  if (inserted.error && missingFingerprintColumn(inserted.error)) {
    const withoutFingerprint = { ...insertRow };
    delete withoutFingerprint.request_fingerprint;
    inserted = await writeTables(admin)
      .from('mcp_write_requests')
      .insert(withoutFingerprint)
      .select('id')
      .maybeSingle();
  }
  if (inserted.data?.id) return { kind: 'fresh', id: String(inserted.data.id) };
  if (inserted.error && inserted.error.code !== '23505') throw inserted.error;
  let existing = await writeTables(admin)
    .from('mcp_write_requests')
    .select('result, completed_at, tenant_id, request_fingerprint')
    .eq('tenant_id', actor.tenantId)
    .eq('grant_id', actor.grantId)
    .eq('tool', tool)
    .eq('idempotency_key', key)
    .maybeSingle();
  if (existing.error && missingFingerprintColumn(existing.error)) {
    existing = await writeTables(admin)
      .from('mcp_write_requests')
      .select('result, completed_at, tenant_id')
      .eq('tenant_id', actor.tenantId)
      .eq('grant_id', actor.grantId)
      .eq('tool', tool)
      .eq('idempotency_key', key)
      .maybeSingle();
  }
  if (existing.error) throw existing.error;
  const row = workspaceRow(
    actor,
    existing.data as {
      tenant_id: string;
      result: unknown;
      completed_at: unknown;
      request_fingerprint?: unknown;
    } | null,
  );
  const storedFingerprint =
    typeof row?.request_fingerprint === 'string' ? row.request_fingerprint : null;
  if (storedFingerprint && storedFingerprint !== fingerprint) {
    return { ok: false, error: IDEMPOTENCY_INPUT_MISMATCH };
  }
  if (
    !row ||
    !row.completed_at ||
    !row.result ||
    typeof row.result !== 'object' ||
    Array.isArray(row.result)
  ) {
    return {
      ok: false,
      error: 'That request is already running. Retry with the same idempotency key.',
    };
  }
  return { kind: 'replay', body: { ...(row.result as Record<string, unknown>), replayed: true } };
}

export async function finishClaim(
  admin: Db,
  actor: McpActor,
  claim: Claim,
  tool: McpWriteToolName,
  key: string | null,
  body: Record<string, unknown>,
  targetId: string | null,
): Promise<void> {
  const stored = { ...body };
  delete stored.replayed;
  if (claim.kind === 'fresh' && claim.id) {
    const { error } = await writeTables(admin)
      .from('mcp_write_requests')
      .update({
        result: stored,
        target_id: targetId,
        completed_at: new Date().toISOString(),
      })
      .eq('id', claim.id)
      .eq('tenant_id', actor.tenantId)
      .select('id')
      .maybeSingle();
    if (error) throw error;
    return;
  }
  const auditKey = key ?? `auto_${randomBytes(12).toString('base64url')}`;
  const { error } = await writeTables(admin)
    .from('mcp_write_requests')
    .insert({
      tenant_id: actor.tenantId,
      grant_id: actor.grantId,
      user_id: actor.userId,
      tool,
      idempotency_key: auditKey,
      target_id: targetId,
      result: stored,
      completed_at: new Date().toISOString(),
    })
    .select('id')
    .maybeSingle();
  if (error) throw error;
}

export async function releaseClaim(admin: Db, actor: McpActor, claim: Claim): Promise<void> {
  if (claim.kind !== 'fresh' || !claim.id) return;
  await writeTables(admin)
    .from('mcp_write_requests')
    .delete()
    .eq('id', claim.id)
    .eq('tenant_id', actor.tenantId)
    .select('id')
    .maybeSingle();
}

async function createClient(
  admin: Db,
  actor: McpActor,
  args: Record<string, unknown>,
): Promise<WriteOutcome> {
  const input = parseCreateClient(args);
  if ('error' in input) return { ok: false, error: input.error };
  const claim = await claimWrite(admin, actor, 'create_client', input.idempotencyKey, args);
  if ('ok' in claim) return claim;
  if (claim.kind === 'replay') return { ok: true, body: claim.body };
  try {
    await assertMeteredLimit(admin, actor.tenantId, 'maxActiveCustomers', 1);
  } catch (error) {
    await releaseClaim(admin, actor, claim);
    const message = error instanceof Error ? error.message : 'Plan limit reached.';
    return { ok: false, error: isLimitExceededError(error) ? message : message };
  }
  const created = await insertClient(admin, actor, input);
  if (created.kind === 'failed') {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: created.error };
  }
  const body = {
    client_id: created.clientId,
    name: created.name,
  };
  await finishClaim(
    admin,
    actor,
    claim,
    'create_client',
    input.idempotencyKey,
    body,
    created.clientId,
  );
  return { ok: true, body };
}

async function insertClient(
  admin: Db,
  actor: McpActor,
  input: CreateClientInput,
): Promise<
  { kind: 'created'; clientId: string; name: string } | { kind: 'failed'; error: string }
> {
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
    return { kind: 'failed', error: 'Could not create that client.' };
  }
  const identityId = identityInsert.data.id;
  const customerInsert = await admin
    .from('customers')
    .insert({
      tenant_id: actor.tenantId,
      customer_identity_id: identityId,
      status: 'active',
    })
    .select('id, tenant_id')
    .single();
  if (customerInsert.error || !workspaceRow(actor, customerInsert.data)) {
    await admin.from('customer_identities').delete().eq('id', identityId);
    return { kind: 'failed', error: 'Could not create that client in this workspace.' };
  }
  const clientId = customerInsert.data.id;
  const linkInsert = await admin.from('customer_tenant_links').insert({
    customer_identity_id: identityId,
    tenant_id: actor.tenantId,
    customer_id: clientId,
    is_primary: true,
  });
  if (linkInsert.error) {
    await rollbackClient(admin, actor.tenantId, clientId, identityId);
    return { kind: 'failed', error: 'Could not link that client to this workspace.' };
  }
  const profileInsert = await admin.from('tenant_customer_profiles').insert({
    tenant_id: actor.tenantId,
    customer_id: clientId,
    company_name: input.companyName,
    preferred_payment_method: 'card',
    internal_notes: input.notes,
  });
  if (profileInsert.error) {
    await rollbackClient(admin, actor.tenantId, clientId, identityId);
    return { kind: 'failed', error: 'Could not save the client profile.' };
  }
  if (input.address && addressHasText(input.address)) {
    const propertyKind = await defaultPropertyKindForTenant(admin, actor.tenantId);
    const propertyInsert = await admin.from('tenant_customer_properties').insert({
      tenant_id: actor.tenantId,
      customer_id: clientId,
      label: 'Primary service location',
      property_kind: propertyKind,
      address_line1: input.address.line1,
      address_line2: input.address.line2,
      city: input.address.city,
      state: input.address.state,
      postal_code: input.address.postalCode,
      is_primary: true,
      ...PENDING_PROPERTY_GEOCODE,
    });
    if (propertyInsert.error) {
      await admin
        .from('tenant_customer_profiles')
        .delete()
        .eq('customer_id', clientId)
        .eq('tenant_id', actor.tenantId);
      await rollbackClient(admin, actor.tenantId, clientId, identityId);
      return { kind: 'failed', error: 'Could not save the service address.' };
    }
  }
  return { kind: 'created', clientId, name: fullName ?? input.firstName };
}

async function rollbackClient(
  admin: Db,
  tenantId: string,
  clientId: string,
  identityId: string,
): Promise<void> {
  await admin
    .from('customer_tenant_links')
    .delete()
    .eq('customer_id', clientId)
    .eq('tenant_id', tenantId);
  await admin.from('customers').delete().eq('id', clientId).eq('tenant_id', tenantId);
  await admin.from('customer_identities').delete().eq('id', identityId);
}

async function updateClient(
  admin: Db,
  actor: McpActor,
  args: Record<string, unknown>,
): Promise<WriteOutcome> {
  const input = parseUpdateClient(args);
  if ('error' in input) return { ok: false, error: input.error };
  const claim = await claimWrite(admin, actor, 'update_client', input.idempotencyKey, args);
  if ('ok' in claim) return claim;
  if (claim.kind === 'replay') return { ok: true, body: claim.body };
  const saved = await applyClientUpdate(admin, actor, input);
  if (!saved.ok) {
    await releaseClaim(admin, actor, claim);
    return saved;
  }
  await finishClaim(
    admin,
    actor,
    claim,
    'update_client',
    input.idempotencyKey,
    saved.body,
    input.clientId,
  );
  return saved;
}

async function applyClientUpdate(
  admin: Db,
  actor: McpActor,
  input: UpdateClientInput,
): Promise<WriteOutcome> {
  const { data, error } = await admin
    .from('customers')
    .select('id, tenant_id, customer_identity_id')
    .eq('id', input.clientId)
    .eq('tenant_id', actor.tenantId)
    .maybeSingle();
  if (error) throw error;
  const customer = workspaceRow(actor, data);
  if (!customer) return { ok: false, error: 'That client was not found in this workspace.' };
  if (input.firstName != null || input.lastName != null || input.phone != null) {
    const { data: identity, error: identityError } = await admin
      .from('customer_identities')
      .select('id, first_name, last_name')
      .eq('id', customer.customer_identity_id)
      .maybeSingle();
    if (identityError) throw identityError;
    if (!identity) return { ok: false, error: 'That client was not found in this workspace.' };
    const firstName = input.firstName ?? identity.first_name ?? '';
    const lastName = input.lastName ?? identity.last_name ?? '';
    const patch: {
      first_name?: string;
      last_name?: string | null;
      full_name?: string | null;
      phone?: string | null;
    } = {};
    if (input.firstName != null || input.lastName != null) {
      patch.first_name = firstName;
      patch.last_name = lastName || null;
      patch.full_name = syncedFullNameFromParts(firstName, lastName);
    }
    if (input.phone != null) patch.phone = input.phone;
    const updated = await admin.from('customer_identities').update(patch).eq('id', identity.id);
    if (updated.error) return { ok: false, error: 'Could not update that client.' };
  }
  if (input.companyName != null || input.notes != null) {
    const profilePatch: { company_name?: string | null; internal_notes?: string | null } = {};
    if (input.companyName != null) profilePatch.company_name = input.companyName;
    if (input.notes != null) profilePatch.internal_notes = input.notes;
    const profile = await admin
      .from('tenant_customer_profiles')
      .update(profilePatch)
      .eq('customer_id', customer.id)
      .eq('tenant_id', actor.tenantId)
      .select('customer_id, tenant_id')
      .maybeSingle();
    if (profile.error) return { ok: false, error: 'Could not update that client.' };
    if (!workspaceRow(actor, profile.data)) {
      return { ok: false, error: 'That client was not found in this workspace.' };
    }
  }
  return { ok: true, body: { client_id: customer.id, updated: true } };
}

async function createVisit(
  admin: Db,
  actor: McpActor,
  args: Record<string, unknown>,
): Promise<WriteOutcome> {
  const input = parseCreateVisit(args);
  if ('error' in input) return { ok: false, error: input.error };
  const claim = await claimWrite(admin, actor, 'create_visit', input.idempotencyKey, args);
  if ('ok' in claim) return claim;
  if (claim.kind === 'replay') return { ok: true, body: claim.body };
  const { data: customer, error: customerError } = await admin
    .from('customers')
    .select('id, tenant_id')
    .eq('id', input.customerId)
    .eq('tenant_id', actor.tenantId)
    .maybeSingle();
  if (customerError) throw customerError;
  if (!workspaceRow(actor, customer)) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'That client was not found in this workspace.' };
  }
  const row = visitInsertRow(actor, input);
  const inserted = await admin
    .from('tenant_scheduled_visits')
    .insert(row)
    .select('id, tenant_id')
    .single();
  if (inserted.error || !workspaceRow(actor, inserted.data)) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'Could not schedule that visit.' };
  }
  const body = {
    visit_id: inserted.data.id,
    status: 'scheduled' as const,
    starts_at: row.starts_at,
    ends_at: row.ends_at,
  };
  await finishClaim(
    admin,
    actor,
    claim,
    'create_visit',
    input.idempotencyKey,
    body,
    inserted.data.id,
  );
  return { ok: true, body };
}

async function updateVisit(
  admin: Db,
  actor: McpActor,
  args: Record<string, unknown>,
): Promise<WriteOutcome> {
  const input = parseUpdateVisit(args);
  if ('error' in input) return { ok: false, error: input.error };
  const claim = await claimWrite(admin, actor, 'update_visit', input.idempotencyKey, args);
  if ('ok' in claim) return claim;
  if (claim.kind === 'replay') return { ok: true, body: claim.body };
  const { data, error } = await admin
    .from('tenant_scheduled_visits')
    .select('id, tenant_id, status, checked_in_at, recurring_rule_id')
    .eq('id', input.visitId)
    .eq('tenant_id', actor.tenantId)
    .maybeSingle();
  if (error) throw error;
  const visit = workspaceRow(actor, data);
  if (!visit) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'That visit was not found in this workspace.' };
  }
  if (visit.recurring_rule_id) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'Repeating visits are edited in the schedule.' };
  }
  if (visit.status !== 'scheduled' || visit.checked_in_at) {
    await releaseClaim(admin, actor, claim);
    return {
      ok: false,
      error: 'Only a scheduled visit that has not been checked in can be updated.',
    };
  }
  const patch: { title?: string; notes?: string | null; starts_at?: string; ends_at?: string } = {};
  if (input.title) patch.title = input.title;
  if (input.notes) patch.notes = input.notes;
  if (input.startsAt && input.endsAt) {
    patch.starts_at = input.startsAt;
    patch.ends_at = input.endsAt;
  }
  const updated = await admin
    .from('tenant_scheduled_visits')
    .update(patch)
    .eq('id', visit.id)
    .eq('tenant_id', actor.tenantId)
    .eq('status', 'scheduled')
    .select('id, tenant_id')
    .maybeSingle();
  if (updated.error || !workspaceRow(actor, updated.data)) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'Could not update that visit.' };
  }
  const body = { visit_id: visit.id, updated: true };
  await finishClaim(admin, actor, claim, 'update_visit', input.idempotencyKey, body, visit.id);
  return { ok: true, body };
}

async function createQuote(
  admin: Db,
  actor: McpActor,
  args: Record<string, unknown>,
): Promise<WriteOutcome> {
  const input = parseCreateQuote(args);
  if ('error' in input) return { ok: false, error: input.error };
  const claim = await claimWrite(admin, actor, 'create_quote', input.idempotencyKey, args);
  if ('ok' in claim) return claim;
  if (claim.kind === 'replay') return { ok: true, body: claim.body };
  const { data: customer, error: customerError } = await admin
    .from('customers')
    .select('id, tenant_id')
    .eq('id', input.customerId)
    .eq('tenant_id', actor.tenantId)
    .maybeSingle();
  if (customerError) throw customerError;
  if (!workspaceRow(actor, customer)) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'That client was not found in this workspace.' };
  }
  await ensureTenantQuotePipelineStages(admin, actor.tenantId);
  const rpc = await admin.rpc('tenant_quote_create_with_line_items', {
    p_tenant_id: actor.tenantId,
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
    p_line_items: quoteLinePayload(input),
    p_internal_notes: input.internalNotes,
  });
  if (rpc.error || typeof rpc.data !== 'string') {
    await releaseClaim(admin, actor, claim);
    const message = rpc.error?.message ?? '';
    if (message.includes('CUSTOMER_NOT_IN_TENANT')) {
      return { ok: false, error: 'That client was not found in this workspace.' };
    }
    return { ok: false, error: 'Could not save that draft quote.' };
  }
  const { data: quote, error: quoteError } = await admin
    .from('tenant_quotes')
    .select('id, tenant_id, status')
    .eq('id', rpc.data)
    .eq('tenant_id', actor.tenantId)
    .maybeSingle();
  if (quoteError) throw quoteError;
  const savedQuote = workspaceRow(actor, quote);
  if (!savedQuote || savedQuote.status !== 'draft') {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'Could not save that draft quote.' };
  }
  const body = {
    quote_id: savedQuote.id,
    status: 'draft' as const,
    amount_cents: input.amountCents,
  };
  await finishClaim(admin, actor, claim, 'create_quote', input.idempotencyKey, body, savedQuote.id);
  return { ok: true, body };
}

function quoteLinePayload(input: CreateQuoteInput): Json {
  return input.lines.map((line, index) => ({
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

async function updateQuote(
  admin: Db,
  actor: McpActor,
  args: Record<string, unknown>,
): Promise<WriteOutcome> {
  const input = parseUpdateQuote(args);
  if ('error' in input) return { ok: false, error: input.error };
  const claim = await claimWrite(admin, actor, 'update_quote', input.idempotencyKey, args);
  if ('ok' in claim) return claim;
  if (claim.kind === 'replay') return { ok: true, body: claim.body };
  const { data, error } = await admin
    .from('tenant_quotes')
    .select('id, tenant_id, status, is_locked')
    .eq('id', input.quoteId)
    .eq('tenant_id', actor.tenantId)
    .maybeSingle();
  if (error) throw error;
  const quote = workspaceRow(actor, data);
  if (!quote) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'That quote was not found in this workspace.' };
  }
  if (quote.status !== 'draft' || quote.is_locked) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'Only an unlocked draft quote can be updated here.' };
  }
  const patch: { title?: string; notes?: string | null; internal_notes?: string | null } = {};
  if (input.title) patch.title = input.title;
  if (input.notes) patch.notes = input.notes;
  if (input.internalNotes) patch.internal_notes = input.internalNotes;
  const updated = await admin
    .from('tenant_quotes')
    .update(patch)
    .eq('id', quote.id)
    .eq('tenant_id', actor.tenantId)
    .eq('status', 'draft')
    .select('id, tenant_id, status')
    .maybeSingle();
  const savedUpdate = workspaceRow(actor, updated.data);
  if (updated.error || !savedUpdate || savedUpdate.status !== 'draft') {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'Could not update that quote.' };
  }
  const body = { quote_id: quote.id, status: 'draft' as const, updated: true };
  await finishClaim(admin, actor, claim, 'update_quote', input.idempotencyKey, body, quote.id);
  return { ok: true, body };
}
