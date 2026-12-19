'use client';

import { useActionState, useEffect, useState } from 'react';
import { ColorField } from '@/components/ui/ColorField';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import { SettingsSaveButton } from '../SettingsSaveButton';
import {
  TENANT_SITE_COLOR_SCHEME_OPTIONS,
  TENANT_SITE_TEMPLATE_OPTIONS,
  parseTenantSiteHexColor,
  type TenantSiteColorScheme,
  type TenantSiteTemplate,
} from '@/lib/tenantSite/siteTheme';
import { updateWebsiteAppearanceAction, type WebsiteActionState } from './actions';
import styles from './website-settings.module.scss';

export function WebsiteAppearancePanel({
  tenantSlug,
  siteTemplate,
  colorScheme,
  customAccentColor,
  brandColor,
}: {
  tenantSlug: string;
  siteTemplate: TenantSiteTemplate;
  colorScheme: TenantSiteColorScheme;
  customAccentColor: string | null;
  brandColor: string;
}) {
  const [state, formAction, pending] = useActionState<WebsiteActionState, FormData>(
    updateWebsiteAppearanceAction,
    {},
  );
  useFeedbackToast({ error: state.error, success: state.success, pending });

  const initialCustom = parseTenantSiteHexColor(customAccentColor) ?? brandColor;
  const [selectedScheme, setSelectedScheme] = useState<TenantSiteColorScheme>(colorScheme);
  const [customColor, setCustomColor] = useState(initialCustom);

  useEffect(() => {
    setSelectedScheme(colorScheme);
    setCustomColor(parseTenantSiteHexColor(customAccentColor) ?? brandColor);
  }, [brandColor, colorScheme, customAccentColor]);

  return (
    <section className={styles.setupCard}>
      <form action={formAction} className={styles.appearanceForm}>
        <input type="hidden" name="tenant_slug" value={tenantSlug} />

        <header className={styles.sectionHeaderCompact}>
          <div>
            <h2 className={styles.sectionTitle}>Appearance</h2>
            <p className={styles.sectionLead}>Layout template and accent color.</p>
          </div>
          <SettingsSaveButton
            pending={pending}
            saved={Boolean(state.success)}
            idleLabel="Save"
            pendingLabel="Saving…"
          />
        </header>

        <div className={styles.appearanceGroup}>
          <h3 className={styles.appearanceLabel}>Layout template</h3>
          <div className={styles.templateGrid} role="radiogroup" aria-label="Layout template">
            {TENANT_SITE_TEMPLATE_OPTIONS.map((option) => (
              <label key={option.id} className={styles.templateOption} title={option.description}>
                <input
                  type="radio"
                  name="site_template"
                  value={option.id}
                  defaultChecked={siteTemplate === option.id}
                  className={styles.hiddenChoice}
                />
                <span className={styles.templatePreview} data-template={option.id} aria-hidden />
                <span className={styles.templateTitle}>{option.label}</span>
              </label>
            ))}
          </div>
        </div>

        <div className={styles.appearanceGroup}>
          <h3 className={styles.appearanceLabel}>Color scheme</h3>
          <div className={styles.schemeGrid} role="radiogroup" aria-label="Color scheme">
            {TENANT_SITE_COLOR_SCHEME_OPTIONS.map((option) => {
              const swatch =
                option.id === 'brand'
                  ? brandColor || option.accent
                  : option.id === 'custom'
                    ? parseTenantSiteHexColor(customColor) || option.accent
                    : option.accent;
              const label =
                option.id === 'brand' ? 'Brand' : option.id === 'custom' ? 'Custom' : option.label;

              return (
                <label key={option.id} className={styles.schemeOption} title={option.description}>
                  <input
                    type="radio"
                    name="color_scheme"
                    value={option.id}
                    checked={selectedScheme === option.id}
                    onChange={() => setSelectedScheme(option.id)}
                    className={styles.hiddenChoice}
                  />
                  <span
                    className={styles.schemeSwatch}
                    style={{ backgroundColor: swatch }}
                    aria-hidden
                  />
                  <span className={styles.schemeTitle}>{label}</span>
                </label>
              );
            })}
          </div>
        </div>

        <div className={styles.appearanceGroup}>
          <ColorField
            id="custom_accent_color"
            name="custom_accent_color"
            label="Custom accent color"
            value={customColor}
            onChange={(value) => {
              setCustomColor(value);
              setSelectedScheme('custom');
            }}
            hint="Pick a color or type a hex code such as #0D9488. Custom is used when that scheme is selected."
          />
        </div>
      </form>
    </section>
  );
}
