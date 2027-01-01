import Link from 'next/link';
import { PageHeader } from '@/components/portal/PageHeader';
import { Stack } from '@/components/layout/Stack';
import { SignOutButton } from '@/components/auth/SignOutButton';
import { MfaSettingsPanel } from '@/components/auth/MfaSettingsPanel';
import { PasskeySettingsPanel } from '@/components/auth/PasskeySettingsPanel';
import { Alert } from '@/components/ui/Alert';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { loadTenantAuthPolicy } from '@/lib/auth/enforceTenantAuthPolicy';
import { getAuthContext } from '@/lib/auth/session';
import { createAdminClient, createTenantPortalDbClient } from '@/lib/supabase/server';
import { getTenantPurgeStatus } from '@/lib/billing/tenantPurge';
import { isFieldEmployeeRole } from '@/lib/tenant/fieldEmployeeAccess';
import { teamRoleLabelFromAssignment } from '@/lib/tenant/teamMemberDisplay';
import type { TenantRole } from '@/lib/auth/types';
import { hasMinimumTenantRole } from '@/lib/auth/tenantRoleAccess';
import { syncedFullNameFromParts } from '@/lib/people/personName';
import { EmployeeAvailabilityForm } from '@/app/tenant/employees/EmployeeAvailabilityForm';
import { EmployeeSchedulingProfileForm } from '@/app/tenant/employees/EmployeeSchedulingProfileForm';
import { loadTenantServiceSegment } from '@/lib/tenant/loadTenantServiceSegment';
import { capabilitiesForSegment } from '@/lib/tenant/serviceSegment';
import { crewSchedulingProfileFromRow } from '@/lib/schedule/optimizer/crewProfile';
import { loadMemberScheduleProfile } from '@/lib/schedule/memberScheduleProfile';
import { tenantBusinessSnapshotFromRow } from '@/lib/tenant/tenantBusinessSettings';
import { DEFAULT_TENANT_TIMEZONE } from '@/lib/datetime/formatInTimeZone';
import { canBeScheduledAsCrew, canSetCrewSchedulingLimits } from '@/lib/tenant/employeePermissions';
import {
  loadEmployeeHoursPolicy,
  loadHoursChangeNotice,
  memberHoursSaveMode,
} from '@/lib/tenant/employeeHoursPolicy';
import { OfficeScheduleEligibilityForm } from '@/app/tenant/employees/OfficeScheduleEligibilityForm';
import { officeRoleCanOptOut, schedulingProfileScope } from '@/lib/schedule/scheduleEligibility';
import {
  AccountAppearancePanel,
  AccountIdentityHero,
  AccountProfilePanel,
} from './AccountPreferencesPanel';
import { AccountAppearanceDisclosure, AccountDisclosure } from './AccountDisclosure';
import { AccountDeleteWorkspacePanel } from './AccountDeleteWorkspacePanel';
import styles from './account-settings.module.scss';

export const dynamic = 'force-dynamic';

