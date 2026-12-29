import type { SupabaseClient } from '@supabase/supabase-js';
import { parseCsvTable } from '@/lib/csv/parseCsv';
import { collapseWhitespace } from '@/lib/tenant/customerImport/normalize';
import { suggestScheduleColumnMap } from '@/lib/tenant/scheduleImport/columnMap';
import {
  importedCleanerNoteValue,
  parseImportedEmployeeIds,
} from '@/lib/tenant/employeeImport/names';
import { isMissingEmployeeImportSchema } from '@/lib/tenant/employeeImport/schema';
import type { EmployeeImportDraft } from '@/lib/tenant/employeeImport/types';
import type { Database } from '@/lib/supabase/database.types';

type Admin = SupabaseClient<Database>;
const PAGE_SIZE = 1000;

export function draftsFromCleanerNames(
  names: Array<{ name: string; importedEmployeeId?: string | null }>,
): EmployeeImportDraft[] {
  const seen = new Set<string>();
  const drafts: EmployeeImportDraft[] = [];
  for (const row of names) {
    const name = collapseWhitespace(row.name);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    drafts.push({
      sourceRow: drafts.length + 2,
      fullName: name,
      firstName: null,
      lastName: null,
      email: null,
      phone: null,
      importedEmployeeId: row.importedEmployeeId ?? null,
      statusRaw: null,
      selected: true,
    });
  }
  return drafts;
}

export function cleanerNamesFromScheduleCsv(text: string): Array<{
  name: string;
  importedEmployeeId: string | null;
}> {
  const table = parseCsvTable(text);
  const map = suggestScheduleColumnMap(table.headers);
  const assignedHeader = map.assignedTo;
  const idHeader =
    table.headers.find((header) =>
      ['employee id', 'cleaner id', 'staff id', 'assigned employee id'].includes(
        header.trim().toLowerCase(),
      ),
    ) ?? null;
  if (!assignedHeader && !idHeader) return [];
  const assignedIndex = assignedHeader
    ? table.headers.findIndex(
        (header) => header.trim().toLowerCase() === assignedHeader.toLowerCase(),
      )
    : -1;
  const idIndex = idHeader
    ? table.headers.findIndex((header) => header.trim().toLowerCase() === idHeader.toLowerCase())
    : -1;
  const names: Array<{ name: string; importedEmployeeId: string | null }> = [];
  for (const row of table.rows) {
    const assigned = assignedIndex >= 0 ? collapseWhitespace(row[assignedIndex] ?? '') : '';
    const ids = idIndex >= 0 ? parseImportedEmployeeIds(row[idIndex] ?? '') : [];
    if (assigned) {
      names.push({ name: assigned, importedEmployeeId: ids[0] ?? null });
    }
  }
  return names;
}

export async function loadImportedCleanerNames(
  admin: Admin,
  tenantId: string,
): Promise<Array<{ name: string; importedEmployeeId: string | null }>> {
  const names: Array<{ name: string; importedEmployeeId: string | null }> = [];
  let afterId: string | null = null;
  for (;;) {
    let query = admin
      .from('tenant_scheduled_visits')
      .select('id, notes, imported_cleaner_value, imported_employee_ids')
      .eq('tenant_id', tenantId)
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (afterId) query = query.gt('id', afterId);
    const { data, error } = await query;
    if (error) {
      if (isMissingEmployeeImportSchema(error)) {
        return loadImportedCleanerNamesFromNotes(admin, tenantId);
      }
      throw new Error(error.message);
    }
    const page = data ?? [];
    for (const row of page) {
      const value =
        row.imported_cleaner_value?.trim() || importedCleanerNoteValue(row.notes) || null;
      if (!value) continue;
      const ids = parseImportedEmployeeIds(row.imported_employee_ids);
      names.push({ name: value, importedEmployeeId: ids[0] ?? null });
    }
    if (page.length < PAGE_SIZE) break;
    afterId = page[page.length - 1]!.id;
  }

  afterId = null;
  for (;;) {
    let query = admin
      .from('recurring_appointment_rules')
      .select('id, import_notes, imported_cleaner_value, imported_employee_ids')
      .eq('tenant_id', tenantId)
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (afterId) query = query.gt('id', afterId);
    const { data, error } = await query;
    if (error) {
      if (isMissingEmployeeImportSchema(error)) break;
      throw new Error(error.message);
    }
    const page = data ?? [];
    for (const row of page) {
      const value =
        row.imported_cleaner_value?.trim() || importedCleanerNoteValue(row.import_notes) || null;
      if (!value) continue;
      const ids = parseImportedEmployeeIds(row.imported_employee_ids);
      names.push({ name: value, importedEmployeeId: ids[0] ?? null });
    }
    if (page.length < PAGE_SIZE) break;
    afterId = page[page.length - 1]!.id;
  }
  return names;
}

async function loadImportedCleanerNamesFromNotes(
  admin: Admin,
  tenantId: string,
): Promise<Array<{ name: string; importedEmployeeId: string | null }>> {
  const names: Array<{ name: string; importedEmployeeId: string | null }> = [];
  let afterId: string | null = null;
  for (;;) {
    let query = admin
      .from('tenant_scheduled_visits')
      .select('id, notes')
      .eq('tenant_id', tenantId)
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (afterId) query = query.gt('id', afterId);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    const page = data ?? [];
    for (const row of page) {
      const value = importedCleanerNoteValue(row.notes);
      if (value) names.push({ name: value, importedEmployeeId: null });
    }
    if (page.length < PAGE_SIZE) break;
    afterId = page[page.length - 1]!.id;
  }
  return names;
}
