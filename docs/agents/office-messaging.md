# Office messaging

The office can start a portal conversation from `/messages` (**New message**) and from `/customers/[id]` (**Message customer**). `startTenantSupportThreadAction` checks `messages.reply` through `resolveMembershipPermissions`, confirms the customer belongs to the current workspace, writes a staff-authored `customer_support_threads` row, and reuses the existing staff-reply email and customer push.

Customers without a portal login get a portal invite. The start path creates the invite without a second email when the staff-reply notice is on, and puts the invite link in that message email. If the notice is off, it still emails the invite so the customer can join and read the thread.

`/messages` lists portal threads and text conversations together, newest activity first, with **Portal** or **Text** labels. `/messages/texts` stays as the text-only view.

Starting a text is offered only when customer texting is included (Pro, active subscription), a receiving number is saved, the customer opted in (`sms_transactional_opt_in`), and the number is not on `tenant_sms_opt_outs`. The send goes through `sendConversationReply`, so allowance, text packs, `OUTBOUND_SUPPRESSED`, and STOP stay unchanged. Check `OUTBOUND_SUPPRESSED` before inserting a `tenant_sms_conversations` row so a blocked start does not leave an empty conversation. No migration.

Pitfall: portal replies still check the base role in `replyToTenantSupportThreadAction`. The new start action uses permission keys so a custom role with `messages.reply` can start a thread. Do not look up a customer by id without `tenant_id`.
