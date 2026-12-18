'use server';

import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase/server';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { getAuthContext } from '@/lib/auth/session';
import { prepareEmployeeAvatar } from '@/lib/images/employeeAvatar';
import {
  AVATAR_FILE_EXTENSIONS,
  AVATAR_MAX_UPLOAD_BYTES,
  avatarObjectPath,
  siblingObjectPaths,
  uploadFailureMessage,
  versionedPublicUrl,
} from '@/lib/images/imageFiles';
import { syncedFullNameFromParts } from '@/lib/people/personName';

export interface ProfileActionState {
  error?: string;
  success?: string;
  avatarUrl?: string;
}

export async function updateOwnDisplayNameAction(
  _prev: ProfileActionState,
  formData: FormData,
): Promise<ProfileActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const firstName = String(formData.get('first_name') ?? '').trim();
  const lastName = String(formData.get('last_name') ?? '').trim();
  if (!slug) return { error: 'Missing workspace.' };
  if (!firstName || firstName.length > 60) {
    return { error: 'Enter a first name (max 60 characters).' };
  }
  if (lastName.length > 60) {
    return { error: 'Last name must be 60 characters or fewer.' };
  }

  const displayName = syncedFullNameFromParts(firstName, lastName);
  if (!displayName) {
    return { error: 'Enter a first name.' };
  }

  const membership = await requireTenantPortalAccess(slug, '/settings');
  const auth = await getAuthContext();
  if (!auth) return { error: 'Not signed in.' };

  const admin = createAdminClient();
  const { error } = await admin
    .from('user_profiles')
    .update({
      first_name: firstName,
      last_name: lastName || null,
      display_name: displayName,
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', auth.user.id);
  if (error) return { error: error.message };

  if (membership.role === 'owner') {
    const { error: onboardingError } = await admin
      .from('tenant_onboarding_profiles')
      .update({
        owner_first_name: firstName,
        owner_last_name: lastName || null,
        owner_name: displayName,
      })
      .eq('tenant_id', membership.tenantId);
    if (onboardingError) return { error: onboardingError.message };
  }

  await admin.auth.admin.updateUserById(auth.user.id, {
    user_metadata: {
      ...auth.user.user_metadata,
      first_name: firstName,
      last_name: lastName || null,
      display_name: displayName,
    },
  });

  revalidatePath('/settings');
  revalidatePath('/settings/account');
  return { success: 'Name saved.' };
}

export async function uploadOwnAvatarAction(
  _prev: ProfileActionState,
  formData: FormData,
): Promise<ProfileActionState> {
  try {
    const slug = String(formData.get('tenant_slug') ?? '')
      .trim()
      .toLowerCase();
    if (!slug) return { error: 'Missing workspace.' };

    const membership = await requireTenantPortalAccess(slug, '/settings');
    const auth = await getAuthContext();
    if (!auth) return { error: 'Not signed in.' };

    const file = formData.get('avatar') as File | null;
    if (!file || typeof file === 'string' || file.size < 1) {
      return { error: 'Choose an image file.' };
    }
    if (file.size > AVATAR_MAX_UPLOAD_BYTES) {
      return { error: 'Image is too large to upload (max 10MB). Try a smaller file.' };
    }

    const admin = createAdminClient();
    const prepared = await prepareEmployeeAvatar(Buffer.from(await file.arrayBuffer()));
    if (!prepared.ok) return { error: prepared.error };

    const path = avatarObjectPath(membership.tenantId, auth.user.id, prepared.extension);
    const { error: upStorage } = await admin.storage
      .from('employee_avatars')
      .upload(path, prepared.buffer, {
        contentType: prepared.contentType,
        upsert: true,
        cacheControl: '0',
      });
    if (upStorage) return { error: upStorage.message };

    const { data: pub } = admin.storage.from('employee_avatars').getPublicUrl(path);
    const avatarUrl = versionedPublicUrl(pub.publicUrl, Date.now());
    const { error: pErr } = await admin
      .from('user_profiles')
      .update({ avatar_url: avatarUrl, updated_at: new Date().toISOString() })
      .eq('user_id', auth.user.id);
    if (pErr) return { error: pErr.message };

    const stalePaths = siblingObjectPaths(
      (extension) => avatarObjectPath(membership.tenantId, auth.user.id, extension),
      AVATAR_FILE_EXTENSIONS,
      path,
    );
    if (stalePaths.length > 0) {
      await admin.storage.from('employee_avatars').remove(stalePaths);
    }

    revalidatePath('/settings');
    revalidatePath('/settings/account');
    revalidatePath('/employees');
    return { success: 'Profile photo updated.', avatarUrl };
  } catch (error) {
    unstable_rethrow(error);
    return { error: uploadFailureMessage(error) };
  }
}
