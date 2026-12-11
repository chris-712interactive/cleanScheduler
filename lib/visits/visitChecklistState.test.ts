import { describe, expect, it } from 'vitest';
import {
  checklistSnapshotForVisit,
  nextVisitChecklistSnapshot,
  pickChecklistTemplateItems,
} from '@/lib/visits/visitChecklistState';
import type { ResolvedChecklistItem } from '@/lib/visits/checklistOverrides';

describe('pickChecklistTemplateItems', () => {
  const consultationItems = [{ id: 'c1', label: 'Measure rooms' }];
  const serviceItems = [{ id: 's1', label: 'Wipe counters' }];

  it('uses consultation checklist for consultation visits', () => {
    const items = pickChecklistTemplateItems({
      visitPurpose: 'consultation',
      consultationChecklistItems: consultationItems,
      serviceChecklistItems: serviceItems,
    });
    expect(items).toEqual(consultationItems);
  });

  it('uses crew checklist for service visits', () => {
    const items = pickChecklistTemplateItems({
      visitPurpose: 'service',
      consultationChecklistItems: consultationItems,
      serviceChecklistItems: serviceItems,
    });
    expect(items).toEqual(serviceItems);
  });

  it('returns empty when consultation has no template items', () => {
    expect(
      pickChecklistTemplateItems({
        visitPurpose: 'consultation',
        consultationChecklistItems: [],
        serviceChecklistItems: serviceItems,
      }),
    ).toEqual([]);
  });
});

describe('nextVisitChecklistSnapshot', () => {
  const template: ResolvedChecklistItem[] = [
    { id: 'item_1', label: 'Wipe counters', source: 'service' },
    { id: 'ovr_cat', label: "Don't let the cat out", source: 'property' },
  ];

  it('snapshots the resolved list the first time a visit has no saved row', () => {
    const snapshot = nextVisitChecklistSnapshot({ existing: null, template });
    expect(snapshot.insert).toBe(true);
    expect(snapshot.items).toEqual([
      { id: 'item_1', label: 'Wipe counters', source: 'service', done: false, done_at: null },
      {
        id: 'ovr_cat',
        label: "Don't let the cat out",
        source: 'property',
        done: false,
        done_at: null,
      },
    ]);
  });

  it('keeps the saved checklist when the template changes later', () => {
    const saved = [
      {
        id: 'item_1',
        label: 'Wipe counters',
        source: 'service',
        done: true,
        done_at: '2026-06-01T15:00:00.000Z',
      },
    ];
    const snapshot = nextVisitChecklistSnapshot({
      existing: saved,
      template: [{ id: 'item_9', label: 'New task', source: 'customer' }],
    });
    expect(snapshot.insert).toBe(false);
    expect(snapshot.items).toEqual(saved);
  });

  it('does not invent a row when nothing resolves yet', () => {
    expect(nextVisitChecklistSnapshot({ existing: null, template: [] })).toEqual({
      items: [],
      insert: false,
    });
  });

  it('does not refill a visit that already snapshotted an empty list', () => {
    const snapshot = nextVisitChecklistSnapshot({
      existing: [],
      template,
    });
    expect(snapshot.insert).toBe(false);
    expect(snapshot.items).toEqual([]);
  });
});

describe('checklistSnapshotForVisit', () => {
  const template: ResolvedChecklistItem[] = [
    { id: 'item_1', label: 'Wipe counters', source: 'service' },
  ];

  it('does not snapshot when the override read failed and nothing is saved yet', () => {
    expect(
      checklistSnapshotForVisit({
        existing: null,
        overrideStatus: 'error',
        template,
      }),
    ).toEqual({ items: [], insert: false });
  });

  it('still snapshots the service list when the override table is not installed', () => {
    const snapshot = checklistSnapshotForVisit({
      existing: null,
      overrideStatus: 'missing',
      template,
    });
    expect(snapshot.insert).toBe(true);
    expect(snapshot.items[0]?.id).toBe('item_1');
  });

  it('keeps a saved snapshot when a later override read fails', () => {
    const saved = [
      {
        id: 'item_1',
        label: 'Wipe counters',
        source: 'service' as const,
        done: true,
        done_at: '2026-06-01T15:00:00.000Z',
      },
    ];
    const snapshot = checklistSnapshotForVisit({
      existing: saved,
      overrideStatus: 'error',
      template: [{ id: 'item_9', label: 'New task', source: 'customer' }],
    });
    expect(snapshot.insert).toBe(false);
    expect(snapshot.items).toEqual(saved);
  });
});
