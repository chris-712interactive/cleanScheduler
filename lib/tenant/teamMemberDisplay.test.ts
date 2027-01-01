import { describe, expect, it } from 'vitest';
import { teamRoleLabelFromAssignment } from '@/lib/tenant/teamMemberDisplay';

describe('teamRoleLabelFromAssignment', () => {
  it('labels the built-in office staff role instead of the viewer base role', () => {
    expect(
      teamRoleLabelFromAssignment({
        role: 'viewer',
        roleName: 'Office staff',
        roleSlug: 'office-staff',
      }),
    ).toBe('Office staff');
  });

  it('keeps the built-in viewer label when no office staff role is assigned', () => {
    expect(teamRoleLabelFromAssignment({ role: 'viewer' })).toBe('Viewer');
  });
});
