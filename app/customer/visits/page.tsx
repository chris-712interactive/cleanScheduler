import Link from 'next/link';
import { PageHeader } from '@/components/portal/PageHeader';
import { FeedbackToasts } from '@/components/ui/FeedbackToast';
import { Card } from '@/components/ui/Card';
import { Stack } from '@/components/layout/Stack';
import { StatusPill } from '@/components/ui/StatusPill';
import { EmptyState } from '@/components/ui/EmptyState';
import { ScheduleAssigneeAvatars } from '@/components/schedule/ScheduleAssigneeAvatars';
import { Button } from '@/components/ui/Button';
import { requirePortalAccess } from '@/lib/auth/portalAccess';
import { getCustomerPortalContext } from '@/lib/customer/customerContext';
import { normalizeAssigneeRows } from '@/lib/schedule/mapAssigneeChips';
import { createAdminClient } from '@/lib/supabase/server';
import {
  CUSTOMER_PORTAL_LOAD_ERROR,
  logCustomerPortalError,
} from '@/lib/customer/customerPortalErrors';
import { redirect } from 'next/navigation';
import { getCustomerPendingRescheduleVisitIds } from '@/lib/customer/pendingRescheduleVisits';
import { formatVisitWhenCompact } from '@/lib/datetime/formatInTimeZone';
import {
  isFeatureEnabled,
  resolveTenantEntitlementPlan,
  resolveTenantPlanTier,
} from '@/lib/billing/entitlements';
import { VisitProofPhotos } from '@/components/visits/VisitProofPhotos';
import { customerCoverageLabel } from '@/lib/billing/subscriptionCoverage';
import { loadVisitRatingSettings } from '@/lib/visits/issueVisitRatingToken';
import { VISIT_RATING_EDIT_WINDOW_MS } from '@/lib/visits/visitRatingToken';
import { saveCustomerVisitRatingAction } from './ratingActions';
import { loadCustomerCleaningCtas } from '@/lib/customer/customerInstantBookingCta';
import {
  clampCustomerVisitPage,
  customerPastVisitRange,
  parseCustomerVisitPage,
  parseCustomerVisitTab,
} from '@/lib/customer/customerPastVisits';
import { formatPropertyAddressLine } from '@/lib/tenant/formatPropertyAddress';
import { resolveVisitSiteLine } from '@/lib/schedule/resolveVisitSiteLine';
import styles from './visits.module.scss';
import requestStyles from './request.module.scss';

export const dynamic = 'force-dynamic';

function canCustomerRequestReschedule(row: {
  status: string;
  starts_at: string;
  checked_in_at: string | null;
}): boolean {
  if (row.status !== 'scheduled') return false;
  if (row.checked_in_at) return false;
  return new Date(row.starts_at).getTime() >= Date.now();
}

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

