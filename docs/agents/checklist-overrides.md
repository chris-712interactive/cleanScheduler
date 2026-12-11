# Client and property checklist overrides

Migration `0150_checklist_overrides.sql` is not applied from an agent. `0149` is reserved for another change and is not in this tree. Until `0150` is applied, the customer checklist section still renders and the save action says the database update is required. Visit checklists keep using the service-type list only. A missing `tenant_checklist_overrides` relation is treated as no override (`PGRST205` / `42P01`).

## Resolution

`resolveChecklistLayers` in `lib/visits/checklistOverrides.ts`:

1. Property override
2. Customer override (`property_id` null)
3. Service-type template (`checklist_items`, or `consultation_checklist_items` on a consultation)

`add` appends and drops a later item whose id or label matches an earlier one. Label match is trimmed and case-insensitive. `replace` drops every layer below it. An empty replace is a real empty list. Each stored layer is at most 20 items. The resolved list is at most 60 so several add layers still fit in `tenant_visit_checklist_state`.

Override item ids are `ovr_` plus a uuid. Saving the same label again keeps that id (`preserveChecklistItemIds`) so `tenant_visit_proof_photos.checklist_item_id` from `0148` still points at the item. Editing the label mints a new id.

## Snapshot

`nextVisitChecklistSnapshot` follows the existing `tenant_visit_checklist_state` row. The first resolve inserts the layered items, including `source` (`service`, `customer`, or `property`). A later edit of a template or override does not rewrite that row. A visit with no row yet, including one that resolved to an empty list and therefore has no row, picks up the current layers the next time it is opened. An empty saved row stays empty.

The visit checklist shows a Client or Property tag from `source`. Service items have no tag. Rows saved before this change have no source, so they have no tag.

## Access

RLS on `tenant_checklist_overrides`: owners and admins write (`is_tenant_office_member`). An active member reads a row when a visit exists for that customer, and for that property when the row is property-scoped, because that is who can see the visit. Owners and admins can read with no visit yet. A live support session can read. The app still loads and saves with the service role after the owner/admin check, and still filters `tenant_id`. `user_metadata` is not read.

Gate is `visitChecklists` on every tier. UI: customer detail Checklist card, and a Checklist block on each location. Preview uses the same resolver as the visit.
