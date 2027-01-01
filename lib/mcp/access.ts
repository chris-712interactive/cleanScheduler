import type { AppClaims, TenantRole } from '@/lib/auth/types';
import { isPlatformStaffRole } from '@/lib/auth/platformRoles';
import type { PermissionKey } from '@/lib/tenant/permissionCatalog';
import { isFieldEmployeeRole } from '@/lib/tenant/fieldEmployeeAccess';
import {
  CLIENT_RESULT_LIMIT,
  INVOICE_RESULT_LIMIT,
  INVOICE_STATUSES,
  QUOTE_RESULT_LIMIT,
  QUOTE_STATUSES,
  VISIT_RANGE_DEFAULT_MS,
  VISIT_RANGE_MAX_MS,
  VISIT_RESULT_LIMIT,
  type InvoiceStatusFilter,
  type QuoteStatusFilter,
} from '@/lib/mcp/constants';
import { MCP_READ_SCOPE, scopeIncludesWrite, type McpGrantScope } from '@/lib/mcp/scopes';
import { MCP_WRITE_TOOL_NAMES, type McpWriteToolName } from '@/lib/mcp/writeTools';

export const MCP_READ_TOOL_NAMES = [
  'list_upcoming_visits',
  'get_visit',
  'search_clients',
  'get_client',
  'list_quotes',
  'list_invoices',
  'get_website',
] as const;

export const MCP_TOOL_NAMES = [...MCP_READ_TOOL_NAMES, ...MCP_WRITE_TOOL_NAMES] as const;

export type McpToolName = (typeof MCP_TOOL_NAMES)[number];

export type McpActor = {
  userId: string;
  tenantId: string;
  role: TenantRole;
  permissions: ReadonlySet<PermissionKey>;
  scope: McpGrantScope;
  grantId: string;
};

export type McpConnectionBlock = 'platform_staff' | 'support_session';

/**
 * Platform staff and live support sessions cannot mint or use a connector token.
 * `app_metadata` is the only claim source. `user_metadata` is ignored by extractClaims.
 */
export function mcpConnectionBlockReason(claims: AppClaims): McpConnectionBlock | null {
  if (isPlatformStaffRole(claims.appRole)) return 'platform_staff';
  if (claims.masqueradeTargetTenantId) return 'support_session';
  return null;
}

/**
 * Workspace id comes from the membership row that was checked for this token.
 * A tenant id on the call, or one stuffed into user_metadata, is not used.
 */
export function tenantForToken(input: {
  tokenTenantId: string;
  requestedTenantId?: string | null;
}): string | 'reject' {
  if (input.requestedTenantId && input.requestedTenantId !== input.tokenTenantId) {
    return 'reject';
  }
  return input.tokenTenantId;
}

export function actorFromMembership(input: {
  userId: string;
  membershipTenantId: string;
  role: TenantRole;
  permissions: ReadonlySet<PermissionKey>;
  scope?: McpGrantScope;
  grantId?: string;
}): McpActor {
  return {
    userId: input.userId,
    tenantId: input.membershipTenantId,
    role: input.role,
    permissions: input.permissions,
    scope: input.scope ?? MCP_READ_SCOPE,
    grantId: input.grantId ?? '',
  };
}

