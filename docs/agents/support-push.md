# Closed-tab support push

Owners, admins, platform admins, and customer-portal users can turn on a browser notification for a support message that arrives while the portal tab is closed.

Migration `0159_support_push_subscriptions.sql` created the table. Customer rows need `0169_customer_portal_support_push.sql`. Neither file is applied from an agent. Until the matching file is applied, the toggle says a database update is required and message sends still succeed.

## Who can subscribe

| Host                       | Who                         | Alert                                                                                                     |
| -------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------- |
| `<slug>.<apex>`            | Active owner or admin       | A customer message opens `/messages?thread=<id>`. A platform reply opens `/settings/support?ticket=<id>`. |
| `admin.<apex>`             | `super_admin` or `admin`    | A workspace ticket message opens `/support?ticket=<id>`.                                                  |
| `my.<apex>` or white-label | Signed-in customer identity | A staff reply opens `/messages/<id>`.                                                                     |

Employees, viewers, and sales cannot store a row. A customer subscription uses audience `customer_portal`. On `my.<apex>` the row has a null `tenant_id`. On a white-label customer host the row stores that workspace id, and insert requires a link to that workspace. The signed-in user id comes from the session. The request body cannot choose another user or workspace. RLS is forced. Select shows a user only their own row, including after a demotion, because Postgres also applies that policy to a delete that filters on columns. Insert and update stay limited to an active owner, admin, platform admin, or customer identity. Delete of their own row stays allowed after a demotion so the browser can turn alerts off. `search_path` on `enforce_support_push_subscription_scope`, `auth_has_customer_portal_identity`, and `auth_customer_linked_to_tenant` is `public`.

The save uses the service role after that check, because the cookie client often has no JWT for `auth.uid()`. The trigger still rejects a row whose audience and workspace do not match.

## Send path

A new customer message, a workspace ticket message, a platform reply, and a staff reply on a customer thread call `dispatchSupportPushAlert`. The message is already saved. Push failure, a missing table, missing VAPID keys, and `OUTBOUND_SUPPRESSED` return without throwing. The push client is not built in those skip cases.

A staff reply loads only that customer's `customer_portal` rows. A shared-host row (`tenant_id` null) is included. A white-label row is included only when its `tenant_id` matches the thread. The send reuses `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT`.

A push service response of 404 or 410 deletes that subscription. Other send errors leave the row. Before a send, each workspace subscription is checked against an active owner or admin membership, each platform subscription is checked against Auth `app_metadata.app_role`, and each customer subscription is checked against `customer_identities.auth_user_id`. A row that no longer qualifies is deleted and is not sent. `user_metadata` is not read.

The service worker is `public/support-push-sw.js`. It loads `public/field-schedule-sw.js` so the offline field schedule can share this registration instead of replacing it. `notificationclick` focuses an open tab on that host and navigates to the thread. The path has to be one of the routes above, including `/messages/<id>` for the customer portal. The same check lives in `lib/messaging/supportPushPaths.ts`.

## Environment

Generate a VAPID key pair outside the repo. Do not commit it and do not put it in Vercel from an agent. All three must be set or the toggle says alerts are off in this environment.

| Name                | Value                                                                    |
| ------------------- | ------------------------------------------------------------------------ |
| `VAPID_PUBLIC_KEY`  | URL-safe base64 public key. Returned only to an eligible signed-in user. |
| `VAPID_PRIVATE_KEY` | Matching private key. Server only.                                       |
| `VAPID_SUBJECT`     | `mailto:` address or `https://` URL.                                     |

None of these use a `NEXT_PUBLIC_` prefix. `OUTBOUND_SUPPRESSED=1` on hosted dev skips the send the same way email does.
