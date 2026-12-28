import { redirect } from 'next/navigation';
import { SupportPushToggle } from '@/components/messaging/SupportPushToggle';
import { PageHeader } from '@/components/portal/PageHeader';
import { Stack } from '@/components/layout/Stack';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { createAdminClient, createTenantPortalDbClient } from '@/lib/supabase/server';
import { hasMinimumTenantRole } from '@/lib/auth/tenantRoleAccess';
import {
  loadTenantPlatformSupportTicketDetail,
  loadTenantPlatformSupportTickets,
} from '@/lib/tenant/loadTenantPlatformSupportTickets';
import { canManagePlatformSupportTickets } from '@/lib/tenant/platformSupportAccess';
import { isTenantOfficePushRole } from '@/lib/messaging/supportPushAccess';
import type { PlatformSupportInboxFilter } from '@/lib/admin/platformSupportLabels';
import { loadSupportAccessSnapshot } from '@/lib/auth/loadSupportAccess';
import { SupportAccessSection } from './SupportAccessSection';
import { TenantPlatformSupportPanel } from './TenantPlatformSupportPanel';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

function parseFilter(raw: string | undefined): PlatformSupportInboxFilter {
  if (raw === 'closed' || raw === 'all') return raw;
  return 'open';
}

function errorMessage(code: string | undefined): string | null {
  switch (code) {
    case 'empty':
      return 'Fill in subject and message before submitting.';
    case 'forbidden':
      return 'Only owners and admins can manage support tickets.';
    case 'closed':
      return 'This ticket is closed.';
    case 'send':
    case 'create':
      return 'Something went wrong. Try again.';
    case 'duration':
      return 'Choose 1 hour, 4 hours, or 24 hours.';
    case 'active':
      return 'Support access is already allowed. End it before allowing a new window.';
    case 'grant':
      return 'Support access could not be saved. Try again.';
    case 'unavailable':
      return 'Support access controls are not available until the database update is applied.';
    default:
      return null;
  }
}

function accessNotice(code: string | undefined): string | null {
  if (code === 'granted') return 'Support may enter until the allowance ends.';
  if (code === 'revoked') return 'Support access ended. Open sessions were closed.';
  return null;
}

export default async function TenantSupportSettingsPage({ searchParams }: PageProps) {
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug, '/settings/support');
  if (!hasMinimumTenantRole(membership.role, 'admin')) {
    redirect('/settings');
  }

  const sp = await searchParams;
  const filter = parseFilter(firstParam(sp.filter));
  const ticketIdRaw = firstParam(sp.ticket)?.trim() ?? null;
  const selectedTicketId = ticketIdRaw && UUID_RE.test(ticketIdRaw) ? ticketIdRaw : null;
  const error = errorMessage(firstParam(sp.error));
  const notice = accessNotice(firstParam(sp.access));

  const admin = createAdminClient();
  const supportAccess = await loadSupportAccessSnapshot(admin, membership.tenantId);
  const supabase = createTenantPortalDbClient();
  const { data: tenantRow } = await supabase
    .from('tenants')
    .select('timezone')
    .eq('id', membership.tenantId)
    .maybeSingle();
  const tickets = await loadTenantPlatformSupportTickets(supabase, membership.tenantId, filter);
  const ticketDetail = selectedTicketId
    ? await loadTenantPlatformSupportTicketDetail(supabase, membership.tenantId, selectedTicketId)
    : null;

  return (
    <>
      <PageHeader
        title="Contact support"
        description="Allow a time-limited support visit, review what support did, or open a ticket."
        backHref="/settings"
        backLabel="Settings"
      />
      <Stack gap={4}>
        <SupportAccessSection
          tenantSlug={tenantSlug ?? ''}
          snapshot={supportAccess}
          notice={notice}
          timeZone={tenantRow?.timezone ?? null}
        />
        {isTenantOfficePushRole(membership.role) ? (
          <SupportPushToggle description="Hear about replies from Clean Scheduler when this tab is closed." />
        ) : null}
        <TenantPlatformSupportPanel
          tenantSlug={tenantSlug ?? ''}
          tickets={tickets}
          ticketDetail={ticketDetail}
          selectedTicketId={selectedTicketId}
          filter={filter}
          canManage={canManagePlatformSupportTickets(membership.role)}
          error={error}
        />
      </Stack>
    </>
  );
}