/** Field employees stay on their own visits. Other roles follow the same permission keys as the nav. */
export function mcpToolsFor(actor: McpActor): McpToolName[] {
  if (isFieldEmployeeRole(actor.role)) {
    return ['list_upcoming_visits', 'get_visit'];
  }
  const tools: McpToolName[] = [];
  if (actor.permissions.has('schedule.view')) {
    tools.push('list_upcoming_visits', 'get_visit');
  }
  if (actor.permissions.has('customers.view')) {
    tools.push('search_clients', 'get_client');
  }
  if (actor.permissions.has('quotes.view')) {
    tools.push('list_quotes');
  }
  if (actor.permissions.has('billing.view')) {
    tools.push('list_invoices');
  }
  if (actor.permissions.has('settings.view')) {
    tools.push('get_website');
  }
  if (scopeIncludesWrite(actor.scope) && !isFieldEmployeeRole(actor.role)) {
    if (actor.permissions.has('customers.manage')) {
      tools.push('create_client', 'update_client');
    }
    if (actor.permissions.has('schedule.manage')) {
      tools.push('create_visit', 'update_visit');
      if (actor.role === 'owner' || actor.role === 'admin') {
        tools.push('delete_visit');
      }
    }
    if (actor.permissions.has('quotes.manage')) {
      tools.push('create_quote', 'update_quote');
    }
    if (actor.permissions.has('invoices.manage') || actor.permissions.has('billing.manage')) {
      tools.push('create_invoice', 'update_invoice', 'record_payment', 'send_invoice');
    }
    if (actor.permissions.has('billing.manage')) {
      tools.push('charge_saved_payment_method', 'delete_invoice');
    }
    if (actor.permissions.has('messages.reply')) {
      tools.push('create_message', 'send_message');
    }
    if (actor.role === 'owner' || actor.role === 'admin') {
      tools.push('update_website', 'update_website_page');
    }
  }
  return tools;
}

export type ToolCallGate = 'ok' | 'unknown' | 'insufficient_scope' | 'denied';

/** Write tools without mcp:write are insufficient_scope even when the role could edit. */
export function toolCallGate(actor: McpActor, name: string): ToolCallGate {
  const known = (MCP_TOOL_NAMES as readonly string[]).includes(name);
  if (!known) return 'unknown';
  const writeTool = (MCP_WRITE_TOOL_NAMES as readonly string[]).includes(name);
  if (writeTool && !scopeIncludesWrite(actor.scope)) return 'insufficient_scope';
  if (!toolAllowed(actor, name as McpToolName)) return 'denied';
  return 'ok';
}

export function toolAllowed(actor: McpActor, tool: McpToolName): boolean {
  return mcpToolsFor(actor).includes(tool);
}

export type VisitWindow = { from: string; to: string };

export function resolveVisitWindow(input: {
  from?: string | null;
  to?: string | null;
  now: Date;
}): VisitWindow | { error: string } {
  const from = input.from ? new Date(input.from) : input.now;
  const to = input.to ? new Date(input.to) : new Date(from.getTime() + VISIT_RANGE_DEFAULT_MS);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    return { error: 'Use an ISO-8601 start and end.' };
  }
  if (to.getTime() <= from.getTime()) {
    return { error: 'The end must be after the start.' };
  }
  if (to.getTime() - from.getTime() > VISIT_RANGE_MAX_MS) {
    return { error: 'The date range can be at most 90 days.' };
  }
  return { from: from.toISOString(), to: to.toISOString() };
}

export type VisitListFilter = {
  tenantId: string;
  assigneeUserId: string | null;
  from: string;
  to: string;
  limit: number;
};

export function visitListFilter(actor: McpActor, window: VisitWindow): VisitListFilter {
  return {
    tenantId: actor.tenantId,
    assigneeUserId: isFieldEmployeeRole(actor.role) ? actor.userId : null,
    from: window.from,
    to: window.to,
    limit: VISIT_RESULT_LIMIT,
  };
}

export type VisitRow = {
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
};

export function visibleVisits(
  actor: McpActor,
  rows: readonly VisitRow[],
  assignedVisitIds: ReadonlySet<string>,
): VisitRow[] {
  return rows.filter((row) => {
    if (row.tenant_id !== actor.tenantId) return false;
    if (isFieldEmployeeRole(actor.role) && !assignedVisitIds.has(row.id)) return false;
    return true;
  });
}

export type PublicVisit = {
  id: string;
  title: string;
  status: string;
  starts_at: string;
  ends_at: string;
  visit_purpose: string;
  customer_id: string;
  customer_name: string;
  address: string | null;
  phone: string | null;
  notes: string | null;
  expected_amount_cents?: number | null;
};

