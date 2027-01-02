import Link from 'next/link';
import { ArrowUpRight, Building2, Calendar, CreditCard, Search, Users } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Grid } from '@/components/layout/Grid';
import { PageHeader } from '@/components/portal/PageHeader';
import { Stack } from '@/components/layout/Stack';
import { StatusPill } from '@/components/ui/StatusPill';
import { loadSeoTaskChecklist } from '@/lib/admin/seoTasks';
import { getPlatformDashboardStats, formatPlatformMrrLabel } from '@/lib/admin/platformStats';
import { founderTenantCountCopy } from '@/lib/admin/adminTenantDisplay';
import { requirePortalAccess } from '@/lib/auth/portalAccess';
import { isPlatformSalesRole } from '@/lib/auth/platformRoles';
import { completeSalesTaskAction } from '@/lib/admin/salesActions';
import {
  countLeadsByStage,
  listOpenSalesTasks,
  listSalesLeads,
  listUpcomingDemos,
} from '@/lib/admin/salesQueries';
import { loadAdminGrantedTenantIds } from '@/lib/admin/loadGrantedPipelineLeads';
import { salesTaskKindLabel } from '@/lib/admin/salesTypes';
import { createAdminClient } from '@/lib/supabase/server';
import { formatCommissionUsd, loadCommissionMonthSummary } from '@/lib/commissions/queries';
import styles from './admin-dashboard.module.scss';
import pipelineStyles from './pipeline/pipeline.module.scss';

