# Marketing footer review badges

`components/marketing/MarketingFooter.tsx` renders `FEATURED_BADGES` in an “As featured on” row in the left brand column, under the trial button and sign-in link. The link groups and bottom bar are described in `docs/agents/marketing-footer.md`. Add another site by appending an object to that array. An entry with `src` renders a plain `<img>` (eslint disable for `@next/next/no-img-element`). An entry without `src` renders a text pill. To turn the G2 pill into an image later, add `src`, `alt`, and `width` on that same object. Do not hotlink or redraw G2 artwork until G2 supplies a badge. Do not add a host to `next.config.ts` `images.remotePatterns`.

The iTechGuides badge is the file they published, saved unchanged at `public/brand/badges/itechguides-clean-scheduler.svg` and served from `/brand/badges/itechguides-clean-scheduler.svg`. Its `viewBox` is `0 0 230 46`. At height 40 the width is 200. Set both as HTML attributes and as inline `width` / `height`. The link still goes to their review page. The G2 pill uses the same 40px height, the visible text “Read our reviews on G2”, and `aria-label` “Clean Scheduler reviews on G2”. Both links stay in the same tab with `rel="noopener"`.

This repo does not set a Content-Security-Policy. The SVG paints its own light card; do not invert it for dark theme. Marketing hosts stay light.

`tests/local-stack/instant-booking-review.spec.ts` aborts every non-local request and fails if any remain. The badge is same-origin, so that test has no allow-list entry.
