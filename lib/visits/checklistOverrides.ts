import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import {
  parseChecklistTemplateItems,
  type ChecklistItemSource,
  type ChecklistTemplateItem,
} from '@/lib/visits/visitChecklist';

type Admin = SupabaseClient<Database>;

export type ChecklistOverrideMode = 'add' | 'replace';

export type { ChecklistItemSource };

export type ChecklistOverrideLayer = {
  mode: ChecklistOverrideMode;
  items: ChecklistTemplateItem[];
};

export type ResolvedChecklistItem = ChecklistTemplateItem & {
  source: ChecklistItemSource;
};

const LAYER_ITEM_CAP = 20;
const RESOLVED_ITEM_CAP = 60;
const ITEM_ID_CAP = 80;

export function checklistOverrideLabelKey(label: string): string {
  return label.trim().toLowerCase();
}

function clipItemId(id: string): string {
  return id.trim().slice(0, ITEM_ID_CAP);
}

/** Keep the first id and the first label. Later copies are dropped. */
export function dedupeChecklistItems(items: ChecklistTemplateItem[]): ChecklistTemplateItem[] {
  const ids = new Set<string>();
  const labels = new Set<string>();
  const out: ChecklistTemplateItem[] = [];
  for (const item of items) {
    const id = clipItemId(item.id);
    const label = item.label.trim().slice(0, 120);
    const labelKey = checklistOverrideLabelKey(label);
    if (!id || !label || ids.has(id) || labels.has(labelKey)) continue;
    ids.add(id);
    labels.add(labelKey);
    out.push({ id, label });
    if (out.length >= LAYER_ITEM_CAP) break;
  }
  return out;
}

function tagItems(
  items: ChecklistTemplateItem[],
  source: ChecklistItemSource,
): ResolvedChecklistItem[] {
  return items.map((item) => ({ id: item.id, label: item.label, source }));
}

function applyOverrideLayer(
  base: ResolvedChecklistItem[],
  layer: ChecklistOverrideLayer | null | undefined,
  source: ChecklistItemSource,
): ResolvedChecklistItem[] {
  if (!layer) return base;
  const incoming = dedupeChecklistItems(layer.items);
  if (layer.mode === 'replace') return tagItems(incoming, source);

  const ids = new Set(base.map((item) => item.id));
  const labels = new Set(base.map((item) => checklistOverrideLabelKey(item.label)));
  const out = [...base];
  for (const item of incoming) {
    const labelKey = checklistOverrideLabelKey(item.label);
    if (ids.has(item.id) || labels.has(labelKey)) continue;
    ids.add(item.id);
    labels.add(labelKey);
    out.push({ id: item.id, label: item.label, source });
  }
  return out;
}

/**
 * Property, then customer, then the service-type list.
 * Add layers append. A replace at a level drops everything below it.
 */
export function resolveChecklistLayers(input: {
  serviceItems: ChecklistTemplateItem[];
  customer?: ChecklistOverrideLayer | null;
  property?: ChecklistOverrideLayer | null;
}): ResolvedChecklistItem[] {
  const service = tagItems(dedupeChecklistItems(input.serviceItems), 'service');
  const afterCustomer = applyOverrideLayer(service, input.customer, 'customer');
  return applyOverrideLayer(afterCustomer, input.property, 'property').slice(0, RESOLVED_ITEM_CAP);
}

/**
 * Lines keep an existing id when the label is unchanged (case-insensitive).
 * New lines get a new id so checklist photos stay attached to the same item.
 */
export function preserveChecklistItemIds(
  rawLines: string,
  previous: ChecklistTemplateItem[],
  mintId: () => string = () => `ovr_${crypto.randomUUID()}`,
): ChecklistTemplateItem[] {
  const previousByLabel = new Map<string, string>();
  for (const item of previous) {
    const key = checklistOverrideLabelKey(item.label);
    const id = clipItemId(item.id);
    if (!key || !id || previousByLabel.has(key)) continue;
    previousByLabel.set(key, id);
  }

  const lines = rawLines.split(/\r?\n/);
  const seenLabels = new Set<string>();
  const usedIds = new Set<string>();
  const out: ChecklistTemplateItem[] = [];

  for (const line of lines) {
    const label = line.trim().slice(0, 120);
    const key = checklistOverrideLabelKey(label);
    if (!label || seenLabels.has(key)) continue;
    seenLabels.add(key);
    let id = previousByLabel.get(key) ?? '';
    if (!id || usedIds.has(id)) {
      id = clipItemId(mintId());
    }
    if (!id || usedIds.has(id)) continue;
    usedIds.add(id);
    out.push({ id, label });
    if (out.length >= LAYER_ITEM_CAP) break;
  }

  return out;
}

