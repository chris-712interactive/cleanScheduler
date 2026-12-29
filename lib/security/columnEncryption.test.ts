import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ColumnEncryptionConfigError,
  decryptColumnValue,
  decryptRpcResult,
  decryptTableRead,
  encryptColumnValue,
  encryptTableWrite,
  isEncryptedColumnValue,
  phoneLookupHash,
} from '@/lib/security/columnEncryption';
import { withColumnEncryption } from '@/lib/security/encryptedSupabaseClient';

const KEY = randomBytes(32).toString('base64');

afterEach(() => {
  delete process.env.COLUMN_ENCRYPTION_KEY;
});

describe('column encryption', () => {
  it('round-trips a phone and a note and keeps plaintext out of the payload', () => {
    process.env.COLUMN_ENCRYPTION_KEY = KEY;
    const phone = encryptColumnValue('customer_identities', 'phone', '+15555550123');
    const note = encryptColumnValue('tenant_quotes', 'notes', 'Gate code is with the neighbor');

    expect(isEncryptedColumnValue(phone)).toBe(true);
    expect(phone).not.toContain('5555550123');
    expect(note).not.toContain('neighbor');
    expect(decryptColumnValue('customer_identities', 'phone', phone)).toBe('+15555550123');
    expect(decryptColumnValue('tenant_quotes', 'notes', note)).toBe(
      'Gate code is with the neighbor',
    );
    const importNotes = encryptColumnValue(
      'recurring_appointment_rules',
      'import_notes',
      'Imported cleaner: Alex',
    );
    expect(isEncryptedColumnValue(importNotes)).toBe(true);
    expect(importNotes).not.toContain('Alex');
    expect(decryptColumnValue('recurring_appointment_rules', 'import_notes', importNotes)).toBe(
      'Imported cleaner: Alex',
    );
  });

  it('reads legacy plaintext without rewriting it', () => {
    process.env.COLUMN_ENCRYPTION_KEY = KEY;
    expect(decryptColumnValue('customer_identities', 'phone', '(555) 555-0123')).toBe(
      '(555) 555-0123',
    );
    expect(decryptTableRead('tenant_customer_profiles', { internal_notes: 'Office only' })).toEqual(
      {
        internal_notes: 'Office only',
      },
    );
  });

  it('fails closed on a new write when the key is missing', () => {
    delete process.env.COLUMN_ENCRYPTION_KEY;
    expect(() => encryptColumnValue('customer_identities', 'phone', '+15555550123')).toThrow(
      ColumnEncryptionConfigError,
    );
    expect(() =>
      encryptTableWrite('tenant_quotes', { notes: 'Leave the invoice on the counter' }),
    ).toThrow(ColumnEncryptionConfigError);
  });

  it('still reads legacy plaintext when the key is missing', () => {
    delete process.env.COLUMN_ENCRYPTION_KEY;
    expect(decryptColumnValue('tenant_scheduled_visits', 'notes', 'Park in the driveway')).toBe(
      'Park in the driveway',
    );
  });

  it('refuses to read ciphertext when the key is missing', () => {
    process.env.COLUMN_ENCRYPTION_KEY = KEY;
    const stored = encryptColumnValue('customer_identities', 'phone', '+15555550123');
    delete process.env.COLUMN_ENCRYPTION_KEY;
    expect(() => decryptColumnValue('customer_identities', 'phone', stored)).toThrow(
      ColumnEncryptionConfigError,
    );
  });

  it('hashes the same phone across stored formats', () => {
    process.env.COLUMN_ENCRYPTION_KEY = KEY;
    expect(phoneLookupHash('+15555550123')).toBe(phoneLookupHash('(555) 555-0123'));
  });

  it('lets the app read plaintext through the wrapped client', async () => {
    process.env.COLUMN_ENCRYPTION_KEY = KEY;
    const stored = encryptTableWrite('customer_identities', {
      phone: '+15555550123',
    }) as { phone: string; phone_lookup_hash: string };

    const client = withColumnEncryption({
      from(_table: string) {
        void _table;
        const builder = {
          insert(values: unknown) {
            expect(values).toEqual(stored);
            return builder;
          },
          select(_columns?: string) {
            void _columns;
            return builder;
          },
          then(resolve: (value: unknown) => unknown) {
            return Promise.resolve(resolve({ data: { phone: stored.phone }, error: null }));
          },
        };
        return builder;
      },
    });

    const written = client.from('customer_identities').insert({ phone: '+15555550123' });
    const result = (await written.select()) as { data: { phone: string } };
    expect(result.data.phone).toBe('+15555550123');
  });

  it('decrypts nested phone ciphertext returned by an RPC payload', () => {
    process.env.COLUMN_ENCRYPTION_KEY = KEY;
    const phone = encryptColumnValue('customer_identities', 'phone', '+15555550123');
    const decrypted = decryptRpcResult({
      status: 'split',
      customer_identities: { phone },
    }) as { customer_identities: { phone: string } };
    expect(decrypted.customer_identities.phone).toBe('+15555550123');
  });
});
