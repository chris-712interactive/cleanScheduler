# MCP connector

A workspace member can connect an AI assistant to their own Clean Scheduler data. Read access is the default. Write access is a separate consent choice. The connector does not send mail, charge a card, send an invoice, or delete a workspace.

## Where it lives

- Streamable HTTP: `POST /api/mcp` on the apex host only (`app/api/mcp/route.ts`). `GET` and `DELETE` are 405 because the server is stateless and does not open an SSE stream or a session. Tenant, admin, and customer hosts return 404 for `POST`.
- OAuth metadata: `/.well-known/oauth-protected-resource` (also under `/api/mcp`) and `/.well-known/oauth-authorization-server`. Those rewrites are in `next.config.ts` because the proxy skips dotted paths.
- Consent: `/mcp/authorize` on the apex. Sign-in stays on the apex so the host-only session cookie is still present. `resolvePostLoginDestination` does not move this path onto a tenant host. After a password sign-in, the return is a full document load (`mcpAuthorizeDocumentReturn`), not a client push, so the consent page sees the new session on the first request. The screen shows the redirect host for https and loopback http. For `cursor://anysphere.cursor-mcp/oauth/callback` it shows **Cursor / Grok Bot desktop app** (`redirectDestinationLabel` in `lib/mcp/redirectUri.ts`).
- Public guide: `/help/developers` on the marketing host. It is already in the platform sitemap. `buildLlmsTxt` links it. The customer-facing summary is `docs/product/connected-ai-apps.md`. Privacy and terms have a connected-AI-apps section (`PRIVACY_TERMS_LAST_UPDATED`).
- Marketplace package (not a separate repo): `integrations/grok-bot-plugin/`. Logo plate: `npm run brand:connector-logo` draws `public/brand/logo.svg` on `#006d77`, then maps that raster to a white background (`#006d77` S, `#00aab9` swoosh). It writes `public/brand/connector-logo-512.png` and copies it to `integrations/grok-bot-plugin/assets/logo.png`. The SVG plate stays `#006d77`.
- Connected apps: `/settings/ai-apps` for an owner or admin. Revoke sets `revoked_at` on the grant and its tokens.

The endpoint speaks stateless Streamable HTTP (JSON-RPC `initialize`, `tools/list`, `tools/call`) and answers with JSON when the client sends `Accept: application/json, text/event-stream`. The official TypeScript SDK is not imported: its Express tree fails this repo's dependency review (OpenSSF scorecard below the threshold). The methods and OAuth discovery match what an MCP inspector expects.

## Auth

OAuth 2.1 authorization code with PKCE S256, RFC 8707 `resource`, and dynamic client registration. Scopes are `mcp:read` and `mcp:write`. A request with no scope, or with only `mcp:read`, stays read-only. `mcp:write` is accepted only together with `mcp:read` (`mcp:read mcp:write`). The consent screen shows an unchecked **Allow changes** box when the app asked for write. Leaving it unchecked stores `mcp:read`. Checking it stores `mcp:read mcp:write` on the authorization code and the grant. A later consent for the same app, user, and workspace updates that grant's scope. Access tokens last one hour. Refresh tokens last 30 days, rotate on use, and a reused refresh token revokes the whole grant. Only the SHA-256 hash is stored. The live grant scope is what a token can do.

Redirect URIs are exact-match at registration, authorize, and token time (`lib/mcp/redirectUri.ts`, `redirectUriIsRegistered`, and `tokenRoute.ts` comparing the stored string). https is allowed. http is allowed only on loopback: `localhost`, `127.0.0.1`, and `::1`, including the bracket form `http://[::1]/...` (`URL.hostname` keeps the brackets). The only custom scheme is the exact string `cursor://anysphere.cursor-mcp/oauth/callback`. `javascript:`, `data:`, `file:`, other custom schemes, and userinfo are rejected. A `#` anywhere in the raw string is a fragment, including a trailing `#` that the URL parser would drop. Spaces and control characters are rejected for the same reason: the parser strips them. One bad URI rejects the whole registration with HTTP 400 and `invalid_redirect_uri` (other metadata problems use `invalid_client_metadata`). PKCE S256 and the exact-match check are unchanged. At most 8 URIs, each 8–512 characters. Cursor and Grok Bot register these three together: that cursor URI, `https://www.cursor.com/agents/mcp/oauth/callback`, and `http://localhost:8787/callback`. The local-stack spec registers that set and finishes the code flow on the https callback.

