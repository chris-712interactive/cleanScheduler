# Customer portal messages and UX

Customer `/messages` listed threads with the cookie client. Migration `0013` granted `customer_support_threads` to `service_role` only, so PostgREST returned `permission denied for table customer_support_threads` and the page printed that text.

## Messages load

`app/customer/messages/page.tsx` now calls `loadCustomerSupportThreads` with `createAdminClient()` after `getCustomerPortalContext`. The query is filtered by `ctx.customerIds`, and the loader drops any row whose `customer_id` is outside that set. Thread detail already used the service role plus the same id check.

Load failures are logged with `logCustomerPortalError`. The customer sees `CUSTOMER_PORTAL_LOAD_ERROR`. The same fallback is used on customer invoices, visits, and subscriptions. Quote signature failures no longer return the database message.

Migration `0177_customer_support_threads_authenticated_read.sql` grants `SELECT` on `customer_support_threads` and `customer_support_messages` to `authenticated` so the existing customer RLS policies can run. It also revokes table privileges from `anon`. Inserts stay on the service role. Do not apply `0177` from an agent. RLS smoke: `supabase/tests/rls/customer_support_threads.sql`.

## Copy and chrome

Payment-method and invoice screens map provider Connect setup strings through `lib/billing/customerOnlinePaymentsCopy.ts`. The dashboard amount-due button says **Pay now** only when `requireConnectForOnlinePayments` is ok; otherwise it says **View invoice**.

`/sign-in` on `my.*` or a white-label customer host uses customer copy and hides the free-trial workspace CTA. `/sign-in` is a public marketing path, so host inference is required; `x-portal` is `marketing` on that route.

The customer header badge shows the request host (or the white-label hostname). Below `md`, the customer layout hides the header theme toggle and visually hides the product name beside the logo so **Clean Scheduler** does not ellipsize. Appearance remains on `/settings`.

On customer `/messages`, the in-tab notification prompt is hidden because the closed-tab alerts row is already on that page. The desktop send hint is hidden below `sm`. Extra bottom padding keeps the Send button above the mobile tab bar.

Passkeys: `PasskeySettingsPanel` always clears the loading state, including unsupported browsers and thrown list errors.
