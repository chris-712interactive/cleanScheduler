import {
  ACCOUNT_CUSTOMER_PORTAL_CREATED,
  ACCOUNT_CUSTOMER_PORTAL_LINKED,
  ACCOUNT_CUSTOMER_REFERRAL_CREATED,
  ACCOUNT_TENANT_OWNER_CREATED,
} from '@/lib/audit/accountCreationAudit';
import {
  CONNECT_CHECKOUT_STARTED_AUDIT_ACTION,
  CONNECT_VELOCITY_BLOCKED_AUDIT_ACTION,
} from '@/lib/billing/connectPaymentVelocity';
import { TENANT_TRIAL_EXTENDED_AUDIT } from '@/lib/billing/extendTenantTrial';
import {
  TENANT_SUBSCRIPTION_GRANT_CLEARED_AUDIT,
  TENANT_SUBSCRIPTION_GRANTED_AUDIT,
} from '@/lib/billing/grantTenantSubscription';
import {
  SIGNUP_EMAIL_BLOCKED_AUDIT,
  SIGNUP_EMAIL_UNBLOCKED_AUDIT,
} from '@/lib/admin/platformSignupEmailBlocks';
import {
  TENANT_ADMIN_SUSPENDED_AUDIT,
  TENANT_ADMIN_UNSUSPENDED_AUDIT,
  TENANT_CONNECT_FROZEN_AUDIT,
  TENANT_CONNECT_UNFROZEN_AUDIT,
} from '@/lib/admin/tenantRiskControls';
import {
  CONNECT_ACCOUNT_REJECTED_AUDIT,
  CONNECT_ACCOUNT_RESTRICTED_AUDIT,
  CONNECT_ENFORCEMENT_FAILED_AUDIT,
  FRAUD_HIGH_RISK_CLEARED_AUDIT,
  FRAUD_HIGH_RISK_SET_AUDIT,
  FRAUD_PLAYBOOK_AUDIT,
  FRAUD_SIGNAL_CONFIRMED_AUDIT,
  FRAUD_SIGNAL_DISMISSED_AUDIT,
} from '@/lib/admin/fraudSignals';

const AUDIT_ACTION_LABEL: Record<string, string> = {
  [TENANT_SUBSCRIPTION_GRANTED_AUDIT]: 'Admin granted a plan',
  [TENANT_SUBSCRIPTION_GRANT_CLEARED_AUDIT]: 'Admin returned a grant to the free trial',
  [TENANT_TRIAL_EXTENDED_AUDIT]: 'Trial extended',
  [TENANT_ADMIN_SUSPENDED_AUDIT]: 'Workspace portal access suspended',
  [TENANT_ADMIN_UNSUSPENDED_AUDIT]: 'Workspace portal access restored',
  [TENANT_CONNECT_FROZEN_AUDIT]: 'Connect charges frozen',
  [TENANT_CONNECT_UNFROZEN_AUDIT]: 'Connect charges unfrozen',
  [SIGNUP_EMAIL_BLOCKED_AUDIT]: 'Signup email blocked',
  [SIGNUP_EMAIL_UNBLOCKED_AUDIT]: 'Signup email unblocked',
  [FRAUD_SIGNAL_CONFIRMED_AUDIT]: 'Fraud signal confirmed',
  [FRAUD_SIGNAL_DISMISSED_AUDIT]: 'Fraud signal dismissed',
  [FRAUD_HIGH_RISK_SET_AUDIT]: 'High-risk flag set',
  [FRAUD_HIGH_RISK_CLEARED_AUDIT]: 'High-risk flag cleared',
  [FRAUD_PLAYBOOK_AUDIT]: 'Incident playbook ran',
  [CONNECT_ACCOUNT_RESTRICTED_AUDIT]: 'Connect account restricted',
  [CONNECT_ACCOUNT_REJECTED_AUDIT]: 'Connect account rejected',
  [CONNECT_ENFORCEMENT_FAILED_AUDIT]: 'Connect enforcement failed',
  [CONNECT_CHECKOUT_STARTED_AUDIT_ACTION]: 'Connect checkout started',
  [CONNECT_VELOCITY_BLOCKED_AUDIT_ACTION]: 'Connect payment blocked by velocity',
  [ACCOUNT_TENANT_OWNER_CREATED]: 'Workspace owner account created',
  [ACCOUNT_CUSTOMER_PORTAL_CREATED]: 'Customer portal account created',
  [ACCOUNT_CUSTOMER_PORTAL_LINKED]: 'Customer portal account linked',
  [ACCOUNT_CUSTOMER_REFERRAL_CREATED]: 'Customer referral account created',
  'masquerade.start': 'Support session started',
  'masquerade.end': 'Support session ended',
  'masquerade.handoff': 'Support signed in on the workspace',
  'tenant.workspace_purged': 'Canceled workspace deleted',
  'tenant.founding_marked': 'Founding offer marked',
  'tenant.founding_unmarked': 'Founding offer unmarked',
  'tenant.founding_card_verified': 'Founding card payments verified',
  'tenant.founding_card_restored': 'Founding card payments restored',
  'tenant.founding_extra_charge': 'Founding extra charge recorded',
  'sales.lead_created': 'Sales lead created',
  'sales.user_invited': 'Sales user invited',
  'sales.user_invite_resent': 'Sales invite resent',
  'sales.user_invite_revoked': 'Sales invite revoked',
  'integration.api_key_created': 'API key created',
  'integration.api_key_write_access_updated': 'API key write access updated',
  'integration.api_key_revoked': 'API key revoked',
  'member.role_changed': 'Workspace role changed',
  'member.reactivated': 'Workspace member reactivated',
  'member.deactivated': 'Workspace member deactivated',
  'payment.recorded': 'Payment recorded',
  'payment.received': 'Payment received',
  'payment.overpaid': 'Invoice overpaid',
};

export function auditActionLabel(action: string): string {
  return AUDIT_ACTION_LABEL[action] ?? action.replaceAll('.', ' · ').replaceAll('_', ' ');
}

export function personDisplayName(input: {
  displayName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  fallback?: string | null;
}): string {
  const named =
    input.displayName?.trim() ||
    [input.firstName, input.lastName].filter(Boolean).join(' ').trim() ||
    input.email?.trim();
  if (named) return named;
  return input.fallback?.trim() || 'Unknown person';
}

export function workspaceDisplayName(input: {
  name?: string | null;
  slug?: string | null;
  fallback?: string | null;
}): string {
  const name = input.name?.trim();
  const slug = input.slug?.trim();
  if (name && slug) return `${name} (${slug})`;
  if (name) return name;
  if (slug) return slug;
  return input.fallback?.trim() || 'No workspace';
}
