import { createClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import {
  handleFoundingCheckoutCompleted,
  handleFoundingInvoicePaid,
  handleFoundingInvoicePaymentFailed,
  handleFoundingPrepaidRefund,
  handleFoundingSubscription,
} from '@/lib/billing/foundingWebhook';
import {
  confirmFoundingCard,
  expireFoundingCheckoutSessions,
} from '@/lib/billing/foundingCheckout';
import {
  findTenantIdsForCanceledWorkspaceAutoPurge,
  findTenantIdsForUnconvertedTrialAutoPurge,
} from '@/lib/billing/tenantPurge';
import { resolveTenantSubscriptionAccessWithFounding } from '@/lib/billing/foundingAccess';
import { foundingMonthlyAwaitingFirstPayment } from '@/lib/billing/foundingWebhook';
import { syncTenantFromStripeSubscription } from '@/lib/billing/syncTenantPlatformSubscription';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const service = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
const enabled = Boolean(url && service && process.env.DATABASE_URL);

vi.mock('@/lib/stripe/server', () => ({
  getStripe: () => null,
}));

vi.mock('@/lib/billing/platformPlans', () => ({
  resolvePlatformPriceId: () => 'price_starter_monthly',
}));

describe.skipIf(!enabled)('founding handlers against local Postgres', () => {
  it('covers payment, unmark, yes, schedule retry, and purge timing', async () => {
    const admin = createClient(url!, service!, { auth: { persistSession: false } });
    const actor = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02';
    const stamp = Date.now();

    async function insertTenant(slug: string) {
      const { data, error } = await admin
        .from('tenants')
        .insert({ slug, name: slug, is_active: true })
        .select('id')
        .single();
      if (error || !data) throw new Error(error?.message ?? `could not insert ${slug}`);
      return data.id as string;
    }

    async function mark(tenantId: string) {
      const { data, error } = await admin.rpc('mark_founding_offer', {
        p_tenant: tenantId,
        p_actor: actor,
      });
      if (error) throw new Error(error.message);
      const result = data as { ok?: boolean; error?: string };
      if (!result?.ok) throw new Error(`mark failed: ${result?.error ?? 'unknown'}`);
    }

    const stripeStub = {
      refunds: { create: async () => ({}) },
      subscriptions: {
        retrieve: async (id: string) => ({
          id,
          status: id === 'sub_yes_1' ? 'incomplete' : 'active',
          metadata: {},
          schedule: 'sub_sched_retry',
          trial_end: null,
        }),
        cancel: async () => ({}),
      },
      setupIntents: {
        retrieve: async () => ({ status: 'succeeded', payment_method: 'pm_stub' }),
        create: async () => ({ status: 'requires_payment_method' }),
      },
      customers: { update: async () => ({}) },
      subscriptionSchedules: {
        create: (async () => {
          throw new Error('schedule create failed');
        }) as () => Promise<{ id: string; subscription: string }>,
        retrieve: (async () => {
          throw new Error('missing');
        }) as () => Promise<{ id: string; subscription: string }>,
        list: async () => ({ data: [] }),
        release: async () => ({}),
      },
    };

    const prepaidId = await insertTenant(`founding-h-prepaid-${stamp}`);
    await mark(prepaidId);
    await admin.from('tenant_billing_accounts').upsert({
      tenant_id: prepaidId,
      status: 'trialing',
      trial_ends_at: '2026-01-01T00:00:00.000Z',
      activated_at: null,
    });
    await admin
      .from('founding_offers')
      .update({
        plan: 'business',
        choice: 'prepaid',
        free_ends_at: '2026-03-02T00:00:00.000Z',
      })
      .eq('tenant_id', prepaidId);

    const prepaidSession = {
      metadata: {
        checkout_kind: 'founding',
        founding_choice: 'prepaid',
        tenant_id: prepaidId,
        platform_plan: 'business',
      },
      mode: 'payment',
      payment_status: 'paid',
      id: 'cs_prepaid_1',
      payment_intent: 'pi_prepaid_1',
      customer: 'cus_prepaid_1',
    };
    await handleFoundingCheckoutCompleted(
      admin as never,
      stripeStub as never,
      prepaidSession as never,
    );
    await handleFoundingCheckoutCompleted(
      admin as never,
      stripeStub as never,
      prepaidSession as never,
    );
    const { data: paid } = await admin
      .from('founding_offers')
      .select('first_paid_at, prepaid_payment_intent_id, status')
      .eq('tenant_id', prepaidId)
      .single();
    expect(paid?.first_paid_at).toBeTruthy();

    await handleFoundingCheckoutCompleted(
      admin as never,
      stripeStub as never,
      { ...prepaidSession, id: 'cs_prepaid_2', payment_intent: 'pi_prepaid_2' } as never,
    );
    const { data: extra } = await admin
      .from('founding_offers')
      .select('prepaid_payment_intent_id, extra_charge_alert_detail')
      .eq('tenant_id', prepaidId)
      .single();
    expect(extra?.prepaid_payment_intent_id).toBe('pi_prepaid_1');
    expect(extra?.extra_charge_alert_detail).toBeTruthy();

    await handleFoundingPrepaidRefund(admin as never, {
      paymentIntentId: 'pi_prepaid_1',
      amountRefunded: 1000,
      amountCaptured: 32250,
      fullyRefunded: false,
    });
    const { data: afterPartial } = await admin
      .from('founding_offers')
      .select('status')
      .eq('tenant_id', prepaidId)
      .single();
    expect(afterPartial?.status).toBe('paid');

    const monthlyId = await insertTenant(`founding-h-monthly-${stamp}`);
    await mark(monthlyId);
    await admin.from('tenant_billing_accounts').upsert({
      tenant_id: monthlyId,
      status: 'trialing',
      trial_ends_at: '2026-01-01T00:00:00.000Z',
      activated_at: null,
    });
    await admin
      .from('founding_offers')
      .update({
        plan: 'starter',
        choice: 'monthly_half',
        free_ends_at: '2026-01-01T00:00:00.000Z',
        checkout_session_id: 'cs_setup_1',
        status: 'checkout_pending',
      })
      .eq('tenant_id', monthlyId);

    await expect(
      handleFoundingCheckoutCompleted(
        admin as never,
        stripeStub as never,
        {
          metadata: {
            checkout_kind: 'founding',
            founding_choice: 'monthly_half',
            tenant_id: monthlyId,
            platform_plan: 'starter',
            tenant_slug: 'founding-h-monthly',
          },
          mode: 'setup',
          id: 'cs_setup_1',
          customer: 'cus_monthly',
          setup_intent: 'seti_1',
        } as never,
      ),
    ).rejects.toThrow(/schedule create failed/);

    stripeStub.subscriptionSchedules.create = async () => ({
      id: 'sub_sched_retry',
      subscription: 'sub_monthly',
    });
    stripeStub.subscriptionSchedules.retrieve = async () => ({
      id: 'sub_sched_retry',
      subscription: 'sub_monthly',
    });
    await handleFoundingCheckoutCompleted(
      admin as never,
      stripeStub as never,
      {
        metadata: {
          checkout_kind: 'founding',
          founding_choice: 'monthly_half',
          tenant_id: monthlyId,
          platform_plan: 'starter',
          tenant_slug: 'founding-h-monthly',
        },
        mode: 'setup',
        id: 'cs_setup_1',
        customer: 'cus_monthly',
        setup_intent: 'seti_1',
      } as never,
    );
    const { data: afterSetup } = await admin
      .from('founding_offers')
      .select('first_paid_at, stripe_schedule_id, status')
      .eq('tenant_id', monthlyId)
      .single();
    expect(afterSetup?.first_paid_at).toBeNull();
    expect(afterSetup?.stripe_schedule_id).toBe('sub_sched_retry');

    await handleFoundingInvoicePaymentFailed(
      admin as never,
      {
        status: 'open',
        amount_paid: 0,
        subscription: 'sub_monthly',
      } as never,
    );
    const { data: declined } = await admin
      .from('founding_offers')
      .select('*')
      .eq('tenant_id', monthlyId)
      .single();
    expect(declined?.first_payment_pending_at).toBeTruthy();
    expect(declined?.first_paid_at).toBeNull();
    async function accessFor(tenantId: string, now: Date) {
      const [{ data: billing }, { data: tenant }] = await Promise.all([
        admin
          .from('tenant_billing_accounts')
          .select('status, trial_ends_at, stripe_subscription_id')
          .eq('tenant_id', tenantId)
          .maybeSingle(),
        admin.from('tenants').select('is_active').eq('id', tenantId).maybeSingle(),
      ]);
      return resolveTenantSubscriptionAccessWithFounding(admin as never, tenantId, {
        billingStatus: billing?.status,
        trialEndsAt: billing?.trial_ends_at,
        tenantIsActive: tenant?.is_active !== false,
        stripeSubscriptionId: billing?.stripe_subscription_id,
        now,
      });
    }

    async function applyFoundingSubscriptionWebhook(
      tenantId: string,
      subscription: Record<string, unknown>,
    ) {
      const awaiting = await foundingMonthlyAwaitingFirstPayment(
        admin as never,
        subscription as never,
      );
      if (!awaiting) {
        await syncTenantFromStripeSubscription(admin as never, subscription as never);
      }
      await handleFoundingSubscription(admin as never, stripeStub as never, subscription as never);
      void tenantId;
    }

    await admin.from('tenant_billing_accounts').upsert(
      {
        tenant_id: monthlyId,
        status: 'trialing',
        trial_ends_at: '2026-01-01T00:00:00.000Z',
        stripe_subscription_id: 'sub_monthly',
        activated_at: null,
      },
      { onConflict: 'tenant_id' },
    );
    await applyFoundingSubscriptionWebhook(monthlyId, {
      id: 'sub_monthly',
      status: 'incomplete',
      customer: 'cus_monthly',
      metadata: {
        tenant_id: monthlyId,
        founding_choice: 'monthly_half',
        platform_plan: 'starter',
        checkout_kind: 'founding',
      },
      trial_start: null,
      trial_end: null,
      items: { data: [] },
    });
    expect(await accessFor(monthlyId, new Date('2026-02-15T00:00:00.000Z'))).toBe('trial_expired');

    await applyFoundingSubscriptionWebhook(monthlyId, {
      id: 'sub_monthly',
      status: 'past_due',
      customer: 'cus_monthly',
      metadata: {
        tenant_id: monthlyId,
        founding_choice: 'monthly_half',
        platform_plan: 'starter',
        checkout_kind: 'founding',
      },
      trial_start: null,
      trial_end: null,
      items: { data: [] },
    });
    expect(await accessFor(monthlyId, new Date('2026-02-15T00:00:00.000Z'))).toBe('trial_expired');

    const pendingPurge = await findTenantIdsForUnconvertedTrialAutoPurge(
      admin as never,
      new Date('2026-03-15T00:00:00.000Z'),
    );
    expect(pendingPurge).not.toContain(monthlyId);

    await handleFoundingInvoicePaid(
      admin as never,
      {
        status: 'paid',
        amount_paid: 1950,
        subscription: 'sub_monthly',
      } as never,
      new Date('2026-02-16T00:00:00.000Z'),
    );
    const { data: retried } = await admin
      .from('founding_offers')
      .select('first_paid_at, status')
      .eq('tenant_id', monthlyId)
      .single();
    expect(retried?.first_paid_at).toBeTruthy();
    expect(retried?.status).toBe('paid');
    expect(await accessFor(monthlyId, new Date('2026-02-16T00:00:00.000Z'))).toBe('active');

    const earlyInvoiceId = await insertTenant(`founding-h-invoice-${stamp}`);
    await mark(earlyInvoiceId);
    await admin.from('tenant_billing_accounts').upsert(
      {
        tenant_id: earlyInvoiceId,
        status: 'trialing',
        trial_ends_at: '2026-01-01T00:00:00.000Z',
        stripe_customer_id: null,
        stripe_subscription_id: null,
        activated_at: null,
      },
      { onConflict: 'tenant_id' },
    );
    const earlyInvoice = {
      status: 'paid',
      amount_paid: 1950,
      customer: null,
      metadata: {},
      parent: {
        subscription_details: {
          subscription: 'sub_early_invoice',
          metadata: {
            checkout_kind: 'founding',
            founding_choice: 'monthly_half',
            tenant_id: earlyInvoiceId,
            platform_plan: 'starter',
          },
        },
      },
    };
    await expect(
      handleFoundingInvoicePaid(
        admin as never,
        earlyInvoice as never,
        new Date('2026-02-16T00:00:00.000Z'),
      ),
    ).rejects.toThrow(/before the offer could be matched/);
    await admin
      .from('founding_offers')
      .update({
        plan: 'starter',
        choice: 'monthly_half',
        free_ends_at: '2026-01-01T00:00:00.000Z',
        offer_ends_at: '2026-07-01T00:00:00.000Z',
        stripe_subscription_id: null,
        status: 'checkout_pending',
      })
      .eq('tenant_id', earlyInvoiceId);
    await handleFoundingInvoicePaid(
      admin as never,
      earlyInvoice as never,
      new Date('2026-02-16T00:00:00.000Z'),
    );
    const { data: earlyPaid } = await admin
      .from('founding_offers')
      .select('first_paid_at, stripe_subscription_id')
      .eq('tenant_id', earlyInvoiceId)
      .single();
    expect(earlyPaid?.first_paid_at).toBeTruthy();
    expect(earlyPaid?.stripe_subscription_id).toBe('sub_early_invoice');
    expect(await accessFor(earlyInvoiceId, new Date('2026-02-16T00:00:00.000Z'))).toBe('active');

    await handleFoundingInvoicePaid(
      admin as never,
      {
        ...earlyInvoice,
        parent: {
          subscription_details: {
            subscription: 'sub_other_invoice',
            metadata: earlyInvoice.parent.subscription_details.metadata,
          },
        },
      } as never,
      new Date('2026-02-17T00:00:00.000Z'),
    );
    const { data: keptSubscription } = await admin
      .from('founding_offers')
      .select('stripe_subscription_id')
      .eq('tenant_id', earlyInvoiceId)
      .single();
    expect(keptSubscription?.stripe_subscription_id).toBe('sub_early_invoice');

    await admin
      .from('founding_offers')
      .update({
        choice: 'prepaid',
        continue_yes_at: '2026-07-01T00:00:00.000Z',
        continue_subscription_id: 'sub_continue_invoice',
        status: 'continued',
      })
      .eq('tenant_id', prepaidId);
    await expect(
      handleFoundingInvoicePaid(
        admin as never,
        {
          status: 'paid',
          amount_paid: 12900,
          customer: null,
          metadata: {},
          parent: {
            subscription_details: {
              subscription: 'sub_continue_invoice',
              metadata: {
                checkout_kind: 'founding',
                founding_choice: 'continue_yes',
                tenant_id: prepaidId,
                platform_plan: 'business',
              },
            },
          },
        } as never,
        new Date('2026-08-01T00:00:00.000Z'),
      ),
    ).resolves.toBeUndefined();

    const unmarkedId = await insertTenant(`founding-h-unmark-${stamp}`);
    await mark(unmarkedId);
    await admin
      .from('founding_offers')
      .update({
        checkout_session_id: 'cs_open',
        status: 'checkout_pending',
      })
      .eq('tenant_id', unmarkedId);
    const expireFailed = await expireFoundingCheckoutSessions(admin as never, unmarkedId, {
      checkout: {
        sessions: {
          retrieve: async () => {
            throw new Error('stripe down');
          },
          expire: async () => ({}),
        },
      },
    } as never);
    expect(expireFailed.ok).toBe(false);
    const { data: stillOpen } = await admin
      .from('founding_offers')
      .select('checkout_session_id')
      .eq('tenant_id', unmarkedId)
      .single();
    expect(stillOpen?.checkout_session_id).toBe('cs_open');

    const completeId = await insertTenant(`founding-h-complete-${stamp}`);
    await mark(completeId);
    await admin
      .from('founding_offers')
      .update({
        prepaid_checkout_session_id: 'cs_complete',
        checkout_session_id: 'cs_complete',
        status: 'checkout_pending',
      })
      .eq('tenant_id', completeId);
    const completeBlocked = await expireFoundingCheckoutSessions(admin as never, completeId, {
      checkout: {
        sessions: {
          retrieve: async () => ({ status: 'complete' }),
          expire: async () => ({}),
        },
      },
    } as never);
    expect(completeBlocked.ok).toBe(false);
    const { data: completeRow } = await admin
      .from('founding_offers')
      .select('checkout_session_id')
      .eq('tenant_id', completeId)
      .single();
    expect(completeRow?.checkout_session_id).toBe('cs_complete');
    await admin.from('tenants').delete().eq('id', unmarkedId);
    await admin.from('tenants').delete().eq('id', completeId);

    const yesId = monthlyId;
    await admin
      .from('founding_offers')
      .update({
        stripe_payment_method_id: 'pm_declined',
        offer_ends_at: '2026-09-02T00:00:00.000Z',
      })
      .eq('tenant_id', yesId);
    const declinedCard = await confirmFoundingCard(
      {
        setupIntents: {
          create: async () => ({ status: 'requires_payment_method' }),
        },
      } as never,
      { customerId: 'cus_monthly', paymentMethodId: 'pm_declined' },
    );
    expect(declinedCard).toBe('failed');
    const { data: stillScheduled } = await admin
      .from('founding_offers')
      .select('stripe_schedule_id, continue_yes_at')
      .eq('tenant_id', yesId)
      .single();
    expect(stillScheduled?.continue_yes_at).toBeNull();
    expect(stillScheduled?.stripe_schedule_id).toBe('sub_sched_retry');

    const { data: yesClaim } = await admin.rpc('claim_founding_yes', {
      p_tenant: yesId,
      p_token: 'yes-token-aaaa',
    });
    expect((yesClaim as { ok?: boolean }).ok).toBe(true);
    await admin
      .from('founding_offers')
      .update({
        yes_checkout_session_id: 'cs_yes_1',
        yes_checkout_session_expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      })
      .eq('tenant_id', yesId);
    const { data: yesAgain } = await admin.rpc('claim_founding_yes', {
      p_tenant: yesId,
      p_token: 'yes-token-bbbb',
    });
    expect((yesAgain as { error?: string }).error).toBe('in_progress');

    const switchId = await insertTenant(`founding-h-switch-${stamp}`);
    await mark(switchId);
    const { data: firstClaim } = await admin.rpc('claim_founding_checkout', {
      p_tenant: switchId,
      p_token: 'claim-one-aaaa',
      p_choice: 'prepaid',
      p_plan: 'business',
    });
    expect((firstClaim as { ok?: boolean }).ok).toBe(true);
    await admin
      .from('founding_offers')
      .update({
        checkout_session_id: 'cs_switch',
        checkout_session_expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        choice: 'prepaid',
        plan: 'business',
      })
      .eq('tenant_id', switchId);
    const { data: switchClaim } = await admin.rpc('claim_founding_checkout', {
      p_tenant: switchId,
      p_token: 'claim-two-bbbb',
      p_choice: 'monthly_half',
      p_plan: 'starter',
    });
    expect((switchClaim as { error?: string }).error).toBe('in_progress');

    await admin
      .from('founding_offers')
      .update({
        checkout_session_expires_at: new Date(Date.now() - 60 * 1000).toISOString(),
        checkout_claimed_at: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
      })
      .eq('tenant_id', switchId);
    const { data: afterExpiry } = await admin.rpc('claim_founding_checkout', {
      p_tenant: switchId,
      p_token: 'claim-three-cccc',
      p_choice: 'monthly_half',
      p_plan: 'starter',
    });
    expect((afterExpiry as { ok?: boolean }).ok).toBe(true);
    await admin.from('tenants').delete().eq('id', switchId);

    await handleFoundingSubscription(
      admin as never,
      stripeStub as never,
      {
        id: 'sub_yes_1',
        status: 'incomplete',
        metadata: {
          tenant_id: prepaidId,
          founding_choice: 'continue_yes',
          platform_plan: 'business',
        },
        schedule: null,
        trial_end: null,
      } as never,
    );
    await handleFoundingSubscription(
      admin as never,
      {
        ...stripeStub,
        subscriptions: {
          ...stripeStub.subscriptions,
          cancel: async (id: string) => {
            expect(id).toBe('sub_yes_2');
            return {};
          },
        },
      } as never,
      {
        id: 'sub_yes_2',
        status: 'active',
        metadata: {
          tenant_id: prepaidId,
          founding_choice: 'continue_yes',
          platform_plan: 'business',
        },
        schedule: null,
        trial_end: null,
      } as never,
    );
    const { data: keptYes } = await admin
      .from('founding_offers')
      .select('continue_subscription_id, extra_charge_alert_detail')
      .eq('tenant_id', prepaidId)
      .single();
    expect(keptYes?.continue_subscription_id).toBe('sub_yes_1');

    const lateYesId = await insertTenant(`founding-h-late-yes-${stamp}`);
    await mark(lateYesId);
    await admin
      .from('founding_offers')
      .update({
        plan: 'starter',
        choice: 'monthly_half',
        free_ends_at: '2026-01-01T00:00:00.000Z',
        offer_ends_at: '2026-07-01T00:00:00.000Z',
        first_paid_at: '2026-01-02T00:00:00.000Z',
        paid_started_at: '2026-01-02T00:00:00.000Z',
        stripe_subscription_id: 'sub_founding_original',
        status: 'locked',
      })
      .eq('tenant_id', lateYesId);
    await admin.from('tenant_billing_accounts').upsert(
      {
        tenant_id: lateYesId,
        status: 'canceled',
        trial_ends_at: '2026-01-01T00:00:00.000Z',
        activated_at: '2026-01-02T00:00:00.000Z',
        canceled_at: '2026-07-01T00:00:00.000Z',
        stripe_subscription_id: null,
      },
      { onConflict: 'tenant_id' },
    );
    let canceledLate = false;
    await handleFoundingSubscription(
      admin as never,
      {
        ...stripeStub,
        subscriptions: {
          retrieve: async (id: string) => ({
            id,
            status: id === 'sub_founding_original' ? 'canceled' : 'active',
            metadata: {},
            schedule: null,
            trial_end: null,
          }),
          cancel: async () => {
            canceledLate = true;
            return {};
          },
        },
      } as never,
      {
        id: 'sub_late_yes',
        status: 'active',
        customer: 'cus_late',
        metadata: {
          tenant_id: lateYesId,
          founding_choice: 'continue_yes',
          platform_plan: 'starter',
        },
        schedule: null,
        trial_end: null,
        items: { data: [] },
      } as never,
    );
    expect(canceledLate).toBe(false);
    const { data: lateYes } = await admin
      .from('founding_offers')
      .select('continue_subscription_id, stripe_subscription_id, status')
      .eq('tenant_id', lateYesId)
      .single();
    expect(lateYes?.continue_subscription_id).toBe('sub_late_yes');
    expect(lateYes?.stripe_subscription_id).toBe('sub_late_yes');
    expect(lateYes?.status).toBe('continued');
    expect(await accessFor(lateYesId, new Date('2026-07-02T00:00:00.000Z'))).toBe('active');

    await admin
      .from('founding_offers')
      .update({
        continue_yes_at: '2026-07-01T00:00:00.000Z',
        status: 'continued',
        offer_ends_at: '2026-07-31T00:00:00.000Z',
        first_paid_at: '2026-01-20T00:00:00.000Z',
      })
      .eq('tenant_id', prepaidId);
    const { error: billingError } = await admin.from('tenant_billing_accounts').upsert(
      {
        tenant_id: prepaidId,
        status: 'canceled',
        activated_at: '2026-01-20T00:00:00.000Z',
        canceled_at: '2026-11-01T00:00:00.000Z',
        trial_ends_at: '2026-03-02T00:00:00.000Z',
      },
      { onConflict: 'tenant_id' },
    );
    if (billingError) throw new Error(billingError.message);
    const tooSoon = await findTenantIdsForCanceledWorkspaceAutoPurge(
      admin as never,
      new Date('2026-11-15T00:00:00.000Z'),
    );
    expect(tooSoon).not.toContain(prepaidId);
    const due = await findTenantIdsForCanceledWorkspaceAutoPurge(
      admin as never,
      new Date('2027-02-01T00:00:00.000Z'),
    );
    expect(due).toContain(prepaidId);

    await admin.from('tenants').delete().eq('id', prepaidId);
    await admin.from('tenants').delete().eq('id', monthlyId);
    await admin.from('tenants').delete().eq('id', unmarkedId);
    await admin.from('tenants').delete().eq('id', completeId);
    await admin.from('tenants').delete().eq('id', switchId);
    await admin.from('tenants').delete().eq('id', earlyInvoiceId);
    await admin.from('tenants').delete().eq('id', lateYesId);
  });
});
