import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { prepareEmployeeAvatar } from '@/lib/images/employeeAvatar';
import {
  prepareProofOrBookingPhoto,
  prepareRasterImage,
  prepareWorkspaceLogo,
} from '@/lib/images/prepareUploadedImage';

async function jpeg(
  width: number,
  height: number,
  options?: { limitInputPixels?: false },
): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: '#246' },
    ...(options?.limitInputPixels === false ? { limitInputPixels: false } : {}),
  })
    .jpeg({ quality: 8 })
    .toBuffer();
}

describe('prepare uploaded images', () => {
  it('turns a JPEG whose declared type would not match its bytes into a small WebP', async () => {
    const input = await jpeg(900, 600);
    const prepared = await prepareRasterImage(input, {
      maxEdge: 320,
      maxBytes: 2 * 1024 * 1024,
      format: 'webp',
    });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.contentType).toBe('image/webp');
    expect(prepared.width).toBeLessThanOrEqual(320);
    expect(prepared.height).toBeLessThanOrEqual(320);
    expect(sniffStartsJpeg(input)).toBe(true);
  });

  it('resizes a JPEG above sharp’s default pixel limit instead of failing', async () => {
    const input = await jpeg(17000, 16000, { limitInputPixels: false });
    expect(input.length).toBeLessThan(2 * 1024 * 1024);
    await expect(sharp(input).metadata()).rejects.toThrow(/pixel limit/i);

    const prepared = await prepareEmployeeAvatar(input);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.extension).toBe('webp');
    expect(prepared.width).toBeLessThanOrEqual(1024);
    expect(prepared.height).toBeLessThanOrEqual(1024);
    expect(prepared.buffer.length).toBeLessThanOrEqual(2 * 1024 * 1024);
  }, 20000);

  it('keeps a JPEG logo as JPEG and a plain SVG as SVG', async () => {
    const logo = await prepareWorkspaceLogo(await jpeg(2400, 800));
    expect(logo.ok).toBe(true);
    if (!logo.ok) return;
    expect(logo.extension).toBe('jpg');
    expect(logo.contentType).toBe('image/jpeg');

    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>',
    );
    const kept = await prepareWorkspaceLogo(svg);
    expect(kept).toMatchObject({ ok: true, extension: 'svg', contentType: 'image/svg+xml' });
  });

  it('rejects a text file and a PNG that claims a huge canvas', async () => {
    const text = await prepareProofOrBookingPhoto(
      Buffer.from('<html>nope</html>'),
      5 * 1024 * 1024,
    );
    expect(text).toEqual({
      ok: false,
      error: 'Photos must be JPG, PNG, or WebP.',
    });

    const png = await sharp({
      create: { width: 8, height: 8, channels: 3, background: '#9c3' },
    })
      .png()
      .toBuffer();
    const forged = Buffer.from(png);
    forged.writeUInt32BE(20000, 16);
    forged.writeUInt32BE(20000, 20);
    const rejected = await prepareProofOrBookingPhoto(forged, 5 * 1024 * 1024);
    expect(rejected.ok).toBe(false);
    if (rejected.ok) return;
    expect(rejected.error).toMatch(/too large|could not read/i);
  });

  it('re-encodes a CMYK JPEG into an sRGB photo', async () => {
    const cmyk = await sharp({
      create: { width: 80, height: 60, channels: 3, background: '#c45' },
    })
      .toColourspace('cmyk')
      .jpeg()
      .toBuffer();
    const prepared = await prepareProofOrBookingPhoto(cmyk, 5 * 1024 * 1024);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    const meta = await sharp(prepared.buffer).metadata();
    expect(meta.space).toBe('srgb');
    expect(prepared.extension).toBe('jpg');
  });
});

function sniffStartsJpeg(bytes: Buffer): boolean {
  return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}
