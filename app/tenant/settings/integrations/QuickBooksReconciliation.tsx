import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { StatusPill } from '@/components/ui/StatusPill';
import { retryQuickBooksLinkAction } from './quickbooksActions';
import styles from './quickbooks.module.scss';

export type QuickBooksSyncStatus = 'pending' | 'synced' | 'failed' | 'mismatch';

export type QuickBooksSyncRow = {
  id: string;
  local_type: string;
  local_id: string;
  external_key: string;
  status: QuickBooksSyncStatus;
  local_total_cents: number | null;
  qbo_total_cents: number | null;
  last_error: string | null;
  qbo_id: string | null;
};

const STATUS_TONE: Record<QuickBooksSyncStatus, 'success' | 'warning' | 'danger' | 'info'> = {
  synced: 'success',
  pending: 'info',
  failed: 'danger',
  mismatch: 'warning',
};

function formatCents(cents: number | null): string {
  if (cents == null) return '—';
  const sign = cents < 0 ? '-' : '';
  const absolute = Math.abs(cents);
  return `${sign}$${(absolute / 100).toFixed(2)}`;
}

export function QuickBooksReconciliation({
  tenantSlug,
  rows,
}: {
  tenantSlug: string;
  rows: QuickBooksSyncRow[];
}) {
  const counts = {
    synced: rows.filter((row) => row.status === 'synced').length,
    pending: rows.filter((row) => row.status === 'pending').length,
    failed: rows.filter((row) => row.status === 'failed').length,
    mismatch: rows.filter((row) => row.status === 'mismatch').length,
  };

  return (
    <section className={styles.panel} aria-labelledby="quickbooks-sync-summary">
      <h2 id="quickbooks-sync-summary" className={styles.title}>
        Sync status
      </h2>
      <p className={styles.summary}>
        <span>{rows.length} records</span>
        <span>{counts.synced} synced</span>
        <span>{counts.pending} pending</span>
        <span>{counts.failed} failed</span>
        <span>{counts.mismatch} mismatch</span>
      </p>
      <p className={styles.lead}>
        Mismatch means QuickBooks reported a different total when the record was read back. Tax
        codes are not mapped. Retry sends the cleanScheduler total again on the same QuickBooks id.
      </p>
      {rows.length === 0 ? (
        <p className={styles.empty}>Nothing is queued. Connect QuickBooks to start a sync.</p>
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <caption className={styles.lead}>QuickBooks sync records for this workspace</caption>
            <thead>
              <tr>
                <th scope="col">Record</th>
                <th scope="col">Status</th>
                <th scope="col">cleanScheduler</th>
                <th scope="col">QuickBooks</th>
                <th scope="col">Error</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <th scope="row">
                    {row.local_type} {row.external_key}
                    {row.qbo_id ? ` · QBO ${row.qbo_id}` : ''}
                  </th>
                  <td>
                    <StatusPill tone={STATUS_TONE[row.status]}>{row.status}</StatusPill>
                  </td>
                  <td>{formatCents(row.local_total_cents)}</td>
                  <td>{formatCents(row.qbo_total_cents)}</td>
                  <td>
                    <p className={styles.error}>{row.last_error || '—'}</p>
                  </td>
                  <td>
                    <form action={retryQuickBooksLinkAction}>
                      <input type="hidden" name="tenant_slug" value={tenantSlug} />
                      <input type="hidden" name="link_id" value={row.id} />
                      <Button type="submit" variant="secondary" size="sm">
                        Retry
                      </Button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Link href="/settings/integrations">Back to integrations</Link>
    </section>
  );
}
