import type { QuoteStatus } from '@/lib/tenant/quoteLabels';

const ON_ENTER_STATUSES: readonly QuoteStatus[] = [
  'draft',
  'sent',
  'accepted',
  'declined',
  'expired',
];

export type ParsedOnEnterStatus =
  { ok: true; status: QuoteStatus | null } | { ok: false; error: 'invalid_on_enter_status' };

/** Empty and "none" leave the quote status unchanged. Anything else must be a system status. */
export function parseOnEnterStatus(raw: string): ParsedOnEnterStatus {
  const value = raw.trim().toLowerCase();
  if (value === '' || value === 'none') return { ok: true, status: null };
  if ((ON_ENTER_STATUSES as readonly string[]).includes(value)) {
    return { ok: true, status: value as QuoteStatus };
  }
  return { ok: false, error: 'invalid_on_enter_status' };
}

export type QuotePipelineStageFormRow = {
  id: string;
  name: string;
  sortOrder: number;
  /** Null when this row did not submit a hidden checkbox. The action keeps the saved flag. */
  hidden: boolean | null;
  onEnterStatus: QuoteStatus | null;
};

export type QuotePipelineStageForm =
  | {
      ok: true;
      rows: QuotePipelineStageFormRow[];
      newStage: { name: string; onEnterStatus: QuoteStatus | null } | null;
    }
  | { ok: false; error: 'invalid_on_enter_status' };

function readStrings(formData: FormData, name: string): string[] {
  return formData.getAll(name).map((value) => String(value));
}

export function readQuotePipelineStageForm(formData: FormData): QuotePipelineStageForm {
  const stageIds = readStrings(formData, 'stage_id');
  const names = readStrings(formData, 'stage_name').map((value) => value.trim());
  const hiddenFlags = readStrings(formData, 'stage_hidden').map((value) => value === 'on');
  const sortOrders = readStrings(formData, 'stage_sort').map((value) => Number(value));
  const onEnterValues = readStrings(formData, 'stage_on_enter_status');

  if (onEnterValues.length !== stageIds.length) {
    return { ok: false, error: 'invalid_on_enter_status' };
  }

  const rows: QuotePipelineStageFormRow[] = [];
  for (let i = 0; i < stageIds.length; i++) {
    const id = stageIds[i]?.trim() ?? '';
    if (!id) continue;
    const parsed = parseOnEnterStatus(onEnterValues[i] ?? '');
    if (!parsed.ok) return parsed;
    const sortOrder = sortOrders[i];
    rows.push({
      id,
      name: names[i] ?? '',
      sortOrder: sortOrder != null && Number.isFinite(sortOrder) ? sortOrder : i,
      hidden: hiddenFlags[i] ?? null,
      onEnterStatus: parsed.status,
    });
  }

  const newName = String(formData.get('new_stage_name') ?? '').trim();
  if (!newName) return { ok: true, rows, newStage: null };

  const parsedNew = parseOnEnterStatus(String(formData.get('new_stage_on_enter_status') ?? ''));
  if (!parsedNew.ok) return parsedNew;
  return { ok: true, rows, newStage: { name: newName, onEnterStatus: parsedNew.status } };
}

export function newCustomStageInsert(
  tenantId: string,
  name: string,
  sortOrder: number,
  onEnterStatus: QuoteStatus | null,
) {
  return {
    tenant_id: tenantId,
    name,
    sort_order: sortOrder,
    is_hidden: false,
    is_system: false,
    system_status: null,
    on_enter_status: onEnterStatus,
  };
}
