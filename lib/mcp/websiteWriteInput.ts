import { parseRecordId } from '@/lib/mcp/access';
import { parseIdempotencyKey, rejectWorkspaceArgument } from '@/lib/mcp/writeInput';
import {
  parseWebsiteAccentHex,
  parseWebsiteColorScheme,
  parseWebsiteCtaHref,
  parseWebsiteEmail,
  parseWebsitePhone,
  parseWebsiteSlug,
  parseWebsiteTemplate,
  sanitizeWebsiteFaq,
  sanitizeWebsiteSections,
  websitePlainField,
  WEBSITE_TEXT_LIMITS,
} from '@/lib/tenantSite/websiteEditorInput';
import type { TenantSiteColorScheme, TenantSiteTemplate } from '@/lib/tenantSite/siteTheme';
import type { MarketingFaqItem } from '@/lib/marketing/homepageContent';
import type { SeoPageSection } from '@/lib/marketing/seoContent/types';

export type UpdateWebsiteInput = {
  idempotencyKey: string | null;
  isPublished?: boolean;
  siteTemplate?: TenantSiteTemplate;
  colorScheme?: TenantSiteColorScheme;
  customAccentColor?: string | null;
  defaultCtaLabel?: string;
  defaultCtaHref?: string;
  contactEmail?: string | null;
  contactPhone?: string | null;
  serviceAreaSummary?: string | null;
};

export type UpdateWebsitePageInput = {
  pageId: string;
  idempotencyKey: string | null;
  slug?: string;
  status?: 'draft' | 'published';
  metaTitle?: string;
  metaDescription?: string;
  eyebrow?: string;
  headline?: string;
  lead?: string;
  sections?: SeoPageSection[];
  faq?: MarketingFaqItem[];
  ctaTitle?: string | null;
  ctaLead?: string | null;
  locationName?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
};

function optionalBoolean(
  args: Record<string, unknown>,
  key: string,
): boolean | undefined | { error: string } {
  if (!(key in args)) return undefined;
  if (typeof args[key] !== 'boolean') return { error: `${key} must be true or false.` };
  return args[key];
}

function optionalPlain(
  args: Record<string, unknown>,
  key: string,
  max: number,
): string | undefined | { error: string } {
  if (!(key in args)) return undefined;
  return websitePlainField(args[key], key, max);
}

export function parseUpdateWebsite(
  args: Record<string, unknown>,
): UpdateWebsiteInput | { error: string } {
  const workspace = rejectWorkspaceArgument(args);
  if (workspace) return { error: workspace };
  const idempotencyKey = parseIdempotencyKey(args.idempotency_key, false);
  if (idempotencyKey && typeof idempotencyKey !== 'string') return idempotencyKey;

  const input: UpdateWebsiteInput = { idempotencyKey };
  const published = optionalBoolean(args, 'is_published');
  if (published && typeof published === 'object') return published;
  if (typeof published === 'boolean') input.isPublished = published;

  if ('site_template' in args) {
    const template = parseWebsiteTemplate(args.site_template);
    if (typeof template !== 'string') return template;
    input.siteTemplate = template;
  }
  if ('color_scheme' in args) {
    const scheme = parseWebsiteColorScheme(args.color_scheme);
    if (typeof scheme !== 'string') return scheme;
    input.colorScheme = scheme;
  }
  if ('custom_accent_color' in args) {
    const hex = parseWebsiteAccentHex(args.custom_accent_color, false);
    if (hex && typeof hex !== 'string') return hex;
    input.customAccentColor = hex;
  }
  if (
    input.colorScheme === 'custom' &&
    !input.customAccentColor &&
    !('custom_accent_color' in args)
  ) {
    // Existing stored hex is checked at write time.
  } else if (
    input.colorScheme === 'custom' &&
    'custom_accent_color' in args &&
    !input.customAccentColor
  ) {
    return { error: 'Enter a hex color such as #0D9488.' };
  }

  const ctaLabel = optionalPlain(args, 'default_cta_label', 80);
  if (ctaLabel && typeof ctaLabel === 'object') return ctaLabel;
  if (typeof ctaLabel === 'string') input.defaultCtaLabel = ctaLabel || 'Request a quote';

  if ('default_cta_href' in args) {
    const href = parseWebsiteCtaHref(args.default_cta_href);
    if (typeof href !== 'string') return href;
    input.defaultCtaHref = href;
  }
  if ('contact_email' in args) {
    const email = parseWebsiteEmail(args.contact_email);
    if (email && typeof email !== 'string') return email;
    input.contactEmail = email;
  }
  if ('contact_phone' in args) {
    const phone = parseWebsitePhone(args.contact_phone);
    if (phone && typeof phone !== 'string') return phone;
    input.contactPhone = phone;
  }
  const area = optionalPlain(args, 'service_area_summary', 240);
  if (area && typeof area === 'object') return area;
  if (typeof area === 'string') input.serviceAreaSummary = area || null;

  const changed = Object.keys(input).filter((key) => key !== 'idempotencyKey');
  if (changed.length === 0) return { error: 'Send at least one website field to update.' };
  return input;
}

