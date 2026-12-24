# Campaign audience segments

Saved audiences, the rebooking preset, and campaign duplicate live in `app/tenant/campaigns/` and `lib/campaigns/`.

Migration `0170_campaign_audience_segments.sql` adds `tenant_email_campaign_audience_segments`, `tenant_email_campaigns.audience_segment_id`, and the `rebooking` preset. Apply it by hand. Do not apply it from an agent. Until it is applied, saving an audience or choosing rebooking fails the schema check.

A saved segment stores a name and one built-in preset. Rebooking also stores `rebooking_min_days` and `rebooking_max_days` (default 30 and 60). The compose audience list shows that window. Reuse copies the segment onto the campaign; send time reloads the segment in the same tenant. If the segment was deleted, send falls back to the campaign's stored preset and the default 30–60 window.

Rebooking matches an active, opted-in customer who has exactly one non-cancelled service visit, that visit started 30–60 days ago, and the customer has no active repeating series. Consultations and cancelled visits do not count. Audience reads of customers, suppressions, open invoices, visits, and active rules page by `id` in blocks of 1000 so PostgREST `max_rows` cannot truncate the audience or skip a suppression. Preview counts and send both use `resolveCampaignAudience`.

Duplicate inserts a new draft with the same copy, template, and audience. Metrics, schedule, and send status stay on the source campaign. Owners and admins manage campaigns and saved audiences. Other members can read saved audiences. RLS is forced on the segment table. A campaign cannot point at another workspace's segment.

Details: `docs/product/email-campaigns.md`.
