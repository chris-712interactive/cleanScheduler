import type { MarketingFaqItem } from '@/lib/marketing/homepageContent';
import type { SeoPageSection } from '@/lib/marketing/seoContent/types';
import {
  isTenantSiteColorScheme,
  isTenantSiteTemplate,
  parseTenantSiteHexColor,
  type TenantSiteColorScheme,
  type TenantSiteTemplate,
} from '@/lib/tenantSite/siteTheme';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TAG_RE = /<\/?[a-zA-Z][^>]*>/g;
const SCRIPT_BLOCK_RE = /<script[\s\S]*?<\/script>/gi;
const UNSAFE_SCHEME_RE = /^(javascript|data|vbscript):/i;

export const WEBSITE_TEXT_LIMITS = {
  short: 120,
  medium: 240,
  long: 2000,
  section: 4000,
} as const;

/** Strip tags and script blocks. Website copy is stored and rendered as plain text. */
export function sanitizeWebsitePlainText(
  raw: unknown,
  max: number = WEBSITE_TEXT_LIMITS.long,
): string {
  const stripped = String(raw ?? '')
    .replace(SCRIPT_BLOCK_RE, '')
    .replace(TAG_RE, '')
    .replace(/\u0000/g, '')
    .trim();
  return stripped.length > max ? stripped.slice(0, max) : stripped;
}

export function sanitizeWebsiteSections(raw: unknown): SeoPageSection[] {
  if (!Array.isArray(raw)) return [];

  return raw
    .map((entry) => {
      const section = entry as SeoPageSection;
      const title = sanitizeWebsitePlainText(section.title, WEBSITE_TEXT_LIMITS.medium);
      const paragraphs = Array.isArray(section.paragraphs)
        ? section.paragraphs
            .map((value) => sanitizeWebsitePlainText(value, WEBSITE_TEXT_LIMITS.section))
            .filter(Boolean)
        : [];
      const bullets = Array.isArray(section.bullets)
        ? section.bullets
            .map((value) => sanitizeWebsitePlainText(value, WEBSITE_TEXT_LIMITS.medium))
            .filter(Boolean)
        : [];
      return { title, paragraphs, bullets };
    })
    .filter(
      (section) => section.title || section.paragraphs.length > 0 || section.bullets.length > 0,
    );
}

export function sanitizeWebsiteFaq(raw: unknown): MarketingFaqItem[] {
  if (!Array.isArray(raw)) return [];

  return raw
    .map((entry) => {
      const item = entry as MarketingFaqItem;
      return {
        question: sanitizeWebsitePlainText(item.question, WEBSITE_TEXT_LIMITS.medium),
        answer: sanitizeWebsitePlainText(item.answer, WEBSITE_TEXT_LIMITS.section),
      };
    })
    .filter((item) => item.question && item.answer);
}

export function parseWebsiteSlug(raw: unknown): string | { error: string } {
  const slug = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (!slug) return { error: 'Slug is required.' };
  if (slug.length > 80 || !SLUG_RE.test(slug)) {
    return { error: 'Use a slug of lowercase letters, numbers, and hyphens.' };
  }
  return slug;
}

export function parseWebsiteCtaHref(
  raw: unknown,
  fallback = '/contact',
): string | { error: string } {
  const value = String(raw ?? '').trim() || fallback;
  if (value.length > 300) return { error: 'That link is too long.' };
  if (UNSAFE_SCHEME_RE.test(value) || value.startsWith('//') || /[\s<>\\]/.test(value)) {
    return { error: 'Use a site path or an https, mailto, or tel link.' };
  }
  if (
    value.startsWith('/') ||
    value.startsWith('#') ||
    /^(https?:|mailto:|tel:)/i.test(value) ||
    SLUG_RE.test(value)
  ) {
    return value;
  }
  return { error: 'Use a site path or an https, mailto, or tel link.' };
}

export function parseWebsiteEmail(raw: unknown): string | null | { error: string } {
  const value = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (!value) return null;
  if (value.length > 200 || !EMAIL_RE.test(value)) {
    return { error: 'Enter a valid contact email.' };
  }
  return value;
}

export function parseWebsitePhone(raw: unknown): string | null | { error: string } {
  const value = sanitizeWebsitePlainText(raw, 40);
  if (!value) return null;
  if (!/^[0-9+().\-\s]+$/.test(value)) {
    return { error: 'Enter a valid contact phone.' };
  }
  return value;
}

export function parseWebsiteTemplate(raw: unknown): TenantSiteTemplate | { error: string } {
  const value = String(raw ?? '').trim();
  if (!isTenantSiteTemplate(value)) return { error: 'Choose a valid site template.' };
  return value;
}

export function parseWebsiteColorScheme(raw: unknown): TenantSiteColorScheme | { error: string } {
  const value = String(raw ?? '').trim();
  if (!isTenantSiteColorScheme(value)) return { error: 'Choose a valid color scheme.' };
  return value;
}

export function parseWebsiteAccentHex(
  raw: unknown,
  required: boolean,
): string | null | { error: string } {
  const value = String(raw ?? '').trim();
  if (!value) {
    if (required) return { error: 'Enter a hex color such as #0D9488.' };
    return null;
  }
  const hex = parseTenantSiteHexColor(value);
  if (!hex) return { error: 'Enter a hex color such as #0D9488.' };
  return hex;
}

export function websitePlainField(
  raw: unknown,
  label: string,
  max: number,
  required = false,
): string | { error: string } {
  if (raw != null && typeof raw !== 'string' && typeof raw !== 'number') {
    return { error: `${label} must be text.` };
  }
  const value = sanitizeWebsitePlainText(raw, max);
  if (required && !value) return { error: `${label} is required.` };
  return value;
}
