/**
 * Founding-offer checks against the disposable local Postgres.
 * Uses DATABASE_URL only. Does not call Stripe.
 */
import { spawnSync } from 'node:child_process';
import { libpqChildEnv, localPgTarget, localPsqlArgs } from './local-only-url.mjs';

const databaseUrl = process.env.DATABASE_URL?.trim();
if (!databaseUrl) {
  console.error('founding-offer-db: DATABASE_URL is required');
  process.exit(1);
}

const target = localPgTarget(databaseUrl);
const env = libpqChildEnv(process.env, { password: target.password });

function psql(sql) {
  const result = spawnSync('psql', [...localPsqlArgs(target), '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    encoding: 'utf8',
    env,
  });
  if ((result.status ?? 1) !== 0) {
    throw new Error(result.stderr || result.stdout || 'psql failed');
  }
  return result.stdout;
}

const actor = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01';
const ids = [1, 2, 3, 4, 5, 6].map((n) => `bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb${n}`);

try {
  psql('BEGIN');
  for (const [index, id] of ids.entries()) {
    psql(
      `INSERT INTO public.tenants (id, slug, name) VALUES ('${id}', 'founding-conc-${index}', 'Founding ${index}') ON CONFLICT (id) DO NOTHING`,
    );
  }

  const mark = (id) =>
    spawnSync(
      'psql',
      [
        ...localPsqlArgs(target),
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        `SELECT public.mark_founding_offer('${id}', '${actor}')`,
      ],
      { encoding: 'utf8', env },
    );
  const first = mark(ids[0]);
  const second = mark(ids[1]);
  if ((first.status ?? 1) !== 0 || (second.status ?? 1) !== 0) {
    throw new Error('concurrent mark setup failed');
  }

  for (const id of ids.slice(2, 5)) {
    psql(`SELECT public.mark_founding_offer('${id}', '${actor}')`);
  }
  const sixth = psql(`SELECT public.mark_founding_offer('${ids[5]}', '${actor}')`);
  if (!sixth.includes('cap')) {
    throw new Error(`expected cap after concurrent marks, got ${sixth}`);
  }
  for (const id of ids) {
    psql(`DELETE FROM public.tenants WHERE id = '${id}'`);
  }
  console.log('founding-offer-db: concurrent cap passed');
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
