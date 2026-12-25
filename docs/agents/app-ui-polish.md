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
