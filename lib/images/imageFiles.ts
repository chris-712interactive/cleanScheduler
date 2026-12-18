/** Shared image-upload limits and byte checks. Safe to import from client components. */

export const LOGO_MAX_BYTES = 2 * 1024 * 1024;
export const AVATAR_MAX_STORAGE_BYTES = 2 * 1024 * 1024;
export const AVATAR_MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/** Pixels a browser can decode for a preview without risking a tab crash. */
export const CLIENT_SAFE_DECODE_PIXELS = 20_000_000;

/**
 * JPEGs and WebPs can be shrunk while decoding. Above this, refuse instead of
 * allocating the full bitmap.
 */
export const MAX_SHRINK_ON_LOAD_PIXELS = 500_000_000;

/** PNG and GIF do not shrink reliably during decode. */
export const MAX_FULL_DECODE_PIXELS = 40_000_000;

/** Keep a multipart server action under the 12mb body limit. */
export const IMAGE_BATCH_MAX_BYTES = 10 * 1024 * 1024;

export const AVATAR_ALLOWED_INPUT_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

/** Declared types browsers use for real photos, including empty and JPEG aliases. */
export const PHOTO_DECLARED_TYPES = new Set([
  '',
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/png',
  'image/webp',
  'application/octet-stream',
]);

export const LOGO_FILE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'svg', 'gif'] as const;
export const AVATAR_FILE_EXTENSIONS = ['webp', 'jpg', 'jpeg', 'png', 'gif'] as const;

export type RasterMime = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';

export type SniffedImage = {
  mime: RasterMime | 'image/svg+xml';
  width: number | null;
  height: number | null;
};

export type BrowserImagePlan =
  { action: 'reject'; error: string } | { action: 'compress' } | { action: 'pass-through' };

function ascii(bytes: Uint8Array, start: number, length: number): string {
  if (start + length > bytes.length) return '';
  let out = '';
  for (let i = 0; i < length; i++) out += String.fromCharCode(bytes[start + i] ?? 0);
  return out;
}

function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.length) return null;
    const marker = bytes[offset] ?? 0;
    offset += 1;
    if (marker === 0xd9 || marker === 0xda) return null;
    if (marker >= 0xd0 && marker <= 0xd7) continue;
    if (offset + 1 >= bytes.length) return null;
    const segmentLength = ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
    if (segmentLength < 2 || offset + segmentLength > bytes.length) return null;
    const isStartOfFrame =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isStartOfFrame && segmentLength >= 7 && offset + 6 < bytes.length) {
      const height = ((bytes[offset + 3] ?? 0) << 8) | (bytes[offset + 4] ?? 0);
      const width = ((bytes[offset + 5] ?? 0) << 8) | (bytes[offset + 6] ?? 0);
      if (width > 0 && height > 0) return { width, height };
      return null;
    }
    offset += segmentLength;
  }
  return null;
}

function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (
    bytes.length < 24 ||
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47
  ) {
    return null;
  }
  const width =
    ((bytes[16] ?? 0) << 24) |
    ((bytes[17] ?? 0) << 16) |
    ((bytes[18] ?? 0) << 8) |
    (bytes[19] ?? 0);
  const height =
    ((bytes[20] ?? 0) << 24) |
    ((bytes[21] ?? 0) << 16) |
    ((bytes[22] ?? 0) << 8) |
    (bytes[23] ?? 0);
  if (width < 1 || height < 1) return null;
  return { width, height };
}

function gifSize(bytes: Uint8Array): { width: number; height: number } | null {
  const header = ascii(bytes, 0, 6);
  if (header !== 'GIF87a' && header !== 'GIF89a') return null;
  if (bytes.length < 10) return null;
  const width = (bytes[6] ?? 0) | ((bytes[7] ?? 0) << 8);
  const height = (bytes[8] ?? 0) | ((bytes[9] ?? 0) << 8);
  if (width < 1 || height < 1) return null;
  return { width, height };
}

function webpSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') return null;
  const chunk = ascii(bytes, 12, 4);
  if (chunk === 'VP8X' && bytes.length >= 30) {
    const width = 1 + (bytes[24] ?? 0) + ((bytes[25] ?? 0) << 8) + ((bytes[26] ?? 0) << 16);
    const height = 1 + (bytes[27] ?? 0) + ((bytes[28] ?? 0) << 8) + ((bytes[29] ?? 0) << 16);
    if (width > 0 && height > 0) return { width, height };
  }
  if (chunk === 'VP8 ' && bytes.length >= 30) {
    const start = 20;
    if (bytes[start + 3] === 0x9d && bytes[start + 4] === 0x01 && bytes[start + 5] === 0x2a) {
      const width = ((bytes[start + 6] ?? 0) | ((bytes[start + 7] ?? 0) << 8)) & 0x3fff;
      const height = ((bytes[start + 8] ?? 0) | ((bytes[start + 9] ?? 0) << 8)) & 0x3fff;
      if (width > 0 && height > 0) return { width, height };
    }
  }
  if (chunk === 'VP8L' && bytes.length >= 25 && bytes[20] === 0x2f) {
    const b0 = bytes[21] ?? 0;
    const b1 = bytes[22] ?? 0;
    const b2 = bytes[23] ?? 0;
    const b3 = bytes[24] ?? 0;
    const width = 1 + (((b1 & 0x3f) << 8) | b0);
    const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
    if (width > 0 && height > 0) return { width, height };
  }
  return null;
}

export function sniffImage(bytes: Uint8Array): SniffedImage | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    const size = jpegSize(bytes);
    return { mime: 'image/jpeg', width: size?.width ?? null, height: size?.height ?? null };
  }
  if (bytes.length >= 8 && bytes[0] === 0x89 && ascii(bytes, 1, 3) === 'PNG') {
    const size = pngSize(bytes);
    return { mime: 'image/png', width: size?.width ?? null, height: size?.height ?? null };
  }
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    const size = webpSize(bytes);
    return { mime: 'image/webp', width: size?.width ?? null, height: size?.height ?? null };
  }
  const gifHeader = ascii(bytes, 0, 6);
  if (gifHeader === 'GIF87a' || gifHeader === 'GIF89a') {
    const size = gifSize(bytes);
    return { mime: 'image/gif', width: size?.width ?? null, height: size?.height ?? null };
  }
  if (looksLikeSvg(bytes)) {
    return { mime: 'image/svg+xml', width: null, height: null };
  }
  return null;
}

function looksLikeSvg(bytes: Uint8Array): boolean {
  if (bytes.length < 4 || bytes.length > LOGO_MAX_BYTES) return false;
  if (bytes.includes(0)) return false;
  const sample = ascii(bytes, 0, Math.min(bytes.length, 256)).trim().toLowerCase();
  return sample.startsWith('<svg') || sample.startsWith('<?xml') || sample.startsWith('<!doctype');
}

export function inspectSvgMarkup(bytes: Uint8Array): { ok: true } | { ok: false; error: string } {
  if (bytes.byteLength < 1) return { ok: false, error: 'Choose a logo file to upload.' };
  if (bytes.byteLength > LOGO_MAX_BYTES) {
    return { ok: false, error: 'Logo must be 2MB or smaller.' };
  }
  let text = '';
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, error: 'Use PNG, JPG, SVG, or WebP.' };
  }
  const lowered = text.toLowerCase();
  if (!lowered.includes('<svg')) return { ok: false, error: 'Use PNG, JPG, SVG, or WebP.' };
  if (
    lowered.includes('<script') ||
    lowered.includes('javascript:') ||
    lowered.includes('onload=') ||
    lowered.includes('<!entity') ||
    lowered.includes('foreignobject')
  ) {
    return { ok: false, error: 'This SVG is not supported. Export a PNG or JPG instead.' };
  }
  return { ok: true };
}

