import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '@/lib/supabase/database.types';
import {
  loadChecklistOverrideLayers,
  resolveChecklistLayers,
  type ChecklistOverrideLoadStatus,
  type ResolvedChecklistItem,
} from '@/lib/visits/checklistOverrides';
import {
  instantiateVisitChecklist,
  parseChecklistTemplateItems,
  parseVisitChecklistItems,
  type ChecklistTemplateItem,
  type VisitChecklistItem,
} from '@/lib/visits/visitChecklist';

type Admin = SupabaseClient<Database>;

/** Pure resolver used by tests and the DB-backed loader. */
export function pickChecklistTemplateItems(input: {
  visitPurpose: string | null | undefined;
  consultationChecklistItems: unknown;
  serviceChecklistItems: unknown;
}): ChecklistTemplateItem[] {
  if (input.visitPurpose === 'consultation') {
    return parseChecklistTemplateItems(input.consultationChecklistItems);
  }
  return parseChecklistTemplateItems(input.serviceChecklistItems);
}

async function serviceTemplateItemsForVisit(
  admin: Admin,
  params: { tenantId: string },
  visit: {
    visit_purpose: string | null;
    consultation_service_template_id: string | null;
    quote_line_item_id: string | null;
  },
): Promise<ChecklistTemplateItem[]> {
  if (visit.visit_purpose === 'consultation') {
    if (!visit.consultation_service_template_id) return [];
    const { data: template } = await admin
      .from('tenant_service_templates')
      .select('consultation_checklist_items')
      .eq('id', visit.consultation_service_template_id)
      .eq('tenant_id', params.tenantId)
      .maybeSingle();

    return pickChecklistTemplateItems({
      visitPurpose: 'consultation',
      consultationChecklistItems: template?.consultation_checklist_items,
      serviceChecklistItems: null,
    });
  }

  if (!visit.quote_line_item_id) return [];

  const { data: line } = await admin
    .from('tenant_quote_line_items')
    .select('service_template_id')
    .eq('id', visit.quote_line_item_id)
    .eq('tenant_id', params.tenantId)
    .maybeSingle();

  if (!line?.service_template_id) return [];

  const { data: template } = await admin
    .from('tenant_service_templates')
    .select('checklist_items')
    .eq('id', line.service_template_id)
    .eq('tenant_id', params.tenantId)
    .maybeSingle();

  return pickChecklistTemplateItems({
    visitPurpose: 'service',
    consultationChecklistItems: null,
    serviceChecklistItems: template?.checklist_items,
  });
}

/** Property override, then customer override, then the service-type template. */
export async function resolveLayeredVisitChecklist(
  admin: Admin,
  params: { tenantId: string; visitId: string },
): Promise<{ items: ResolvedChecklistItem[]; overrideStatus: ChecklistOverrideLoadStatus }> {
  const { data: visit } = await admin
    .from('tenant_scheduled_visits')
    .select(
      'customer_id, property_id, quote_line_item_id, visit_purpose, consultation_service_template_id',
    )
    .eq('id', params.visitId)
    .eq('tenant_id', params.tenantId)
    .maybeSingle();

  if (!visit) return { items: [], overrideStatus: 'ready' };

  const serviceItems = await serviceTemplateItemsForVisit(admin, params, visit);
  if (!visit.customer_id) {
    return {
      items: resolveChecklistLayers({ serviceItems, customer: null, property: null }),
      overrideStatus: 'ready',
    };
  }

  const layers = await loadChecklistOverrideLayers(admin, {
    tenantId: params.tenantId,
    customerId: visit.customer_id,
    propertyId: visit.property_id,
  });
  if (layers.status === 'error') return { items: [], overrideStatus: 'error' };

  return {
    items: resolveChecklistLayers({
      serviceItems,
      customer: layers.customer,
      property: layers.property,
    }),
    overrideStatus: layers.status,
  };
}

/**
 * A saved row is the snapshot. Later template edits do not rewrite it.
 * A visit with no row yet takes the template resolved now.
 */
export function nextVisitChecklistSnapshot(input: {
  existing: unknown | null;
  template: ResolvedChecklistItem[];
}): { items: VisitChecklistItem[]; insert: boolean } {
  if (input.existing !== null) {
    return { items: parseVisitChecklistItems(input.existing), insert: false };
  }
  const items = instantiateVisitChecklist(input.template);
  if (items.length === 0) return { items: [], insert: false };
  return { items, insert: true };
}

/**
 * A failed override read must not freeze the service-type list. A missing
 * override table still snapshots that list, because there is no layer to add.
 */
export function checklistSnapshotForVisit(input: {
  existing: unknown | null;
  overrideStatus: ChecklistOverrideLoadStatus;
  template: ResolvedChecklistItem[];
}): { items: VisitChecklistItem[]; insert: boolean } {
  if (input.existing === null && input.overrideStatus === 'error') {
    return { items: [], insert: false };
  }
  return nextVisitChecklistSnapshot({
    existing: input.existing,
    template: input.template,
  });
}

/** Load or create visit checklist state from the service template. */
export async function ensureVisitChecklistState(
  admin: Admin,
  params: { tenantId: string; visitId: string },
): Promise<VisitChecklistItem[]> {
  const { data: existing, error: existingError } = await admin
    .from('tenant_visit_checklist_state')
    .select('items')
    .eq('tenant_id', params.tenantId)
    .eq('visit_id', params.visitId)
    .maybeSingle();

  if (existingError) {
    console.error('[visit checklist]', existingError.message);
    return [];
  }

  if (existing) {
    return checklistSnapshotForVisit({
      existing: existing.items,
      overrideStatus: 'ready',
      template: [],
    }).items;
  }

  const resolved = await resolveLayeredVisitChecklist(admin, params);
  const snapshot = checklistSnapshotForVisit({
    existing: null,
    overrideStatus: resolved.overrideStatus,
    template: resolved.items,
  });

  if (snapshot.insert) {
    await admin.from('tenant_visit_checklist_state').insert({
      tenant_id: params.tenantId,
      visit_id: params.visitId,
      items: snapshot.items as unknown as Json,
      updated_at: new Date().toISOString(),
    });
  }

  return snapshot.items;
}

export async function toggleVisitChecklistItem(
  admin: Admin,
  params: { tenantId: string; visitId: string; itemId: string; done: boolean },
): Promise<VisitChecklistItem[] | { error: string }> {
  const items = await ensureVisitChecklistState(admin, params);
  if (items.length === 0) return { error: 'No checklist for this visit.' };

  const now = new Date().toISOString();
  const next = items.map((item) =>
    item.id === params.itemId
      ? { ...item, done: params.done, done_at: params.done ? now : null }
      : item,
  );

  const { error } = await admin.from('tenant_visit_checklist_state').upsert(
    {
      tenant_id: params.tenantId,
      visit_id: params.visitId,
      items: next as unknown as Json,
      updated_at: now,
    },
    { onConflict: 'tenant_id,visit_id' },
  );

  if (error) return { error: error.message };
  return next;
}
