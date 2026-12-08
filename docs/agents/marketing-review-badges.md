# Marketing footer review badges

`components/marketing/MarketingFooter.tsx` renders `FEATURED_BADGES` in an “As featured on” row directly above the copyright line. Add another site by appending an object to that array. An entry with `src` renders a plain `<img>` (eslint disable for `@next/next/no-img-element`). An entry without `src` renders a text pill. To turn the G2 pill into an image later, add `src`, `alt`, and `width` on that same object. Do not add a host to `next.config.ts` `images.remotePatterns`. Do not hotlink or redraw G2 artwork until G2 supplies a badge.

The iTechGuides file is `https://www.itechguides.com/best/badge/clean-scheduler.svg`. Its `viewBox` is `0 0 230 46`. At height 40 the width is 200. Set both as HTML attributes and as inline `width` / `height` so the row does not shift when the SVG loads. The G2 pill uses the same 40px height, the visible text “Read our reviews on G2”, and `aria-label` “Clean Scheduler reviews on G2”. Both links stay in the same tab with `rel="noopener"`.

This repo does not set a Content-Security-Policy, so `www.itechguides.com` did not need an `img-src` entry. The SVG paints its own light card; do not invert it for dark theme. Marketing hosts stay light.

`tests/local-stack/instant-booking-review.spec.ts` aborts every non-local request and fails if any remain. Sign-in renders the marketing footer, so that test ignores only `https://www.itechguides.com/best/badge/clean-scheduler.svg` and still aborts it. Any other external URL still fails `expect(leaks).toEqual([])`.
