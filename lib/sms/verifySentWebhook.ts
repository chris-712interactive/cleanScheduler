import { createHmac, timingSafeEqual } from 'crypto';

const REPLAY_TOLERANCE_SEC = 300;

export function verifySentWebhookSignature(params: {
  rawBody: string;
  signature: string | null | undefined;
  webhookId: string | null | undefined;
  timestamp: string | null | undefined;
  secret: string;
}): boolean {
  const { rawBody, signature, webhookId, timestamp, secret } = params;
  if (!signature || !webhookId || !timestamp) {
    return false;
  }

  const ts = Number.parseInt(timestamp, 10);
  if (!Number.isFinite(ts)) return false;
  if (Math.abs(Date.now() / 1000 - ts) > REPLAY_TOLERANCE_SEC) {
    return false;
  }

  const keyBytes = decodeWebhookSecret(secret);
  if (!keyBytes) return false;

  const signedContent = `${webhookId}.${timestamp}.${rawBody}`;
  const expected = `v1,${createHmac('sha256', keyBytes).update(signedContent).digest('base64')}`;
  return signatureHeaderMatches(signature, expected);
}

/** v1 sends one `v1,<sig>`. v2 may send several, space-separated, during secret rotation. */
function signatureHeaderMatches(header: string, expected: string): boolean {
  const expectedBuf = Buffer.from(expected);
  let matched = false;
  for (const candidate of header.trim().split(/\s+/)) {
    if (!candidate.startsWith('v1,')) continue;
    const candidateBuf = Buffer.from(candidate);
    if (candidateBuf.length !== expectedBuf.length) continue;
    if (timingSafeEqual(candidateBuf, expectedBuf)) matched = true;
  }
  return matched;
}

function decodeWebhookSecret(secret: string): Buffer | null {
  const trimmed = secret.trim();
  if (!trimmed) return null;
  const raw = trimmed.startsWith('whsec_') ? trimmed.slice('whsec_'.length) : trimmed;
  try {
    return Buffer.from(raw, 'base64');
  } catch {
    return null;
  }
}
