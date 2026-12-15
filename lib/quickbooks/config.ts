export const QUICKBOOKS_SCOPE = 'com.intuit.quickbooks.accounting';

export const QUICKBOOKS_PRODUCTION_API_HOST = 'https://quickbooks.api.intuit.com';
export const QUICKBOOKS_SANDBOX_API_HOST = 'https://sandbox-quickbooks.api.intuit.com';

export type QuickBooksEnvironment = 'sandbox' | 'production';

export type QuickBooksEnvState =
  | { status: 'missing' }
  | { status: 'mismatched'; environment: QuickBooksEnvironment; appEnv: string }
  | {
      status: 'ready';
      clientId: string;
      clientSecret: string;
      environment: QuickBooksEnvironment;
    };

type EnvSource = Record<string, string | undefined>;

function clean(value: string | undefined): string {
  return value?.trim() ?? '';
}

export function readQuickBooksEnv(env: EnvSource = process.env): QuickBooksEnvState {
  const clientId = clean(env.QUICKBOOKS_CLIENT_ID);
  const clientSecret = clean(env.QUICKBOOKS_CLIENT_SECRET);
  const rawEnvironment = clean(env.QUICKBOOKS_ENVIRONMENT);
  if (!clientId || !clientSecret || !rawEnvironment) return { status: 'missing' };
  if (rawEnvironment !== 'sandbox' && rawEnvironment !== 'production') return { status: 'missing' };

  const appEnv = clean(env.NEXT_PUBLIC_APP_ENV) || 'local';
  const productionApp = appEnv === 'prod';
  if (rawEnvironment === 'production' && !productionApp) {
    return { status: 'mismatched', environment: rawEnvironment, appEnv };
  }
  if (rawEnvironment === 'sandbox' && productionApp) {
    return { status: 'mismatched', environment: rawEnvironment, appEnv };
  }
  return { status: 'ready', clientId, clientSecret, environment: rawEnvironment };
}

export function isQuickBooksConfigured(env: EnvSource = process.env): boolean {
  return readQuickBooksEnv(env).status === 'ready';
}

/** Production company data is reachable only when this deployment is prod. */
export function quickBooksEnvironmentAllowed(
  environment: QuickBooksEnvironment,
  env: EnvSource = process.env,
): boolean {
  if (environment !== 'production') return true;
  return clean(env.NEXT_PUBLIC_APP_ENV) === 'prod';
}

export function quickBooksApiHost(
  environment: QuickBooksEnvironment,
  env: EnvSource = process.env,
): string {
  if (!quickBooksEnvironmentAllowed(environment, env)) {
    throw new Error('QuickBooks production is only available when the app environment is prod.');
  }
  return environment === 'production'
    ? QUICKBOOKS_PRODUCTION_API_HOST
    : QUICKBOOKS_SANDBOX_API_HOST;
}

export const QUICKBOOKS_AUTHORIZE_URL = 'https://appcenter.intuit.com/connect/oauth2';
export const QUICKBOOKS_TOKEN_URL = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';
export const QUICKBOOKS_REVOKE_URL = 'https://developer.api.intuit.com/v2/oauth2/tokens/revoke';
export const QUICKBOOKS_MINOR_VERSION = '75';
