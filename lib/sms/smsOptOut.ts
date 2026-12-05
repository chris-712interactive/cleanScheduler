import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';

type Admin = SupabaseClient<Database>;

/** True when this workspace has a current opt-out for the number. Missing table does not block sends. */
export async function smsNumberIsOptedOut(
  admin: Admin,
  tenantId: string,
  phoneE164: string,
): Promise<boolean> {
  const { data, error } = await admin
    .from('tenant_sms_opt_outs')
    .select('opted_out')
    .eq('tenant_id', tenantId)
    .eq('phone_e164', phoneE164)
    .maybeSingle();

  if (error) {
    if (optOutTableMissing(error)) {
      console.warn('[sms] opt-out table is not available');
      return false;
    }
    throw new Error('Could not check text opt-out.');
  }

  return data?.opted_out === true;
}

export const SMS_OPTED_OUT_MESSAGE =
  'This number has opted out of texts. They can text START to opt back in.';

function optOutTableMissing(error: { code?: string; message?: string }): boolean {
  if (error.code === 'PGRST205' || error.code === '42P01') return true;
  const message = error.message ?? '';
  return /tenant_sms_opt_outs/i.test(message) && /schema cache|does not exist/i.test(message);
}
