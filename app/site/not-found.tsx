import type { Metadata } from 'next';
import RootNotFound from '@/app/not-found';
import { TENANT_SITE_NOT_FOUND_TITLE } from '@/lib/marketing/tenantSiteMetadata';

export const metadata: Metadata = {
  title: { absolute: TENANT_SITE_NOT_FOUND_TITLE },
  robots: { index: false, follow: false },
};

export default function TenantSiteNotFound() {
  return <RootNotFound />;
}
