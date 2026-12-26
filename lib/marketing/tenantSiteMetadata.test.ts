import { describe, expect, it } from 'vitest';
import { TENANT_SITE_NOT_FOUND_TITLE, tenantSiteNotFoundMetadata } from './tenantSiteMetadata';

describe('tenantSiteNotFoundMetadata', () => {
  it('uses a not-found title instead of the unpublished site default', () => {
    const metadata = tenantSiteNotFoundMetadata();
    expect(metadata.title).toEqual({ absolute: TENANT_SITE_NOT_FOUND_TITLE });
    expect(TENANT_SITE_NOT_FOUND_TITLE).not.toBe('Cleaning services');
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });
});
