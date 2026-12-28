import Link from 'next/link';
import { Plus } from 'lucide-react';
import { PageHeader } from '@/components/portal/PageHeader';
import { Button } from '@/components/ui/Button';
import {
  hasPermission,
  resolveMembershipPermissions,
} from '@/lib/tenant/resolveMembershipPermissions';
import { canImportTenantCustomers } from '@/lib/tenant/customerImport/access';
import { EmptyState } from '@/components/ui/EmptyState';
import { createAdminClient, createTenantPortalDbClient } from '@/lib/supabase/server';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import {
  parseCustomerDirectoryQuery,
  parseCustomerDirectoryStatus,
  type CustomerDirectoryStatusParam,
} from '@/lib/tenant/customerDirectorySearch';
import {
  buildCustomerDirectorySearchParams,
  CUSTOMER_DIRECTORY_PAGE_SIZE,
  parseCustomerDirectoryPage,
} from '@/lib/tenant/customerDirectoryPaging';
import { fetchCustomerDirectoryPage } from '@/lib/tenant/customerDirectoryFetch';
import { loadCustomersNeedingConsultation } from '@/lib/tenant/customerConsultation';
import { loadCustomersNeedingPropertyConsultation } from '@/lib/tenant/propertyConsultationRequest';
import { formatCustomerDisplayName } from '@/lib/tenant/customerIdentityName';
import {
  primaryCustomerAddressLine,
  primaryCustomerZoneId,
} from '@/lib/tenant/customerListDisplay';
import { loadServiceZonesForAssignment, parseServiceZoneParam } from '@/lib/tenant/serviceZones';
import { CustomerDirectoryPagination } from './CustomerDirectoryPagination';
import { CustomerDirectorySearchForm } from './CustomerDirectorySearchForm';
import { CustomersDirectoryCards } from './CustomersDirectoryCards';
import { CustomersDirectoryTable, type CustomerDirectoryRow } from './CustomersDirectoryTable';
import styles from './customers.module.scss';
import { loadTenantServiceSegment } from '@/lib/tenant/loadTenantServiceSegment';
import {
  capabilitiesForSegment,
  parseServiceDirectorySegment,
  propertyKindsForDirectorySegment,
  segmentCustomersTitleHint,
  type ServiceDirectorySegment,
} from '@/lib/tenant/serviceSegment';

export const dynamic = 'force-dynamic';

interface PageProps {
  searchParams: Promise<{
    q?: string;
    status?: string;
    page?: string;
    consultation?: string;
    zone?: string;
    segment?: string;
  }>;
}

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

function toDirectoryRow(
  row: {
    id: string;
    status: string;
    customer_identities: {
      email: string | null;
      first_name: string | null;
      last_name: string | null;
      full_name: string | null;
      phone: string | null;
    } | null;
    tenant_customer_properties:
      | {
          address_line1: string | null;
          address_line2: string | null;
          city: string | null;
          state: string | null;
          postal_code: string | null;
          is_primary: boolean;
          service_zone_id: string | null;
        }[]
      | null;
  },
  zoneNameById: Map<string, string>,
): CustomerDirectoryRow {
  const identity = row.customer_identities;
  const name = identity ? formatCustomerDisplayName(identity) : 'Unnamed';
  const zoneId = primaryCustomerZoneId(row.tenant_customer_properties);
  const zoneName = zoneId ? (zoneNameById.get(zoneId) ?? null) : null;

  return {
    id: row.id,
    status: row.status,
    name: name === 'Unnamed' ? 'Customer' : name,
    email: identity?.email?.trim() || null,
    phone: identity?.phone?.trim() || null,
    addressLine: primaryCustomerAddressLine(row.tenant_customer_properties),
    zoneName,
  };
}

function customerDirectoryActions(canImport: boolean, canManage: boolean) {
  return (
    <>
      {canImport ? (
        <Button variant="secondary" as="a" href="/customers/import">
          Import
        </Button>
      ) : null}
      {canManage ? (
        <Button
          variant="primary"
          as="a"
          href="/customers/new"
          iconLeft={<Plus size={18} aria-hidden />}
        >
          Add customer
        </Button>
      ) : null}
    </>
  );
}

