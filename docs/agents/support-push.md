# Closed-tab support push

Owners, admins, and platform admins can turn on a browser notification for a support message that arrives while the portal tab is closed. Customers stay on the open-tab notice and on email.

Migration `0159_support_push_subscriptions.sql` is not applied from an agent. It does not depend on `0157` or `0158`. Until it is applied, the toggle says a database update is required and message sends still succeed.

## Who can subscribe

| Host            | Who                      | Alert                                                                                                     |
| --------------- | ------------------------ | --------------------------------------------------------------------------------------------------------- |
| `<slug>.<apex>` | Active owner or admin    | A customer message opens `/messages?thread=<id>`. A platform reply opens `/settings/support?ticket=<id>`. |
| `admin.<apex>`  | `super_admin` or `admin` | A workspace ticket message opens `/support?ticket=<id>`.                                                  |

Employees, viewers, customers, and sales cannot store a row. The signed-in user id comes from the session. The request body cannot choose another user or workspace. RLS is forced. Select shows a user only their own row, including after a demotion, because Postgres also applies that policy to a delete that filters on columns. Insert and update stay limited to an active owner, admin, or platform admin. Delete of their own row stays allowed after a demotion so the browser can turn alerts off. `search_path` on `enforce_support_push_subscription_scope` is `public`.

The save uses the service role after that check, because the cookie client often has no JWT for `auth.uid()`. The trigger still rejects a row whose audience and workspace do not match.

## Send path

A new customer message, a workspace ticket message, and a platform reply call `dispatchSupportPushAlert`. The message is already saved. Push failure, a missing table, missing VAPID keys, and `OUTBOUND_SUPPRESSED` return without throwing. The push client is not built in those skip cases.

A push service response of 404 or 410 deletes that subscription. Other send errors leave the row. Before a send, each workspace subscription is checked against an active owner or admin membership, and each platform subscription is checked against Auth `app_metadata.app_role`. A row that no longer qualifies is deleted and is not sent. `user_metadata` is not read.

The service worker is `public/support-push-sw.js`. It loads `public/field-schedule-sw.js` so the offline field schedule can share this registration instead of replacing it. `notificationclick` focuses an open tab on that host and navigates to the thread. The path has to be one of the three routes above. The same check lives in `lib/messaging/supportPushPaths.ts`.

## Environment

Generate a VAPID key pair outside the repo. Do not commit it and do not put it in Vercel from an agent. All three must be set or the toggle says alerts are off in this environment.

| Name                | Value                                                                        |
| ------------------- | ---------------------------------------------------------------------------- |
| `VAPID_PUBLIC_KEY`  | URL-safe base64 public key. Returned only to an eligible signed-in operator. |
| `VAPID_PRIVATE_KEY` | Matching private key. Server only.                                           |
| `VAPID_SUBJECT`     | `mailto:` address or `https://` URL.                                         |

None of these use a `NEXT_PUBLIC_` prefix. `OUTBOUND_SUPPRESSED=1` on hosted dev skips the send the same way email does.
