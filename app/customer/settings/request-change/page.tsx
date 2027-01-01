import Link from 'next/link';
import { redirect } from 'next/navigation';
import { PageHeader } from '@/components/portal/PageHeader';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { requirePortalAccess } from '@/lib/auth/portalAccess';
import { getCustomerPortalContext } from '@/lib/customer/customerContext';
import { CustomerPortalRequestForm } from '@/app/customer/visits/CustomerPortalRequestForm';

export const dynamic = 'force-dynamic';

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

export default async function CustomerRequestChangePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await requirePortalAccess('customer', '/settings/request-change');
  const ctx = await getCustomerPortalContext(auth.user.id);
  if (!ctx?.links.length) redirect('/access-denied?reason=no_customer_profile');

  const requestedCustomer = firstParam((await searchParams).customer)?.trim();
  const link = ctx.links.find((row) => row.customerId === requestedCustomer) ?? ctx.links[0];
  if (!link) redirect('/settings');

  return (
    <>
      <PageHeader
        title="Request a change"
        description="Ask your provider to update contact details. They will reply in Messages."
      />
      {ctx.links.length > 1 ? (
        <p>
          {ctx.links.map((row) => (
            <Button
              key={row.customerId}
              as={Link}
              href={`/settings/request-change?customer=${row.customerId}`}
              variant={row.customerId === link.customerId ? 'primary' : 'secondary'}
              size="sm"
            >
              {row.tenantName}
            </Button>
          ))}
        </p>
      ) : null}
      <Card title="Contact change">
        <CustomerPortalRequestForm kind="profile_change" customerId={link.customerId} />
      </Card>
      <p>
        <Link href="/settings">Back to settings</Link>
      </p>
    </>
  );
}
