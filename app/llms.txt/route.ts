import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { publicEnv } from '@/lib/env';
import { buildLlmsTxt, isPlatformMarketingApexHost } from '@/lib/marketing/llmsTxt';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';

const PLAIN = { 'Content-Type': 'text/plain; charset=utf-8' };

export async function GET() {
  const host = (await headers()).get('host');
  const apex = publicEnv.NEXT_PUBLIC_APP_DOMAIN;
  if (!isPlatformMarketingApexHost(host, apex)) {
    return new NextResponse('Not found\n', { status: 404, headers: PLAIN });
  }

  const hostname = host!.split(',')[0]!.trim().toLowerCase().split(':')[0] ?? '';
  const apexHost = apex.trim().toLowerCase().split(':')[0] ?? '';
  if (hostname === `www.${apexHost}`) {
    return NextResponse.redirect(`${getPublicOrigin(null)}/llms.txt`, 308);
  }

  return new NextResponse(buildLlmsTxt(getPublicOrigin(null)), {
    headers: {
      ...PLAIN,
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
