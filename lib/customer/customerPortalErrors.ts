/** Friendly copy when a customer-portal read fails. Never show the database text. */
export const CUSTOMER_PORTAL_LOAD_ERROR =
  'We could not load this page. Please try again in a moment.';

export function logCustomerPortalError(scope: string, error: unknown): void {
  const message =
    error && typeof error === 'object' && 'message' in error
      ? String((error as { message: unknown }).message)
      : String(error ?? 'unknown error');
  console.error(`[customer-portal] ${scope}: ${message}`);
}
