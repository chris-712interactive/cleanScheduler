import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import {
  CLIENT_RESULT_LIMIT,
  INVOICE_RESULT_LIMIT,
  OUTSTANDING_SCAN_LIMIT,
  QUOTE_RESULT_LIMIT,
  type InvoiceStatusFilter,
  type QuoteStatusFilter,
} from '@/lib/mcp/constants';
import { identityIdsMatchingPhoneQuery } from '@/lib/security/phoneLookup';
import {
  ilikePattern,
  outstandingCents,
  projectVisit,
  visibleTenantRows,
  visibleVisits,
  type McpActor,
  type PublicVisit,
  type VisitListFilter,
  type VisitRow,
} from '@/lib/mcp/access';

type Db = SupabaseClient<Database>;

/**
 * Business reads use the service role because an MCP access token is an opaque
 * hash, not a Supabase user JWT, so PostgREST cannot evaluate auth.uid() for RLS.
 * Every call re-checks the token, the live membership, and the role before it
 * gets here. Queries still filter tenant_id to that membership, and the result
 * is filtered again so a row from another workspace cannot be returned.
 * Field employees are limited to visits they are assigned to, with no invoice
 * or payment fields.
 */

function customerName(
  identity: {
    full_name: string | null;
    first_name: string | null;
    last_name: string | null;
  } | null,
): string {
  const full = identity?.full_name?.trim();
  if (full) return full;
  const joined = [identity?.first_name, identity?.last_name].filter(Boolean).join(' ').trim();
  return joined || 'Customer';
}

function addressLine(
  property: {
    address_line1: string | null;
    address_line2: string | null;
    city: string | null;
    state: string | null;
    postal_code: string | null;
  } | null,
): string | null {
  if (!property) return null;
  const line = [
    property.address_line1,
    property.address_line2,
    [property.city, property.state].filter(Boolean).join(', '),
    property.postal_code,
  ]
    .filter((part) => part && part.trim())
    .join(', ');
  return line || null;
}

async function assignedIds(admin: Db, userId: string, visitIds: string[]): Promise<Set<string>> {
  if (visitIds.length === 0) return new Set();
  const { data, error } = await admin
    .from('tenant_scheduled_visit_assignees')
    .select('visit_id, user_id')
    .eq('user_id', userId)
    .in('visit_id', visitIds);
  if (error) throw error;
  return new Set((data ?? []).map((row) => row.visit_id));
}

async function customerCards(
  admin: Db,
  tenantId: string,
  customerIds: string[],
): Promise<Map<string, { name: string; phone: string | null; address: string | null }>> {
  const cards = new Map<string, { name: string; phone: string | null; address: string | null }>();
  if (customerIds.length === 0) return cards;
  const [{ data: customers, error: customerError }, { data: properties, error: propertyError }] =
    await Promise.all([
      admin
        .from('customers')
        .select('id, tenant_id, customer_identities ( full_name, first_name, last_name, phone )')
        .eq('tenant_id', tenantId)
        .in('id', customerIds),
      admin
        .from('tenant_customer_properties')
        .select(
          'customer_id, tenant_id, address_line1, address_line2, city, state, postal_code, is_primary',
        )
        .eq('tenant_id', tenantId)
        .in('customer_id', customerIds),
    ]);
  if (customerError) throw customerError;
  if (propertyError) throw propertyError;
  const addressByCustomer = new Map<string, string | null>();
  const sorted = [...(properties ?? [])].sort(
    (a, b) => Number(b.is_primary) - Number(a.is_primary),
  );
  for (const property of sorted) {
    if (property.tenant_id !== tenantId) continue;
    if (!addressByCustomer.has(property.customer_id)) {
      addressByCustomer.set(property.customer_id, addressLine(property));
    }
  }
  for (const customer of customers ?? []) {
    if (customer.tenant_id !== tenantId) continue;
    const identityRaw = customer.customer_identities as
      | {
          full_name: string | null;
          first_name: string | null;
          last_name: string | null;
          phone: string | null;
        }
      | {
          full_name: string | null;
          first_name: string | null;
          last_name: string | null;
          phone: string | null;
        }[]
      | null;
    const identity = Array.isArray(identityRaw) ? (identityRaw[0] ?? null) : identityRaw;
    cards.set(customer.id, {
      name: customerName(identity),
      phone: identity?.phone ?? null,
      address: addressByCustomer.get(customer.id) ?? null,
    });
  }
  return cards;
}

