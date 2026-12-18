import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  AVATAR_FILE_EXTENSIONS,
  IMAGE_BATCH_MAX_BYTES,
  LOGO_FILE_EXTENSIONS,
  avatarObjectPath,
  browserImagePlan,
  imageBatchError,
  inspectSvgMarkup,
  logoObjectPath,
  siblingObjectPaths,
  sniffImage,
  uploadFailureMessage,
  versionedPublicUrl,
} from '@/lib/images/imageFiles';

const PUBLIC_LOGO =
  'https://example.supabase.co/storage/v1/object/public/tenant_logos/tenant/logo.jpg';

describe('image file checks', () => {
  it('reads JPEG, PNG, and WebP dimensions from the file bytes', async () => {
    const jpeg = await sharp({
      create: { width: 40, height: 18, channels: 3, background: '#369' },
    })
      .jpeg()
      .toBuffer();
    const png = await sharp({
      create: { width: 12, height: 9, channels: 4, background: { r: 1, g: 2, b: 3, alpha: 1 } },
    })
      .png()
      .toBuffer();
    const webp = await sharp({
      create: { width: 22, height: 11, channels: 3, background: '#abc' },
    })
      .webp()
      .toBuffer();

    expect(sniffImage(jpeg)).toMatchObject({ mime: 'image/jpeg', width: 40, height: 18 });
    expect(sniffImage(png)).toMatchObject({ mime: 'image/png', width: 12, height: 9 });
    expect(sniffImage(webp)).toMatchObject({ mime: 'image/webp', width: 22, height: 11 });
    expect(sniffImage(Buffer.from('not an image'))).toBeNull();
  });

  it('rejects an SVG that can run script and accepts a plain logo', () => {
    const plain = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>');
    const script = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    expect(inspectSvgMarkup(plain)).toEqual({ ok: true });
    expect(inspectSvgMarkup(script)).toEqual({
      ok: false,
      error: 'This SVG is not supported. Export a PNG or JPG instead.',
    });
  });

  it('does not decode a huge JPEG in the browser plan', async () => {
    const jpeg = await sharp({
      create: { width: 32, height: 24, channels: 3, background: '#123' },
    })
      .jpeg()
      .toBuffer();
    const copy = Buffer.from(jpeg);
    const sof = copy.indexOf(Buffer.from([0xff, 0xc0]));
    expect(sof).toBeGreaterThan(0);
    copy.writeUInt16BE(20000, sof + 5);
    copy.writeUInt16BE(14000, sof + 7);

    expect(
      browserImagePlan({ bytes: copy, fileSize: copy.length, maxBytes: 5 * 1024 * 1024 }),
    ).toEqual({ action: 'pass-through' });
    expect(
      browserImagePlan({
        bytes: Buffer.from('hello'),
        fileSize: 5,
        maxBytes: 5 * 1024 * 1024,
      }),
    ).toEqual({ action: 'reject', error: 'Photos must be JPG, PNG, or WebP.' });
  });

  it('gives a replacement the same path a new cache version', () => {
    const first = versionedPublicUrl(PUBLIC_LOGO, 1000);
    const second = versionedPublicUrl(PUBLIC_LOGO, 2000);
    expect(first).not.toBe(second);
    expect(first).toContain('logo.jpg');
    expect(second).toContain('v=2000');
    expect(new URL(first).pathname).toBe(new URL(second).pathname);
  });

  it('lists the previous logo and avatar objects so they can be removed', () => {
    const logoKeep = logoObjectPath('tenant-1', 'jpg');
    const logoStale = siblingObjectPaths(
      (extension) => logoObjectPath('tenant-1', extension),
      LOGO_FILE_EXTENSIONS,
      logoKeep,
    );
    expect(logoStale).toContain('tenant-1/logo.png');
    expect(logoStale).toContain('tenant-1/logo.webp');
    expect(logoStale).not.toContain(logoKeep);

    const avatarKeep = avatarObjectPath('tenant-1', 'user-1', 'webp');
    const avatarStale = siblingObjectPaths(
      (extension) => avatarObjectPath('tenant-1', 'user-1', extension),
      AVATAR_FILE_EXTENSIONS,
      avatarKeep,
    );
    expect(avatarStale).toContain('tenant-1/user-1.jpg');
    expect(avatarStale).not.toContain(avatarKeep);
  });

  it('stops a batch before it can blow the server action body limit', () => {
    expect(
      imageBatchError([{ size: 6 * 1024 * 1024 }], {
        maxEachBytes: 5 * 1024 * 1024,
        maxTotalBytes: IMAGE_BATCH_MAX_BYTES,
      }),
    ).toMatch(/5MB or smaller/);
    expect(
      imageBatchError(
        [{ size: 4 * 1024 * 1024 }, { size: 4 * 1024 * 1024 }, { size: 4 * 1024 * 1024 }],
        {
          maxEachBytes: 5 * 1024 * 1024,
          maxTotalBytes: IMAGE_BATCH_MAX_BYTES,
        },
      ),
    ).toMatch(/too large to send together/);
  });

  it('turns a framework body-limit failure into a plain message', () => {
    expect(uploadFailureMessage(new Error('Body exceeded 12mb limit'))).toMatch(/too large/);
  });
});
