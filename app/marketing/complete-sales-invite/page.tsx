import type { Metadata } from 'next';
import { Card } from '@/components/ui/Card';
import { Container } from '@/components/layout/Container';
import { loadPlatformSalesInviteByToken } from '@/lib/admin/platformSalesInvites';
import { NOINDEX_PAGE_METADATA } from '@/lib/marketing/marketingPageMetadata';
import { createAdminClient } from '@/lib/supabase/server';
import { CompleteSalesInviteForm } from './CompleteSalesInviteForm';

export const metadata: Metadata = {
  ...NOINDEX_PAGE_METADATA,
  title: 'Accept sales invite',
};

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

export default async function CompleteSalesInvitePage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const token = firstParam(sp.token)?.trim() ?? '';
  const loaded = token
    ? await loadPlatformSalesInviteByToken(createAdminClient(), token)
    : { ok: false as const, error: 'This invite URL is missing a token.' };

  return (
    <Container size="sm">
      <Card title="Accept sales invite">
        {loaded.ok ? (
          <>
            <p>
              Set a password for {loaded.invite.email} to join the admin portal as sales. After
              that, sign in and enroll two-factor authentication.
            </p>
            <CompleteSalesInviteForm token={token} />
          </>
        ) : (
          <p>{loaded.error}</p>
        )}
      </Card>
    </Container>
  );
}
