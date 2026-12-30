/**
 * Centralised environment-variable validation.
 *
 * Per implementation plan section 16 ("Environments & deployment"):
 *
 *   - Every env var is parsed via a Zod schema on first access.
 *   - If validation fails the process throws immediately at the call site,
 *     so misconfigured environments still fail fast without causing build-time
 *     crashes for routes that import env-aware modules but are not executed.
 *   - Public (browser-shipped) vars are split from server-only vars so we
 *     can't accidentally read a server secret from a client component.
 *   - Cross-env Stripe: prod requires sk_live_; non-prod must not use sk_live_
 *     (see getServerEnv()).
 *   - Supabase: prod requires https:// on NEXT_PUBLIC_SUPABASE_URL; optional
 *     SUPABASE_DISALLOW_PROJECT_REF blocks local/dev from pointing at a known prod ref.
 *
 * Usage:
 *
 *   // Server (route handlers, Server Components, server actions):
 *   import { serverEnv } from '@/lib/env';
 *   serverEnv.SUPABASE_SERVICE_ROLE_KEY;
 *
 *   // Client OR server (everywhere):
 *   import { publicEnv } from '@/lib/env';
 *   publicEnv.NEXT_PUBLIC_SUPABASE_URL;
 */

import { z } from 'zod';

/**
 * `KEY=` in an env file is `""`, which Zod does not treat as missing.
 * Map that blank assignment to unset, then apply `schema` to any other value.
 */
function blankEnvAsUnset<T extends z.ZodType>(schema: T) {
  return z.preprocess((value) => (value === '' ? undefined : value), schema.optional());
}

/**
 * Blank and whitespace-only assignments are unset. Any other value is trimmed
 * once, then checked with `schema`.
 */
function whitespaceEnvAsUnset<T extends z.ZodType>(schema: T) {
  return z.preprocess((value) => {
    if (typeof value !== 'string') return value;
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  }, schema.optional());
}

/** One dotted `name@domain`. Commas, semicolons, and spaces are not part of it. */
const RESEND_EMAIL_ADDRESS =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

/**
 * Resend's from address is exactly `name@domain` or `Display Name <name@domain>`.
 * A blank or whitespace-only assignment is unset before this runs.
 */
export function isResendFromEmail(value: string): boolean {
  if (/[\u0000-\u001F\u007F\u2028\u2029]/.test(value)) return false;
  if (RESEND_EMAIL_ADDRESS.test(value)) return true;
  const named = /^(.*) <([^<>\s]+)>$/.exec(value);
  if (!named) return false;
  const displayName = named[1] ?? '';
  if (!displayName || displayName !== displayName.trim() || /[<>]/.test(displayName)) return false;
  return RESEND_EMAIL_ADDRESS.test(named[2] ?? '');
}

const RESEND_FROM_EMAIL_MESSAGE =
  'RESEND_FROM_EMAIL must be an email address (name@domain or Display Name <name@domain>)';

// -----------------------------------------------------------------------------
// Public (NEXT_PUBLIC_*) - safe to ship to the browser
// -----------------------------------------------------------------------------

const publicEnvSchema = z.object({
  NEXT_PUBLIC_APP_ENV: z.enum(['local', 'dev', 'prod']),
  NEXT_PUBLIC_APP_DOMAIN: z.string().min(1, 'NEXT_PUBLIC_APP_DOMAIN must be set'),
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1, 'NEXT_PUBLIC_SUPABASE_ANON_KEY must be set'),

  // Optional now, required as those features come online.
  NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: z.string().optional(),
  NEXT_PUBLIC_SENTRY_DSN: blankEnvAsUnset(z.string().url()),
  /** Cloudflare Turnstile site key. Public booking checks it when the secret is also set. */
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: z.string().optional(),
});

// Manually pluck NEXT_PUBLIC_* vars: webpack inlines them at build time, so
// `process.env.NEXT_PUBLIC_FOO` works in both server and browser bundles, but
// destructuring `process.env` does not.
let _publicEnvCache: z.infer<typeof publicEnvSchema> | undefined;

