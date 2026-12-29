# Phone and note encryption

Phone numbers and free-text notes are encrypted at rest. The office console, customer portal, cleaner views, quotes, invoices, scheduling, texting, email, CSV import and export, QuickBooks sync, and the AI connector still show the same plaintext values they showed before. Schedule import notes on a repeating series, imported cleaner values, and phones on the imported employee roster are stored the same way.

Older rows saved before encryption stay readable. Saving a phone or a note again stores the encrypted form. Addresses are not encrypted.

A workspace cannot save a new phone or note until `COLUMN_ENCRYPTION_KEY` is set on the server. Searching customers by phone still works.
