export const CUSTOMER_PORTAL_SIGN_IN_DESCRIPTION =
  'Use your password, a passkey on this device, or Google to open your customer portal.';

export const CUSTOMER_PORTAL_SIGN_IN_DESCRIPTION_NO_PASSKEY =
  'Use your password or Google to open your customer portal.';

export function isCustomerPortalSignInHost(options: {
  inferredKind: string;
  whiteLabelHostname?: string | null;
}): boolean {
  return options.inferredKind === 'customer' || Boolean(options.whiteLabelHostname);
}
