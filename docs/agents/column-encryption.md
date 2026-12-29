# Phone and note column encryption

Phones and free-text notes are encrypted in the app with `COLUMN_ENCRYPTION_KEY` (32-byte base64). The key is not stored in Postgres. pgsodium and Vault are not used: hosted projects and the local-stack CI database do not run a Vault key ceremony, and `0001` enables `pgcrypto` only.

## Behavior

- New writes through `createClient`, `createAdminClient`, and `createTenantPortalDbClient` store `v1.` AES-256-GCM payloads. The IV is derived from the key and the plaintext so a recurring-series split retry still compares equal.
- Reads accept legacy plaintext and ciphertext (dual-read). No backfill is required for the app to keep working.
- A missing or invalid key refuses a new phone or note write. It does not store plaintext. Legacy plaintext still reads without the key. Ciphertext cannot be read without the key.
- Equality lookup for phones that used to compare the plaintext column uses a keyed hash (`phone_lookup_hash`, `contact_phone_lookup_hash`, `to_phone_lookup_hash`) or, for customer identity phones, a tenant-scoped decrypt-and-match. Those customer reads page by `id` in chunks of 1000 so PostgREST `max_rows` cannot hide a later match. Substring directory search decrypts that workspace's phones in the app.
- The browser Supabase client is not given `COLUMN_ENCRYPTION_KEY`. Browser code uses Auth and realtime only, and does not read or write the encrypted phone or note columns.
- RPC results are decrypted when a payload nests a known encrypted table. Current RPCs return ids, status flags, or counts, not phone or note columns.
- Migration `0174_phone_note_column_encryption.sql` adds the hash columns, allows `v1.` values past the SMS E.164 checks, and raises note length checks so ciphertext fits. Apply it by hand. Do not apply it from an agent.
- `recurring_appointment_rules.import_notes` is a note column. Schedule import writes it through `createAdminClient()`, and the materializer reads the decrypted value before copying it onto generated visit `notes`, which encrypt again on insert.
- Employee import encrypts `tenant_imported_employees.phone` and writes `phone_lookup_hash`. Schedule import encrypts `imported_cleaner_value` on visits and series.

## Addresses

Street addresses are not encrypted in this change.

## Operator

Set `COLUMN_ENCRYPTION_KEY` on the deployment before relying on new phone or note saves. Generate with `openssl rand -base64 32`. Do not reuse a committed value. Local-stack CI generates a process-local key for that disposable run.
