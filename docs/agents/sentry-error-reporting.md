# Sentry error reporting

`@sentry/nextjs` reports uncaught errors from the browser, Node server, and edge runtime. Tracing, session replay, and profiling stay off (`tracesSampleRate: 0`, replay sample rates `0`). A missing DSN sets `enabled: false`, so local dev, CI, and unit tests do not send events.

## Init files

| Runtime | File                                                        |
| ------- | ----------------------------------------------------------- |
| Browser | `instrumentation-client.ts`                                 |
| Node    | `sentry.server.config.ts`, loaded from `instrumentation.ts` |
| Edge    | `sentry.edge.config.ts`, loaded from `instrumentation.ts`   |

`instrumentation.ts` still runs the outbound-suppression boot check and the `DEBUG_PERF` log. `app/global-error.tsx` calls `Sentry.captureException` and keeps the upload-too-large copy.

Shared options live in `lib/observability/sentry.ts`: DSN resolution (`NEXT_PUBLIC_SENTRY_DSN`, then `SENTRY_DSN`), environment tags (`production`, `dev`, `preview`, `development`), and `scrubSentryEvent`.

## Scrubbing

`beforeSend` strips `authorization`, `cookie`, `set-cookie`, and `x-api-key`, and drops `request.data` and `request.cookies`. It redacts phone, notes, email, password, token, secret, API key, SSN, and card fields in `extra`, `contexts`, and `breadcrumbs`, and replaces `cs_live_…` tenant API keys in messages and values.

## Env

- `NEXT_PUBLIC_SENTRY_DSN` — browser and server DSN. Blank is unset (`lib/env.ts`).
- `SENTRY_DSN` — optional server fallback.
- `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN` — source map upload during `next build`. Upload stays disabled when the auth token is unset, so local and CI builds do not stall.
