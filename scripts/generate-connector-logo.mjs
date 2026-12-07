#!/usr/bin/env node
/**
 * 512x512 connector mark: public/brand/logo.svg centered on the brand plate,
 * then lifted onto white so the S stays #006d77 and the swoosh stays #00aab9.
 * Run: npm run brand:connector-logo
 * Writes public/brand/connector-logo-512.png, public/brand/connector-logo-512.svg,
 * and integrations/grok-bot-plugin/assets/logo.png.
 *
 * The raster starts on $brand-primary-light (#006d77). The SVG file keeps that
 * plate. The PNG applies the white-background transform below.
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

/** Mean of the dark plate, and of the darker mark pixels the plate is split against. */
const PLATE_LUMA = (0 + 109 + 119) / 3;
const MARK_LUMA = (0 + 93 + 108) / 3;
const TEAL = [0, 109, 119];
const SWOOSH = [0, 170, 185];

function clip01(value) {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

/**
 * Same per-pixel map used to make the white connector logo.
 * Floats are truncated to uint8, matching NumPy's astype('uint8').
 */
function whiteBackgroundRgb(rgb) {
  const out = Buffer.alloc(rgb.length);
  for (let i = 0; i < rgb.length; i += 3) {
    const lum = (rgb[i] + rgb[i + 1] + rgb[i + 2]) / 3;
    const dark = clip01(((PLATE_LUMA - lum) / (PLATE_LUMA - MARK_LUMA) - 0.2) / 0.8);
    const bright = clip01(((lum - PLATE_LUMA) / (255 - PLATE_LUMA) - 0.03) / 0.97);
    const boost = clip01(bright * 1.6);
    for (let channel = 0; channel < 3; channel += 1) {
      let value = 255 * (1 - dark) + TEAL[channel] * dark;
      value = value * (1 - boost) + SWOOSH[channel] * boost;
      out[i + channel] = value <= 0 ? 0 : value >= 255 ? 255 : Math.trunc(value);
    }
  }
  return out;
}

const mark = await sharp(readFileSync(logoPath), { density: 288 })
  .resize(inner, inner, {
    fit: 'contain',
    background: { r: 0, g: 0, b: 0, alpha: 0 },
  })
  .png()
  .toBuffer();

const darkPng = await sharp({
  create: {
    width: SIZE,
    height: SIZE,
    channels: 4,
    background: BRAND,
  },
})
  .composite([{ input: mark, gravity: 'centre' }])
  .png()
  .toBuffer();

const darkRgb = await sharp(darkPng).removeAlpha().raw().toBuffer();
const whiteRgb = whiteBackgroundRgb(darkRgb);
await sharp(whiteRgb, { raw: { width: SIZE, height: SIZE, channels: 3 } })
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
