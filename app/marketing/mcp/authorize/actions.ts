'use server';

import { redirect } from 'next/navigation';
import { extractClaims } from '@/lib/auth/types';
import { getAuthContext } from '@/lib/auth/session';
import { MCP_RATE_LIMITS } from '@/lib/mcp/constants';
import { grantScope, storedGrantScope } from '@/lib/mcp/scopes';
import { mcpConnectionBlockReason } from '@/lib/mcp/access';
import { mcpResourceUrl } from '@/lib/mcp/host';
import {
  authorizeAgainstClient,
  isAuthorizeRequest,
  parseAuthorizeParams,
  type AuthorizeRequest,
} from '@/lib/mcp/oauthLogic';
import { consumeRateLimit } from '@/lib/mcp/rateLimit';
import { findClientById, insertAuthorizationCode, mcpTableMissing } from '@/lib/mcp/store';
import { createAdminClient } from '@/lib/supabase/server';

function consentPath(formData: FormData, error: string): string {
  const params = new URLSearchParams();
  for (const key of [
    'client_id',
    'redirect_uri',
    'response_type',
    'code_challenge',
    'code_challenge_method',
    'state',
    'scope',
    'resource',
  ]) {
    const value = String(formData.get(key) ?? '');
    if (value) params.set(key, value);
  }
  params.set('error', error);
  return `/mcp/authorize?${params.toString()}`;
}

type CheckedRequest = { ok: false } | { ok: true; parsed: AuthorizeRequest };

async function checkedRequest(formData: FormData): Promise<CheckedRequest> {
  const params = new URLSearchParams();
  for (const [key, value] of formData.entries()) {
    if (typeof value === 'string') params.append(key, value);
  }
  const parsed = parseAuthorizeParams(params);
  if (!isAuthorizeRequest(parsed)) return { ok: false };
  const admin = createAdminClient();
  const client = await findClientById(admin, parsed.clientId);
  const decision = authorizeAgainstClient({
    request: parsed,
    registeredRedirects: client?.redirectUris ?? [],
    clientRevoked: !client || client.revoked,
    expectedResource: mcpResourceUrl(),
  });
  if (!('ok' in decision)) return { ok: false };
  return { ok: true, parsed };
}

export async function approveMcpAuthorization(formData: FormData): Promise<void> {
  const auth = await getAuthContext();
  if (!auth) redirect(`/sign-in?next=${encodeURIComponent(consentPath(formData, ''))}`);

  const admin = createAdminClient();
  const limited = await consumeRateLimit(admin, {
    scope: MCP_RATE_LIMITS.authorize.scope,
    key: auth.user.id,
    limit: MCP_RATE_LIMITS.authorize.limit,
    windowSeconds: MCP_RATE_LIMITS.authorize.windowSeconds,
  });
  if (limited !== 'ok') redirect(consentPath(formData, 'slow'));

  const { data: fresh, error: userError } = await admin.auth.admin.getUserById(auth.user.id);
  if (userError || !fresh.user) redirect(consentPath(formData, 'signin'));
  if (mcpConnectionBlockReason(extractClaims(fresh.user))) {
    redirect(consentPath(formData, 'staff'));
  }

  let checked: CheckedRequest;
  try {
    checked = await checkedRequest(formData);
  } catch (error) {
    if (error && typeof error === 'object' && 'message' in error) {
      const message = String((error as { message: string }).message);
      if (mcpTableMissing({ message })) redirect(consentPath(formData, 'migration'));
    }
    redirect(consentPath(formData, 'invalid'));
  }
  if (!checked.ok) redirect(consentPath(formData, 'invalid'));
  const request = checked.parsed;

  const tenantId = String(formData.get('tenant_id') ?? '').trim();
  const { data: membership, error } = await admin
    .from('tenant_memberships')
    .select('tenant_id, role, is_active')
    .eq('user_id', fresh.user.id)
    .eq('tenant_id', tenantId)
    .eq('is_active', true)
    .maybeSingle();
  if (error || !membership || membership.tenant_id !== tenantId) {
    redirect(consentPath(formData, 'workspace'));
  }

  const requested = storedGrantScope(request.scope);
  if (!requested) redirect(consentPath(formData, 'invalid'));
  const scope = grantScope({
    requested,
    allowWrite: formData.get('allow_write') === 'yes',
  });

  let code: string;
  try {
    code = await insertAuthorizationCode(admin, {
      clientId: request.clientId,
      userId: fresh.user.id,
      tenantId: membership.tenant_id,
      redirectUri: request.redirectUri,
      codeChallenge: request.codeChallenge,
      resource: mcpResourceUrl(),
      scope,
    });
  } catch (insertError) {
    if (insertError && typeof insertError === 'object' && 'message' in insertError) {
      const message = String((insertError as { message: string }).message);
      if (mcpTableMissing({ message })) redirect(consentPath(formData, 'migration'));
    }
    redirect(consentPath(formData, 'save'));
  }

  const destination = new URL(request.redirectUri);
  destination.searchParams.set('code', code);
  destination.searchParams.set('state', request.state);
  redirect(destination.toString());
}

export async function denyMcpAuthorization(formData: FormData): Promise<void> {
  const checked = await checkedRequest(formData).catch(() => null);
  if (!checked?.ok) redirect(consentPath(formData, 'invalid'));
  const destination = new URL(checked.parsed.redirectUri);
  destination.searchParams.set('error', 'access_denied');
  destination.searchParams.set('state', checked.parsed.state);
  redirect(destination.toString());
}
