# Platform admin tenant health

**Status:** Implemented  
**Audience:** Platform admins on `admin.<apex>`  
**Related:** [founder-accounting.md](./founder-accounting.md), [platform-sales-pipeline.md](./platform-sales-pipeline.md), [support-masquerade.md](./support-masquerade.md)

## Purpose

Give the founder a clear view of each workspace: who uses it, what happened recently, which trials are overdue, and revenue numbers that count only real paying Stripe subscriptions.

## Surfaces

| Surface               | What it shows                                                                                                                                                                                         |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/` founder dashboard | MRR and paying count from active Stripe subscriptions. Separate trial and admin-grant counts. A **Trials past end date** list. Status is not changed from that list.                                  |
| `/tenants`            | Admin-granted plans show **Free (admin grant)** instead of the list price.                                                                                                                            |
| `/tenants/[slug]`     | Users (name, email, role, active, last sign-in) and the last 20 audit and support actions. Granted plans show **Free (admin grant)**.                                                                 |
| `/pipeline`           | Admin-granted workspaces show **Granted**, not **On trial**. Existing grants still stored as On trial are listed for review. The stored stage is not rewritten.                                       |
| `/audit`              | Readable action labels, person and workspace names, folded details, and a workspace filter. Support sessions show **Open** only while the one-hour clock and consent are live; otherwise **Expired**. |
| `/accounting`         | The same MRR rule as the dashboard.                                                                                                                                                                   |

## MRR

Count a row only when status is `active`, `admin_granted_at` is empty, a Stripe subscription id is present, and the workspace is not inside an unpaid or still-open founding offer. Trials, including expired ones still marked `trialing`, stay out.

## Out of scope

Trial expiry and purge behavior, deleting or suspending workspaces, support access rules, and sales outreach.