The token is bound to `auth.users.id` and one `tenant_memberships` row chosen on the consent screen. Later calls re-read `app_metadata` and that membership. `user_metadata` is not a tenant id. Platform staff (`super_admin`, `admin`, `sales`) and a live support masquerade claim cannot be issued a token, and an existing token stops working if the account becomes one of those.

Business reads use the service role. An MCP token is not a Supabase JWT, so PostgREST cannot set `auth.uid()` for RLS. The handler checks the hash, the live membership, and the role first, filters every query by that tenant id, and drops any row whose `tenant_id` does not match. Field employees (`tenant_memberships.role = employee`) only get `list_upcoming_visits` and `get_visit`, and only visits they are assigned to. They do not get amounts. Other roles follow the same permission keys as the tenant nav (`schedule.view`, `customers.view`, `quotes.view`, `billing.view`). Results are capped. Entry codes, payment methods, and Stripe ids are not selected.

The OAuth tables themselves use RLS and `FORCE RLS`. Authenticated owners and admins can select their workspace grants. Tokens, codes, and clients are service-role only. Anon has no grants.

`/api/mcp`, registration, and the token endpoint call `consume_public_rate_limit`. The client key is `trustedClientIp` (`x-vercel-forwarded-for`, then `x-real-ip`). A caller-supplied `X-Forwarded-For` does not open a new bucket. A failure of the rate-limit function fails closed.

## Tools

Reads: `list_upcoming_visits`, `get_visit`, `search_clients`, `get_client`, `list_quotes`, `list_invoices`. `list_invoices` includes `total_outstanding_cents` for open invoices in that workspace.

Writes, only when the grant includes `mcp:write` and the membership can manage that area: `create_client`, `update_client`, `create_visit`, `update_visit`, `create_quote`, `update_quote`. Field employees and viewers do not get write tools. A read token that calls a write tool gets HTTP 403 with `WWW-Authenticate` error `insufficient_scope`. Creates require `idempotency_key`. The same key returns the first result and sets `replayed`. Visit writes schedule or edit one non-repeating visit and do not set a price or crew. Quote writes stay on unlocked drafts and do not send. Client writes do not send a portal invite or change email on update. Notes are office notes on the client, job notes on the visit, and draft notes on the quote. Every write is filtered by the grant's tenant id. `mcp_write_requests` stores the idempotency key and the record id.

## What Gronk applies

Migration `supabase/migrations/0146_mcp_oauth.sql`. Needs Gronk's ok before an agent applies it. Write scope and `mcp_write_requests` are `supabase/migrations/0162_mcp_write_tools.sql`. Apply both on hosted dev and production the same way as other migrations. Do not apply them from an agent. Then `npm run db:types` if generated types should include the new tables. The app does not read those tables through `Database` yet, so the connector works before types are regenerated. Read tools still work when `0162` is not applied. Saving a write grant or calling a write tool needs `0162`.

No new environment variable and no Vercel change. The connector URL is `https://<apex>/api/mcp` (`https://dev.cleanscheduler.com/api/mcp` on dev, `https://cleanscheduler.com/api/mcp` on production, `http://lvh.me:3000/api/mcp` locally).

## How to test with an MCP inspector

1. Apply `0146` and `0162` on the database the app is using. Local stack applies them with the other migrations.
2. From a machine that can open the apex, run `npx --yes @modelcontextprotocol/inspector`.
3. Connect with Streamable HTTP to `http://lvh.me:3000/api/mcp` (or the hosted apex URL). Choose OAuth. The inspector registers a client, opens `/mcp/authorize`, and uses PKCE.
4. Sign in as a workspace owner (local stack: `owner.residential@example.test` / the QA password in `scripts/local-stack/qa-accounts.json`). Pick one workspace. Leave **Allow changes** off for read access, or check it when the app requested `mcp:write`.
5. Call each tool. A search for a client that exists only on another workspace returns no row. `get_visit` with another workspace's visit id says it was not found. A read token that calls `create_client` is HTTP 403 `insufficient_scope`.
6. Open `/settings/ai-apps` on the tenant host as an owner or admin and revoke the app. The next tool call is 401.

`tests/local-stack/mcp-connector.spec.ts` covers that OAuth flow, each read tool, the field-employee limit, revoke, a read token denied on `create_client`, and an opted-in write token creating a client, visit, and draft quote. Unit tests in `lib/mcp/mcp.test.ts` and `lib/mcp/mcp-write.test.ts` cover token binding, role filters, scope, and tenant isolation without a database.

Do not point the inspector at a tenant subdomain. Do not use a platform-admin sign-in. The consent screen refuses it.
