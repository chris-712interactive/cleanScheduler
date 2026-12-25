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
  refreshQuickBooksTaxCodesAction,
  saveQuickBooksItemAction,
  saveQuickBooksTaxCodesAction,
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
  if (code === 'tax-codes-saved') {
    return 'Sales tax codes saved. Taxed invoices will sync again.';
  }
  if (code === 'tax-codes-refreshed') return 'QuickBooks tax code list refreshed.';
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
        record. A taxed invoice sends the pre-tax amount with the sales tax code you choose. An
        invoice with no tax still sends one line for the total.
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
          <dl className={styles.meta}>
            <div className={styles.metaItem}>
              <dt>Company</dt>
              <dd>{connection.companyName || 'QuickBooks company'}</dd>
            </div>
            <div className={styles.metaItem}>
              <dt>Company id</dt>
              <dd>{connection.realmId}</dd>
            </div>
            <div className={styles.metaItem}>
              <dt>Environment</dt>
              <dd>{quickBooksEnvironmentLabel(connection.environment)}</dd>
            </div>
            <div className={styles.metaItem}>
              <dt>Income item</dt>
              <dd>{connection.incomeItemName || 'Not chosen'}</dd>
            </div>
            <div className={styles.metaItem}>
              <dt>Taxable code</dt>
              <dd>{connection.taxableTaxCodeName || 'Not chosen'}</dd>
            </div>
            <div className={styles.metaItem}>
              <dt>Non-taxable code</dt>
              <dd>{connection.nontaxableTaxCodeName || 'Not chosen'}</dd>
            </div>
          </dl>
          {connection.refreshFailedAt ? (
            <p className={styles.notice} role="status">
              QuickBooks rejected the saved connection. Disconnect and connect again.
            </p>
          ) : null}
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
              Only the owner can connect, disconnect, or change the item and tax codes.
            </p>
          )}
          {connection.taxCodesAvailable && canConnect ? (
            <form className={styles.form} action={saveQuickBooksTaxCodesAction}>
              <input type="hidden" name="tenant_slug" value={tenantSlug} />
              <label className={styles.label}>
                Taxable sales
                <select
                  className={styles.select}
                  name="taxable_tax_code_id"
                  defaultValue={connection.taxableTaxCodeId ?? ''}
                >
                  <option value="">Not set</option>
                  {connection.taxCodes.map((code) => (
                    <option key={code.id} value={code.id}>
                      {code.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className={styles.label}>
                Non-taxable sales
                <select
                  className={styles.select}
                  name="nontaxable_tax_code_id"
                  defaultValue={connection.nontaxableTaxCodeId ?? ''}
                >
                  <option value="">Not set</option>
                  {connection.taxCodes.map((code) => (
                    <option key={code.id} value={code.id}>
                      {code.name}
                    </option>
                  ))}
                </select>
              </label>
              <Button type="submit" variant="secondary">
                Save tax codes
              </Button>
            </form>
          ) : null}
          {connection.taxCodesAvailable ? null : (
            <p className={styles.notice} role="status">
              Sales tax codes need the database update. Invoices keep syncing without a tax code
              until then.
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
                {connection.taxCodesAvailable ? (
                  <form action={refreshQuickBooksTaxCodesAction}>
                    <input type="hidden" name="tenant_slug" value={tenantSlug} />
                    <Button type="submit" variant="secondary">
                      Refresh tax codes
                    </Button>
                  </form>
                ) : null}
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
