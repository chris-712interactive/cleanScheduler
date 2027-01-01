const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function trialOwnerEmailError(email: string): string | null {
  const trimmed = email.trim();
  if (!trimmed) return 'Enter the owner email.';
  if (!EMAIL_RE.test(trimmed)) return 'Enter a valid email address.';
  return null;
}

/** Turn a business name into a workspace slug candidate. */
export function suggestWorkspaceSlug(businessName: string): string {
  const slug = businessName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 63)
    .replace(/-+$/g, '');
  if (slug.length < 3) return slug;
  if (!/^[a-z0-9]/.test(slug) || !/[a-z0-9]$/.test(slug)) {
    return slug.replace(/^-+|-+$/g, '');
  }
  return slug;
}

/** HTML pattern attribute. One backslash — `\\-` is invalid in the browser regex engine. */
export const WORKSPACE_SLUG_HTML_PATTERN = '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$';
