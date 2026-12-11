import { describe, expect, it, vi } from 'vitest';
import {
  checklistOverrideLineError,
  loadChecklistOverrideLayers,
  preserveChecklistItemIds,
  resolveChecklistLayers,
} from '@/lib/visits/checklistOverrides';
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

  it('lets an empty property replace clear the customer and service lists', () => {
    expect(
      resolveChecklistLayers({
        serviceItems: service,
        customer: { mode: 'add', items: [{ id: 'ovr_customer', label: 'Baseboards' }] },
        property: { mode: 'replace', items: [] },
      }),
    ).toEqual([]);
  });

  it('keeps customer and property tasks when the service template is gone', () => {
    expect(
      resolveChecklistLayers({
        serviceItems: [],
        customer: { mode: 'add', items: [{ id: 'ovr_customer', label: 'Baseboards' }] },
        property: { mode: 'add', items: [{ id: 'ovr_property', label: 'Lock the gate' }] },
      }).map((item) => [item.label, item.source]),
    ).toEqual([
      ['Baseboards', 'customer'],
      ['Lock the gate', 'property'],
    ]);
  });

  it('uses the service list passed in, so a switched service type resolves on its own', () => {
    const moved = resolveChecklistLayers({
      serviceItems: [{ id: 'item_9', label: 'Move-out only' }],
      customer: { mode: 'add', items: [{ id: 'ovr_customer', label: 'Baseboards' }] },
    });
    expect(moved.map((item) => item.label)).toEqual(['Move-out only', 'Baseboards']);
  });

  it('caps each layer at 20 and the resolved list at 60', () => {
    const many = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, index) => ({
        id: `${prefix}_${index}`,
        label: `${prefix} ${index}`,
      }));
    const resolved = resolveChecklistLayers({
      serviceItems: many('svc', 25),
      customer: { mode: 'add', items: many('cus', 25) },
      property: { mode: 'add', items: many('prop', 25) },
    });
    expect(resolved.filter((item) => item.source === 'service')).toHaveLength(20);
    expect(resolved.filter((item) => item.source === 'customer')).toHaveLength(20);
    expect(resolved.filter((item) => item.source === 'property')).toHaveLength(20);
    expect(resolved).toHaveLength(60);
    expect(resolved[0]?.id).toBe('svc_0');
    expect(resolved[20]?.id).toBe('cus_0');
    expect(resolved[40]?.id).toBe('prop_0');
  });
});

describe('checklistOverrideLineError', () => {
  it('accepts an empty replace and a 20-task list', () => {
    expect(checklistOverrideLineError('\n  \n')).toBeNull();
    expect(
      checklistOverrideLineError(Array.from({ length: 20 }, (_, i) => `Task ${i}`).join('\n')),
    ).toBeNull();
  });

  it('rejects a 21st task and a task longer than 120 characters', () => {
    expect(
      checklistOverrideLineError(Array.from({ length: 21 }, (_, i) => `Task ${i}`).join('\n')),
    ).toBe('A checklist can have at most 20 tasks.');
    expect(checklistOverrideLineError('x'.repeat(121))).toBe(
      'Each task can be at most 120 characters.',
    );
  });
});

function overrideQuery(result: {
  data: unknown;
  error: { code?: string; message?: string } | null;
}) {
  const builder = {
    select() {
      return builder;
    },
    eq() {
      return builder;
    },
    then(
      onFulfilled: (value: typeof result) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) {
      return Promise.resolve(result).then(onFulfilled, onRejected);
    },
  };
  return { from: () => builder };
}

describe('loadChecklistOverrideLayers', () => {
  it('reports a missing table separately from a failed read', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const missing = await loadChecklistOverrideLayers(
      overrideQuery({ data: null, error: { code: 'PGRST205', message: 'schema cache' } }) as never,
      { tenantId: 'tenant', customerId: 'customer', propertyId: 'property' },
    );
    expect(missing.status).toBe('missing');

    const failed = await loadChecklistOverrideLayers(
      overrideQuery({
        data: null,
        error: { code: '57014', message: 'canceling statement due to statement timeout' },
      }) as never,
      { tenantId: 'tenant', customerId: 'customer', propertyId: 'property' },
    );
    expect(failed.status).toBe('error');
    expect(failed.customer).toBeNull();
    logged.mockRestore();
  });

  it('keeps the customer row and the matching property row', async () => {
    const loaded = await loadChecklistOverrideLayers(
      overrideQuery({
        data: [
          { property_id: null, mode: 'add', items: [{ id: 'ovr_customer', label: 'Baseboards' }] },
          {
            property_id: 'property-b',
            mode: 'replace',
            items: [{ id: 'ovr_other', label: 'Other house' }],
          },
          {
            property_id: 'property-a',
            mode: 'replace',
            items: [{ id: 'ovr_property', label: 'Cat' }],
          },
        ],
        error: null,
      }) as never,
      { tenantId: 'tenant', customerId: 'customer', propertyId: 'property-a' },
    );
    expect(loaded.status).toBe('ready');
    expect(loaded.customer).toEqual({
      mode: 'add',
      items: [{ id: 'ovr_customer', label: 'Baseboards' }],
    });
    expect(loaded.property).toEqual({
      mode: 'replace',
      items: [{ id: 'ovr_property', label: 'Cat' }],
    });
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
