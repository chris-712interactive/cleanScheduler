/**
 * Founding-offer checks against the disposable local Postgres.
 * Uses DATABASE_URL only. Does not call Stripe.
 */
import { spawn } from 'node:child_process';
import { libpqChildEnv, localPgTarget, localPsqlArgs } from './local-only-url.mjs';

const databaseUrl = process.env.DATABASE_URL?.trim();
if (!databaseUrl) {
  console.error('founding-offer-db: DATABASE_URL is required');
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

const actor = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01';
const ids = [1, 2, 3, 4, 5, 6].map((n) => `bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb${n}`);

try {
  for (const [index, id] of ids.entries()) {
    await psql(
      `INSERT INTO public.tenants (id, slug, name) VALUES ('${id}', 'founding-conc-${index}', 'Founding ${index}') ON CONFLICT (id) DO NOTHING`,
    );
  }

  const results = await Promise.all(
    ids.map((id) => psql(`SELECT public.mark_founding_offer('${id}', '${actor}')`)),
  );
  const marked = results.filter((row) => row.includes('"ok": true') || row.includes('"ok":true'));
  const capped = results.filter((row) => row.includes('cap'));
  if (marked.length !== 5 || capped.length !== 1) {
    throw new Error(
      `expected 5 marks and 1 cap from concurrent connections, got marked=${marked.length} cap=${capped.length}`,
    );
  }
  const count = await psql(
    'SELECT count(*) FROM public.founding_offers WHERE tenant_id = ANY(ARRAY[' +
      ids.map((id) => `'${id}'`).join(',') +
      ']::uuid[])',
  );
  if (!/\b5\b/.test(count)) {
    throw new Error(`expected 5 founding rows after concurrent marks, got ${count}`);
  }
  for (const id of ids) {
    await psql(`DELETE FROM public.tenants WHERE id = '${id}'`);
  }
  console.log('founding-offer-db: concurrent cap passed');
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
