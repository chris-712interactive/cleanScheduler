# Job notes, customer notes, job types, and community name

## Job notes

Office owners and admins set **job notes** when scheduling a visit and when editing a scheduled visit. Assigned field employees see those notes on the day card (a short note under the address) and on the job, grouped with crew notes and location notes under **Notes**. Office-only customer notes are not included. The day card and the job page lead with directions and check-in; notes stay visible without replacing those actions. The field job page does not show the customer email, crew list, billing preference, or quote link.

## Customer notes

| Field        | Stored on                                 | Who sees it                                      |
| ------------ | ----------------------------------------- | ------------------------------------------------ |
| Office notes | `tenant_customer_profiles.internal_notes` | Office, on the customer record                   |
| Crew notes   | `tenant_customer_profiles.field_notes`    | Office and field employees, including on the job |

## Job types

Settings → **Job types** (`/settings/services`) is the catalog used when scheduling a job. Every plan includes the built-in types (durations, minimum crew, and checklists are editable). Each job type lists its property types. A closed row shows the visit length, minimum crew, schedule role, and saved price when one exists. Opening the row edits those fields and the visit and consultation checklists, and shows the imported description when present. Schedule role is Initial visit, Recurring visit, or Standard, saved on that property type. Standard means the job is not treated as a first visit or an ongoing cadence. **Pro** can add custom job type names (`customServiceTypes`). Choosing a type on a new appointment fills the job title; the title can still be edited for that visit. Choosing a type on a new quote fills an empty price from the saved job type or linked booking offer. Owners and admins can import a price list at `/settings/services/import`. See `docs/product/tenant-service-import.md`. Database writes to job types are limited to owners and admins of that workspace. Every active member can still read the catalog. Apply migration **`0184`**.

**Minimum crew** is stored on `tenant_service_templates.default_crew_size` (1–8, migration `0111`). It is set per property type, next to duration. Deep cleaning starts at 2 people. When a visit is assigned, the day planner uses the higher of that minimum and the location’s crew size. A deep clean can need two people while a regular clean at the same house stays at one. Apply migration **`0111`**.

## Community name

`tenant_customer_properties.community_name` (`0095`) is an optional gated-community or neighborhood name. It is shown on the location and on the job. It is not part of the mailing address used for maps.
