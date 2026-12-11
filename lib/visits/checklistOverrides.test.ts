import { describe, expect, it } from 'vitest';
import { preserveChecklistItemIds, resolveChecklistLayers } from '@/lib/visits/checklistOverrides';
import type { ChecklistTemplateItem } from '@/lib/visits/visitChecklist';

const service: ChecklistTemplateItem[] = [
  { id: 'item_1', label: 'Wipe counters' },
  { id: 'item_2', label: 'Vacuum floors' },
];

describe('resolveChecklistLayers', () => {
  it('uses the service list when no override is saved', () => {
    expect(resolveChecklistLayers({ serviceItems: service })).toEqual([
      { id: 'item_1', label: 'Wipe counters', source: 'service' },
      { id: 'item_2', label: 'Vacuum floors', source: 'service' },
    ]);
  });

  it('appends customer and property adds in that order', () => {
    const resolved = resolveChecklistLayers({
      serviceItems: service,
      customer: {
        mode: 'add',
        items: [{ id: 'ovr_customer', label: 'Baseboards every visit' }],
      },
      property: {
        mode: 'add',
        items: [{ id: 'ovr_property', label: "Don't let the cat out" }],
      },
    });
    expect(resolved.map((item) => [item.label, item.source])).toEqual([
      ['Wipe counters', 'service'],
      ['Vacuum floors', 'service'],
      ['Baseboards every visit', 'customer'],
      ["Don't let the cat out", 'property'],
    ]);
  });

  it('lets a customer replace win over the service list, then still appends a property add', () => {
    const resolved = resolveChecklistLayers({
      serviceItems: service,
      customer: {
        mode: 'replace',
        items: [{ id: 'ovr_customer', label: 'Only the fridge' }],
      },
      property: {
        mode: 'add',
        items: [{ id: 'ovr_property', label: 'Lock the side gate' }],
      },
    });
    expect(resolved).toEqual([
      { id: 'ovr_customer', label: 'Only the fridge', source: 'customer' },
      { id: 'ovr_property', label: 'Lock the side gate', source: 'property' },
    ]);
  });

  it('lets a property replace win over the customer and service lists', () => {
    const resolved = resolveChecklistLayers({
      serviceItems: service,
      customer: {
        mode: 'replace',
        items: [{ id: 'ovr_customer', label: 'Only the fridge' }],
      },
      property: {
        mode: 'replace',
        items: [{ id: 'ovr_property', label: 'Move-out clean only' }],
      },
    });
    expect(resolved).toEqual([
      { id: 'ovr_property', label: 'Move-out clean only', source: 'property' },
    ]);
  });

  it('drops duplicate ids and labels from later layers', () => {
    const resolved = resolveChecklistLayers({
      serviceItems: service,
      customer: {
        mode: 'add',
        items: [
          { id: 'item_1', label: 'Different task' },
          { id: 'ovr_dup_label', label: 'Vacuum floors' },
          { id: 'ovr_dup_case', label: 'wipe counters' },
          { id: 'ovr_keep', label: 'Baseboards every visit' },
          { id: 'ovr_keep', label: 'Second copy of the same id' },
        ],
      },
    });
    expect(resolved.map((item) => item.id)).toEqual(['item_1', 'item_2', 'ovr_keep']);
  });

  it('treats an empty replace as the full list', () => {
    expect(
      resolveChecklistLayers({
        serviceItems: service,
        customer: { mode: 'replace', items: [] },
        property: { mode: 'add', items: [{ id: 'ovr_property', label: 'Still add this' }] },
      }),
    ).toEqual([{ id: 'ovr_property', label: 'Still add this', source: 'property' }]);
  });
});

describe('preserveChecklistItemIds', () => {
  it('keeps the id when the label is unchanged and mints one for a new line', () => {
    let minted = 0;
    const items = preserveChecklistItemIds(
      "Baseboards every visit\nDon't let the cat out\n",
      [{ id: 'ovr_baseboards', label: 'Baseboards every visit' }],
      () => {
        minted += 1;
        return `ovr_new_${minted}`;
      },
    );
    expect(items).toEqual([
      { id: 'ovr_baseboards', label: 'Baseboards every visit' },
      { id: 'ovr_new_1', label: "Don't let the cat out" },
    ]);
  });

  it('drops a repeated label and keeps the first id', () => {
    const items = preserveChecklistItemIds(
      'Cat\ncat\n',
      [{ id: 'ovr_cat', label: 'Cat' }],
      () => 'ovr_should_not_mint',
    );
    expect(items).toEqual([{ id: 'ovr_cat', label: 'Cat' }]);
  });
});
