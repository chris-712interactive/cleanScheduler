import { createCipheriv, createDecipheriv, createHmac } from 'node:crypto';
import {
  ENCRYPTED_RPC_ARGS,
  ENCRYPTED_TABLE_COLUMNS,
  encryptedColumn,
  encryptedColumnsForTable,
  type EncryptedColumn,
} from '@/lib/security/columnEncryptionFields';

export class ColumnEncryptionConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ColumnEncryptionConfigError';
  }
}

export class ColumnEncryptionReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ColumnEncryptionReadError';
  }
}

const PAYLOAD_PREFIX = 'v1.';

const EMBED_TABLES = new Set([
  ...Object.keys(ENCRYPTED_TABLE_COLUMNS),
  'customers',
  'tenant_quotes',
  'tenant_invoices',
  'tenant_scheduled_visits',
  'platform_outreach_campaigns',
]);

const EMBED_ALIASES: Record<string, string> = {
  campaign: 'platform_outreach_campaigns',
};

function encryptionKey(): Buffer {
  const raw = process.env.COLUMN_ENCRYPTION_KEY?.trim() ?? '';
  if (!raw) {
    throw new ColumnEncryptionConfigError('COLUMN_ENCRYPTION_KEY is not set.');
  }
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) {
    throw new ColumnEncryptionConfigError(
      'COLUMN_ENCRYPTION_KEY must be 32 bytes, base64-encoded.',
    );
  }
  return key;
}

export function columnEncryptionKeyConfigured(): boolean {
  try {
    encryptionKey();
    return true;
  } catch {
    return false;
  }
}

function associatedData(table: string, column: string): Buffer {
  return Buffer.from(`pii:v1:${table}:${column}`, 'utf8');
}

export function isEncryptedColumnValue(value: string): boolean {
  return value.startsWith(PAYLOAD_PREFIX) && value.length > PAYLOAD_PREFIX.length + 16;
}

/**
 * Deterministic AES-256-GCM. The IV is derived from the key and plaintext so
 * SQL that compares a stored note with the value just written still matches,
 * including the recurring-series split retry.
 */
