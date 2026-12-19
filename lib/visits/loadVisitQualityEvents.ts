import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import {
  isMissingQualityEventsTable,
  type QualityEventKind,
  type QualityEventLoad,
  type QualityEventRecord,
} from '@/lib/visits/visitQualityEvents';

type Admin = SupabaseClient<Database>;

type EventRow = {
  id: string;
  kind: string;
  note: string | null;
  occurred_at: string;
  visit_id: string;
  customer_id: string;
};

function asKind(kind: string): QualityEventKind | null {
  if (kind === 'complaint' || kind === 'reclean') return kind;
  return null;
}

export async function loadCustomerQualityEvents(
  admin: Admin,
  tenantId: string,
  customerId: string,
): Promise<QualityEventLoad> {
  const eventsRes = await admin
    .from('tenant_visit_quality_events')
    .select('id, kind, note, occurred_at, visit_id, customer_id')
    .eq('tenant_id', tenantId)
    .eq('customer_id', customerId)
    .order('occurred_at', { ascending: false })
    .limit(100);

  if (eventsRes.error) {
    return {
      events: [],
      status: isMissingQualityEventsTable(eventsRes.error) ? 'missing' : 'error',
    };
  }

  const rows = ((eventsRes.data ?? []) as EventRow[]).flatMap((row) => {
    const kind = asKind(row.kind);
    return kind ? [{ ...row, kind }] : [];
  });
  if (rows.length === 0) return { events: [], status: 'ok' };

  const visitIds = [...new Set(rows.map((row) => row.visit_id))];
  const visitsRes = await admin
    .from('tenant_scheduled_visits')
    .select('id, title, property_id')
    .eq('tenant_id', tenantId)
    .in('id', visitIds);
  if (visitsRes.error) return { events: [], status: 'error' };

  const visits = new Map(
    (visitsRes.data ?? []).map((visit) => [
      visit.id,
      { title: visit.title, propertyId: visit.property_id },
    ]),
  );
  const propertyIds = [
    ...new Set(
      [...visits.values()].flatMap((visit) => (visit.propertyId ? [visit.propertyId] : [])),
    ),
  ];
  const labels = new Map<string, string | null>();
  if (propertyIds.length > 0) {
    const propertiesRes = await admin
      .from('tenant_customer_properties')
      .select('id, label')
      .eq('tenant_id', tenantId)
      .in('id', propertyIds);
    if (propertiesRes.error) return { events: [], status: 'error' };
    for (const property of propertiesRes.data ?? []) {
      labels.set(property.id, property.label);
    }
  }

  const events: QualityEventRecord[] = rows.map((row) => {
    const visit = visits.get(row.visit_id);
    const propertyId = visit?.propertyId ?? null;
    return {
      id: row.id,
      kind: row.kind,
      note: row.note,
      occurredAt: row.occurred_at,
      visitId: row.visit_id,
      visitTitle: visit?.title?.trim() || 'Visit',
      propertyId,
      propertyLabel: propertyId ? labels.get(propertyId)?.trim() || null : null,
      customerId: row.customer_id,
    };
  });
  return { events, status: 'ok' };
}
