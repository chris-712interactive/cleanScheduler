import type { SupabaseClient } from '@supabase/supabase-js';
import { sendNotification, WebPushError } from 'web-push';
import type { Database } from '@/lib/supabase/database.types';
import { isPlatformAdminRole } from '@/lib/auth/platformRoles';
import type { AppRole } from '@/lib/auth/types';
import { serverEnv } from '@/lib/env';
import type { SupportPushAudience } from '@/lib/messaging/supportPushAccess';
import { isSafeSupportPushPath } from '@/lib/messaging/supportPushPaths';
import { isMissingSupportPushTable } from '@/lib/messaging/supportPushStore';
import { isOutboundSuppressed } from '@/lib/outbound/suppression';

type Admin = SupabaseClient<Database>;

const PUSH_TTL_SECONDS = 60 * 60 * 24;
const PUSH_TIMEOUT_MS = 4000;
const MAX_TARGETS = 100;

export type SupportPushTarget = {
  id: string;
  endpoint: string;
  p256dh: string;
  authKey: string;
};

export type SupportPushSendResult =
  { ok: true; statusCode: number } | { ok: false; statusCode: number | null };

export type SupportPushDelivery = {
  sent: number;
  pruned: number;
  skipped: 'suppressed' | 'unconfigured' | 'unsafe-path' | null;
};

type VapidConfig = {
  subject: string;
  publicKey: string;
  privateKey: string;
};

