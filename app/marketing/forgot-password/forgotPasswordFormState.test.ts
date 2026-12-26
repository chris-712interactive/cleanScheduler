import { describe, expect, it } from 'vitest';
import { forgotPasswordFormLocked } from './forgotPasswordFormState';

describe('forgotPasswordFormLocked', () => {
  it('disables email and submit when outbound email is suppressed', () => {
    expect(forgotPasswordFormLocked(true)).toEqual({
      emailDisabled: true,
      submitDisabled: true,
    });
  });

  it('leaves the form usable when reset email can send', () => {
    expect(forgotPasswordFormLocked(false)).toEqual({
      emailDisabled: false,
      submitDisabled: false,
    });
  });
});
