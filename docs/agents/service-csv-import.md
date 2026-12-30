# Service CSV import

Owners and admins import services at `/settings/services/import`. The page is linked from Job types, Online booking, and Schedule import. Field employees never reach `/settings/services`. The server action checks the membership role (`admin` or higher) and `canManageTeamInvitesAndRoles`. The tenant id always comes from that membership.

Writes use `createAdminClient()` after that check, then `import_tenant_services`. Every query filters `tenant_id` from the membership. Preview and commit both re-parse the file and repeat matching. Confirm ignores a second click while a commit is in flight. Loads of existing job types and offers are keyset-paged by id. Lookup errors throw; they are not treated as an empty catalog.

Custom job types stay Pro (`customServiceTypes`) with the 50-row cap, counting inactive rows. Other plans link a matching built-in job type or create an inactive booking offer only. Offers are USD, inactive, and have no zones. Import does not call email, SMS, or webhook helpers.

Housecall Pro `Industry` is not a property kind. An unrecognized property-kind value is flagged. Square-foot pricing requires a commercial row and a commercial workspace. Beds and baths require a residential row and a residential workspace. A duration under 15 minutes creates the job type only and is flagged.

Dedupe order is imported service id within the workspace and source, then trimmed case-insensitive name and property kind, including inactive rows and built-ins. Offers match by imported id, then linked job type, then name and audience. A first match with no imported id is linked and the id is saved. Re-import skips. Prices are not overwritten. Ambiguous matches are skipped. Identical file duplicates keep the first row. Conflicting file duplicates skip every row with that name or imported id. When the catalog is empty, preview matches the built-in names commit will seed and writes nothing. Confirm reports every skipped row. Unchecking a row updates the counts immediately. Job types lists only imported unlinked offers.

Apply `0183_service_import.sql` by hand. Do not apply it from an agent. Until it is applied, service import fails closed. Job type settings and quotes keep working: catalog reads ignore a missing `description` column, and quote price loading falls back to an empty map.

Local-stack coverage: `tests/local-stack/service-import.spec.ts`. RLS smoke: `supabase/tests/rls/service_import.sql`.
