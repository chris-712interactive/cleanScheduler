# App UI polish

Office customer, billing, integrations, and portal header. No migration.

## Customer checklist preview

`ChecklistOverrideSection` still resolves every active service type with `resolveChecklistLayers`. The preview lists only combinations that resolved to at least one item. Empty combinations sit behind **Show X empty service types** / **Hide empty service types**. When none resolve to items, the preview shows **No checklist items for these service types.** and the same toggle. Editing the override still updates the live preview. Partition helpers live in `app/tenant/customers/checklistPreview.ts`.

## Customer overview

The customer summary no longer prints the raw customer UUID. The **Added** timestamp stays. Forms still post `customer_id`.

## QuickBooks summary

Connected QuickBooks metadata is a labeled definition list: company, company id, environment, income item, taxable code, and non-taxable code. A rejected refresh stays a separate status notice.

## Billing snapshot

The **Online payments** card keeps the uppercase label and the Connect status pill. Extra gap on `.snapshotCardStatus` separates the label from **Card payments not set up** and the other Connect statuses.

## Portal header host

`.tenantBadge` uses `--color-text` at 12px / 600. Light theme is `#00353a` on `#f8fbfb` (about 12.9:1). Dark theme is `#e0f5f3` on `#0f2727` (about 13.8:1). Both clear WCAG AA for that size.

On viewports below `md`, `.brand` and `.brandLabel` use `min-width: 0` and single-line ellipsis so a long workspace slug stays on one line beside the theme toggle and avatar. The right-side controls do not shrink.

The tenant header badge shows the request `Host` (for example `qa-residential.lvh.me:3000` or `acme.dev.cleanscheduler.com`), matching the customer portal. Field-employee phone chrome is in `docs/agents/cleaner-invite-handoff-and-ux.md`.

## Customer detail overflow

Customer cards, contact values, instant-booking labels, and checklist help text wrap with `min-width: 0` and `overflow-wrap`. Long emails use `break-all` on the directory cards and `overflow-wrap: anywhere` on the detail contact card. The instant-booking save button is full width below `sm` and may wrap its label.

## Team list on phones

Below `md`, `/employees` hides the team table and pending-invite table and shows stacked member cards with avatar, name, email, role, status, and Manage. Desktop keeps the existing table.

## Integration actions

QuickBooks `.actions` and API/webhook `.itemActions` stack full width below `sm`, then return to the wrapping row on larger screens.
