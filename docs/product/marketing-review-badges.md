# Marketing review badges

Every public marketing page uses `MarketingFooter`. In the left brand column, under the trial button, an “As featured on” row shows third-party badges. The rest of the footer is described in `docs/product/marketing-footer.md`.

The iTechGuides badge links to their Clean Scheduler review and shows a copy of their badge image, stored with this site, at 200×40. Next to it, a text pill of the same height says “Read our reviews on G2” and links to the G2 reviews page. That pill is not a G2 logo. Both links open in the same tab. More badges can be added in `FEATURED_BADGES` in `components/marketing/MarketingFooter.tsx`.
