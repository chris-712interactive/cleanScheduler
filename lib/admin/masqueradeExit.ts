const TENANT_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function masqueradeAdminReturnPath(tenantSlug: string | null | undefined): string {
  const slug = tenantSlug?.trim().toLowerCase() ?? '';
  if (!slug || !TENANT_SLUG_RE.test(slug)) return '/tenants';
  return `/tenants/${slug}`;
}

export function masqueradeAdminReturnUrl(
  adminOrigin: string,
  tenantSlug: string | null | undefined,
): string {
  return `${adminOrigin.replace(/\/$/, '')}${masqueradeAdminReturnPath(tenantSlug)}`;
}

export function masqueradeAllowanceEndsAt(input: {
  startedAt: string | null | undefined;
  grantExpiresAt: string | null | undefined;
  maxDurationMs: number;
}): string | null {
  const startedMs = input.startedAt ? new Date(input.startedAt).getTime() : Number.NaN;
  const grantMs = input.grantExpiresAt ? new Date(input.grantExpiresAt).getTime() : Number.NaN;
  const sessionEndMs = Number.isFinite(startedMs) ? startedMs + input.maxDurationMs : Number.NaN;
  const candidates = [sessionEndMs, grantMs].filter((value) => Number.isFinite(value));
  if (candidates.length === 0) return null;
  return new Date(Math.min(...candidates)).toISOString();
}

export function formatMasqueradeRemaining(
  endsAt: string | null | undefined,
  nowMs = Date.now(),
): string | null {
  if (!endsAt) return null;
  const endMs = new Date(endsAt).getTime();
  if (!Number.isFinite(endMs)) return null;
  const minutes = Math.max(0, Math.ceil((endMs - nowMs) / 60_000));
  if (minutes <= 0) return 'ending now';
  if (minutes === 1) return '1 minute left';
  return `${minutes} minutes left`;
}
