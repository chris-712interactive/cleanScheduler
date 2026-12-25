import { describe, expect, it } from 'vitest';
import {
  emptyChecklistServiceToggleLabel,
  partitionResolvedChecklistServices,
} from './checklistPreview';

describe('partitionResolvedChecklistServices', () => {
  it('keeps service types that resolved to checklist items and parks the empty ones', () => {
    const partitioned = partitionResolvedChecklistServices([
      { id: 'std-home', resolvedCount: 3 },
      { id: 'std-office', resolvedCount: 0 },
      { id: 'deep-home', resolvedCount: 1 },
      { id: 'deep-office', resolvedCount: 0 },
    ]);

    expect(partitioned.withItems.map((row) => row.id)).toEqual(['std-home', 'deep-home']);
    expect(partitioned.empty.map((row) => row.id)).toEqual(['std-office', 'deep-office']);
  });

  it('treats a catalog with no resolved items as empty', () => {
    const partitioned = partitionResolvedChecklistServices([
      { id: 'a', resolvedCount: 0 },
      { id: 'b', resolvedCount: 0 },
    ]);

    expect(partitioned.withItems).toEqual([]);
    expect(partitioned.empty).toHaveLength(2);
  });
});

describe('emptyChecklistServiceToggleLabel', () => {
  it('names the collapsed empty count and the hide action', () => {
    expect(emptyChecklistServiceToggleLabel(1, false)).toBe('Show 1 empty service type');
    expect(emptyChecklistServiceToggleLabel(4, false)).toBe('Show 4 empty service types');
    expect(emptyChecklistServiceToggleLabel(4, true)).toBe('Hide empty service types');
  });
});