function getPublicEnv(): z.infer<typeof publicEnvSchema> {
  if (_publicEnvCache) return _publicEnvCache;

  const parsed = publicEnvSchema.safeParse({
    NEXT_PUBLIC_APP_ENV: process.env.NEXT_PUBLIC_APP_ENV,
    NEXT_PUBLIC_APP_DOMAIN: process.env.NEXT_PUBLIC_APP_DOMAIN,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN,
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
  });

  if (!parsed.success) {
    throw new Error(
      'Invalid public environment variables:\n' +
        JSON.stringify(parsed.error.flatten().fieldErrors, null, 2),
    );
  }

  _publicEnvCache = parsed.data;
  return _publicEnvCache;
}

export const publicEnv = new Proxy({} as z.infer<typeof publicEnvSchema>, {
  get(_target, prop: string) {
    return getPublicEnv()[prop as keyof z.infer<typeof publicEnvSchema>];
  },
});

// -----------------------------------------------------------------------------
// Server-only - never reach for these from a client component
// -----------------------------------------------------------------------------

const serverEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  SUPABASE_SERVICE_ROLE_KEY: z
    .string()
    .min(1, 'SUPABASE_SERVICE_ROLE_KEY must be set on the server'),

  /** Supabase Management API — white-label OAuth redirect URL automation. */
  SUPABASE_ACCESS_TOKEN: z.string().optional(),
  /** Optional override; defaults to project ref parsed from NEXT_PUBLIC_SUPABASE_URL. */
  SUPABASE_PROJECT_REF: z.string().optional(),

  // Optional now, required when those integrations land.
  STRIPE_SECRET_KEY: z.string().optional(),
  /** Signing secret for Stripe destination scoped to "Your account" (platform / tenant subscriptions). */
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  /** Signing secret for Stripe destination scoped to "Connected accounts" (Connect). */
  STRIPE_CONNECT_WEBHOOK_SECRET: z.string().optional(),
  /** @deprecated Use tier-specific prices; used as fallback when a tier id is unset. */
  STRIPE_PLATFORM_PRICE_ID: z.string().optional(),
  /** Stripe recurring Price IDs — cleanScheduler platform subscription per tier. */
  STRIPE_PLATFORM_PRICE_STARTER: z.string().optional(),
  STRIPE_PLATFORM_PRICE_PRO: z.string().optional(),
  STRIPE_PLATFORM_PRICE_BUSINESS: z.string().optional(),
  /** Monthly/yearly paid checkout — preferred over legacy *_SUBSCRIBE / tier defaults. */
  STRIPE_PLATFORM_PRICE_STARTER_MONTHLY: z.string().optional(),
  STRIPE_PLATFORM_PRICE_STARTER_YEARLY: z.string().optional(),
  STRIPE_PLATFORM_PRICE_BUSINESS_MONTHLY: z.string().optional(),
  STRIPE_PLATFORM_PRICE_BUSINESS_YEARLY: z.string().optional(),
  STRIPE_PLATFORM_PRICE_PRO_MONTHLY: z.string().optional(),
  STRIPE_PLATFORM_PRICE_PRO_YEARLY: z.string().optional(),
  /** Paid checkout (no trial) — optional legacy; use *_MONTHLY when set. */
  STRIPE_PLATFORM_PRICE_STARTER_SUBSCRIBE: z.string().optional(),
  STRIPE_PLATFORM_PRICE_PRO_SUBSCRIBE: z.string().optional(),
  STRIPE_PLATFORM_PRICE_BUSINESS_SUBSCRIBE: z.string().optional(),
  /** One-time Stripe Price for a 1,000-segment text pack ($15). Unset hides the buy button. */
  STRIPE_PRICE_TEXT_PACK_1000: z.string().optional(),
  /** One-time Stripe Price for a 2,500-segment text pack ($35). Unset hides the buy button. */
  STRIPE_PRICE_TEXT_PACK_2500: z.string().optional(),
  /**
   * `true` enables Stripe Tax on platform subscription and text-pack Checkout.
   * Leave unset until Stripe Tax and a registration are active in that environment.
   * Does not tax invoices a cleaning business sends to its own customers.
   */
  STRIPE_AUTOMATIC_TAX: z.string().optional(),
  STRIPE_CONNECT_CLIENT_ID: z.string().optional(),
  /** Optional platform fee on tenant invoice Checkout (basis points, e.g. 100 = 1%). Max 10000. */
  STRIPE_CONNECT_APPLICATION_FEE_BPS: z.string().optional(),
  /** Optional Stripe Billing Portal configuration id for Connect customer portal sessions. */
  STRIPE_CONNECT_BILLING_PORTAL_CONFIGURATION_ID: z.string().optional(),

  PLAID_CLIENT_ID: z.string().optional(),
  PLAID_SECRET: z.string().optional(),
  PLAID_ENV: z.enum(['sandbox', 'development', 'production']).optional(),

  /**
   * Intuit app credentials for one-way QuickBooks Online sync.
   * `sandbox` on local and dev. `production` only when NEXT_PUBLIC_APP_ENV=prod.
   * The redirect URI is derived from the app origin and is not an env var.
   */
  QUICKBOOKS_CLIENT_ID: z.string().optional(),
  QUICKBOOKS_CLIENT_SECRET: z.string().optional(),
  QUICKBOOKS_ENVIRONMENT: z.enum(['sandbox', 'production']).optional(),

  /** sent.dm — https://app.sent.dm */
  SENT_DM_API_KEY: z.string().optional(),
  /** sent.dm webhook signing secret (whsec_…) */
  SENT_WEBHOOK_SECRET: z.string().optional(),
  SENT_DM_TEMPLATE_QUOTE_SENT: z.string().optional(),
  SENT_DM_TEMPLATE_QUOTE_ACCEPTED: z.string().optional(),
  SENT_DM_TEMPLATE_QUOTE_DECLINED: z.string().optional(),
  SENT_DM_TEMPLATE_VISIT_REMINDER: z.string().optional(),
  SENT_DM_TEMPLATE_INVOICE_OVERDUE: z.string().optional(),
  SENT_DM_TEMPLATE_HIRING_SLOT_OFFERED: z.string().optional(),
  SENT_DM_TEMPLATE_HIRING_REMINDER: z.string().optional(),
  SENT_DM_TEMPLATE_HIRING_SLOT_CANCELED: z.string().optional(),

  /**
   * Optional inbox for new platform support tickets. Unset skips the email
   * and still saves the ticket. One address, not a list.
   */
  PLATFORM_SUPPORT_NOTIFY_EMAIL: whitespaceEnvAsUnset(
    z
      .string()
      .regex(RESEND_EMAIL_ADDRESS, 'PLATFORM_SUPPORT_NOTIFY_EMAIL must be one email address'),
  ),
  /** Resend — API key from https://resend.com/api-keys */
  RESEND_API_KEY: z.string().optional(),
  /** Resend — verified sender. Display name is set per message (tenant or Clean Scheduler). */
  RESEND_FROM_EMAIL: whitespaceEnvAsUnset(
    z.string().refine(isResendFromEmail, RESEND_FROM_EMAIL_MESSAGE),
  ),
  /**
   * Unused. Portal invites are branded HTML sent with `RESEND_FROM_EMAIL`.
   * Kept so existing environment files still parse.
   */
  RESEND_CUSTOMER_INVITE_TEMPLATE_ID: z.string().min(1).optional(),
  /** Resend — Svix signing secret for `/api/webhooks/resend` (whsec_… from Resend dashboard). */
  RESEND_WEBHOOK_SECRET: z.string().optional(),
  // Customer portal invites and referral referee signup:
  // auto     -> dev/local auto-confirm, prod requires confirmation
  // required -> always require email confirmation before first sign-in
  // disabled -> always auto-confirm on signup
  // Trial owners and employee invites always auto-confirm (invite link / signup form).
  ONBOARDING_EMAIL_CONFIRM_MODE: z.enum(['auto', 'required', 'disabled']).default('auto'),
  /** Vercel Cron / manual GET `/api/cron/materialize-recurring-visits` — `Authorization: Bearer …`. */
  CRON_SECRET: z.string().optional(),
  /** Vercel REST API — white-label customer portal domain registration (server-only). */
  VERCEL_API_TOKEN: z.string().optional(),
  /** Vercel project id or name that serves cleanScheduler (prod/dev deployment). */
  VERCEL_PROJECT_ID: z.string().optional(),
  /** Alias for VERCEL_PROJECT_ID when using the project slug/name instead of id. */
  VERCEL_PROJECT_NAME: z.string().optional(),
  /** Optional Vercel team id when the project lives under a team account. */
  VERCEL_TEAM_ID: z.string().optional(),
  /**
   * Optional. Pin tenant white-label domains to a Vercel Preview branch instead of Production.
   * Set on dev deployments (e.g. `develop`). Leave unset on production.
   */
  VERCEL_DOMAIN_GIT_BRANCH: z.string().optional(),
  /**
   * Optional. Pin tenant white-label domains to a Vercel custom environment (Pro/Enterprise).
   * Takes precedence over branch assignment when both are set. Find the id in Project → Settings → Environments.
   */
  VERCEL_DOMAIN_CUSTOM_ENVIRONMENT_ID: z.string().optional(),
  /**
   * Optional guard: when set, `getServerEnv()` refuses to start if `NEXT_PUBLIC_APP_ENV` is
   * `local` or `dev` and `NEXT_PUBLIC_SUPABASE_URL` contains this substring (e.g. your production
   * Supabase project ref). Prevents accidental reads/writes against prod from a dev build.
   */
  SUPABASE_DISALLOW_PROJECT_REF: z.string().optional(),
  /** Optional. 32-byte base64 key for property gate, door, and garage codes. Never stored in the database. */
  PROPERTY_ACCESS_CODE_KEY: z.string().optional(),
  /**
   * Optional until phone or note writes. 32-byte base64 key for column encryption
   * of phone numbers and free-text notes. Never stored in the database.
   * Missing key fails closed on those writes. Legacy plaintext rows still read.
   */
  COLUMN_ENCRYPTION_KEY: z.string().optional(),
  /** Cloudflare Turnstile secret. With the site key, public booking requires a passing check. */
  TURNSTILE_SECRET_KEY: z.string().optional(),
  /**
   * Optional RentCast property-records key. Server-only. When unset, instant booking
   * asks for bedrooms, bathrooms, and square feet without a public-record prefill.
   */
  RENTCAST_API_KEY: z.string().optional(),
  /**
   * Optional Stripe Coupon id for the New Business Launch Program (100% off,
   * repeating, 6 months, limited to the Starter product). When unset, the app
   * creates or reuses the stable id `cs_nblp_starter_6mo`. Do not set this in
   * the repo. Create the coupon in Stripe or leave it blank.
   */
  LAUNCH_PROGRAM_STRIPE_COUPON_ID: z.string().optional(),
  /**
   * One-time Stripe Price for the founding prepaid Starter amount ($97.50).
   * Unset fails founding prepaid checkout closed.
   */
  STRIPE_FOUNDING_PREPAID_PRICE_STARTER: z.string().optional(),
  /**
   * One-time Stripe Price for the founding prepaid Business amount ($322.50).
   * Unset fails founding prepaid checkout closed.
   */
  STRIPE_FOUNDING_PREPAID_PRICE_BUSINESS: z.string().optional(),
  /**
   * Optional Stripe Billing Portal configuration that cannot change plans.
   * Used while a founding offer is in its paid months. If unset, founding
   * workspaces cannot open the portal, so a customer cannot switch plans there.
   */
  STRIPE_FOUNDING_BILLING_PORTAL_CONFIGURATION_ID: z.string().optional(),
  /**
   * Web Push (VAPID) for closed-tab support alerts. All three must be set or
   * the send is skipped. The public key is returned only to signed-in operators.
   * Do not prefix these with NEXT_PUBLIC_. Generate a key pair outside the repo.
   */
  VAPID_PUBLIC_KEY: whitespaceEnvAsUnset(z.string().max(300)),
  VAPID_PRIVATE_KEY: whitespaceEnvAsUnset(z.string().max(300)),
  /** mailto: address or https URL. The push service shows this to the browser. */
  VAPID_SUBJECT: whitespaceEnvAsUnset(z.string().max(300)),
});