export function imagePixelCount(width: number | null, height: number | null): number | null {
  if (!width || !height) return null;
  if (width < 1 || height < 1) return null;
  return width * height;
}

export function rasterTooLargeToProcess(
  mime: RasterMime,
  width: number | null,
  height: number | null,
): boolean {
  const pixels = imagePixelCount(width, height);
  if (pixels == null) return false;
  if (mime === 'image/jpeg' || mime === 'image/webp') return pixels > MAX_SHRINK_ON_LOAD_PIXELS;
  return pixels > MAX_FULL_DECODE_PIXELS;
}

export function browserImagePlan(input: {
  bytes: Uint8Array;
  fileSize: number;
  maxBytes: number;
}): BrowserImagePlan {
  if (input.fileSize > input.maxBytes) {
    const mb = Math.round(input.maxBytes / (1024 * 1024));
    return { action: 'reject', error: `Each photo must be ${mb}MB or smaller.` };
  }
  const sniffed = sniffImage(input.bytes);
  if (!sniffed || sniffed.mime === 'image/svg+xml' || sniffed.mime === 'image/gif') {
    return { action: 'reject', error: 'Photos must be JPG, PNG, or WebP.' };
  }
  const pixels = imagePixelCount(sniffed.width, sniffed.height);
  if (pixels != null && pixels > CLIENT_SAFE_DECODE_PIXELS) {
    return { action: 'pass-through' };
  }
  if (pixels == null && input.fileSize > 1_500_000) {
    return { action: 'pass-through' };
  }
  return { action: 'compress' };
}

export function imageBatchError(
  files: Array<{ size: number }>,
  options: { maxEachBytes: number; maxTotalBytes: number },
): string | null {
  let total = 0;
  const eachMb = Math.max(1, Math.round(options.maxEachBytes / (1024 * 1024)));
  for (const file of files) {
    if (file.size > options.maxEachBytes) {
      return `Each photo must be ${eachMb}MB or smaller.`;
    }
    total += file.size;
  }
  if (total > options.maxTotalBytes) {
    return 'These photos are too large to send together. Remove one or choose a smaller photo.';
  }
  return null;
}

export function versionedPublicUrl(publicUrl: string, version: number | string): string {
  const value = String(version);
  try {
    const url = new URL(publicUrl);
    url.searchParams.set('v', value);
    return url.toString();
  } catch {
    const joiner = publicUrl.includes('?') ? '&' : '?';
    return `${publicUrl}${joiner}v=${encodeURIComponent(value)}`;
  }
}

export function logoObjectPath(tenantId: string, extension: string): string {
  return `${tenantId}/logo.${extension}`;
}

export function avatarObjectPath(tenantId: string, userId: string, extension: string): string {
  return `${tenantId}/${userId}.${extension}`;
}

export function objectPathsExcept(paths: readonly string[], keepPath: string): string[] {
  return paths.filter((path) => path !== keepPath);
}

export function siblingObjectPaths(
  buildPath: (extension: string) => string,
  extensions: readonly string[],
  keepPath: string,
): string[] {
  return objectPathsExcept(
    extensions.map((extension) => buildPath(extension)),
    keepPath,
  );
}

export function uploadFailureMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : '';
  if (/body exceeded|bodysizelimit|request body/i.test(text)) {
    return 'This upload is too large. Choose a smaller image and try again.';
  }
  return 'Could not upload this image. Use a JPG, PNG, or WebP and try again.';
}

export function friendlyImageReadError(error: unknown): string {
  const text = error instanceof Error ? error.message : '';
  if (/pixel limit|too many pixels|exceeds/i.test(text)) {
    return 'This image is too large. Try a smaller photo.';
  }
  return 'Could not read this image. Use a JPG, PNG, or WebP photo.';
}
