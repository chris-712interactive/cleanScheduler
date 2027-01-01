import { Suspense } from 'react';
import Link from 'next/link';
import { PageHeader } from '@/components/portal/PageHeader';
import { FeedbackToasts } from '@/components/ui/FeedbackToast';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { AddSavedCard } from '@/components/billing/AddSavedCard';
import { AddSavedBankAccount } from '@/components/billing/AddSavedBankAccount';
import { CompleteSavedSetupReturn } from '@/components/billing/CompleteSavedSetupReturn';
import { SavedCardList } from '@/components/billing/SavedCardList';
import { requirePortalAccess } from '@/lib/auth/portalAccess';
import { getCustomerPortalContext } from '@/lib/customer/customerContext';
import { createAdminClient } from '@/lib/supabase/server';
import { requireConnectForOnlinePayments } from '@/lib/billing/requireConnect';
import { customerPaymentMethodsGateMessage } from '@/lib/billing/customerOnlinePaymentsCopy';
import { loadSavedCardsForCustomer } from '@/lib/billing/savedPaymentMethods';
import { publicEnv } from '@/lib/env';
import {
  beginCustomerBankSetup,
  beginCustomerCardSetup,
  completeCustomerCardSetup,
  completeCustomerSavedSetupReturn,
  openCustomerPaymentMethodsPortalAction,
  removeCustomerCardAction,
  setDefaultCustomerCardAction,
} from './actions';
import styles from '../invoices/invoices.module.scss';

export const dynamic = 'force-dynamic';

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

export default async function CustomerPaymentMethodsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const errRaw = firstParam(sp.error);
  const err = errRaw ? customerPaymentMethodsGateMessage(errRaw) : undefined;
  const cardNotice = firstParam(sp.card);
  const auth = await requirePortalAccess('customer', '/payment-methods');
  const ctx = await getCustomerPortalContext(auth.user.id);
  const admin = createAdminClient();
  const publishableKey = publicEnv.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim() || null;

  const companies = await Promise.all(
    (ctx?.links ?? []).map(async (link) => {
      const [gate, cards, stripeLinkResult] = await Promise.all([
        requireConnectForOnlinePayments(admin, link.tenantId),
        loadSavedCardsForCustomer(admin, link.tenantId, link.customerId),
        admin
          .from('tenant_customer_stripe_customers')
          .select('stripe_customer_id')
          .eq('tenant_id', link.tenantId)
          .eq('customer_id', link.customerId)
          .maybeSingle(),
      ]);
      const stripeLink = stripeLinkResult.data;
      return {
        ...link,
        canSave: gate.ok,
        gateMessage: gate.ok ? null : customerPaymentMethodsGateMessage(gate.message),
        portalReady: gate.ok && Boolean(stripeLink?.stripe_customer_id),
        cards: cards.ok ? cards.cards : [],
        cardError: cards.ok ? null : cards.error,
      };
    }),
  );

  return (
    <>
      <PageHeader
        title="Payment methods"
        description={
          companies.some((link) => link.canSave)
            ? 'Save a card or a US bank account for each cleaning company. Card and account numbers stay with Stripe.'
            : 'Online card saving is not available for your cleaning company. Contact them if you need to pay another way.'
        }
      />

      <Suspense fallback={null}>
        <CompleteSavedSetupReturn complete={completeCustomerSavedSetupReturn} />
      </Suspense>

      <FeedbackToasts
        messages={[
          err ? { title: err, variant: 'danger' } : null,
          cardNotice === 'default'
            ? { title: 'Default payment method updated.', variant: 'success' }
            : null,
          cardNotice === 'removed'
            ? { title: 'Payment method removed.', variant: 'success' }
            : null,
        ]}
      />

      {!companies.length ? (
        <Card title="No providers linked">
          <p className={styles.muted}>
            When a cleaning company adds you as a customer, you can save a card or a bank account
            here.
          </p>
        </Card>
      ) : (
        <div style={{ display: 'grid', gap: 'var(--space-4)' }}>
          {companies.map((link) => (
            <Card key={link.linkId} title={link.tenantName}>
              {link.cardError ? <p className={styles.muted}>{link.cardError}</p> : null}
              <SavedCardList
                cards={link.cards}
                canManage
                hiddenFields={{ tenant_id: link.tenantId, customer_id: link.customerId }}
                setDefaultAction={setDefaultCustomerCardAction}
                removeAction={removeCustomerCardAction}
              />
              {link.canSave ? (
                <>
                  <AddSavedCard
                    publishableKey={publishableKey}
                    begin={beginCustomerCardSetup.bind(null, link.tenantId, link.customerId)}
                    complete={completeCustomerCardSetup.bind(null, link.tenantId, link.customerId)}
                  />
                  <AddSavedBankAccount
                    publishableKey={publishableKey}
                    begin={beginCustomerBankSetup.bind(null, link.tenantId, link.customerId)}
                    complete={completeCustomerCardSetup.bind(null, link.tenantId, link.customerId)}
                  />
                </>
              ) : (
                <>
                  <p className={styles.muted}>{link.gateMessage}</p>
                  <p className={styles.meta} style={{ marginTop: 'var(--space-3)' }}>
                    <Link href="/messages">Message {link.tenantName} about payment</Link>
                  </p>
                </>
              )}
              {link.portalReady ? (
                <form
                  action={openCustomerPaymentMethodsPortalAction}
                  style={{ marginTop: 'var(--space-3)' }}
                >
                  <input type="hidden" name="tenant_id" value={link.tenantId} />
                  <input type="hidden" name="customer_id" value={link.customerId} />
                  <Button type="submit" variant="ghost">
                    Open Stripe billing portal
                  </Button>
                </form>
              ) : null}
            </Card>
          ))}
        </div>
      )}

      <p className={styles.meta} style={{ marginTop: 'var(--space-4)' }}>
        <Link href="/invoices">View invoices</Link>
      </p>
    </>
  );
}
