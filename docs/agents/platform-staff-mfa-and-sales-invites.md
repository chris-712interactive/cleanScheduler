# Platform staff MFA and sales invites

`requireMfaForPlatformAdmin` is enforced from `requirePortalAccess('admin')` and `requirePlatformAdmin`. Super admin, admin, and sales need a verified TOTP factor and AAL2. The one-time auth handoff still copies `mfaVerified` onto `user_authenticator_sessions`, and `getMfaStatus` treats that marker as verified this session.

## Page vs action

Admin layout uses the browser path and page mode. Unenrolled or unverified staff can open `/settings` to enroll, manage the session, and sign out. Other pages redirect: unenrolled to `/settings?mfa=required`, enrolled without AAL2 to `/sign-in/mfa?next=<path>`. Server actions and admin API routes use action mode and always require AAL2. `/sign-in/mfa` and `/complete-sales-invite` stay public marketing paths so those redirects do not loop.

Passkey registration on admin Settings and `/api/messaging/push` on the admin host use the same AAL2 check. Tenant MFA policy is unchanged.

## Sales invites

Migration `0193_platform_sales_invites.sql` stores pending invites with a SHA-256 token hash. Apply it by hand. Until it is applied, invite writes fail closed.

The invite creates the sales Auth user even when `OUTBOUND_SUPPRESSED=1`. The raw link is returned only to the inviting super_admin or admin and is not written to logs or the audit payload. When outbound is live, Resend sends the email and the UI confirms the address. Name and email stay on the form after an error. An address that already has an account is rejected with a clear message.

Local-stack admin and sales sign-in enrolls TOTP on first use and stores the secret under `.local-stack/` for later challenges. `supabase/config.toml` enables TOTP enroll and verify for that disposable stack. There is no MFA skip flag.