function toVisitRow(row: {
  id: string;
  tenant_id: string;
  customer_id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  status: string;
  visit_purpose: string;
  notes: string | null;
  expected_amount_cents: number | null;
}): VisitRow {
  return row;
}

export async function listUpcomingVisits(
  admin: Db,
  actor: McpActor,
  filter: VisitListFilter,
): Promise<PublicVisit[]> {
  if (filter.tenantId !== actor.tenantId) return [];
  const listed = filter.assigneeUserId
    ? await admin
        .from('tenant_scheduled_visits')
        .select(
          'id, tenant_id, customer_id, title, starts_at, ends_at, status, visit_purpose, notes, expected_amount_cents, tenant_scheduled_visit_assignees!inner(user_id)',
        )
        .eq('tenant_id', actor.tenantId)
        .eq('status', 'scheduled')
        .eq('tenant_scheduled_visit_assignees.user_id', filter.assigneeUserId)
        .gte('starts_at', filter.from)
        .lt('starts_at', filter.to)
        .order('starts_at', { ascending: true })
        .limit(filter.limit)
    : await admin
        .from('tenant_scheduled_visits')
        .select(
          'id, tenant_id, customer_id, title, starts_at, ends_at, status, visit_purpose, notes, expected_amount_cents',
        )
        .eq('tenant_id', actor.tenantId)
        .eq('status', 'scheduled')
        .gte('starts_at', filter.from)
        .lt('starts_at', filter.to)
        .order('starts_at', { ascending: true })
        .limit(filter.limit);
  if (listed.error) throw listed.error;
  const raw = listed.data ?? [];
  const rows = visibleVisits(
    actor,
    raw.map((row) => toVisitRow(row)),
    filter.assigneeUserId ? new Set(raw.map((row) => row.id)) : new Set<string>(),
  );
  const cards = await customerCards(
    admin,
    actor.tenantId,
    rows.map((row) => row.customer_id),
  );
  return rows.map((row) =>
    projectVisit(
      actor,
      row,
      cards.get(row.customer_id) ?? { name: 'Customer', phone: null, address: null },
    ),
  );
}

export async function getVisit(
  admin: Db,
  actor: McpActor,
  visitId: string,
): Promise<PublicVisit | null> {
  const { data, error } = await admin
    .from('tenant_scheduled_visits')
    .select(
      'id, tenant_id, customer_id, property_id, title, starts_at, ends_at, status, visit_purpose, notes, expected_amount_cents',
    )
    .eq('tenant_id', actor.tenantId)
    .eq('id', visitId)
    .maybeSingle();
  if (error) throw error;
  if (!data || data.tenant_id !== actor.tenantId) return null;
  const assigned = await assignedIds(admin, actor.userId, [data.id]);
  const visible = visibleVisits(actor, [toVisitRow(data)], assigned);
  const row = visible[0];
  if (!row) return null;
  let address: string | null = null;
  if (data.property_id) {
    const { data: property, error: propertyError } = await admin
      .from('tenant_customer_properties')
      .select('tenant_id, address_line1, address_line2, city, state, postal_code')
      .eq('tenant_id', actor.tenantId)
      .eq('id', data.property_id)
      .maybeSingle();
    if (propertyError) throw propertyError;
    if (property && property.tenant_id === actor.tenantId) address = addressLine(property);
  }
  const cards = await customerCards(admin, actor.tenantId, [row.customer_id]);
  const card = cards.get(row.customer_id) ?? { name: 'Customer', phone: null, address: null };
  return projectVisit(actor, row, { ...card, address: address ?? card.address });
}

export type PublicClient = {
  id: string;
  status: string;
  name: string;
  email: string | null;
  phone: string | null;
  company_name: string | null;
  properties: Array<{
    id: string;
    label: string | null;
    address: string | null;
    property_kind: string;
  }>;
};

