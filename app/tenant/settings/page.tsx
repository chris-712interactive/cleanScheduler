import { redirect } from 'next/navigation';
import Link from 'next/link';
import type { LucideIcon } from 'lucide-react';
import {
  Bot,
  Building2,
  Cable,
  ClipboardList,
  Globe,
  Inbox,
  LayoutTemplate,
  LifeBuoy,
  Map,
  MapPin,
  Route,
  Percent,
  KeyRound,
  Shield,
  SlidersHorizontal,
  Tag,
  UserRound,
  Users,
} from 'lucide-react';
import { PageHeader } from '@/components/portal/PageHeader';
import { Stack } from '@/components/layout/Stack';
import { StatusPill } from '@/components/ui/StatusPill';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { createAdminClient } from '@/lib/supabase/server';
import { isFieldEmployeeRole } from '@/lib/tenant/fieldEmployeeAccess';
import { getSettingsHubCardSummaries } from '@/lib/tenant/settingsHubSummary';
import { isQuickBooksConfigured } from '@/lib/quickbooks/config';
import styles from './settings-hub.module.scss';

export const dynamic = 'force-dynamic';

type HubLink = {
  href: string;
  label: string;
  description: string;
  icon: LucideIcon;
};

type HubGroup = {
  title: string;
  lead: string;
  links: HubLink[];
};

const HUB_GROUPS: HubGroup[] = [
  {
    title: 'Your workspace',
    lead: 'Company profile, day-to-day defaults, and how you organize crews.',
    links: [
      {
        href: '/settings/business',
        label: 'Business settings',
        description: 'Profile, branding, work week, and business address.',
        icon: Building2,
      },
      {
        href: '/settings/operations',
        label: 'Operations',
        description: 'Quotes, scheduling defaults, payments, and notifications.',
        icon: SlidersHorizontal,
      },
      {
        href: '/settings/scheduling',
        label: 'Scheduling logic',
        description:
          'Weight drive time, preferred cleaners, skills, crew size, and the rest of the day plan.',
        icon: Route,
      },
      {
        href: '/settings/crews',
        label: 'Saved crews',
        description:
          'Name a crew, such as Team A, and assign those people to a visit in one step (Business and Pro).',
        icon: Users,
      },
      {
        href: '/settings/quotes-pipeline',
        label: 'Quotes pipeline',
        description: 'Customize Kanban columns on your quotes board (Pro).',
        icon: ClipboardList,
      },
      {
        href: '/settings/services',
        label: 'Job types',
        description: 'Built-in and custom job types, durations, and checklists for the schedule.',
        icon: ClipboardList,
      },
      {
        href: '/settings/locations',
        label: 'Locations',
        description: 'Branches and territories for multi-crew ops (Pro).',
        icon: MapPin,
      },
      {
        href: '/settings/service-zones',
        label: 'Service zones',
        description: 'Communities and areas for organizing customer locations.',
        icon: Map,
      },
      {
        href: '/settings/compensation',
        label: 'Compensation',
        description: 'Commission, tip split, and per-job rates for payroll reports.',
        icon: Percent,
      },
    ],
  },
  {
    title: 'Customer experience',
    lead: 'How clients access your portal and how outside tools connect.',
    links: [
      {
        href: '/settings/customer-portal',
        label: 'Customer portal',
        description: 'White-label custom domain for client-facing portal (Pro).',
        icon: Globe,
      },
      {
        href: '/settings/booking-requests',
        label: 'Online booking',
        description: 'Public booking page: off, quote request, or instant visit booking.',
        icon: Inbox,
      },
      {
        href: '/settings/website',
        label: 'Website',
        description: 'Public marketing pages, SEO, and site appearance (Business+).',
        icon: LayoutTemplate,
      },
      {
        href: '/settings/website/leads',
        label: 'Leads',
        description: 'Quote requests and contact form submissions.',
        icon: Inbox,
      },
      {
        href: '/settings/promotions',
        label: 'Promotions',
        description: 'Discount codes and customer wallet credits (Business+).',
        icon: Tag,
      },
      {
        href: '/settings/referrals',
        label: 'Referral program',
        description: 'Who earns referral rewards and which promotion templates apply (Business+).',
        icon: Users,
      },
      {
        href: '/referrals',
        label: 'Referral activity',
        description: 'Attributions, rewards issued, and CSV export (Business+).',
        icon: Users,
      },
      {
        href: '/settings/integrations',
        label: 'Integrations',
        description: isQuickBooksConfigured()
          ? 'QuickBooks Online (Business and Pro), plus REST API keys and webhooks (Pro).'
          : 'QuickBooks Online (Business and Pro, coming soon), plus REST API keys and webhooks (Pro).',
        icon: Cable,
      },
      {
        href: '/settings/ai-apps',
        label: 'Connected AI apps',
        description: 'See which AI assistants can read this workspace, and disconnect them.',
        icon: Bot,
      },
    ],
  },
  {
    title: 'Team & access',
    lead: 'Your personal account, sign-in security, and workspace permissions.',
    links: [
      {
        href: '/settings/account',
        label: 'Account',
        description: 'Your profile, appearance, passkeys, and authenticator app.',
        icon: UserRound,
      },
      {
        href: '/settings/security',
        label: 'Sign-in security',
        description: 'Allow passkeys and choose which second steps this workspace requires.',
        icon: KeyRound,
      },
      {
        href: '/settings/roles',
        label: 'Roles & permissions',
        description: 'Understand workspace roles and what each can access.',
        icon: Shield,
      },
      {
        href: '/settings/support',
        label: 'Contact support',
        description: 'Allow support to enter, review that activity, or open a ticket.',
        icon: LifeBuoy,
      },
    ],
  },
];

