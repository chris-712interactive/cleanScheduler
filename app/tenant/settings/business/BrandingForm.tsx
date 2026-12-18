'use client';

import Image from 'next/image';
import { useActionState, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Upload } from 'lucide-react';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import { LOGO_MAX_BYTES } from '@/lib/images/imageFiles';
import { submitServerActionForm } from '@/lib/forms/submitServerActionForm';
import { useServerActionSnapshot } from '@/lib/hooks/useServerActionSnapshot';
import { ColorField } from '@/components/ui/ColorField';
import { SettingsSaveButton } from '../SettingsSaveButton';
import type { TenantBusinessSnapshot } from '@/lib/tenant/tenantBusinessSettings';
import {
  updateBrandingAction,
  uploadTenantLogoAction,
  type BusinessSettingsActionState,
} from './businessActions';
import layoutStyles from './business-settings.module.scss';
import styles from '../settings.module.scss';

const brandingInitial: BusinessSettingsActionState = {};
const logoInitial: BusinessSettingsActionState = {};

function BrandColorForm({
  tenantSlug,
  initialBrandColor,
  readOnly,
}: {
  tenantSlug: string;
  initialBrandColor: string;
  readOnly?: boolean;
}) {
  const [swatchColor, setSwatchColor] = useState(initialBrandColor);
  const [state, action, pending] = useActionState(updateBrandingAction, brandingInitial);
  useFeedbackToast({ error: state.error, success: state.success, pending });

  useEffect(() => {
    setSwatchColor(initialBrandColor);
  }, [initialBrandColor]);

  useServerActionSnapshot(
    state.success,
    state.businessPatch,
    useCallback((patch: Partial<TenantBusinessSnapshot>) => {
      if (patch.brandColor) setSwatchColor(patch.brandColor);
    }, []),
  );

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    submitServerActionForm(event, action);
  };

  return (
    <form onSubmit={handleSubmit} className={layoutStyles.brandingCard}>
      <input type="hidden" name="tenant_slug" value={tenantSlug} />

      <ColorField
        id="brand_color"
        name="brand_color"
        label="Brand color"
        value={swatchColor}
        onChange={setSwatchColor}
        disabled={readOnly}
        hint="Pick a color, or type a hex code or RGB value. Used for buttons, highlights, and branding."
      />

      {!readOnly ? <SettingsSaveButton pending={pending} saved={Boolean(state.success)} /> : null}
    </form>
  );
}

function LogoUploadForm({
  tenantSlug,
  initialLogoUrl,
  readOnly,
}: {
  tenantSlug: string;
  initialLogoUrl: string | null;
  readOnly?: boolean;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [logoUrl, setLogoUrl] = useState(initialLogoUrl);
  const [localError, setLocalError] = useState<string | null>(null);
  const [state, action, pending] = useActionState(uploadTenantLogoAction, logoInitial);
  const error = localError || state.error;
  useFeedbackToast({ error, success: state.success, pending });

  useEffect(() => {
    setLogoUrl(initialLogoUrl);
  }, [initialLogoUrl]);

  useServerActionSnapshot(
    state.success,
    state.businessPatch,
    useCallback((patch: Partial<TenantBusinessSnapshot>) => {
      if (patch.logoUrl) setLogoUrl(patch.logoUrl);
    }, []),
  );

  useEffect(() => {
    if (state.success) {
      formRef.current?.reset();
    }
  }, [state.success]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    const selected = new FormData(event.currentTarget).get('logo');
    if (selected instanceof File && selected.size > LOGO_MAX_BYTES) {
      event.preventDefault();
      setLocalError('Logo must be 2MB or smaller.');
      return;
    }
    setLocalError(null);
    submitServerActionForm(event, action);
  };

  return (
    <form ref={formRef} onSubmit={handleSubmit} className={layoutStyles.brandingCard}>
      <input type="hidden" name="tenant_slug" value={tenantSlug} />

      <span className={styles.fieldLabel}>Logo</span>
      {logoUrl ? (
        <div className={styles.logoPreviewWrap}>
          <Image
            key={logoUrl}
            src={logoUrl}
            alt="Current workspace logo"
            width={120}
            height={48}
            className={styles.logoPreview}
            unoptimized
          />
        </div>
      ) : null}
      {error ? <p className={styles.error}>{error}</p> : null}
      {!readOnly ? (
        <label className={styles.logoDropzone}>
          <input type="file" name="logo" accept="image/png,image/jpeg,image/svg+xml,image/webp" />
          <Upload size={24} aria-hidden />
          <span className={styles.logoDropzoneTitle}>Upload your logo</span>
          <span className={styles.logoDropzoneHint}>PNG, JPG or SVG (max. 2MB)</span>
          <SettingsSaveButton
            pending={pending}
            saved={Boolean(state.success)}
            idleLabel="Upload logo"
            pendingLabel="Uploading…"
            savedLabel="Uploaded"
          />
        </label>
      ) : null}
    </form>
  );
}

export function BrandingForm({
  tenantSlug,
  snapshot,
  readOnly,
}: {
  tenantSlug: string;
  snapshot: TenantBusinessSnapshot;
  readOnly?: boolean;
}) {
  return (
    <div className={layoutStyles.brandingGrid}>
      <BrandColorForm
        tenantSlug={tenantSlug}
        initialBrandColor={snapshot.brandColor}
        readOnly={readOnly}
      />
      <LogoUploadForm
        tenantSlug={tenantSlug}
        initialLogoUrl={snapshot.logoUrl}
        readOnly={readOnly}
      />
    </div>
  );
}
