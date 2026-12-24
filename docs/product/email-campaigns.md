# Email campaigns — product & implementation plan

Plan-gated marketing broadcasts for **Business** and **Pro** tenants. Starter workspaces see an upgrade prompt; transactional mail (quotes, invoices, invites) is never metered against campaign credits.

## Entitlements

| Control                                   | Starter | Business | Pro     |
| ----------------------------------------- | ------- | -------- | ------- |
| `campaigns` feature                       | No      | Yes      | Yes     |
| `includedEmailCreditsMonthly` (marketing) | —       | 25,000   | 100,000 |
| `maxCampaignSendsMonthly`                 | —       | 10,000   | 40,000  |
| `maxConcurrentActiveCampaigns`            | —       | 3        | 10      |
| `maxCampaignAudienceSize`                 | —       | 5,000    | 15,000  |
| `maxCampaignDrafts`                       | —       | 20       | 50      |

Canonical values live in `lib/billing/entitlements.ts`. Transactional Resend sends do **not** consume `includedEmailCreditsMonthly`.

## Roles

| Role     | View list & metrics | Create / edit / send |
| -------- | ------------------- | -------------------- |
| Owner    | Yes                 | Yes                  |
| Admin    | Yes                 | Yes                  |
| Employee | Yes                 | No                   |
| Viewer   | Yes                 | No                   |

## Audience & compliance

- **Marketing opt-in** (`tenant_customer_profiles.marketing_email_opt_in`, default `false`).
- **Suppressions** (`tenant_email_suppressions`) — unsubscribe, bounce, complaint, manual.
- Baseline send predicate: active customer + email on file + marketing opt-in + not suppressed.
- CAN-SPAM footer: tenant name, business address, unsubscribe link. The message uses the same branded shell as other customer mail (`docs/product/email-branding.md`). Pro white-label workspaces omit the Clean Scheduler footer line.

## Campaign lifecycle

`draft` → `scheduled` → `sending` → `sent` | `failed` | `cancelled`

**Send now** stays on the compose form. **Schedule** stores `scheduled_at` in UTC and sets status `scheduled` (`0155`). Cancel returns the campaign to `draft`. Cron `app/api/cron/send-scheduled-campaigns` sends due rows every five minutes. **Duplicate** copies any campaign into a new draft. Owners and admins can save the current audience and reuse it on a later campaign (`0170`).

## Audience presets (MVP)

| Preset            | Description                                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `all_marketable`  | Active + email + opt-in + not suppressed                                                                                  |
| `email_preferred` | Above + preferred contact email or unset                                                                                  |
| `residential`     | Above + primary property residential                                                                                      |
| `portal_nudge`    | Above + no customer portal login                                                                                          |
| `open_balance`    | Above + open invoice                                                                                                      |
| `rebooking`       | Above + one-time client whose only service visit was 30–60 days ago, with no later booking and no active repeating series |

## Pages

| Route             | Purpose                                      |
| ----------------- | -------------------------------------------- |
| `/campaigns`      | KPI strip + status tabs + table + pagination |
| `/campaigns/new`  | Create draft / send                          |
| `/campaigns/[id]` | Detail metrics + recipient activity          |

Starter: upgrade card on `/campaigns` (billing hub pattern).

## Send architecture (MVP)

1. Resolve audience in Postgres.
2. Insert `tenant_email_campaign_recipients` rows.
3. Send via `sendTransactionalEmail` with Resend **tags** (`campaign_id`, `tenant_id`, `recipient_id`).
4. Resend webhooks (`email.opened`, `email.clicked`, `email.delivered`, `email.bounced`) update recipient + campaign aggregates.

**V2:** Resend Broadcasts + Segments for scale.

## Schema

- `tenant_email_campaigns` — campaign metadata, status, metrics denormalized, optional `audience_segment_id`
- `tenant_email_campaign_audience_segments` — named audience a workspace can reuse
- `tenant_email_campaign_recipients` — per-recipient send + engagement
- `tenant_email_suppressions` — per-tenant email blocks
- `tenant_customer_profiles.marketing_email_opt_in` — consent flag
- `resend_webhook_events` — webhook idempotency

## Phasing

| Phase                     | Scope                                                                                          |
| ------------------------- | ---------------------------------------------------------------------------------------------- |
| **MVP (shipped in repo)** | Feature gate, schema, list/create/detail, presets, send now, webhooks, opt-in                  |
| **Scheduled sends**       | Schedule, edit, and cancel. Cron sends due campaigns (`0155`)                                  |
| **Audiences**             | Saved segments, rebooking window (30–60 days, visible on compose), duplicate campaign (`0170`) |
| **Later**                 | Credit warning banners                                                                         |
| **V2**                    | WYSIWYG builder, Resend Broadcasts, advanced segmentation, Pro branded domain                  |

## Related docs

- `docs/billing/tier-entitlements.md` — metering hooks
- `docs/product/platform-outreach.md` — founder-admin cold outreach (separate from tenant campaigns)
- `.cursor/docs/starterPlan/tenantPortalRequirements.md` — original requirements
- `.cursor/docs/plan/implementation-plan.md` — Phase 3 roadmap
