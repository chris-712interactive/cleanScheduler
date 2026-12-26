# Cross-host sign-in handoff

Session cookies stay host-only. A user who finishes password, Google, passkey, or MFA on the marketing apex is sent to `<slug>.<apex>`, `my.<apex>`, or `admin.<apex>` with a one-time token instead of a second sign-in prompt.

## Data

Migration `0176_auth_handoff_tokens.sql`. Do not apply it from an agent.

`auth_handoff_tokens` is separate from `masquerade_handoff_tokens`. Only the SHA-256 hex of 32 random base64url bytes is stored. TTL is 60 seconds. RLS is enabled. `anon` and `authenticated` have no grants. The service role reads and writes.

`mfa_verified` is extra to the URL token. `generateLink({ type: 'magiclink' })` plus `verifyOtp` opens an **aal1** session. TOTP assurance does not survive that hop. After MFA on the source host, redeem writes `user_authenticator_sessions` for the new session id, the same way a passkey handoff writes `user_passkey_sessions`. `getSessionFactors` treats that marker as authenticator-verified. MFA still runs on the apex first. The target host does not skip MFA that never happened, and it does not ask again for a challenge that already succeeded.

## App

`resolvePostLoginDestinationForUser` still returns the final portal URL. `resolvePostLoginRedirectUrl` in `lib/auth/postLoginHandoff.ts` wraps that URL. When the destination origin differs from the sign-in host and is a trusted workspace, `my`, `admin`, or active white-label customer origin, it mints a token, signs out the source session with `{ scope: 'local' }`, and returns `<target>/auth/handoff?handoff=…`. A global sign-out would revoke every other host and device session for that user. Same-host sign-in, `/book` on the tenant host, and `/mcp/authorize` on the apex stay unchanged.

`/auth/handoff` is a public marketing path in `proxy.ts` so every portal host can redeem it while signed out. Redeem compares the token's `target_origin` to the request `Host` header first, matching `proxy.ts`, then `x-forwarded-host`. `request.nextUrl.origin` is only the fallback: local-stack starts Next on `0.0.0.0`, and that bind address is not the browser host. Cookies are written with any `domain` attribute removed. The token is stripped from the success and failure redirects. `searchWithoutHandoffParam` still drops `handoff` on every other path. Mint and redeem delete expired `auth_handoff_tokens` rows.

Password, Google callback, passkey continue, and MFA all go through that wrapper. After MFA the browser loads `/auth/continue` so the server can mint the handoff.

Employee invite acceptance on `/complete-employee-invite` uses the same mint-and-redeem path after the invited account is created or linked. That hop is what replaces a prior owner or admin session on the tenant host. Sign-in with `next=/complete-employee-invite` stays on the apex so the invite page can finish the link. The accept action always `redirect()`s to the handoff URL; returning a client `redirectTo` let the used-invite page replace the form before navigation. Details: `docs/agents/cleaner-invite-handoff-and-ux.md`.

## Pitfalls

- Apply `0176` by hand. Until then, minting fails and post-login falls back to the old cross-host URL, which still asks the user to sign in again.
- Do not widen the auth cookie domain.
- Do not reuse `masquerade_handoff_tokens` or relax support consent.
- Do not trust `user_metadata` when choosing the destination or the handoff user.
- A magic-link session is aal1. Without `user_authenticator_sessions`, a TOTP user would be challenged again on the workspace.
- Do not redeem against `request.nextUrl.origin` when the process is bound to `0.0.0.0`. Use the Host header.
- Handoff cleanup must call `signOut({ scope: 'local' })`. The Auth default is `global`.
