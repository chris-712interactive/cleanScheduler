# Visit checklists

Crew QA checklists and consultation walkthrough checklists on **all plans** (`visitChecklists`).

## How it works

1. **Service visit templates** — Settings → Service types: **Visit checklist** per service-type row (one task per line, max 20). Used for cleaning jobs linked via a quote line’s service template.
2. **Consultation templates** — Same Settings page: **Consultation checklist** per service-type row. Used when booking a consultation with that service type.
3. **Visit state** — When a visit is opened and a template with items resolves, `tenant_visit_checklist_state` is created.
4. **Field UI** — Visit detail shows checkboxes; progress is visible to office. Completing a visit is **not** blocked if items remain unchecked.
5. **Consultation notes** — Schedule and complete forms capture notes. On complete, notes are saved on the visit and merged into the property’s `site_notes` (replace if empty, otherwise append a dated consultation block).
6. **Customer property requests** — The customer portal **Properties** page lists each service location as a closed card (name, type, and town). Opening a card shows the address, the home, the service, what is included, and household notes in separate groups. **Request another location** opens its own form. The request saves the location with `consultation_requested_at` and puts it in the consultation queue for that property. Apply migration **`0110`**.
7. **Consultation details** — The visit page collects the walkthrough answers used to price a quote (service, frequency, square footage, condition, supplies, scope, and residential or commercial space facts). Every answer is optional unless the company checks it under Settings → Operations → Required consultation answers. Checked answers must be saved before the consultation can be marked complete. A custom cadence still needs a description, and a pet count is still required when the home has pets. Square footage, bedrooms, bathrooms, and stories copy onto the service location when they are filled in. After the consultation is marked complete, the office opens a new quote for that customer, and a field employee returns to today’s jobs. That finished consultation is no longer listed as an active job on the employee’s schedule. A new quote starts from the saved answers. On **New quote**, the existing-customer list only includes customers the company imported and customers who have saved that consultation form or whose consultation visit is marked complete.
8. **Today** — Field job cards deep-link to check-in / complete via `?action=`.
9. **Checklist photos** — On the field visit, each item can take a before or after photo with the same capture control as job completion. That requires `proofOfServicePhotos`. The photo row stores `checklist_item_id` and `phase`.
10. **Customer summary** — Settings → Operations can email the done items when the job is completed. Photo links are included only on plans with `proofOfServicePortalShare`. One email per visit (`visit_summary`).
11. **Client and property lists** — On the customer page, owners and admins set a checklist for the client and for each location. **Add extra tasks** appends those lines to the service-type list. **Replace the whole checklist** uses only that list and drops the layers under it. A location replace wins over the client list. Each list is at most 20 tasks, and each task is at most 120 characters. The page previews the resolved crew checklist for service types that have items. Empty service types stay behind **Show X empty service types**. When none have items, the preview says so once. A consultation visit uses that service type's consultation checklist with the same client and location layers. The visit shows a Client or Property tag on items from those layers. The tag stays readable when the task is checked off. Apply migration **`0150`** by hand. See `docs/agents/checklist-overrides.md`.

## Schema

Migration `0086_value_everywhere_pack.sql`:

- `tenant_service_templates.checklist_items` jsonb
- `tenant_visit_checklist_state` (tenant_id + visit_id unique)

Migration `0087_consultation_checklist_and_notes.sql`:

- `tenant_service_templates.consultation_checklist_items` jsonb
- `tenant_scheduled_visits.consultation_service_template_id` (FK to service template)

Migration `0098_consultation_intake.sql`:

- `tenant_scheduled_visits.consultation_intake` jsonb

Migration `0110_customer_property_requests.sql`:

- `tenant_customer_properties.consultation_requested_at` timestamptz

Migration `0099_consultation_required_fields.sql`:

- `tenant_operational_settings.consultation_required_fields` text[] (default empty)

Migration `0150_checklist_overrides.sql`:

- `tenant_checklist_overrides` — one customer row (`property_id` null) and one row per property. `mode` is `add` or `replace`. `items` is `[{id, label}]`.

Migration `0102_customer_imported_at.sql`:

- `customers.imported_at` timestamptz (set on customer-list import; Jobber rows with `external_ref` are backfilled)

## Related

- Guest invoice pay links (Starter / no portal): `docs/product/guest-invoice-pay.md`
- Starter customer emails: `docs/product/starter-customer-emails.md`
