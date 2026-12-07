# Cancellation alerts and at-risk visits

Cancelling a visit tells the customer, the assigned cleaners, and the office.

- The customer gets the existing cancellation email (or the one-date series email when the office deletes one date on a series).
- Each assigned cleaner gets the existing cleaner schedule email that says the visit was cancelled.
- Owners and admins get an email, and the schedule shows an in-app notice they can read when they next open it. The assigned cleaner sees their own notice.
- The office delete button, a visit saved as cancelled, and declining an instant booking that already has a visit all use this path. There is no customer-portal button that cancels a visit.

A failed card hold does not cancel the visit. No code path was cancelling a visit when an authorization failed. The visit stays scheduled and is marked at risk (payment failed). It stays on the schedule and on Today’s overview. The office is emailed and gets an in-app notice so they can retry the payment, contact the client, or cancel.

Apply `supabase/migrations/0144_visit_risk_and_cancel_alerts.sql` by hand before these notices are stored.
