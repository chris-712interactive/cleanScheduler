/**
 * Shared Sentry setup. Safe to import from client, server, and edge.
 * A missing DSN keeps the SDK disabled so local dev, CI, and tests stay quiet.
 */

const REDACTED = '[redacted]';
const API_KEY_PATTERN = /cs_live_[A-Za-z0-9_-]+/g;
const STRIPPED_HEADERS = new Set(['authorization', 'cookie', 'set-cookie', 'x-api-key']);
const SENSITIVE_KEYS = new Set([
  'phone',
  'phone_number',
  'notes',
  'internal_notes',
  'email',
  'password',
  'token',
  'secret',
  'api_key',
  'ssn',
  'card',
]);

export type SentryEnvironment = 'production' | 'dev' | 'preview' | 'development';

export type SentryScrubbableEvent = {
  message?: unknown;
  extra?: unknown;
  contexts?: unknown;
  breadcrumbs?: unknown;
  exception?: unknown;
  request?: {
    headers?: Record<string, unknown>;
    data?: unknown;
    cookies?: unknown;
  };
};

function readEnv(name: string): string | undefined {
  const value = process.env[name];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** Public DSN first so the browser bundle can initialize; server falls back to `SENTRY_DSN`. */
export function resolveSentryDsn(): string | undefined {
  return readEnv('NEXT_PUBLIC_SENTRY_DSN') ?? readEnv('SENTRY_DSN');
}

export function isSentryEnabled(): boolean {
  return Boolean(resolveSentryDsn());
}

/**
 * Tag hosted custom `dev` separately from Vercel preview/production.
 * `OUTBOUND_SUPPRESSED === 'true'` is the explicit hosted-dev signal from the task;
 * this app's outbound flag remains `1` and is not changed here.
 */
export function resolveSentryEnvironment(): SentryEnvironment {
  if (
    process.env.VERCEL_ENV === 'dev' ||
    process.env.NEXT_PUBLIC_VERCEL_ENV === 'dev' ||
    process.env.OUTBOUND_SUPPRESSED === 'true'
  ) {
    return 'dev';
  }

  const vercelEnv = readEnv('VERCEL_ENV') ?? readEnv('NEXT_PUBLIC_VERCEL_ENV');
  if (vercelEnv === 'production' || vercelEnv === 'preview' || vercelEnv === 'development') {
    return vercelEnv;
  }

  return process.env.NODE_ENV === 'production' ? 'production' : 'development';
}

function normalizeKey(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

function isSensitiveKey(key: string): boolean {
  const normalized = normalizeKey(key);
  if (SENSITIVE_KEYS.has(normalized)) return true;
  for (const sensitive of SENSITIVE_KEYS) {
    if (normalized.startsWith(`${sensitive}_`) || normalized.endsWith(`_${sensitive}`)) {
      return true;
    }
  }
  return false;
}

function redactApiKeysInString(value: string): string {
  return value.replace(API_KEY_PATTERN, REDACTED);
}

function redactApiKeys(value: unknown, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') return redactApiKeysInString(value);
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);

  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      value[index] = redactApiKeys(value[index], seen);
    }
    return value;
  }

  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    record[key] = redactApiKeys(record[key], seen);
  }
  return value;
}

function redactSensitive(value: unknown, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') return redactApiKeysInString(value);
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);

  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      value[index] = redactSensitive(value[index], seen);
    }
    return value;
  }

  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (isSensitiveKey(key)) {
      record[key] = REDACTED;
      continue;
    }
    record[key] = redactSensitive(record[key], seen);
  }
  return value;
}

function stripRequestSecrets(event: SentryScrubbableEvent): void {
  const request = event.request;
  if (!request || typeof request !== 'object') return;

  if (request.headers && typeof request.headers === 'object') {
    for (const header of Object.keys(request.headers)) {
      if (STRIPPED_HEADERS.has(header.toLowerCase())) {
        delete request.headers[header];
      }
    }
  }

  delete request.data;
  delete request.cookies;
}

/**
 * Drop auth cookies and bodies, then redact phones, notes, emails, and tenant API keys
 * before an event leaves the process.
 */
export function scrubSentryEvent<T extends SentryScrubbableEvent>(event: T): T {
  stripRequestSecrets(event);

  const seen = new WeakSet<object>();
  if (event.extra !== undefined) event.extra = redactSensitive(event.extra, seen);
  if (event.contexts !== undefined) event.contexts = redactSensitive(event.contexts, seen);
  if (event.breadcrumbs !== undefined) {
    event.breadcrumbs = redactSensitive(event.breadcrumbs, seen);
  }

  redactApiKeys(event, seen);
  return event;
}

function scrubBeforeSend<T extends SentryScrubbableEvent>(event: T): T {
  return scrubSentryEvent(event);
}

export function getSentryInitOptions() {
  const dsn = resolveSentryDsn();
  return {
    dsn,
    enabled: Boolean(dsn),
    environment: resolveSentryEnvironment(),
    sendDefaultPii: false,
    tracesSampleRate: 0,
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,
    beforeSend: scrubBeforeSend,
  };
}
