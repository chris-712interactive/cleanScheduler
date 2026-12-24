import { describe, expect, it } from 'vitest';
import {
  adminPlatformTicketPushPath,
  customerPortalThreadPushPath,
  customerThreadPushPath,
  isSafeSupportPushPath,
  tenantPlatformTicketPushPath,
} from '@/lib/messaging/supportPushPaths';

const threadId = '11111111-1111-4111-8111-111111111111';

describe('support push paths', () => {
  it('builds the three support destinations', () => {
    expect(customerThreadPushPath(threadId)).toBe(`/messages?thread=${threadId}`);
    expect(customerPortalThreadPushPath(threadId)).toBe(`/messages/${threadId}`);
    expect(tenantPlatformTicketPushPath(threadId)).toBe(`/settings/support?ticket=${threadId}`);
    expect(adminPlatformTicketPushPath(threadId)).toBe(`/support?ticket=${threadId}`);
  });

  it('rejects off-origin and extra query paths', () => {
    expect(isSafeSupportPushPath('//evil.example/messages')).toBe(false);
    expect(isSafeSupportPushPath('https://evil.example/messages')).toBe(false);
    expect(isSafeSupportPushPath(`/messages?thread=${threadId}&next=/admin`)).toBe(false);
    expect(isSafeSupportPushPath('/messages')).toBe(false);
    expect(isSafeSupportPushPath(`/messages/${threadId}/extra`)).toBe(false);
    expect(customerThreadPushPath('not-a-uuid')).toBeNull();
    expect(customerPortalThreadPushPath('not-a-uuid')).toBeNull();
  });
});
