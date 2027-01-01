# Customer portal visits and requests

Customers see upcoming and past visits on `/visits`, send cleaning, change, and cancel requests, and see an accepted quote that is not scheduled yet on the dashboard.

## Schema

Migration `0192_customer_portal_requests.sql` adds `customer_portal_requests`. Apply it by hand. Do not apply it from an agent.

Kinds: `cleaning`, `profile_change`, `property_change`, `cancel`. Status: `new`, `handled`, `declined`. Forced RLS. Customers select and insert their own rows. Workspace members select their workspace. Authenticated users cannot update or delete. App writes use the service role after `getCustomerPortalContext` checks the linked customer.

Until `0192` is applied, request saves fail closed and visits, quotes, and messages keep working.

RLS smoke: `supabase/tests/rls/customer_portal_requests.sql`.

## Inbox

Each request opens a `customer_support_threads` row with a subject such as `Request: cleaning` or `Request: change phone number`. The first message holds the structured details. The office uses the existing Messages inbox. Cancel requests do not cancel the visit; the office approves.

## Instant booking

When booking mode is `instant`, **Book a cleaning** opens the tenant `/book` page. Hybrid `/book` reads the session on the tenant host, and customer cookies stay on `my.<apex>`. An allowed hybrid customer uses `/visits/book`, which mints the existing cross-host handoff and lands on `/book` as that customer. If the handoff cannot be minted, the portal keeps **Request a cleaning**.

## Dashboard

`acceptedQuotesWaitingToSchedule` shows **Accepted, waiting to be scheduled** when a current accepted quote has no `scheduled` or `completed` visit with that `quote_id`.
