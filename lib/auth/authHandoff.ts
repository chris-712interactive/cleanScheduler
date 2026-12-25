import { createHash, randomBytes } from 'node:crypto';
import {
  parseAllowedRedirectOrigin,
  sanitizeAuthenticationNext,
} from '@/lib/auth/allowedRedirectOrigin';
import { classifyPostLoginHost } from '@/lib/auth/resolvePostLoginDestination';

/** One-time cross-host sign-in handoff. The URL token expires within this window. */
export const AUTH_HANDOFF_TTL_MS = 60 * 1000;

export const AUTH_HANDOFF_PATH = '/auth/handoff';

export type StoredAuthHandoff = {
  id: string;
  tokenHash: string;
  userId: string;
  targetOrigin: string;
  nextPath: string;
  usedPasskey: boolean;
  mfaVerified: boolean;
  expiresAtMs: number;
  consumedAtMs: number | null;
};

export type AuthHandoffUser = {
  email: string | null;
};

export type AuthHandoffDeps = {
  findHandoffByHash: (hash: string) => Promise<StoredAuthHandoff | null>;
  loadUser: (userId: string) => Promise<AuthHandoffUser | null>;
  markConsumed: (id: string, consumedAtIso: string) => Promise<boolean>;
  /** Clears `consumed_at` when the target-host session was not created. */
  releaseConsumed: (id: string) => Promise<void>;
  establishSession: (input: {
    email: string;
    userId: string;
    usedPasskey: boolean;
    mfaVerified: boolean;
  }) => Promise<boolean>;
};

export type RedeemAuthHandoffResult =
  | {
      ok: true;
      nextPath: string;
      usedPasskey: boolean;
      mfaVerified: boolean;
      userId: string;
    }
  | {
      ok: false;
      reason: 'missing' | 'wrong_origin' | 'reused' | 'expired' | 'session_not_established';
    };

export function createAuthHandoffTokenValue(): string {
  return randomBytes(32).toString('base64url');
}

export function hashAuthHandoffToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function authHandoffRedirect(origin: string, token: string): string {
  const url = new URL(AUTH_HANDOFF_PATH, origin);
  url.searchParams.set('handoff', token);
  return url.toString();
}

/** Path stored on the token. Absolute same-site URLs become a path on the target host. */
export function sanitizeAuthHandoffNextPath(raw: string | null | undefined): string {
  const sanitized = sanitizeAuthenticationNext(raw);
  if (sanitized.startsWith('http://') || sanitized.startsWith('https://')) {
    try {
      const url = new URL(sanitized);
      const path = `${url.pathname}${url.search}${url.hash}` || '/';
      return sanitizeAuthenticationNext(path);
    } catch {
      return '/';
    }
  }
  return sanitized.startsWith('/') ? sanitized : '/';
}

/**
 * Browser-facing origin for a handoff redeem. `next start --hostname 0.0.0.0`
 * makes `request.nextUrl.origin` the bind address, so the Host header wins.
 */
export function requestAuthHandoffOrigin(input: {
  hostHeader: string | null;
  forwardedHost: string | null;
  forwardedProto: string | null;
  fallbackOrigin: string;
}): string {
  const host = (input.hostHeader ?? input.forwardedHost)?.split(',')[0]?.trim() ?? '';
  if (host) {
    const proto = (input.forwardedProto ?? '').split(',')[0]?.trim();
    const protocol =
      proto === 'http' || proto === 'https'
        ? proto
        : input.fallbackOrigin.startsWith('https://')
          ? 'https'
          : 'http';
    return `${protocol}://${host}`;
  }
  return normalizeAuthHandoffOrigin(input.fallbackOrigin) ?? input.fallbackOrigin;
}

export function normalizeAuthHandoffOrigin(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    return `${url.protocol}//${url.host}`;
  } catch {
    return null;
  }
}

/**
 * Platform origins that may receive a sign-in handoff: workspace, customer
 * portal, or admin. The marketing apex is same-host and is not a target.
 */
export function isTrustedPlatformAuthHandoffOrigin(origin: string): boolean {
  const allowed = parseAllowedRedirectOrigin(origin);
  if (!allowed) return false;
  const host = classifyPostLoginHost(allowed);
  return host.kind === 'admin' || host.kind === 'customer' || host.kind === 'tenant';
}

export function originsMatch(left: string, right: string): boolean {
  const a = normalizeAuthHandoffOrigin(left);
  const b = normalizeAuthHandoffOrigin(right);
  return Boolean(a && b && a === b);
}

export function authHandoffFromRow(row: {
  id: string;
  token_hash: string;
  user_id: string;
  target_origin: string;
  next_path: string;
  used_passkey: boolean;
  mfa_verified: boolean;
  expires_at: string;
  consumed_at: string | null;
}): StoredAuthHandoff | null {
  const expiresAtMs = new Date(row.expires_at).getTime();
  if (!Number.isFinite(expiresAtMs)) return null;
  const consumedAtMs = row.consumed_at == null ? null : new Date(row.consumed_at).getTime();
  return {
    id: row.id,
    tokenHash: row.token_hash,
    userId: row.user_id,
    targetOrigin: row.target_origin,
    nextPath: row.next_path,
    usedPasskey: row.used_passkey === true,
    mfaVerified: row.mfa_verified === true,
    expiresAtMs,
    consumedAtMs: consumedAtMs == null ? null : Number.isFinite(consumedAtMs) ? consumedAtMs : 0,
  };
}

/**
 * Redeem a one-time sign-in handoff. The raw token is hashed before lookup.
 * A failed check does not mark the token used. If the target-host session is
 * not created, the claim is released so the same URL can be retried until it
 * expires.
 */
export async function redeemAuthHandoff(
  input: { token: string; expectedOrigin: string; nowMs: number },
  deps: AuthHandoffDeps,
): Promise<RedeemAuthHandoffResult> {
  const token = input.token.trim();
  if (!token) return { ok: false, reason: 'missing' };

  const expectedOrigin = normalizeAuthHandoffOrigin(input.expectedOrigin);
  if (!expectedOrigin) return { ok: false, reason: 'wrong_origin' };

  const row = await deps.findHandoffByHash(hashAuthHandoffToken(token));
  if (!row) return { ok: false, reason: 'missing' };
  if (!originsMatch(row.targetOrigin, expectedOrigin)) {
    return { ok: false, reason: 'wrong_origin' };
  }
  if (row.consumedAtMs != null) return { ok: false, reason: 'reused' };
  if (row.expiresAtMs <= input.nowMs) return { ok: false, reason: 'expired' };

  const user = await deps.loadUser(row.userId);
  const email = user?.email?.trim() ?? '';
  if (!email) return { ok: false, reason: 'session_not_established' };

  const marked = await deps.markConsumed(row.id, new Date(input.nowMs).toISOString());
  if (!marked) return { ok: false, reason: 'reused' };

  let established = false;
  try {
    established = await deps.establishSession({
      email,
      userId: row.userId,
      usedPasskey: row.usedPasskey,
      mfaVerified: row.mfaVerified,
    });
  } catch {
    established = false;
  }
  if (!established) {
    try {
      await deps.releaseConsumed(row.id);
    } catch {
      // The token stays consumed if the release fails. The user can sign in again.
    }
    return { ok: false, reason: 'session_not_established' };
  }

  return {
    ok: true,
    nextPath: sanitizeAuthHandoffNextPath(row.nextPath),
    usedPasskey: row.usedPasskey,
    mfaVerified: row.mfaVerified,
    userId: row.userId,
  };
}
