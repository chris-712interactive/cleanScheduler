import { NextResponse } from 'next/server';
import { requirePlatformAdmin } from '@/lib/auth/portalAccess';
import {
  NEW_BUSINESS_LAUNCH_ADMIN_PATH,
  NEW_BUSINESS_LAUNCH_PROOF_BUCKET,
  NEW_BUSINESS_LAUNCH_SIGNED_URL_SECONDS,
} from '@/lib/programs/newBusinessLaunch';
import { createAdminClient } from '@/lib/supabase/server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  await requirePlatformAdmin(`${NEW_BUSINESS_LAUNCH_ADMIN_PATH}`);
  const { id } = await context.params;
  if (!UUID.test(id)) return new NextResponse('Not found', { status: 404 });

  const admin = createAdminClient();
  const { data } = await admin
    .from('launch_program_applications')
    .select('proof_storage_path')
    .eq('id', id)
    .maybeSingle();
  if (!data) return new NextResponse('Not found', { status: 404 });

  const signed = await admin.storage
    .from(NEW_BUSINESS_LAUNCH_PROOF_BUCKET)
    .createSignedUrl(data.proof_storage_path, NEW_BUSINESS_LAUNCH_SIGNED_URL_SECONDS);
  const url = signed.data?.signedUrl;
  if (!url) return new NextResponse('Proof is not available', { status: 404 });
  return NextResponse.redirect(url);
}
