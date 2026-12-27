# Enterprise UI polish

**Last updated:** 2026-10-17  
**Branch:** `dev`

Work to make Clean Scheduler feel less early-stage / “vibe coded” and more like consistent vertical SaaS.

## Shipped

### Design tokens

- Added missing semantic aliases in `styles/_theme.scss`: `--color-surface-muted`, `--color-border-subtle`, `--color-danger-600` (light + dark).

### Shared UI primitives

- `Input`, `Textarea`, `Select`, `FormField`, `Alert`, and Radix-backed `Toast` / `ToastProvider` in `components/ui/`.
- Root layout wraps the app in `ToastProvider`.
- Save, send, and other action results show as toasts in the lower left (`useFeedbackToast` / `FeedbackToasts`). Standing notices (trial, subscription, setup instructions) stay inline.
- Sign-in, forgot-password, and trial onboarding use the shared form/alert/button primitives.
- `/forgot-password` shows the brand mark above the card and one Sign in link. When reset email is suppressed, the email field and **Send reset link** stay disabled.
- `/start-trial` marks the workspace name and slug as required, explains why **Continue** is disabled, and shows the workspace domain suffix beside the slug. Step 3 lists the password rules and can show or hide each password field.

### Product consistency

- Quotes empty states and Pro report placeholders use `EmptyState`.
- Admin dashboard CTA points to the SEO checklist (removed dead “status page” button).
- Global 404 is styled from the global stylesheet, so its CSS is not preloaded as a separate unused file on every other page.

### Onboarding tone

- Checklist / dashboard markers use lucide icons.
- Completion card is calmer (`Setup complete` + `CheckCircle2` + shared `Button`).
- Slug availability burst uses a restrained teal palette (reduced motion still respected).

### Marketing

- Mobile navigation drawer on marketing header.
- Trust strip with links to trial, payments, security, and help (no invented testimonials).
- Campaigns / SMS showcase images no longer reuse the billing hub screenshot with mismatched alts.
- Calmer linear hero backgrounds on marketing landing, pricing, SEO pages, and final CTA.
- Screenshot capture script documents `/campaigns` → `feature-campaigns.png` for future refreshes.

### Office schedule on a phone

- Schedule actions, the Schedule / Issues switch, the date stepper, and Day / Week / Month stack in even rows instead of wrapping into the date label.
- The date reads as two lines (for example **Today** and **Wednesday, October 7, 2026**), and **Jump to today** stays on one line.

### Typography

- Source Sans 3 via `next/font` as `--font-source-sans`, consumed by `--font-sans` in the theme token stack.
