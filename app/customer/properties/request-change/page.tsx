import Link from 'next/link';
import { redirect } from 'next/navigation';
import { PageHeader } from '@/components/portal/PageHeader';
import { Card } from '@/components/ui/Card';
import { requirePortalAccess } from '@/lib/auth/portalAccess';
import { getCustomerPortalContext } from '@/lib/customer/customerContext';
import { createAdminClient } from '@/lib/supabase/server';
import { formatPropertyAddressLine } from '@/lib/tenant/formatPropertyAddress';
import { CustomerPortalRequestForm } from '@/app/customer/visits/CustomerPortalRequestForm';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

export default async function CustomerPropertyRequestChangePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await requirePortalAccess('customer', '/properties/request-change');
  const ctx = await getCustomerPortalContext(auth.user.id);
  if (!ctx?.customerIds.length) redirect('/access-denied?reason=no_customer_profile');

  const propertyId = firstParam((await searchParams).property)?.trim() ?? '';
  if (!UUID_RE.test(propertyId)) {
    redirect('/properties');
  }

  const admin = createAdminClient();
  const { data: property } = await admin
    .from('tenant_customer_properties')
    .select(
      'id, customer_id, tenant_id, label, address_line1, address_line2, city, state, postal_code',
    )
    .eq('id', propertyId)
    .maybeSingle();

  if (!property || !ctx.customerIds.includes(property.customer_id)) {
    redirect('/properties');
  }

  const label = formatPropertyAddressLine(property) || property.label?.trim() || 'Property';

  return (
    <>
      <PageHeader title="Request a change" description={`Ask your provider to update ${label}.`} />
      <Card title="Property change">
        <CustomerPortalRequestForm
          kind="property_change"
          customerId={property.customer_id}
          properties={[{ id: property.id, label }]}
          defaultPropertyId={property.id}
        />
      </Card>
      <p>
        <Link href="/properties">Back to properties</Link>
      </p>
    </>
  );
}