export default async function TenantAccountSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug, '/settings/account', {
    browserPathname: '/settings/account',
    internalPathname: '/tenant/settings/account',
  });

  const supabase = createTenantPortalDbClient();
  const auth = await getAuthContext();
  const { data: myProfile } =
    auth?.user.id != null
      ? await supabase
          .from('user_profiles')
          .select('display_name, first_name, last_name, avatar_url')
          .eq('user_id', auth.user.id)
          .maybeSingle()
      : { data: null };
  const firstName =
    myProfile?.first_name?.trim() ||
    myProfile?.display_name?.trim().split(/\s+/)[0] ||
    auth?.user?.email?.split('@')[0] ||
    '';
  const lastName = myProfile?.last_name?.trim() || '';
  const displayName =
    syncedFullNameFromParts(firstName, lastName) ||
    myProfile?.display_name?.trim() ||
    auth?.user?.email?.split('@')[0] ||
    'Team member';
  const avatarUrl = myProfile?.avatar_url ?? null;
  const email = auth?.user.email?.trim() || '';
  const isOwner = membership.role === 'owner';
  const isFieldEmployee = isFieldEmployeeRole(membership.role);
  const requiresMfaForPlaid = hasMinimumTenantRole(membership.role, 'admin');
  const canSetScheduleAvailability = canBeScheduledAsCrew(membership.role as TenantRole);
  const userId = auth?.user.id ?? '';

  const admin = createAdminClient();
  const [
    { data: billing },
    { data: tenantRow },
    memberProfile,
    { data: crewRow },
    { data: eligibilityRow },
  ] = await Promise.all([
    admin
      .from('tenant_billing_accounts')
      .select(
        'activated_at, trial_ends_at, status, canceled_at, stripe_subscription_id, stripe_customer_id',
      )
      .eq('tenant_id', membership.tenantId)
      .maybeSingle(),
    canSetScheduleAvailability && userId
      ? admin
          .from('tenants')
          .select(
            'timezone, work_week_days, work_day_start, work_day_end, work_day_hours, name, business_email, business_phone, brand_color, logo_url, address_line1, city, state, postal_code, country',
          )
          .eq('id', membership.tenantId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    canSetScheduleAvailability && userId
      ? loadMemberScheduleProfile(admin, membership.tenantId, userId)
      : Promise.resolve(null),
    canSetScheduleAvailability && userId
      ? admin
          .from('tenant_member_scheduling_profiles')
          .select('*')
          .eq('tenant_id', membership.tenantId)
          .eq('user_id', userId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    userId
      ? admin
          .from('tenant_memberships')
          .select('exclude_from_job_schedule, exclude_from_consultation_schedule')
          .eq('tenant_id', membership.tenantId)
          .eq('user_id', userId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const scheduleScope = schedulingProfileScope({
    role: membership.role as TenantRole,
    excludeFromJobs: eligibilityRow?.exclude_from_job_schedule ?? false,
    excludeFromConsultations: eligibilityRow?.exclude_from_consultation_schedule ?? false,
  });
  const isOfficeRole = officeRoleCanOptOut(membership.role as TenantRole);
  const showScheduleDetails = canSetScheduleAvailability && scheduleScope !== 'hidden';
  const params = await searchParams;
  const mfaRequiredNotice = params.mfa === 'required';
  const authPolicy = await loadTenantAuthPolicy(membership.tenantId);
  const purgeStatus = getTenantPurgeStatus(billing);

  const tenantDefaults =
    tenantRow != null
      ? tenantBusinessSnapshotFromRow({
          name: tenantRow.name ?? '',
          timezone: tenantRow.timezone ?? DEFAULT_TENANT_TIMEZONE,
          business_email: tenantRow.business_email ?? null,
          business_phone: tenantRow.business_phone ?? null,
          brand_color: tenantRow.brand_color ?? null,
          logo_url: tenantRow.logo_url ?? null,
          address_line1: tenantRow.address_line1 ?? null,
          city: tenantRow.city ?? null,
          state: tenantRow.state ?? null,
          postal_code: tenantRow.postal_code ?? null,
          country: tenantRow.country ?? 'US',
          work_week_days: tenantRow.work_week_days ?? null,
          work_day_start: tenantRow.work_day_start ?? null,
          work_day_hours: tenantRow.work_day_hours ?? null,
          work_day_end: tenantRow.work_day_end ?? null,
        })
      : null;

  const navItems = [
    { href: '#account-profile', label: 'Profile' },
    { href: '#account-appearance', label: 'Appearance' },
    ...(isOfficeRole || showScheduleDetails
      ? [{ href: '#account-schedule', label: 'Schedule' }]
      : []),
    { href: '#account-security', label: 'Security' },
    { href: '#account-workspace', label: 'Workspace' },
    { href: '#account-session', label: 'Session' },
    ...(isOwner ? [{ href: '#account-danger', label: 'Delete' }] : []),
  ];

  const hasSideColumn =
    Boolean(userId) &&
    (isOfficeRole || (showScheduleDetails && memberProfile != null && tenantDefaults != null));
  let assignedRoleName: string | null = null;
  let assignedRoleSlug: string | null = null;
  if (membership.roleId) {
    const { data: assignedRole } = await admin
      .from('tenant_roles')
      .select('name, slug')
      .eq('id', membership.roleId)
      .eq('tenant_id', membership.tenantId)
      .maybeSingle();
    assignedRoleName = assignedRole?.name ?? null;
    assignedRoleSlug = assignedRole?.slug ?? null;
  }
  const roleLabel = teamRoleLabelFromAssignment({
    role: membership.role as TenantRole,
    roleName: assignedRoleName,
    roleSlug: assignedRoleSlug,
  });
  const showOwnSchedule = showScheduleDetails && memberProfile != null && tenantDefaults != null;
  const hoursPolicy =
    canSetScheduleAvailability && userId
      ? await loadEmployeeHoursPolicy(admin, membership.tenantId)
      : null;
  const hoursSaveMode = memberHoursSaveMode({
    actorRole: membership.role as TenantRole,
    editingSelf: true,
    employeesCanEditOwnHours: hoursPolicy?.employeesCanEditOwnHours ?? true,
    employeeHoursRequireApproval: hoursPolicy?.employeeHoursRequireApproval ?? false,
  });
  const hoursChange =
    canSetScheduleAvailability && userId
      ? await loadHoursChangeNotice(admin, membership.tenantId, userId)
      : null;

  if (isFieldEmployee) {
    return (
      <>
        <PageHeader
          title="Account"
          description="Your name, hours, and what the schedule should know about you."
        />

        <Stack gap={4}>
          {mfaRequiredNotice ? (
            <Alert variant="warning">
              This workspace requires{' '}
              {authPolicy.mfaAllowedMethods
                .map((method) => (method === 'totp' ? 'an authenticator app' : 'a passkey'))
                .join(' or ')}{' '}
              before you can use the rest of the app. Add one below, then open the schedule again.
            </Alert>
          ) : null}

          <div className={styles.fieldAccount}>
            <AccountIdentityHero
              tenantSlug={membership.tenantSlug}
              displayName={displayName}
              email={email}
              roleLabel={roleLabel}
              tenantName={membership.tenantName}
              avatarUrl={avatarUrl}
              initials={(displayName.trim().slice(0, 2) || 'Me').toUpperCase()}
            />

            <AccountDisclosure id="account-profile" title="Name" hint={displayName}>
              <AccountProfilePanel
                embedded
                tenantSlug={membership.tenantSlug}
                firstName={firstName}
                lastName={lastName}
              />
            </AccountDisclosure>

            {showOwnSchedule && memberProfile && tenantDefaults ? (
              <EmployeeAvailabilityForm
                layout="disclosure"
                tenantSlug={membership.tenantSlug}
                targetUserId={userId}
                profile={memberProfile}
                tenantDefaults={tenantDefaults}
                saveMode={hoursSaveMode}
                hoursChange={hoursChange}
              />
            ) : null}

            {showOwnSchedule ? (
              <AccountSchedulingProfile
                headless
                tenantSlug={membership.tenantSlug}
                tenantId={membership.tenantId}
                userId={userId}
                crewRow={crewRow}
                scope={scheduleScope === 'consultation' ? 'consultation' : 'full'}
                canEditLimits={canSetCrewSchedulingLimits(membership.role as TenantRole)}
                plainLanguage
              />
            ) : null}

            <AccountDisclosure id="account-security" title="Sign-in" hint="Passkey and two-factor">
              <PasskeySettingsPanel
                workspaceAllowsPasskeys={authPolicy.allowPasskeySignIn}
                countsAsSecondFactor={
                  authPolicy.mfaRequired && authPolicy.mfaAllowedMethods.includes('passkey')
                }
              />
              <MfaSettingsPanel requiredForPlaid={requiresMfaForPlaid} />
            </AccountDisclosure>

            <AccountAppearanceDisclosure />

            <AccountDisclosure
              id="account-workspace"
              title="Workspace"
              hint={`${membership.tenantName} · ${roleLabel}`}
            >
              <dl className={styles.infoList}>
                <div className={styles.infoRow}>
                  <dt className={styles.infoLabel}>Name</dt>
                  <dd className={styles.infoValue}>{membership.tenantName}</dd>
                </div>
                <div className={styles.infoRow}>
                  <dt className={styles.infoLabel}>Web address</dt>
                  <dd className={styles.infoValue}>{membership.tenantSlug}</dd>
                </div>
                <div className={styles.infoRow}>
                  <dt className={styles.infoLabel}>Your role</dt>
                  <dd className={styles.infoValue}>{roleLabel}</dd>
                </div>
              </dl>
            </AccountDisclosure>

            <AccountDisclosure id="account-session" title="Session" hint={email || 'Signed in'}>
              <div className={styles.sessionRow}>
                <p className={styles.sessionCopy}>
                  Signed in as <strong>{email || 'your account'}</strong>
                </p>
                <SignOutButton variant="settings" />
              </div>
            </AccountDisclosure>
          </div>
        </Stack>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Account"
        titleHint="Profile, appearance, schedule availability, and sign-in."
        backHref="/settings"
        backLabel="Settings"
      />

      <Stack gap={4}>
        {mfaRequiredNotice ? (
          <Alert variant="warning">
            This workspace requires{' '}
            {authPolicy.mfaAllowedMethods
              .map((method) => (method === 'totp' ? 'an authenticator app' : 'a passkey'))
              .join(' or ')}{' '}
            before you can use the rest of the app. Add one below, then open the schedule again.
          </Alert>
        ) : null}
        <nav className={styles.sectionNav} aria-label="Account sections">
          {navItems.map((item) => (
            <a key={item.href} className={styles.sectionNavLink} href={item.href}>
              {item.label}
            </a>
          ))}
        </nav>

        <AccountIdentityHero
          tenantSlug={membership.tenantSlug}
          displayName={displayName}
          email={email}
          roleLabel={roleLabel}
          tenantName={membership.tenantName}
          avatarUrl={avatarUrl}
          initials={(displayName.trim().slice(0, 2) || 'Me').toUpperCase()}
        />

        <div className={styles.detailLayout}>
          <div className={styles.accountColumn}>
            <AccountProfilePanel
              tenantSlug={membership.tenantSlug}
              firstName={firstName}
              lastName={lastName}
            />
            <AccountAppearancePanel />

            <section
              id="account-workspace"
              className={styles.panel}
              aria-labelledby="workspace-heading"
            >
              <header className={styles.panelHeader}>
                <h3 id="workspace-heading" className={styles.panelTitle}>
                  Workspace
                </h3>
                <p className={styles.panelLead}>
                  Read-only details for the workspace you are signed into.
                </p>
              </header>
              <dl className={styles.infoList}>
                <div className={styles.infoRow}>
                  <dt className={styles.infoLabel}>Name</dt>
                  <dd className={styles.infoValue}>{membership.tenantName}</dd>
                </div>
                <div className={styles.infoRow}>
                  <dt className={styles.infoLabel}>Web address</dt>
                  <dd className={styles.infoValue}>{membership.tenantSlug}</dd>
                </div>
                <div className={styles.infoRow}>
                  <dt className={styles.infoLabel}>Your role</dt>
                  <dd className={styles.infoValue}>{roleLabel}</dd>
                </div>
              </dl>
              {!isFieldEmployee ? (
                <p className={styles.panelFootnote}>
                  Billing and payments are under{' '}
                  <Link href="/billing" className={styles.inlineLink}>
                    Billing
                  </Link>
                  .
                </p>
              ) : null}
            </section>

            <section
              id="account-security"
              className={styles.panel}
              aria-labelledby="security-heading"
            >
              <header className={styles.panelHeader}>
                <h3 id="security-heading" className={styles.panelTitle}>
                  Sign-in
                </h3>
                <p className={styles.panelLead}>
                  Use a passkey on this device instead of a password, and optionally add an
                  authenticator app.
                </p>
              </header>
              <PasskeySettingsPanel
                workspaceAllowsPasskeys={authPolicy.allowPasskeySignIn}
                countsAsSecondFactor={
                  authPolicy.mfaRequired && authPolicy.mfaAllowedMethods.includes('passkey')
                }
              />
              <MfaSettingsPanel requiredForPlaid={requiresMfaForPlaid} />
            </section>

            <section
              id="account-session"
              className={styles.panel}
              aria-labelledby="session-heading"
            >
              <header className={styles.panelHeader}>
                <h3 id="session-heading" className={styles.panelTitle}>
                  Session
                </h3>
              </header>
              <div className={styles.sessionRow}>
                <p className={styles.sessionCopy}>
                  Signed in as <strong>{email || 'your account'}</strong>
                </p>
                <SignOutButton variant="settings" />
              </div>
            </section>
          </div>

          {hasSideColumn ? (
            <div className={styles.sideColumn}>
              {isOfficeRole || (showScheduleDetails && memberProfile && tenantDefaults) ? (
                <section
                  id="account-schedule"
                  className={[styles.panel, styles.sidePanel].join(' ')}
                  aria-labelledby="schedule-heading"
                >
                  {isOfficeRole ? (
                    <>
                      <header className={styles.panelHeader}>
                        <h3 id="schedule-heading" className={styles.panelTitle}>
                          Scheduling role
                        </h3>
                        <p className={styles.panelLead}>
                          Check a box to stay off that kind of visit. Check both to work in the
                          office only.
                        </p>
                      </header>
                      <OfficeScheduleEligibilityForm
                        tenantSlug={membership.tenantSlug}
                        targetUserId={userId}
                        excludeFromJobs={eligibilityRow?.exclude_from_job_schedule ?? false}
                        excludeFromConsultations={
                          eligibilityRow?.exclude_from_consultation_schedule ?? false
                        }
                      />
                    </>
                  ) : null}
                  {showScheduleDetails && memberProfile && tenantDefaults ? (
                    <>
                      <header className={styles.panelHeader}>
                        <h3 className={styles.panelTitle}>
                          {scheduleScope === 'consultation'
                            ? 'Consultation availability'
                            : 'Work availability'}
                        </h3>
                        <p className={styles.panelLead}>
                          {scheduleScope === 'consultation'
                            ? 'Hours used when assigning you to consultations.'
                            : 'Hours used when assigning you to visits.'}
                        </p>
                      </header>
                      <EmployeeAvailabilityForm
                        tenantSlug={membership.tenantSlug}
                        targetUserId={userId}
                        profile={memberProfile}
                        tenantDefaults={tenantDefaults}
                        saveMode={hoursSaveMode}
                        hoursChange={hoursChange}
                      />
                      <AccountSchedulingProfile
                        tenantSlug={membership.tenantSlug}
                        tenantId={membership.tenantId}
                        userId={userId}
                        crewRow={crewRow}
                        scope={scheduleScope === 'consultation' ? 'consultation' : 'full'}
                        canEditLimits={canSetCrewSchedulingLimits(membership.role as TenantRole)}
                      />
                    </>
                  ) : null}
                </section>
              ) : null}
            </div>
          ) : null}
        </div>

        {isOwner ? (
          <AccountDeleteWorkspacePanel
            tenantSlug={membership.tenantSlug}
            purgeStatus={purgeStatus}
          />
        ) : null}
      </Stack>
    </>
  );
}

async function AccountSchedulingProfile({
  tenantSlug,
  tenantId,
  userId,
  crewRow,
  scope,
  canEditLimits,
  headless = false,
  plainLanguage = false,
}: {
  tenantSlug: string;
  tenantId: string;
  userId: string;
  crewRow: Parameters<typeof crewSchedulingProfileFromRow>[0];
  scope: 'full' | 'consultation';
  canEditLimits: boolean;
  headless?: boolean;
  plainLanguage?: boolean;
}) {
  const admin = createAdminClient();
  const [{ data: zones }, { data: teammates }] = await Promise.all([
    admin
      .from('tenant_service_zones')
      .select('id, name')
      .eq('tenant_id', tenantId)
      .eq('is_active', true)
      .order('name'),
    admin
      .from('tenant_memberships')
      .select('user_id')
      .eq('tenant_id', tenantId)
      .eq('is_active', true),
  ]);
  const partnerIds = (teammates ?? [])
    .map((member) => member.user_id)
    .filter((id) => id !== userId);
  const { data: partnerProfiles } =
    partnerIds.length > 0
      ? await admin.from('user_profiles').select('user_id, display_name').in('user_id', partnerIds)
      : { data: [] };

  return (
    <>
      {headless ? null : (
        <header className={styles.panelHeader}>
          <h3 className={styles.panelTitle}>Scheduling profile</h3>
          <p className={styles.panelLead}>
            {scope === 'consultation'
              ? 'Travel, language, and experience used when the schedule suggests you for a consultation.'
              : 'Skills, limits, and home base used when the schedule suggests you for a job.'}
          </p>
        </header>
      )}
      <EmployeeSchedulingProfileForm
        tenantSlug={tenantSlug}
        targetUserId={userId}
        profile={crewSchedulingProfileFromRow(crewRow)}
        scope={scope}
        homeGeocode={{
          reason: crewRow?.home_geocode_reason ?? null,
          latitude: crewRow?.home_latitude ?? null,
          longitude: crewRow?.home_longitude ?? null,
          accuracy: crewRow?.home_geocode_accuracy ?? null,
        }}
        canEditLimits={canEditLimits}
        plainLanguage={plainLanguage}
        allowedPropertyKinds={
          capabilitiesForSegment(await loadTenantServiceSegment(admin, tenantId)).propertyKinds
        }
        zones={(zones ?? []).map((zone) => ({ id: zone.id, label: zone.name }))}
        partners={partnerIds.map((id) => ({
          id,
          label:
            partnerProfiles?.find((profile) => profile.user_id === id)?.display_name?.trim() ||
            'Team member',
        }))}
      />
    </>
  );
}
