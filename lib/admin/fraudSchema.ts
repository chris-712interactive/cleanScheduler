export function isFraudPhase2SchemaMissing(
  error: { message?: string; code?: string | null } | null | undefined,
): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  if (code === '42703' || code === '42P01' || code === 'PGRST204' || code === 'PGRST205') {
    return true;
  }
  const message = error.message ?? '';
  return /fraud_high_risk_at|connect_enforcement_status|platform_fraud_signals|platform_fraud_playbook_runs|schema cache|does not exist|Could not find the/i.test(
    message,
  );
}

export const FRAUD_PHASE2_SCHEMA_MESSAGE =
  'Platform fraud phase 2 needs the database update before this action can run.';
