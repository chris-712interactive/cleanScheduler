import { PageHeader } from '@/components/portal/PageHeader';
import { Stack } from '@/components/layout/Stack';
import { Button } from '@/components/ui/Button';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { listConnectedApps, mcpTableMissing } from '@/lib/mcp/store';
import { scopeLabel } from '@/lib/mcp/scopes';
import { createAdminClient } from '@/lib/supabase/server';
import { canManageTeamInvitesAndRoles } from '@/lib/tenant/employeePermissions';
import { revokeConnectedAiApp } from './actions';
import styles from './ai-apps.module.scss';

export const dynamic = 'force-dynamic';

const ERRORS: Record<string, string> = {
  forbidden: 'Only an owner or admin can disconnect an AI app.',
  invalid: 'That connection could not be found.',
  missing: 'That connection is already disconnected.',
  migration: 'Connected apps appear after migration 0146_mcp_oauth.sql is applied.',
  save: 'The connection could not be revoked. Try again.',
};

function formatWhen(value: string | null): string {
  if (!value) return 'Not used yet';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Not used yet';
  return new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(date);
}

export default async function ConnectedAiAppsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug, '/settings/ai-apps', {
    browserPathname: '/settings/ai-apps',
  });
  const canManage = canManageTeamInvitesAndRoles(membership.role);
  const params = await searchParams;
  const errorCode = typeof params.error === 'string' ? params.error : '';
  const revoked = params.revoked === '1';

  let migrationMessage: string | null = null;
  let apps: Awaited<ReturnType<typeof listConnectedApps>> = [];
  const names = new Map<string, string>();
  if (canManage) {
    const admin = createAdminClient();
    try {
      apps = await listConnectedApps(admin, membership.tenantId);
      const userIds = [...new Set(apps.map((app) => app.userId))];
      if (userIds.length > 0) {
        const { data } = await admin
          .from('user_profiles')
          .select('user_id, display_name')
          .in('user_id', userIds);
        for (const profile of data ?? []) {
          if (profile.display_name) names.set(profile.user_id, profile.display_name);
        }
      }
    } catch (error) {
      const message =
        error && typeof error === 'object' && 'message' in error ? String(error.message) : '';
      migrationMessage = mcpTableMissing({ message })
        ? 'Connected apps appear after migration 0146_mcp_oauth.sql is applied.'
        : 'Connected apps could not be loaded.';
      apps = [];
    }
  }

  return (
    <>
      <PageHeader
        title="Connected AI apps"
        titleHint="Apps connected to this workspace. Disconnecting one signs it out immediately."
        backHref="/settings"
        backLabel="Settings"
      />
      <Stack gap={4}>
        {!canManage ? (
          <p className={styles.note}>Only an owner or admin can review and disconnect AI apps.</p>
        ) : (
          <>
            <p className={styles.note}>
              An AI app can ask about visits, clients, quotes, and invoices that the connected
              person is allowed to see. Read is the default. Write is a separate choice and can
              create or update visits, clients, quotes, and notes. It cannot charge a card, send an
              invoice, or delete the workspace. A field employee connection only includes that
              person’s assigned visits.
            </p>
            {revoked ? (
              <p className={styles.success} role="status">
                That app is disconnected.
              </p>
            ) : null}
            {ERRORS[errorCode] ? (
              <p className={styles.error} role="alert">
                {ERRORS[errorCode]}
              </p>
            ) : null}
            {migrationMessage ? (
              <p className={styles.error} role="alert">
                {migrationMessage}
              </p>
            ) : null}
            {apps.length === 0 && !migrationMessage ? (
              <p className={styles.note}>No AI apps are connected.</p>
            ) : (
              <ul className={styles.list}>
                {apps.map((app) => (
                  <li key={app.grantId} className={styles.row}>
                    <div>
                      <p className={styles.name}>{app.clientName}</p>
                      <p className={styles.meta}>
                        {scopeLabel(app.scope)} · Connected by{' '}
                        {names.get(app.userId) ?? 'a teammate'} · {formatWhen(app.createdAt)}
                        {' · '}
                        Last used {formatWhen(app.lastUsedAt)}
                      </p>
                    </div>
                    <form action={revokeConnectedAiApp}>
                      <input type="hidden" name="tenant_slug" value={membership.tenantSlug} />
                      <input type="hidden" name="grant_id" value={app.grantId} />
                      <Button type="submit" variant="danger" size="sm">
                        Revoke
                      </Button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </Stack>
    </>
  );
}
