'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { trustedClientIp } from '@/lib/booking/bookingGuards';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';
import {
  NEW_BUSINESS_LAUNCH_APPLY_PATH,
  NEW_BUSINESS_LAUNCH_RECEIVED_PATH,
} from '@/lib/programs/newBusinessLaunch';
import { submitLaunchApplication } from '@/lib/programs/submitLaunchApplication';
import { createAdminClient } from '@/lib/supabase/server';

function text(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === 'string' ? value : '';
}

export async function submitLaunchApplicationAction(formData: FormData): Promise<void> {
  const admin = createAdminClient();
  const headerList = await headers();

  if (text(formData, 'company_url').trim()) {
    await admin.rpc('consume_public_rate_limit', {
      p_scope: 'launch_program_ip',
      p_client_key: trustedClientIp(headerList).slice(0, 128),
      p_limit: 10,
      p_window_seconds: 60 * 60,
    });
    redirect(NEW_BUSINESS_LAUNCH_RECEIVED_PATH);
  }

  const proof = formData.get('proof');
  const bytes =
    proof instanceof File ? new Uint8Array(await proof.arrayBuffer()) : new Uint8Array();
  const fileName = proof instanceof File ? proof.name : '';

  const result = await submitLaunchApplication({
    admin,
    headers: headerList,
    origin: getPublicOrigin(null),
    proofFileName: fileName,
    proofBytes: bytes,
    fields: {
      businessLegalName: text(formData, 'business_legal_name'),
      stateCode: text(formData, 'state_code'),
      formedOn: text(formData, 'formed_on'),
      registrationNumber: text(formData, 'registration_number'),
      ein: text(formData, 'ein'),
      ownerName: text(formData, 'owner_name'),
      email: text(formData, 'email'),
      phone: text(formData, 'phone'),
      city: text(formData, 'city'),
      services: text(formData, 'services'),
      plansAndImpact: text(formData, 'plans_and_impact'),
    },
  });

  if (!result.ok) {
    redirect(`${NEW_BUSINESS_LAUNCH_APPLY_PATH}?error=${result.code}`);
  }
  redirect(NEW_BUSINESS_LAUNCH_RECEIVED_PATH);
}