type Identity = {
  full_name: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
};

function readIdentity(value: unknown): Identity | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Identity;
  return row;
}

async function clientsByIds(admin: Db, actor: McpActor, ids: string[]): Promise<PublicClient[]> {
  if (ids.length === 0) return [];
  const [
    { data, error },
    { data: profiles, error: profileError },
    { data: properties, error: propertyError },
  ] = await Promise.all([
    admin
      .from('customers')
      .select(
        'id, tenant_id, status, customer_identities ( full_name, first_name, last_name, email, phone )',
      )
      .eq('tenant_id', actor.tenantId)
      .in('id', ids),
    admin
      .from('tenant_customer_profiles')
      .select('customer_id, tenant_id, company_name')
      .eq('tenant_id', actor.tenantId)
      .in('customer_id', ids),
    admin
      .from('tenant_customer_properties')
      .select(
        'id, customer_id, tenant_id, label, property_kind, address_line1, address_line2, city, state, postal_code',
      )
      .eq('tenant_id', actor.tenantId)
      .in('customer_id', ids),
  ]);
  if (error) throw error;
  if (profileError) throw profileError;
  if (propertyError) throw propertyError;
  const company = new Map<string, string | null>();
  for (const profile of visibleTenantRows(actor, profiles ?? [])) {
    company.set(profile.customer_id, profile.company_name);
  }
  const propertyRows = visibleTenantRows(actor, properties ?? []);
  return visibleTenantRows(actor, data ?? []).map((customer) => {
    const identity = readIdentity(customer.customer_identities);
    return {
      id: customer.id,
      status: customer.status,
      name: customerName(identity),
      email: identity?.email ?? null,
      phone: identity?.phone ?? null,
      company_name: company.get(customer.id) ?? null,
      properties: propertyRows
        .filter((property) => property.customer_id === customer.id)
        .map((property) => ({
          id: property.id,
          label: property.label,
          address: addressLine(property),
          property_kind: property.property_kind,
        })),
    };
  });
}

export async function searchClients(
  admin: Db,
  actor: McpActor,
  text: string,
): Promise<PublicClient[]> {
  const pattern = ilikePattern(text);
  const [byName, byEmail, byPhone, byCompany] = await Promise.all([
    admin
      .from('customers')
      .select('id, tenant_id, customer_identities!inner ( full_name )')
      .eq('tenant_id', actor.tenantId)
      .ilike('customer_identities.full_name', pattern)
      .limit(CLIENT_RESULT_LIMIT),
    admin
      .from('customers')
      .select('id, tenant_id, customer_identities!inner ( email )')
      .eq('tenant_id', actor.tenantId)
      .ilike('customer_identities.email', pattern)
      .limit(CLIENT_RESULT_LIMIT),
    admin
      .from('customers')
      .select('id, tenant_id, customer_identities!inner ( phone )')
      .eq('tenant_id', actor.tenantId)
      .ilike('customer_identities.phone', pattern)
      .limit(CLIENT_RESULT_LIMIT),
    admin
      .from('tenant_customer_profiles')
      .select('customer_id, tenant_id')
      .eq('tenant_id', actor.tenantId)
      .ilike('company_name', pattern)
      .limit(CLIENT_RESULT_LIMIT),
  ]);
  if (byName.error) throw byName.error;
  if (byEmail.error) throw byEmail.error;
  if (byPhone.error) throw byPhone.error;
  if (byCompany.error) throw byCompany.error;
  const ids: string[] = [];
  for (const row of [...(byName.data ?? []), ...(byEmail.data ?? []), ...(byPhone.data ?? [])]) {
    if (row.tenant_id === actor.tenantId && !ids.includes(row.id)) ids.push(row.id);
  }
  const phoneIdentityIds = await identityIdsMatchingPhoneQuery(admin, actor.tenantId, text);
  if (phoneIdentityIds.length > 0) {
    const { data: phoneCustomers, error: phoneCustomerError } = await admin
      .from('customers')
      .select('id, tenant_id')
      .eq('tenant_id', actor.tenantId)
      .in('customer_identity_id', phoneIdentityIds)
      .limit(CLIENT_RESULT_LIMIT);
    if (phoneCustomerError) throw phoneCustomerError;
    for (const row of phoneCustomers ?? []) {
      if (row.tenant_id === actor.tenantId && !ids.includes(row.id)) ids.push(row.id);
    }
  }
  for (const row of byCompany.data ?? []) {
    if (row.tenant_id === actor.tenantId && !ids.includes(row.customer_id))
      ids.push(row.customer_id);
  }
  const clients = await clientsByIds(admin, actor, ids.slice(0, CLIENT_RESULT_LIMIT));
  return clients.slice(0, CLIENT_RESULT_LIMIT);
}

