export type LaunchImpactCsvRow = {
  cycle: string;
  applicants: number;
  winnerBusiness: string;
  winnerEmail: string;
  awardStarts: string;
  awardEnds: string;
  activeAt6: string;
  subscribedAt6: string;
  jobsAddedAt6: string;
  customersServedAt6: string;
  activeAt12: string;
  subscribedAt12: string;
  jobsAddedAt12: string;
  customersServedAt12: string;
};

const COLUMNS: Array<{ header: string; key: keyof LaunchImpactCsvRow }> = [
  { header: 'Cycle', key: 'cycle' },
  { header: 'Applicants', key: 'applicants' },
  { header: 'Winner business', key: 'winnerBusiness' },
  { header: 'Winner email', key: 'winnerEmail' },
  { header: 'Award start', key: 'awardStarts' },
  { header: 'Award end', key: 'awardEnds' },
  { header: 'Active at 6 months', key: 'activeAt6' },
  { header: 'Subscribed at 6 months', key: 'subscribedAt6' },
  { header: 'Jobs added at 6 months', key: 'jobsAddedAt6' },
  { header: 'Customers served at 6 months', key: 'customersServedAt6' },
  { header: 'Active at 12 months', key: 'activeAt12' },
  { header: 'Subscribed at 12 months', key: 'subscribedAt12' },
  { header: 'Jobs added at 12 months', key: 'jobsAddedAt12' },
  { header: 'Customers served at 12 months', key: 'customersServedAt12' },
];

/**
 * Prefix a cell when the first character that is not a space, tab, or line break
 * would start a spreadsheet formula.
 */
export function guardLaunchCsvFormula(value: string): string {
  const first = value.replace(/^[\t\n\r ]+/, '');
  if (/^[=+\-@]/.test(first)) return `'${value}`;
  return value;
}

/** Spreadsheet formula injection guard, then CSV quoting. */
export function escapeLaunchCsvCell(value: string): string {
  const guarded = guardLaunchCsvFormula(value.replace(/\r\n/g, '\n').replace(/\r/g, '\n'));
  if (/[",\n]/.test(guarded)) return `"${guarded.replace(/"/g, '""')}"`;
  return guarded;
}

export function buildLaunchImpactCsv(rows: LaunchImpactCsvRow[]): string {
  const lines = [COLUMNS.map((column) => escapeLaunchCsvCell(column.header)).join(',')];
  for (const row of rows) {
    lines.push(
      COLUMNS.map((column) => escapeLaunchCsvCell(String(row[column.key] ?? ''))).join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}
