'use server';

import { redirect } from 'next/navigation';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import { requireAuth } from '@/lib/auth/session';
import { signOutLocalSession } from '@/lib/auth/signOutLocal';
import { clearedMasqueradeAppMetadata } from '@/lib/auth/masqueradeSession';
import { masqueradeAdminReturnPath, masqueradeAdminReturnUrl } from '@/lib/admin/masqueradeExit';
import { supportConsentGrantIsLive, supportSchemaMissing } from '@/lib/auth/supportConsent';
import { insertMasqueradeSessionAction } from '@/lib/audit/recordMasqueradeAction';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';
import { headers } from 'next/headers';
import {
  MASQUERADE_HANDOFF_TTL_MS,
  createMasqueradeHandoffToken,
  hashMasqueradeHandoffToken,
  masqueradeHandoffRedirect,
} from '@/lib/auth/masqueradeHandoff';

export async function startMasqueradeAction(formData: FormData): Promise<void> {
  const tenantSlug = String(formData.get('tenant_slug') ?? '').trim();
  const tenantId = String(formData.get('tenant_id') ?? '').trim();
  const admin = createAdminClient();
  const auth = await requireAuth('/tenants');

  if (!tenantSlug || !tenantId) {
    redirect('/tenants');
  }

  const role = auth.claims.appRole;
  if (role !== 'super_admin' && role !== 'admin') {
    redirect('/access-denied?reason=forbidden');
  }

  const { data: tenant, error: tErr } = await admin
    .from('tenants')
    .select('id, slug')
    .eq('id', tenantId)
    .maybeSingle();
  if (tErr || !tenant || tenant.slug !== tenantSlug) {
    redirect('/tenants');
  }

  const nowMs = Date.now();
  const { data: grant, error: grantErr } = await admin
    .from('tenant_support_access_grants')
    .select('id, tenant_id, expires_at, revoked_at')
    .eq('tenant_id', tenantId)
    .is('revoked_at', null)
    .order('granted_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (grantErr) {
    redirect(
      `/tenants/${tenantSlug}?error=${supportSchemaMissing(grantErr) ? 'consent_unavailable' : 'masquerade_session'}`,
    );
  }
  if (!grant || !supportConsentGrantIsLive(grant, { tenantId, nowMs })) {
    redirect(`/tenants/${tenantSlug}?error=consent_required`);
  }

  const endedAt = new Date().toISOString();
  const { error: closeErr } = await admin
    .from('masquerade_sessions')
    .update({ ended_at: endedAt })
    .eq('admin_user_id', auth.user.id)
    .is('ended_at', null);
  if (closeErr) {
    redirect(`/tenants/${tenantSlug}?error=masquerade_session`);
  }

  const { data: insertedSession, error: sessionErr } = await admin
    .from('masquerade_sessions')
    .insert({
      admin_user_id: auth.user.id,
      target_tenant_id: tenantId,
      consent_grant_id: grant.id,
    })
    .select('id')
    .single();
  if (sessionErr || !insertedSession) {
    redirect(`/tenants/${tenantSlug}?error=masquerade_session`);
  }

  const { data: userRes, error: uErr } = await admin.auth.admin.getUserById(auth.user.id);
  if (uErr || !userRes.user) {
    redirect(`/tenants/${tenantSlug}?error=masquerade_user`);
  }

  const { error: upErr } = await admin.auth.admin.updateUserById(auth.user.id, {
    app_metadata: {
      masquerade_target_tenant_id: tenantId,
      current_tenant_id: tenantId,
    },
  });

  if (upErr) {
    redirect(`/tenants/${tenantSlug}?error=masquerade_update`);
  }

  const handoffToken = createMasqueradeHandoffToken();
  const { error: handoffErr } = await admin.from('masquerade_handoff_tokens').insert({
    token_hash: hashMasqueradeHandoffToken(handoffToken),
    admin_user_id: auth.user.id,
    target_tenant_id: tenantId,
    masquerade_session_id: insertedSession.id,
    expires_at: new Date(Date.now() + MASQUERADE_HANDOFF_TTL_MS).toISOString(),
  });
  if (handoffErr) {
    redirect(`/tenants/${tenantSlug}?error=masquerade_handoff`);
  }

  await admin.from('audit_log_entries').insert({
    actor_user_id: auth.user.id,
    action: 'masquerade.start',
    target_tenant_id: tenantId,
    masquerade_session_id: insertedSession.id,
    payload: { tenant_slug: tenantSlug, consent_grant_id: grant.id },
  });
  await insertMasqueradeSessionAction(admin, {
    tenantId,
    sessionId: insertedSession.id,
    actorUserId: auth.user.id,
    action: 'session.start',
    detail: 'Support started a session.',
  });

  redirect(masqueradeHandoffRedirect(getPublicOrigin(tenantSlug), handoffToken));
}

