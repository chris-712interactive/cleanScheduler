import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { OutboundSuppressedError, logOutboundSuppressed } from '@/lib/outbound/suppression';
import {
  QUICKBOOKS_AUTHORIZE_URL,
  QUICKBOOKS_REVOKE_URL,
  QUICKBOOKS_SCOPE,
  QUICKBOOKS_TOKEN_URL,
  type QuickBooksEnvironment,
} from '@/lib/quickbooks/config';
import { isQuickBooksOutboundAllowed } from '@/lib/quickbooks/outbound';

export const QUICKBOOKS_STATE_COOKIE = 'qbo_oauth_state';
export const QUICKBOOKS_STATE_TTL_MS = 10 * 60 * 1000;

export type QuickBooksTokenSet = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  refreshExpiresIn: number;
};

export function createQuickBooksOAuthState(): string {
  return randomBytes(32).toString('base64url');
}

export function hashQuickBooksOAuthState(state: string): string {
  return createHash('sha256').update(state).digest('hex');
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export type OAuthCallbackDecision =
  { ok: true } | { ok: false; reason: 'missing' | 'mismatch' | 'expired' | 'reused' };

export function evaluateOAuthCallback(input: {
  cookieState: string | null;
  queryState: string | null;
  stored: { stateHash: string; expiresAt: string; consumedAt: string | null } | null;
  now: Date;
}): OAuthCallbackDecision {
  const cookie = input.cookieState?.trim() ?? '';
  const query = input.queryState?.trim() ?? '';
  if (!cookie || !query) return { ok: false, reason: 'missing' };
  if (!safeEqual(cookie, query)) return { ok: false, reason: 'mismatch' };
  if (!input.stored) return { ok: false, reason: 'missing' };
  if (!safeEqual(hashQuickBooksOAuthState(query), input.stored.stateHash)) {
    return { ok: false, reason: 'mismatch' };
  }
  if (input.stored.consumedAt) return { ok: false, reason: 'reused' };
  if (Date.parse(input.stored.expiresAt) <= input.now.getTime()) {
    return { ok: false, reason: 'expired' };
  }
  return { ok: true };
}

export function quickBooksAuthorizeUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL(QUICKBOOKS_AUTHORIZE_URL);
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', QUICKBOOKS_SCOPE);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('state', input.state);
  return url.toString();
}

export function quickBooksRedirectUri(origin: string): string {
  return `${origin.replace(/\/$/, '')}/api/quickbooks/callback`;
}

type FetchLike = typeof fetch;

function basicAuth(clientId: string, clientSecret: string): string {
  return `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
}

function readTokenPayload(json: unknown): QuickBooksTokenSet {
  const body = json as {
    access_token?: unknown;
    refresh_token?: unknown;
    expires_in?: unknown;
    x_refresh_token_expires_in?: unknown;
  };
  if (typeof body.access_token !== 'string' || typeof body.refresh_token !== 'string') {
    throw new Error('QuickBooks token response was incomplete.');
  }
  const expiresIn = Number(body.expires_in);
  const refreshExpiresIn = Number(body.x_refresh_token_expires_in);
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    expiresIn: Number.isFinite(expiresIn) ? expiresIn : 3600,
    refreshExpiresIn: Number.isFinite(refreshExpiresIn) ? refreshExpiresIn : 8_726_400,
  };
}

async function postToken(input: {
  clientId: string;
  clientSecret: string;
  body: URLSearchParams;
  operation: string;
  fetchImpl?: FetchLike;
}): Promise<QuickBooksTokenSet> {
  if (!isQuickBooksOutboundAllowed({ targetUrl: QUICKBOOKS_TOKEN_URL })) {
    logOutboundSuppressed('quickbooks', input.operation);
    throw new OutboundSuppressedError();
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  const response = await fetchImpl(QUICKBOOKS_TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: basicAuth(input.clientId, input.clientSecret),
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: input.body,
  });
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(`QuickBooks token request failed (${response.status}).`);
  }
  return readTokenPayload(json);
}

export async function exchangeQuickBooksCode(input: {
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
  fetchImpl?: FetchLike;
}): Promise<QuickBooksTokenSet> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: input.code,
    redirect_uri: input.redirectUri,
  });
  return postToken({ ...input, body, operation: 'oauth.exchange' });
}

export async function refreshQuickBooksAccessToken(input: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  fetchImpl?: FetchLike;
}): Promise<QuickBooksTokenSet> {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: input.refreshToken,
  });
  return postToken({ ...input, body, operation: 'oauth.refresh' });
}

export function accessTokenNeedsRefresh(expiresAt: string, now: Date): boolean {
  return Date.parse(expiresAt) <= now.getTime() + 60_000;
}

export async function revokeQuickBooksToken(input: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  fetchImpl?: FetchLike;
}): Promise<void> {
  if (!isQuickBooksOutboundAllowed({ targetUrl: QUICKBOOKS_REVOKE_URL })) {
    logOutboundSuppressed('quickbooks', 'oauth.revoke');
    throw new OutboundSuppressedError();
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  const response = await fetchImpl(QUICKBOOKS_REVOKE_URL, {
    method: 'POST',
    headers: {
      Authorization: basicAuth(input.clientId, input.clientSecret),
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ token: input.refreshToken }),
  });
  if (!response.ok && response.status !== 400) {
    throw new Error(`QuickBooks token revoke failed (${response.status}).`);
  }
}

export function quickBooksEnvironmentLabel(environment: QuickBooksEnvironment): string {
  return environment === 'production' ? 'Production' : 'Sandbox';
}
