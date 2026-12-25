export function partitionResolvedChecklistServices<T extends { resolvedCount: number }>(
  services: readonly T[],
): { withItems: T[]; empty: T[] } {
  const withItems: T[] = [];
  const empty: T[] = [];
  for (const service of services) {
    if (service.resolvedCount > 0) withItems.push(service);
    else empty.push(service);
  }
  return { withItems, empty };
}

export function emptyChecklistServiceToggleLabel(count: number, expanded: boolean): string {
  if (expanded) return 'Hide empty service types';
  if (count === 1) return 'Show 1 empty service type';
  return `Show ${count} empty service types`;
}
