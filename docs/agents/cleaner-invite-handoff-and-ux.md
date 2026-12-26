# Cleaner invite handoff and field UX

Employee invite acceptance on the apex host now uses the same one-time cross-host handoff as password sign-in (`0176_auth_handoff_tokens.sql`). Do not apply that migration from an agent.

## Invite session

`acceptEmployeeInviteAction` and `linkExistingEmployeeInviteAction` mint a handoff for the invited user and send the browser to `<slug>.<apex>/auth/handoff`. Redeeming that token writes a host-only session on the tenant subdomain and replaces any earlier owner or admin session that was already signed in there. Cookies stay host-only. Claims still come from `app_metadata`.

If the apex host is already signed in as a different email, `/complete-employee-invite` says so and asks the visitor to sign out before creating or linking the invited login.

The accept action always `redirect()`s to the handoff URL. Returning `redirectTo` revalidated the used invite page, unmounted the form, and left the browser on the apex. Sign-in that returns to `/complete-employee-invite` stays on the apex so a mismatched session can be shown before linking.

## Field employee chrome

A blocked office route still redirects to `/schedule?employee=me&view=today&access=restricted`. The schedule page now shows a dismissible notice that the page is only for workspace owners and admins.

On a phone, field employees keep the three-item bottom nav and do not get the hamburger drawer. The schedule heading stays visible. Main content padding clears the bottom nav, including the safe area.

Today hides the miles prompt when the day has no jobs and no saved miles. The offline "Saved for offline" line stays compact. Miles uses a readable date and status, styles **Add a stop** as a card, and keeps **Looks right** off until the day has a stop. `#year-file` is on the Year file form, which sits below the day form so the schedule link can scroll to it.

Account copy for field employees uses **Daily limits**, **Longest drive between jobs**, and **Jobs I can take**. The tenant header badge shows the request host. Workspace `/sign-in` does not render the marketing footer, so it does not prefetch apex-only routes that 404 on the tenant host.
