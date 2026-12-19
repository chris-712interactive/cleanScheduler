import type { CSSProperties } from 'react';
import { DEFAULT_BRAND_COLOR } from '@/lib/tenant/tenantBusinessSettings';

export const TENANT_SITE_TEMPLATES = ['classic', 'modern', 'editorial'] as const;
export type TenantSiteTemplate = (typeof TENANT_SITE_TEMPLATES)[number];

export const TENANT_SITE_COLOR_SCHEMES = [
  'brand',
  'ocean',
  'forest',
  'slate',
  'sunset',
  'plum',
  'custom',
] as const;
export type TenantSiteColorScheme = (typeof TENANT_SITE_COLOR_SCHEMES)[number];

export type TenantSiteTemplateOption = {
  id: TenantSiteTemplate;
  label: string;
  description: string;
};

export type TenantSiteColorSchemeOption = {
  id: TenantSiteColorScheme;
  label: string;
  description: string;
  /** Preview swatch when not using tenant brand color */
  accent: string;
};

export const TENANT_SITE_TEMPLATE_OPTIONS: TenantSiteTemplateOption[] = [
  {
    id: 'classic',
    label: 'Classic',
    description:
      'Centered hero, card grid, and a balanced layout that works for any cleaning brand.',
  },
  {
    id: 'modern',
    label: 'Modern',
    description:
      'Split hero with a trust panel, alternating sections, and a sharper visual rhythm.',
  },
  {
    id: 'editorial',
    label: 'Editorial',
    description: 'Typography-led layout with generous whitespace and refined section accents.',
  },
];

const PRESET_ACCENTS: Record<Exclude<TenantSiteColorScheme, 'brand' | 'custom'>, string> = {
  ocean: '#0284c7',
  forest: '#059669',
  slate: '#334155',
  sunset: '#c2410c',
  plum: '#7c3aed',
};

export const TENANT_SITE_COLOR_SCHEME_OPTIONS: TenantSiteColorSchemeOption[] = [
  {
    id: 'brand',
    label: 'Your brand color',
    description: 'Uses the accent color from Business settings.',
    accent: DEFAULT_BRAND_COLOR,
  },
  {
    id: 'ocean',
    label: 'Ocean',
    description: 'Fresh blue tones for a clean, professional feel.',
    accent: PRESET_ACCENTS.ocean,
  },
  {
    id: 'forest',
    label: 'Forest',
    description: 'Natural greens suited to eco-friendly or residential brands.',
    accent: PRESET_ACCENTS.forest,
  },
  {
    id: 'slate',
    label: 'Slate',
    description: 'Neutral charcoal-blue for a polished corporate look.',
    accent: PRESET_ACCENTS.slate,
  },
  {
    id: 'sunset',
    label: 'Sunset',
    description: 'Warm orange accents that feel friendly and approachable.',
    accent: PRESET_ACCENTS.sunset,
  },
  {
    id: 'plum',
    label: 'Plum',
    description: 'Rich purple tones for a premium boutique presence.',
    accent: PRESET_ACCENTS.plum,
  },
  {
    id: 'custom',
    label: 'Custom',
    description: 'Pick any accent color for this website.',
    accent: DEFAULT_BRAND_COLOR,
  },
];

const HEX_COLOR = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/** Strict hex parser for website accents. Rejects rgb(), names, and CSS payloads. */
export function parseTenantSiteHexColor(raw: string | null | undefined): string | null {
  const value = raw?.trim() ?? '';
  if (!HEX_COLOR.test(value)) return null;

  const hex = value.slice(1);
  if (hex.length === 3) {
    const [red, green, blue] = hex.split('');
    return `#${red}${red}${green}${green}${blue}${blue}`.toUpperCase();
  }
  return `#${hex}`.toUpperCase();
}

export function isTenantSiteTemplate(value: string): value is TenantSiteTemplate {
  return (TENANT_SITE_TEMPLATES as readonly string[]).includes(value);
}

export function isTenantSiteColorScheme(value: string): value is TenantSiteColorScheme {
  return (TENANT_SITE_COLOR_SCHEMES as readonly string[]).includes(value);
}

function safeAccent(raw: string | null | undefined, fallback: string): string {
  return parseTenantSiteHexColor(raw) ?? fallback;
}

export function resolveTenantSiteAccentColor(
  colorScheme: TenantSiteColorScheme,
  brandColor: string,
  customAccentColor?: string | null,
): string {
  const brand = safeAccent(brandColor, DEFAULT_BRAND_COLOR);

  if (colorScheme === 'custom') {
    return safeAccent(customAccentColor, brand);
  }
  if (colorScheme === 'brand') {
    return brand;
  }
  return PRESET_ACCENTS[colorScheme];
}

export function tenantSiteAccentHover(accent: string): string {
  const hex = parseTenantSiteHexColor(accent) ?? DEFAULT_BRAND_COLOR;
  const channels = [hex.slice(1, 3), hex.slice(3, 5), hex.slice(5, 7)].map((part) =>
    Math.max(0, Math.round(Number.parseInt(part, 16) * 0.82)),
  );
  return `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

export function resolveTenantSiteThemeStyle(
  template: TenantSiteTemplate,
  colorScheme: TenantSiteColorScheme,
  brandColor: string,
  customAccentColor?: string | null,
): CSSProperties {
  const accent = resolveTenantSiteAccentColor(colorScheme, brandColor, customAccentColor);

  return {
    ['--tenant-brand' as string]: accent,
    ['--tenant-brand-hover' as string]: tenantSiteAccentHover(accent),
    ['--tenant-site-template' as string]: template,
  };
}
