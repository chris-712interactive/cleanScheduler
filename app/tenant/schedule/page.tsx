import Link from 'next/link';
import { PageHeader } from '@/components/portal/PageHeader';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { getAuthContext } from '@/lib/auth/session';
import {
  isFeatureEnabled,
  isRoutingFeatureEnabled,
  resolveTenantPlanTier,
  resolveTenantRoutingPlan,
  routingFeatureMessage,
} from '@/lib/billing/entitlements';
import { createAdminClient, createTenantPortalDbClient } from '@/lib/supabase/server';
import {
  isLocalCalendarToday,
  normalizeDateKey,
  normalizeEmployeeFilter,
  normalizeView,
} from '@/lib/tenant/scheduleDateRange';
import { loadScheduleVisits } from '@/lib/tenant/loadScheduleVisits';
import { loadFieldOfflineSnapshot } from '@/lib/schedule/loadFieldOfflineSnapshot';
import { FieldScheduleOfflineBanner } from '@/components/schedule/FieldScheduleOfflineBanner';
import { FieldEmployeeRestrictedNotice } from './FieldEmployeeRestrictedNotice';
import type { TenantRole } from '@/lib/auth/types';
import {
  FIELD_EMPLOYEE_VISIT_DROPPED_MESSAGE,
  isFieldEmployeeRole,
} from '@/lib/tenant/fieldEmployeeAccess';
import { FeedbackToasts } from '@/components/ui/FeedbackToast';
import { listScheduleRenewalReminders } from '@/lib/tenant/scheduleRenewalQueue';
import { addDateKey } from '@/lib/mileage/model';
import { yesterdayNeedsConfirm } from '@/lib/mileage/store';
import { listScheduleIssues, SCHEDULE_ISSUES_TAB_HREF } from '@/lib/tenant/scheduleIssuesQueue';
import { loadAssignableSavedCrews } from '@/lib/crews/loadSavedCrews';
import { isSavedCrewUuid } from '@/lib/crews/savedCrews';
import { TenantScheduleClient } from './TenantScheduleClient';
import { ScheduleHeaderActions } from './ScheduleHeaderActions';
import { ScheduleDayHelpers, type ScheduleDayHelper } from './ScheduleDayHelpers';
import { loadTenantServiceSegment } from '@/lib/tenant/loadTenantServiceSegment';
import { capabilitiesForSegment } from '@/lib/tenant/serviceSegment';
import { DaySchedulingSuggestions } from './DaySchedulingSuggestions';
import { loadSavedRouteFingerprint } from '@/lib/routing/appliedRoutes';
import { buildReoptimizeOffer } from '@/lib/routing/reoptimize';
import { DispatchPanel } from './DispatchPanel';
import { ReoptimizePanel } from './ReoptimizePanel';
import { StopOrderPanel } from './StopOrderPanel';
import { loadCleanerStopOrder } from '@/lib/routing/loadCleanerStopOrder';
import { loadDispatchPlan } from '@/lib/routing/loadDispatchPlan';
import { canApplyStopOrder } from '@/lib/routing/locks';
import { loadDaySchedulingSuggestions } from '@/lib/schedule/optimizer/loadDay';
import { ScheduleIssuesList } from './ScheduleIssuesList';
import { loadOpenVisitAlerts } from '@/lib/schedule/visitAlerts';
import { canManageScheduledVisit } from '@/lib/schedule/visitFieldWork';
import {
  hasPermission,
  resolveMembershipPermissions,
} from '@/lib/tenant/resolveMembershipPermissions';
import styles from './schedule.module.scss';

export const dynamic = 'force-dynamic';

type ScheduleTab = 'schedule' | 'issues';

function normalizeScheduleTab(raw: string | string[] | undefined): ScheduleTab {
  const value = typeof raw === 'string' ? raw.trim() : '';
  return value === 'issues' ? 'issues' : 'schedule';
}

function VisitAlertBanner({ alerts }: { alerts: Awaited<ReturnType<typeof loadOpenVisitAlerts>> }) {
  if (alerts.length === 0) return null;
  return (
    <section className={styles.scheduleRenewalBanner} aria-label="Visit alerts">
      <ul>
        {alerts.map((alert) => (
          <li key={alert.id}>
            <strong>{alert.title}</strong> {alert.body}
          </li>
        ))}
      </ul>
    </section>
  );
}

