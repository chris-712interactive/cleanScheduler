# Visit ratings

Product copy is `docs/product/visit-ratings.md`.

Migration `0149_visit_ratings.sql` is not applied from an agent. Until it is applied, settings fall back to ratings on and a threshold of 3 in the form snapshot, but the tables are missing so a save returns unavailable and the emails omit star links. The quality report still loads; a missing ratings table is an empty list, not a failed report.

## Token

The email link is `https://<apex>/rate/<token>?stars=N`. The token is 32 random bytes plus an HMAC, signed with `SUPABASE_SERVICE_ROLE_KEY`. Only the SHA-256 hash is stored, with a 30-day expiry. The path does not contain a tenant id or a visit id. A mail scanner that only GETs the link does not consume it. The rating is saved on the POST. The POST claims the token row (`used_at` set where it is still null) before the rating write, so two parallel submits cannot both change the score. A failed save other than `window_closed` clears that claim. A second POST is `reused`. A closed 7-day window still consumes the link. The thanks page sets an httpOnly cookie named `cs_visit_rating` (rating id and expiry, HMAC, no tenant or visit id, no parent domain) so the comment can be saved after the token is used. The cookie is not `Secure` on `localhost`, `127.0.0.1`, or `lvh.me`. A broken percent-encoding in the path is an invalid link, not a 500.

Stars must be the integers 1 through 5. `4.9` and `4abc` are rejected. Comments are trimmed, control characters other than tab and newline are removed, and the text is capped at 2000 characters.

One row per visit. `visitRatingWritePlan` allows an update until 7 days after `created_at`. Consultations are rejected.

## Alerts

A rating at or below `client_rating_low_score_threshold` (default 3) inserts one `tenant_visit_alerts` row with kind `low_rating` and `user_id` null. That row is the dedupe. Owners and admins see it on the schedule banner. The email goes to active owner and admin auth emails plus `tenants.business_email` when that address is set. `sendTransactionalEmail` is not called when outbound mail is suppressed. The alert row is still inserted, so a later edit does not send another email. A later low-score edit refreshes that row's title and body, which is how a comment added on the thanks page reaches the schedule banner.

## Review link

`buildReviewRequestBody` and the visit summary both print `customer_review_url` before any star links. The review-request recipient rules are unchanged. A low score does not hide the public review link.

## Access

`clientVisitRatings` is on for Starter, Business, Pro, and trial. Per-cleaner averages and the low-rating list are on `/reports/quality`, which stays owner and admin on every tier, the same access as the rest of that report. Cleaner averages only count assignees of visits that belong to that workspace, so an invoice visit id from another workspace does not add those cleaners. RLS: office members read every rating; an employee reads a rating only when assigned to the visit; viewers, anon, and other tenants read none. The visit page uses the same rule before its service-role read. Tokens are service role only. Portal and token writes use the service role after the membership or token check. The portal rating list is limited to the signed-in customer's own customer ids.
