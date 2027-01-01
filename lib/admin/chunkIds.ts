/** Split ids so a PostgREST `.in()` filter stays within a safe URL length. */
export function chunkIds(ids: readonly string[], size = 100): string[][] {
  const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
  if (unique.length === 0) return [];
  const chunkSize = Math.max(1, Math.trunc(size));
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += chunkSize) {
    chunks.push(unique.slice(i, i + chunkSize));
  }
  return chunks;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseUuidParam(raw: string | null | undefined): string | null {
  const value = raw?.trim() ?? '';
  if (!value) return null;
  return UUID_RE.test(value) ? value.toLowerCase() : null;
}

export function isUuidParam(raw: string | null | undefined): boolean {
  return parseUuidParam(raw) != null;
}
