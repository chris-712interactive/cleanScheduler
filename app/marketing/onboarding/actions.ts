'use server';

import type { SupabaseClient } from '@supabase/supabase-js';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import type { Database } from '@/lib/supabase/database.types';
import { shouldAutoConfirmTrialOwnerEmail } from '@/lib/auth/emailConfirmMode';
import { publicEnv } from '@/lib/env';
import { maybeSendTrialWelcomeEmail } from '@/lib/email/trialWelcomeEmail';
import {
  isAnySignupEmailBlocked,
  SIGNUP_EMAIL_BLOCKED_MESSAGE,
} from '@/lib/admin/platformSignupEmailBlocks';
import {
  ACCOUNT_TENANT_OWNER_CREATED,
  recordAccountCreationAudit,
} from '@/lib/audit/accountCreationAudit';
import { upsertSalesLeadFromTrialSignup } from '@/lib/admin/salesLeadFromTrial';
import { requestFingerprintFromHeaders } from '@/lib/audit/requestFingerprint';
import { checkRateLimit, getClientIdentifier } from '@/lib/security/rateLimit';
import { normalizeSlug, validateSlug } from './utils';
import { trialOwnerEmailError } from '@/lib/marketing/trialSignupValidation';
import { syncedFullNameFromParts } from '@/lib/people/personName';
import { parseTenantServiceSegment } from '@/lib/tenant/serviceSegment';
import { appRoleForNewTenantMember } from '@/lib/auth/tenantMemberAppRole';

export interface TenantOnboardingState {
  error?: string;
  success?: string;
  /** Absolute sign-in URL when workspace exists but session could not be created. */
  signInUrl?: string;
}
const TRIAL_DAYS = 7;

function resolveRequestOrigin(h: Headers): URL {
  const forwardedProto = h.get('x-forwarded-proto');
  const host = h.get('x-forwarded-host') ?? h.get('host');
  const protocol = forwardedProto ?? 'https';

  if (!host) {
    return new URL(`https://${publicEnv.NEXT_PUBLIC_APP_DOMAIN}`);
  }

  return new URL(`${protocol}://${host}`);
}

function buildTenantOrigin(slug: string, requestOrigin: URL): string {
  const appDomain = publicEnv.NEXT_PUBLIC_APP_DOMAIN;
  return `${requestOrigin.protocol}//${slug}.${appDomain}`;
}

async function ensureSlugAvailable(
  admin: SupabaseClient<Database>,
  slug: string,
): Promise<boolean> {
  const { data, error } = await admin.from('tenants').select('id').eq('slug', slug).maybeSingle();
  return !error && !data;
}

