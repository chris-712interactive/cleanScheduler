# Local QA stack (session notes)

QA agents were marking office sign-in, the customer portal, RLS SQL, and `npm run geocode:backfill` as blocked because the VM had no database, no Docker, and no QA secrets. The owner declined `HOSTED_DEV_ISOLATED`. Do not turn that on, and do not point `DATABASE_URL` at dev or prod.

`npm run test:local-stack` is the command. The `local-stack` job in `.github/workflows/ci.yml` runs it on the GitHub runner with Supabase CLI 3.2.0. `RLS_SMOKE_REQUIRED=1` is set only there. The quality job still skips `check:rls-smoke` when `DATABASE_URL` is unset, and that skip is still not a pass.

Without Docker, `--postgres-fallback` is the RLS path. Playwright and the backfill need the Supabase API. Say so. A green fallback is a pass of the eighteen SQL files in `scripts/check-rls-smoke.mjs` (`hosted_dev_cross_tenant.sql` is not one of them). `text_pack_ledger.sql` checks that a member can read their own text pack balance, cannot read another tenant, and cannot insert, update, or consume credits. `two_way_sms.sql` checks the same read boundary for SMS threads, messages, and opt-outs.

`CENSUS_GEOCODE_URL` is ignored unless it is loopback `http`. The stub treats "outage" as HTTP 503 and "nomatch" as an empty Census match list.

Seed emails are `@example.test`. The seed throws before it constructs a client if the URL is not local. Claims go to `app_metadata` only. Six workspaces: residential (Business), commercial (Starter), pro, trial (`trialing`), past due (Pro, `past_due`), and paused (Pro, mapped `active`, raw `stripe_subscription_status = paused`). The last three exist so routing gates can be checked without Stripe.

`qa-paused` stores a fake `stripe_customer_id` so the billing page renders **Manage plan in Stripe**. Mapped `status` stays `active` because the `tenant_billing_status` enum has no `paused` value. Raw `stripe_subscription_status` is `paused`, which locks routing. Do not add a migration for this seed. Do not submit the portal button in the browser test: with no `STRIPE_SECRET_KEY` the action only redirects, and a configured key would call Stripe. The local-stack runner strips Stripe secrets before the seed and the suite.

Migration `0129` is applied to the disposable database because it is a file in `supabase/migrations`. That does not authorize applying it to a hosted project. `0134` is already on shared dev and production; do not edit it. `0135_route_base_active_member.sql` is the active-member check for office route-base writes. An agent does not apply `0135` to a hosted database. The disposable local stack does, and `pro_routing_extras.sql` rejects a non-member `user_id` while a member insert still succeeds.

Auth cookies stay host-only. The browser isolation check is on `qa-residential`: Quinn Example is absent from the directory, search, and the direct customer URL.

`tests/local-stack/authenticated.spec.ts` reads the text pack block with `page.locator('#main').getByRole('region', { name: 'Text packs' }).first()`. The page source has one `#text-packs`. A route swap can leave a second copy in the document, and `locator('#text-packs')` then fails Playwright strict mode. The visible region in `#main` is the one the test checks.

`tests/local-stack/customer-import.spec.ts` sets the CSV on the visible `#customer-import-file` inside `#main`. The import page source has one input. Returning from the customer directory can leave a hidden copy, and the bare id then matches two nodes (local-stack run 48691589552 on the #395 port). The hidden node is not a second form in the page. A second visible input still fails strict mode.

The same strict-mode flake hits quote and campaign local-stack specs. Playwright traces from the failed `#edit_quote_title` run on PR #443 and the `#campaign_scheduled_at` run on the support-portal-push branch show one visible field in `#main` and a second copy of that page inside a hidden Next.js streaming node (`div[hidden][id^="S:"]`). `$RC` is supposed to move that streamed segment into place and drop the hidden holder. When the holder stays, a bare id locator counts both inputs. The first match then reports a doubled accessible name (`Title Title`, `Schedule send Schedule send`) because both labels point at the first id. The quote detail page, the new-quote wizard, and the campaign compose form each render one of those fields. `quote-pending-versioning.spec.ts`, `quotes-board-send.spec.ts`, and `campaign-schedule.spec.ts` fill the visible control inside `#main`. A second visible match still fails. Do not add retries or `.first()` for this.

`tests/local-stack/cleaner-drop-visit.spec.ts` checks the visit stayed scheduled on the appointment overview status pill (`[data-tone]`), which is the `StatusPill` for `visit.status`. `overview.getByText('Scheduled', { exact: true })` matched two label spans in that overview during local-stack (run 47467006054) and failed strict mode. Do not silence that with `.first()` on the text query.
