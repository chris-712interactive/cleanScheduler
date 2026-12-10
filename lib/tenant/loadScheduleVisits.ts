import type { SupabaseClient } from '@supabase/supabase-js';
import type { Tables } from '@/lib/supabase/database.types';
import type { Database } from '@/lib/supabase/database.types';
import {
  customerHasAnyNameParts,
  formatCustomerDisplayName,
} from '@/lib/tenant/customerIdentityName';
import { resolveVisitSiteLine } from '@/lib/schedule/resolveVisitSiteLine';
import { normalizeAssigneeRows } from '@/lib/schedule/mapAssigneeChips';
import { isVisitAssignee } from '@/lib/schedule/visitFieldWork';
import {
  dbOverlapRangeForQuery,
  type ScheduleView,
  utcWeekDayKeys,
} from '@/lib/tenant/scheduleDateRange';
import type { ScheduleVisitVM } from '@/lib/tenant/scheduleVisitTypes';
import { isMissingColumnError, queryWithOptionalColumn } from '@/lib/supabase/optionalColumn';

const SCHEDULE_VISIT_SELECT = `
      id,
      title,
      starts_at,
      ends_at,
      status,
      visit_purpose,
      notes,
      expected_amount_cents,
      checked_in_at,
      route_sequence,
      recurring_rule_id,
      customers (
        customer_identities (
          first_name,
          last_name,
          full_name,
          phone
        ),
        tenant_customer_profiles (
          field_notes
        ),
        tenant_customer_properties (
          is_primary,
          address_line1,
          address_line2,
          city,
          state,
          postal_code,
          community_name,
          property_kind
        )
      ),
      tenant_customer_properties (
        address_line1,
        address_line2,
        city,
        state,
        postal_code,
        community_name,
        property_kind
      ),
      tenant_quotes (
        title,
        amount_cents
      ),
      tenant_scheduled_visit_assignees (
        user_id,
        user_profiles (
          display_name,
          avatar_url
        )
      )
    `;

type VisitListRow = {
  id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  status: Tables<'tenant_scheduled_visits'>['status'];
  visit_purpose: Tables<'tenant_scheduled_visits'>['visit_purpose'];
  notes: string | null;
  expected_amount_cents: number | null;
  checked_in_at: string | null;
  route_sequence: number | null;
  recurring_rule_id: string | null;
  customers: {
    customer_identities: {
      first_name: string | null;
      last_name: string | null;
      full_name: string | null;
      phone: string | null;
    } | null;
    tenant_customer_profiles: { field_notes: string | null } | null;
    tenant_customer_properties:
      | Pick<
          Tables<'tenant_customer_properties'>,
          | 'is_primary'
          | 'address_line1'
          | 'address_line2'
          | 'city'
          | 'state'
          | 'postal_code'
          | 'community_name'
          | 'property_kind'
        >[]
      | null;
  } | null;
  tenant_customer_properties: Pick<
    Tables<'tenant_customer_properties'>,
    | 'address_line1'
    | 'address_line2'
    | 'city'
    | 'state'
    | 'postal_code'
    | 'community_name'
    | 'property_kind'
  > | null;
  tenant_quotes: { title: string; amount_cents: number | null } | null;
  tenant_scheduled_visit_assignees:
    | {
        user_id: string;
        user_profiles: { display_name: string | null; avatar_url: string | null } | null;
      }[]
    | null;
};

