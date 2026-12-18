import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { prepareProofOrBookingPhoto } from '@/lib/images/prepareUploadedImage';
import { isMissingColumnError } from '@/lib/supabase/optionalColumn';
import { PROOF_PHOTO_MAX_BYTES, PROOF_PHOTO_MAX_COUNT } from '@/lib/visits/proofPhotoLimits';

const BUCKET = 'visit_proof_photos';
const MAX_PHOTOS = PROOF_PHOTO_MAX_COUNT;
const MAX_BYTES = PROOF_PHOTO_MAX_BYTES;

type Admin = SupabaseClient<Database>;

export interface VisitProofPhotoRow {
  id: string;
  public_url: string;
  created_at: string;
}

export async function saveVisitProofPhotosFromForm(
  admin: Admin,
  input: {
    tenantId: string;
    visitId: string;
    uploadedByUserId: string;
    formData: FormData;
  },
): Promise<{ saved: number; error?: string }> {
  const files = input.formData
    .getAll('proof_photos')
    .filter((entry): entry is File => entry instanceof File && entry.size > 0);

  if (files.length === 0) return { saved: 0 };
  if (files.length > MAX_PHOTOS) {
    return { saved: 0, error: `Upload up to ${MAX_PHOTOS} photos.` };
  }

  let saved = 0;
  for (const file of files) {
    if (file.size > MAX_BYTES) {
      return { saved, error: 'Each photo must be 5MB or smaller.' };
    }

    let prepared: Awaited<ReturnType<typeof prepareProofOrBookingPhoto>>;
    try {
      prepared = await prepareProofOrBookingPhoto(Buffer.from(await file.arrayBuffer()), MAX_BYTES);
    } catch {
      return { saved, error: 'Could not read this image. Use a JPG, PNG, or WebP photo.' };
    }
    if (!prepared.ok) return { saved, error: prepared.error };

    const storagePath = `${input.tenantId}/${input.visitId}/${randomUUID()}.${prepared.extension}`;

    const { error: uploadError } = await admin.storage
      .from(BUCKET)
      .upload(storagePath, prepared.buffer, {
        contentType: prepared.contentType,
        upsert: false,
        cacheControl: '31536000',
      });
    if (uploadError) {
      return { saved, error: uploadError.message };
    }

    const { data: pub } = admin.storage.from(BUCKET).getPublicUrl(storagePath);
    const itemIds = input.formData.getAll('proof_photo_checklist_item_id');
    const phases = input.formData.getAll('proof_photo_phase');
    const checklistItemId = String(itemIds[saved] ?? '')
      .trim()
      .slice(0, 80);
    const phaseRaw = String(phases[saved] ?? '').trim();
    const phase = phaseRaw === 'before' || phaseRaw === 'after' ? phaseRaw : null;
    const photoRow = {
      tenant_id: input.tenantId,
      visit_id: input.visitId,
      storage_path: storagePath,
      public_url: pub.publicUrl,
      uploaded_by_user_id: input.uploadedByUserId,
      checklist_item_id: checklistItemId || null,
      phase: checklistItemId ? (phase ?? 'after') : null,
    };
    let insertError = (await admin.from('tenant_visit_proof_photos').insert(photoRow)).error;
    if (
      insertError &&
      (isMissingColumnError(insertError, 'checklist_item_id') ||
        isMissingColumnError(insertError, 'phase'))
    ) {
      const { checklist_item_id: omittedItem, phase: omittedPhase, ...legacy } = photoRow;
      void omittedItem;
      void omittedPhase;
      insertError = (await admin.from('tenant_visit_proof_photos').insert(legacy)).error;
    }

    if (insertError) {
      await admin.storage.from(BUCKET).remove([storagePath]);
      return { saved, error: insertError.message };
    }

    saved += 1;
  }

  return { saved };
}

export async function listVisitProofPhotos(
  admin: Admin,
  visitId: string,
): Promise<VisitProofPhotoRow[]> {
  const { data, error } = await admin
    .from('tenant_visit_proof_photos')
    .select('id, public_url, created_at')
    .eq('visit_id', visitId)
    .order('created_at', { ascending: true });

  if (error) return [];
  return data ?? [];
}
