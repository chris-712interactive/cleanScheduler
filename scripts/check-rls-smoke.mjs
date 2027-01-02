#!/usr/bin/env node
/**
 * Run RLS smoke SQL against a local DATABASE_URL when set.
 * Unset DATABASE_URL skips (exit 0) so the quality job can stay green.
 * RLS_SMOKE_REQUIRED=1 fails instead of skipping. The local-stack job sets it.
 * Hosted database URLs are refused before psql runs.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  libpqChildEnv,
  localPgTarget,
  localPsqlArgs,
  LocalOnlyUrlError,
} from './local-stack/local-only-url.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
export const rlsSmokeSqlPaths = [
  path.join(repoRoot, 'supabase/tests/rls/tenant_isolation.sql'),
  path.join(repoRoot, 'supabase/tests/rls/tenant_quotes_member_read.sql'),
  path.join(repoRoot, 'supabase/tests/rls/support_session_tenant_read.sql'),
  path.join(repoRoot, 'supabase/tests/rls/masquerade_consent_audit.sql'),
  path.join(repoRoot, 'supabase/tests/rls/day_map_visit_read.sql'),
  path.join(repoRoot, 'supabase/tests/rls/visit_route_sequence.sql'),
  path.join(repoRoot, 'supabase/tests/rls/text_pack_ledger.sql'),
  path.join(repoRoot, 'supabase/tests/rls/apply_cleaner_dispatch.sql'),
  path.join(repoRoot, 'supabase/tests/rls/pro_routing_extras.sql'),
  path.join(repoRoot, 'supabase/tests/rls/instant_booking_size_safeguards.sql'),
  path.join(repoRoot, 'supabase/tests/rls/split_recurring_series.sql'),
  path.join(repoRoot, 'supabase/tests/rls/sent_webhook_replay_guard.sql'),
  path.join(repoRoot, 'supabase/tests/rls/two_way_sms.sql'),
  path.join(repoRoot, 'supabase/tests/rls/visit_cancel_alerts.sql'),
  path.join(repoRoot, 'supabase/tests/rls/visit_quality_events.sql'),
  path.join(repoRoot, 'supabase/tests/rls/visit_ratings.sql'),
  path.join(repoRoot, 'supabase/tests/rls/cleaner_pay.sql'),
  path.join(repoRoot, 'supabase/tests/rls/mcp_oauth.sql'),
  path.join(repoRoot, 'supabase/tests/rls/new_business_launch_program.sql'),
  path.join(repoRoot, 'supabase/tests/rls/checklist_overrides.sql'),
  path.join(repoRoot, 'supabase/tests/rls/saved_crews.sql'),
  path.join(repoRoot, 'supabase/tests/rls/quickbooks_sync.sql'),
  path.join(repoRoot, 'supabase/tests/rls/saved_payment_methods.sql'),
  path.join(repoRoot, 'supabase/tests/rls/hiring_shadow_records.sql'),
  path.join(repoRoot, 'supabase/tests/rls/support_push_subscriptions.sql'),
  path.join(repoRoot, 'supabase/tests/rls/platform_fraud_phase_2.sql'),
  path.join(repoRoot, 'supabase/tests/rls/hybrid_instant_booking.sql'),
  path.join(repoRoot, 'supabase/tests/rls/campaign_audience_segments.sql'),
  path.join(repoRoot, 'supabase/tests/rls/tenant_api_writes.sql'),
  path.join(repoRoot, 'supabase/tests/rls/auth_handoff_tokens.sql'),
  path.join(repoRoot, 'supabase/tests/rls/customer_support_threads.sql'),
  path.join(repoRoot, 'supabase/tests/rls/security_advisor_cleanup.sql'),
  path.join(repoRoot, 'supabase/tests/rls/employee_import.sql'),
  path.join(repoRoot, 'supabase/tests/rls/service_import.sql'),
  path.join(repoRoot, 'supabase/tests/rls/job_type_booking_offer_writes.sql'),
  path.join(repoRoot, 'supabase/tests/rls/quotes_invoices_import.sql'),
  path.join(repoRoot, 'supabase/tests/rls/quote_invoice_settings_writes.sql'),
  path.join(repoRoot, 'supabase/tests/rls/quote_booking_writes.sql'),
  path.join(repoRoot, 'supabase/tests/rls/founding_offers.sql'),
  path.join(repoRoot, 'supabase/tests/rls/founding_card_safeguards.sql'),
  path.join(repoRoot, 'supabase/tests/rls/office_staff_role.sql'),
  path.join(repoRoot, 'supabase/tests/rls/customer_portal_requests.sql'),
  path.join(repoRoot, 'supabase/tests/rls/platform_sales_commissions.sql'),
];

function runRlsSmokeCheck() {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  const required = process.env.RLS_SMOKE_REQUIRED === '1';

  if (!databaseUrl) {
    if (required) {
      console.error('check:rls-smoke — failed (DATABASE_URL is required for this run)');
      process.exit(1);
    }
    console.log('check:rls-smoke — skipped (DATABASE_URL not set)');
    process.exit(0);
  }

  let target;
  try {
    target = localPgTarget(databaseUrl);
  } catch (error) {
    const message =
      error instanceof LocalOnlyUrlError ? error.message : 'DATABASE_URL was refused.';
    console.error(`check:rls-smoke — refused: ${message}`);
    process.exit(1);
  }

  const psqlEnv = libpqChildEnv(process.env, { password: target.password });

  for (const sqlPath of rlsSmokeSqlPaths) {
    if (!existsSync(sqlPath)) {
      console.error(`check:rls-smoke — missing ${sqlPath}`);
      process.exit(1);
    }

    const result = spawnSync(
      'psql',
      localPsqlArgs(target, ['-v', 'ON_ERROR_STOP=1', '-f', sqlPath]),
      {
        stdio: 'inherit',
        env: psqlEnv,
      },
    );

    if (result.error) {
      console.error('check:rls-smoke — psql not available:', result.error.message);
      process.exit(1);
    }

    if ((result.status ?? 1) !== 0) {
      process.exit(result.status ?? 1);
    }
  }

  console.log(`check:rls-smoke — passed ${rlsSmokeSqlPaths.length} SQL files`);
}

const invokedDirectly =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  runRlsSmokeCheck();
}
