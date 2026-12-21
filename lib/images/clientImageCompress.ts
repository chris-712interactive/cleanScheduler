import { browserImagePlan } from '@/lib/images/imageFiles';
import { PROOF_PHOTO_MAX_BYTES } from '@/lib/visits/proofPhotoLimits';

const DEFAULT_MAX_EDGE = 1600;
const DEFAULT_QUALITY = 0.82;

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read this photo. Try taking a new one with the camera.'));
    };
    img.src = url;
  });
}

function scaleDimensions(
  width: number,
  height: number,
  maxEdge: number,
): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxEdge) return { width, height };
  const ratio = maxEdge / longest;
  return {
    width: Math.round(width * ratio),
    height: Math.round(height * ratio),
  };
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality);
  });
}

export type PreparedClientPhoto = { file: File; preview: boolean } | { error: string };

/**
 * Resize and compress a photo in the browser so field uploads stay fast on mobile data.
 * Very large pixel dimensions are not decoded here. Those files are sent through for
 * the server to shrink, and the caller must not paint them in an <img>.
 */
export async function compressImageFileForUpload(
  file: File,
  options?: { maxEdge?: number; maxBytes?: number },
): Promise<PreparedClientPhoto> {
  const maxBytes = options?.maxBytes ?? PROOF_PHOTO_MAX_BYTES;
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    return { error: 'Could not read this photo.' };
  }

  const plan = browserImagePlan({ bytes, fileSize: file.size, maxBytes });
  if (plan.action === 'reject') return { error: plan.error };
  if (plan.action === 'pass-through') return { file, preview: false };

  try {
    const compressed = await compressDecodedFile(
      file,
      options?.maxEdge ?? DEFAULT_MAX_EDGE,
      maxBytes,
    );
    return { file: compressed, preview: true };
  } catch {
    // Some JPEGs (CMYK, odd color profiles) never decode in the browser.
    // The server re-encodes them when the file is still within the size limit.
    return { file, preview: false };
  }
}

async function compressDecodedFile(file: File, maxEdge: number, maxBytes: number): Promise<File> {
  const image = await loadImageFromFile(file);

  const { width, height } = scaleDimensions(image.naturalWidth, image.naturalHeight, maxEdge);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not prepare this photo for upload.');

  ctx.drawImage(image, 0, 0, width, height);

  let quality = DEFAULT_QUALITY;
  let edge = maxEdge;
  let blob: Blob | null = null;

  for (let attempt = 0; attempt < 12; attempt++) {
    blob = await canvasToJpegBlob(canvas, quality);
    if (!blob) throw new Error('Could not compress this photo.');
    if (blob.size <= maxBytes) break;

    if (quality > 0.55) {
      quality -= 0.08;
      continue;
    }

    edge = Math.max(960, Math.round(edge * 0.85));
    const next = scaleDimensions(image.naturalWidth, image.naturalHeight, edge);
    canvas.width = next.width;
    canvas.height = next.height;
    ctx.drawImage(image, 0, 0, next.width, next.height);
    quality = DEFAULT_QUALITY;
  }

  if (!blob || blob.size > maxBytes) {
    throw new Error('Photo is too large after compression. Try a closer shot or fewer details.');
  }

  const baseName = file.name.replace(/\.[^.]+$/, '') || 'proof';
  return new File([blob], `${baseName}.jpg`, { type: 'image/jpeg', lastModified: Date.now() });
}
