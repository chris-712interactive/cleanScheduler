import { NextResponse } from 'next/server';
import {
  handleSentWebhookEvent,
  readVerifiedSentWebhook,
  verifySentWebhookRequest,
} from '@/lib/sms/handleSentWebhook';
import { createAdminClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const rawBody = await request.text();
  const verified = verifySentWebhookRequest({ rawBody, headers: request.headers });
  if (!verified.ok) {
    return NextResponse.json({ error: verified.error }, { status: verified.status });
  }

  const verifiedDelivery = readVerifiedSentWebhook({ rawBody, headers: request.headers });
  if (!verifiedDelivery) {
    return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 401 });
  }

  try {
    const admin = createAdminClient();
    await handleSentWebhookEvent(
      admin,
      rawBody,
      verifiedDelivery.webhookId,
      verifiedDelivery.timestamp,
    );
  } catch (err) {
    console.error('[sent webhook]', err);
    return NextResponse.json({ error: 'Webhook handler failed.' }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
