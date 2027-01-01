import Link from 'next/link';
import { notFound } from 'next/navigation';
import { FileText } from 'lucide-react';
import { PageHeader } from '@/components/portal/PageHeader';
import { Card } from '@/components/ui/Card';
import { Stack } from '@/components/layout/Stack';
import { Button } from '@/components/ui/Button';
import { KeyValueList } from '@/components/ui/KeyValueList';
import { createTenantPortalDbClient, createAdminClient } from '@/lib/supabase/server';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import type { Tables } from '@/lib/supabase/database.types';
import type { QuoteDetailEmbedRow } from '@/lib/tenant/quoteEmbedTypes';
import { formatPropertyAddressLine } from '@/lib/tenant/formatPropertyAddress';
import { formatCustomerDisplayName } from '@/lib/tenant/customerIdentityName';
import { formatQuoteMoney, formatQuoteLineDiscountShort } from '@/lib/tenant/quoteMoney';
import { QUOTE_STATUS_LABEL, type QuoteStatus } from '@/lib/tenant/quoteLabels';
import { QUOTE_LINE_FREQUENCY_LABEL } from '@/lib/tenant/quoteLineFrequency';
import { effectiveLineSubtotalCents } from '@/lib/tenant/quoteTotals';
import { resolveAutoScheduleVisitCount } from '@/lib/tenant/quoteLineAutoSchedule';
import { loadJobTypeCatalog } from '@/lib/tenant/jobTypeCatalog';
import { loadTenantOperationalSettings } from '@/lib/tenant/loadTenantOperationalSettings';
import { loadTenantServiceSegment } from '@/lib/tenant/loadTenantServiceSegment';
import { capabilitiesForSegment } from '@/lib/tenant/serviceSegment';
import { breakdownFromStoredSqftBid } from '@/lib/tenant/sqftBid';
import { SqftBidBreakdownView } from '@/components/tenant/SqftBidBreakdown';
import { PropertyKindBadge } from '@/components/tenant/PropertyKindBadge';
import { isTenantAutoScheduleEnabled } from '@/lib/tenant/operationalSettings';
import type { CustomerPropertyKind } from '@/lib/tenant/propertyKindLabels';
import { CustomerConsultationBanner } from '@/app/tenant/customers/CustomerConsultationBanner';
import { resolveCustomerConsultationStatus } from '@/lib/tenant/customerConsultation';
import { QuoteEditForm } from '../QuoteEditForm';
import { QuoteDeliveryActions } from '../QuoteDeliveryActions';
import {
  hasPermission,
  resolveMembershipPermissions,
} from '@/lib/tenant/resolveMembershipPermissions';
import { QuoteAmendmentForm } from '../QuoteAmendmentForm';
import { QuoteAutoScheduleBanner } from '../QuoteAutoScheduleBanner';
import { QuotePipelineLiveSync } from '../QuotePipelineLiveSync';
import type { CustomerPropertyGroup } from '../QuoteCreateForm';
import {
  parseQuotePropertySnapshot,
  parseQuoteScopeSnapshot,
  quoteSaveNotice,
} from '@/lib/tenant/quoteStructuredFields';
import {
  absorbLegacyQuoteAccessCodes,
  loadPropertyAccessCodes,
  propertyAccessCodeReadError,
} from '@/lib/security/propertyAccessCodeCrypto';
import {
  emptyPropertyAccessCodes,
  formatPropertyAccessCodes,
} from '@/lib/tenant/propertyAccessCodes';
import { quoteHeaderPricingDefaultsFromQuote } from '@/lib/tenant/quoteHeaderPricingDefaults';
import { formatDateTimeInTimeZone } from '@/lib/datetime/formatInTimeZone';
import { customerPortalUrlForTenant } from '@/lib/portal/customerPortalOrigin';
import { QuoteCopyCustomerLink } from '../QuoteCopyCustomerLink';
import { QuoteOfficeActions } from '../QuoteOfficeActions';
import {
  quoteDurationMinutes,
  quoteSchedulePrefillSearch,
} from '@/lib/tenant/quoteSchedulePrefill';
import { isOfficeRecordedQuoteAcceptance } from '@/lib/tenant/officeQuoteAcceptance';
import { findCatalogEntry } from '@/lib/tenant/jobTypeCatalog';
import styles from '../quotes.module.scss';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
  | 'property_kind'
  | 'sqft'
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
      propertyKind: PropertyPickRow['property_kind'];
      sqft: number | null;
    }[]
  >();
  for (const p of rows) {
    const list = map.get(p.customer_id) ?? [];
    list.push({
      id: p.id,
      label: propertyOptionLabel(p),
      storedLabel: p.label?.trim() || '',
      propertyKind: p.property_kind,
      sqft: p.sqft,
    });
    map.set(p.customer_id, list);
  }
  return Array.from(map.entries()).map(([customerId, options]) => ({ customerId, options }));
}

