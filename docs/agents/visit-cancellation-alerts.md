# Cancellation alerts and payment risk

Product copy is `docs/product/visit-cancellation-alerts.md`.

## Decisions

- No path cancelled a visit because a card hold or authorization failed. `authorizeUpcomingQuoteHolds` counted an error and left the visit scheduled. Approving a booking that needs a fresh hold did the same when `createManualAuthorization` failed. Both now call `markVisitPaymentFailed`. The visit status stays `scheduled`. `schedule_risk` becomes `payment_failed`. A second failure does not send another office email.
- Declining a booking still cancels the visit on purpose. That is an office decision, not a failed hold. It now notifies the customer, cleaners, and office.
- Customer email reuses `notifyCustomerOfficeVisitCancelled`. Cleaner email reuses `queueCleanerScheduleNotice` with status `cancelled`. Office email uses `sendTransactionalEmail` and the owner/admin membership list, then onboarding emails if those logins have no address. Do not read `user_metadata`.
- In-app notices are `tenant_visit_alerts` (migration `0144`). `user_id` null is the office. A set `user_id` is that cleaner. `can_read_visit_alert` is security definer so the policy can see membership role without granting `SELECT` on `tenant_memberships`. Authenticated cannot insert. Service role writes after the action is authorized.
- The schedule and dashboard tolerate a database that does not have `0144` yet: a missing column or table logs and shows nothing.
- Delete already emailed the customer and the cleaner. It now also emails the office and writes the in-app notice, and does not send the customer or cleaner a second time.