function buildScheduleHref(sp: Record<string, string | string[] | undefined>): string {
  const params = new URLSearchParams();
  for (const key of ['date', 'view', 'employee', 'location', 'crew'] as const) {
    const raw = sp[key];
    if (typeof raw === 'string' && raw.trim()) {
      params.set(key, raw.trim());
    }
  }
  const qs = params.toString();
  return qs ? `/schedule?${qs}` : '/schedule';
}

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function TenantSchedulePage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug ?? '', '/schedule');
  const auth = await getAuthContext();
  const currentUserId = auth?.user.id ?? '';
  const isFieldEmployee = isFieldEmployeeRole(membership.role as TenantRole);
  const droppedNotice = isFieldEmployee && sp.dropped === '1';
  const tab = isFieldEmployee ? 'schedule' : normalizeScheduleTab(sp.tab);
  const dateKey = normalizeDateKey(sp.date);
  const view = normalizeView(sp.view, { defaultForFieldEmployee: isFieldEmployee });
  const employeeFilter = isFieldEmployee
    ? 'me'
    : normalizeEmployeeFilter(sp.employee, membership.role);
  const locationFilter = typeof sp.location === 'string' ? sp.location.trim() : '';

  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  const canManageSchedule = canManageScheduledVisit(membership.role as TenantRole, permissions);
  const [tier, routingPlan] = await Promise.all([
    resolveTenantPlanTier(admin, membership.tenantId),
    resolveTenantRoutingPlan(admin, membership.tenantId),
  ]);
  const locationsEnabled = isFeatureEnabled(tier, 'multiLocationControls');
  const { data: locationRows } = locationsEnabled
    ? await admin
        .from('tenant_locations')
        .select('id, name, code, is_active')
        .eq('tenant_id', membership.tenantId)
        .eq('is_active', true)
        .order('name')
    : { data: [] };

  const locationOptions = (locationRows ?? []).map((loc) => ({
    id: loc.id,
    label: `${loc.name}${loc.code ? ` (${loc.code})` : ''}`,
  }));

  const supabase = createTenantPortalDbClient();
  const { data: tenantRow } = await supabase
    .from('tenants')
    .select('timezone')
    .eq('id', membership.tenantId)
    .maybeSingle();
  const tenantTimezone = tenantRow?.timezone ?? 'America/New_York';

  const [{ visits, weekDayKeys }, offlineSnapshot] = await Promise.all([
    loadScheduleVisits({
      supabase,
      tenantId: membership.tenantId,
      dateKey,
      view,
      locationFilter,
      fieldEmployeeMode: isFieldEmployee,
      currentUserId,
    }),
    isFieldEmployee
      ? loadFieldOfflineSnapshot({
          admin,
          tenantId: membership.tenantId,
          userId: currentUserId,
          timeZone: tenantTimezone,
        })
      : Promise.resolve(null),
  ]);

  const membersRes = await supabase
    .from('tenant_memberships')
    .select('user_id, role')
    .eq('tenant_id', membership.tenantId)
    .eq('is_active', true)
    .order('role', { ascending: true });

  const memberUserIds = [...new Set((membersRes.data ?? []).map((m) => m.user_id))];
  const { data: memberProfiles } =
    memberUserIds.length > 0
      ? await supabase
          .from('user_profiles')
          .select('user_id, display_name')
          .in('user_id', memberUserIds)
      : { data: [] as { user_id: string; display_name: string | null }[] };

  const displayByUserId = new Map((memberProfiles ?? []).map((p) => [p.user_id, p.display_name]));

  const employeeOptions = (membersRes.data ?? []).map((m) => ({
    id: m.user_id,
    label: `${displayByUserId.get(m.user_id)?.trim() || 'Member'} (${m.role})`,
  }));

  const scheduleRenewalReminders =
    !isFieldEmployee && admin ? await listScheduleRenewalReminders(admin, membership.tenantId) : [];

  const scheduleIssues =
    !isFieldEmployee && tab === 'issues'
      ? await listScheduleIssues(admin, membership.tenantId)
      : [];

  const issueCount =
    !isFieldEmployee && tab === 'schedule'
      ? (await listScheduleIssues(admin, membership.tenantId)).length
      : scheduleIssues.length;

  const scheduleHref = buildScheduleHref(sp);

  const subtitle =
    tab === 'issues'
      ? 'Appointments that need crew, pricing, or schedule fixes.'
      : view === 'day' && isLocalCalendarToday(dateKey)
        ? "Today's appointments"
        : view === 'day'
          ? 'Day view — appointments on the timeline below.'
          : view === 'week'
            ? 'Week view — scan the crew grid at a glance.'
            : 'Month view — tap a day to open the day timeline.';

  const tabLinks: { key: ScheduleTab; label: string; href: string }[] = [
    { key: 'schedule', label: 'Schedule', href: scheduleHref },
    {
      key: 'issues',
      label: issueCount ? `Issues (${issueCount})` : 'Issues',
      href: SCHEDULE_ISSUES_TAB_HREF,
    },
  ];

  const mileageUserId = currentUserId;
  const showMileagePrompt =
    Boolean(mileageUserId) && tab === 'schedule' && (isFieldEmployee || view === 'day');
  const fieldDayHasJobs = visits.some((visit) => visit.status !== 'cancelled');
  const mileageDay = showMileagePrompt
    ? await admin
        .from('tenant_mileage_days')
        .select('counted_miles, status')
        .eq('tenant_id', membership.tenantId)
        .eq('user_id', mileageUserId)
        .eq('work_date', dateKey)
        .maybeSingle()
    : { data: null };
  const showYesterday =
    showMileagePrompt && isLocalCalendarToday(dateKey)
      ? await yesterdayNeedsConfirm({
          admin,
          tenantId: membership.tenantId,
          userId: mileageUserId,
          todayKey: dateKey,
          timeZone: tenantTimezone,
        })
      : false;
  const yesterdayKey = addDateKey(dateKey, -1);

  const dayPlan =
    !isFieldEmployee && tab === 'schedule' && view === 'day'
      ? await loadDaySchedulingSuggestions(admin, {
          tenantId: membership.tenantId,
          dateKey,
          timeZone: tenantTimezone,
        }).catch(() => ({ suggestions: [], gaps: [] }))
      : null;

  const officeCanRoute = canApplyStopOrder(membership.role);
  const routingPaused = routingPlan === 'subscription_paused';
  const dayMapEnabled = isRoutingFeatureEnabled(routingPlan, 'dayMap');
  const stopOrderEnabled = isRoutingFeatureEnabled(routingPlan, 'singleCleanerStopOrdering');
  const dispatchEnabled = isRoutingFeatureEnabled(routingPlan, 'multiCleanerDispatch');
  const savedCrews =
    !isFieldEmployee && dispatchEnabled
      ? await loadAssignableSavedCrews(admin, membership.tenantId)
      : [];
  const requestedCrew = typeof sp.crew === 'string' ? sp.crew.trim() : '';
  const crewFilter =
    isSavedCrewUuid(requestedCrew) && savedCrews.some((crew) => crew.id === requestedCrew)
      ? requestedCrew
      : 'all';
  const reoptimizeEnabled = isRoutingFeatureEnabled(routingPlan, 'routeReoptimization');
  const dispatchPlan =
    officeCanRoute && dispatchEnabled && tab === 'schedule' && view === 'day'
      ? await loadDispatchPlan({
          supabase,
          tenantId: membership.tenantId,
          dateKey,
          timeZone: tenantTimezone,
          plan: routingPlan,
        })
      : null;
  const selectedCleanerId =
    officeCanRoute && tab === 'schedule' && view === 'day'
      ? employeeFilter === 'me'
        ? currentUserId
        : employeeFilter !== 'all'
          ? employeeFilter
          : null
      : null;
  const savedRouteFingerprint =
    officeCanRoute && reoptimizeEnabled && tab === 'schedule' && view === 'day'
      ? await loadSavedRouteFingerprint(admin, membership.tenantId, dateKey)
      : null;
  const reoptimizeOffer =
    reoptimizeEnabled && dispatchPlan
      ? buildReoptimizeOffer({
          dateKey,
          fingerprint: dispatchPlan.fingerprint,
          changeFingerprint: dispatchPlan.changeFingerprint,
          savedFingerprint: savedRouteFingerprint,
          hasRouteSequence: dispatchPlan.snapshot.some((row) => row.routeSequence != null),
          plan: dispatchPlan.plan,
          snapshot: dispatchPlan.snapshot,
          fixedVisitIds: dispatchPlan.fixedVisitIds,
          titles: new Map(
            [
              ...dispatchPlan.cleaners.flatMap((cleaner) => cleaner.stops),
              ...dispatchPlan.unassigned,
            ].map((stop) => [stop.id, stop.title]),
          ),
        })
      : null;
  const selectedCleaner = employeeOptions.find((option) => option.id === selectedCleanerId);
  const stopOrder =
    stopOrderEnabled && selectedCleanerId && selectedCleaner
      ? await loadCleanerStopOrder({
          supabase,
          tenantId: membership.tenantId,
          dateKey,
          timeZone: tenantTimezone,
          cleanerUserId: selectedCleanerId,
          cleanerName: selectedCleaner.label.replace(/\s+\([^)]*\)$/, ''),
          plan: routingPlan,
        })
      : null;

  const officeDayView = officeCanRoute && tab === 'schedule' && view === 'day';
  const showFieldMilesBanner =
    showMileagePrompt &&
    (!isFieldEmployee || fieldDayHasJobs || Boolean(mileageDay.data) || showYesterday);
  const milesBanner = showFieldMilesBanner ? (
    <div className={styles.scheduleRenewalBanner} role="status">
      <p>
        {mileageDay.data
          ? `${Number(mileageDay.data.counted_miles).toFixed(1)} mi ${mileageDay.data.status} for this day.`
          : 'Review miles for this day when the stops are done.'}
      </p>
      <p>
        <a className={styles.scheduleRenewalLink} href={`/schedule/miles?date=${dateKey}`}>
          Review miles
        </a>
        {' · '}
        <a
          className={styles.scheduleRenewalLink}
          href={`/schedule/miles?date=${dateKey}#year-file`}
        >
          Year file
        </a>
        {showYesterday ? (
          <>
            {' · '}
            <a className={styles.scheduleRenewalLink} href={`/schedule/miles?date=${yesterdayKey}`}>
              Yesterday still needs a confirm
            </a>
          </>
        ) : null}
      </p>
    </div>
  ) : null;
  const dayHelpers: ScheduleDayHelper[] = [];
  if (officeDayView && (dispatchEnabled ? Boolean(dispatchPlan) : true)) {
    dayHelpers.push({
      id: 'dispatch',
      label: 'Suggest dispatch',
      content: (
        <DispatchPanel
          tenantSlug={membership.tenantSlug}
          proposal={dispatchEnabled ? dispatchPlan : null}
          upgradeMessage={
            dispatchEnabled ? null : routingFeatureMessage(routingPlan, 'multiCleanerDispatch')
          }
          paused={routingPaused}
        />
      ),
    });
  }
  if (officeDayView) {
    dayHelpers.push({
      id: 'reoptimize',
      label: 'Re-optimize',
      available: reoptimizeEnabled ? Boolean(reoptimizeOffer) : true,
      content: (
        <ReoptimizePanel
          tenantSlug={membership.tenantSlug}
          offer={reoptimizeOffer}
          upgradeMessage={
            reoptimizeEnabled ? null : routingFeatureMessage(routingPlan, 'routeReoptimization')
          }
          paused={routingPaused}
        />
      ),
    });
  }
  if (officeDayView) {
    dayHelpers.push({
      id: 'stop-order',
      label: 'Suggest stop order',
      content: (
        <StopOrderPanel
          tenantSlug={membership.tenantSlug}
          proposal={stopOrder}
          upgradeMessage={
            stopOrderEnabled
              ? null
              : routingFeatureMessage(routingPlan, 'singleCleanerStopOrdering')
          }
          paused={routingPaused}
        />
      ),
    });
  }
  if (!isFieldEmployee && milesBanner) {
    dayHelpers.push({
      id: 'miles',
      label: 'Review miles',
      content: milesBanner,
    });
  }

  return (
    <div className={styles.schedulePage}>
      {droppedNotice ? (
        <FeedbackToasts
          messages={[{ title: FIELD_EMPLOYEE_VISIT_DROPPED_MESSAGE, variant: 'success' }]}
        />
      ) : null}
      {isFieldEmployee && sp.access === 'restricted' ? <FieldEmployeeRestrictedNotice /> : null}
      <PageHeader
        className={isFieldEmployee ? styles.schedulePageHeaderField : styles.schedulePageHeader}
        title={isFieldEmployee ? (view === 'today' ? 'My jobs' : 'My schedule') : 'Schedule'}
        description={
          isFieldEmployee ? undefined : <span className={styles.scheduleSubtitle}>{subtitle}</span>
        }
        actions={
          isFieldEmployee ? undefined : (
            <ScheduleHeaderActions
              dateKey={dateKey}
              showDayMap={dayMapEnabled || routingPaused}
              canManageSchedule={canManageSchedule}
            />
          )
        }
      />

      {isFieldEmployee ? null : (
        <VisitAlertBanner
          alerts={await loadOpenVisitAlerts(admin, {
            tenantId: membership.tenantId,
            userId: currentUserId,
            office:
              hasPermission(permissions, 'schedule.view') ||
              hasPermission(permissions, 'schedule.manage'),
          })}
        />
      )}

      {!isFieldEmployee ? (
        <nav className={styles.scheduleTabs} aria-label="Schedule views">
          {tabLinks.map((t) => (
            <Link
              key={t.key}
              href={t.href}
              className={styles.scheduleTab}
              data-active={tab === t.key || undefined}
              aria-current={tab === t.key ? 'page' : undefined}
            >
              {t.label}
            </Link>
          ))}
        </nav>
      ) : null}

      {!isFieldEmployee && scheduleRenewalReminders.length > 0 ? (
        <div className={styles.scheduleRenewalBanner} role="status">
          <p>
            {scheduleRenewalReminders.length}{' '}
            {scheduleRenewalReminders.length === 1 ? 'customer has' : 'customers have'} no upcoming
            visits on recurring service — schedule the next block of cleanings.
          </p>
          <ul className={styles.scheduleRenewalList}>
            {scheduleRenewalReminders.slice(0, 5).map((reminder) => (
              <li key={reminder.customerId}>
                <a href={reminder.href} className={styles.scheduleRenewalLink}>
                  {reminder.customerName}
                </a>
                <span className={styles.scheduleRenewalMeta}> · {reminder.quoteTitle}</span>
              </li>
            ))}
          </ul>
          {scheduleRenewalReminders.length > 5 ? (
            <p className={styles.scheduleRenewalMore}>
              + {scheduleRenewalReminders.length - 5} more in the dashboard queue
            </p>
          ) : null}
        </div>
      ) : null}

      {dayPlan ? (
        <DaySchedulingSuggestions
          tenantSlug={membership.tenantSlug}
          dateKey={dateKey}
          timeZone={tenantTimezone}
          suggestions={dayPlan.suggestions}
          gaps={dayPlan.gaps}
        />
      ) : null}

      {isFieldEmployee ? null : dayHelpers.length > 0 ? (
        <ScheduleDayHelpers helpers={dayHelpers} />
      ) : null}

      {tab === 'issues' && !isFieldEmployee ? (
        <ScheduleIssuesList items={scheduleIssues} tenantTimezone={tenantTimezone} />
      ) : (
        <>
          {isFieldEmployee ? (
            <FieldScheduleOfflineBanner snapshot={offlineSnapshot} compact />
          ) : null}
          <TenantScheduleClient
            tenantSlug={membership.tenantSlug}
            tenantTimezone={tenantTimezone}
            visits={visits}
            dateKey={dateKey}
            view={view}
            weekDayKeys={weekDayKeys}
            employeeFilter={employeeFilter}
            employeeOptions={employeeOptions}
            savedCrews={savedCrews}
            crewFilter={crewFilter}
            currentUserId={currentUserId}
            fieldEmployeeMode={isFieldEmployee}
            locationFilter={locationFilter || 'all'}
            locationOptions={locationsEnabled ? locationOptions : []}
            distinguishSegments={
              capabilitiesForSegment(await loadTenantServiceSegment(admin, membership.tenantId))
                .offersBoth
            }
            canManageVisits={canManageSchedule}
          />
          {isFieldEmployee ? (
            <VisitAlertBanner
              alerts={await loadOpenVisitAlerts(admin, {
                tenantId: membership.tenantId,
                userId: currentUserId,
                office: false,
              })}
            />
          ) : null}
          {isFieldEmployee ? milesBanner : null}
        </>
      )}
    </div>
  );
}