const TAB_LINKS: { key: CustomerDirectoryStatusParam; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'active', label: 'Active' },
  { key: 'inactive', label: 'Inactive' },
];

function tabCountFor(
  key: CustomerDirectoryStatusParam,
  counts: { all: number; active: number; inactive: number },
): number {
  if (key === 'active') return counts.active;
  if (key === 'inactive') return counts.inactive;
  return counts.all;
}

export default async function TenantCustomersPage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const q = parseCustomerDirectoryQuery(sp?.q);
  const statusFilter = parseCustomerDirectoryStatus(sp?.status);
  const zoneFilter = parseServiceZoneParam(sp?.zone);
  const requestedSegment = parseServiceDirectorySegment(sp?.segment);
  const requestedPage = parseCustomerDirectoryPage(firstParam(sp?.page));
  const consultationFilter = firstParam(sp?.consultation)?.trim() === 'needs_action';
  const filtersActive =
    q.length > 0 || statusFilter !== 'all' || consultationFilter || Boolean(zoneFilter);

  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug, '/customers');
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  const canImport = canImportTenantCustomers(membership.role, permissions);
  const canManageCustomers = hasPermission(permissions, 'customers.manage');
  const serviceZones = await loadServiceZonesForAssignment(admin, membership.tenantId);
  const capabilities = capabilitiesForSegment(
    await loadTenantServiceSegment(admin, membership.tenantId),
  );
  const segmentFilter: ServiceDirectorySegment = capabilities.offersBoth ? requestedSegment : 'all';
  const zoneNameById = new Map(serviceZones.map((z) => [z.id, z.name]));

  let directoryRows: CustomerDirectoryRow[] = [];
  let totalCount = 0;
  let statusCounts = { all: 0, active: 0, inactive: 0 };
  let safePage = requestedPage;
  let showEmptyWorkspace = false;

  if (consultationFilter) {
    const [consultationRows, propertyRows] = await Promise.all([
      loadCustomersNeedingConsultation(admin, membership.tenantId, 200),
      loadCustomersNeedingPropertyConsultation(admin, membership.tenantId),
    ]);
    const listed = new Set(consultationRows.map((row) => row.customerId));
    directoryRows = [
      ...consultationRows.map((row) => ({
        id: row.customerId,
        status: 'active' as const,
        name: row.displayName,
        email: null,
        phone: null,
        addressLine: null,
        zoneName: null,
        consultationLabel: 'Needs consultation',
      })),
      ...propertyRows
        .filter((row) => !listed.has(row.customerId))
        .map((row) => ({
          id: row.customerId,
          status: 'active' as const,
          name: row.displayName,
          email: null,
          phone: null,
          addressLine: row.addressLine || null,
          zoneName: null,
          consultationLabel: 'New location',
        })),
    ];
    totalCount = directoryRows.length;
    statusCounts = { all: totalCount, active: totalCount, inactive: 0 };
    safePage = 1;
    showEmptyWorkspace = false;
  } else {
    const supabase = createTenantPortalDbClient();
    const result = await fetchCustomerDirectoryPage(supabase, {
      tenantId: membership.tenantId,
      q,
      statusFilter,
      page: requestedPage,
      zoneId: zoneFilter,
      propertyKinds: propertyKindsForDirectorySegment(segmentFilter),
    });

    if (!result.ok) {
      return (
        <>
          <PageHeader
            title="Customers"
            titleHint="Residential and commercial accounts you serve under this workspace."
            actions={customerDirectoryActions(canImport, canManageCustomers)}
          />
          <div className={styles.errorPanel}>
            <p className={styles.empty} role="alert">
              {result.phase === 'search' ? 'Search error' : 'Could not load customers'} (
              {result.message}).
            </p>
          </div>
        </>
      );
    }

    totalCount = result.totalCount;
    statusCounts = result.statusCounts;
    safePage = result.page;
    directoryRows = result.rows.map((row) => toDirectoryRow(row, zoneNameById));
    showEmptyWorkspace = statusCounts.all === 0 && !filtersActive;
  }

  const totalPages = Math.max(1, Math.ceil(totalCount / CUSTOMER_DIRECTORY_PAGE_SIZE));
  const start = totalCount === 0 ? 0 : (safePage - 1) * CUSTOMER_DIRECTORY_PAGE_SIZE;
  const pageRows = consultationFilter
    ? directoryRows
    : directoryRows.slice(start, start + CUSTOMER_DIRECTORY_PAGE_SIZE);

  return (
    <>
      <PageHeader
        title="Customers"
        titleHint={segmentCustomersTitleHint(capabilities)}
        actions={customerDirectoryActions(canImport, canManageCustomers)}
      />

      {showEmptyWorkspace ? (
        <EmptyState
          title="No customers yet"
          description="Add your first customer, or import a Jobber Clients export, to start scheduling, quoting, and billing."
          action={
            <div className={styles.emptyActions}>
              {canImport ? (
                <Button as={Link} href="/customers/import" variant="secondary">
                  Import from Jobber
                </Button>
              ) : null}
              {canManageCustomers ? (
                <Button as={Link} href="/customers/new" variant="primary">
                  Add customer
                </Button>
              ) : null}
            </div>
          }
        />
      ) : (
        <div className={styles.directoryPanel}>
          <div className={styles.panelToolbar}>
            <CustomerDirectorySearchForm
              q={q}
              status={statusFilter}
              zone={zoneFilter}
              segment={segmentFilter === 'all' ? null : segmentFilter}
              zones={serviceZones.filter((z) => z.is_active || z.id === zoneFilter)}
            />
            {capabilities.offersBoth ? (
              <nav className={styles.panelTabs} aria-label="Service line">
                {(
                  [
                    ['all', 'All accounts'],
                    ['residential', 'Residential'],
                    ['commercial', 'Commercial'],
                  ] as const
                ).map(([key, label]) => (
                  <Link
                    key={key}
                    href={`/customers${buildCustomerDirectorySearchParams({
                      q,
                      status: statusFilter,
                      zone: zoneFilter,
                      segment: key === 'all' ? null : key,
                    })}`}
                    className={styles.panelTab}
                    data-active={segmentFilter === key || undefined}
                    aria-current={segmentFilter === key ? 'page' : undefined}
                  >
                    {label}
                  </Link>
                ))}
              </nav>
            ) : null}
            <nav className={styles.panelTabs} aria-label="Customer filters">
              <Link
                href="/customers?consultation=needs_action"
                className={styles.panelTab}
                data-active={consultationFilter || undefined}
                aria-current={consultationFilter ? 'page' : undefined}
              >
                Needs consultation
              </Link>
              {TAB_LINKS.map((tab) => (
                <Link
                  key={tab.key}
                  href={`/customers${buildCustomerDirectorySearchParams({
                    q,
                    status: tab.key,
                    zone: zoneFilter,
                    segment: segmentFilter === 'all' ? null : segmentFilter,
                  })}`}
                  className={styles.panelTab}
                  data-active={statusFilter === tab.key || undefined}
                  aria-current={statusFilter === tab.key ? 'page' : undefined}
                >
                  {tab.label}
                  <span className={styles.panelTabCount}>{tabCountFor(tab.key, statusCounts)}</span>
                </Link>
              ))}
            </nav>
          </div>

          {totalCount === 0 ? (
            <div className={styles.emptyPanel}>
              <p className={styles.empty}>
                No customers match your search.{' '}
                <Link
                  href={`/customers${buildCustomerDirectorySearchParams({ status: statusFilter })}`}
                  className={styles.inlineLink}
                >
                  Clear search
                </Link>
              </p>
            </div>
          ) : (
            <>
              <CustomersDirectoryTable rows={pageRows} />
              <CustomersDirectoryCards rows={pageRows} />
              <CustomerDirectoryPagination
                currentPage={safePage}
                totalPages={totalPages}
                totalCount={totalCount}
                fromIndex={start + 1}
                toIndex={start + pageRows.length}
                q={q}
                status={statusFilter}
                zone={zoneFilter}
                segment={segmentFilter === 'all' ? null : segmentFilter}
              />
            </>
          )}
        </div>
      )}
    </>
  );
}
