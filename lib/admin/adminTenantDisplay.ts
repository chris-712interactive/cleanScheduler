export function adminTenantStatusLabel(isActive: boolean): string {
  return isActive ? 'Tenant: active' : 'Tenant: inactive';
}

export function adminBillingStatusLabel(status: string | null | undefined): string | null {
  const value = status?.trim();
  if (!value) return null;
  return `Billing: ${value}`;
}

export function displayOrDash(value: unknown): string {
  const text = String(value ?? '').trim();
  return text || '—';
}

export function founderTenantCountCopy(input: {
  activeTenants: number;
  tenantsOnTrial: number;
}): string {
  return `${input.activeTenants} active workspace${input.activeTenants === 1 ? '' : 's'} · ${input.tenantsOnTrial} on trial. The Tenants list also includes inactive, canceled, and paid workspaces, so its row count can differ.`;
}

export const ADMIN_GRANT_PRICE_LABEL = 'Free (admin grant)';

export function adminPlanPriceLabel(input: {
  adminGrantedAt: string | null | undefined;
  monthlyPriceUsd: number | null;
}): string | null {
  if (input.adminGrantedAt) return ADMIN_GRANT_PRICE_LABEL;
  if (input.monthlyPriceUsd == null) return null;
  return `$${input.monthlyPriceUsd}/mo`;
}
