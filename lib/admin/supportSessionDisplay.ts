import { supportConsentGrantIsLive, supportSessionClockOpen } from '@/lib/auth/supportConsent';

export type SupportSessionDisplayStatus = 'Open' | 'Ended' | 'Expired';

export function supportSessionDisplayStatus(input: {
  startedAt: string | null;
  endedAt: string | null;
  tenantId: string;
  grant: {
    tenant_id: string;
    expires_at: string;
    revoked_at: string | null;
  } | null;
  nowMs: number;
}): SupportSessionDisplayStatus {
  if (input.endedAt) return 'Ended';
  const clockOpen = supportSessionClockOpen(
    { started_at: input.startedAt, ended_at: input.endedAt },
    input.nowMs,
  );
  const consentLive = supportConsentGrantIsLive(input.grant, {
    tenantId: input.tenantId,
    nowMs: input.nowMs,
  });
  if (clockOpen && consentLive) return 'Open';
  return 'Expired';
}
