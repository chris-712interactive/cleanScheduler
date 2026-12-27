import type { Metadata } from 'next';

export function tenantSiteUnpublishedMetadata(tenantName: string): Metadata {
  const name = tenantName.trim() || 'Cleaning company';
  return {
    title: { absolute: name },
    description: `${name} has not published this website yet.`,
    applicationName: name,
    robots: { index: false, follow: false },
  };
}

export const TENANT_SITE_BOOKING_CTA_LABEL = 'Request a quote / Book';