function toDateInputValue(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

function countSnapshotLines(payload: unknown): number {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return 0;
  const li = (payload as { line_items?: unknown }).line_items;
  return Array.isArray(li) ? li.length : 0;
}

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstParam(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

export default async function TenantQuoteDetailPage({ params, searchParams }: PageProps) {
  const { id: rawId } = await params;
  const notice = quoteSaveNotice(firstParam((await searchParams).notice));
  const id = rawId.trim();
  if (!UUID_RE.test(id)) {
    notFound();
  }

  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug ?? '', `/quotes/${id}`);

  const supabase = createTenantPortalDbClient();

  const quoteRes = await supabase
    .from('tenant_quotes')
    .select(
      `
        *,
        tenant_customer_properties (
          label,
          address_line1,
          address_line2,
          city,
          state,
          postal_code
        ),
        tenant_quote_line_items (
          id,
          sort_order,
          service_label,
          display_title,
          frequency,
          frequency_detail,
          amount_cents,
          line_discount_kind,
          line_discount_value,
          pricing_method,
          estimated_hours,
          auto_schedule_on_accept,
          auto_schedule_visit_count,
          service_template_id,
          sqft_rate_cents,
          billable_sqft,
          bid_visits,
          bid_period,
          production_sqft_per_hour
        )
      `,
    )
    .eq('id', id)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle()
    .overrideTypes<QuoteDetailEmbedRow, { merge: false }>();

  const row = quoteRes.data;
  if (quoteRes.error || !row) {
    notFound();
  }

  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  const canManageQuotes = hasPermission(permissions, 'quotes.manage');
  const canManageSchedule = hasPermission(permissions, 'schedule.manage');
  const quotePropertyKind = (row.job_type as CustomerPropertyKind | null) ?? null;
  const [jobTypeCatalog, ops, serviceSegment] = await Promise.all([
    loadJobTypeCatalog(admin, membership.tenantId, { activeOnly: true }),
    loadTenantOperationalSettings(admin, membership.tenantId),
    loadTenantServiceSegment(admin, membership.tenantId),
  ]);
  const autoScheduleEnabled = isTenantAutoScheduleEnabled(ops.acceptedQuoteScheduleMode);

  const consultation =
    row.customer_id && !row.is_locked && row.status !== 'accepted' && row.status !== 'expired'
      ? await resolveCustomerConsultationStatus(admin, membership.tenantId, row.customer_id)
      : null;

  const { data: tenantTzRow } = await admin
    .from('tenants')
    .select('timezone')
    .eq('id', membership.tenantId)
    .maybeSingle();
  const tenantTimezone = tenantTzRow?.timezone?.trim() || 'America/New_York';
  const customerQuoteUrl =
    row.status === 'sent' || row.status === 'accepted'
      ? await customerPortalUrlForTenant(admin, membership.tenantId, `/quotes/${row.id}`)
      : null;

  const [customersRes, propertiesRes, snapRes, eSignRes, versionsRes, visitsRes] =
    await Promise.all([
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
          'id, customer_id, label, property_kind, sqft, address_line1, address_line2, city, state, postal_code, is_primary',
        )
        .eq('tenant_id', membership.tenantId)
        .order('is_primary', { ascending: false })
        .overrideTypes<PropertyPickRow[], { merge: false }>(),
      supabase
        .from('tenant_quote_acceptance_snapshots')
        .select('captured_at, payload')
        .eq('quote_id', id)
        .maybeSingle(),
      supabase
        .from('tenant_quote_acceptance_e_signatures')
        .select(
          'signature_kind, typed_full_name, drawn_png_base64, client_ip, user_agent, created_at',
        )
        .eq('quote_id', id)
        .maybeSingle(),
      supabase
        .from('tenant_quotes')
        .select('id, version_number, title, status, created_at')
        .eq('quote_group_id', row.quote_group_id)
        .eq('tenant_id', membership.tenantId)
        .order('version_number', { ascending: true }),
      supabase
        .from('tenant_scheduled_visits')
        .select('id', { count: 'exact', head: true })
        .eq('quote_id', id)
        .eq('tenant_id', membership.tenantId),
    ]);

  const customerRows = customersRes.data ?? [];
  const propertyRows = propertiesRes.data ?? [];

  const customerOptions = customerRows.map((r) => ({
    id: r.id,
    label: r.customer_identities ? formatCustomerDisplayName(r.customer_identities) : 'Unnamed',
  }));

  const customerPropertyGroups = buildCustomerPropertyGroups(propertyRows);

  const siteLine = row.tenant_customer_properties
    ? formatPropertyAddressLine(row.tenant_customer_properties)
    : '';

  const quoteLineItems = [...(row.tenant_quote_line_items ?? [])].sort(
    (a, b) => a.sort_order - b.sort_order,
  );

  const flaggedAutoScheduleLines = quoteLineItems.filter((line) => line.auto_schedule_on_accept);
  const expectedAutoScheduleVisitCount = flaggedAutoScheduleLines.reduce(
    (sum, line) =>
      sum + resolveAutoScheduleVisitCount(line.frequency, line.auto_schedule_visit_count),
    0,
  );
  const scheduledVisitCount = visitsRes.count ?? 0;
  const showAutoScheduleRetryBanner =
    autoScheduleEnabled &&
    row.status === 'accepted' &&
    flaggedAutoScheduleLines.length > 0 &&
    scheduledVisitCount === 0;

  const acceptanceSnapshot = snapRes.data;
  const eSign = eSignRes.data;
  const versionRows = versionsRes.data ?? [];

  const scopeSnapshot = parseQuoteScopeSnapshot(row.scope_snapshot);
  await absorbLegacyQuoteAccessCodes(
    admin,
    membership.tenantId,
    row.property_id,
    row.id,
    row.property_snapshot,
  );
  const loadedAccessCodes = row.property_id
    ? await loadPropertyAccessCodes(admin, membership.tenantId, row.property_id)
    : { codes: emptyPropertyAccessCodes(), unreadable: false };
  const officeAccessCodes = loadedAccessCodes.unreadable
    ? propertyAccessCodeReadError()
    : formatPropertyAccessCodes(loadedAccessCodes.codes);

  const summaryItems = [
    { key: 'Quote ID', value: row.id },
    ...(quotePropertyKind && capabilitiesForSegment(serviceSegment).offersBoth
      ? [{ key: 'Property type', value: <PropertyKindBadge kind={quotePropertyKind} /> }]
      : []),
    { key: 'Version', value: String(row.version_number) },
    {
      key: 'Created',
      value: formatDateTimeInTimeZone(row.created_at, tenantTimezone, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }),
    },
    ...(row.accepted_at
      ? [
          {
            key: 'Accepted at',
            value: formatDateTimeInTimeZone(row.accepted_at, tenantTimezone, {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
            }),
          },
        ]
      : []),
    ...(row.version_reason ? [{ key: 'Reason for this version', value: row.version_reason }] : []),
    ...(row.superseded_by_quote_id
      ? [
          {
            key: 'Superseded by',
            value: (
              <Link href={`/quotes/${row.superseded_by_quote_id}`} className={styles.inlineLink}>
                Newer version →
              </Link>
            ),
          },
        ]
      : []),
    {
      key: 'Valid until',
      value: row.valid_until ? new Date(row.valid_until).toLocaleDateString() : '—',
    },
    {
      key: 'Service location',
      value: siteLine || '—',
    },
    {
      key: 'Crew size',
      value: String(row.required_crew_size),
    },
    ...(scopeSnapshot.inclusions.length > 0
      ? [{ key: 'Scope items', value: String(scopeSnapshot.inclusions.length) }]
      : []),
    ...(officeAccessCodes
      ? [
          {
            key: 'Entry codes (property)',
            value: <span style={{ whiteSpace: 'pre-line' }}>{officeAccessCodes}</span>,
          },
        ]
      : []),
    ...(row.internal_notes ? [{ key: 'Office notes', value: row.internal_notes }] : []),
  ];

  const canCreateAmendment =
    row.is_locked && row.status === 'accepted' && !row.superseded_by_quote_id;

  const showWorkflowActions = row.status === 'accepted' && !row.superseded_by_quote_id;
  const catalogMatch = findCatalogEntry(jobTypeCatalog, {
    serviceTemplateId: quoteLineItems[0]?.service_template_id ?? null,
    serviceLabel: quoteLineItems[0]?.service_label ?? null,
    propertyKind: quotePropertyKind,
  });
  const schedulePrefill = quoteSchedulePrefillSearch({
    customerId: row.customer_id,
    propertyId: row.property_id,
    quoteId: row.id,
    title: row.title,
    amountCents: row.amount_cents,
    jobTypeLabel: catalogMatch?.service_label ?? quoteLineItems[0]?.service_label ?? null,
    durationMinutes: quoteDurationMinutes(quoteLineItems),
  });
  const invoicePrefill = new URLSearchParams({
    customer_id: row.customer_id ?? '',
    quote_id: row.id,
    title: row.title,
    amount_dollars: ((row.amount_cents ?? 0) / 100).toFixed(2),
    notes: `From quote ${row.id.slice(0, 8)}`,
  });
  if (row.property_id) {
    invoicePrefill.set('property_id', row.property_id);
  }

  return (
    <>
      <QuotePipelineLiveSync tenantId={membership.tenantId} quoteId={row.id} />
      {notice ? (
        <p className={styles.error} role="status">
          {notice}
        </p>
      ) : null}
      <PageHeader
        title={row.title}
        description={`${QUOTE_STATUS_LABEL[row.status]} · ${formatQuoteMoney(row.amount_cents, row.currency)} · Version ${row.version_number}${
          'imported_quote_id' in row && row.imported_quote_id
            ? ` · Quote ${row.imported_quote_id}${'imported_source' in row && row.imported_source ? ` · ${row.imported_source}` : ''}`
            : ''
        }`}
        actions={
          <div className={styles.quoteHeaderActions}>
            {canManageQuotes ? (
              <QuoteDeliveryActions
                tenantSlug={membership.tenantSlug}
                quoteId={row.id}
                status={row.status}
                isLocked={row.is_locked}
                supersededByQuoteId={row.superseded_by_quote_id}
                returnToBoardOnSuccess
              />
            ) : null}
            {customerQuoteUrl ? <QuoteCopyCustomerLink url={customerQuoteUrl} /> : null}
            {!row.superseded_by_quote_id ? (
              <QuoteOfficeActions
                tenantSlug={membership.tenantSlug}
                quoteId={row.id}
                status={row.status}
                scheduleHref={`/schedule/new?${schedulePrefill}`}
                canManageQuotes={canManageQuotes}
                canManageSchedule={canManageSchedule}
              />
            ) : null}
            {showWorkflowActions ? (
              <>
                <Button
                  as="a"
                  href={`/billing/invoices/new?${invoicePrefill.toString()}`}
                  variant="secondary"
                  iconLeft={<FileText size={16} />}
                >
                  Create invoice
                </Button>
              </>
            ) : null}
            {row.customer_id ? (
              <Button as="a" href={`/customers/${row.customer_id}`} variant="secondary">
                View customer
              </Button>
            ) : null}
            <Link href="/quotes" className={styles.backLink}>
              ← All quotes
            </Link>
          </div>
        }
      />

      <Stack gap={6}>
        {showAutoScheduleRetryBanner && membership.tenantSlug ? (
          <QuoteAutoScheduleBanner
            tenantSlug={membership.tenantSlug}
            quoteId={row.id}
            flaggedLineCount={flaggedAutoScheduleLines.length}
            expectedVisitCount={expectedAutoScheduleVisitCount}
          />
        ) : null}

        {consultation && row.customer_id ? (
          <CustomerConsultationBanner
            status={consultation.status}
            customerId={row.customer_id}
            primaryPropertyId={row.property_id}
            tenantTimezone={tenantTimezone}
            nextConsultation={
              consultation.nextConsultation
                ? {
                    id: consultation.nextConsultation.id,
                    startsAt: consultation.nextConsultation.startsAt,
                    endsAt: consultation.nextConsultation.endsAt,
                  }
                : null
            }
            returnTo={`/quotes/${row.id}`}
            canManageSchedule={canManageSchedule}
          />
        ) : null}

        <Card title="Summary" description="Identifiers and key dates for this revision.">
          <KeyValueList items={summaryItems} />
        </Card>

        {acceptanceSnapshot ? (
          <Card
            title="Acceptance record"
            description="Frozen copy of what the customer agreed to when this quote was marked accepted."
          >
            <KeyValueList
              items={[
                {
                  key: 'Captured at',
                  value: formatDateTimeInTimeZone(acceptanceSnapshot.captured_at, tenantTimezone, {
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric',
                    hour: 'numeric',
                    minute: '2-digit',
                  }),
                },
                {
                  key: 'Service lines in record',
                  value: String(countSnapshotLines(acceptanceSnapshot.payload)),
                },
              ]}
            />
          </Card>
        ) : null}

        {eSign && row.status === 'accepted' ? (
          <Card
            title="Electronic signature"
            description={
              isOfficeRecordedQuoteAcceptance(eSign.user_agent)
                ? 'Recorded when the office marked this quote accepted on the customer’s behalf, for example after they agreed by phone.'
                : 'Captured when the customer accepted this quote in the portal.'
            }
          >
            <KeyValueList
              items={[
                {
                  key: 'Signed at',
                  value: formatDateTimeInTimeZone(eSign.created_at, tenantTimezone, {
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric',
                    hour: 'numeric',
                    minute: '2-digit',
                  }),
                },
                {
                  key: 'Method',
                  value: eSign.signature_kind === 'drawn_png' ? 'Drawn' : 'Typed full name',
                },
                ...(eSign.signature_kind === 'typed_name' && eSign.typed_full_name
                  ? [{ key: 'Name on file', value: eSign.typed_full_name }]
                  : []),
                ...(eSign.client_ip ? [{ key: 'IP address', value: eSign.client_ip }] : []),
                ...(eSign.user_agent
                  ? [{ key: 'Browser', value: String(eSign.user_agent).slice(0, 200) }]
                  : []),
              ]}
            />
            {eSign.signature_kind === 'drawn_png' && eSign.drawn_png_base64 ? (
              <div className={styles.eSignPreview}>
                <p className={styles.eSignPreviewLabel}>Signature image</p>
                {/* eslint-disable-next-line @next/next/no-img-element -- data URL from DB */}
                <img src={eSign.drawn_png_base64} alt="Customer signature" />
              </div>
            ) : null}
          </Card>
        ) : null}

        {quoteLineItems.length > 0 ? (
          <Card title="Services" description="Priced lines for this revision.">
            <div className={styles.servicesTableWrap}>
              <table className={styles.servicesTable}>
                <thead>
                  <tr>
                    <th scope="col">Service</th>
                    <th scope="col">Cadence</th>
                    <th scope="col">Detail</th>
                    <th scope="col">List</th>
                    <th scope="col">Line discount</th>
                    <th scope="col">After discount</th>
                  </tr>
                </thead>
                <tbody>
                  {quoteLineItems.map((line) => (
                    <tr key={line.id}>
                      <td>
                        {line.service_label}
                        {breakdownFromStoredSqftBid(line) ? (
                          <SqftBidBreakdownView
                            breakdown={breakdownFromStoredSqftBid(line)!}
                            currency={row.currency}
                          />
                        ) : null}
                      </td>
                      <td>{QUOTE_LINE_FREQUENCY_LABEL[line.frequency]}</td>
                      <td>{line.frequency_detail?.trim() ? line.frequency_detail : '—'}</td>
                      <td>{formatQuoteMoney(line.amount_cents, row.currency)}</td>
                      <td>
                        {formatQuoteLineDiscountShort(
                          line.line_discount_kind,
                          line.line_discount_value,
                          row.currency,
                        )}
                      </td>
                      <td>
                        {formatQuoteMoney(
                          effectiveLineSubtotalCents({
                            amount_cents: line.amount_cents,
                            line_discount_kind: line.line_discount_kind,
                            line_discount_value: line.line_discount_value,
                          }),
                          row.currency,
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        ) : null}

        <Card
          title="Version history"
          description="Each amendment is a new quote row sharing the same quote group. Only the latest open revision appears on the board unless filtered."
        >
          <ul className={styles.versionHistory}>
            {versionRows.map((v) => (
              <li key={v.id} className={styles.versionHistoryItem}>
                <Link href={`/quotes/${v.id}`} className={styles.inlineLink}>
                  v{v.version_number}
                </Link>
                <span>{QUOTE_STATUS_LABEL[v.status as QuoteStatus]}</span>
                <span className={styles.sub}>{v.title}</span>
                {v.id === row.id ? (
                  <span className={styles.versionHistoryCurrent}>You are here</span>
                ) : null}
              </li>
            ))}
          </ul>
          {canCreateAmendment ? (
            <QuoteAmendmentForm tenantSlug={membership.tenantSlug} priorQuoteId={row.id} />
          ) : null}
        </Card>

        <Card
          title={
            row.superseded_by_quote_id
              ? 'Superseded quote'
              : row.is_locked
                ? 'Accepted quote'
                : row.status === 'expired'
                  ? 'Expired quote'
                  : 'Edit quote'
          }
          description={
            row.superseded_by_quote_id
              ? 'This version was replaced. Open the newer version to edit or resend.'
              : row.is_locked
                ? 'Accepted quotes are frozen. Create a new version above to propose changes.'
                : row.status === 'expired'
                  ? 'Expired quotes cannot be edited. Create a new version from version history with a new valid-until date if the job is still open.'
                  : row.status === 'sent'
                    ? 'Saving changes creates a new version, replaces this customer link, and resends the updated quote.'
                    : 'Update status, amount, customer, service site, and line items.'
          }
        >
          <QuoteEditForm
            readOnly={
              row.is_locked || row.status === 'expired' || Boolean(row.superseded_by_quote_id)
            }
            tenantSlug={membership.tenantSlug}
            customerOptions={customerOptions}
            customerPropertyGroups={customerPropertyGroups}
            jobTypeCatalog={jobTypeCatalog}
            quotePropertyKind={quotePropertyKind}
            autoScheduleEnabled={autoScheduleEnabled}
            canManageSchedule={canManageSchedule}
            serviceSegment={serviceSegment}
            sqftBidsEnabled={capabilitiesForSegment(serviceSegment).sqftBids}
            defaultSqft={parseQuotePropertySnapshot(row.property_snapshot).sqft ?? null}
            snapshot={{
              quoteId: row.id,
              title: row.title,
              status: row.status,
              customerId: row.customer_id ?? '',
              propertyId: row.property_id ?? '',
              amountCents: row.amount_cents,
              requiredCrewSize: row.required_crew_size,
              notes: row.notes ?? '',
              validUntilYmd: toDateInputValue(row.valid_until),
              lineItems: quoteLineItems,
              headerPricing: quoteHeaderPricingDefaultsFromQuote(row),
            }}
          />
        </Card>
      </Stack>
    </>
  );
}