export default async function TenantSettingsHubPage() {
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug, '/settings');
  if (isFieldEmployeeRole(membership.role)) {
    redirect('/settings/account');
  }

  const admin = createAdminClient();
  const cardSummaries = await getSettingsHubCardSummaries({
    admin,
    tenantId: membership.tenantId,
    role: membership.role,
  });

  return (
    <>
      <PageHeader title="Settings" titleHint="Manage your business settings and preferences." />

      <Stack gap={6}>
        <header className={styles.hubHero}>
          <h2 className={styles.hubHeroTitle}>Everything in one place</h2>
          <p className={styles.hubHeroLead}>
            Settings are grouped by what you are trying to do. Start with business profile and
            operations, then set up customer-facing tools when you are ready.
          </p>
        </header>

        {HUB_GROUPS.map((group) => {
          const groupId = group.title.toLowerCase().replace(/\s+/g, '-');

          return (
            <section key={group.title} className={styles.hubGroup} aria-labelledby={groupId}>
              <header className={styles.hubGroupHeader}>
                <h3 id={groupId} className={styles.hubGroupTitle}>
                  {group.title}
                </h3>
                <p className={styles.hubGroupLead}>{group.lead}</p>
              </header>

              <nav className={styles.hubGrid} aria-label={group.title}>
                {group.links.map(({ href, label, description, icon: Icon }) => {
                  const summary = cardSummaries[href];

                  return (
                    <Link key={href} href={href} className={styles.hubCard}>
                      <span className={styles.hubCardIcon} aria-hidden>
                        <Icon size={20} strokeWidth={2} />
                      </span>
                      <span className={styles.hubCardCopy}>
                        <span className={styles.hubCardTitleRow}>
                          <span className={styles.hubCardTitle}>{label}</span>
                          {summary?.status ? (
                            <span className={styles.hubCardStatus}>
                              <StatusPill tone={summary.status.tone}>
                                {summary.status.label}
                              </StatusPill>
                            </span>
                          ) : null}
                        </span>
                        <span className={styles.hubCardDescription}>{description}</span>
                      </span>
                    </Link>
                  );
                })}
              </nav>
            </section>
          );
        })}
      </Stack>
    </>
  );
}
