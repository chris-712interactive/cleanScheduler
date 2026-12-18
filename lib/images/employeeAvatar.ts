import { prepareRasterImage, type PreparedRaster } from '@/lib/images/prepareUploadedImage';
import { AVATAR_MAX_STORAGE_BYTES } from '@/lib/images/imageFiles';

export {
  AVATAR_ALLOWED_INPUT_MIME,
  AVATAR_MAX_STORAGE_BYTES,
  AVATAR_MAX_UPLOAD_BYTES,
} from '@/lib/images/imageFiles';

const LONG_EDGE_PX = 1024;

/**
 * Resize, strip EXIF rotation, and encode as WebP so the result fits the storage bucket limit.
 */
export async function prepareEmployeeAvatar(
  input: Buffer,
): Promise<
  (PreparedRaster & { contentType: 'image/webp'; extension: 'webp' }) | { ok: false; error: string }
> {
  const prepared = await prepareRasterImage(input, {
    maxEdge: LONG_EDGE_PX,
    maxBytes: AVATAR_MAX_STORAGE_BYTES,
    format: 'webp',
  });
  if (!prepared.ok) return prepared;
  return { ...prepared, contentType: 'image/webp', extension: 'webp' };
}
