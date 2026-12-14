import { PageHeader } from '@/components/portal/PageHeader';
import { Stack } from '@/components/layout/Stack';
import { FeatureUpgradePanel } from '@/components/billing/FeatureUpgradePanel';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { loadQuickBooksSyncAccess, QUICKBOOKS_PAUSED_MESSAGE } from '@/lib/quickbooks/access';
import { minimumTierLabelForFeature } from '@/lib/billing/tenantFeatureGate';
import { canReviewQuickBooksSync } from '@/lib/quickbooks/roles';
import { isQuickBooksSchemaMissing, loadQuickBooksConnection } from '@/lib/quickbooks/runner';
import { createAdminClient } from '@/lib/supabase/server';
import { quickBooksNotice } from '../QuickBooksPanel';
import { QuickBooksReconciliation, type QuickBooksSyncRow } from '../QuickBooksReconciliation';
import styles from '../quickbooks.module.scss';

export const dynamic = 'force-dynamic';

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function QuickBooksReconciliationPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(
    tenantSlug,
    '/settings/integrations/quickbooks',
  );
  const query = await searchParams;
  const notice = quickBooksNotice(one(query.quickbooks), one(query.message));
  const admin = createAdminClient();
  const access = await loadQuickBooksSyncAccess(admin, membership.tenantId);
  const entitled = access.allowed;
  const canReview = canReviewQuickBooksSync(membership.role);

  let rows: QuickBooksSyncRow[] = [];
  let missing = false;
  if (entitled && canReview) {
    const loaded = await loadQuickBooksConnection(admin, membership.tenantId);
    missing = loaded.missing;
    if (!missing) {
      const { data, error } = await admin
        .from('tenant_quickbooks_record_links')
        .select(
          'id, local_type, local_id, external_key, status, local_total_cents, qbo_total_cents, last_error, qbo_id',
        )
        .eq('tenant_id', membership.tenantId)
        .order('updated_at', { ascending: false })
        .limit(200);
      if (isQuickBooksSchemaMissing(error)) missing = true;
      else rows = (data ?? []) as typeof rows;
    }
  }

  return (
    <>
      <PageHeader
        title="QuickBooks sync"
        titleHint="Each customer, invoice, and payment, and whether QuickBooks matches cleanScheduler."
        backHref="/settings/integrations"
        backLabel="Integrations"
      />
      <Stack gap={4}>
        {notice ? (
          <p className={styles.notice} role="status">
            {notice}
          </p>
        ) : null}
        {access.paused ? (
          <p className={styles.notice} role="status">
            {QUICKBOOKS_PAUSED_MESSAGE}
          </p>
        ) : !entitled ? (
          <FeatureUpgradePanel
            title="Upgrade to sync QuickBooks"
            description={`${minimumTierLabelForFeature('quickbooksSync')} plans include one-way QuickBooks Online sync.`}
          />
        ) : !canReview ? (
          <p className={styles.lead}>Only owners and admins can review QuickBooks sync.</p>
        ) : missing ? (
          <p className={styles.notice} role="status">
            QuickBooks sync is not available until the database update is applied.
          </p>
        ) : (
          <QuickBooksReconciliation tenantSlug={membership.tenantSlug} rows={rows} />
        )}
      </Stack>
    </>
  );
}
