import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const CONFIG_ERROR =
  'QuickBooks tokens cannot be stored until access-code encryption is configured.';

export class QuickBooksCryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QuickBooksCryptoError';
  }
}

function encryptionKey(): Buffer {
  const raw = process.env.PROPERTY_ACCESS_CODE_KEY?.trim() ?? '';
  if (!raw) {
    throw new QuickBooksCryptoError('PROPERTY_ACCESS_CODE_KEY is not set.');
  }
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) {
    throw new QuickBooksCryptoError('PROPERTY_ACCESS_CODE_KEY must be 32 bytes, base64-encoded.');
  }
  return key;
}

function associatedData(tenantId: string, kind: 'access' | 'refresh'): Buffer {
  return Buffer.from(`quickbooks-token:${tenantId}:${kind}`, 'utf8');
}

export function encryptQuickBooksToken(
  tenantId: string,
  kind: 'access' | 'refresh',
  token: string,
): string {
  if (!token) throw new QuickBooksCryptoError('QuickBooks token is empty.');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAAD(associatedData(tenantId, kind));
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${Buffer.concat([iv, tag, ciphertext]).toString('base64url')}`;
}

export function decryptQuickBooksToken(
  tenantId: string,
  kind: 'access' | 'refresh',
  payload: string,
): string {
  const [version, encoded] = payload.split('.');
  if (version !== 'v1' || !encoded) {
    throw new QuickBooksCryptoError('Unrecognized QuickBooks token payload.');
  }
  const packed = Buffer.from(encoded, 'base64url');
  if (packed.length < 12 + 16 + 1) {
    throw new QuickBooksCryptoError('QuickBooks token payload is truncated.');
  }
  const iv = packed.subarray(0, 12);
  const tag = packed.subarray(12, 28);
  const ciphertext = packed.subarray(28);
  try {
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), iv);
    decipher.setAAD(associatedData(tenantId, kind));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch (error) {
    if (error instanceof QuickBooksCryptoError) throw error;
    throw new QuickBooksCryptoError('QuickBooks token could not be read.');
  }
}

export function quickBooksCryptoConfigError(): string | null {
  try {
    encryptionKey();
    return null;
  } catch (error) {
    if (error instanceof QuickBooksCryptoError) return CONFIG_ERROR;
    return CONFIG_ERROR;
  }
}
