-- Custom accent hex for tenant marketing websites.
-- color_scheme stays an enum of presets plus custom. The hex lives in
-- custom_accent_color because the enum cannot store a free color.
-- Apply by hand after 0163. Do not apply this file from an agent.

alter type public.tenant_marketing_site_color_scheme add value if not exists 'custom';

alter table public.tenant_marketing_site_settings
  add column if not exists custom_accent_color text;

alter table public.tenant_marketing_site_settings
  drop constraint if exists tenant_marketing_site_settings_custom_accent_color_hex;

alter table public.tenant_marketing_site_settings
  add constraint tenant_marketing_site_settings_custom_accent_color_hex
  check (
    custom_accent_color is null
    or custom_accent_color ~ '^#[0-9A-F]{6}$'
  );

comment on column public.tenant_marketing_site_settings.custom_accent_color is
  'Uppercase #RRGGBB accent used when color_scheme is custom. Ignored for preset schemes.';

comment on column public.tenant_marketing_site_settings.color_scheme is
  'Accent palette for the public site. brand uses the tenant brand_color; custom uses custom_accent_color; others are curated presets.';
