import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('0179 QuickBooks safe view invoker', () => {
  const sql = readFileSync(
    join(process.cwd(), 'supabase/migrations/0179_quickbooks_connections_safe_invoker.sql'),
    'utf8',
  );

  it('sets security_invoker and grants only non-token columns', () => {
    expect(sql).toContain('security_invoker = true');
    expect(sql).toContain('can_read_quickbooks_sync(tenant_id)');
    expect(sql).toContain('grant select (');
    expect(sql).toContain('access_token_expires_at');
    expect(sql).toContain(
      'revoke select (\n  access_token_ciphertext,\n  refresh_token_ciphertext,\n  refresh_token_expires_at\n)',
    );
    expect(sql).not.toMatch(
      /grant select \([\s\S]*access_token_ciphertext[\s\S]*\) on table public\.tenant_quickbooks_connections to authenticated/,
    );
  });
});
