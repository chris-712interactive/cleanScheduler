import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Card } from '@/components/ui/Card';
import { Container } from '@/components/layout/Container';
import { Button } from '@/components/ui/Button';
import { extractClaims, type TenantRole } from '@/lib/auth/types';
import { getAuthContext } from '@/lib/auth/session';
import { mcpConnectionBlockReason } from '@/lib/mcp/access';
import { authorizeSignInPath, mcpResourceUrl } from '@/lib/mcp/host';
import { authorizeAgainstClient, parseAuthorizeParams } from '@/lib/mcp/oauthLogic';
import { redirectDestinationLabel } from '@/lib/mcp/redirectUri';
import { scopeIncludesWrite } from '@/lib/mcp/scopes';
import { findClientById, mcpTableMissing } from '@/lib/mcp/store';
import { NOINDEX_PAGE_METADATA } from '@/lib/marketing/marketingPageMetadata';
import { createAdminClient } from '@/lib/supabase/server';
import { teamRoleLabel } from '@/lib/tenant/teamMemberDisplay';
import { approveMcpAuthorization, denyMcpAuthorization } from './actions';
import styles from './authorize.module.scss';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  ...NOINDEX_PAGE_METADATA,
  title: 'Connect an AI app',
};

const ERRORS: Record<string, string> = {
  invalid: 'This connection link is missing a required piece or does not match the registered app.',
  staff: 'Platform accounts cannot connect an AI app. Sign in with the workspace account instead.',
  workspace: 'Choose a workspace you belong to.',
  slow: 'Too many connection attempts. Wait a minute and try again.',
  migration: 'The connector is not available until migration 0146_mcp_oauth.sql is applied.',
  save: 'The connection could not be saved. Try again.',
  signin: 'Sign in again to connect this app.',
};

type WorkspaceChoice = { tenantId: string; name: string; role: TenantRole };

export default async function McpAuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string') params.set(key, value);
  }
  const errorCode = params.get('error') ?? '';
  params.delete('error');
  const query = params.toString();

  const auth = await getAuthContext();
  if (!auth) redirect(authorizeSignInPath(query));

  const admin = createAdminClient();
  const { data: fresh, error: userError } = await admin.auth.admin.getUserById(auth.user.id);
  if (userError || !fresh.user) redirect(authorizeSignInPath(query));
  const blocked = mcpConnectionBlockReason(extractClaims(fresh.user));

  const parsed = parseAuthorizeParams(params);
  if (!('clientId' in parsed)) {
    return (
      <main className={styles.page}>
        <Container size="sm">
          <Card title="Cannot connect" description={parsed.description} />
        </Container>
      </main>
    );
  }

  let clientName = 'AI app';
  let requestError: string | null = null;
  try {
    const client = await findClientById(admin, parsed.clientId);
    clientName = client?.clientName ?? 'AI app';
    const decision = authorizeAgainstClient({
      request: parsed,
      registeredRedirects: client?.redirectUris ?? [],
      clientRevoked: !client || client.revoked,
      expectedResource: mcpResourceUrl(),
    });
    if (!('ok' in decision)) requestError = decision.description;
  } catch (error) {
    const message =
      error && typeof error === 'object' && 'message' in error ? String(error.message) : '';
    requestError = mcpTableMissing({ message })
      ? 'The connector is not available until migration 0146_mcp_oauth.sql is applied.'
      : 'The connector could not look up this app.';
  }

  const { data: memberships } = blocked
    ? { data: [] }
    : await admin
        .from('tenant_memberships')
        .select('tenant_id, role, tenants!inner ( name )')
        .eq('user_id', fresh.user.id)
        .eq('is_active', true);

  const workspaces: WorkspaceChoice[] = [];
  for (const row of memberships ?? []) {
    const tenant = row.tenants as { name: string } | { name: string }[] | null;
    const name = Array.isArray(tenant) ? tenant[0]?.name : tenant?.name;
    if (!name) continue;
    if (
      row.role !== 'owner' &&
      row.role !== 'admin' &&
      row.role !== 'employee' &&
      row.role !== 'viewer'
    ) {
      continue;
    }
    workspaces.push({ tenantId: row.tenant_id, name, role: row.role });
  }
  workspaces.sort((a, b) => a.name.localeCompare(b.name));
  const redirectLabel = requestError ? null : redirectDestinationLabel(parsed.redirectUri);
  const writeRequested = scopeIncludesWrite(parsed.scope);

  const hidden = (
    <>
      <input type="hidden" name="client_id" value={parsed.clientId} />
      <input type="hidden" name="redirect_uri" value={parsed.redirectUri} />
      <input type="hidden" name="response_type" value={parsed.responseType} />
      <input type="hidden" name="code_challenge" value={parsed.codeChallenge} />
      <input type="hidden" name="code_challenge_method" value={parsed.codeChallengeMethod} />
      <input type="hidden" name="state" value={parsed.state} />
      <input type="hidden" name="scope" value={parsed.scope} />
      <input type="hidden" name="resource" value={parsed.resource} />
    </>
  );

  return (
    <main className={styles.page}>
      <Container size="sm">
        <Card
          title="Connect an AI app"
          description={
            writeRequested
              ? `${clientName} is asking to read one workspace and, if you turn it on, to create and update visits, clients, quotes, and notes. It still cannot charge a card, send an invoice, or delete the workspace.`
              : `${clientName} is asking to read one Clean Scheduler workspace. It can see the same visits, clients, quotes, and invoices you can see. It cannot change anything.`
          }
        >
          {ERRORS[errorCode] ? (
            <p className={styles.error} role="alert">
              {ERRORS[errorCode]}
            </p>
          ) : null}
          {requestError ? (
            <p className={styles.error} role="alert">
              {requestError}
            </p>
          ) : null}
          {!requestError && redirectLabel ? (
            <p className={styles.destination}>
              After you allow or deny, this browser is sent to <strong>{redirectLabel}</strong>.
            </p>
          ) : null}
          {blocked ? (
            <p className={styles.note}>{ERRORS.staff}</p>
          ) : workspaces.length === 0 ? (
            <p className={styles.note}>
              This account is not on a workspace, so it cannot connect an AI app.
            </p>
          ) : requestError ? null : (
            <form action={approveMcpAuthorization} className={styles.form}>
              {hidden}
              <fieldset className={styles.workspaces}>
                <legend>Workspace</legend>
                {workspaces.map((workspace, index) => (
                  <label key={workspace.tenantId} className={styles.choice}>
                    <input
                      type="radio"
                      name="tenant_id"
                      value={workspace.tenantId}
                      defaultChecked={index === 0}
                      required
                    />
                    <span>
                      <span className={styles.choiceTitle}>{workspace.name}</span>
                      <span className={styles.choiceLead}>{teamRoleLabel(workspace.role)}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
              {writeRequested ? (
                <label className={styles.choice}>
                  <input type="checkbox" name="allow_write" value="yes" />
                  <span>
                    <span className={styles.choiceTitle}>Allow changes</span>
                    <span className={styles.choiceLead}>
                      Create and update visits, clients, quotes, and notes. Leave this off for read
                      access only.
                    </span>
                  </span>
                </label>
              ) : null}
              <Button type="submit">{writeRequested ? 'Allow access' : 'Allow read access'}</Button>
            </form>
          )}
          {!requestError && !blocked ? (
            <form action={denyMcpAuthorization}>
              {hidden}
              <Button type="submit" variant="secondary">
                Deny
              </Button>
            </form>
          ) : null}
        </Card>
      </Container>
    </main>
  );
}
