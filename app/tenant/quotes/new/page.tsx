import Link from 'next/link';
import { PageHeader } from '@/components/portal/PageHeader';
import { Stack } from '@/components/layout/Stack';
import { createTenantPortalDbClient } from '@/lib/supabase/server';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import type { Tables } from '@/lib/supabase/database.types';
import { formatCustomerDisplayName } from '@/lib/tenant/customerIdentityName';
import { formatPropertyAddressLine } from '@/lib/tenant/formatPropertyAddress';
import { loadJobTypeCatalog } from '@/lib/tenant/jobTypeCatalog';
import { loadJobTypeQuotePrices } from '@/lib/tenant/serviceImport/loadQuotePrices';
import { loadTenantOperationalSettings } from '@/lib/tenant/loadTenantOperationalSettings';
import { isTenantAutoScheduleEnabled } from '@/lib/tenant/operationalSettings';
import { createAdminClient } from '@/lib/supabase/server';
import {
  loadConsultationQuotePrefill,
  loadQuoteConsultationPromptsByCustomer,
  loadRequireConsultationBeforeQuote,
} from '@/lib/tenant/customerConsultation';
import { loadQuotePickerEligibleCustomerIds } from '@/lib/tenant/quoteCustomerPicker';
import {
  findMatchingCustomerProperty,
  findTenantCustomerByEmail,
  listTenantCustomerEmailIndex,
} from '@/lib/tenant/matchTenantCustomerByEmail';
import {
  formatHomeSizeLine,
  parseBookingLeadMessage,
  splitLeadName,
} from '@/lib/booking/bookingRequestDetails';
import { QuoteCreateWizard } from '../QuoteCreateWizard';
import { loadTenantServiceSegment } from '@/lib/tenant/loadTenantServiceSegment';
import {
  hasPermission,
  resolveMembershipPermissions,
} from '@/lib/tenant/resolveMembershipPermissions';
import type { CustomerPropertyGroup } from '../quoteFormTypes';
import styles from '../quotes.module.scss';

export const dynamic = 'force-dynamic';

type CustomerPickRow = {
  id: string;
  customer_identities: {
    first_name: string | null;
    last_name: string | null;
    full_name: string | null;
  } | null;
};

type PropertyPickRow = Pick<
  Tables<'tenant_customer_properties'>,
  | 'id'
  | 'customer_id'
  | 'label'
  | 'address_line1'
  | 'address_line2'
  | 'city'
  | 'state'
  | 'postal_code'
  | 'is_primary'
  | 'required_crew_size'
  | 'property_kind'
>;

function propertyOptionLabel(p: PropertyPickRow): string {
  const line = formatPropertyAddressLine(p);
  const base = p.label?.trim() || line || 'Location';
  return p.is_primary ? `${base} (primary)` : base;
}

