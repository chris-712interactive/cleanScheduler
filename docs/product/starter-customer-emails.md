# Starter customer emails (on-my-way + review request)

Transactional Resend emails available on **all plans** (including Starter). Opt-in via Settings → Operations. SMS parity is not included.

Both messages use the cleaning company’s logo, brand color, and business address. See `docs/product/email-branding.md`.

## On-my-way (`emailOnMyWay`)

- **When:** Crew or office taps **On our way** on a scheduled visit that has not been checked in yet (`notifyCustomerOnOurWayAction`).
- **Not sent:** Check-in does not send this email. Arrival is a separate action.
- **Toggle:** `tenant_operational_settings.email_notify_on_my_way` (default off). The button is hidden when the toggle is off.
- **Sender:** `lib/email/visitOnMyWayEmail.ts` → `maybeSendVisitOnMyWayEmail`.
- **Dedupe:** `tenant_visit_customer_email_log` kind `on_my_way`.

## Review request (`emailReviewRequest`)

- **When:** Service visit marked completed (`completeVisitWithPaymentAction`) when `review_request_delay_hours` is 0. A delay above 0 waits for `app/api/cron/review-requests` (hourly).
- **Skipped:** Consultations; missing customer email; empty `tenants.customer_review_url`; `tenant_customer_profiles.review_requests_opt_out`; a review request to that customer inside `review_request_min_days_between` (default 30).
- **Toggle:** `tenant_operational_settings.email_notify_review_request` (default off).
- **Review URL:** Business settings → Review link (`tenants.customer_review_url`, https only).
- **Sender:** `lib/email/visitReviewRequestEmail.ts` → `maybeSendVisitReviewRequestEmail`.
- **Dedupe:** `tenant_visit_customer_email_log` kind `review_request` (still once per visit).
- **Stars:** When client ratings are on, each score is a link to the public rating page. The review link is printed first and is not hidden based on a rating. See `docs/product/visit-ratings.md`.

## Visit summary (`visitChecklists`)

- **When:** Service visit marked completed and `email_notify_visit_summary` is on (default off).
- **Contents:** Checklist items marked done. Photo links only when the plan has `proofOfServicePortalShare` (Pro). Business, Starter, and trial summaries omit photo links.
- **Sender:** `lib/email/visitSummaryEmail.ts`.
- **Dedupe:** `tenant_visit_customer_email_log` kind `visit_summary`.
- **SMS:** Not sent.
- **Stars and review link:** When client ratings are on, star links are added. If the company has a review URL, that link is included before the stars.

## Migration

`0085_starter_value_pack.sql` — review URL column, ops toggles, dedupe log + enum.
