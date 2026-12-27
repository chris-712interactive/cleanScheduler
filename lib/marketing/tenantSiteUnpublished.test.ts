import { describe, expect, it } from 'vitest';
import {
  TENANT_SITE_BOOKING_CTA_LABEL,
  tenantSiteUnpublishedMetadata,
} from './tenantSiteUnpublished';

describe('tenantSiteUnpublishedMetadata', () => {
  it('uses the tenant business name as the absolute title', () => {
    const metadata = tenantSiteUnpublishedMetadata('QA Residential Cleaning');
    expect(metadata.title).toEqual({ absolute: 'QA Residential Cleaning' });
    expect(metadata.applicationName).toBe('QA Residential Cleaning');
    expect(JSON.stringify(metadata.title)).not.toContain('Clean Scheduler');
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it('keeps the booking call to action label', () => {
    expect(TENANT_SITE_BOOKING_CTA_LABEL).toBe('Request a quote / Book');
  });
});
