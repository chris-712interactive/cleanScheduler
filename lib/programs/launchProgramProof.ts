import { NEW_BUSINESS_LAUNCH_PROOF_MAX_BYTES } from '@/lib/programs/newBusinessLaunch';

export type LaunchProofMime = 'application/pdf' | 'image/jpeg' | 'image/png';

const EXTENSION_FOR_MIME: Record<LaunchProofMime, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};

export function sniffLaunchProof(bytes: Uint8Array): LaunchProofMime | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return 'application/pdf';
  }
  return null;
}

export function extensionForLaunchProof(mime: LaunchProofMime): string {
  return EXTENSION_FOR_MIME[mime];
}

export function launchProofExtensionMatches(fileName: string, mime: LaunchProofMime): boolean {
  const lower = fileName.trim().toLowerCase();
  const dot = lower.lastIndexOf('.');
  const ext = dot >= 0 ? lower.slice(dot + 1) : '';
  if (mime === 'image/jpeg') return ext === 'jpg' || ext === 'jpeg';
  return ext === EXTENSION_FOR_MIME[mime];
}

export function inspectLaunchProof(
  fileName: string,
  bytes: Uint8Array,
): { ok: true; mime: LaunchProofMime; extension: string } | { ok: false; error: string } {
  if (bytes.byteLength < 1) {
    return { ok: false, error: 'Upload proof of registration (PDF, JPG, or PNG, up to 5 MB).' };
  }
  if (bytes.byteLength > NEW_BUSINESS_LAUNCH_PROOF_MAX_BYTES) {
    return { ok: false, error: 'Proof files must be 5 MB or smaller.' };
  }
  const mime = sniffLaunchProof(bytes);
  if (!mime) {
    return { ok: false, error: 'Proof must be a PDF, JPG, or PNG file.' };
  }
  if (!launchProofExtensionMatches(fileName, mime)) {
    return { ok: false, error: 'The file extension does not match the file contents.' };
  }
  return { ok: true, mime, extension: extensionForLaunchProof(mime) };
}