function buildCustomerPropertyGroups(rows: PropertyPickRow[]): CustomerPropertyGroup[] {
  const map = new Map<
    string,
    {
      id: string;
      label: string;
      storedLabel: string;
      requiredCrewSize: number;
      propertyKind: PropertyPickRow['property_kind'];
    }[]
  >();
  for (const p of rows) {
    const list = map.get(p.customer_id) ?? [];
    list.push({
      id: p.id,
      label: propertyOptionLabel(p),
      storedLabel: p.label?.trim() || '',
      requiredCrewSize: p.required_crew_size,
      propertyKind: p.property_kind,
    });
    map.set(p.customer_id, list);
  }
  return Array.from(map.entries()).map(([customerId, options]) => ({ customerId, options }));
}

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function TenantQuoteNewPage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const requestedCustomerId = firstParam(sp.customer_id)?.trim() ?? '';
  const requestedPropertyId = firstParam(sp.property_id)?.trim() ?? '';
  const requestedLeadId = firstParam(sp.lead)?.trim() ?? '';
  const leadIdOk =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      requestedLeadId,
    );

  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug ?? '', '/quotes/new');

  const supabase = createTenantPortalDbClient();
  const admin = createAdminClient();

  const [customersRes, propertiesRes, eligibleCustomers] = await Promise.all([
    supabase
      .from('customers')
      .select(
        `
        id,
        customer_identities (
          first_name,
          last_name,
          full_name
        )
      `,
      )
      .eq('tenant_id', membership.tenantId)
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .overrideTypes<CustomerPickRow[], { merge: false }>(),
    supabase
      .from('tenant_customer_properties')
      .select(
        'id, customer_id, label, property_kind, address_line1, address_line2, city, state, postal_code, is_primary, required_crew_size',
      )
      .eq('tenant_id', membership.tenantId)
      .order('is_primary', { ascending: false })
      .overrideTypes<PropertyPickRow[], { merge: false }>(),
    loadQuotePickerEligibleCustomerIds(admin, membership.tenantId),
  ]);

  const eligibleIds = eligibleCustomers.ids;
  const customerRows = (customersRes.data ?? []).filter((row) => eligibleIds.has(row.id));
  const propertyRows = (propertiesRes.data ?? []).filter((row) => eligibleIds.has(row.customer_id));
  const defaultCustomerId = eligibleIds.has(requestedCustomerId) ? requestedCustomerId : '';
  const defaultPropertyId = defaultCustomerId ? requestedPropertyId : '';

  const leadRow = leadIdOk
    ? (
        await admin
          .from('tenant_marketing_leads')
          .select(
            'id, name, email, phone, message, service_address_line1, service_city, service_state, service_postal_code, service_interest, preferred_time_window, status',
          )
          .eq('id', requestedLeadId)
          .eq('tenant_id', membership.tenantId)
          .maybeSingle()
      ).data
    : null;
  const parsedLead = leadRow ? parseBookingLeadMessage(leadRow.message) : null;
  const leadName = leadRow ? splitLeadName(leadRow.name) : null;
  const leadEmailMatch = leadRow?.email
    ? await findTenantCustomerByEmail(admin, membership.tenantId, leadRow.email)
    : null;
  const leadCustomerId =
    leadEmailMatch && eligibleIds.has(leadEmailMatch.customerId) ? leadEmailMatch.customerId : '';
  const leadPropertyId =
    leadCustomerId && leadRow
      ? await findMatchingCustomerProperty(admin, membership.tenantId, leadCustomerId, {
          line1: leadRow.service_address_line1,
          city: leadRow.service_city,
          state: leadRow.service_state,
          postalCode: leadRow.service_postal_code,
        })
      : null;
  const resolvedCustomerId = defaultCustomerId || leadCustomerId;
  const resolvedPropertyId = defaultPropertyId || leadPropertyId || '';

  const customerOptions = customerRows.map((r) => ({
    id: r.id,
    label: r.customer_identities ? formatCustomerDisplayName(r.customer_identities) : 'Unnamed',
  }));

  const consultationPrefill = resolvedCustomerId
    ? await loadConsultationQuotePrefill(
        admin,
        membership.tenantId,
        resolvedCustomerId,
        resolvedPropertyId || null,
      )
    : null;
  const [
    jobTypeCatalog,
    jobTypePrices,
    ops,
    consultationByCustomerId,
    serviceSegment,
    emailIndex,
    requireConsultation,
  ] = await Promise.all([
    loadJobTypeCatalog(admin, membership.tenantId, { activeOnly: true }),
    loadJobTypeQuotePrices(admin, membership.tenantId).catch(() => ({})),
    loadTenantOperationalSettings(admin, membership.tenantId),
    loadQuoteConsultationPromptsByCustomer(
      admin,
      membership.tenantId,
      customerRows.map((row) => row.id),
    ),
    loadTenantServiceSegment(admin, membership.tenantId),
    listTenantCustomerEmailIndex(admin, membership.tenantId),
    loadRequireConsultationBeforeQuote(admin, membership.tenantId),
  ]);
  const autoScheduleEnabled = isTenantAutoScheduleEnabled(ops.acceptedQuoteScheduleMode);
  const customerPropertyGroups = buildCustomerPropertyGroups(propertyRows);
  const permissions = await resolveMembershipPermissions(admin, membership);
  const canManageSchedule = hasPermission(permissions, 'schedule.manage');

  return (
    <>
      <PageHeader
        title="New quote"
        description="Step through customer, property, scope, and pricing — then save a draft or send to the customer."
        breadcrumbs={[{ label: 'Quotes', href: '/quotes' }, { label: 'New quote' }]}
        actions={
          <Link href="/quotes" className={styles.backLink}>
            ← All quotes
          </Link>
        }
      />

      <Stack gap={6}>
        {eligibleCustomers.error ? (
          <p className={styles.error} role="alert">
            The customer list could not be loaded. Try again in a moment.
          </p>
        ) : null}
        <QuoteCreateWizard
          tenantSlug={membership.tenantSlug}
          customerOptions={customerOptions}
          customerPropertyGroups={customerPropertyGroups}
          jobTypeCatalog={jobTypeCatalog}
          jobTypePrices={jobTypePrices}
          autoScheduleEnabled={autoScheduleEnabled}
          consultationByCustomerId={consultationByCustomerId}
          serviceSegment={serviceSegment}
          requireConsultationBeforeQuote={requireConsultation}
          existingCustomerEmails={emailIndex}
          canManageSchedule={canManageSchedule}
          defaults={{
            customerId: resolvedCustomerId,
            propertyId: resolvedPropertyId,
            consultationPrefill,
            leadId: leadRow?.id,
            customerSource: resolvedCustomerId ? 'existing' : leadRow ? 'new' : 'existing',
            title: leadRow
              ? `${leadRow.service_interest?.trim() || 'Quote request'} — ${leadRow.name}`
              : undefined,
            inlineFirstName: leadName?.firstName,
            inlineLastName: leadName?.lastName,
            inlineEmail: leadRow?.email ?? undefined,
            inlinePhone: leadRow?.phone ?? undefined,
            inlineAddress: leadRow?.service_address_line1 ?? undefined,
            inlineCity: leadRow?.service_city ?? undefined,
            inlineState: leadRow?.service_state ?? undefined,
            inlinePostal: leadRow?.service_postal_code ?? undefined,
            officeNotes: [
              parsedLead?.customerNote,
              leadRow?.service_interest ? `Service: ${leadRow.service_interest}` : null,
              parsedLead?.preferredDate ? `Preferred date: ${parsedLead.preferredDate}` : null,
              leadRow?.preferred_time_window
                ? `Preferred time: ${leadRow.preferred_time_window}`
                : null,
              parsedLead ? formatHomeSizeLine(parsedLead.homeSize) : null,
            ]
              .filter(Boolean)
              .join('\n'),
            bedrooms: parsedLead?.homeSize.bedrooms ?? undefined,
            bathrooms: parsedLead?.homeSize.bathrooms ?? undefined,
            sqft: parsedLead?.homeSize.sqft ?? undefined,
            leadServiceInterest:
              leadRow?.service_interest ?? parsedLead?.serviceInterest ?? undefined,
          }}
        />
      </Stack>
    </>
  );
}