export default async function CustomerVisitsPage({ searchParams }: PageProps) {
  const query = await searchParams;
  const rescheduleSent = firstParam(query.reschedule) === 'sent';
  const rated = firstParam(query.rated);
  const tab = parseCustomerVisitTab(firstParam(query.tab));
  const requestedPage = parseCustomerVisitPage(firstParam(query.page));

  const auth = await requirePortalAccess('customer', '/visits');
  const ctx = await getCustomerPortalContext(auth.user.id);
  if (!ctx) redirect('/access-denied?reason=no_customer_profile');

  const admin = createAdminClient();
  const nowIso = new Date().toISOString();
  const cleaningCtas = await loadCustomerCleaningCtas(admin, ctx.links, auth.user.id);

  const { data: visits, error } =
    ctx.customerIds.length > 0
      ? await admin
          .from('tenant_scheduled_visits')
          .select(
            `
            id,
            title,
            starts_at,
            ends_at,
            status,
            checked_in_at,
            coverage_status,
            completion_invoice_id,
            tenants:tenants!inner ( name, slug, timezone ),
            tenant_scheduled_visit_assignees (
              user_id,
              user_profiles (
                display_name,
                avatar_url
              )
            )
          `,
          )
          .in('customer_id', ctx.customerIds)
          .eq('status', 'scheduled')
          .gte('starts_at', nowIso)
          .order('starts_at', { ascending: true })
      : { data: [], error: null };

  if (error) {
    logCustomerPortalError('visits.list', error);
  }

  const pendingRescheduleVisitIds = await getCustomerPendingRescheduleVisitIds(ctx.customerIds);
  const firstRescheduleVisit = (visits ?? []).find(
    (row) => canCustomerRequestReschedule(row) && !pendingRescheduleVisitIds.has(row.id),
  );

  const pastRange = customerPastVisitRange(requestedPage);
  const pastQuery =
    ctx.customerIds.length > 0
      ? await admin
          .from('tenant_scheduled_visits')
          .select(
            `
            id,
            title,
            starts_at,
            ends_at,
            status,
            completed_at,
            visit_purpose,
            tenant_id,
            customer_id,
            property_id,
            tenants:tenants!inner ( id, name, slug, timezone ),
            tenant_customer_properties (
              address_line1,
              address_line2,
              city,
              state,
              postal_code
            ),
            customers (
              tenant_customer_properties (
                is_primary,
                address_line1,
                address_line2,
                city,
                state,
                postal_code
              )
            )
          `,
            { count: 'exact' },
          )
          .in('customer_id', ctx.customerIds)
          .in('status', ['completed', 'cancelled'])
          .order('starts_at', { ascending: false })
          .range(pastRange.from, pastRange.to)
      : { data: [], error: null, count: 0 };

  if (pastQuery.error) {
    logCustomerPortalError('visits.past', pastQuery.error);
  }

  const pastCount = pastQuery.count ?? 0;
  const pastPageCount = Math.max(1, Math.ceil(pastCount / 10));
  const page = clampCustomerVisitPage(requestedPage, pastPageCount);
  if (tab === 'past' && page !== requestedPage) {
    redirect(`/visits?tab=past&page=${page}`);
  }
  const pastVisits = pastQuery.data ?? [];

  const portalShareTenantIds = new Set<string>();
  for (const tenantId of new Set(pastVisits.map((row) => row.tenant_id))) {
    const tier = await resolveTenantPlanTier(admin, tenantId);
    if (isFeatureEnabled(tier, 'proofOfServicePortalShare')) portalShareTenantIds.add(tenantId);
  }

  const completedVisitIds = pastVisits
    .filter((row) => row.status === 'completed' && portalShareTenantIds.has(row.tenant_id))
    .map((row) => row.id);
  const { data: proofPhotoRows } =
    completedVisitIds.length > 0
      ? await admin
          .from('tenant_visit_proof_photos')
          .select('id, visit_id, public_url, created_at')
          .in('visit_id', completedVisitIds)
          .order('created_at', { ascending: true })
      : { data: [] as [] };

  const ratingTenantIds = [...new Set(pastVisits.map((row) => row.tenant_id))];
  const ratingEnabledTenants = new Set<string>();
  for (const tenantId of ratingTenantIds) {
    const [plan, settings] = await Promise.all([
      resolveTenantEntitlementPlan(admin, tenantId),
      loadVisitRatingSettings(admin, tenantId),
    ]);
    if (isFeatureEnabled(plan, 'clientVisitRatings') && settings.enabled) {
      ratingEnabledTenants.add(tenantId);
    }
  }
  const rateableIds = pastVisits
    .filter(
      (row) =>
        row.status === 'completed' &&
        row.visit_purpose === 'service' &&
        ratingEnabledTenants.has(row.tenant_id),
    )
    .map((row) => row.id);
  const { data: ratingRows } =
    rateableIds.length > 0
      ? await admin
          .from('tenant_visit_ratings')
          .select('visit_id, customer_id, rating, comment, created_at')
          .in('visit_id', rateableIds)
          .in('customer_id', ctx.customerIds)
      : { data: [] as [] };
  const ratingByVisit = new Map((ratingRows ?? []).map((row) => [row.visit_id, row]));

  const photosByVisit = new Map<string, typeof proofPhotoRows>();
  for (const photo of proofPhotoRows ?? []) {
    const list = photosByVisit.get(photo.visit_id) ?? [];
    list.push(photo);
    photosByVisit.set(photo.visit_id, list);
  }

  return (
    <>
      <PageHeader
        title="Visits"
        description="Upcoming cleanings, past visits, and requests for your providers."
        actions={
          <div className={requestStyles.ctaRow}>
            {cleaningCtas.map((cta) => (
              <Button key={cta.customerId} as="a" href={cta.href} variant="primary" size="sm">
                {ctx.links.length > 1 ? `${cta.label} · ${cta.tenantName}` : cta.label}
              </Button>
            ))}
            {firstRescheduleVisit ? (
              <Button
                variant="secondary"
                size="sm"
                as="a"
                href={`/visits/reschedule?visit=${firstRescheduleVisit.id}`}
              >
                Request reschedule
              </Button>
            ) : (
              <Button variant="secondary" size="sm" as="a" href="/visits">
                Request reschedule
              </Button>
            )}
          </div>
        }
      />

      <FeedbackToasts
        messages={[
          rescheduleSent
            ? {
                title: 'Reschedule request sent. Your provider will follow up soon.',
                variant: 'success',
              }
            : null,
          rated === 'saved'
            ? { title: 'Thanks. Your rating was saved.', variant: 'success' }
            : rated
              ? { title: 'That rating could not be saved.', variant: 'danger' }
              : null,
        ]}
      />

      <div className={requestStyles.tabs}>
        <Link
          href="/visits"
          className={tab === 'upcoming' ? requestStyles.tabActive : requestStyles.tab}
        >
          Upcoming
        </Link>
        <Link
          href="/visits?tab=past"
          className={tab === 'past' ? requestStyles.tabActive : requestStyles.tab}
        >
          Past
        </Link>
      </div>

      {tab === 'upcoming' ? (
        error ? (
          <Card title="Could not load visits">
            <p className={styles.muted}>{CUSTOMER_PORTAL_LOAD_ERROR}</p>
          </Card>
        ) : !visits?.length ? (
          <EmptyState
            title="No upcoming visits"
            description={
              ctx.links.length === 0
                ? 'Ask your cleaning company to link your customer record to this login.'
                : 'When your provider schedules work for you, it shows up here automatically.'
            }
          />
        ) : (
          <Stack gap={3}>
            {visits.map((row) => {
              const t = row.tenants as { name: string; slug: string; timezone: string } | null;
              const assignees = normalizeAssigneeRows(
                row.tenant_scheduled_visit_assignees as Parameters<typeof normalizeAssigneeRows>[0],
              );
              const reschedulePending = pendingRescheduleVisitIds.has(row.id);

              return (
                <Card
                  key={row.id}
                  title={row.title || 'Visit'}
                  description={t?.name ?? 'Provider'}
                  actions={
                    assignees.length > 0 ? (
                      <div className={styles.headerCrew}>
                        <span className={styles.crewLabel}>Your crew</span>
                        <ScheduleAssigneeAvatars assignees={assignees} size="lg" />
                      </div>
                    ) : undefined
                  }
                >
                  {reschedulePending ? (
                    <p className={styles.reschedulePendingBanner} role="status">
                      <StatusPill tone="warning">Reschedule requested</StatusPill>
                      <span>Your provider is reviewing a new time for this visit.</span>
                    </p>
                  ) : null}
                  <div className={styles.row}>
                    <StatusPill tone="info">
                      {formatVisitWhenCompact(row.starts_at, row.ends_at, t?.timezone)}
                    </StatusPill>
                    <StatusPill tone="neutral">{row.status}</StatusPill>
                    {customerCoverageLabel(
                      row.coverage_status === 'covered' || row.coverage_status === 'makeup'
                        ? row.coverage_status
                        : row.coverage_status === 'waiting'
                          ? 'waiting'
                          : row.completion_invoice_id
                            ? 'extra'
                            : null,
                    ) ? (
                      <StatusPill tone="info">
                        {customerCoverageLabel(
                          row.coverage_status === 'covered' || row.coverage_status === 'makeup'
                            ? row.coverage_status
                            : row.coverage_status === 'waiting'
                              ? 'waiting'
                              : row.completion_invoice_id
                                ? 'extra'
                                : null,
                        )}
                      </StatusPill>
                    ) : null}
                    {canCustomerRequestReschedule(row) && !reschedulePending ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        as="a"
                        href={`/visits/reschedule?visit=${row.id}`}
                      >
                        Request reschedule
                      </Button>
                    ) : null}
                    {canCustomerRequestReschedule(row) ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        as="a"
                        href={`/visits/request-cancel?visit=${row.id}`}
                      >
                        Ask to cancel
                      </Button>
                    ) : null}
                  </div>
                </Card>
              );
            })}
          </Stack>
        )
      ) : pastQuery.error ? (
        <Card title="Could not load visits">
          <p className={styles.muted}>{CUSTOMER_PORTAL_LOAD_ERROR}</p>
        </Card>
      ) : pastVisits.length === 0 ? (
        <EmptyState
          title="No past visits"
          description="Completed and cancelled cleanings show up here."
        />
      ) : (
        <>
          <Stack gap={3}>
            {pastVisits.map((row) => {
              const t = row.tenants as { name: string; slug: string; timezone: string } | null;
              const address =
                resolveVisitSiteLine(
                  row.tenant_customer_properties as Parameters<typeof resolveVisitSiteLine>[0],
                  (
                    row.customers as {
                      tenant_customer_properties: Parameters<typeof resolveVisitSiteLine>[1];
                    } | null
                  )?.tenant_customer_properties,
                ) ||
                formatPropertyAddressLine(
                  row.tenant_customer_properties as Parameters<typeof formatPropertyAddressLine>[0],
                );
              const when = row.completed_at || row.starts_at;
              const existing = ratingByVisit.get(row.id);
              const editable =
                rateableIds.includes(row.id) &&
                (!existing ||
                  Date.now() <=
                    new Date(existing.created_at).getTime() + VISIT_RATING_EDIT_WINDOW_MS);
              const photos = photosByVisit.get(row.id) ?? [];

              return (
                <Card key={row.id} title={row.title || 'Visit'} description={t?.name ?? 'Provider'}>
                  <div className={styles.row}>
                    <StatusPill tone={row.status === 'cancelled' ? 'neutral' : 'success'}>
                      {row.status === 'cancelled' ? 'Cancelled' : 'Completed'}
                    </StatusPill>
                    <StatusPill tone="info">
                      {new Date(when).toLocaleDateString(undefined, { dateStyle: 'medium' })}
                    </StatusPill>
                  </div>
                  {address ? <p className={styles.muted}>{address}</p> : null}
                  {photos.length > 0 ? (
                    <VisitProofPhotos
                      photos={photos}
                      title="Photos from your crew"
                      description="Tap a photo to view it full size."
                    />
                  ) : null}
                  {rateableIds.includes(row.id) ? (
                    <>
                      {existing ? (
                        <p className={styles.ratingSaved}>Rated {existing.rating} of 5.</p>
                      ) : null}
                      {editable ? (
                        <form action={saveCustomerVisitRatingAction} className={styles.ratingForm}>
                          <input type="hidden" name="visit_id" value={row.id} />
                          <fieldset className={styles.stars}>
                            <legend>Stars</legend>
                            {[1, 2, 3, 4, 5].map((value) => (
                              <label key={value}>
                                <input
                                  type="radio"
                                  name="stars"
                                  value={value}
                                  defaultChecked={existing?.rating === value}
                                  required
                                />
                                {value}
                              </label>
                            ))}
                          </fieldset>
                          <label className={styles.ratingComment}>
                            Comment
                            <textarea
                              name="comment"
                              maxLength={2000}
                              rows={3}
                              defaultValue={existing?.comment ?? ''}
                            />
                          </label>
                          <Button type="submit" size="sm">
                            Save rating
                          </Button>
                        </form>
                      ) : existing?.comment ? (
                        <p className={styles.muted}>{existing.comment}</p>
                      ) : null}
                    </>
                  ) : null}
                </Card>
              );
            })}
          </Stack>
          {pastPageCount > 1 ? (
            <div className={requestStyles.pager}>
              {page > 1 ? (
                <Button as={Link} href={`/visits?tab=past&page=${page - 1}`} variant="secondary">
                  Newer visits
                </Button>
              ) : null}
              {page < pastPageCount ? (
                <Button as={Link} href={`/visits?tab=past&page=${page + 1}`} variant="secondary">
                  Older visits
                </Button>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </>
  );
}