// We lazy-instantiate so importing this module from a client component does
// not blow up just because server-only vars are unavailable in that bundle.
let _serverEnvCache: z.infer<typeof serverEnvSchema> | undefined;

function getServerEnv(): z.infer<typeof serverEnvSchema> {
  if (typeof window !== 'undefined') {
    throw new Error(
      'serverEnv accessed from a browser context. Use publicEnv for ' + 'client-safe values.',
    );
  }

  if (_serverEnvCache) return _serverEnvCache;

  const parsed = serverEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(
      'Invalid server environment variables:\n' +
        JSON.stringify(parsed.error.flatten().fieldErrors, null, 2),
    );
  }

  const appEnv = process.env.NEXT_PUBLIC_APP_ENV;
  if (appEnv === 'prod') {
    const stripeKey = process.env.STRIPE_SECRET_KEY;
    if (stripeKey && !stripeKey.startsWith('sk_live_')) {
      throw new Error(
        'NEXT_PUBLIC_APP_ENV=prod but STRIPE_SECRET_KEY is not a live key (expected sk_live_…).',
      );
    }
    const plaidSecret = process.env.PLAID_SECRET;
    if (plaidSecret) {
      if (!process.env.PLAID_ENV || process.env.PLAID_ENV !== 'production') {
        throw new Error(
          'NEXT_PUBLIC_APP_ENV=prod with PLAID_SECRET set requires PLAID_ENV=production.',
        );
      }
    }
  } else {
    const stripeKey = process.env.STRIPE_SECRET_KEY;
    if (stripeKey && stripeKey.startsWith('sk_live_')) {
      throw new Error(
        'STRIPE_SECRET_KEY is a live Stripe key (sk_live_…) but NEXT_PUBLIC_APP_ENV is not prod.',
      );
    }
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  if (appEnv === 'prod' && supabaseUrl.length > 0 && !supabaseUrl.startsWith('https://')) {
    throw new Error('NEXT_PUBLIC_APP_ENV=prod requires NEXT_PUBLIC_SUPABASE_URL to use https://');
  }

  const disallow = parsed.data.SUPABASE_DISALLOW_PROJECT_REF?.trim();
  if (disallow && (appEnv === 'local' || appEnv === 'dev') && supabaseUrl.includes(disallow)) {
    throw new Error(
      `SUPABASE_DISALLOW_PROJECT_REF="${disallow}" matches NEXT_PUBLIC_SUPABASE_URL while NEXT_PUBLIC_APP_ENV="${appEnv}". ` +
        'Unset SUPABASE_DISALLOW_PROJECT_REF or point this environment at a non-production Supabase project.',
    );
  }

  if (appEnv === 'prod' && !parsed.data.CRON_SECRET?.trim()) {
    throw new Error('CRON_SECRET must be set when NEXT_PUBLIC_APP_ENV=prod.');
  }

  _serverEnvCache = parsed.data;
  return _serverEnvCache;
}

export const serverEnv = new Proxy({} as z.infer<typeof serverEnvSchema>, {
  get(_target, prop: string) {
    return getServerEnv()[prop as keyof z.infer<typeof serverEnvSchema>];
  },
});

// -----------------------------------------------------------------------------
// Convenience flags
// -----------------------------------------------------------------------------

export const isLocal = () => publicEnv.NEXT_PUBLIC_APP_ENV === 'local';
export const isDev = () => publicEnv.NEXT_PUBLIC_APP_ENV === 'dev';
export const isProd = () => publicEnv.NEXT_PUBLIC_APP_ENV === 'prod';
