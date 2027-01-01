import {
  BUILT_IN_ROLE_COMPARISON_COLUMNS,
  BUILT_IN_ROLE_COMPARISON_ROWS,
} from '@/lib/tenant/builtInRoleComparison';
import styles from './employees.module.scss';

export function RoleComparisonTable() {
  return (
    <section className={styles.roleCompare} aria-labelledby="compare-roles-heading">
      <h2 id="compare-roles-heading" className={styles.roleCompareTitle}>
        Compare roles
      </h2>
      <p className={styles.muted}>
        Office staff can run day-to-day work. Plan, payment setup, team changes, and workspace
        settings stay with Owner and Admin.
      </p>
      <div className={styles.tableWrap}>
        <table className={styles.teamTable}>
          <thead>
            <tr>
              <th scope="col">Area</th>
              {BUILT_IN_ROLE_COMPARISON_COLUMNS.map((column) => (
                <th key={column} scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {BUILT_IN_ROLE_COMPARISON_ROWS.map((row) => (
              <tr key={row.area}>
                <th scope="row">{row.area}</th>
                {BUILT_IN_ROLE_COMPARISON_COLUMNS.map((column) => (
                  <td key={column}>{row.values[column]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
