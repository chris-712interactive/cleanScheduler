# Platform support tickets

Tenants contact **Clean Scheduler** (the platform) about billing, bugs, or account issues. This is separate from tenant↔customer messaging ([customer-support-messaging.md](./customer-support-messaging.md)).

## Surfaces

| Portal                | Route               | Who                                                   |
| --------------------- | ------------------- | ----------------------------------------------------- |
| Founder admin         | `/support`          | Platform admins — inbox, reply, assign, resolve/close |
| Tenant                | `/settings/support` | Owner and admin — create tickets, reply               |
| Founder tenant detail | `/tenants/[slug]`   | Recent tickets for that workspace                     |

## Schema (migration **0073**)

- `platform_support_tickets` — subject, status, category, tenant, assignee
- `platform_support_messages` — transcript with `author_side` (`tenant` | `platform`)

Statuses: `open`, `waiting_on_tenant`, `waiting_on_platform`, `resolved`, `closed`.

## Key files

- `lib/admin/loadPlatformSupportInbox.ts`, `loadPlatformSupportTicketDetail.ts`
- `lib/admin/platformSupportActions.ts`
- `lib/tenant/loadTenantPlatformSupportTickets.ts`
- `app/admin/support/`, `app/tenant/settings/support/`
- Inbox chrome is `app/tenant/messages/support-messages.module.scss`, shared with tenant Messages. Ticket rows stay a vertical stack inside `.threadButton`.

## Founder email

After the ticket and first message are saved, `notifyFounderOfNewPlatformSupportTicket` emails `PLATFORM_SUPPORT_NOTIFY_EMAIL` when that address is set. A later tenant reply uses `notifyFounderOfPlatformSupportTicketReply` and the same address. A missing address, `OUTBOUND_SUPPRESSED`, or a mail failure is logged and the ticket or reply still saves.

## Closed-tab push

Platform admins opt in on `/support`. Owners and admins opt in on `/settings/support`. A new workspace message notifies platform admins. A platform reply notifies the workspace owners and admins who subscribed. The send is skipped when VAPID keys are unset or `OUTBOUND_SUPPRESSED` is on. See `docs/agents/support-push.md`. Apply **`0159`** by hand.

## Help contact

Marketing `/help/contact` points workspace owners and admins at Contact support (`/settings/support`). A signed-in owner or admin sees links to each of their workspaces.
