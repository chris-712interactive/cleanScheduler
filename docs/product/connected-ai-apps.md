# Connected AI apps

A workspace member can let an AI app read one workspace. Write access is off unless that person turns it on for that app.

The public guide is `/help/developers`. The address to add in Cursor or Grok Bot is `https://cleanscheduler.com/api/mcp`.

The app can read visits, clients, quotes, invoices, and the marketing website that the connecting person is allowed to see. An employee only sees visits assigned to them, without amounts. If the person allows changes, the app can create and update visits, clients, quotes, and notes in that workspace. An owner or admin can also update website settings and pages. A member with billing manage can create a draft invoice, update that draft, and record an offline payment on an open invoice. A member who can reply to messages can save a support reply. It still cannot send a quote or invoice, charge a card, send email or SMS, or delete the workspace. Entry codes and payment methods are not included.

An owner or admin revokes a connection under Settings → Connected AI apps.

Privacy and terms describe the same connection: a member authorizes a third-party app, that app's own terms apply to what it does with the data, tokens are stored as SHA-256 hashes, access tokens expire after one hour, and refresh tokens expire after 30 days.
