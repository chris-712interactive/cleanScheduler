# Visit completion: extra services and payment received

When a cleaner completes a cleaning visit that has extra services on the quote, those extras appear as a checklist. Every extra starts checked. The cleaner unchecks any extra that was not done on that visit. Only the checked extras stay on the job amount and on the invoice. The original quote is unchanged.

If the cleaner collected payment, they can record cash, check, Zelle, card, ACH, or other even when that is not the customer's usual method. The form asks for the amount and a check number, confirmation, or note that matches the method.

Apply migration `0165_visit_completion_extras_payment.sql` by hand so the visit can keep the applied extras and payment reference. See `docs/agents/visit-completion-extras-and-payment.md`.
