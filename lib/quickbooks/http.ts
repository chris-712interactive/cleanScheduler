import { OutboundSuppressedError, logOutboundSuppressed } from '@/lib/outbound/suppression';
import {
  QUICKBOOKS_MINOR_VERSION,
  QUICKBOOKS_PRODUCTION_API_HOST,
  QUICKBOOKS_SANDBOX_API_HOST,
  quickBooksApiHost,
  type QuickBooksEnvironment,
} from '@/lib/quickbooks/config';
import { isQuickBooksOutboundAllowed } from '@/lib/quickbooks/outbound';

type FetchLike = typeof fetch;

export type IntuitFault = {
  status: number;
  code: string | null;
  message: string;
};

export function parseIntuitFault(status: number, json: unknown): IntuitFault {
  const error = (
    json as { Fault?: { Error?: Array<{ Message?: string; Detail?: string; code?: string }> } }
  )?.Fault?.Error?.[0];
  const message = [error?.Message, error?.Detail].filter(Boolean).join(' ').trim();
  return {
    status,
    code: error?.code ?? null,
    message: (message || `QuickBooks returned ${status}.`).slice(0, 500),
  };
}

export async function intuitAccountingRequest(input: {
  environment: QuickBooksEnvironment;
  realmId: string;
  accessToken: string;
  method: 'GET' | 'POST';
  path: string;
  body?: unknown;
  operation: string;
  fetchImpl?: FetchLike;
}): Promise<{ status: number; json: unknown }> {
  const targetUrl =
    input.environment === 'production'
      ? QUICKBOOKS_PRODUCTION_API_HOST
      : QUICKBOOKS_SANDBOX_API_HOST;
  if (
    !isQuickBooksOutboundAllowed({
      environment: input.environment,
      targetUrl,
    })
  ) {
    logOutboundSuppressed('quickbooks', input.operation);
    throw new OutboundSuppressedError();
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  const url = new URL(
    `/v3/company/${encodeURIComponent(input.realmId)}/${input.path.replace(/^\//, '')}`,
    quickBooksApiHost(input.environment),
  );
  if (!url.searchParams.has('minorversion')) {
    url.searchParams.set('minorversion', QUICKBOOKS_MINOR_VERSION);
  }
  const response = await fetchImpl(url.toString(), {
    method: input.method,
    headers: {
      Authorization: `Bearer ${input.accessToken}`,
      Accept: 'application/json',
      ...(input.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: input.body ? JSON.stringify(input.body) : undefined,
  });
  const json: unknown = await response.json().catch(() => null);
  return { status: response.status, json };
}
