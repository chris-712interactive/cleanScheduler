import { withSentryConfig } from '@sentry/nextjs/config';
import type { NextConfig } from 'next';
import path from 'node:path';
import { buildSecurityHeaders } from './lib/security/responseHeaders';

const securityHeaders = buildSecurityHeaders({
  appEnv: process.env.NEXT_PUBLIC_APP_ENV,
  vercelEnv: process.env.VERCEL_ENV,
});

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Avatar uploads: originals may be large; Sharp compresses to ≤2MB before Storage.
  // Multipart bodies are larger than raw file bytes — leave headroom.
  experimental: {
    serverActions: {
      bodySizeLimit: '12mb',
    },
  },
  allowedDevOrigins: ['*.lvh.me', 'lvh.me'],
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '*.supabase.co',
        pathname: '/storage/v1/object/public/**',
      },
    ],
  },
  sassOptions: {
    loadPaths: [path.join(process.cwd(), 'styles')],
    silenceDeprecations: ['legacy-js-api'],
  },
  serverExternalPackages: ['web-push', 'pdfkit'],
  async headers() {
    return [
      {
        source: '/:path*',
        headers: securityHeaders,
      },
      {
        source: '/',
        headers: securityHeaders,
      },
      {
        source: '/support-push-sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: '/.well-known/oauth-protected-resource',
        destination: '/api/mcp/oauth/protected-resource',
      },
      {
        source: '/.well-known/oauth-protected-resource/api/mcp',
        destination: '/api/mcp/oauth/protected-resource',
      },
      {
        source: '/.well-known/oauth-authorization-server',
        destination: '/api/mcp/oauth/authorization-server',
      },
    ];
  },
  // typedRoutes is intentionally disabled during the scaffold phase. We'll
  // re-enable once the route tree is stable so we don't have to cast every
  // forward-looking <Link href> through `as never`.
  // experimental: { typedRoutes: true },
};

const sentryAuthToken = process.env.SENTRY_AUTH_TOKEN;

export default withSentryConfig(config, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  silent: !process.env.CI,
  authToken: sentryAuthToken,
  sourcemaps: {
    disable: !sentryAuthToken,
  },
});
