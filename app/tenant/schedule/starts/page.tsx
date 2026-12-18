import { PageHeader } from '@/components/portal/PageHeader';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { PausedRoutingMessage } from '@/components/billing/PausedRoutingMessage';
import {
  isRoutingFeatureEnabled,
  resolveTenantRoutingPlan,
  routingFeatureMessage,
} from '@/lib/billing/entitlements';
import { geocodePinBadge } from '@/lib/geo/geocodeStatus';
import {
  errorMissesAnyColumn,
  ROUTE_PLACE_GEOCODE_METADATA_COLUMNS,
  selectWithoutColumns,
} from '@/lib/geo/geocodeMetadata';
import { canApplyStopOrder } from '@/lib/routing/locks';
import {
  isMissingRelationError,
  routeChoiceLabel,
  routeChoiceValue,
} from '@/lib/routing/routeBases';
import { getPortalContext } from '@/lib/portal';
import { createAdminClient } from '@/lib/supabase/server';
import { schedulesVisitKind } from '@/lib/schedule/scheduleEligibility';
import type { TenantRole } from '@/lib/auth/types';
import { RouteStartsEditor } from './RouteStartsEditor';
import styles from '../stop-order.module.scss';

export const dynamic = 'force-dynamic';

export default async function RouteStartsPage() {
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug ?? '', '/schedule/starts');
  const admin = createAdminClient();
  const office = canApplyStopOrder(membership.role);

  if (!office) {
    return (
      <>
        <PageHeader title="Start locations" backHref="/schedule" backLabel="Schedule" />
        <section className={styles.panel} aria-label="Start locations">
          <p className={styles.lead}>Only the office can set start locations.</p>
        </section>
      </>
    );
  }

  const plan = await resolveTenantRoutingPlan(admin, membership.tenantId);
  if (!isRoutingFeatureEnabled(plan, 'multipleStartLocations')) {
    return (
      <>
        <PageHeader title="Start locations" backHref="/schedule" backLabel="Schedule" />
        <section className={styles.panel} aria-label="Start locations">
          <p className={styles.lead}>
            {plan === 'subscription_paused' ? (
              <PausedRoutingMessage
                message={routingFeatureMessage(plan, 'multipleStartLocations')}
              />
            ) : (
              routingFeatureMessage(plan, 'multipleStartLocations')
            )}
          </p>
        </section>
      </>
    );
  }

  const placeSelect =
    'id, label, address_line1, city, state, postal_code, latitude, longitude, geocode_accuracy';
  const [members, placesLoaded, homesResult, basesResult] = await Promise.all([
    admin
      .from('tenant_memberships')
      .select('user_id, role, exclude_from_job_schedule, exclude_from_consultation_schedule')
      .eq('tenant_id', membership.tenantId)
      .eq('is_active', true),
    admin
      .from('tenant_route_locations')
      .select(placeSelect)
      .eq('tenant_id', membership.tenantId)
      .order('label'),
    admin
      .from('tenant_member_scheduling_profiles')
      .select('user_id, home_address_line1, home_city, home_state')
      .eq('tenant_id', membership.tenantId),
    admin
      .from('tenant_cleaner_route_bases')
      .select('user_id, service_date, start_kind, start_location_id, end_kind, end_location_id')
      .eq('tenant_id', membership.tenantId),
  ]);
  if (members.error) throw new Error(members.error.message);
  let placeRows = placesLoaded.data ?? [];
  let placesError = placesLoaded.error;
  if (placesError && errorMissesAnyColumn(placesError, ROUTE_PLACE_GEOCODE_METADATA_COLUMNS)) {
    const retry = await admin
      .from('tenant_route_locations')
      .select(selectWithoutColumns(placeSelect, ROUTE_PLACE_GEOCODE_METADATA_COLUMNS))
      .eq('tenant_id', membership.tenantId)
      .order('label');
    placesError = retry.error;
    placeRows = ((retry.data ?? []) as unknown as typeof placeRows).map((place) => ({
      ...place,
      geocode_accuracy: null,
    }));
  }
  if (placesError && !isMissingRelationError(placesError)) {
    throw new Error(placesError.message);
  }
  if (basesResult.error && !isMissingRelationError(basesResult.error)) {
    throw new Error(basesResult.error.message);
  }
  if (homesResult.error) throw new Error(homesResult.error.message);

  const crew = (members.data ?? []).filter((member) =>
    schedulesVisitKind(
      {
        role: member.role as TenantRole,
        excludeFromJobs: member.exclude_from_job_schedule,
        excludeFromConsultations: member.exclude_from_consultation_schedule,
      },
      'service',
    ),
  );
  const ids = crew.map((member) => member.user_id);
  const { data: profiles, error: profileError } =
    ids.length > 0
      ? await admin.from('user_profiles').select('user_id, display_name').in('user_id', ids)
      : { data: [], error: null };
  if (profileError) throw new Error(profileError.message);
  const nameById = new Map(
    (profiles ?? []).map((row) => [row.user_id, row.display_name?.trim() || 'Cleaner']),
  );
  const homeById = new Map(
    (homesResult.data ?? []).map((row) => {
      const line = [row.home_address_line1, row.home_city, row.home_state]
        .map((part) => part?.trim())
        .filter(Boolean)
        .join(', ');
      return [row.user_id, line || null] as const;
    }),
  );
  const placeLabels = placeRows.map((place) => ({
    id: place.id,
    label: place.label,
  }));
  const basesByUser = new Map<string, NonNullable<typeof basesResult.data>>();
  for (const row of basesResult.data ?? []) {
    const list = basesByUser.get(row.user_id) ?? [];
    list.push(row);
    basesByUser.set(row.user_id, list);
  }

  return (
    <>
      <PageHeader
        title="Start locations"
        description="Set more than one place a cleaner can start or finish. Ordering and dispatch use the place you pick."
        backHref="/schedule"
        backLabel="Schedule"
      />
      <RouteStartsEditor
        tenantSlug={membership.tenantSlug}
        places={placeRows.map((place) => ({
          id: place.id,
          label: place.label,
          located: place.latitude != null && place.longitude != null,
          qualityLabel: geocodePinBadge(
            'geocode_accuracy' in place ? place.geocode_accuracy : null,
          ),
          addressLine1: place.address_line1,
          city: place.city ?? '',
          state: place.state ?? '',
          postalCode: place.postal_code ?? '',
          addressLine: [place.address_line1, place.city, place.state, place.postal_code]
            .map((part) => part?.trim() ?? '')
            .filter(Boolean)
            .join(', '),
        }))}
        cleaners={crew.map((member) => {
          const rows = basesByUser.get(member.user_id) ?? [];
          const saved = rows.find((row) => row.service_date == null);
          const name = nameById.get(member.user_id) || 'Cleaner';
          return {
            id: member.user_id,
            name,
            homeLine: homeById.get(member.user_id) ?? null,
            defaultStart: routeChoiceValue(
              saved?.start_kind ?? 'office',
              saved?.start_location_id ?? null,
            ),
            defaultEnd: routeChoiceValue(saved?.end_kind ?? 'none', saved?.end_location_id ?? null),
            savedStartLabel: routeChoiceLabel(
              saved?.start_kind ?? 'office',
              saved?.start_location_id ?? null,
              placeLabels,
            ),
            savedEndLabel: routeChoiceLabel(
              saved?.end_kind ?? 'none',
              saved?.end_location_id ?? null,
              placeLabels,
            ),
            dayOverrides: rows
              .filter((row) => row.service_date != null)
              .map((row) => ({
                date: row.service_date as string,
                startLabel: routeChoiceLabel(row.start_kind, row.start_location_id, placeLabels),
                endLabel: routeChoiceLabel(row.end_kind, row.end_location_id, placeLabels),
              })),
          };
        })}
      />
    </>
  );
}
