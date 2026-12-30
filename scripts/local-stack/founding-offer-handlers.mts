/**
 * Founding webhook and purge checks against the disposable local Supabase API.
 * Stripe calls are stubs. The database is real.
 */
import { createClient } from '@supabase/supabase-js';
import {
  handleFoundingCheckoutCompleted,
  handleFoundingPrepaidRefund,
  handleFoundingSubscription,
} from '../../lib/billing/foundingWebhook';
import {
  findTenantIdsForCanceledWorkspaceAutoPurge,
  findTenantIdsForUnconvertedTrialAutoPurge,
} from '../../lib/billing/tenantPurge';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const service = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
if (!url || !service) {
  console.error('founding-offer-handlers: local Supabase URL and service role are required');
  process.exit(1);
}

const admin = createClient(url, service, { auth: { persistSession: false } });
const actor = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02';

function fail(message: string): never {
  throw new Error(message);
}

async function insertTenant(slug: string) {
  const { data, error } = await admin
    .from('tenants')
    .insert({ slug, name: slug, is_active: true })
    .select('id')
    .single();
  if (error || !data) fail(error?.message ?? `could not insert ${slug}`);
  return data.id as string;
}

async function mark(tenantId: string) {
  const { data, error } = await admin.rpc('mark_founding_offer', {
    p_tenant: tenantId,
    p_actor: actor,
  });
  if (error) fail(error.message);
  const result = data as { ok?: boolean; error?: string };
  if (!result?.ok) fail(`mark failed: ${result?.error ?? 'unknown'}`);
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
  subscriptionSchedules: {
    create: async () => ({ id: 'sub_sched_stub', subscription: 'sub_stub' }),
    retrieve: async (id: string) => ({ id, subscription: 'sub_stub' }),
    update: async (id: string) => ({ id }),
    release: async () => ({}),
  },
  setupIntents: {
    retrieve: async () => ({ payment_method: 'pm_stub' }),
  },
  customers: { update: async () => ({}) },
};

async function main() {
  const prepaidId = await insertTenant(`founding-h-prepaid-${Date.now()}`);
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
  if (!paid?.paid_started_at || paid.prepaid_payment_intent_id !== 'pi_prepaid_1') {
    fail('prepaid checkout did not persist');
  }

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
  if (extra?.prepaid_payment_intent_id !== 'pi_prepaid_1') {
    fail('second prepaid payment replaced the first');
  }
  if (!extra?.extra_charge_alert_detail) fail('second prepaid payment did not raise an alert');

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
  if (afterPartial?.status !== 'paid') fail('partial refund changed founding status');

  const unconverted = await findTenantIdsForUnconvertedTrialAutoPurge(
    admin as never,
    new Date('2026-03-15T00:00:00.000Z'),
  );
  if (unconverted.includes(prepaidId)) {
    fail('paid founding workspace entered the unconverted-trial purge');
  }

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
  if (afterFull?.status !== 'refunded') fail('full refund did not lock the prepaid workspace');

  const monthlyId = await insertTenant(`founding-h-monthly-${Date.now()}`);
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
  if (monthly?.stripe_subscription_id !== 'sub_keep') {
    fail('second monthly subscription replaced the kept subscription');
  }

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
  if (canceledEarly.includes(monthlyId)) {
    fail('founding retention started from canceled_at instead of offer_ends_at');
  }
  const canceledDue = await findTenantIdsForCanceledWorkspaceAutoPurge(
    admin as never,
    new Date('2026-12-05T00:00:00.000Z'),
  );
  if (!canceledDue.includes(monthlyId)) {
    fail('founding workspace was not eligible 90 days after the paid period ended');
  }

  console.log('founding-offer-handlers: database checks passed');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
