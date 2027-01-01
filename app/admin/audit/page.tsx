import { PageHeader } from '@/components/portal/PageHeader';
import { Card } from '@/components/ui/Card';
import { Stack } from '@/components/layout/Stack';
import { Button } from '@/components/ui/Button';
import { createAdminClient } from '@/lib/supabase/server';
import { EmptyState } from '@/components/ui/EmptyState';
import { requirePlatformAdmin } from '@/lib/auth/portalAccess';
import { loadAdminAuditLog, loadAdminAuditWorkspaces } from '@/lib/admin/loadAdminAuditLog';
import styles from '../tenants/tenants.module.scss';
import { SupportSessionAudit } from './SupportSessionAudit';

export const dynamic = 'force-dynamic';

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstParam(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

export default async function AdminAuditLogPage({ searchParams }: PageProps) {
  await requirePlatformAdmin('/audit');
  const sp = await searchParams;
  const workspaceId = firstParam(sp.workspace)?.trim() || null;
  const admin = createAdminClient();
  const [workspaces, audit] = await Promise.all([
    loadAdminAuditWorkspaces(admin),
    loadAdminAuditLog(admin, workspaceId),
  ]);

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Security-sensitive actions across the platform, including support sessions and account creation fingerprints (IP / user-agent)."
      />

      <SupportSessionAudit />

      <Card title="Filter by workspace">
        <form action="/audit" method="get" className={styles.searchForm}>
          <label className={styles.searchField}>
            <span className={styles.fieldLabel}>Workspace</span>
            <select
              name="workspace"
              defaultValue={workspaceId ?? ''}
              className={styles.searchInput}
            >
              <option value="">All workspaces</option>
              {workspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>
                  {workspace.name} ({workspace.slug})
                </option>
              ))}
            </select>
          </label>
          <div className={styles.searchActions}>
            <Button type="submit" variant="primary">
              Filter
            </Button>
            {workspaceId ? (
              <Button as="a" href="/audit" variant="secondary">
                Clear
              </Button>
            ) : null}
          </div>
        </form>
      </Card>

      {audit.error ? (
        <Card title="Could not load entries">
          <p className={styles.empty}>{audit.error}</p>
        </Card>
      ) : !audit.rows.length ? (
        <EmptyState
          title="No entries yet"
          description="Masquerade sessions and other actions will appear here."
        />
      ) : (
        <Stack gap={2}>
          {audit.rows.map((row) => (
            <Card
              key={row.id}
              title={row.actionLabel}
              description={new Date(row.createdAt).toLocaleString()}
            >
              <p className={styles.empty}>Person: {row.actorName}</p>
              <p className={styles.empty}>Workspace: {row.workspaceName}</p>
              {row.sessionId ? <p className={styles.empty}>Support session recorded</p> : null}
              {row.payload ? (
                <details>
                  <summary>Details</summary>
                  <pre
                    className={styles.empty}
                    style={{ whiteSpace: 'pre-wrap', fontSize: 'var(--font-size-xs)' }}
                  >
                    {JSON.stringify(row.payload, null, 2)}
                  </pre>
                </details>
              ) : null}
            </Card>
          ))}
        </Stack>
      )}
    </>
  );
}
