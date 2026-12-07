import { logVisitQualityEventAction } from './qualityEventActions';
import styles from './schedule.module.scss';

export function VisitQualityLogForm({
  tenantSlug,
  visitId,
  cleaners,
}: {
  tenantSlug: string;
  visitId: string;
  cleaners: { id: string; label: string }[];
}) {
  return (
    <form action={logVisitQualityEventAction} className={styles.form} aria-label="Log quality">
      <input type="hidden" name="tenant_slug" value={tenantSlug} />
      <input type="hidden" name="visit_id" value={visitId} />
      <h2 className={styles.visitScheduleSectionTitle}>Quality</h2>
      <p className={styles.rowMeta}>
        Log a complaint or a re-clean against this visit. It shows on Quality and profit for owners
        and admins.
      </p>
      <label className={styles.label}>
        Note
        <input name="note" className={styles.input} type="text" maxLength={2000} />
      </label>
      <label className={styles.label}>
        Attribute to
        <select
          name="cleaner_user_id"
          className={styles.select}
          defaultValue={cleaners[0]?.id ?? ''}
        >
          <option value="">No cleaner</option>
          {cleaners.map((cleaner) => (
            <option key={cleaner.id} value={cleaner.id}>
              {cleaner.label}
            </option>
          ))}
        </select>
      </label>
      <div className={styles.rowActions}>
        <button type="submit" name="kind" value="complaint" className={styles.dangerBtn}>
          Log complaint
        </button>
        <button type="submit" name="kind" value="reclean" className={styles.dangerBtn}>
          Log re-clean
        </button>
      </div>
    </form>
  );
}
