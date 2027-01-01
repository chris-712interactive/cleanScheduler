import Link from 'next/link';
import { redirect } from 'next/navigation';
import { PageHeader } from '@/components/portal/PageHeader';
import { Card } from '@/components/ui/Card';
import { requirePortalAccess } from '@/lib/auth/portalAccess';
import { getCustomerPortalContext } from '@/lib/customer/customerContext';
import { createAdminClient } from '@/lib/supabase/server';
import { formatVisitWhenRange } from '@/lib/datetime/formatInTimeZone';
import { CustomerPortalRequestForm } from '../CustomerPortalRequestForm';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

export default async function CustomerRequestCancelPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await requirePortalAccess('customer', '/visits/request-cancel');
  const ctx = await getCustomerPortalContext(auth.user.id);
  if (!ctx?.customerIds.length) redirect('/access-denied?reason=no_customer_profile');

  const visitId = firstParam((await searchParams).visit)?.trim() ?? '';
  if (!UUID_RE.test(visitId)) {
    return (
      <>
        <PageHeader
          title="Ask to cancel"
          description="Pick an upcoming visit. Your provider approves the cancellation."
        />
        <Card title="Choose a visit">
          <p>
            Open <Link href="/visits">Schedule</Link> and use Ask to cancel next to the visit.
          </p>
        </Card>
      </>
    );
  }

  const admin = createAdminClient();
  const { data: visit } = await admin
    .from('tenant_scheduled_visits')
    .select(
      'id, title, starts_at, ends_at, status, checked_in_at, customer_id, tenant_id, tenants:tenants!inner ( name, timezone )',
    )
    .eq('id', visitId)
    .maybeSingle();

  if (!visit || !ctx.customerIds.includes(visit.customer_id)) {
    return (
      <>
        <PageHeader
          title="Visit not found"
          description="That appointment is not on your account."
        />
        <Card title="What is next">
          <p>
            Try <Link href="/visits">your schedule</Link>.
          </p>
        </Card>
      </>
    );
  }

  const tenant = visit.tenants as { name: string; timezone: string } | null;
  const blocked =
    visit.status !== 'scheduled'
      ? 'This visit is already completed or cancelled.'
      : visit.checked_in_at
        ? 'This visit already started check-in. Message your provider to change plans.'
        : new Date(visit.starts_at).getTime() < Date.now()
          ? 'This appointment is in the past.'
          : null;

  return (
    <>
      <PageHeader
        title="Ask to cancel"
        description={`${tenant?.name ?? 'Provider'} · ${visit.title || 'Visit'} · ${formatVisitWhenRange(visit.starts_at, visit.ends_at, tenant?.timezone)}`}
      />
      <Card title="Cancellation request">
        <p>
          Your provider approves cancellations. The visit stays on the schedule until they confirm.
        </p>
        {blocked ? (
          <p>{blocked}</p>
        ) : (
          <CustomerPortalRequestForm
            kind="cancel"
            customerId={visit.customer_id}
            visitId={visit.id}
          />
        )}
        <p>
          <Link href="/visits">Back to schedule</Link>
        </p>
      </Card>
    </>
  );
}
