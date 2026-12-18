import sharp from 'sharp';
import {
  friendlyImageReadError,
  inspectSvgMarkup,
  LOGO_MAX_BYTES,
  MAX_FULL_DECODE_PIXELS,
  rasterTooLargeToProcess,
  sniffImage,
  type RasterMime,
} from '@/lib/images/imageFiles';

export type PreparedRaster = {
  ok: true;
  buffer: Buffer;
  contentType: 'image/webp' | 'image/jpeg' | 'image/png';
  extension: 'webp' | 'jpg' | 'png';
  width: number;
  height: number;
};

const HEADER_READ = {
  sequentialRead: true,
  failOn: 'none' as const,
  pages: 1,
  animated: false,
  limitInputPixels: false as const,
};

/**
 * Resize and re-encode a raster image.
 * Large JPEGs and WebPs are reduced while decoding so a multi-megapixel file
 * does not expand to a full bitmap. PNG and GIF above a safe pixel count are
 * refused before decode.
 */
export async function prepareRasterImage(
  input: Buffer,
  options: {
    maxEdge: number;
    maxBytes: number;
    format: 'webp' | 'jpeg' | 'png';
  },
): Promise<PreparedRaster | { ok: false; error: string }> {
  const sniffed = sniffImage(input);
  if (!sniffed || sniffed.mime === 'image/svg+xml') {
    return { ok: false, error: 'Could not read this image. Use a JPG, PNG, or WebP photo.' };
  }

  let width = sniffed.width;
  let height = sniffed.height;
  let mime: RasterMime = sniffed.mime;
  try {
    const meta = await sharp(input, HEADER_READ).metadata();
    if (meta.width && meta.height) {
      width = meta.width;
      height = meta.height;
    }
    if (meta.format === 'jpeg') mime = 'image/jpeg';
    else if (meta.format === 'png') mime = 'image/png';
    else if (meta.format === 'webp') mime = 'image/webp';
    else if (meta.format === 'gif') mime = 'image/gif';
  } catch (error) {
    return { ok: false, error: friendlyImageReadError(error) };
  }

  if (!width || !height) {
    return { ok: false, error: 'Could not read image dimensions.' };
  }
  if (rasterTooLargeToProcess(mime, width, height)) {
    return { ok: false, error: 'This image is too large. Try a smaller photo.' };
  }
  const shrinkOnLoad = mime === 'image/jpeg' || mime === 'image/webp';

  try {
    let edge = options.maxEdge;
    let quality = options.format === 'jpeg' ? 82 : 84;
    const minEdge = Math.min(160, options.maxEdge);

    for (let step = 0; step < 18; step++) {
      const pipeline = sharp(input, {
        ...HEADER_READ,
        limitInputPixels: shrinkOnLoad ? false : MAX_FULL_DECODE_PIXELS,
      })
        .rotate()
        .resize(edge, edge, { fit: 'inside', withoutEnlargement: true });

      const buf =
        options.format === 'jpeg'
          ? await pipeline.jpeg({ quality, mozjpeg: true }).toBuffer()
          : options.format === 'png'
            ? await pipeline.png({ compressionLevel: 9 }).toBuffer()
            : await pipeline.webp({ quality, effort: 4, smartSubsample: true }).toBuffer();

      if (buf.length <= options.maxBytes) {
        const out = await sharp(buf).metadata();
        const contentType =
          options.format === 'jpeg'
            ? 'image/jpeg'
            : options.format === 'png'
              ? 'image/png'
              : 'image/webp';
        const extension =
          options.format === 'jpeg' ? 'jpg' : options.format === 'png' ? 'png' : 'webp';
        return {
          ok: true,
          buffer: buf,
          contentType,
          extension,
          width: out.width ?? edge,
          height: out.height ?? edge,
        };
      }

      if (options.format !== 'png' && quality > 52) {
        quality -= 7;
        continue;
      }
      if (edge <= minEdge) break;
      edge = Math.max(minEdge, Math.round(edge * 0.8));
      quality = options.format === 'jpeg' ? 78 : 80;
    }
  } catch (error) {
    return { ok: false, error: friendlyImageReadError(error) };
  }

  return { ok: false, error: 'Image could not be reduced enough. Try a different photo.' };
}

const LOGO_EDGE_PX = 1600;
const PHOTO_EDGE_PX = 1600;

export async function prepareWorkspaceLogo(
  input: Buffer,
): Promise<
  | { ok: true; buffer: Buffer; contentType: string; extension: string }
  | { ok: false; error: string }
> {
  if (input.byteLength > LOGO_MAX_BYTES) {
    return { ok: false, error: 'Logo must be 2MB or smaller.' };
  }
  const sniffed = sniffImage(input);
  if (!sniffed) return { ok: false, error: 'Use PNG, JPG, SVG, or WebP.' };
  if (sniffed.mime === 'image/gif') return { ok: false, error: 'Use PNG, JPG, SVG, or WebP.' };
  if (sniffed.mime === 'image/svg+xml') {
    const svg = inspectSvgMarkup(input);
    if (!svg.ok) return svg;
    return {
      ok: true,
      buffer: input,
      contentType: 'image/svg+xml',
      extension: 'svg',
    };
  }
  const format =
    sniffed.mime === 'image/jpeg' ? 'jpeg' : sniffed.mime === 'image/webp' ? 'webp' : 'png';
  const prepared = await prepareRasterImage(input, {
    maxEdge: LOGO_EDGE_PX,
    maxBytes: LOGO_MAX_BYTES,
    format,
  });
  if (!prepared.ok && format === 'png') {
    return prepareRasterImage(input, {
      maxEdge: LOGO_EDGE_PX,
      maxBytes: LOGO_MAX_BYTES,
      format: 'jpeg',
    });
  }
  return prepared;
}

export async function prepareProofOrBookingPhoto(
  input: Buffer,
  maxBytes: number,
): Promise<PreparedRaster | { ok: false; error: string }> {
  const sniffed = sniffImage(input);
  if (!sniffed || sniffed.mime === 'image/svg+xml' || sniffed.mime === 'image/gif') {
    return { ok: false, error: 'Photos must be JPG, PNG, or WebP.' };
  }
  if (input.byteLength > maxBytes) {
    return { ok: false, error: 'Each photo must be 5MB or smaller.' };
  }
  const prepared = await prepareRasterImage(input, {
    maxEdge: PHOTO_EDGE_PX,
    maxBytes,
    format: 'jpeg',
  });
  if (!prepared.ok) {
    return { ok: false, error: prepared.error };
  }
  return prepared;
}
