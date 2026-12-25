import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { requestAuthHandoffOrigin, sanitizeAuthHandoffNextPath } from '@/lib/auth/authHandoff';
import { redeemStoredAuthHandoff } from '@/lib/auth/authHandoffStore';
import { sessionIdFromAccessToken } from '@/lib/auth/accessTokenAmr';
import { publicEnv } from '@/lib/env';
import { signOutLocalSession } from '@/lib/auth/signOutLocal';
import { createAdminClient } from '@/lib/supabase/server';

type CookieToSet = { name: string; value: string; options?: CookieOptions };

function hostOnlyCookie(options?: CookieOptions): CookieOptions | undefined {
  if (!options) return options;
  const rest = { ...options };
  delete rest.domain;
  return rest;
}

function signInRedirect(origin: string, nextPath: string): URL {
  const url = new URL('/sign-in', origin);
  url.searchParams.delete('handoff');
  const safeNext = sanitizeAuthHandoffNextPath(nextPath);
  if (safeNext && safeNext !== '/') {
    url.searchParams.set('next', safeNext);
  }
  return url;
}

/**
 * Redeems a one-time sign-in handoff on the target host and starts a host-only
 * session there. The token is read once and is not copied onto the redirect.
 */
export async function GET(request: NextRequest) {
  const origin = requestAuthHandoffOrigin({
    hostHeader: request.headers.get('host'),
    forwardedHost: request.headers.get('x-forwarded-host'),
    forwardedProto: request.headers.get('x-forwarded-proto'),
    fallbackOrigin: request.nextUrl.origin,
  });
  const token = request.nextUrl.searchParams.get('handoff') ?? '';
  const requestedNext = request.nextUrl.searchParams.get('next') ?? '/';
  const cookiesToSet: CookieToSet[] = [];

  const finish = (path: string, attachCookies: boolean) => {
    const url = new URL(path, origin);
    url.searchParams.delete('handoff');
    const response = NextResponse.redirect(url);
    if (attachCookies) {
      cookiesToSet.forEach(({ name, value, options }) => {
        response.cookies.set(name, value, hostOnlyCookie(options));
      });
    }
    return response;
  };

  const fail = (nextPath = requestedNext) =>
    NextResponse.redirect(signInRedirect(origin, nextPath));

  const admin = createAdminClient();
  const supabase = createServerClient(
    publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    publicEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(nextCookies: CookieToSet[]) {
          nextCookies.forEach(({ name, value, options }) => {
            request.cookies.set(name, value);
            cookiesToSet.push({ name, value, options: hostOnlyCookie(options) });
          });
        },
      },
    },
  );

  const result = await redeemStoredAuthHandoff({
    token,
    expectedOrigin: origin,
    establishSession: async ({ email, userId, usedPasskey, mfaVerified }) => {
      const { data, error } = await admin.auth.admin.generateLink({
        type: 'magiclink',
        email,
      });
      const tokenHash = data?.properties?.hashed_token;
      if (error || !tokenHash) return false;
      const { data: sessionData, error: verifyError } = await supabase.auth.verifyOtp({
        token_hash: tokenHash,
        type: 'magiclink',
      });
      if (verifyError || !sessionData.session) return false;

      const sessionId = sessionIdFromAccessToken(sessionData.session.access_token);
      if (!sessionId) {
        await signOutLocalSession(supabase.auth);
        return false;
      }

      if (usedPasskey) {
        const { error: markerError } = await admin.from('user_passkey_sessions').insert({
          session_id: sessionId,
          user_id: userId,
        });
        if (markerError) {
          await signOutLocalSession(supabase.auth);
          return false;
        }
      }

      if (mfaVerified) {
        const { error: markerError } = await admin.from('user_authenticator_sessions').insert({
          session_id: sessionId,
          user_id: userId,
        });
        if (markerError) {
          await signOutLocalSession(supabase.auth);
          return false;
        }
      }

      return true;
    },
  });

  if (!result.ok) return fail('/');
  return finish(result.nextPath || '/', true);
}
