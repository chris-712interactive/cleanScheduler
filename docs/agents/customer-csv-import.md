# Customer CSV import

Owners and admins import a customer file at `/customers/import`. Field employees are redirected by `enforceFieldEmployeeRouteAccess`. Viewers and anyone without `customers.manage` see the page and cannot run it. The server action checks the membership role (`admin` or higher) and `customers.manage` again. The tenant id always comes from that membership. The form only sends the workspace slug.

Writes use `createAdminClient()` after that check, the same way `/customers/new` does (`app/tenant/customers/actions.ts`). The cookie client often has no JWT PostgREST will use, so RLS would hide the rows the office just saved. Every insert and update still filters `tenant_id` from the membership.

The import does not call `ensureCustomerPortalInvite`, and it does not send email or SMS. Opt-in flags stay false. Re-import matches `customers.external_ref`, then email, then phone with last name (phone alone only when the other side has no last name), then name plus street. Skip leaves the existing customer alone. Update fills non-empty contact fields and adds a service address that is not already stored. `imported_at` is set only on create.

Jobber headers come from the Clients export described in `docs/product/tenant-customer-import.md` and checked against a public write-up of a live export (usedeepsel.com/import-jobber-customers/, September 2026). Housecall Pro customer columns are the `customers.xlsx` list in ServiceTitan's guide (help.servicetitan.com/docs/export-your-housecall-pro-data, updated 2026-10-15). Housecall Pro's own help article does not list the headers. A file with `Invoice` and `HCP Id` is a jobs export and is rejected. ZenMaid's help center names `Customer ID`, `First Name`, `Full Name`, `Type`, `Created On`, and `Most Recent Clean`. It does not publish email, phone, or address headers, so those stay on the column mapper unless the file literally has a common header such as `Email`. Launch27 is not a preset.

New properties are geocoded with `savePropertyGeocode` after insert, same as adding a location by hand. A failed lookup does not fail the import. The file cap is 5 MB and 10,000 data rows. The error CSV prefixes cells that start with `=`, `+`, `-`, `@`, tab, or carriage return.

No new migration. `customers.external_ref` and `customers.imported_at` already exist.
