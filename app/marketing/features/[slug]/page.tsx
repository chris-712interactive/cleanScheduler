import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SeoMarketingPage } from '@/components/marketing/SeoMarketingPage';
import { PRODUCT_NAME } from '@/lib/legal/site';
import {
  FEATURE_PAGES,
  buildPageMetadata,
  getSeoMarketingPageBySlug,
} from '@/lib/marketing/seoContent';

type PageProps = {
  params: Promise<{ slug: string }>;
};

export function generateStaticParams() {
  return FEATURE_PAGES.map((page) => ({ slug: page.slug }));
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const page = getSeoMarketingPageBySlug('features', slug);
  if (!page) return { title: { absolute: PRODUCT_NAME } };
  return buildPageMetadata(page);
}

export default async function FeaturesSegmentPage({ params }: PageProps) {
  const { slug } = await params;
  const page = getSeoMarketingPageBySlug('features', slug);
  if (!page) notFound();
  return <SeoMarketingPage page={page} />;
}
