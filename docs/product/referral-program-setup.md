# Referral program setup

**Status:** Implemented. Owners and admins configure this at `/settings/referrals` on Business, Pro, and trial.

The page chooses who earns a reward, the attribution window, and the promotion templates for the referrer and/or the new customer. Templates can be picked from existing promotions or created on the same page.

Creating a reward template uses the same name, code, type, value, and usage rules as `/settings/promotions`. After a successful create, the new template is selected so the referral program can be saved without leaving the page. A duplicate code or invalid amount stays on the form with an error.

Customers join from a shared link at `/join?ref=…`. Opening `/join` without a code shows that a referral link is required, with Sign in and a homepage link so the visitor is not stuck on that card.

Related: `docs/agents/referral-reward-template-and-setup-skips.md`.
