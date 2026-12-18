import { Button } from '@/components/ui/Button';
import {
  savedCardExpiryLabel,
  type SavedCardSummary,
} from '@/lib/billing/savedPaymentMethodAccess';
import styles from './savedCards.module.scss';

export function SavedCardList({
  cards,
  canManage,
  hiddenFields,
  setDefaultAction,
  removeAction,
}: {
  cards: SavedCardSummary[];
  canManage: boolean;
  hiddenFields: Record<string, string>;
  setDefaultAction: (formData: FormData) => Promise<void>;
  removeAction: (formData: FormData) => Promise<void>;
}) {
  if (!cards.length) {
    return <p className={styles.meta}>No card is saved yet.</p>;
  }

  return (
    <ul className={styles.list}>
      {cards.map((card) => (
        <li key={card.id} className={styles.row}>
          <div className={styles.details}>
            <p className={styles.brand}>
              {card.brandLabel} •••• {card.last4}
            </p>
            <p className={styles.meta}>
              Expires {savedCardExpiryLabel(card.expMonth, card.expYear)}
            </p>
          </div>
          <div className={styles.actions}>
            {card.isDefault ? (
              <p className={styles.defaultFlag}>Default</p>
            ) : canManage ? (
              <form action={setDefaultAction}>
                {Object.entries(hiddenFields).map(([name, value]) => (
                  <input key={name} type="hidden" name={name} value={value} />
                ))}
                <input type="hidden" name="card_id" value={card.id} />
                <Button type="submit" variant="secondary" size="sm">
                  Set as default
                </Button>
              </form>
            ) : null}
            {canManage ? (
              <form action={removeAction}>
                {Object.entries(hiddenFields).map(([name, value]) => (
                  <input key={name} type="hidden" name={name} value={value} />
                ))}
                <input type="hidden" name="card_id" value={card.id} />
                <Button type="submit" variant="danger" size="sm">
                  Remove
                </Button>
              </form>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