export async function createTenantAndOwner(
  _prevState: TenantOnboardingState,
  formData: FormData,
): Promise<TenantOnboardingState> {
  const requestHeaders = await headers();
  const clientId = getClientIdentifier(requestHeaders);
  const rate = checkRateLimit(`tenant-onboarding:${clientId}`, 10, 10 * 60_000);
  if (!rate.allowed) {
    return { error: `Too many signup attempts. Try again in ${rate.retryAfterSeconds} seconds.` };
  }

  const businessName = String(formData.get('business_name') ?? '').trim();
  const companyEmail = String(formData.get('company_email') ?? '')
    .trim()
    .toLowerCase();
  const companyPhone = String(formData.get('company_phone') ?? '').trim();
  const companyWebsite = String(formData.get('company_website') ?? '').trim();
  const serviceArea = String(formData.get('service_area') ?? '').trim();
  const teamSize = String(formData.get('team_size') ?? '').trim();
  const businessType = String(formData.get('business_type') ?? '').trim();
  const referralSource = String(formData.get('referral_source') ?? '').trim();
  const firstName = String(formData.get('first_name') ?? '').trim();
  const lastName = String(formData.get('last_name') ?? '').trim();
  const displayName =
    syncedFullNameFromParts(firstName, lastName) ||
    String(formData.get('display_name') ?? '').trim();
  const ownerPhone = String(formData.get('owner_phone') ?? '').trim();
  const email = String(formData.get('email') ?? '')
    .trim()
    .toLowerCase();
  const password = String(formData.get('password') ?? '');
  const passwordConfirm = String(formData.get('password_confirm') ?? '');
  const acceptedTerms = String(formData.get('accept_terms') ?? '') === 'on';
  const slugInput = String(formData.get('workspace_slug') ?? '');
  const slug = normalizeSlug(slugInput);

  if (!businessName || !firstName || !lastName || !email || !password || !slug) {
    return {
      error: 'Business name, workspace slug, owner name, email, and password are required.',
    };
  }

  const slugError = validateSlug(slug);
  if (slugError) {
    return { error: slugError };
  }
  const emailError = trialOwnerEmailError(email);
  if (emailError) {
    return { error: emailError };
  }
  if (password.length < 8) {
    return { error: 'Password must be at least 8 characters.' };
  }
  if (password !== passwordConfirm) {
    return { error: 'Passwords do not match. Re-enter both fields and try again.' };
  }
  if (!acceptedTerms) {
    return { error: 'Please accept terms to continue.' };
  }

  const admin = createAdminClient();
  if (await isAnySignupEmailBlocked(admin, [email, companyEmail])) {
    return { error: SIGNUP_EMAIL_BLOCKED_MESSAGE };
  }

  const slugAvailable = await ensureSlugAvailable(admin, slug);
  if (!slugAvailable) {
    return { error: 'That workspace slug is unavailable. Try another.' };
  }

  const autoConfirmEmail = shouldAutoConfirmTrialOwnerEmail();
  const createdUser = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: autoConfirmEmail,
    app_metadata: {
      app_role: appRoleForNewTenantMember(),
      tenant_role: 'owner',
    },
    user_metadata: {
      display_name: displayName,
      first_name: firstName,
      last_name: lastName || null,
      owner_phone: ownerPhone || null,
      company_name: businessName,
    },
  });

  if (createdUser.error || !createdUser.data.user) {
    return { error: createdUser.error?.message ?? 'Could not create account.' };
  }

  const userId = createdUser.data.user.id;

  const tenantInsert = await admin
    .from('tenants')
    .insert({
      slug,
      name: businessName,
    })
    .select('id, slug')
    .single();

  if (tenantInsert.error || !tenantInsert.data) {
    await admin.auth.admin.deleteUser(userId);
    return { error: tenantInsert.error?.message ?? 'Could not create workspace.' };
  }

  const tenantId = tenantInsert.data.id;

  const membershipInsert = await admin.from('tenant_memberships').insert({
    tenant_id: tenantId,
    user_id: userId,
    role: 'owner',
    is_active: true,
  });

  if (membershipInsert.error) {
    await admin.from('tenants').delete().eq('id', tenantId);
    await admin.auth.admin.deleteUser(userId);
    return { error: membershipInsert.error.message };
  }

  const trialStart = new Date();
  const trialEnd = new Date(trialStart);
  trialEnd.setUTCDate(trialEnd.getUTCDate() + TRIAL_DAYS);

  const billingInsert = await admin.from('tenant_billing_accounts').insert({
    tenant_id: tenantId,
    status: 'trialing',
    trial_started_at: trialStart.toISOString(),
    trial_ends_at: trialEnd.toISOString(),
    platform_plan: null,
  });

  if (billingInsert.error) {
    await admin.from('tenant_memberships').delete().eq('tenant_id', tenantId).eq('user_id', userId);
    await admin.from('tenants').delete().eq('id', tenantId);
    await admin.auth.admin.deleteUser(userId);
    return { error: billingInsert.error.message };
  }

  const onboardingProfileInsert = await admin.from('tenant_onboarding_profiles').insert({
    tenant_id: tenantId,
    company_email: companyEmail || null,
    company_phone: companyPhone || null,
    company_website: companyWebsite || null,
    service_area: serviceArea || null,
    team_size: teamSize || null,
    business_type: businessType || null,
    referral_source: referralSource || null,
    owner_name: displayName,
    owner_first_name: firstName,
    owner_last_name: lastName || null,
    owner_email: email,
    owner_phone: ownerPhone || null,
  });

  await admin
    .from('tenant_operational_settings')
    .update({ service_segment: parseTenantServiceSegment(businessType) })
    .eq('tenant_id', tenantId);

  if (onboardingProfileInsert.error) {
    await admin.from('tenant_memberships').delete().eq('tenant_id', tenantId).eq('user_id', userId);
    await admin.from('tenant_billing_accounts').delete().eq('tenant_id', tenantId);
    await admin.from('tenants').delete().eq('id', tenantId);
    await admin.auth.admin.deleteUser(userId);
    return { error: onboardingProfileInsert.error.message };
  }

  const profileUpsert = await admin.from('user_profiles').upsert(
    {
      user_id: userId,
      app_role: appRoleForNewTenantMember(),
      display_name: displayName,
      first_name: firstName,
      last_name: lastName || null,
    },
    { onConflict: 'user_id' },
  );

  if (profileUpsert.error) {
    await admin.from('tenant_memberships').delete().eq('tenant_id', tenantId).eq('user_id', userId);
    await admin.from('tenant_billing_accounts').delete().eq('tenant_id', tenantId);
    await admin.from('tenant_onboarding_profiles').delete().eq('tenant_id', tenantId);
    await admin.from('tenants').delete().eq('id', tenantId);
    await admin.auth.admin.deleteUser(userId);
    return { error: profileUpsert.error.message };
  }

  await admin.auth.admin.updateUserById(userId, {
    app_metadata: {
      app_role: appRoleForNewTenantMember(),
      tenant_role: 'owner',
      current_tenant_id: tenantId,
    },
  });

  await recordAccountCreationAudit(admin, {
    action: ACCOUNT_TENANT_OWNER_CREATED,
    actorUserId: userId,
    targetTenantId: tenantId,
    fingerprint: requestFingerprintFromHeaders(requestHeaders),
    payload: {
      slug,
      email,
      business_name: businessName,
      owner_phone: ownerPhone || null,
      company_email: companyEmail || null,
      company_phone: companyPhone || null,
      referral_source: referralSource || null,
      service_area: serviceArea || null,
      team_size: teamSize || null,
      business_type: businessType || null,
    },
  });

  await upsertSalesLeadFromTrialSignup(admin, {
    tenantId,
    businessName,
    ownerName: displayName,
    email,
    phone: ownerPhone || companyPhone || null,
    website: companyWebsite || null,
    serviceArea: serviceArea || null,
  });

  const requestOrigin = resolveRequestOrigin(requestHeaders);
  const tenantOrigin = buildTenantOrigin(slug, requestOrigin);
  const signInUrl = `${tenantOrigin}/sign-in`;

  void maybeSendTrialWelcomeEmail({
    to: email,
    ownerName: displayName,
    businessName,
    slug,
    trialDays: TRIAL_DAYS,
  });

  const sessionClient = await createClient();
  const signInResult = await sessionClient.auth.signInWithPassword({ email, password });
  if (signInResult.error) {
    return {
      success: `Your workspace is ready. We could not sign you in automatically — open your workspace and sign in with the password you just created.`,
      signInUrl,
    };
  }

  redirect(`${tenantOrigin}/`);
}
