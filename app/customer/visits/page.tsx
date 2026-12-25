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
import styles from './visits.module.scss';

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

  const auth = await requirePortalAccess('customer', '/visits');
  const ctx = await getCustomerPortalContext(auth.user.id);
  if (!ctx) redirect('/access-denied?reason=no_customer_profile');

  const admin = createAdminClient();
  const nowIso = new Date().toISOString();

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
          .gte('starts_at', nowIso)
          .order('starts_at', { ascending: true })
      : { data: [], error: null };

  if (error) {
    logCustomerPortalError('visits.list', error);
  }

  const pendingRescheduleVisitIds = await getCustomerPendingRescheduleVisitIds(ctx.customerIds);

  const completedCutoff = new Date();
  completedCutoff.setDate(completedCutoff.getDate() - 90);

  const { data: completedVisits } =
    ctx.customerIds.length > 0
      ? await admin
          .from('tenant_scheduled_visits')
          .select(
            `
            id,
            title,
            completed_at,
            tenants:tenants!inner ( id, name, slug, timezone )
          `,
          )
          .in('customer_id', ctx.customerIds)
          .eq('status', 'completed')
          .gte('completed_at', completedCutoff.toISOString())
          .order('completed_at', { ascending: false })
          .limit(10)
      : { data: [] as [] };

  const portalShareTenantIds = new Set<string>();
  for (const tenantId of new Set(
    (completedVisits ?? []).map((row) => (row.tenants as { id: string }).id),
  )) {
    const tier = await resolveTenantPlanTier(admin, tenantId);
    if (isFeatureEnabled(tier, 'proofOfServicePortalShare')) portalShareTenantIds.add(tenantId);
  }

  const shareableCompletedVisits = (completedVisits ?? []).filter((row) =>
    portalShareTenantIds.has((row.tenants as { id: string }).id),
  );

  const completedVisitIds = shareableCompletedVisits.map((row) => row.id);
  const { data: proofPhotoRows } =
    completedVisitIds.length > 0
      ? await admin
          .from('tenant_visit_proof_photos')
          .select('id, visit_id, public_url, created_at')
          .in('visit_id', completedVisitIds)
          .order('created_at', { ascending: true })
      : { data: [] as [] };

  const { data: rateableVisits } =
    ctx.customerIds.length > 0
      ? await admin
          .from('tenant_scheduled_visits')
          .select('id, title, completed_at, tenant_id, customer_id, tenants:tenants!inner ( name )')
          .in('customer_id', ctx.customerIds)
          .eq('status', 'completed')
          .eq('visit_purpose', 'service')
          .gte('completed_at', completedCutoff.toISOString())
          .order('completed_at', { ascending: false })
          .limit(10)
      : { data: [] as [] };

  const ratingTenantIds = [...new Set((rateableVisits ?? []).map((row) => row.tenant_id))];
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
  const visibleRateable = (rateableVisits ?? []).filter((row) =>
    ratingEnabledTenants.has(row.tenant_id),
  );
  const rateableIds = visibleRateable.map((row) => row.id);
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
        title="Upcoming visits"
        description="Every scheduled cleaning you have on file with connected providers."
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

      {error ? (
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
                </div>
              </Card>
            );
          })}
        </Stack>
      )}

      {visibleRateable.length > 0 ? (
        <>
          <PageHeader
            title="Rate a visit"
            description="Completed cleanings from the last 90 days. You can change a rating for 7 days."
          />
          <Stack gap={3}>
            {visibleRateable.map((row) => {
              const tenant = row.tenants as { name: string } | null;
              const existing = ratingByVisit.get(row.id);
              const editable =
                !existing ||
                Date.now() <= new Date(existing.created_at).getTime() + VISIT_RATING_EDIT_WINDOW_MS;
              return (
                <Card
                  key={row.id}
                  title={row.title || 'Visit'}
                  description={tenant?.name ?? 'Provider'}
                >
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
                </Card>
              );
            })}
          </Stack>
        </>
      ) : null}

      {shareableCompletedVisits.length > 0 ? (
        <>
          <PageHeader
            title="Recent completed visits"
            description="Proof-of-service photos from your cleaning providers."
          />
          <Stack gap={3}>
            {shareableCompletedVisits.map((row) => {
              const t = row.tenants as { name: string; slug: string; timezone: string };
              const photos = photosByVisit.get(row.id) ?? [];
              const completedLabel = row.completed_at
                ? new Date(row.completed_at).toLocaleDateString(undefined, { dateStyle: 'medium' })
                : 'Completed';

              return (
                <Card key={row.id} title={row.title || 'Visit'} description={t?.name ?? 'Provider'}>
                  <div className={styles.row}>
                    <StatusPill tone="success">{completedLabel}</StatusPill>
                  </div>
                  <VisitProofPhotos
                    photos={photos}
                    title="Photos from your crew"
                    description="Tap a photo to view it full size."
                  />
                </Card>
              );
            })}
          </Stack>
        </>
      ) : null}
    </>
  );
}
