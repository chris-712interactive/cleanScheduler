# Cleaner pay, visit summary, review controls

Migration `0148_cleaner_pay_visit_summary_review_controls.sql` is not applied from an agent. Until it is applied, operations settings and customer saves fall back to the previous columns, proof-photo inserts omit the new columns, and review requests keep the old send-on-completion path (no cooldown). The cleaner pay report and the summary email need the migration.

## Cleaner pay

Gate: `payrollExports` (Business and Pro), same as the payroll export report. Catalog slug `cleaner-pay`.

- `tenant_member_pay_profiles` — one row per member. Owners and admins read and write. A member can read their own row. RLS uses `is_tenant_office_member` and `has_tenant_membership`.
- `tenant_visit_tips` — optional tip on `completeVisitWithPaymentAction` (`tip_dollars`). Amount is whole cents, from zero through $10,000 (`lib/visits/visitTip.ts`). A blank field stores nothing. The tip is not added to the invoice or the collected amount. RLS: owners and admins read every tip in the workspace. A member reads a tip they collected or a tip on a visit they are assigned to (`can_read_own_visit_tip`, security definer, because `authenticated` cannot read assignee rows). Viewers read none.
- `tenant_pay_periods` — open, approved, or paid. Approve stores a JSON snapshot of every cleaner, so field employees and viewers read no period rows. Approved and paid periods are read-only. The guard rejects date, snapshot, and tenant changes, rejects insert of `paid`, rejects reopening, and a delete trigger rejects removing an approved or paid row. Mark paid only from approved.
- Hours: a positive `completed_at - checked_in_at`. A missing timestamp, or a zero-length pair (office completion stamps both to the same instant), uses `ends_at - starts_at` and the line is estimated.
- Split: assignees ordered by `created_at`, then `user_id`. The first assignee gets leftover cents (`splitWholeCents`). Hourly pay uses that person’s rate on their share of the duration. Per-job and commission use the profile pay type. `computeEmployeeCompensationTotals` is added on top (rules already split inside that helper with `Math.round`, which can differ by a cent from leftover-to-first).
- The report is not cached in `report_runs`, so approve and mark paid show up on the next load.
- UI: Reports → Payroll & labor → Cleaner pay. Pay profile on the team member page.

## Visit summary

`email_notify_visit_summary` defaults off. `lib/email/visitSummaryEmail.ts` sends on completion for a service visit when `visitChecklists` is on. Dedupe kind `visit_summary`. Photos are linked only when `proofOfServicePortalShare` is on. A suppressed send does not write the log. Per-client and per-property checklist lists are `0150_checklist_overrides.sql` (`docs/agents/checklist-overrides.md`). The summary email still sends the snapshotted done items.

## Review requests

`review_request_delay_hours` default 0 keeps the completion send. Above 0, completion does not send; `app/api/cron/review-requests` runs hourly (`0 * * * *`) and looks back 14 days after the delay. `review_request_min_days_between` default 30 skips a customer who already received a request in that window. `review_requests_opt_out` on the customer profile always skips. The once-per-visit log remains. No SMS.
