import { collapseWhitespace } from '@/lib/tenant/customerImport/normalize';

const INACTIVE_STATUS = new Set([
  'inactive',
  'deactivated',
  'archived',
  'deleted',
  'terminated',
  'disabled',
  'former',
  'separated',
]);

export function normalizePersonName(value: string | null | undefined): string {
  return collapseWhitespace(value ?? '').toLowerCase();
}

export function displayPersonName(parts: {
  fullName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
}): string | null {
  const full = collapseWhitespace(parts.fullName ?? '');
  if (full) return full;
  const joined = collapseWhitespace(`${parts.firstName ?? ''} ${parts.lastName ?? ''}`);
  return joined || null;
}

export function isInactiveEmployeeStatus(raw: string | null | undefined): boolean {
  const value = collapseWhitespace(raw ?? '')
    .toLowerCase()
    .replace(/[_-]+/g, ' ');
  if (!value) return false;
  if (INACTIVE_STATUS.has(value)) return true;
  return [...INACTIVE_STATUS].some((token) => value.split(' ').includes(token));
}

export function parseImportedEmployeeIds(raw: string | null | undefined): string[] {
  if (!raw?.trim()) return [];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const part of raw.split(/[,;|]/)) {
    const id = collapseWhitespace(part);
    if (!id) continue;
    const key = id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    ids.push(id);
  }
  return ids;
}

export function serializeImportedEmployeeIds(ids: string[]): string | null {
  const parsed = parseImportedEmployeeIds(ids.join(','));
  return parsed.length > 0 ? parsed.join(',') : null;
}

export function importedCleanerNoteValue(notes: string | null | undefined): string | null {
  if (!notes) return null;
  for (const line of notes.split('\n')) {
    const match = line.match(/^Imported cleaner:\s*(.+)$/i);
    if (match?.[1]) return collapseWhitespace(match[1]) || null;
  }
  return null;
}

const DEFAULT_SEPARATORS = [',', ';', '/', '&', ' and ', ' + '];

export function splitCleanerValue(value: string, separator: string): string[] {
  const trimmed = collapseWhitespace(value);
  if (!trimmed) return [];
  const sep = separator.trim() ? separator : ',';
  const parts =
    sep === ' and '
      ? trimmed.split(/\s+and\s+/i)
      : trimmed.split(sep).map((part) => collapseWhitespace(part));
  return parts.filter(Boolean);
}

export function suggestedCleanerSeparator(value: string): string | null {
  for (const separator of DEFAULT_SEPARATORS) {
    if (separator === ' and ') {
      if (/\s+and\s+/i.test(value) && splitCleanerValue(value, separator).length > 1) {
        return separator;
      }
      continue;
    }
    if (value.includes(separator) && splitCleanerValue(value, separator).length > 1) {
      return separator;
    }
  }
  return null;
}
