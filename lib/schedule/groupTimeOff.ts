export function groupTimeOffByPerson<T extends { userId: string; personName: string }>(
  rows: readonly T[],
): Array<{ userId: string; personName: string; rows: T[] }> {
  const groups = new Map<string, { userId: string; personName: string; rows: T[] }>();
  for (const row of rows) {
    const existing = groups.get(row.userId);
    if (existing) {
      existing.rows.push(row);
      continue;
    }
    groups.set(row.userId, { userId: row.userId, personName: row.personName, rows: [row] });
  }
  return [...groups.values()].sort((a, b) => a.personName.localeCompare(b.personName));
}

export function groupTimeOffByStatus<T extends { status: string }>(
  rows: readonly T[],
): Array<{ status: string; rows: T[] }> {
  const order = ['pending', 'approved', 'denied', 'cancelled'];
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const list = groups.get(row.status) ?? [];
    list.push(row);
    groups.set(row.status, list);
  }
  return [...groups.entries()]
    .sort((a, b) => {
      const ai = order.indexOf(a[0]);
      const bi = order.indexOf(b[0]);
      return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi) || a[0].localeCompare(b[0]);
    })
    .map(([status, grouped]) => ({ status, rows: grouped }));
}
