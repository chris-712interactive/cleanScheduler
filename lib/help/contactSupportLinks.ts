import type { TenantRole } from '@/lib/auth/types';
import { hasMinimumTenantRole } from '@/lib/auth/tenantRoleAccess';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';

export type HelpContactWorkspace = {
  slug: string;
  name: string;
  role: TenantRole;
};

export type HelpContactSupportLink = {
  href: string;
  label: string;
};

/** Workspace Contact support URLs for owners and admins. Other roles stay off this list. */
export function helpContactSupportLinks(
  workspaces: HelpContactWorkspace[],
): HelpContactSupportLink[] {
  return workspaces
    .filter((workspace) => workspace.slug.trim() && hasMinimumTenantRole(workspace.role, 'admin'))
    .map((workspace) => ({
      href: `${getPublicOrigin(workspace.slug.trim().toLowerCase())}/settings/support`,
      label: workspace.name.trim() || workspace.slug,
    }));
}
