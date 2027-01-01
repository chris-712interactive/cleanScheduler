import { Button } from '@/components/ui/Button';
import {
  foundingChoicePaidMonthsEnd,
  foundingHalfPriceLabel,
  foundingPrepaidLabel,
  foundingRegularPriceLabel,
  type FoundingOfferRow,
  type FoundingPlan,
} from '@/lib/billing/foundingOffer';
import { startFoundingCheckout, startFoundingYesCheckout } from './foundingActions';
import styles from './billing.module.scss';

function formatDay(iso: string | null): string {
  if (!iso) return 'the end of the free days';
  return new Date(iso).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

export function FoundingOfferChoices({
  tenantSlug,
  offer,
  canManage,
  showYes,
}: {
  tenantSlug: string;
  offer: FoundingOfferRow;
  canManage: boolean;
  showYes: boolean;
}) {
  const paid = Boolean(offer.first_paid_at);
  const cardSaved = Boolean(offer.stripe_schedule_id) && !paid;
  const freeEnd = formatDay(offer.free_ends_at);
  const paidMonthsEnd = formatDay(
    foundingChoicePaidMonthsEnd({
      now: new Date(),
      freeEndsAt: offer.free_ends_at,
    }).toISOString(),
  );
  const plans: FoundingPlan[] = ['starter', 'business'];

  return (
    <div className={styles.subscribeBlock}>
      <h3 className={styles.subscribeBlockTitle}>Founding customer offer</h3>
      <p className={styles.subscribeBlockLead}>
        Choose half-price monthly for 6 months, or one payment for 6 months. The regular price is
        shown on each option. Nothing more is charged unless you say yes. Choosing before the free
        days end keeps the rest of those free days.
      </p>
      {paid ? (
        <p className={styles.subscribeBlockLead}>
          This founding choice is paid. The paid period ends {formatDay(offer.offer_ends_at)}.
        </p>
      ) : cardSaved ? (
        <p className={styles.subscribeBlockLead}>
          The card is saved. Paid founding access starts only after the first successful charge.
        </p>
      ) : !canManage ? (
        <p className={styles.subscribeBlockLead}>
          Ask an owner or someone who can manage billing to choose.
        </p>
      ) : (
        plans.map((plan) => (
          <div key={plan} className={styles.subscribeBlock}>
            <h4 className={styles.subscribeBlockTitle}>
              {plan === 'starter' ? 'Starter' : 'Business'}
            </h4>
            <p className={styles.subscribeBlockLead}>
              Regular price {foundingRegularPriceLabel(plan)}/month. Free days end {freeEnd}. The
              six paid months start after that and end {paidMonthsEnd}. Nothing more is charged
              without a yes.
            </p>
            <form action={startFoundingCheckout}>
              <input type="hidden" name="tenant_slug" value={tenantSlug} />
              <input type="hidden" name="founding_plan" value={plan} />
              <input type="hidden" name="founding_choice" value="monthly_half" />
              <p className={styles.subscribeBlockLead}>
                Half-price monthly {foundingHalfPriceLabel(plan)} for 6 months. Regular price{' '}
                {foundingRegularPriceLabel(plan)}/month. The six paid months end {paidMonthsEnd}.
              </p>
              <Button type="submit" variant="secondary">
                Half-price monthly {foundingHalfPriceLabel(plan)} for 6 months
              </Button>
            </form>
            <form action={startFoundingCheckout}>
              <input type="hidden" name="tenant_slug" value={tenantSlug} />
              <input type="hidden" name="founding_plan" value={plan} />
              <input type="hidden" name="founding_choice" value="prepaid" />
              <p className={styles.subscribeBlockLead}>
                One payment {foundingPrepaidLabel(plan)} for 6 months. Regular price{' '}
                {foundingRegularPriceLabel(plan)}/month. The six paid months end {paidMonthsEnd}.
              </p>
              <Button type="submit" variant="secondary">
                One payment {foundingPrepaidLabel(plan)} for 6 months
              </Button>
            </form>
          </div>
        ))
      )}
      {showYes && canManage ? (
        <form action={startFoundingYesCheckout}>
          <input type="hidden" name="tenant_slug" value={tenantSlug} />
          <p className={styles.subscribeBlockLead}>
            Continue at{' '}
            {foundingRegularPriceLabel(offer.plan === 'business' ? 'business' : 'starter')}
            /month. The first regular charge is after the founding months. A missing or expired card
            is collected before the yes is complete.
          </p>
          <Button type="submit">
            Yes, continue at{' '}
            {foundingRegularPriceLabel(offer.plan === 'business' ? 'business' : 'starter')}/month
          </Button>
        </form>
      ) : null}
    </div>
  );
}
