# Platform staff MFA and sales invites

`requireMfaForPlatformAdmin` is enforced from `requirePortalAccess('admin')` and `requirePlatformAdmin`. Super admin, admin, and sales need a verified TOTP factor and AAL2. The one-time auth handoff still copies `mfaVerified` onto `user_authenticator_sessions`, and `getMfaStatus` treats that marker as verified this session.

## Page vs action

Admin layout uses the browser path and page mode. Unenrolled staff can open `/settings` to enroll and sign out. Enrolled staff without AAL2 are sent to `/sign-in/mfa?next=<path>`, including `/settings`. Other pages redirect: unenrolled to `/settings?mfa=required`. Server actions and admin API routes use action mode and always require AAL2. `/sign-in/mfa` and `/complete-sales-invite` stay public marketing paths so those redirects do not loop.

Passkey registration on admin Settings and `/api/messaging/push` on the admin host use the same AAL2 check. Tenant MFA policy is unchanged.

## Sales invites

Migration `0193_platform_sales_invites.sql` stores pending invites with a SHA-256 token hash. Apply it by hand. Until it is applied, invite writes fail closed.

The invite creates a banned Auth user with no staff role, even when `OUTBOUND_SUPPRESSED=1`. Any existing Auth email is refused. Sales `app_role` is granted only in `acceptPlatformSalesInvite` after the token is validated. The accept link keeps the raw token in the URL fragment, not the query string. The raw link is returned only to the inviting super_admin or admin and is not written to logs or the audit payload. When outbound is live, Resend sends the email and the UI confirms the address. Name and email stay on the form after an error. Revoke deletes or bans a never-accepted invitee even if they signed in.

Local-stack admin and sales sign-in enrolls TOTP on first use and stores the secret under `.local-stack/` for later challenges. `supabase/config.toml` enables TOTP enroll and verify for that disposable stack. Local-stack has no Resend key, so a successful invite returns the fragment link instead of sending mail. There is no MFA skip flag.