function mapVisitRows(rows: VisitListRow[]): ScheduleVisitVM[] {
  return rows.map((v) => {
    const ident = v.customers?.customer_identities;
    const who =
      ident && customerHasAnyNameParts(ident) ? formatCustomerDisplayName(ident) : 'Customer';
    const site = resolveVisitSiteLine(
      v.tenant_customer_properties,
      v.customers?.tenant_customer_properties,
    );
    const visitCommunity = v.tenant_customer_properties?.community_name?.trim() || '';
    const fallbackProperty =
      v.customers?.tenant_customer_properties?.find((property) => property.is_primary) ??
      v.customers?.tenant_customer_properties?.[0];
    const communityName = visitCommunity || fallbackProperty?.community_name?.trim() || null;
    const assignees = normalizeAssigneeRows(
      v.tenant_scheduled_visit_assignees as Parameters<typeof normalizeAssigneeRows>[0],
    );
    return {
      id: v.id,
      title: v.title,
      starts_at: v.starts_at,
      ends_at: v.ends_at,
      status: v.status,
      visitPurpose: v.visit_purpose ?? 'service',
      notes: v.notes,
      customerFieldNotes: v.customers?.tenant_customer_profiles?.field_notes?.trim() || null,
      communityName,
      customerName: who,
      customerPhone: ident?.phone?.trim() || null,
      siteLine: site,
      quoteTitle: v.tenant_quotes?.title ?? null,
      expectedAmountCents:
        v.expected_amount_cents != null && v.expected_amount_cents > 0
          ? v.expected_amount_cents
          : v.tenant_quotes?.amount_cents != null && v.tenant_quotes.amount_cents > 0
            ? v.tenant_quotes.amount_cents
            : null,
      assignees,
      assigneeUserIds: assignees.map((a) => a.userId),
      checkedInAt: v.checked_in_at,
      routeSequence: v.route_sequence ?? null,
      scheduleRisk: null,
      recurringRuleId: v.recurring_rule_id ?? null,
      propertyKind:
        v.tenant_customer_properties?.property_kind ?? fallbackProperty?.property_kind ?? null,
    };
  });
}

export async function loadScheduleVisits(params: {
  supabase: SupabaseClient<Database>;
  tenantId: string;
  dateKey: string;
  view: ScheduleView;
  locationFilter?: string;
  fieldEmployeeMode?: boolean;
  currentUserId?: string;
}): Promise<{ visits: ScheduleVisitVM[]; weekDayKeys: string[] }> {
  const range = dbOverlapRangeForQuery(params.view, params.dateKey);
  const locationFilter = params.locationFilter?.trim() ?? '';

  const loaded = await queryWithOptionalColumn<VisitListRow>({
    column: 'route_sequence',
    select: SCHEDULE_VISIT_SELECT,
    run: (selectSql) => {
      let visitsQuery = params.supabase
        .from('tenant_scheduled_visits')
        .select(selectSql)
        .eq('tenant_id', params.tenantId)
        .lte('starts_at', range.end)
        .gte('ends_at', range.start)
        .order('starts_at', { ascending: true });

      if (locationFilter && locationFilter !== 'all') {
        visitsQuery = visitsQuery.eq('location_id', locationFilter);
      }

      return visitsQuery.overrideTypes<VisitListRow[], { merge: false }>();
    },
  });

  let visits = await attachScheduleRisk(
    params.supabase,
    params.tenantId,
    mapVisitRows(loaded.rows),
  );

  if (params.fieldEmployeeMode && params.currentUserId) {
    visits = visits.filter(
      (visit) =>
        isVisitAssignee(visit.assigneeUserIds, params.currentUserId!) &&
        !(visit.visitPurpose === 'consultation' && visit.status === 'completed'),
    );
  }

  return {
    visits,
    weekDayKeys: utcWeekDayKeys(params.dateKey),
  };
}

async function attachScheduleRisk(
  supabase: SupabaseClient<Database>,
  tenantId: string,
  visits: ScheduleVisitVM[],
): Promise<ScheduleVisitVM[]> {
  if (visits.length === 0) return visits;
  const { data, error } = await supabase
    .from('tenant_scheduled_visits')
    .select('id, schedule_risk')
    .eq('tenant_id', tenantId)
    .in(
      'id',
      visits.map((visit) => visit.id),
    );
  if (error) {
    if (isMissingColumnError(error, 'schedule_risk')) return visits;
    throw new Error(error.message);
  }
  const risk = new Map(
    (data ?? []).map((row) => [row.id, row.schedule_risk === 'payment_failed'] as const),
  );
  return visits.map((visit) => ({
    ...visit,
    scheduleRisk: risk.get(visit.id) ? 'payment_failed' : null,
  }));
}
