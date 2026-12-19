# Tenant website colors

Website appearance lives on `/settings/website`. The public renderer is `components/tenantSite/TenantSitePage.tsx`. Accent resolution is `lib/tenantSite/siteTheme.ts`.

## What was going wrong

Saving a color scheme wrote `tenant_marketing_site_settings.color_scheme`, but the public page often kept the platform teal.

- `.tenant-site-canvas` reapplies the light theme mixin, which resets `--color-brand-primary`. If that rule wins over the page shell, `--tenant-brand` never reaches buttons and links.
- The shell used `--color-brand-primary: var(--tenant-brand, var(--color-brand-primary))`, a self-reference that is unnecessary once the accent is always set.
- `updateWebsiteAppearanceAction` revalidated only `/tenant/settings/website`. Public pages are rewritten to `/site`, so that destination layout has to be revalidated too.

The public site canvas now maps `--tenant-brand` onto `--color-brand-primary` (and `--tenant-brand-hover` onto the hover token). Appearance and publish actions call `revalidatePath('/site', 'layout')`.

## Custom colors

`color_scheme` is an enum, so it cannot store a free hex. Migration `0164_tenant_site_custom_accent.sql` adds enum value `custom` and column `custom_accent_color`. Apply it by hand. Do not apply it from an agent.

Precedence:

1. `custom` uses `custom_accent_color` after `parseTenantSiteHexColor`. A missing or invalid value falls back to the tenant brand color, then `#0D9488`.
2. `brand` uses `tenants.brand_color` after the same hex parse.
3. Any other scheme uses the curated preset and ignores the stored custom hex.

The server accepts only `#RGB` or `#RRGGBB`. rgb(), names, and values with `;` or `url(` are rejected. Owners and admins still go through `canManageTeamInvitesAndRoles`, and writes stay scoped by `membership.tenantId`.

The appearance form reuses `ColorField` (native color input plus text). Changing the picker selects the Custom scheme.
