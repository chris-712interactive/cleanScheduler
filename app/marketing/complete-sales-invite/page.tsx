import type { Metadata } from 'next';
import { Card } from '@/components/ui/Card';
import { Container } from '@/components/layout/Container';
import { NOINDEX_PAGE_METADATA } from '@/lib/marketing/marketingPageMetadata';
import { CompleteSalesInviteForm } from './CompleteSalesInviteForm';

export const metadata: Metadata = {
  ...NOINDEX_PAGE_METADATA,
  title: 'Accept sales invite',
};

export default function CompleteSalesInvitePage() {
  return (
    <Container size="sm">
      <Card title="Accept sales invite">
        <CompleteSalesInviteForm />
      </Card>
    </Container>
  );
}
