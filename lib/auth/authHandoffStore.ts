import { createAdminClient } from '@/lib/supabase/server';
import { isActiveWhiteLabelPortalOrigin } from '@/lib/auth/whiteLabelRedirectOrigin';
import {
  AUTH_HANDOFF_TTL_MS,
  authHandoffFromRow,
  createAuthHandoffTokenValue,
  hashAuthHandoffToken,
  isTrustedPlatformAuthHandoffOrigin,
  normalizeAuthHandoffOrigin,
  redeemAuthHandoff,
  sanitizeAuthHandoffNextPath,
  type RedeemAuthHandoffResult,
} from '@/lib/auth/authHandoff';

export async function trustedAuthHandoffOrigin(
  raw: string | null | undefined,
): Promise<string | null> {
  const origin = normalizeAuthHandoffOrigin(raw);
  if (!origin) return null;
  if (isTrustedPlatformAuthHandoffOrigin(origin)) return origin;
  if (await isActiveWhiteLabelPortalOrigin(origin)) return origin;
  return null;
}

async function deleteExpiredAuthHandoffTokens(
  admin: ReturnType<typeof createAdminClient>,
): Promise<void> {
  try {
    await admin.from('auth_handoff_tokens').delete().lt('expires_at', new Date().toISOString());
  } catch {
    // Cleanup is opportunistic. Mint and redeem still proceed.
  }
}

export async function createAuthHandoffToken(input: {
  userId: string;
  targetOrigin: string;
  nextPath: string;
  usedPasskey: boolean;
  mfaVerified: boolean;
}): Promise<string | null> {
  const targetOrigin = await trustedAuthHandoffOrigin(input.targetOrigin);
  if (!targetOrigin) return null;

  const token = createAuthHandoffTokenValue();
  const admin = createAdminClient();
  await deleteExpiredAuthHandoffTokens(admin);
  const { error } = await admin.from('auth_handoff_tokens').insert({
    token_hash: hashAuthHandoffToken(token),
    user_id: input.userId,
    target_origin: targetOrigin,
    next_path: sanitizeAuthHandoffNextPath(input.nextPath),
    used_passkey: input.usedPasskey,
    mfa_verified: input.mfaVerified,
    expires_at: new Date(Date.now() + AUTH_HANDOFF_TTL_MS).toISOString(),
  });
  if (error) return null;
  return token;
}

export async function redeemStoredAuthHandoff(input: {
  token: string;
  expectedOrigin: string;
  establishSession: (session: {
    email: string;
    userId: string;
    usedPasskey: boolean;
    mfaVerified: boolean;
  }) => Promise<boolean>;
  nowMs?: number;
}): Promise<RedeemAuthHandoffResult> {
  const admin = createAdminClient();
  await deleteExpiredAuthHandoffTokens(admin);
  return redeemAuthHandoff(
    {
      token: input.token,
      expectedOrigin: input.expectedOrigin,
      nowMs: input.nowMs ?? Date.now(),
    },
    {
      findHandoffByHash: async (hash) => {
        const { data, error } = await admin
          .from('auth_handoff_tokens')
          .select(
            'id, token_hash, user_id, target_origin, next_path, used_passkey, mfa_verified, expires_at, consumed_at',
          )
          .eq('token_hash', hash)
          .maybeSingle();
        if (error || !data) return null;
        return authHandoffFromRow(data);
      },
      loadUser: async (userId) => {
        const { data, error } = await admin.auth.admin.getUserById(userId);
        const user = data?.user;
        if (error || !user) return null;
        return { email: user.email ?? null };
      },
      markConsumed: async (id, consumedAtIso) => {
        const { data, error } = await admin
          .from('auth_handoff_tokens')
          .update({ consumed_at: consumedAtIso })
          .eq('id', id)
          .is('consumed_at', null)
          .gt('expires_at', consumedAtIso)
          .select('id')
          .maybeSingle();
        return !error && Boolean(data?.id);
      },
      releaseConsumed: async (id) => {
        const { error } = await admin
          .from('auth_handoff_tokens')
          .update({ consumed_at: null })
          .eq('id', id);
        if (error) throw new Error('auth handoff release failed');
      },
      establishSession: input.establishSession,
    },
  );
}
