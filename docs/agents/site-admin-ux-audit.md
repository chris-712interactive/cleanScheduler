# Published site and admin support UX

Fixes from the live dev audit of the public tenant site and the founder console.

## Public `/site`

The closed mobile drawer is `position: fixed` and `translateX(100%)`. At a 390px viewport that off-canvas panel made the document about 742px wide. `.shell` and `.tenant-site-canvas` now clip horizontal overflow, and a closed drawer is `visibility: hidden` with `width: min(22rem, 100%)`.

Homepage highlight bullets that match the strip under the hero are omitted from section 01. The secondary hero button does not repeat Contact when the primary CTA already opens `/contact`; it offers booking or services instead. The footer Contact column is omitted when email, phone, and service area are all blank.

`/settings/website` publish and unpublish call `revalidatePath` and the client card refreshes. Unpublish hides the public site and leaves page rows as they are; the page list says Published pages stay hidden until the site is live. Publish still promotes draft pages.

## Support and admin

The masquerade banner uses warning contrast, names the workspace, and shows remaining allowance from the session and grant already loaded for admission. **Exit to founder admin** signs out the tenant-host session with `{ scope: 'local' }` and returns to `admin.<apex>/tenants/<slug>`. Cookie domains stay host-only.

Trial-end dates and "Your trial ends today" render only when billing status is `trialing`. Support timestamps on `/settings/support` and the admin tenant Support card use the workspace timezone.

`/tenants` labels `Tenant:` and `Billing:` separately. Founder dashboard copy explains that live/trial counts are not the full tenants list. Empty onboarding fields show `—`. Fraud controls sit below the read-only overview. Tenant health on the founder console is in `docs/agents/platform-admin-tenant-health.md`.
