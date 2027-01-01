import Link from 'next/link';
import { redirect } from 'next/navigation';
import { PageHeader } from '@/components/portal/PageHeader';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { requirePortalAccess } from '@/lib/auth/portalAccess';
import { getCustomerPortalContext } from '@/lib/customer/customerContext';
import { loadCustomerCleaningCtas } from '@/lib/customer/customerInstantBookingCta';
import { createAdminClient } from '@/lib/supabase/server';
import { formatPropertyAddressLine } from '@/lib/tenant/formatPropertyAddress';
import { CustomerPortalRequestForm } from '../CustomerPortalRequestForm';

export const dynamic = 'force-dynamic';

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

export default async function CustomerRequestCleaningPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await requirePortalAccess('customer', '/visits/request-cleaning');
  const ctx = await getCustomerPortalContext(auth.user.id);
  if (!ctx?.links.length) redirect('/access-denied?reason=no_customer_profile');

  const requestedCustomer = firstParam((await searchParams).customer)?.trim();
  const link =
    ctx.links.find((row) => row.customerId === requestedCustomer) ?? ctx.links[0] ?? null;
  if (!link) redirect('/visits');

  const admin = createAdminClient();
  const ctas = await loadCustomerCleaningCtas(admin, [link], auth.user.id);
  const cta = ctas[0];
  if (cta?.mode === 'instant') {
    redirect(cta.href);
  }
  if (cta?.instantBooking) {
    redirect(cta.href);
  }

  const { data: properties } = await admin
    .from('tenant_customer_properties')
    .select('id, label, address_line1, address_line2, city, state, postal_code, is_primary')
    .eq('customer_id', link.customerId)
    .eq('tenant_id', link.tenantId)
    .order('is_primary', { ascending: false });

  const options = (properties ?? []).map((row) => ({
    id: row.id,
    label: formatPropertyAddressLine(row) || row.label?.trim() || 'Property',
  }));

  return (
    <>
      <PageHeader
        title="Request a cleaning"
        description={`${link.tenantName} will see this in Messages and follow up.`}
      />
      {ctx.links.length > 1 ? (
        <p>
          {ctx.links.map((row) => (
            <Button
              key={row.customerId}
              as={Link}
              href={`/visits/request-cleaning?customer=${row.customerId}`}
              variant={row.customerId === link.customerId ? 'primary' : 'secondary'}
              size="sm"
            >
              {row.tenantName}
            </Button>
          ))}
        </p>
      ) : null}
      <Card title="Cleaning request">
        {options.length === 0 ? (
          <p>
            Add a property before requesting a cleaning.{' '}
            <Link href="/properties">View properties</Link>
          </p>
        ) : (
          <CustomerPortalRequestForm
            kind="cleaning"
            customerId={link.customerId}
            properties={options}
          />
        )}
      </Card>
    </>
  );
}
