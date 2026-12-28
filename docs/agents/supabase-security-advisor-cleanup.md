# Supabase security advisor cleanup

Migration `0180_supabase_security_advisor_cleanup.sql` is not applied from an agent. Until it is applied, hosted advisors still report mutable `search_path` on the older invoker functions, `EXECUTE` on the definer trigger functions, `btree_gist` in `public`, and `anon` execute on the customer-identity helpers.

## What changed

Thirty-nine `SECURITY INVOKER` functions now have `search_path = public`. Their bodies already schema-qualify `auth.*` and do not call `extensions` objects, so `public` is enough.

Eighteen repository `SECURITY DEFINER` trigger functions, plus `rls_auto_enable()` when that dashboard helper exists, lose `EXECUTE` for `PUBLIC`, `anon`, and `authenticated`. Trigger DML still fires. `service_role` keeps an explicit grant.

`auth_owns_customer(uuid)`, `auth_owns_customer_identity(uuid)`, and `tenant_member_can_read_customer_identity(uuid)` lose `EXECUTE` for `PUBLIC` and `anon`. `authenticated` keeps `EXECUTE` because RLS policies call them.

`btree_gist` moves to schema `extensions` only when it is still in `public`. Fresh local stacks where the extension is already elsewhere stay unchanged. `tenant_booking_slot_locks_no_overlap` keeps rejecting overlapping holds.

## Out of scope

The 65 `rls_enabled_no_policy` INFO tables stay deny-all for service-role access. The 20 live RLS helpers keep `authenticated` `EXECUTE`. Leaked-password protection stays a dashboard Auth setting.

## Tests

`supabase/migrations/0180_supabase_security_advisor_cleanup.test.ts` checks the SQL text. `supabase/tests/rls/security_advisor_cleanup.sql` checks `pg_proc`, grants, trigger DML, and the slot-lock exclusion after the migration is applied.
