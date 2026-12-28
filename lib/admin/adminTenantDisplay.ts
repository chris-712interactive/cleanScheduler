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
