'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { sanitizeAuthenticationNext } from '@/lib/auth/allowedRedirectOrigin';
import { needsMfaChallenge } from '@/lib/auth/mfa';
import {
  mcpAuthorizeDocumentReturn,
  postLoginUsesDocumentNavigation,
} from '@/lib/auth/postLoginNavigation';
import { resolvePostLoginRedirectUrl } from '@/lib/auth/postLoginHandoff';
import { signOutLocalSession } from '@/lib/auth/signOutLocal';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';
import { parseAllowedAuthRedirectOrigin } from '@/lib/auth/whiteLabelRedirectOrigin';
import { createClient } from '@/lib/supabase/server';

export interface SignInState {
  error?: string;
  success?: string;
  /** Absolute URL loaded with a document navigation, not the client router. */
  redirectTo?: string;
}

function getOriginFromHeaders(h: Headers): string {
  const forwardedProto = h.get('x-forwarded-proto');
  const host = h.get('x-forwarded-host') ?? h.get('host');
  const protocol = forwardedProto ?? 'http';

  if (!host) {
    return 'http://lvh.me:3000';
  }

  return `${protocol}://${host}`;
}

async function resolveRedirectOrigin(formData: FormData): Promise<string> {
  const h = await headers();
  const headerOrigin = getOriginFromHeaders(h);
  const clientOrigin = await parseAllowedAuthRedirectOrigin(
    String(formData.get('return_origin') ?? ''),
  );
  if (clientOrigin) return clientOrigin;

  const headerAllowed = await parseAllowedAuthRedirectOrigin(headerOrigin);
  return headerAllowed ?? headerOrigin;
}

function normalizeNextFromForm(formData: FormData): string {
  return sanitizeAuthenticationNext(String(formData.get('next') ?? '/'));
}

export async function signInWithPassword(
  _prevState: SignInState,
  formData: FormData,
): Promise<SignInState> {
  const email = String(formData.get('email') ?? '')
    .trim()
    .toLowerCase();
  const password = String(formData.get('password') ?? '');
  const nextPath = normalizeNextFromForm(formData);

  if (!email || !password) {
    return { error: 'Email and password are required.' };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    return { error: error.message };
  }

  if (await needsMfaChallenge()) {
    redirect(`/sign-in/mfa?next=${encodeURIComponent(nextPath)}`);
  }

  const h = await headers();
  const currentOrigin = getOriginFromHeaders(h);
  const user = data.user;
  if (!user) {
    redirect(nextPath);
  }

  const redirectUrl = await resolvePostLoginRedirectUrl({
    user,
    nextPath,
    currentOrigin,
    signOutSourceSession: async () => {
      await signOutLocalSession(supabase.auth);
    },
  });
  // A server-action redirect() is a client navigation when JavaScript submitted
  // the form. On the admin host that reuses the marketing homepage for `/`.
  // The MCP consent screen has the same problem: the client push does not see
  // the session cookie that this response just set, so it sends the browser
  // back to sign-in. A document load sends the cookie on the first request.
  // A cross-host handoff URL must also be a document load so the browser
  // leaves this host. A no-JS submit still gets the HTTP redirect.
  const flightResponse = h.get('accept')?.includes('text/x-component') ?? false;
  const documentReturn =
    postLoginUsesDocumentNavigation(redirectUrl) ||
    mcpAuthorizeDocumentReturn(redirectUrl, getPublicOrigin(null));
  if (flightResponse && documentReturn) {
    return { redirectTo: redirectUrl };
  }
  redirect(redirectUrl);
}

export async function signInWithGoogle(formData: FormData): Promise<void> {
  const nextPath = normalizeNextFromForm(formData);
  const origin = await resolveRedirectOrigin(formData);
  const redirectTo = `${origin}/auth/callback?next=${encodeURIComponent(nextPath)}`;

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      queryParams: {
        prompt: 'select_account',
      },
    },
  });

  if (error) {
    redirect(
      `/sign-in?next=${encodeURIComponent(nextPath)}&error=${encodeURIComponent(error.message)}`,
    );
  }

  if (data.url) {
    redirect(data.url);
  }

  redirect(
    `/sign-in?next=${encodeURIComponent(nextPath)}&error=${encodeURIComponent('Google sign-in failed.')}`,
  );
}
