import { describe, expect, it } from 'vitest';
import {
  suggestWorkspaceSlug,
  trialOwnerEmailError,
  WORKSPACE_SLUG_HTML_PATTERN,
} from '@/lib/marketing/trialSignupValidation';

describe('trialOwnerEmailError', () => {
  it('rejects the word invalid on the details step', () => {
    expect(trialOwnerEmailError('invalid')).toBe('Enter a valid email address.');
  });

  it('accepts a normal owner email', () => {
    expect(trialOwnerEmailError('owner@example.test')).toBeNull();
  });
});

describe('suggestWorkspaceSlug', () => {
  it('builds a slug from the business name', () => {
    expect(suggestWorkspaceSlug('Acme Cleaning Co')).toBe('acme-cleaning-co');
  });
});

describe('WORKSPACE_SLUG_HTML_PATTERN', () => {
  it('compiles as a browser regular expression', () => {
    expect(() => new RegExp(WORKSPACE_SLUG_HTML_PATTERN)).not.toThrow();
    expect(new RegExp(WORKSPACE_SLUG_HTML_PATTERN).test('spectacular-clean')).toBe(true);
  });
});
