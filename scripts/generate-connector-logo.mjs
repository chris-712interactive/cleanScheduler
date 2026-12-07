#!/usr/bin/env node
/**
 * 512x512 connector mark: public/brand/logo.svg centered on the brand plate.
 * Run: npm run brand:connector-logo
 * Writes public/brand/connector-logo-512.png, public/brand/connector-logo-512.svg,
 * and integrations/grok-bot-plugin/assets/logo.png.
 *
 * Plate color is $brand-primary-light in styles/tokens/_colors.scss.
 */

import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

const SIZE = 512;
const PADDING = 64;
const BRAND = '#006d77';
const inner = SIZE - PADDING * 2;

const logoPath = path.join(root, 'public/brand/logo.svg');
const pngPath = path.join(root, 'public/brand/connector-logo-512.png');
const svgPath = path.join(root, 'public/brand/connector-logo-512.svg');
const pluginLogo = path.join(root, 'integrations/grok-bot-plugin/assets/logo.png');

const mark = await sharp(readFileSync(logoPath), { density: 288 })
  .resize(inner, inner, {
    fit: 'contain',
    background: { r: 0, g: 0, b: 0, alpha: 0 },
  })
  .png()
  .toBuffer();

await sharp({
  create: {
    width: SIZE,
    height: SIZE,
    channels: 4,
    background: BRAND,
  },
})
  .composite([{ input: mark, gravity: 'centre' }])
  .png()
  .toFile(pngPath);

const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}" role="img" aria-label="Clean Scheduler">
  <rect width="${SIZE}" height="${SIZE}" fill="${BRAND}"/>
  <image href="logo.svg" xlink:href="logo.svg" x="${PADDING}" y="${PADDING}" width="${inner}" height="${inner}"/>
</svg>
`;
writeFileSync(svgPath, svg);

mkdirSync(path.dirname(pluginLogo), { recursive: true });
copyFileSync(pngPath, pluginLogo);

const meta = await sharp(pngPath).metadata();
if (meta.width !== SIZE || meta.height !== SIZE || meta.format !== 'png') {
  throw new Error(
    `Expected a ${SIZE}x${SIZE} PNG, got ${meta.width}x${meta.height} ${meta.format}`,
  );
}

console.log(`Wrote ${path.relative(root, pngPath)}`);
console.log(`Wrote ${path.relative(root, svgPath)}`);
console.log(`Wrote ${path.relative(root, pluginLogo)}`);