export function encryptColumnValue(table: string, column: string, plaintext: string): string {
  if (!plaintext) return plaintext;
  if (isEncryptedColumnValue(plaintext)) return plaintext;
  const key = encryptionKey();
  const iv = createHmac('sha256', key)
    .update(`iv:${table}:${column}:${plaintext}`, 'utf8')
    .digest()
    .subarray(0, 12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(associatedData(table, column));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PAYLOAD_PREFIX}${Buffer.concat([iv, tag, ciphertext]).toString('base64url')}`;
}

/** Legacy plaintext is returned unchanged. Ciphertext requires the key. */
export function decryptColumnValue(table: string, column: string, stored: string): string {
  if (!stored || !isEncryptedColumnValue(stored)) return stored;
  const packed = Buffer.from(stored.slice(PAYLOAD_PREFIX.length), 'base64url');
  if (packed.length < 12 + 16 + 1) {
    throw new ColumnEncryptionReadError('Encrypted column payload is truncated.');
  }
  const key = encryptionKey();
  const iv = packed.subarray(0, 12);
  const tag = packed.subarray(12, 28);
  const ciphertext = packed.subarray(28);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(associatedData(table, column));
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw new ColumnEncryptionReadError('Encrypted column payload could not be read.');
  }
}

/** Digits only, with a leading US country code stripped so lookup variants share one hash. */
export function canonicalPhoneDigits(phone: string): string | null {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) return digits.slice(1);
  if (digits.length >= 10) return digits;
  return digits.length >= 7 ? digits : null;
}

export function phoneLookupHash(phone: string): string | null {
  const canonical = canonicalPhoneDigits(phone);
  if (!canonical) return null;
  const key = encryptionKey();
  return createHmac('sha256', key).update(`phone:${canonical}`, 'utf8').digest('hex');
}

function encryptField(table: string, spec: EncryptedColumn, value: unknown): unknown {
  if (value == null) return value;
  if (typeof value !== 'string') return value;
  if (!value) return value;
  return encryptColumnValue(table, spec.column, value);
}

export function encryptTableWrite(table: string, values: unknown): unknown {
  const specs = encryptedColumnsForTable(table);
  if (specs.length === 0 || values == null) return values;
  if (Array.isArray(values)) return values.map((row) => encryptTableWrite(table, row));
  if (typeof values !== 'object') return values;

  const row = { ...(values as Record<string, unknown>) };
  for (const spec of specs) {
    if (!(spec.column in row)) continue;
    const current = row[spec.column];
    row[spec.column] = encryptField(table, spec, current);
    if (spec.hashColumn) {
      if (current == null || current === '') {
        row[spec.hashColumn] = null;
      } else if (typeof current === 'string') {
        const plain = isEncryptedColumnValue(current)
          ? decryptColumnValue(table, spec.column, current)
          : current;
        row[spec.hashColumn] = phoneLookupHash(plain);
      }
    }
  }
  return row;
}

function decryptSnapshotPayload(payload: unknown): unknown {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
  const next = { ...(payload as Record<string, unknown>) };
  if (typeof next.notes === 'string') {
    next.notes = decryptColumnValue('tenant_quotes', 'notes', next.notes);
  }
  if (typeof next.internal_notes === 'string') {
    next.internal_notes = decryptColumnValue(
      'tenant_quotes',
      'internal_notes',
      next.internal_notes,
    );
  }
  return next;
}

/**
 * RPC payloads are not table rows. Decrypt nested embeds named after encrypted
 * tables, and decrypt a returned row when the caller knows the table.
 */
export function decryptRpcResult(data: unknown, table = ''): unknown {
  if (table) return decryptTableRead(table, data);
  return decryptUnknownRpcValue(data);
}

function decryptUnknownRpcValue(data: unknown): unknown {
  if (data == null) return data;
  if (Array.isArray(data)) return data.map((item) => decryptUnknownRpcValue(item));
  if (typeof data !== 'object') return data;

  const row = { ...(data as Record<string, unknown>) };
  for (const [key, value] of Object.entries(row)) {
    if (!value || typeof value !== 'object') continue;
    if (key in ENCRYPTED_TABLE_COLUMNS) {
      row[key] = decryptTableRead(key, value);
    } else {
      row[key] = decryptUnknownRpcValue(value);
    }
  }
  return row;
}

export function decryptTableRead(table: string, data: unknown): unknown {
  if (data == null) return data;
  if (Array.isArray(data)) return data.map((row) => decryptTableRead(table, row));
  if (typeof data !== 'object') return data;

  const row = data as Record<string, unknown>;
  const next: Record<string, unknown> = { ...row };
  for (const spec of encryptedColumnsForTable(table)) {
    if (spec.column in next && typeof next[spec.column] === 'string') {
      next[spec.column] = decryptColumnValue(table, spec.column, next[spec.column] as string);
    }
  }

  if (
    table === 'tenant_quote_acceptance_snapshots' &&
    next.payload &&
    typeof next.payload === 'object'
  ) {
    next.payload = decryptSnapshotPayload(next.payload);
  }

  for (const [key, value] of Object.entries(next)) {
    if (!value || typeof value !== 'object') continue;
    const embedTable = EMBED_ALIASES[key] ?? (EMBED_TABLES.has(key) ? key : null);
    if (embedTable) next[key] = decryptTableRead(embedTable, value);
  }
  return next;
}

function encryptSeriesSplit(split: unknown): unknown {
  if (!split || typeof split !== 'object' || Array.isArray(split)) return split;
  const next = { ...(split as Record<string, unknown>) };
  if (Array.isArray(next.visits)) {
    next.visits = next.visits.map((visit) => {
      if (!visit || typeof visit !== 'object') return visit;
      const row = { ...(visit as Record<string, unknown>) };
      if (typeof row.notes === 'string' && row.notes) {
        row.notes = encryptColumnValue('tenant_scheduled_visits', 'notes', row.notes);
      }
      return row;
    });
  }
  return next;
}

export function encryptRpcArgs(fn: string, args: unknown): unknown {
  if (!args || typeof args !== 'object') return args;
  const next = { ...(args as Record<string, unknown>) };
  for (const spec of ENCRYPTED_RPC_ARGS[fn] ?? []) {
    const value = next[spec.arg];
    if (typeof value === 'string' && value) {
      next[spec.arg] = encryptColumnValue(spec.table, spec.column, value);
    }
  }
  if (fn === 'split_recurring_series' && next.p_split) {
    next.p_split = encryptSeriesSplit(next.p_split);
  }
  return next;
}

export function phoneLookupFilter(
  table: string,
  column: string,
  phones: readonly string[],
): string | null {
  const spec = encryptedColumn(table, column);
  if (!spec?.hashColumn) return null;
  const hashes = [
    ...new Set(phones.map((phone) => phoneLookupHash(phone)).filter((hash) => hash)),
  ] as string[];
  const plains = [...new Set(phones.filter(Boolean))];
  const parts: string[] = [];
  if (hashes.length === 1) parts.push(`${spec.hashColumn}.eq.${hashes[0]}`);
  if (hashes.length > 1) parts.push(`${spec.hashColumn}.in.(${hashes.join(',')})`);
  if (plains.length === 1) parts.push(`${column}.eq.${quoteFilterValue(plains[0]!)}`);
  if (plains.length > 1) {
    parts.push(`${column}.in.(${plains.map((phone) => quoteFilterValue(phone)).join(',')})`);
  }
  return parts.length > 0 ? parts.join(',') : null;
}

function quoteFilterValue(value: string): string {
  if (/^[A-Za-z0-9+._-]+$/.test(value)) return value;
  return `"${value.replace(/"/g, '\\"')}"`;
}
