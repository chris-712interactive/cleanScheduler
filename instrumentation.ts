import * as Sentry from '@sentry/nextjs';

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { assertOutboundSuppressionAllowed } = await import('@/lib/outbound/suppression');
    assertOutboundSuppressionAllowed();
    await import('./sentry.server.config');
  }
  if (process.env.NEXT_RUNTIME === 'edge') {
    await import('./sentry.edge.config');
  }
  if (process.env.DEBUG_PERF === '1') {
    console.info('[portal-perf] DEBUG_PERF=1 — server timing logs enabled');
  }
}

export const onRequestError = Sentry.captureRequestError;
