import { Stack } from '@/components/layout/Stack';
import { PageHeader } from '@/components/portal/PageHeader';
import {
  ADDRESS_GEOCODE_METADATA_COLUMNS,
  errorMissesAnyColumn,
  selectWithoutColumns,
} from '@/lib/geo/geocodeMetadata';
import { geocodeNotice } from '@/lib/geo/geocodeStatus';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { createTenantPortalDbClient } from '@/lib/supabase/server';
import { canManageTeamInvitesAndRoles } from '@/lib/tenant/employeePermissions';
import {
  summarizeWorkDaySchedule,
  tenantBusinessSnapshotFromRow,
} from '@/lib/tenant/tenantBusinessSettings';
import { BusinessAddressForm } from './BusinessAddressForm';
import { BusinessProfileForm } from './BusinessProfileForm';
import { BrandingForm } from './BrandingForm';
import { WorkWeekForm } from './WorkWeekForm';
import { ServiceSegmentForm } from './ServiceSegmentForm';
import { loadTenantServiceSegment } from '@/lib/tenant/loadTenantServiceSegment';
import layoutStyles from './business-settings.module.scss';
import formStyles from '../settings.module.scss';

export const dynamic = 'force-dynamic';

export default async function TenantBusinessSettingsPage() {
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug, '/settings/business');
  const canEdit = canManageTeamInvitesAndRoles(membership.role);

  const supabase = createTenantPortalDbClient();
  const businessSelect = `
      name,
      timezone,
      business_email,
      business_phone,
      customer_review_url,
      brand_color,
      logo_url,
      address_line1,
      city,
      state,
      postal_code,
      country,
      latitude,
      longitude,
      geocode_reason,
      geocode_status,
      geocode_source,
      geocode_accuracy,
      geocoded_at,
      work_week_days,
      work_day_start,
      work_day_end,
      work_day_hours
    `;
  let tenantLoaded = await supabase
    .from('tenants')
    .select(businessSelect)
    .eq('id', membership.tenantId)
    .maybeSingle();
  if (
    tenantLoaded.error &&
    errorMissesAnyColumn(tenantLoaded.error, ADDRESS_GEOCODE_METADATA_COLUMNS)
  ) {
    tenantLoaded = await supabase
      .from('tenants')
      .select(selectWithoutColumns(businessSelect, ADDRESS_GEOCODE_METADATA_COLUMNS))
      .eq('id', membership.tenantId)
      .maybeSingle();
  }
  const tenantRow = tenantLoaded.data
    ? {
        ...tenantLoaded.data,
        geocode_status:
          'geocode_status' in tenantLoaded.data ? tenantLoaded.data.geocode_status : null,
        geocode_source:
          'geocode_source' in tenantLoaded.data ? tenantLoaded.data.geocode_source : null,
        geocode_accuracy:
          'geocode_accuracy' in tenantLoaded.data ? tenantLoaded.data.geocode_accuracy : null,
        geocoded_at: 'geocoded_at' in tenantLoaded.data ? tenantLoaded.data.geocoded_at : null,
      }
    : null;
  const error = tenantLoaded.error;

  if (error || !tenantRow) {
    return (
      <>
        <PageHeader
          title="Business settings"
          titleHint="Your company profile, branding, hours, and address."
          backHref="/settings"
          backLabel="Settings"
        />
        <p className={formStyles.formError} role="alert">
          Could not load business settings{error ? ` (${error.message})` : ''}.
        </p>
      </>
    );
  }

  const snapshot = tenantBusinessSnapshotFromRow(tenantRow);
  const serviceSegment = await loadTenantServiceSegment(supabase, membership.tenantId);
  const workDayLabels = summarizeWorkDaySchedule(snapshot.workDays);
  const addressSummary = [snapshot.city, snapshot.state].filter(Boolean).join(', ');

  return (
    <>
      <PageHeader
        title="Business settings"
        titleHint="Your company profile, branding, hours, and address."
        backHref="/settings"
        backLabel="Settings"
      />

      <Stack gap={6}>
        <div className={layoutStyles.stack}>
          {!canEdit ? (
            <p className={layoutStyles.readOnlyNotice} role="status">
              You can view business settings here. Only owners and admins can make changes.
            </p>
          ) : null}

          <header className={layoutStyles.hero}>
            <h2 className={layoutStyles.heroTitle}>How your business appears</h2>
            <p className={layoutStyles.heroLead}>
              These details show up on quotes, invoices, and customer emails. Set them once and
              update them whenever your business info changes.
            </p>
            <div className={layoutStyles.heroMeta}>
              <span className={layoutStyles.metaChip}>{snapshot.name}</span>
              <span className={layoutStyles.metaChip}>{workDayLabels || 'No work days set'}</span>
              {snapshot.logoUrl ? (
                <span className={layoutStyles.metaChip}>Logo uploaded</span>
              ) : (
                <span className={layoutStyles.metaChip}>No logo yet</span>
              )}
              {addressSummary ? (
                <span className={layoutStyles.metaChip}>{addressSummary}</span>
              ) : null}
            </div>
          </header>

          <div className={layoutStyles.shell}>
            <nav className={layoutStyles.nav} aria-label="Business settings sections">
              <a className={layoutStyles.navLink} href="#business-services">
                Services
              </a>
              <a className={layoutStyles.navLink} href="#business-profile">
                Profile
              </a>
              <a className={layoutStyles.navLink} href="#business-branding">
                Branding
              </a>
              <a className={layoutStyles.navLink} href="#business-hours">
                Hours
              </a>
              <a className={layoutStyles.navLink} href="#business-address">
                Address
              </a>
            </nav>

            <div className={layoutStyles.main}>
              <section
                className={layoutStyles.settingsSection}
                id="business-services"
                aria-labelledby="business-services-heading"
              >
                <header className={layoutStyles.sectionHeader}>
                  <h3 id="business-services-heading" className={layoutStyles.sectionTitle}>
                    Residential, commercial, or both
                  </h3>
                  <p className={layoutStyles.sectionLead}>
                    This chooses which property types, quote tools, booking options, and schedule
                    presets your team sees. Existing locations stay on file if you narrow it later.
                  </p>
                </header>
                <ServiceSegmentForm
                  tenantSlug={membership.tenantSlug}
                  serviceSegment={serviceSegment}
                  readOnly={!canEdit}
                />
              </section>

              <section
                className={layoutStyles.settingsSection}
                id="business-profile"
                aria-labelledby="business-profile-heading"
              >
                <header className={layoutStyles.sectionHeader}>
                  <h3 id="business-profile-heading" className={layoutStyles.sectionTitle}>
                    Business profile
                  </h3>
                  <p className={layoutStyles.sectionLead}>
                    Name, contact info, and timezone used for scheduling and reports.
                  </p>
                </header>
                <BusinessProfileForm
                  tenantSlug={membership.tenantSlug}
                  snapshot={snapshot}
                  readOnly={!canEdit}
                />
              </section>

              <section
                className={layoutStyles.settingsSection}
                id="business-branding"
                aria-labelledby="business-branding-heading"
              >
                <header className={layoutStyles.sectionHeader}>
                  <h3 id="business-branding-heading" className={layoutStyles.sectionTitle}>
                    Branding
                  </h3>
                  <p className={layoutStyles.sectionLead}>
                    Your logo and brand color on customer-facing pages and PDFs.
                  </p>
                </header>
                <BrandingForm
                  tenantSlug={membership.tenantSlug}
                  snapshot={snapshot}
                  readOnly={!canEdit}
                />
              </section>

              <section
                className={layoutStyles.settingsSection}
                id="business-hours"
                aria-labelledby="business-hours-heading"
              >
                <header className={layoutStyles.sectionHeader}>
                  <h3 id="business-hours-heading" className={layoutStyles.sectionTitle}>
                    Hours of operation
                  </h3>
                  <p className={layoutStyles.sectionLead}>
                    Open days and the hours for each day. Scheduling uses these hours when it looks
                    for the next available visit.
                  </p>
                </header>
                <WorkWeekForm
                  tenantSlug={membership.tenantSlug}
                  snapshot={snapshot}
                  readOnly={!canEdit}
                />
              </section>

              <section
                className={layoutStyles.settingsSection}
                id="business-address"
                aria-labelledby="business-address-heading"
              >
                <header className={layoutStyles.sectionHeader}>
                  <h3 id="business-address-heading" className={layoutStyles.sectionTitle}>
                    Business address
                  </h3>
                  <p className={layoutStyles.sectionLead}>
                    Your main business location — used on documents and tax summaries when
                    applicable.
                  </p>
                </header>
                <BusinessAddressForm
                  tenantSlug={membership.tenantSlug}
                  snapshot={snapshot}
                  readOnly={!canEdit}
                  geocodeMessage={
                    geocodeNotice({
                      reason: tenantRow.geocode_reason,
                      latitude: tenantRow.latitude,
                      longitude: tenantRow.longitude,
                      accuracy: tenantRow.geocode_accuracy,
                      addressParts: [
                        tenantRow.address_line1,
                        tenantRow.city,
                        tenantRow.state,
                        tenantRow.postal_code,
                      ],
                    }).note
                  }
                />
              </section>
            </div>
          </div>
        </div>
      </Stack>
    </>
  );
}
