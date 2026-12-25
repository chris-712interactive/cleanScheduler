# Client and property checklist overrides

Migration `0150_checklist_overrides.sql` is not applied from an agent. `0149` is reserved for another change and is not in this tree. Until `0150` is applied, the customer checklist section still renders and the save action says the database update is required. Visit checklists keep using the service-type list only. A missing `tenant_checklist_overrides` relation is treated as no override (`PGRST205` / `42P01`).

## Resolution

`resolveChecklistLayers` in `lib/visits/checklistOverrides.ts`:

1. Property override
2. Customer override (`property_id` null)
3. Service-type template (`checklist_items`, or `consultation_checklist_items` on a consultation)

`add` appends and drops a later item whose id or label matches an earlier one. Label match is trimmed and case-insensitive. `replace` drops every layer below it. An empty replace is a real empty list. Each stored layer is at most 20 items, and each label is at most 120 characters. The save action rejects a longer list instead of clipping it. The resolved list is at most 60 so several add layers still fit in `tenant_visit_checklist_state`.

A deleted service type clears `service_template_id` on the quote line, so an unopened visit has no service-type tasks. Customer and property layers still apply. An inactive template row still supplies its checklist, because the visit points at that row. Switching the quote line's service type, or the consultation's service type, changes the list only when the visit has no saved snapshot yet. The customer-page preview resolves each active service type's crew checklist. Combinations with no resolved items stay collapsed behind a toggle, or a single empty state when none have items. A consultation visit uses that service type's consultation checklist with the same layers. See `docs/agents/app-ui-polish.md`.

Override item ids are `ovr_` plus a uuid. Saving the same label again keeps that id (`preserveChecklistItemIds`) so `tenant_visit_proof_photos.checklist_item_id` from `0148` still points at the item. Editing the label mints a new id.

## Snapshot

`nextVisitChecklistSnapshot` follows the existing `tenant_visit_checklist_state` row. The first resolve inserts the layered items, including `source` (`service`, `customer`, or `property`). A later edit of a template or override does not rewrite that row. A visit with no row yet, including one that resolved to an empty list and therefore has no row, picks up the current layers the next time it is opened. An empty saved row stays empty.

A failed read of `tenant_checklist_overrides` does not insert that snapshot. The visit shows no checklist for that request and tries again the next time it is opened. A missing table is still treated as no override, so the service-type list is snapshotted. The customer page hides the editor when that read fails, so an empty form cannot delete a list that did not load.

The visit checklist shows a Client or Property tag from `source`. Service items have no tag. Rows saved before this change have no source, so they have no tag.

## Access

RLS on `tenant_checklist_overrides`: owners and admins write (`is_tenant_office_member`). An active member reads a row when a visit exists for that customer, and for that property when the row is property-scoped, because that is who can see the visit. That visit check is `checklist_override_has_visit`, security definer, because `tenant_scheduled_visits` is not granted to `authenticated` in every database and a policy subquery would raise 42501. Owners and admins can read with no visit yet. A live support session can read. The app still loads and saves with the service role after the owner/admin check, and still filters `tenant_id`. `user_metadata` is not read.

Gate is `visitChecklists` on every tier. UI: customer detail Checklist card, and a Checklist block on each location. Preview uses the same resolver as the visit.
