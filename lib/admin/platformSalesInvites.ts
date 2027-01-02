import { createHash, randomBytes } from 'node:crypto';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { sendTransactionalEmail, isResendConfigured } from '@/lib/email/resend';
import { isOutboundSuppressed } from '@/lib/outbound/suppression';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';
import { findAuthUserByEmail } from '@/lib/tenant/findAuthUserByEmail';
import type { Database } from '@/lib/supabase/database.types';

type Admin = SupabaseClient<Database>;

export const PLATFORM_SALES_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const PLATFORM_SALES_INVITE_BAN_DURATION = '876000h';
export const PLATFORM_SALES_INVITES_SCHEMA_MESSAGE =
  'Sales invites need a database update before they can be saved.';

export type PlatformSalesInviteRow = {
  id: string;
  email: string;
  display_name: string;
  expires_at: string;
  created_at: string;
};

export type IssuePlatformSalesInviteResult =
  | {
      ok: true;
      email: string;
      inviteUrl: string | null;
      emailSent: boolean;
    }
  | { ok: false; error: string };

export function hashPlatformSalesInviteToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function mintPlatformSalesInviteToken(): string {
  return randomBytes(32).toString('base64url');
}

export function platformSalesInviteAcceptUrl(token: string): string {
  return `${getPublicOrigin('admin')}/complete-sales-invite#token=${encodeURIComponent(token)}`;
}

export function isPlatformSalesInvitesSchemaMissing(
  error: {
    message?: string;
    code?: string;
  } | null,
): boolean {
  if (!error) return false;
  const message = (error.message ?? '').toLowerCase();
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    message.includes('platform_sales_invites') ||
    message.includes('schema cache')
  );
}

async function sendSalesInviteEmail(input: {
  to: string;
  displayName: string;
  acceptUrl: string;
}): Promise<{ ok: true } | { ok: false; error: string; suppressed?: true }> {
  const greeting = input.displayName.trim() || 'there';
  return sendTransactionalEmail({
    to: input.to,
    subject: 'You are invited to Clean Scheduler sales',
    text: [
      `Hi ${greeting},`,
      '',
      'You were invited to the Clean Scheduler admin portal as a sales closer.',
      '',
      `Accept the invite: ${input.acceptUrl}`,
      '',
      'This link expires in 7 days and can be used once.',
    ].join('\n'),
    html: `<p>Hi ${greeting},</p><p>You were invited to the Clean Scheduler admin portal as a sales closer.</p><p><a href="${input.acceptUrl}">Accept the invite</a></p><p>This link expires in 7 days and can be used once.</p>`,
  });
}

export async function listPendingPlatformSalesInvites(
  admin: Admin,
): Promise<{ invites: PlatformSalesInviteRow[]; error: string | null }> {
  const { data, error } = await admin
    .from('platform_sales_invites')
    .select('id, email, display_name, expires_at, created_at')
    .is('accepted_at', null)
    .is('revoked_at', null)
    .order('created_at', { ascending: false });

  if (error) {
    if (isPlatformSalesInvitesSchemaMissing(error)) {
      return { invites: [], error: PLATFORM_SALES_INVITES_SCHEMA_MESSAGE };
    }
    return { invites: [], error: 'Could not load pending invites.' };
  }

  const now = Date.now();
  return {
    invites: (data ?? []).filter((row) => new Date(row.expires_at).getTime() > now),
    error: null,
  };
}

async function banInvitedUser(admin: Admin, userId: string): Promise<string | null> {
  const { error } = await admin.auth.admin.updateUserById(userId, {
    ban_duration: PLATFORM_SALES_INVITE_BAN_DURATION,
  });
  return error?.message ?? null;
}

async function createBannedInviteUser(
  admin: Admin,
  email: string,
  displayName: string,
): Promise<{ user: User } | { error: string }> {
  const created = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    password: randomBytes(24).toString('base64url'),
    app_metadata: {},
    user_metadata: {},
    ban_duration: PLATFORM_SALES_INVITE_BAN_DURATION,
  });
  if (created.error || !created.data.user) {
    const message = created.error?.message ?? 'Could not create the invited account.';
    if (/already|exists|registered/i.test(message)) {
      return { error: 'That email already has an account.' };
    }
    return { error: message };
  }

  const banError = await banInvitedUser(admin, created.data.user.id);
  if (banError) return { error: banError };

  await admin.from('user_profiles').upsert(
    {
      user_id: created.data.user.id,
      app_role: 'customer',
      display_name: displayName,
    },
    { onConflict: 'user_id' },
  );

  return { user: created.data.user };
}

