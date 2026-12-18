import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import type { SupportPushOperator } from '@/lib/messaging/supportPushAccess';

type Admin = SupabaseClient<Database>;

export type SupportPushSubscriptionInput = {
  endpoint: string;
  p256dh: string;
  authKey: string;
  expirationTime: string | null;
  userAgent: string | null;
};

export type SupportPushWriteError = { code?: string; message: string };

const ENDPOINT_MAX = 2000;
const KEY_PATTERN = /^[A-Za-z0-9_-]+$/;

export function isMissingSupportPushTable(
  error: SupportPushWriteError | null | undefined,
): boolean {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  const message = error.message ?? '';
  return (
    /support_push_subscriptions/i.test(message) && /schema cache|does not exist/i.test(message)
  );
}

export function parseSupportPushSubscriptionBody(
  body: unknown,
  userAgent: string | null,
): { ok: true; subscription: SupportPushSubscriptionInput } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'Enter a browser subscription.' };
  }
  const record = body as {
    endpoint?: unknown;
    expirationTime?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown };
  };
  const endpoint = typeof record.endpoint === 'string' ? record.endpoint.trim() : '';
  const p256dh = typeof record.keys?.p256dh === 'string' ? record.keys.p256dh.trim() : '';
  const authKey = typeof record.keys?.auth === 'string' ? record.keys.auth.trim() : '';

  if (!isHttpsPushEndpoint(endpoint)) {
    return { ok: false, error: 'The browser subscription URL is not valid.' };
  }
  if (!isPushKey(p256dh) || !isPushKey(authKey)) {
    return { ok: false, error: 'The browser subscription keys are not valid.' };
  }

  return {
    ok: true,
    subscription: {
      endpoint,
      p256dh,
      authKey,
      expirationTime: parseExpiration(record.expirationTime),
      userAgent: clipUserAgent(userAgent),
    },
  };
}

function isHttpsPushEndpoint(endpoint: string): boolean {
  if (endpoint.length < 12 || endpoint.length > ENDPOINT_MAX) return false;
  if (!endpoint.startsWith('https://') || endpoint.includes(' ')) return false;
  try {
    const url = new URL(endpoint);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isPushKey(value: string): boolean {
  return value.length >= 16 && value.length <= 200 && KEY_PATTERN.test(value);
}

function parseExpiration(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function clipUserAgent(value: string | null): string | null {
  const trimmed = value?.replace(/\s+/g, ' ').trim() ?? '';
  if (!trimmed) return null;
  return trimmed.slice(0, 300);
}

export async function saveSupportPushSubscription(
  admin: Admin,
  operator: SupportPushOperator,
  subscription: SupportPushSubscriptionInput,
): Promise<{ ok: true } | { ok: false; unavailable: boolean }> {
  const { error } = await admin.from('support_push_subscriptions').upsert(
    {
      user_id: operator.userId,
      audience: operator.audience,
      tenant_id: operator.tenantId,
      endpoint: subscription.endpoint,
      p256dh: subscription.p256dh,
      auth_key: subscription.authKey,
      expiration_time: subscription.expirationTime,
      user_agent: subscription.userAgent,
    },
    { onConflict: 'user_id,endpoint' },
  );
  if (!error) return { ok: true };
  return { ok: false, unavailable: isMissingSupportPushTable(error) };
}

/**
 * Deletes the signed-in user's subscription for this browser.
 * Role is not checked: a demoted or deactivated operator can still turn alerts off.
 * The caller must pass the session user id, not a user id from the request body.
 */
export async function deleteOwnSupportPushSubscription(
  admin: Admin,
  userId: string,
  endpoint: string,
): Promise<{ ok: true } | { ok: false; unavailable: boolean }> {
  const trimmed = endpoint.trim();
  if (!userId || !isHttpsPushEndpoint(trimmed)) return { ok: false, unavailable: false };

  const { error } = await admin
    .from('support_push_subscriptions')
    .delete()
    .eq('user_id', userId)
    .eq('endpoint', trimmed);
  if (!error) return { ok: true };
  return { ok: false, unavailable: isMissingSupportPushTable(error) };
}

export async function listSupportPushEndpoints(
  admin: Admin,
  operator: SupportPushOperator,
): Promise<{ ok: true; endpoints: string[] } | { ok: false; unavailable: boolean }> {
  let query = admin
    .from('support_push_subscriptions')
    .select('endpoint')
    .eq('user_id', operator.userId)
    .eq('audience', operator.audience);
  query =
    operator.tenantId === null
      ? query.is('tenant_id', null)
      : query.eq('tenant_id', operator.tenantId);

  const { data, error } = await query;
  if (error) return { ok: false, unavailable: isMissingSupportPushTable(error) };
  return { ok: true, endpoints: (data ?? []).map((row) => row.endpoint) };
}