export function isVapidSubject(value: string): boolean {
  if (value.length > 300) return false;
  if (value.toLowerCase().startsWith('mailto:')) {
    const address = value.slice('mailto:'.length);
    return /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(address);
  }
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function readSupportPushConfig():
  { configured: false } | ({ configured: true } & VapidConfig) {
  const publicKey = serverEnv.VAPID_PUBLIC_KEY?.trim() ?? '';
  const privateKey = serverEnv.VAPID_PRIVATE_KEY?.trim() ?? '';
  const subject = serverEnv.VAPID_SUBJECT?.trim() ?? '';
  if (!publicKey || !privateKey || !isVapidSubject(subject)) return { configured: false };
  return { configured: true, publicKey, privateKey, subject };
}

export function supportPushTopic(tag: string): string {
  const compact = tag.replace(/[^A-Za-z0-9]/g, '').slice(0, 32);
  return compact || 'support';
}

const APP_ROLES = new Set<AppRole>(['super_admin', 'admin', 'sales', 'employee', 'customer']);

/**
 * Platform-admin push uses Auth `app_metadata.app_role` only.
 * `user_metadata` is editable by the signed-in user and is ignored.
 */
export function isActivePlatformAdminAppMetadata(appMetadata: unknown): boolean {
  if (!appMetadata || typeof appMetadata !== 'object') return false;
  const role = (appMetadata as { app_role?: unknown }).app_role;
  if (typeof role !== 'string' || !APP_ROLES.has(role as AppRole)) return false;
  return isPlatformAdminRole(role as AppRole);
}

function isActiveOfficeRole(role: string, isActive: boolean): boolean {
  return isActive && (role === 'owner' || role === 'admin');
}

/**
 * Sends one payload to already loaded subscriptions.
 * `suppressed` and `configured` are decided by the caller before a push client is used.
 * 404 and 410 delete that subscription. Other failures stay on the row.
 */
export async function deliverSupportPushNotifications(input: {
  suppressed: boolean;
  configured: boolean;
  path: string;
  title: string;
  body: string;
  tag: string;
  targets: SupportPushTarget[];
  send: (target: SupportPushTarget, body: string, topic: string) => Promise<SupportPushSendResult>;
  remove: (id: string) => Promise<void>;
}): Promise<SupportPushDelivery> {
  if (input.suppressed) return { sent: 0, pruned: 0, skipped: 'suppressed' };
  if (!input.configured) return { sent: 0, pruned: 0, skipped: 'unconfigured' };
  if (!isSafeSupportPushPath(input.path)) return { sent: 0, pruned: 0, skipped: 'unsafe-path' };

  const payload = JSON.stringify({
    title: input.title.slice(0, 120),
    body: input.body.slice(0, 240),
    path: input.path,
    tag: input.tag.slice(0, 80),
  });
  const topic = supportPushTopic(input.tag);
  const outcomes = await Promise.all(
    input.targets.slice(0, MAX_TARGETS).map(async (target) => {
      try {
        const result = await input.send(target, payload, topic);
        if (result.ok) return { sent: 1, pruned: 0 };
        if (result.statusCode === 404 || result.statusCode === 410) {
          await input.remove(target.id);
          return { sent: 0, pruned: 1 };
        }
        return { sent: 0, pruned: 0 };
      } catch (error) {
        console.error('[supportPush] send failed', error instanceof Error ? error.name : 'Error');
        return { sent: 0, pruned: 0 };
      }
    }),
  );

  return {
    sent: outcomes.reduce((sum, item) => sum + item.sent, 0),
    pruned: outcomes.reduce((sum, item) => sum + item.pruned, 0),
    skipped: null,
  };
}

type PushSubscriptionCandidate = {
  id: string;
  endpoint: string;
  p256dh: string;
  auth_key: string;
  user_id: string;
};

async function deleteSubscriptionIds(admin: Admin, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const { error } = await admin.from('support_push_subscriptions').delete().in('id', ids);
  if (error) console.error('[supportPush] stale subscription was not removed');
}

async function eligibleOfficeUserIds(
  admin: Admin,
  tenantId: string,
  userIds: string[],
): Promise<{ ok: true; userIds: Set<string> } | { ok: false; unavailable: boolean }> {
  if (userIds.length === 0) return { ok: true, userIds: new Set() };
  const { data, error } = await admin
    .from('tenant_memberships')
    .select('user_id, role, is_active')
    .eq('tenant_id', tenantId)
    .in('user_id', userIds);
  if (error) return { ok: false, unavailable: isMissingSupportPushTable(error) };
  const eligible = new Set<string>();
  for (const row of data ?? []) {
    if (isActiveOfficeRole(row.role, row.is_active)) eligible.add(row.user_id);
  }
  return { ok: true, userIds: eligible };
}

async function platformAdminStillActive(
  admin: Admin,
  userId: string,
): Promise<'yes' | 'no' | 'unknown'> {
  const { data, error } = await admin.auth.admin.getUserById(userId);
  if (error || !data?.user) {
    const status =
      error && typeof error === 'object' && 'status' in error
        ? Number((error as { status?: number }).status)
        : null;
    const message = error?.message ?? '';
    if (status === 404 || /not found/i.test(message) || (!error && !data.user)) return 'no';
    return 'unknown';
  }
  return isActivePlatformAdminAppMetadata(data.user.app_metadata) ? 'yes' : 'no';
}

function toTarget(row: PushSubscriptionCandidate): SupportPushTarget {
  return {
    id: row.id,
    endpoint: row.endpoint,
    p256dh: row.p256dh,
    authKey: row.auth_key,
  };
}

async function customerPortalStillEligible(
  admin: Admin,
  userId: string,
  tenantId: string | null,
): Promise<'yes' | 'no' | 'unknown'> {
  const { data: identity, error: identityError } = await admin
    .from('customer_identities')
    .select('id')
    .eq('auth_user_id', userId)
    .maybeSingle();
  if (identityError) return 'unknown';
  if (!identity) return 'no';
  if (!tenantId) return 'yes';

  const { data: link, error: linkError } = await admin
    .from('customer_tenant_links')
    .select('id')
    .eq('customer_identity_id', identity.id)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (linkError) return 'unknown';
  if (link) return 'yes';

  const { data: customer, error: customerError } = await admin
    .from('customers')
    .select('id')
    .eq('customer_identity_id', identity.id)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (customerError) return 'unknown';
  return customer ? 'yes' : 'no';
}

export async function loadSupportPushTargets(
  admin: Admin,
  filter: {
    audience: SupportPushAudience;
    tenantId: string | null;
    excludeUserId: string | null;
    targetUserId?: string | null;
  },
): Promise<{ ok: true; targets: SupportPushTarget[] } | { ok: false; unavailable: boolean }> {
  let query = admin
    .from('support_push_subscriptions')
    .select('id, endpoint, p256dh, auth_key, user_id, tenant_id')
    .eq('audience', filter.audience);
  if (filter.audience === 'customer_portal') {
    const targetUserId = filter.targetUserId?.trim() ?? '';
    if (!targetUserId) return { ok: true, targets: [] };
    query = query.eq('user_id', targetUserId);
  } else {
    query = filter.tenantId ? query.eq('tenant_id', filter.tenantId) : query.is('tenant_id', null);
  }
  if (filter.excludeUserId) query = query.neq('user_id', filter.excludeUserId);

  const { data, error } = await query.limit(MAX_TARGETS);
  if (error) return { ok: false, unavailable: isMissingSupportPushTable(error) };
  const rows = (data ?? []) as Array<PushSubscriptionCandidate & { tenant_id: string | null }>;
  if (rows.length === 0) return { ok: true, targets: [] };

  if (filter.audience === 'customer_portal') {
    const inScope = rows.filter(
      (row) => row.tenant_id === null || row.tenant_id === filter.tenantId,
    );
    const byKey = new Map<string, 'yes' | 'no' | 'unknown'>();
    await Promise.all(
      [...new Set(inScope.map((row) => `${row.user_id}:${row.tenant_id ?? ''}`))].map(
        async (key) => {
          const [userId, tenantKey] = key.split(':');
          byKey.set(
            key,
            await customerPortalStillEligible(admin, userId ?? '', tenantKey ? tenantKey : null),
          );
        },
      ),
    );
    const stale = inScope.filter(
      (row) => byKey.get(`${row.user_id}:${row.tenant_id ?? ''}`) === 'no',
    );
    await deleteSubscriptionIds(
      admin,
      stale.map((row) => row.id),
    );
    return {
      ok: true,
      targets: inScope
        .filter((row) => byKey.get(`${row.user_id}:${row.tenant_id ?? ''}`) === 'yes')
        .map(toTarget),
    };
  }

  if (filter.audience === 'tenant_office') {
    if (!filter.tenantId) {
      await deleteSubscriptionIds(
        admin,
        rows.map((row) => row.id),
      );
      return { ok: true, targets: [] };
    }
    const eligible = await eligibleOfficeUserIds(admin, filter.tenantId, [
      ...new Set(rows.map((row) => row.user_id)),
    ]);
    if (!eligible.ok) return eligible;
    const stale = rows.filter((row) => !eligible.userIds.has(row.user_id));
    await deleteSubscriptionIds(
      admin,
      stale.map((row) => row.id),
    );
    return {
      ok: true,
      targets: rows.filter((row) => eligible.userIds.has(row.user_id)).map(toTarget),
    };
  }

  const byUser = new Map<string, 'yes' | 'no' | 'unknown'>();
  await Promise.all(
    [...new Set(rows.map((row) => row.user_id))].map(async (userId) => {
      byUser.set(userId, await platformAdminStillActive(admin, userId));
    }),
  );
  const stale = rows.filter((row) => byUser.get(row.user_id) === 'no');
  await deleteSubscriptionIds(
    admin,
    stale.map((row) => row.id),
  );
  return {
    ok: true,
    targets: rows.filter((row) => byUser.get(row.user_id) === 'yes').map(toTarget),
  };
}

async function sendWithVapid(
  config: VapidConfig,
  target: SupportPushTarget,
  body: string,
  topic: string,
): Promise<SupportPushSendResult> {
  try {
    const result = await sendNotification(
      {
        endpoint: target.endpoint,
        keys: { p256dh: target.p256dh, auth: target.authKey },
      },
      body,
      {
        TTL: PUSH_TTL_SECONDS,
        timeout: PUSH_TIMEOUT_MS,
        urgency: 'normal',
        topic,
        vapidDetails: {
          subject: config.subject,
          publicKey: config.publicKey,
          privateKey: config.privateKey,
        },
      },
    );
    return { ok: true, statusCode: result.statusCode };
  } catch (error) {
    const statusCode =
      error instanceof WebPushError
        ? error.statusCode
        : error && typeof error === 'object' && 'statusCode' in error
          ? Number((error as { statusCode?: number }).statusCode)
          : null;
    if (statusCode === 404 || statusCode === 410) {
      return { ok: false, statusCode };
    }
    throw error;
  }
}

async function removeSubscription(admin: Admin, id: string): Promise<void> {
  const { error } = await admin.from('support_push_subscriptions').delete().eq('id', id);
  if (error) console.error('[supportPush] expired subscription was not removed');
}

/**
 * Loads operator subscriptions and sends a closed-tab alert.
 * Returns without throwing. Message saves stay successful when push fails.
 */
export async function dispatchSupportPushAlert(
  admin: Admin,
  input: {
    audience: SupportPushAudience;
    tenantId: string | null;
    excludeUserId: string | null;
    title: string;
    body: string;
    path: string;
    tag: string;
    targetUserId?: string | null;
  },
): Promise<SupportPushDelivery> {
  try {
    const suppressed = isOutboundSuppressed();
    const config = readSupportPushConfig();
    if (suppressed || !config.configured) {
      return deliverSupportPushNotifications({
        suppressed,
        configured: config.configured,
        path: input.path,
        title: input.title,
        body: input.body,
        tag: input.tag,
        targets: [],
        send: async () => ({ ok: true, statusCode: 201 }),
        remove: async () => {},
      });
    }

    const loaded = await loadSupportPushTargets(admin, {
      audience: input.audience,
      tenantId: input.tenantId,
      excludeUserId: input.excludeUserId,
      targetUserId: input.targetUserId ?? null,
    });
    if (!loaded.ok) return { sent: 0, pruned: 0, skipped: null };

    return await deliverSupportPushNotifications({
      suppressed: false,
      configured: true,
      path: input.path,
      title: input.title,
      body: input.body,
      tag: input.tag,
      targets: loaded.targets,
      send: (target, body, topic) => sendWithVapid(config, target, body, topic),
      remove: (id) => removeSubscription(admin, id),
    });
  } catch (error) {
    console.error('[supportPush] dispatch failed', error instanceof Error ? error.name : 'Error');
    return { sent: 0, pruned: 0, skipped: null };
  }
}