export function parseChecklistOverrideMode(raw: unknown): ChecklistOverrideMode | null {
  const mode = String(raw ?? '').trim();
  if (mode === 'add' || mode === 'replace') return mode;
  return null;
}

const OVERRIDE_LINE_CAP = 20;
const OVERRIDE_LABEL_CAP = 120;

/** Reject a list the editor would otherwise clip without telling the owner. */
export function checklistOverrideLineError(rawLines: string): string | null {
  const lines = rawLines
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length > OVERRIDE_LINE_CAP) {
    return 'A checklist can have at most 20 tasks.';
  }
  if (lines.some((line) => line.length > OVERRIDE_LABEL_CAP)) {
    return 'Each task can be at most 120 characters.';
  }
  return null;
}

export function isMissingChecklistOverrideTable(
  error:
    { code?: string | null; message?: string | null; details?: string | null } | null | undefined,
): boolean {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  const text = [error.message, error.details].filter(Boolean).join(' ');
  return /tenant_checklist_overrides/i.test(text) && /does not exist|schema cache/i.test(text);
}

function layerFromRow(row: { mode: string; items: unknown }): ChecklistOverrideLayer | null {
  const mode = parseChecklistOverrideMode(row.mode);
  if (!mode) return null;
  return { mode, items: parseChecklistTemplateItems(row.items) };
}

export type ChecklistOverrideLoadStatus = 'ready' | 'missing' | 'error';

export async function loadChecklistOverrideLayers(
  admin: Admin,
  params: { tenantId: string; customerId: string; propertyId?: string | null },
): Promise<{
  status: ChecklistOverrideLoadStatus;
  customer: ChecklistOverrideLayer | null;
  property: ChecklistOverrideLayer | null;
}> {
  const empty = { customer: null, property: null };
  if (!params.customerId) return { status: 'ready', ...empty };

  const { data, error } = await admin
    .from('tenant_checklist_overrides')
    .select('property_id, mode, items')
    .eq('tenant_id', params.tenantId)
    .eq('customer_id', params.customerId);

  if (error) {
    if (isMissingChecklistOverrideTable(error)) return { status: 'missing', ...empty };
    console.error('[checklist overrides]', error.message);
    return { status: 'error', ...empty };
  }

  let customer: ChecklistOverrideLayer | null = null;
  let property: ChecklistOverrideLayer | null = null;
  for (const row of data ?? []) {
    const layer = layerFromRow(row);
    if (!layer) continue;
    if (!row.property_id) {
      customer = layer;
    } else if (params.propertyId && row.property_id === params.propertyId) {
      property = layer;
    }
  }
  return { status: 'ready', customer, property };
}

export type CustomerChecklistOverrideMap = {
  /** False when the override table is not installed yet. */
  ready: boolean;
  /** True when the read failed for a reason other than a missing table. */
  loadError: boolean;
  customer: ChecklistOverrideLayer | null;
  byPropertyId: Record<string, ChecklistOverrideLayer>;
};

export async function loadCustomerChecklistOverrides(
  admin: Admin,
  tenantId: string,
  customerId: string,
): Promise<CustomerChecklistOverrideMap> {
  const { data, error } = await admin
    .from('tenant_checklist_overrides')
    .select('property_id, mode, items')
    .eq('tenant_id', tenantId)
    .eq('customer_id', customerId);

  if (error) {
    const missing = isMissingChecklistOverrideTable(error);
    if (!missing) console.error('[checklist overrides]', error.message);
    return {
      ready: false,
      loadError: !missing,
      customer: null,
      byPropertyId: {},
    };
  }

  let customer: ChecklistOverrideLayer | null = null;
  const byPropertyId: Record<string, ChecklistOverrideLayer> = {};
  for (const row of data ?? []) {
    const layer = layerFromRow(row);
    if (!layer) continue;
    if (!row.property_id) customer = layer;
    else byPropertyId[row.property_id] = layer;
  }
  return { ready: true, loadError: false, customer, byPropertyId };
}
