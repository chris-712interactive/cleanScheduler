import { Card } from '@/components/ui/Card';
import { AddSavedCard } from '@/components/billing/AddSavedCard';
import { SavedCardList } from '@/components/billing/SavedCardList';
import { loadSavedCardsForCustomer } from '@/lib/billing/savedPaymentMethods';
import { publicEnv } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase/server';
import {
  beginOfficeCardSetup,
  completeOfficeCardSetup,
  removeOfficeCardAction,
  setDefaultOfficeCardAction,
} from './savedPaymentMethodActions';

export async function CustomerSavedCardsPanel({
  tenantSlug,
  tenantId,
  customerId,
  canManage,
}: {
  tenantSlug: string;
  tenantId: string;
  customerId: string;
  canManage: boolean;
}) {
  const loaded = await loadSavedCardsForCustomer(createAdminClient(), tenantId, customerId);
  const publishableKey = publicEnv.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim() || null;

  return (
    <Card
      title="Cards on file"
      description="Save a card for this customer. The card number stays with Stripe."
    >
      {loaded.ok ? (
        <SavedCardList
          cards={loaded.cards}
          canManage={canManage}
          hiddenFields={{ tenant_slug: tenantSlug, customer_id: customerId }}
          setDefaultAction={setDefaultOfficeCardAction}
          removeAction={removeOfficeCardAction}
        />
      ) : (
        <p>{loaded.error}</p>
      )}
      {canManage && loaded.ok ? (
        <AddSavedCard
          publishableKey={publishableKey}
          begin={beginOfficeCardSetup.bind(null, tenantSlug, customerId)}
          complete={completeOfficeCardSetup.bind(null, tenantSlug, customerId)}
        />
      ) : null}
    </Card>
  );
}
