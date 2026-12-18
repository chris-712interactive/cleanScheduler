import { describe, expect, it } from 'vitest';
import type { QuotePipelineStage } from '@/lib/tenant/quotePipelineStages';
import { quoteStageMoveWrites } from '@/lib/tenant/quotePipelineStages';
import {
  newCustomStageInsert,
  parseOnEnterStatus,
  readQuotePipelineStageForm,
} from '@/lib/tenant/quotePipelineStageForm';

function stage(
  partial: Partial<QuotePipelineStage> & Pick<QuotePipelineStage, 'id'>,
): QuotePipelineStage {
  return {
    tenant_id: 'tenant-a',
    name: 'Follow-up',
    sort_order: 5,
    is_hidden: false,
    is_system: false,
    system_status: null,
    on_enter_status: null,
    ...partial,
  };
}

describe('parseOnEnterStatus', () => {
  it('treats blank and none as leave unchanged', () => {
    expect(parseOnEnterStatus('')).toEqual({ ok: true, status: null });
    expect(parseOnEnterStatus(' none ')).toEqual({ ok: true, status: null });
  });

  it('accepts each system quote status', () => {
    for (const status of ['draft', 'sent', 'accepted', 'declined', 'expired'] as const) {
      expect(parseOnEnterStatus(status.toUpperCase())).toEqual({ ok: true, status });
    }
  });

  it('rejects a status that is not on the quote', () => {
    expect(parseOnEnterStatus('archived')).toEqual({
      ok: false,
      error: 'invalid_on_enter_status',
    });
  });
});

describe('readQuotePipelineStageForm', () => {
  it('keeps a custom stage status and a new stage status for the insert', () => {
    const form = new FormData();
    form.append('stage_id', 'system-sent');
    form.append('stage_id', 'custom-follow');
    form.append('stage_name', 'Sent');
    form.append('stage_name', 'Follow-up');
    form.append('stage_sort', '0');
    form.append('stage_sort', '1');
    form.append('stage_on_enter_status', 'sent');
    form.append('stage_on_enter_status', 'declined');
    form.set('new_stage_name', 'Viewed');
    form.set('new_stage_on_enter_status', 'draft');

    const parsed = readQuotePipelineStageForm(form);
    expect(parsed).toEqual({
      ok: true,
      rows: [
        {
          id: 'system-sent',
          name: 'Sent',
          sortOrder: 0,
          hidden: null,
          onEnterStatus: 'sent',
        },
        {
          id: 'custom-follow',
          name: 'Follow-up',
          sortOrder: 1,
          hidden: null,
          onEnterStatus: 'declined',
        },
      ],
      newStage: { name: 'Viewed', onEnterStatus: 'draft' },
    });
    if (!parsed.ok || !parsed.newStage) return;
    expect(
      newCustomStageInsert('tenant-a', parsed.newStage.name, 6, parsed.newStage.onEnterStatus),
    ).toMatchObject({
      tenant_id: 'tenant-a',
      name: 'Viewed',
      is_system: false,
      system_status: null,
      on_enter_status: 'draft',
    });
  });

  it('persists null when the new stage leaves status unchanged', () => {
    const form = new FormData();
    form.set('new_stage_name', 'Viewed');
    form.set('new_stage_on_enter_status', '');
    const parsed = readQuotePipelineStageForm(form);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok || !parsed.newStage) return;
    expect(
      newCustomStageInsert('tenant-a', parsed.newStage.name, 3, parsed.newStage.onEnterStatus),
    ).toMatchObject({ on_enter_status: null, system_status: null, is_system: false });
  });

  it('rejects the save when a stage status is not allowed', () => {
    const form = new FormData();
    form.append('stage_id', 'custom-follow');
    form.append('stage_name', 'Follow-up');
    form.append('stage_sort', '1');
    form.append('stage_on_enter_status', 'won');
    form.set('new_stage_name', 'Viewed');
    expect(readQuotePipelineStageForm(form)).toEqual({
      ok: false,
      error: 'invalid_on_enter_status',
    });
  });
});

describe('quoteStageMoveWrites', () => {
  it('sets the system status when a custom stage has an enter status', () => {
    const custom = stage({ id: 'custom-follow', on_enter_status: 'sent' });
    expect(quoteStageMoveWrites(custom)).toEqual({
      kind: 'set_status',
      status: 'sent',
      stageId: 'custom-follow',
      thenStageId: 'custom-follow',
    });
  });

  it('leaves the system status unchanged when the custom stage has no enter status', () => {
    expect(quoteStageMoveWrites(stage({ id: 'custom-viewed' }))).toEqual({
      kind: 'stage_only',
      stageId: 'custom-viewed',
    });
  });

  it('sets the matching system status for a system column', () => {
    expect(
      quoteStageMoveWrites(
        stage({
          id: 'system-declined',
          name: 'Declined',
          is_system: true,
          system_status: 'declined',
          on_enter_status: 'declined',
        }),
      ),
    ).toEqual({
      kind: 'set_status',
      status: 'declined',
      stageId: 'system-declined',
      thenStageId: null,
    });
  });
});