async function deliverInvite(input: {
  email: string;
  displayName: string;
  acceptUrl: string;
}): Promise<IssuePlatformSalesInviteResult> {
  if (isOutboundSuppressed()) {
    return { ok: true, email: input.email, inviteUrl: input.acceptUrl, emailSent: false };
  }

  if (!isResendConfigured()) {
    return {
      ok: false,
      error: 'Configure RESEND_API_KEY and RESEND_FROM_EMAIL on the server to email sales invites.',
    };
  }

  const sent = await sendSalesInviteEmail({
    to: input.email,
    displayName: input.displayName,
    acceptUrl: input.acceptUrl,
  });
  if (!sent.ok) {
    if (sent.suppressed) {
      return { ok: true, email: input.email, inviteUrl: input.acceptUrl, emailSent: false };
    }
    return { ok: false, error: sent.error };
  }

  return { ok: true, email: input.email, inviteUrl: null, emailSent: true };
}

export async function issuePlatformSalesInvite(input: {
  admin: Admin;
  email: string;
  displayName: string;
  invitedByUserId: string;
  existingInviteId?: string;
}): Promise<IssuePlatformSalesInviteResult> {
  const email = input.email.trim().toLowerCase();
  const displayName = input.displayName.trim() || email.split('@')[0] || 'Sales';
  const token = mintPlatformSalesInviteToken();
  const tokenHash = hashPlatformSalesInviteToken(token);
  const expiresAt = new Date(Date.now() + PLATFORM_SALES_INVITE_TTL_MS).toISOString();
  const acceptUrl = platformSalesInviteAcceptUrl(token);

  if (input.existingInviteId) {
    const { data: existing, error: loadError } = await input.admin
      .from('platform_sales_invites')
      .select('id, invited_user_id, accepted_at, revoked_at')
      .eq('id', input.existingInviteId)
      .maybeSingle();
    if (loadError) {
      if (isPlatformSalesInvitesSchemaMissing(loadError)) {
        return { ok: false, error: PLATFORM_SALES_INVITES_SCHEMA_MESSAGE };
      }
      return { ok: false, error: 'Could not load that invite.' };
    }
    if (!existing || existing.revoked_at) return { ok: false, error: 'Invite not found.' };
    if (existing.accepted_at) return { ok: false, error: 'That invite was already accepted.' };
    if (!existing.invited_user_id)
      return { ok: false, error: 'This invite is missing its account.' };

    const banError = await banInvitedUser(input.admin, existing.invited_user_id);
    if (banError) return { ok: false, error: banError };

    const { data: updated, error } = await input.admin
      .from('platform_sales_invites')
      .update({
        display_name: displayName,
        token_hash: tokenHash,
        expires_at: expiresAt,
        updated_at: new Date().toISOString(),
      })
      .eq('id', input.existingInviteId)
      .is('accepted_at', null)
      .is('revoked_at', null)
      .select('id')
      .maybeSingle();
    if (error) {
      if (isPlatformSalesInvitesSchemaMissing(error)) {
        return { ok: false, error: PLATFORM_SALES_INVITES_SCHEMA_MESSAGE };
      }
      return { ok: false, error: 'Could not refresh that invite.' };
    }
    if (!updated) return { ok: false, error: 'Could not refresh that invite.' };

    return deliverInvite({ email, displayName, acceptUrl });
  }

  const lookup = await findAuthUserByEmail(input.admin, email);
  if (lookup.error) return { ok: false, error: lookup.error };
  if (lookup.user) {
    return { ok: false, error: 'That email already has an account.' };
  }

  const created = await createBannedInviteUser(input.admin, email, displayName);
  if ('error' in created) return { ok: false, error: created.error };

  const pending = await input.admin
    .from('platform_sales_invites')
    .select('id')
    .eq('email_normalized', email)
    .is('accepted_at', null)
    .is('revoked_at', null)
    .maybeSingle();
  if (pending.error && isPlatformSalesInvitesSchemaMissing(pending.error)) {
    return { ok: false, error: PLATFORM_SALES_INVITES_SCHEMA_MESSAGE };
  }
  if (pending.data) {
    return { ok: false, error: 'An invite is already pending for that email.' };
  }

  const inserted = await input.admin.from('platform_sales_invites').insert({
    email,
    email_normalized: email,
    display_name: displayName,
    token_hash: tokenHash,
    invited_user_id: created.user.id,
    invited_by_user_id: input.invitedByUserId,
    expires_at: expiresAt,
  });
  if (inserted.error) {
    if (isPlatformSalesInvitesSchemaMissing(inserted.error)) {
      return { ok: false, error: PLATFORM_SALES_INVITES_SCHEMA_MESSAGE };
    }
    if (inserted.error.code === '23505') {
      return { ok: false, error: 'An invite is already pending for that email.' };
    }
    return { ok: false, error: 'Could not save that invite.' };
  }

  return deliverInvite({ email, displayName, acceptUrl });
}

