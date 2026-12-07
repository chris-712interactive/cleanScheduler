# Marketplace submission draft

Form: https://grok.com/marketplace/submit-a-plugin

Do not put workspace passwords, API keys, or customer data in the form. The publisher is Carline Dad Enterprises, LLC. The plugin files in this folder are the package. This repository is private to the product; if the form requires a public Git repository, publish this folder as its own public repo first. Do not submit credentials.

## What it does

Clean Scheduler connects Cursor or Grok Bot to one cleaning-company workspace. An owner, admin, employee, or viewer signs in and allows read access. The app can then read visits, clients, quotes, and invoices that person is allowed to see. It cannot create or change records, send messages, or take payment. Employees only see visits assigned to them. Revoke it under Settings, Connected AI apps. Support: support@cleanscheduler.com. Privacy: https://cleanscheduler.com/privacy. Terms: https://cleanscheduler.com/terms.

## How to test it

Add the remote MCP server https://cleanscheduler.com/api/mcp. Sign in with your own Clean Scheduler workspace account, not a platform staff account. On Connect an AI app, choose one workspace and allow read access. Ask for upcoming visits, a client, quotes, and invoices. With an employee account, confirm only assigned visits come back. As an owner or admin, open Settings, Connected AI apps, and revoke the app. The next request should be rejected. No test passwords are included here.
