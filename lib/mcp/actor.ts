import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { extractClaims, type TenantRole } from '@/lib/auth/types';
import { resolveMembershipPermissions } from '@/lib/tenant/resolveMembershipPermissions';
import { actorFromMembership, mcpConnectionBlockReason, type McpActor } from '@/lib/mcp/access';
import { storedGrantScope } from '@/lib/mcp/scopes';
import { accessTokenDecision } from '@/lib/mcp/oauthLogic';
import { findAccessToken, touchGrant } from '@/lib/mcp/store';

type Db = SupabaseClient<Database>;

export type ResolvedActor =
  { ok: true; actor: McpActor; grantId: string } | { ok: false; status: 401 | 403 | 503 };

const TENANT_ROLES: readonly TenantRole[] = ['owner', 'admin', 'employee', 'viewer'];

function isTenantRole(value: string): value is TenantRole {
  return (TENANT_ROLES as readonly string[]).includes(value);
}

/**
 * Resolves the workspace from the hashed token, then re-reads Auth app_metadata
 * and the live membership. user_metadata is not read. A platform or support
 * account is rejected even if a token row still exists.
 */
export async function resolveMcpActor(
  admin: Db,
  input: { accessToken: string; resource: string; now?: Date },
): Promise<ResolvedActor> {
  const now = input.now ?? new Date();
  let token: Awaited<ReturnType<typeof findAccessToken>>;
  try {
    token = await findAccessToken(admin, input.accessToken);
  } catch {
    return { ok: false, status: 503 };
  }
  if (!token) return { ok: false, status: 401 };

  const { data: userResult, error: userError } = await admin.auth.admin.getUserById(token.userId);
  if (userError || !userResult.user) return { ok: false, status: 401 };
  const claims = extractClaims(userResult.user);
  const blocked = mcpConnectionBlockReason(claims);

  const { data: membership, error: membershipError } = await admin
    .from('tenant_memberships')
    .select('tenant_id, role, role_id, is_active')
    .eq('user_id', token.userId)
    .eq('tenant_id', token.tenantId)
    .eq('is_active', true)
    .maybeSingle();
  if (membershipError) return { ok: false, status: 503 };

  const decision = accessTokenDecision({
    found: true,
    expired: new Date(token.accessExpiresAt).getTime() <= now.getTime(),
    tokenRevoked: token.tokenRevoked,
    grantRevoked: token.grantRevoked,
    resourceMatches: token.resource === input.resource,
    blocked: blocked != null,
    membershipActive: Boolean(membership) && membership?.tenant_id === token.tenantId,
  });
  if (decision !== 'ok' || !membership || !isTenantRole(membership.role)) {
    return { ok: false, status: blocked ? 403 : 401 };
  }

  const permissions = await resolveMembershipPermissions(admin, {
    tenantId: membership.tenant_id,
    role: membership.role,
    roleId: membership.role_id,
  });
  const scope = storedGrantScope(token.scope);
  if (!scope) return { ok: false, status: 401 };
  const actor = actorFromMembership({
    userId: token.userId,
    membershipTenantId: membership.tenant_id,
    role: membership.role,
    permissions,
    scope,
    grantId: token.grantId,
  });
  void touchGrant(admin, token.grantId).catch(() => undefined);
  return { ok: true, actor, grantId: token.grantId };
}
