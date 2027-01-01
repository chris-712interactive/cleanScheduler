# Office staff role

Built-in Office staff (`office-staff`) is seeded for every workspace by `0191_office_staff_role.sql`. Apply that file by hand. Do not apply it from an agent.

## Design

- Base role is `viewer`, so role-only admin checks stay closed and the login uses an office seat.
- Grants: `schedule.view/manage`, `customers.view/manage`, `quotes.view/manage`, `billing.view`, `invoices.manage`, `messages.view/reply`, `team.view`.
- No reports, campaigns, hiring, settings, plan, Connect, bank, or team management.
- Available on every plan, including Starter. Custom roles stay Business+.
- Existing Owner, Admin, Field employee, and Viewer memberships are unchanged.

## Permission split

Customer invoice create, send, and record payment use `invoices.manage`. `billing.manage` still covers those writes for roles that already have it, and stays on payment setup, Connect, refunds, bank links, and the subscription.

Messages reply, close, and reopen use `messages.reply` from the resolved permission set, not the viewer base role.

Leads stay at `/settings/website/leads` and follow `customers.view` / `customers.manage`. Other settings pages still need `settings.view`. `/billing` without `billing.manage` redirects to invoices when the member can view billing and the workspace is open. When the subscription is locked, `/billing` stays the escape path and shows an ask-your-owner pause screen. Locked Billing nav also points at `/billing`. Payment setup and bank connection need `billing.manage`. Campaigns need `campaigns.view`. Referrals need `customers.view`. Quality log writes need `schedule.manage`.

## Database

`0186` still limits quote, invoice, and payment writes to owners and admins. Office staff writes go through the service role after the permission check. RLS smoke: `supabase/tests/rls/office_staff_role.sql`.

The built-in Office staff role cannot be edited. Out of scope: per-person overrides and cleaner Messages access.