export async function revokePlatformSalesInvite(input: {
  admin: Admin;
  inviteId: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data, error } = await input.admin
    .from('platform_sales_invites')
    .select('id, invited_user_id, accepted_at, revoked_at')
    .eq('id', input.inviteId)
    .maybeSingle();
  if (error) {
    if (isPlatformSalesInvitesSchemaMissing(error)) {
      return { ok: false, error: PLATFORM_SALES_INVITES_SCHEMA_MESSAGE };
    }
    return { ok: false, error: 'Could not load that invite.' };
  }
  if (!data || data.revoked_at) return { ok: false, error: 'Invite not found.' };
  if (data.accepted_at) return { ok: false, error: 'That invite was already accepted.' };

  const { data: updated, error: updateError } = await input.admin
    .from('platform_sales_invites')
    .update({ revoked_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', input.inviteId)
    .is('accepted_at', null)
    .is('revoked_at', null)
    .select('id')
    .maybeSingle();
  if (updateError || !updated) return { ok: false, error: 'Could not revoke that invite.' };

  if (data.invited_user_id) {
    const deleted = await input.admin.auth.admin.deleteUser(data.invited_user_id);
    if (deleted.error) {
      await banInvitedUser(input.admin, data.invited_user_id);
    }
  }

  return { ok: true };
}

export async function loadPlatformSalesInviteByToken(
  admin: Admin,
  token: string,
): Promise<
  | {
      ok: true;
      invite: { id: string; email: string; display_name: string; invited_user_id: string };
    }
  | { ok: false; error: string }
> {
  const trimmed = token.trim();
  if (!trimmed) return { ok: false, error: 'This invite link is missing a token.' };

  const { data, error } = await admin
    .from('platform_sales_invites')
    .select('id, email, display_name, invited_user_id, expires_at, accepted_at, revoked_at')
    .eq('token_hash', hashPlatformSalesInviteToken(trimmed))
    .maybeSingle();

  if (error) {
    if (isPlatformSalesInvitesSchemaMissing(error)) {
      return { ok: false, error: PLATFORM_SALES_INVITES_SCHEMA_MESSAGE };
    }
    return { ok: false, error: 'Could not load that invite.' };
  }
  if (!data || data.revoked_at) return { ok: false, error: 'This invite is no longer valid.' };
  if (data.accepted_at) return { ok: false, error: 'That invite was already accepted.' };
  if (new Date(data.expires_at).getTime() <= Date.now()) {
    return { ok: false, error: 'This invite has expired. Ask an admin to send a new one.' };
  }
  if (!data.invited_user_id) return { ok: false, error: 'This invite is missing its account.' };

  return {
    ok: true,
    invite: {
      id: data.id,
      email: data.email,
      display_name: data.display_name,
      invited_user_id: data.invited_user_id,
    },
  };
}

export async function acceptPlatformSalesInvite(input: {
  admin: Admin;
  token: string;
  password: string;
}): Promise<{ ok: true; email: string } | { ok: false; error: string }> {
  if (input.password.trim().length < 10) {
    return { ok: false, error: 'Use a password with at least 10 characters.' };
  }

  const loaded = await loadPlatformSalesInviteByToken(input.admin, input.token);
  if (!loaded.ok) return loaded;

  const { data: userData, error: userError } = await input.admin.auth.admin.getUserById(
    loaded.invite.invited_user_id,
  );
  if (userError || !userData.user) {
    return { ok: false, error: 'This invite is missing its account.' };
  }

  const { error: passwordError } = await input.admin.auth.admin.updateUserById(
    loaded.invite.invited_user_id,
    {
      password: input.password,
      email_confirm: true,
      ban_duration: 'none',
      app_metadata: { ...(userData.user.app_metadata ?? {}), app_role: 'sales' },
    },
  );
  if (passwordError) return { ok: false, error: passwordError.message };

  const { error: profileError } = await input.admin.from('user_profiles').upsert(
    {
      user_id: loaded.invite.invited_user_id,
      app_role: 'sales',
      display_name: loaded.invite.display_name,
    },
    { onConflict: 'user_id' },
  );
  if (profileError) return { ok: false, error: profileError.message };

  const { data: consumed, error: consumeError } = await input.admin
    .from('platform_sales_invites')
    .update({
      accepted_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', loaded.invite.id)
    .is('accepted_at', null)
    .is('revoked_at', null)
    .select('id')
    .maybeSingle();

  if (consumeError || !consumed) {
    return { ok: false, error: 'That invite was already accepted.' };
  }

  return { ok: true, email: loaded.invite.email };
}