export async function endMasqueradeAction(
  prev: { error?: string },
  formData: FormData,
): Promise<{ error?: string }> {
  // useActionState always passes the previous state and the form payload.
  void prev;
  void formData;
  const admin = createAdminClient();
  const auth = await requireAuth('/');

  const role = auth.claims.appRole;
  if (role !== 'super_admin' && role !== 'admin') {
    redirect('/access-denied?reason=forbidden');
  }

  const targetTenantId = auth.claims.masqueradeTargetTenantId;
  let tenantSlug: string | null = null;
  if (targetTenantId) {
    const { data: tenantRow } = await admin
      .from('tenants')
      .select('slug')
      .eq('id', targetTenantId)
      .maybeSingle();
    tenantSlug = tenantRow?.slug ?? null;
  }

  const { data: closedSessions, error: closeErr } = await admin
    .from('masquerade_sessions')
    .update({ ended_at: new Date().toISOString() })
    .eq('admin_user_id', auth.user.id)
    .is('ended_at', null)
    .select('id, target_tenant_id');
  if (closeErr) {
    return { error: 'Support mode could not be closed. Try again.' };
  }

  const closedSession = closedSessions?.[0] ?? null;
  if (!tenantSlug && closedSession?.target_tenant_id) {
    const { data: tenantRow } = await admin
      .from('tenants')
      .select('slug')
      .eq('id', closedSession.target_tenant_id)
      .maybeSingle();
    tenantSlug = tenantRow?.slug ?? null;
  }
  const adminReturnUrl = masqueradeAdminReturnUrl(getPublicOrigin('admin'), tenantSlug);
  const { error: auditErr } = await admin.from('audit_log_entries').insert({
    actor_user_id: auth.user.id,
    action: 'masquerade.end',
    target_tenant_id: targetTenantId ?? closedSession?.target_tenant_id ?? null,
    masquerade_session_id: closedSession?.id ?? null,
    payload: {},
  });
  for (const closed of closedSessions ?? []) {
    if (!closed.target_tenant_id) continue;
    await insertMasqueradeSessionAction(admin, {
      tenantId: closed.target_tenant_id,
      sessionId: closed.id,
      actorUserId: auth.user.id,
      action: 'session.end',
      detail: 'Support signed out of this workspace.',
    });
  }
  if (auditErr) {
    console.error('[endMasqueradeAction] end audit was not saved');
  }

  const { data: userRes, error: uErr } = await admin.auth.admin.getUserById(auth.user.id);
  if (uErr || !userRes.user) {
    redirect(adminReturnUrl);
  }

  const { error: metaErr } = await admin.auth.admin.updateUserById(auth.user.id, {
    app_metadata: clearedMasqueradeAppMetadata(),
  });
  if (metaErr) {
    console.error('[endMasqueradeAction] staff metadata was not cleared');
  }
  if (auditErr || metaErr) {
    return {
      error: 'Support mode was closed, but the end record or staff metadata could not be updated.',
    };
  }

  const h = await headers();
  const portal = h.get('x-portal');
  if (portal === 'tenant') {
    const supabase = await createClient();
    await signOutLocalSession(supabase.auth);
    redirect(adminReturnUrl);
  }
  redirect(masqueradeAdminReturnPath(tenantSlug));
}
