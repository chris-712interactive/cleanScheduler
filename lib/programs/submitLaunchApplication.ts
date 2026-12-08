import type { SupabaseClient } from '@supabase/supabase-js';
import { rateLimitAllows, trustedClientIp } from '@/lib/booking/bookingGuards';
import { sendLaunchApplicationReceived } from '@/lib/programs/launchProgramEmail';
import { openApplicationConflict } from '@/lib/programs/launchProgramRules';
import {
  validateLaunchApplicationFields,
  validateLaunchProofFile,
} from '@/lib/programs/launchProgramValidate';
import {
  launchCycleMonth,
  NEW_BUSINESS_LAUNCH_PROOF_BUCKET,
  utcDateString,
} from '@/lib/programs/newBusinessLaunch';
import type { Database } from '@/lib/supabase/database.types';

type Admin = SupabaseClient<Database>;

const IP_LIMIT = 10;
const IP_WINDOW_SECONDS = 60 * 60;
const EMAIL_LIMIT = 3;
const EMAIL_WINDOW_SECONDS = 24 * 60 * 60;

export type LaunchSubmitCode =
  'fields' | 'eligibility' | 'file' | 'rate' | 'duplicate' | 'unavailable';

export type LaunchSubmitResult =
  { ok: true; applicationId: string } | { ok: false; code: LaunchSubmitCode; error: string };

async function underLimit(
  admin: Admin,
  scope: string,
  clientKey: string,
  limit: number,
  windowSeconds: number,
): Promise<boolean> {
  const { data, error } = await admin.rpc('consume_public_rate_limit', {
    p_scope: scope,
    p_client_key: clientKey.slice(0, 128),
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });
  if (error || typeof data !== 'number') return false;
  return rateLimitAllows(data, limit);
}

export async function submitLaunchApplication(input: {
  admin: Admin;
  headers: Headers;
  origin: string;
  fields: {
    businessLegalName: string;
    stateCode: string;
    formedOn: string;
    registrationNumber: string;
    ein: string;
    ownerName: string;
    email: string;
    phone: string;
    city: string;
    services: string;
    plansAndImpact: string;
  };
  proofFileName: string;
  proofBytes: Uint8Array;
  now?: Date;
}): Promise<LaunchSubmitResult> {
  const now = input.now ?? new Date();
  const today = utcDateString(now);
  const validated = validateLaunchApplicationFields(input.fields, today);
  if (!validated.ok) return { ok: false, code: validated.code, error: validated.error };

  const proof = validateLaunchProofFile(input.proofFileName, input.proofBytes);
  if (!proof.ok) return { ok: false, code: 'file', error: proof.error };

  const ipAllowed = await underLimit(
    input.admin,
    'launch_program_ip',
    trustedClientIp(input.headers),
    IP_LIMIT,
    IP_WINDOW_SECONDS,
  );
  if (!ipAllowed) {
    return {
      ok: false,
      code: 'rate',
      error: 'Too many applications from this network. Try again later.',
    };
  }
  const emailAllowed = await underLimit(
    input.admin,
    'launch_program_email',
    validated.value.email,
    EMAIL_LIMIT,
    EMAIL_WINDOW_SECONDS,
  );
  if (!emailAllowed) {
    return {
      ok: false,
      code: 'rate',
      error: 'Too many applications for this email address. Try again later.',
    };
  }

  const cycle = launchCycleMonth(now);
  const { data: openRows, error: openError } = await input.admin
    .from('launch_program_applications')
    .select('id, email, registration_key')
    .eq('cycle_month', cycle)
    .neq('status', 'rejected');
  if (openError) {
    return { ok: false, code: 'unavailable', error: 'Applications are not available yet.' };
  }

  const conflict = openApplicationConflict(
    (openRows ?? []).map((row) => ({
      id: row.id,
      email: row.email,
      registrationKey: row.registration_key,
    })),
    { email: validated.value.email, registrationKey: validated.value.registrationKey },
  );
  if (conflict) {
    return {
      ok: false,
      code: 'duplicate',
      error:
        conflict === 'email'
          ? 'An open application for this email is already in this month’s cycle.'
          : 'An open application for this registration number is already in this month’s cycle.',
    };
  }

  const applicationId = crypto.randomUUID();
  const storagePath = `${cycle}/${applicationId}.${proof.extension}`;
  const uploaded = await input.admin.storage
    .from(NEW_BUSINESS_LAUNCH_PROOF_BUCKET)
    .upload(storagePath, input.proofBytes, {
      contentType: proof.mime,
      upsert: false,
    });
  if (uploaded.error) {
    return { ok: false, code: 'unavailable', error: 'The proof file could not be stored.' };
  }

  const { error: insertError } = await input.admin.from('launch_program_applications').insert({
    id: applicationId,
    cycle_month: cycle,
    business_legal_name: validated.value.businessLegalName,
    state_code: validated.value.stateCode,
    formed_on: validated.value.formedOn,
    registration_number: validated.value.registrationNumber,
    registration_key: validated.value.registrationKey,
    ein: validated.value.ein,
    owner_name: validated.value.ownerName,
    email: validated.value.email,
    phone: validated.value.phone,
    city: validated.value.city,
    services: validated.value.services,
    plans_and_impact: validated.value.plansAndImpact,
    proof_storage_path: storagePath,
    proof_mime: proof.mime,
    proof_byte_size: input.proofBytes.byteLength,
    status: 'submitted',
  });

  if (insertError) {
    await input.admin.storage.from(NEW_BUSINESS_LAUNCH_PROOF_BUCKET).remove([storagePath]);
    const message = insertError.message ?? '';
    if (insertError.code === '23505' && message.includes('cycle_registration')) {
      return {
        ok: false,
        code: 'duplicate',
        error: 'An open application for this registration number is already in this month’s cycle.',
      };
    }
    if (insertError.code === '23505') {
      return {
        ok: false,
        code: 'duplicate',
        error: 'An open application for this email is already in this month’s cycle.',
      };
    }
    return { ok: false, code: 'unavailable', error: 'The application could not be saved.' };
  }

  await sendLaunchApplicationReceived({
    to: validated.value.email,
    businessLegalName: validated.value.businessLegalName,
    cycleMonth: cycle,
    applicationId,
    origin: input.origin,
  });

  return { ok: true, applicationId };
}