export async function getClient(
  admin: Db,
  actor: McpActor,
  customerId: string,
): Promise<PublicClient | null> {
  const clients = await clientsByIds(admin, actor, [customerId]);
  return clients[0] ?? null;
}

export type PublicQuote = {
  id: string;
  customer_id: string;
  title: string;
  status: string;
  amount_cents: number | null;
  currency: string;
  valid_until: string | null;
  created_at: string;
};

export async function listQuotes(
  admin: Db,
  actor: McpActor,
  status: QuoteStatusFilter | 'all',
): Promise<PublicQuote[]> {
  let query = admin
    .from('tenant_quotes')
    .select(
      'id, tenant_id, customer_id, title, status, amount_cents, currency, valid_until, created_at',
    )
    .eq('tenant_id', actor.tenantId)
    .order('created_at', { ascending: false })
    .limit(QUOTE_RESULT_LIMIT);
  if (status !== 'all') query = query.eq('status', status);
  const { data, error } = await query;
  if (error) throw error;
  return visibleTenantRows(actor, data ?? []).map((row) => ({
    id: row.id,
    customer_id: row.customer_id,
    title: row.title,
    status: row.status,
    amount_cents: row.amount_cents,
    currency: row.currency,
    valid_until: row.valid_until,
    created_at: row.created_at,
  }));
}

export type PublicInvoice = {
  id: string;
  customer_id: string;
  title: string;
  status: string;
  currency: string;
  amount_cents: number;
  amount_paid_cents: number;
  outstanding_cents: number;
  due_date: string | null;
  created_at: string;
};

export async function listInvoices(
  admin: Db,
  actor: McpActor,
  status: InvoiceStatusFilter | 'all',
): Promise<{
  invoices: PublicInvoice[];
  total_outstanding_cents: number;
  outstanding_truncated: boolean;
}> {
  let query = admin
    .from('tenant_invoices')
    .select(
      'id, tenant_id, customer_id, title, status, currency, amount_cents, amount_paid_cents, due_date, created_at',
    )
    .eq('tenant_id', actor.tenantId)
    .order('created_at', { ascending: false })
    .limit(INVOICE_RESULT_LIMIT);
  if (status !== 'all') query = query.eq('status', status);
  const [{ data, error }, outstanding] = await Promise.all([
    query,
    admin
      .from('tenant_invoices')
      .select('tenant_id, amount_cents, amount_paid_cents')
      .eq('tenant_id', actor.tenantId)
      .eq('status', 'open')
      .limit(OUTSTANDING_SCAN_LIMIT),
  ]);
  if (error) throw error;
  if (outstanding.error) throw outstanding.error;
  const openRows = visibleTenantRows(actor, outstanding.data ?? []);
  const total = openRows.reduce(
    (sum, row) => sum + outstandingCents(row.amount_cents, row.amount_paid_cents),
    0,
  );
  return {
    invoices: visibleTenantRows(actor, data ?? []).map((row) => ({
      id: row.id,
      customer_id: row.customer_id,
      title: row.title,
      status: row.status,
      currency: row.currency,
      amount_cents: row.amount_cents,
      amount_paid_cents: row.amount_paid_cents,
      outstanding_cents:
        row.status === 'open' ? outstandingCents(row.amount_cents, row.amount_paid_cents) : 0,
      due_date: row.due_date,
      created_at: row.created_at,
    })),
    total_outstanding_cents: total,
    outstanding_truncated: openRows.length >= OUTSTANDING_SCAN_LIMIT,
  };
}
