# Two-way SMS

Customer replies to a workspace Sent number are stored on that workspace and shown at `/messages/texts`. Office replies go out through the same credit, plan, and suppression gates as other customer texts.

## Event shape

Sent's published inbound event is `field: "message"` and `event: "message.received"`. The contact is `payload.inbound_number`. The provisioned business number is `payload.outbound_number`. The body is `payload.text` (null when there is no text). The idempotency key is `payload.message_id`. `payload.channel` is `sms`, `mms`, `whatsapp`, or `rcs`. `payload.received_at` is when the provider received it. The envelope `timestamp` is the event time.

Consent events are separate: `field: "contact"` with `event: "contact.opt_out"` or `contact.opt_in`. `payload.from` is the contact. `payload.to` is the business number and may be null. `payload.opt_out` is the consent state after the signal. A null `to` cannot be tied to a workspace, so it is not stored.

Sources: [Events reference](https://docs.sent.dm/start/webhooks/event-types), [Receiving inbound messages](https://docs.sent.dm/start/webhooks/receiving-inbound-messages), [Opt-out and consent](https://docs.sent.dm/start/guides/opt-out-and-consent), [Keyword list](https://docs.sent.dm/reference/two-way-messaging).

## Matching

`tenant_operational_settings.sms_inbound_e164` is unique. The inbound `outbound_number` (or consent `to`) must equal that column. No matching workspace means the event is acknowledged and not stored. A stored thread always has that workspace's `tenant_id`.

The contact number is matched to `customer_identities.phone` only inside that workspace, after E.164 normalization. Exactly one customer links the thread (`customer_link = match`). Zero customers leave it unassigned. Two or more customers leave `customer_id` null and `unmatched` true, and the office chooses on `/messages/texts` (`customer_link = staff`). A later text clears that choice when the number matches more than one customer again. A staff choice stays when the later text still matches that one customer, or when the number matches nobody. The same phone on another workspace is never attached.

## Opt-out

Sent already records STOP on the contact and blocks the send (`FILTERED` / `ERR_CONSENT_BLOCKED`). This app mirrors that so a local send does not spend credits.

Default keywords, whole trimmed body, case ignored: STOP, CANCEL, UNSUBSCRIBE, QUIT, and END opt out. START, UNSTOP, and SUBSCRIBE opt back in. HELP and INFO do not change consent. `contact.opt_out` and `contact.opt_in` write the same table from `payload.opt_out`, which also covers a provider signal that has no keyword text. A later envelope `timestamp` replaces the row. The same timestamp does not.

`sendTransactionalSms` and `sendConversationReply` check `tenant_sms_opt_outs` before reserving segments. If `0142` is not applied yet, a missing-table error does not block existing template sends.

## Office

`/messages/texts` uses `messages.view`. Replies and the receiving-number field use `messages.reply` (the same permission as portal message replies). Field employees never reach `/messages`. The reply calls `sendConversationReply`, which uses `assertCanSendSmsSegments` (Pro `smsCommunication`, active texting, allowance, then text pack), `OUTBOUND_SUPPRESSED`, and Sent free-form `text` from the saved number when the channel is SMS (`channels.sms[].from`). Starting a text from `/messages` uses the same send path and also requires `sms_transactional_opt_in`. See `docs/agents/office-messaging.md`.

Outbound rows stay on `tenant_sms_messages` (purpose `conversation_reply` for a typed reply). The thread merges those with inbound `tenant_sms_conversation_messages`. Delivery labels come from `delivery_status`.

Reads are RLS for members and a live support session. Writes are the service role after the webhook claim or after `requireTenantPortalAccess`.

## What Gronk configures in Sent

Apply migration `0142` on hosted dev and production, then `npm run db:types`. Do not apply it from an agent.

In each Sent workspace:

- Provision a number that can receive SMS (not an alphanumeric sender, and not an SMPP route with no inbound path).
- Save that E.164 value as the receiving number on `/messages/texts` for the matching cleanScheduler workspace. One number cannot belong to two workspaces.
- Point the signed webhook at `https://<apex>/api/webhooks/sent` and subscribe to `message.received`, `contact.opt_out`, and `contact.opt_in`, in addition to the delivery events already used.
- Put that endpoint's signing secret in `SENT_WEBHOOK_SECRET` only after a signed test delivery returns 2xx.

Free-form replies need an open Sent conversation window (the contact has replied, or a template was sent in the last 7 days). A closed window is `BLOCKED` with `CONVERSATION_TEMPLATE_REQUIRED`. Sent still answers STOP, START, and HELP with its own auto-replies.
