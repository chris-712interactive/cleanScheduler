import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import {
  handleFoundingCheckoutCompleted,
  handleFoundingPrepaidRefund,
  handleFoundingSubscription,
} from '@/lib/billing/foundingWebhook';
import {
  findTenantIdsForCanceledWorkspaceAutoPurge,
  findTenantIdsForUnconvertedTrialAutoPurge,
} from '@/lib/billing/tenantPurge';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const service = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
const enabled = Boolean(url && service && process.env.DATABASE_URL);

describe.skipIf(!enabled)('founding handlers against local Postgres', () => {
  it('replays checkout, rejects a second payment, and applies refund and purge rules', async () => {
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
          status: 'active',
          metadata: {},
          schedule: null,
          trial_end: null,
        }),
        cancel: async () => ({}),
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
      .select('paid_started_at, prepaid_payment_intent_id, status')
      .eq('tenant_id', prepaidId)
      .single();
    expect(paid?.paid_started_at).toBeTruthy();
    expect(paid?.prepaid_payment_intent_id).toBe('pi_prepaid_1');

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

    const unconverted = await findTenantIdsForUnconvertedTrialAutoPurge(
      admin as never,
      new Date('2026-03-15T00:00:00.000Z'),
    );
    expect(unconverted).not.toContain(prepaidId);

    await handleFoundingPrepaidRefund(admin as never, {
      paymentIntentId: 'pi_prepaid_1',
      amountRefunded: 32250,
      amountCaptured: 32250,
      fullyRefunded: true,
    });
    const { data: afterFull } = await admin
      .from('founding_offers')
      .select('status')
      .eq('tenant_id', prepaidId)
      .single();
    expect(afterFull?.status).toBe('refunded');

    const monthlyId = await insertTenant(`founding-h-monthly-${stamp}`);
    await mark(monthlyId);
    await admin
      .from('founding_offers')
      .update({
        plan: 'starter',
        choice: 'monthly_half',
        free_ends_at: '2026-03-02T00:00:00.000Z',
        paid_started_at: '2026-01-31T00:00:00.000Z',
        offer_ends_at: '2026-09-02T00:00:00.000Z',
        stripe_subscription_id: 'sub_keep',
        stripe_schedule_id: 'sub_sched_keep',
        status: 'paid',
      })
      .eq('tenant_id', monthlyId);
    await handleFoundingSubscription(
      admin as never,
      stripeStub as never,
      {
        id: 'sub_second',
        status: 'active',
        metadata: {
          tenant_id: monthlyId,
          founding_choice: 'monthly_half',
          platform_plan: 'starter',
        },
        schedule: null,
        trial_end: null,
      } as never,
    );
    const { data: monthly } = await admin
      .from('founding_offers')
      .select('stripe_subscription_id, extra_charge_alert_detail')
      .eq('tenant_id', monthlyId)
      .single();
    expect(monthly?.stripe_subscription_id).toBe('sub_keep');

    await admin.from('tenant_billing_accounts').upsert({
      tenant_id: monthlyId,
      status: 'canceled',
      activated_at: '2026-01-31T00:00:00.000Z',
      canceled_at: '2026-08-01T00:00:00.000Z',
      trial_ends_at: '2026-03-02T00:00:00.000Z',
    });
    const canceledEarly = await findTenantIdsForCanceledWorkspaceAutoPurge(
      admin as never,
      new Date('2026-11-15T00:00:00.000Z'),
    );
    expect(canceledEarly).not.toContain(monthlyId);
    const canceledDue = await findTenantIdsForCanceledWorkspaceAutoPurge(
      admin as never,
      new Date('2026-12-05T00:00:00.000Z'),
    );
    expect(canceledDue).toContain(monthlyId);

    await admin.from('tenants').delete().eq('id', prepaidId);
    await admin.from('tenants').delete().eq('id', monthlyId);
  });
});