export function parseUpdateWebsitePage(
  args: Record<string, unknown>,
): UpdateWebsitePageInput | { error: string } {
  const workspace = rejectWorkspaceArgument(args);
  if (workspace) return { error: workspace };
  const pageId = parseRecordId(typeof args.page_id === 'string' ? args.page_id : null);
  if (typeof pageId !== 'string') return pageId;
  const idempotencyKey = parseIdempotencyKey(args.idempotency_key, false);
  if (idempotencyKey && typeof idempotencyKey !== 'string') return idempotencyKey;

  const input: UpdateWebsitePageInput = { pageId, idempotencyKey };
  if ('slug' in args) {
    const slug = parseWebsiteSlug(args.slug);
    if (typeof slug !== 'string') return slug;
    input.slug = slug;
  }
  if ('status' in args) {
    if (args.status !== 'draft' && args.status !== 'published') {
      return { error: 'status must be draft or published.' };
    }
    input.status = args.status;
  }

  const fields: Array<[keyof UpdateWebsitePageInput, string, number]> = [
    ['metaTitle', 'meta_title', 120],
    ['metaDescription', 'meta_description', 320],
    ['eyebrow', 'eyebrow', 120],
    ['headline', 'headline', 200],
    ['lead', 'lead', WEBSITE_TEXT_LIMITS.long],
  ];
  for (const [target, key, max] of fields) {
    const value = optionalPlain(args, key, max);
    if (value && typeof value === 'object') return value;
    if (typeof value === 'string') {
      (input[target] as string) = value;
    }
  }

  if ('sections' in args) {
    if (!Array.isArray(args.sections)) return { error: 'sections must be a list.' };
    input.sections = sanitizeWebsiteSections(args.sections);
  }
  if ('faq' in args) {
    if (!Array.isArray(args.faq)) return { error: 'faq must be a list.' };
    input.faq = sanitizeWebsiteFaq(args.faq);
  }

  const nullable: Array<[keyof UpdateWebsitePageInput, string, number]> = [
    ['ctaTitle', 'cta_title', 160],
    ['ctaLead', 'cta_lead', 400],
    ['locationName', 'location_name', 120],
    ['city', 'city', 80],
    ['state', 'state', 40],
    ['postalCode', 'postal_code', 20],
  ];
  for (const [target, key, max] of nullable) {
    const value = optionalPlain(args, key, max);
    if (value && typeof value === 'object') return value;
    if (typeof value === 'string') {
      (input[target] as string | null) = value || null;
    }
  }

  const changed = Object.keys(input).filter((key) => key !== 'pageId' && key !== 'idempotencyKey');
  if (changed.length === 0) return { error: 'Send at least one page field to update.' };
  return input;
}
