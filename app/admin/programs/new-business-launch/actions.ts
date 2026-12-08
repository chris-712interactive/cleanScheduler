'use server';

import { redirect } from 'next/navigation';
import { requirePlatformAdmin } from '@/lib/auth/portalAccess';
import {
  awardLaunchWinner,
  saveLaunchCheckin,
  saveLaunchScore,
  setLaunchApplicationStatus,
} from '@/lib/programs/launchProgramAdmin';
import type { LaunchStripe } from '@/lib/programs/launchProgramCoupon';
import {
  NEW_BUSINESS_LAUNCH_ADMIN_PATH,
  NEW_BUSINESS_LAUNCH_IMPACT_PATH,
} from '@/lib/programs/newBusinessLaunch';
import { getStripe } from '@/lib/stripe/server';
import { createAdminClient } from '@/lib/supabase/server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function text(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === 'string' ? value : '';
}

function scoreValue(formData: FormData, name: string): number {
  const parsed = Number(text(formData, name));
  return Number.isInteger(parsed) ? parsed : 0;
}

function optionalCount(formData: FormData, name: string): number | null {
  const raw = text(formData, name).trim();
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) ? parsed : Number.NaN;
}

export async function saveLaunchScoreAction(formData: FormData): Promise<void> {
  const auth = await requirePlatformAdmin(NEW_BUSINESS_LAUNCH_ADMIN_PATH);
  const applicationId = text(formData, 'application_id');
  if (!UUID.test(applicationId)) redirect(NEW_BUSINESS_LAUNCH_ADMIN_PATH);

  const result = await saveLaunchScore(createAdminClient(), {
    applicationId,
    need: scoreValue(formData, 'need'),
    planQuality: scoreValue(formData, 'plan_quality'),
    localImpact: scoreValue(formData, 'local_impact'),
    notes: text(formData, 'notes'),
    scoredBy: auth.user.id,
  });
  const query = result.ok ? 'saved=score' : `error=${encodeURIComponent(result.error)}`;
  redirect(`${NEW_BUSINESS_LAUNCH_ADMIN_PATH}/${applicationId}?${query}`);
}

export async function setLaunchStatusAction(formData: FormData): Promise<void> {
  await requirePlatformAdmin(NEW_BUSINESS_LAUNCH_ADMIN_PATH);
  const applicationId = text(formData, 'application_id');
  if (!UUID.test(applicationId)) redirect(NEW_BUSINESS_LAUNCH_ADMIN_PATH);

  const result = await setLaunchApplicationStatus(createAdminClient(), {
    applicationId,
    status: text(formData, 'status'),
  });
  const query = result.ok ? 'saved=status' : `error=${encodeURIComponent(result.error)}`;
  redirect(`${NEW_BUSINESS_LAUNCH_ADMIN_PATH}/${applicationId}?${query}`);
}

export async function awardLaunchWinnerAction(formData: FormData): Promise<void> {
  await requirePlatformAdmin(NEW_BUSINESS_LAUNCH_ADMIN_PATH);
  const applicationId = text(formData, 'application_id');
  const slug = text(formData, 'tenant_slug').trim().toLowerCase();
  if (!UUID.test(applicationId)) redirect(NEW_BUSINESS_LAUNCH_ADMIN_PATH);

  const admin = createAdminClient();
  const { data: tenant } = await admin.from('tenants').select('id').eq('slug', slug).maybeSingle();
  if (!tenant) {
    redirect(
      `${NEW_BUSINESS_LAUNCH_ADMIN_PATH}/${applicationId}?error=${encodeURIComponent('No workspace uses that address.')}`,
    );
  }

  const stripe = getStripe();
  if (!stripe) {
    redirect(
      `${NEW_BUSINESS_LAUNCH_ADMIN_PATH}/${applicationId}?error=${encodeURIComponent('Stripe is not configured.')}`,
    );
  }

  const result = await awardLaunchWinner(admin, stripe as unknown as LaunchStripe, {
    applicationId,
    tenantId: tenant.id,
  });
  const query = result.ok
    ? result.idempotent
      ? 'saved=award-exists'
      : 'saved=award'
    : `error=${encodeURIComponent(result.error)}`;
  redirect(`${NEW_BUSINESS_LAUNCH_ADMIN_PATH}/${applicationId}?${query}`);
}

export async function saveLaunchCheckinAction(formData: FormData): Promise<void> {
  await requirePlatformAdmin(NEW_BUSINESS_LAUNCH_IMPACT_PATH);
  const awardId = text(formData, 'award_id');
  if (!UUID.test(awardId)) redirect(NEW_BUSINESS_LAUNCH_IMPACT_PATH);

  const jobsAdded = optionalCount(formData, 'jobs_added');
  const customersServed = optionalCount(formData, 'customers_served');
  const result = await saveLaunchCheckin(createAdminClient(), {
    awardId,
    monthsAfter: scoreValue(formData, 'months_after'),
    jobsAdded: Number.isNaN(jobsAdded) ? -1 : jobsAdded,
    customersServed: Number.isNaN(customersServed) ? -1 : customersServed,
    stillActive: formData.get('still_active') === 'on',
    stillSubscribed: formData.get('still_subscribed') === 'on',
    notes: text(formData, 'notes'),
  });
  const query = result.ok ? 'saved=checkin' : `error=${encodeURIComponent(result.error)}`;
  redirect(`${NEW_BUSINESS_LAUNCH_IMPACT_PATH}?${query}`);
}
