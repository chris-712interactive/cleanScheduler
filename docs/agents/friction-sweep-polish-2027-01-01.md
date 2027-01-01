# Friction sweep polish, Jan 1 2027

UI polish and small hardening after the blocker sweep. No migration.

## Job, schedule, and dashboard

Complaints sit below the job card. The complete-job dialog keeps proof photos on the last step. Field staff see today's jobs before alerts and miles. Week view marks today and scrolls that column into view. The owner dashboard lists open leads and one next action from the today queue.

## Customers, invoices, and public pages

The customer page has Create quote and Schedule. Saving a new customer opens that customer. Local-stack and hosted-dev isolated checks wait for `/customers/<id>` after Add customer. Invoice lists show due date, recipient email, and a status filter. Open invoices can send a reminder with the existing invoice email. Unpublished `/site` shows phone or email when those are on file. `/join` explains the portal account.

## Admin and hardening

Admin tenant users are paged. Auth lookups use `listUsers` and fall back to `getUserById` only for misses. Granted-label `.in()` lookups are chunked, ordered, and fail closed. Overdue trials and the audit workspace dropdown are bounded. A founding-offers read failure hides MRR. Pipeline "mine" applies to the granted review list. Audit workspace filter covers support sessions and rejects non-UUID input. Tenant detail times use the workspace timezone.

Visit completion claims the visit with `status = scheduled` before billing, and releases that claim if billing fails. Office-started threads refuse a matching subject for the same customer within two minutes. Portal invite email reuses a token created in the last two minutes. The customer messages list pages at 20.

Bank connection, integrations, and the campaign list format times in the workspace timezone.
