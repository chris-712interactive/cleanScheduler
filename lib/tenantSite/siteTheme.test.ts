import { describe, expect, it } from 'vitest';
import {
  parseTenantSiteHexColor,
  resolveTenantSiteAccentColor,
  resolveTenantSiteThemeStyle,
  tenantSiteAccentHover,
} from '@/lib/tenantSite/siteTheme';

describe('parseTenantSiteHexColor', () => {
  it('normalizes 3- and 6-digit hex colors', () => {
    expect(parseTenantSiteHexColor('#0d9488')).toBe('#0D9488');
    expect(parseTenantSiteHexColor('  #abc  ')).toBe('#AABBCC');
  });

  it('rejects rgb, names, and CSS injection payloads', () => {
    expect(parseTenantSiteHexColor('rgb(13, 148, 136)')).toBeNull();
    expect(parseTenantSiteHexColor('teal')).toBeNull();
    expect(parseTenantSiteHexColor('#0D9488;background:url(javascript:alert(1))')).toBeNull();
    expect(parseTenantSiteHexColor('#0D9488;--x:red')).toBeNull();
    expect(parseTenantSiteHexColor('')).toBeNull();
    expect(parseTenantSiteHexColor(null)).toBeNull();
  });
});

describe('resolveTenantSiteAccentColor', () => {
  it('uses the tenant brand color for the brand scheme', () => {
    expect(resolveTenantSiteAccentColor('brand', '#ff0000')).toBe('#FF0000');
  });

  it('uses curated presets and ignores a stored custom color', () => {
    expect(resolveTenantSiteAccentColor('ocean', '#ff0000', '#112233')).toBe('#0284c7');
    expect(resolveTenantSiteAccentColor('forest', '#123456', '#112233')).toBe('#059669');
  });

  it('uses a validated custom color and falls back when it is missing', () => {
    expect(resolveTenantSiteAccentColor('custom', '#ff0000', '#12abef')).toBe('#12ABEF');
    expect(resolveTenantSiteAccentColor('custom', '#ff0000', 'not-a-color')).toBe('#FF0000');
    expect(resolveTenantSiteAccentColor('custom', 'nope', null)).toBe('#0D9488');
  });

  it('does not pass through an invalid brand color', () => {
    expect(resolveTenantSiteAccentColor('brand', 'red; background:url(x)')).toBe('#0D9488');
  });
});

describe('resolveTenantSiteThemeStyle', () => {
  it('sets accent and hover variables from the resolved scheme', () => {
    expect(resolveTenantSiteThemeStyle('modern', 'forest', '#123456')).toMatchObject({
      '--tenant-brand': '#059669',
      '--tenant-site-template': 'modern',
    });
    expect(resolveTenantSiteThemeStyle('classic', 'custom', '#123456', '#336699')).toMatchObject({
      '--tenant-brand': '#336699',
      '--tenant-brand-hover': tenantSiteAccentHover('#336699'),
    });
  });
});