export default async function AdminDashboardPage() {
  const auth = await requirePortalAccess('admin', '/');
  const admin = createAdminClient();

  if (isPlatformSalesRole(auth.claims.appRole)) {
    const [tasks, demos, counts, trialLeads] = await Promise.all([
      listOpenSalesTasks(admin, { assignedTo: auth.user.id }),
      listUpcomingDemos(admin),
      countLeadsByStage(admin),
      listSalesLeads(admin, { stage: 'trial' }),
    ]);
    const grantedLookup = await loadAdminGrantedTenantIds(
      admin,
      trialLeads.map((lead) => lead.tenant_id).filter((id): id is string => Boolean(id)),
    );
    const grantedTrialCount = grantedLookup.error
      ? 0
      : trialLeads.filter((lead) => lead.tenant_id && grantedLookup.granted.has(lead.tenant_id))
          .length;
    const commissionSummary = await loadCommissionMonthSummary(admin, {
      repUserId: auth.user.id,
      isAdmin: false,
    });
    const trialsOnBoard = Math.max(0, counts.trial - grantedTrialCount);
    const openCount =
      counts.new +
      counts.contacted +
      counts.demo_scheduled +
      counts.demo_completed +
      trialsOnBoard +
      counts.negotiating;

    return (
      <>
        <PageHeader
          title="Sales dashboard"
          description="Your tasks, demos, and pipeline. Trials get a follow-up task when they are within 3 days of expiring."
          actions={
            <Button as={Link} href="/pipeline" variant="primary">
              Open pipeline
            </Button>
          }
        />
        <Stack gap={6}>
          <Grid min="200px" gap={4}>
            <Card title="Open pipeline">
              <div className={styles.metric}>
                <span className={styles.metricValue}>{openCount}</span>
                <StatusPill tone="brand">{trialsOnBoard} on trial</StatusPill>
              </div>
            </Card>
            <Card title="Your tasks">
              <div className={styles.metric}>
                <span className={styles.metricValue}>{tasks.length}</span>
                <StatusPill tone={tasks.length > 0 ? 'warning' : 'success'}>
                  {tasks.length > 0 ? 'Action needed' : 'Caught up'}
                </StatusPill>
              </div>
            </Card>
            <Card title="Commissions this month">
              <div className={styles.metric}>
                <span className={styles.metricValue}>
                  {formatCommissionUsd(commissionSummary.payableCents)}
                </span>
                <StatusPill tone="brand">
                  {formatCommissionUsd(commissionSummary.pendingCents)} pending
                </StatusPill>
              </div>
              <p className={styles.metricNote}>
                <Link href="/commissions">Open statements</Link>
              </p>
            </Card>
            <Card title="Upcoming demos">
              <div className={styles.metric}>
                <span className={styles.metricValue}>{demos.length}</span>
                <StatusPill tone="neutral" icon={<Calendar size={14} />}>
                  Scheduled
                </StatusPill>
              </div>
            </Card>
          </Grid>

          <Card title="Tasks assigned to you">
            {tasks.length === 0 ? (
              <p>No open tasks. Add a lead or wait for a trial-expiry follow-up.</p>
            ) : (
              <ul className={pipelineStyles.cardList}>
                {tasks.map((task) => (
                  <li key={task.id} className={pipelineStyles.taskRow}>
                    <div className={pipelineStyles.taskMain}>
                      <Link href={`/pipeline/${task.lead_id}`} className={pipelineStyles.taskTitle}>
                        {task.title}
                      </Link>
                      <p className={pipelineStyles.muted}>
                        {task.business_name} · {salesTaskKindLabel(task.kind)} ·{' '}
                        {new Date(task.due_at).toLocaleString()}
                      </p>
                    </div>
                    <form action={completeSalesTaskAction}>
                      <input type="hidden" name="taskId" value={task.id} />
                      <input type="hidden" name="leadId" value={task.lead_id} />
                      <input type="hidden" name="returnTo" value="/" />
                      <Button type="submit" variant="secondary" size="sm">
                        Done
                      </Button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </Stack>
      </>
    );
  }

  const [stats, seoChecklist] = await Promise.all([
    getPlatformDashboardStats(),
    loadSeoTaskChecklist(admin).catch(() => null),
  ]);

  return (
    <>
      <PageHeader
        title="Founder dashboard"
        description="Cross-tenant view of platform health, revenue, and activity."
        actions={
          <Button as={Link} href="/seo" variant="secondary" iconRight={<ArrowUpRight size={16} />}>
            Open SEO checklist
          </Button>
        }
      />

      <Stack gap={6}>
        <Grid min="240px" gap={4}>
          <Card
            title="Active tenants"
            description={
              stats.newTenantsLast7Days > 0
                ? `${stats.newTenantsLast7Days} new in the last 7 days · ${founderTenantCountCopy(stats)}`
                : founderTenantCountCopy(stats)
            }
          >
            <div className={styles.metric}>
              <span className={styles.metricValue}>{stats.activeTenants}</span>
              <StatusPill
                tone={stats.activeTenants > 0 ? 'brand' : 'neutral'}
                icon={<Building2 size={14} />}
              >
                {stats.activeTenants > 0 ? 'Tenants live' : 'Awaiting first signup'}
              </StatusPill>
            </div>
          </Card>
          {stats.statsError ? (
            <Card title="Could not load platform stats">
              <p>{stats.statsError}</p>
            </Card>
          ) : null}
          <Card
            title="MRR"
            description="Active Stripe subscriptions only. Trials, admin grants, and founding offers stay out."
          >
            <div className={styles.metric}>
              {stats.foundingOffersError ? (
                <p>Could not load founding offers, so MRR is hidden. {stats.foundingOffersError}</p>
              ) : (
                <>
                  <span className={styles.metricValue}>
                    {formatPlatformMrrLabel(stats.estimatedMrrCents)}
                  </span>
                  <StatusPill tone={stats.estimatedMrrCents > 0 ? 'success' : 'neutral'}>
                    {stats.activePaidSubscriptions > 0
                      ? `${stats.activePaidSubscriptions} paying`
                      : 'No paid subscriptions yet'}
                  </StatusPill>
                </>
              )}
              <p className={styles.metricNote}>
                {stats.tenantsOnTrial} on trial · {stats.adminGrantedSubscriptions} admin grant
                {stats.adminGrantedSubscriptions === 1 ? '' : 's'}
              </p>
            </div>
          </Card>
          <Card title="Customer accounts" description="Customer records across all tenants">
            <div className={styles.metric}>
              <span className={styles.metricValue}>{stats.customerRecords}</span>
              <StatusPill
                tone={stats.customerRecords > 0 ? 'brand' : 'neutral'}
                icon={<Users size={14} />}
              >
                {stats.customerRecords > 0 ? 'Tracking' : 'None yet'}
              </StatusPill>
            </div>
          </Card>
          <Card title="Stripe Connect health" description="Active tenants with live card payments">
            <div className={styles.metric}>
              <span className={styles.metricValue}>
                {stats.connectTrackedTenants > 0
                  ? `${stats.connectCompleteTenants}/${stats.connectTrackedTenants}`
                  : '—'}
              </span>
              <StatusPill
                tone={
                  stats.connectTrackedTenants > 0 &&
                  stats.connectCompleteTenants === stats.connectTrackedTenants
                    ? 'success'
                    : stats.connectCompleteTenants > 0
                      ? 'warning'
                      : 'neutral'
                }
                icon={<CreditCard size={14} />}
              >
                {stats.connectCompleteTenants > 0 ? 'Connect live' : 'None complete yet'}
              </StatusPill>
            </div>
          </Card>
        </Grid>

        <Card
          title="Trials past end date"
          description="Workspaces still marked trialing after the trial end date. Status is not changed from this list."
        >
          {stats.overdueTrialsError ? (
            <p>Could not load overdue trials. {stats.overdueTrialsError}</p>
          ) : stats.overdueTrials.length === 0 ? (
            <p>No trials are past their end date.</p>
          ) : (
            <>
              <ul className={styles.overdueList}>
                {stats.overdueTrials.map((trial) => (
                  <li key={trial.tenantId} className={styles.overdueRow}>
                    <Link href={`/tenants/${trial.tenantSlug}`}>{trial.tenantName}</Link>
                    <span>
                      Ended {new Date(trial.trialEndsAt).toLocaleDateString()}
                      {' · '}
                      {trial.hasStripeSubscription
                        ? 'Stripe subscription linked'
                        : 'No Stripe subscription'}
                    </span>
                  </li>
                ))}
              </ul>
              {stats.overdueTrialsTruncated ? (
                <p>Showing the first {stats.overdueTrials.length} overdue trials.</p>
              ) : null}
            </>
          )}
        </Card>

        {seoChecklist ? (
          <Card
            title="SEO tasks"
            description={
              seoChecklist.dueCount > 0
                ? `${seoChecklist.dueCount} due now${seoChecklist.dueAgainCount > 0 ? ` · ${seoChecklist.dueAgainCount} recurring due again` : ''}`
                : 'All SEO checklist items are complete for now'
            }
          >
            <div className={styles.metric}>
              <span className={styles.metricValue}>
                {seoChecklist.completedCount} / {seoChecklist.totalCount}
              </span>
              <StatusPill
                tone={seoChecklist.dueCount > 0 ? 'warning' : 'success'}
                icon={<Search size={14} />}
              >
                {seoChecklist.dueCount > 0 ? 'Action needed' : 'On track'}
              </StatusPill>
            </div>
            <p style={{ marginTop: 'var(--space-3)' }}>
              <Link href="/seo">Open SEO checklist →</Link>
            </p>
          </Card>
        ) : null}

        <Card
          title={stats.activeTenants > 0 ? 'Platform snapshot' : 'Getting started'}
          description={
            stats.activeTenants > 0
              ? 'Counts refresh on each load from Supabase.'
              : 'When tenants complete self-serve onboarding, active tenant and trial counts appear above.'
          }
        >
          <p>
            Open Tenants to review a workspace, billing, and consented support entry. Counts above
            refresh from the live database on each load. Active tenants counts workspaces that can
            sign in; on trial counts billing rows still in a free trial.
          </p>
        </Card>
      </Stack>
    </>
  );
}
