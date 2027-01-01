/**
 * Concurrent founding card reservations against disposable local Postgres.
 * Uses DATABASE_URL only. Does not call Stripe.
 */
import { spawn } from 'node:child_process';
import { libpqChildEnv, localPgTarget, localPsqlArgs } from './local-only-url.mjs';

const databaseUrl = process.env.DATABASE_URL?.trim();
if (!databaseUrl) {
  console.error('founding-card-db: DATABASE_URL is required');
  process.exit(1);
}

const target = localPgTarget(databaseUrl);
const env = libpqChildEnv(process.env, { password: target.password });

function psql(sql) {
  return new Promise((resolve, reject) => {
    const child = spawn('psql', [...localPsqlArgs(target), '-v', 'ON_ERROR_STOP=1', '-c', sql], {
      env,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('close', (code) => {
      if (code !== 0) reject(new Error(stderr || stdout || 'psql failed'));
      else resolve(stdout);
    });
  });
}

const actor = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa99';
const tenant = 'dddddddd-dddd-4ddd-8ddd-dddddddddd99';

try {
  await psql(`
    insert into public.tenants (id, slug, name)
    values ('${tenant}', 'founding-card-conc', 'founding-card-conc')
    on conflict (id) do nothing;
    insert into public.founding_offers (tenant_id, marked_by, status)
    values ('${tenant}', '${actor}', 'marked')
    on conflict (tenant_id) do nothing;
    select public.set_founding_card_verification('${tenant}', '${actor}', 'sunbiz', 'checked');
    select public.set_founding_card_switch('${tenant}', '${actor}', true);
  `);

  const attempts = Array.from({ length: 8 }, (_, i) =>
    psql(
      `select public.reserve_founding_card_payment('${tenant}', 'conc-${i}', 20000, null, null, true, 'charge', null);`,
    ),
  );
  const results = await Promise.all(attempts);
  const ok = results.filter(
    (row) => row.includes('"ok": true') || row.includes('"ok":true'),
  ).length;
  if (ok > 6) {
    throw new Error(`concurrent reservations exceeded daily count: ${ok}`);
  }
  await psql(`delete from public.tenants where id = '${tenant}'`);
  console.log(`founding-card-db: concurrent daily count passed (${ok} accepted)`);
} catch (error) {
  try {
    await psql(`delete from public.tenants where id = '${tenant}'`);
  } catch {
    // Keep the original failure.
  }
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
