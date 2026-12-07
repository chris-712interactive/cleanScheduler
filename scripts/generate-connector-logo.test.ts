import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function sha256(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

describe('connector logo', () => {
  it('is a 512 square PNG and the plugin asset is the same file', async () => {
    const png = path.join(root, 'public/brand/connector-logo-512.png');
    const copy = path.join(root, 'integrations/grok-bot-plugin/assets/logo.png');
    const meta = await sharp(readFileSync(png)).metadata();
    expect(meta.format).toBe('png');
    expect(meta.width).toBe(512);
    expect(meta.height).toBe(512);
    const corner = await sharp(readFileSync(png)).raw().toBuffer();
    expect([corner[0], corner[1], corner[2]]).toEqual([255, 255, 255]);
    expect(sha256(png)).toBe(sha256(copy));
    const svg = readFileSync(path.join(root, 'public/brand/connector-logo-512.svg'), 'utf8');
    expect(svg).toContain('fill="#006d77"');
    expect(svg).toContain('href="logo.svg"');
  });
});