export function projectVisit(
  actor: McpActor,
  row: VisitRow,
  customer: { name: string; phone: string | null; address: string | null },
): PublicVisit {
  const visit: PublicVisit = {
    id: row.id,
    title: row.title,
    status: row.status,
    starts_at: row.starts_at,
    ends_at: row.ends_at,
    visit_purpose: row.visit_purpose,
    customer_id: row.customer_id,
    customer_name: customer.name,
    address: customer.address,
    phone: customer.phone,
    notes: row.notes,
  };
  if (!isFieldEmployeeRole(actor.role) && actor.permissions.has('billing.view')) {
    visit.expected_amount_cents = row.expected_amount_cents;
  }
  return visit;
}

export function visibleTenantRows<T extends { tenant_id: string }>(
  actor: McpActor,
  rows: readonly T[],
): T[] {
  return rows.filter((row) => row.tenant_id === actor.tenantId);
}

export function parseQuoteStatus(
  value: string | null | undefined,
): QuoteStatusFilter | 'all' | { error: string } {
  const status = value?.trim() ?? '';
  if (!status) return 'all';
  if ((QUOTE_STATUSES as readonly string[]).includes(status)) return status as QuoteStatusFilter;
  return { error: 'Quote status must be draft, sent, accepted, declined, or expired.' };
}

export function parseInvoiceStatus(
  value: string | null | undefined,
): InvoiceStatusFilter | 'all' | { error: string } {
  const status = value?.trim() ?? '';
  if (!status) return 'all';
  if ((INVOICE_STATUSES as readonly string[]).includes(status))
    return status as InvoiceStatusFilter;
  return { error: 'Invoice status must be draft, open, paid, or void.' };
}

export function outstandingCents(amountCents: number, paidCents: number): number {
  return Math.max(0, amountCents - paidCents);
}

export function listLimits(): {
  visits: number;
  clients: number;
  quotes: number;
  invoices: number;
} {
  return {
    visits: VISIT_RESULT_LIMIT,
    clients: CLIENT_RESULT_LIMIT,
    quotes: QUOTE_RESULT_LIMIT,
    invoices: INVOICE_RESULT_LIMIT,
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseRecordId(value: string | null | undefined): string | { error: string } {
  const id = value?.trim() ?? '';
  if (!UUID_RE.test(id)) return { error: 'That id is not a valid record id.' };
  return id;
}

export function searchText(value: string | null | undefined): string | { error: string } {
  const text = value?.trim() ?? '';
  if (text.length < 1) return { error: 'Enter a name, email, phone, or company.' };
  if (text.length > 80) return { error: 'Search text can be at most 80 characters.' };
  const cleaned = text
    .replace(/[%_\\,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return { error: 'Enter a name, email, phone, or company.' };
  return cleaned;
}

export function ilikePattern(text: string): string {
  return `%${text}%`;
}

export function toolDeniedMessage(tool: McpToolName): string {
  if (
    tool === 'list_invoices' ||
    tool === 'create_invoice' ||
    tool === 'update_invoice' ||
    tool === 'record_payment' ||
    tool === 'send_invoice' ||
    tool === 'charge_saved_payment_method' ||
    tool === 'delete_invoice'
  ) {
    return 'You do not have billing access in this workspace.';
  }
  if (tool === 'create_message' || tool === 'send_message') {
    return 'You do not have message access in this workspace.';
  }
  if (tool === 'list_quotes' || tool === 'create_quote' || tool === 'update_quote') {
    return 'You do not have quote access in this workspace.';
  }
  if (
    tool === 'search_clients' ||
    tool === 'get_client' ||
    tool === 'create_client' ||
    tool === 'update_client'
  ) {
    return 'You do not have customer access in this workspace.';
  }
  if (
    tool === 'create_visit' ||
    tool === 'update_visit' ||
    tool === 'delete_visit' ||
    tool === 'list_upcoming_visits' ||
    tool === 'get_visit'
  ) {
    return 'You do not have schedule access in this workspace.';
  }
  if (tool === 'get_website' || tool === 'update_website' || tool === 'update_website_page') {
    return 'You do not have website access in this workspace.';
  }
  return 'You do not have access to that in this workspace.';
}

export function isWriteTool(tool: McpToolName): tool is McpWriteToolName {
  return (MCP_WRITE_TOOL_NAMES as readonly string[]).includes(tool);
}
