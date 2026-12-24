import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isSentryEnabled,
  resolveSentryDsn,
  resolveSentryEnvironment,
  scrubSentryEvent,
} from '@/lib/observability/sentry';

const TOUCHED = [
  'NEXT_PUBLIC_SENTRY_DSN',
  'SENTRY_DSN',
  'VERCEL_ENV',
  'NEXT_PUBLIC_VERCEL_ENV',
  'OUTBOUND_SUPPRESSED',
  'NODE_ENV',
] as const;

afterEach(() => {
  vi.unstubAllEnvs();
});

function clearTouchedEnv(): void {
  for (const key of TOUCHED) {
    vi.stubEnv(key, '');
  }
}

describe('Sentry DSN and enabled flag', () => {
  it('stays disabled when no DSN is set', () => {
    clearTouchedEnv();
    expect(resolveSentryDsn()).toBeUndefined();
    expect(isSentryEnabled()).toBe(false);
  });

  it('enables when NEXT_PUBLIC_SENTRY_DSN is set', () => {
    clearTouchedEnv();
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', 'https://example.ingest.sentry.io/1');
    expect(resolveSentryDsn()).toBe('https://example.ingest.sentry.io/1');
    expect(isSentryEnabled()).toBe(true);
  });

  it('falls back to SENTRY_DSN when the public DSN is unset', () => {
    clearTouchedEnv();
    vi.stubEnv('SENTRY_DSN', 'https://example.ingest.sentry.io/2');
    expect(resolveSentryDsn()).toBe('https://example.ingest.sentry.io/2');
    expect(isSentryEnabled()).toBe(true);
  });
});

describe('Sentry environment tagging', () => {
  it('tags custom hosted dev from VERCEL_ENV', () => {
    clearTouchedEnv();
    vi.stubEnv('VERCEL_ENV', 'dev');
    vi.stubEnv('NODE_ENV', 'production');
    expect(resolveSentryEnvironment()).toBe('dev');
  });

  it('tags custom hosted dev from NEXT_PUBLIC_VERCEL_ENV', () => {
    clearTouchedEnv();
    vi.stubEnv('NEXT_PUBLIC_VERCEL_ENV', 'dev');
    expect(resolveSentryEnvironment()).toBe('dev');
  });

  it('tags custom hosted dev when OUTBOUND_SUPPRESSED is true', () => {
    clearTouchedEnv();
    vi.stubEnv('OUTBOUND_SUPPRESSED', 'true');
    vi.stubEnv('VERCEL_ENV', 'preview');
    expect(resolveSentryEnvironment()).toBe('dev');
  });

  it('falls back to VERCEL_ENV and NODE_ENV', () => {
    clearTouchedEnv();
    vi.stubEnv('VERCEL_ENV', 'preview');
    expect(resolveSentryEnvironment()).toBe('preview');

    vi.stubEnv('VERCEL_ENV', 'production');
    expect(resolveSentryEnvironment()).toBe('production');

    vi.stubEnv('VERCEL_ENV', '');
    vi.stubEnv('NODE_ENV', 'development');
    expect(resolveSentryEnvironment()).toBe('development');
  });
});

describe('scrubSentryEvent', () => {
  it('strips auth headers, cookies, and request bodies', () => {
    const event = scrubSentryEvent({
      request: {
        headers: {
          Authorization: 'Bearer secret',
          Cookie: 'session=abc',
          'Set-Cookie': 'session=abc',
          'X-Api-Key': 'cs_live_should_not_leak',
          Accept: 'application/json',
        },
        data: { phone: '555-0100' },
        cookies: { session: 'abc' },
      },
    });

    expect(event.request?.headers).toEqual({ Accept: 'application/json' });
    expect(event.request?.data).toBeUndefined();
    expect(event.request?.cookies).toBeUndefined();
  });

  it('redacts sensitive keys in extra, contexts, and breadcrumbs', () => {
    const event = scrubSentryEvent({
      extra: {
        phone: '555-0100',
        nested: { internal_notes: 'gate code', keep: 'ok' },
      },
      contexts: {
        customer: { email: 'owner@example.test', plan: 'pro' },
      },
      breadcrumbs: [
        {
          message: 'saved',
          data: { notes: 'call after 5', password: 'hunter2' },
        },
      ],
    });

    expect(event.extra).toEqual({
      phone: '[redacted]',
      nested: { internal_notes: '[redacted]', keep: 'ok' },
    });
    expect(event.contexts).toEqual({
      customer: { email: '[redacted]', plan: 'pro' },
    });
    expect(event.breadcrumbs).toEqual([
      {
        message: 'saved',
        data: { notes: '[redacted]', password: '[redacted]' },
      },
    ]);
  });

  it('redacts tenant API keys in messages and values', () => {
    const event = scrubSentryEvent({
      message: 'failed with cs_live_abc123XYZ',
      extra: { detail: 'token cs_live_abc123XYZ used' },
      exception: { values: [{ value: 'bad key cs_live_abc123XYZ' }] },
    });

    expect(event.message).toBe('failed with [redacted]');
    expect(event.extra).toEqual({ detail: 'token [redacted] used' });
    expect(event.exception).toEqual({ values: [{ value: 'bad key [redacted]' }] });
  });
});
