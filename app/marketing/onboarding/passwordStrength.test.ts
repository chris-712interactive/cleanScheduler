import { describe, expect, it } from 'vitest';
import { TRIAL_PASSWORD_MIN_LENGTH, TRIAL_PASSWORD_REQUIREMENTS } from './passwordStrength';

describe('trial password requirements', () => {
  it('lists the same 8-character and match rules the signup action enforces', () => {
    expect(TRIAL_PASSWORD_MIN_LENGTH).toBe(8);
    expect(TRIAL_PASSWORD_REQUIREMENTS).toEqual([
      'Use at least 8 characters.',
      'Password and confirmation must match.',
    ]);
  });
});
