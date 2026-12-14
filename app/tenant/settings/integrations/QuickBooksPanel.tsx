import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { FeatureUpgradePanel } from '@/components/billing/FeatureUpgradePanel';
import { minimumTierLabelForFeature } from '@/lib/billing/tenantFeatureGate';
import { QUICKBOOKS_PAUSED_MESSAGE, quickBooksSettingsBlock } from '@/lib/quickbooks/access';
import type { QuickBooksConnectionView } from '@/lib/quickbooks/runner';
import { quickBooksEnvironmentLabel } from '@/lib/quickbooks/oauth';
import {
  beginQuickBooksConnectAction,
  disconnectQuickBooksAction,
  refreshQuickBooksItemsAction,
  saveQuickBooksItemAction,
} from './quickbooksActions';
import styles from './quickbooks.module.scss';

export function quickBooksNotice(
  code: string | undefined,
  message: string | undefined,
): string | null {
  if (code === 'connected') {
    return 'QuickBooks is connected. Choose the Cleaning services item, then review anything that fails.';
  }
  if (code === 'disconnected') return 'QuickBooks was disconnected.';
  if (code === 'item-saved') {
    return 'Cleaning services item saved. Changed invoices and payments will sync again.';
  }
  if (code === 'items-refreshed') return 'QuickBooks item list refreshed.';
  if (code === 'error' && message) return message.slice(0, 300);
  return null;
}

export function QuickBooksPanel({
  tenantSlug,
  entitled,
  paused,
  configured,
  misconfigured,
  schemaMissing,
  canConnect,
  canReview,
  connection,
  notice,
}: {
  tenantSlug: string;
  entitled: boolean;
  paused: boolean;
  configured: boolean;
  misconfigured: boolean;
  schemaMissing: boolean;
  canConnect: boolean;
  canReview: boolean;
  connection: QuickBooksConnectionView | null;
  notice: string | null;
}) {
  const block = quickBooksSettingsBlock({
    paused,
    entitled,
    schemaMissing,
    misconfigured,
    configured,
  });
  return (
    <section className={styles.panel} aria-labelledby="quickbooks-heading">
      <h2 id="quickbooks-heading" className={styles.title}>
        QuickBooks Online
      </h2>
      <p className={styles.lead}>
        Send customers, invoices, and payments to QuickBooks. Edits update the same QuickBooks
        record. Tax codes are not mapped yet; each invoice is one Cleaning services line for the
        invoice total.
      </p>
      {notice ? (
        <p className={styles.notice} role="status">
          {notice}
        </p>
      ) : null}
      {block === 'paused' ? (
        <p className={styles.notice} role="status">
          {QUICKBOOKS_PAUSED_MESSAGE}
        </p>
      ) : block === 'upgrade' ? (
        <FeatureUpgradePanel
          title="Upgrade to sync QuickBooks"
          description={`${minimumTierLabelForFeature('quickbooksSync')} plans include one-way QuickBooks Online sync for customers, invoices, and payments.`}
        />
      ) : block === 'missing-schema' ? (
        <p className={styles.notice} role="status">
          QuickBooks sync is not available until the database update is applied.
        </p>
      ) : block === 'misconfigured' ? (
        <p className={styles.notice} role="status">
          QuickBooks is set to the wrong environment for this deployment.
        </p>
      ) : block === 'coming-soon' ? (
        <p className={styles.notice} role="status">
          Coming soon.
        </p>
      ) : connection?.connected ? (
        <>
          <p className={styles.meta}>
            <span>{connection.companyName || 'QuickBooks company'}</span>
            <span>Company id {connection.realmId}</span>
            <span>{quickBooksEnvironmentLabel(connection.environment)}</span>
            {connection.refreshFailedAt ? (
              <span>QuickBooks rejected the saved connection. Disconnect and connect again.</span>
            ) : null}
            <span>
              {connection.incomeItemName
                ? `Income item: ${connection.incomeItemName}`
                : 'Income item not chosen'}
            </span>
          </p>
          {canConnect ? (
            <form className={styles.form} action={saveQuickBooksItemAction}>
              <input type="hidden" name="tenant_slug" value={tenantSlug} />
              <label className={styles.label}>
                Cleaning services item
                <select
                  className={styles.select}
                  name="income_item_id"
                  defaultValue={connection.incomeItemId ?? ''}
                  required
                >
                  <option value="" disabled>
                    Choose an item
                  </option>
                  {connection.serviceItems.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <Button type="submit" variant="secondary">
                Save item
              </Button>
            </form>
          ) : (
            <p className={styles.lead}>
              Only the owner can connect, disconnect, or change the item.
            </p>
          )}
          <div className={styles.actions}>
            {canReview ? <Link href="/settings/integrations/quickbooks">Review sync</Link> : null}
            {canConnect ? (
              <>
                <form action={refreshQuickBooksItemsAction}>
                  <input type="hidden" name="tenant_slug" value={tenantSlug} />
                  <Button type="submit" variant="secondary">
                    Refresh items
                  </Button>
                </form>
                <form action={disconnectQuickBooksAction}>
                  <input type="hidden" name="tenant_slug" value={tenantSlug} />
                  <Button type="submit" variant="danger">
                    Disconnect
                  </Button>
                </form>
              </>
            ) : null}
          </div>
        </>
      ) : canConnect ? (
        <form action={beginQuickBooksConnectAction}>
          <input type="hidden" name="tenant_slug" value={tenantSlug} />
          <Button type="submit">Connect QuickBooks</Button>
        </form>
      ) : (
        <p className={styles.lead}>Only the owner can connect QuickBooks.</p>
      )}
    </section>
  );
}
