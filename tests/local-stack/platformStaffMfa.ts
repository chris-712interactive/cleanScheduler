import { createHmac } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const SECRET_PATH = path.join(process.cwd(), '.local-stack/platform-staff-totp.json');

function readSecrets(): Record<string, string> {
  try {
    return JSON.parse(readFileSync(SECRET_PATH, 'utf8')) as Record<string, string>;
  } catch {
    return {};
  }
}

function writeSecret(email: string, secret: string) {
  mkdirSync(path.dirname(SECRET_PATH), { recursive: true });
  const next = { ...readSecrets(), [email]: secret };
  writeFileSync(SECRET_PATH, JSON.stringify(next));
}

function base32ToBuffer(secret: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const cleaned = secret
    .toUpperCase()
    .replace(/=+$/g, '')
    .replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (const char of cleaned) {
    const index = alphabet.indexOf(char);
    if (index < 0) continue;
    bits += index.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(Number.parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

export function totpCode(secret: string, now = Date.now()): string {
  const counter = Math.floor(now / 1000 / 30);
  const buffer = Buffer.alloc(8);
  buffer.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buffer.writeUInt32BE(counter & 0xffffffff, 4);
  const hmac = createHmac('sha1', base32ToBuffer(secret)).update(buffer).digest();
  const offset = hmac[hmac.length - 1]! & 0xf;
  const binary =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

async function enrollTotp(page: Page, email: string) {
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Set up authenticator app' }).click();
  await expect(page.locator('#mfa-verify-code')).toBeVisible({ timeout: 20_000 });
  const secret = (await page.locator('code').first().textContent())?.trim() ?? '';
  expect(secret.length).toBeGreaterThan(8);
  writeSecret(email, secret);
  await page.locator('#mfa-verify-code').fill(totpCode(secret));
  await page.getByRole('button', { name: 'Verify & turn on' }).click();
  await expect(page.getByText('Authenticator app connected')).toBeVisible({ timeout: 20_000 });
}

async function completeChallenge(page: Page, email: string) {
  const secret = readSecrets()[email];
  if (!secret) {
    throw new Error(`No stored TOTP secret for ${email}. Enroll during the first sign-in.`);
  }
  await expect(page.getByRole('heading', { name: 'Two-factor verification' })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByLabel('Authenticator code').fill(totpCode(secret));
  await page.getByRole('button', { name: 'Verify and continue' }).click();
  await expect(page).not.toHaveURL(/\/sign-in\/mfa/, { timeout: 30_000 });
}

export async function completePlatformStaffMfa(page: Page, email: string) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const url = page.url();
    if (url.includes('/settings') && url.includes('mfa=required')) {
      await enrollTotp(page, email);
      return;
    }
    if (url.includes('/sign-in/mfa')) {
      await completeChallenge(page, email);
      return;
    }
    if (url.includes('/auth/continue') || url.includes('/auth/handoff')) {
      await page.waitForTimeout(250);
      continue;
    }
    if (!url.includes('/sign-in')) {
      const settings = page.getByRole('button', { name: 'Set up authenticator app' });
      if (await settings.count()) {
        await enrollTotp(page, email);
      }
      return;
    }
    await page.waitForTimeout(250);
  }
}

export async function signInPlatformStaff(page: Page, origin: string, email: string) {
  await page.goto(`${origin}/sign-in`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(accounts.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await completePlatformStaffMfa(page, email);
  await expect(page).not.toHaveURL(/\/sign-in(?:\/mfa)?(?:\?|$)/, { timeout: 30_000 });
}
