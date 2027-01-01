import { describe, expect, it } from 'vitest';
import {
  auditActionLabel,
  personDisplayName,
  workspaceDisplayName,
} from '@/lib/admin/auditLogDisplay';

describe('auditActionLabel', () => {
  it('turns stored action names into readable labels', () => {
    expect(auditActionLabel('tenant.subscription_granted')).toBe('Admin granted a plan');
    expect(auditActionLabel('masquerade.start')).toBe('Support session started');
  });

  it('falls back to a spaced form for unknown actions', () => {
    expect(auditActionLabel('custom.unknown_event')).toBe('custom · unknown event');
  });
});

describe('personDisplayName', () => {
  it('prefers a display name, then a legal name, then email', () => {
    expect(personDisplayName({ displayName: 'Ada', email: 'ada@example.test' })).toBe('Ada');
    expect(personDisplayName({ firstName: 'Ada', lastName: 'Lovelace' })).toBe('Ada Lovelace');
    expect(personDisplayName({ email: 'ada@example.test' })).toBe('ada@example.test');
    expect(personDisplayName({ fallback: 'user-1' })).toBe('user-1');
  });
});

describe('workspaceDisplayName', () => {
  it('shows the workspace name and slug together', () => {
    expect(workspaceDisplayName({ name: 'Sparkle', slug: 'sparkle' })).toBe('Sparkle (sparkle)');
    expect(workspaceDisplayName({ fallback: 'tenant-1' })).toBe('tenant-1');
  });
});
