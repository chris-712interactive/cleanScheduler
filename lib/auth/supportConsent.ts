import { MASQUERADE_CLOCK_SKEW_MS, MASQUERADE_MAX_DURATION_MS } from '@/lib/auth/masqueradeSession';

/** Owner-chosen windows. The database check allows only these three. */
export const SUPPORT_CONSENT_DURATIONS_MINUTES = [60, 240, 1440] as const;

export type SupportConsentDurationMinutes = (typeof SUPPORT_CONSENT_DURATIONS_MINUTES)[number];

export type SupportConsentGrantClock = {
  id?: string;
  tenant_id: string;
  expires_at: string;
  revoked_at: string | null;
};

export type SupportAccessKind = 'none' | 'active' | 'expired' | 'revoked' | 'in_session';

const DURATION_LABEL: Record<SupportConsentDurationMinutes, string> = {
  60: '1 hour',
  240: '4 hours',
  1440: '24 hours',
};

export function supportConsentDurationLabel(minutes: SupportConsentDurationMinutes): string {
  return DURATION_LABEL[minutes];
}

export function parseSupportConsentDuration(raw: string): SupportConsentDurationMinutes | null {
  const minutes = Number(raw);
  if (!SUPPORT_CONSENT_DURATIONS_MINUTES.includes(minutes as SupportConsentDurationMinutes)) {
    return null;
  }
  return minutes as SupportConsentDurationMinutes;
}

/** True when this grant still lets support start or keep a session. */
export function supportConsentGrantIsLive(
  grant: SupportConsentGrantClock | null | undefined,
  expected: { tenantId: string; nowMs: number },
): boolean {
  if (!grant) return false;
  if (grant.tenant_id !== expected.tenantId) return false;
  if (grant.revoked_at) return false;
  const expires = new Date(grant.expires_at).getTime();
  if (!Number.isFinite(expires)) return false;
  return expires > expected.nowMs;
}

/** Open session row still inside the one-hour support clock. */
export function supportSessionClockOpen(
  session: { started_at: string | null; ended_at: string | null } | null | undefined,
  nowMs: number,
): boolean {
  if (!session || session.ended_at || !session.started_at) return false;
  const started = new Date(session.started_at).getTime();
  if (!Number.isFinite(started)) return false;
  const elapsed = nowMs - started;
  if (elapsed < -MASQUERADE_CLOCK_SKEW_MS) return false;
  return elapsed <= MASQUERADE_MAX_DURATION_MS;
}

export function describeSupportAccess(input: {
  grant: SupportConsentGrantClock | null;
  sessionOpen: boolean;
  tenantId: string;
  nowMs: number;
}): SupportAccessKind {
  const grant = input.grant;
  if (!grant || grant.tenant_id !== input.tenantId) {
    return input.sessionOpen ? 'in_session' : 'none';
  }
  if (grant.revoked_at) {
    return input.sessionOpen ? 'in_session' : 'revoked';
  }
  if (!supportConsentGrantIsLive(grant, { tenantId: input.tenantId, nowMs: input.nowMs })) {
    return input.sessionOpen ? 'in_session' : 'expired';
  }
  return input.sessionOpen ? 'in_session' : 'active';
}

export function endedSupportSessionsFromRevoke(
  payload: unknown,
): Array<{ sessionId: string; adminUserId: string }> {
  if (!payload || typeof payload !== 'object') return [];
  const ended = (payload as { ended?: unknown }).ended;
  if (!Array.isArray(ended)) return [];
  const rows: Array<{ sessionId: string; adminUserId: string }> = [];
  for (const item of ended) {
    if (!item || typeof item !== 'object') continue;
    const sessionId = (item as { session_id?: unknown }).session_id;
    const adminUserId = (item as { admin_user_id?: unknown }).admin_user_id;
    if (typeof sessionId === 'string' && typeof adminUserId === 'string') {
      rows.push({ sessionId, adminUserId });
    }
  }
  return rows;
}

/** Browser path stored on a support page-view row. Query strings are dropped. */
export function sanitizeSupportAuditPath(raw: string): string | null {
  const path = raw.split('?')[0]?.split('#')[0]?.trim() ?? '';
  if (!path.startsWith('/')) return null;
  if (path.length > 120) return null;
  if (!/^\/[A-Za-z0-9/_-]*$/.test(path)) return null;
  return path;
}

const VIEW_DEDUPE_MS = 2 * 60 * 1000;

export function shouldRecordSupportPageView(
  latest: { action: string; detail: string | null; created_at: string } | null,
  path: string,
  nowMs: number,
): boolean {
  if (!latest || latest.action !== 'view' || latest.detail !== path) return true;
  const at = new Date(latest.created_at).getTime();
  if (!Number.isFinite(at)) return true;
  return nowMs - at >= VIEW_DEDUPE_MS;
}

export function supportAuditActionLabel(action: string): string {
  switch (action) {
    case 'consent.grant':
      return 'Support access allowed';
    case 'consent.revoke':
      return 'Support access revoked';
    case 'session.start':
      return 'Support session started';
    case 'session.handoff':
      return 'Support signed in on this workspace';
    case 'session.end':
      return 'Support session ended';
    case 'session.revoke':
      return 'Support session ended by the workspace';
    case 'view':
      return 'Page opened';
    default:
      return action;
  }
}

export function supportSchemaMissing(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205' || error.code === '42883') return true;
  const message = error.message ?? '';
  return (
    /schema cache|does not exist/i.test(message) &&
    /tenant_support_access_grants|masquerade_session_actions|grant_tenant_support_access|revoke_tenant_support_access/i.test(
      message,
    )
  );
}
