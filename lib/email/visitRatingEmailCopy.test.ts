import { describe, expect, it } from 'vitest';
import { buildReviewRequestBody, visitFollowUpCopy } from '@/lib/email/visitRatingEmailCopy';
import { buildVisitSummaryBody } from '@/lib/email/visitSummaryEmail';

const reviewUrl = 'https://maps.example/review/acme';
const tenantId = '11111111-1111-4111-8111-111111111111';
const visitId = '22222222-2222-4222-8222-222222222222';
const starLinks = [1, 2, 3, 4, 5].map((stars) => ({
  stars,
  href: `https://cleanscheduler.com/rate/opaque-token?stars=${stars}`,
}));

describe('review link always appears', () => {
  it('puts the review link ahead of the star links for every score', () => {
    for (const stars of [1, 2, 3, 4, 5]) {
      const body = buildReviewRequestBody({
        tenantName: 'Acme Cleaning',
        reviewUrl,
        starLinks: starLinks.filter((link) => link.stars === stars || true),
      });
      expect(body.text).toContain(reviewUrl);
      expect(body.htmlBody).toContain(reviewUrl);
      expect(body.text.indexOf(reviewUrl)).toBeLessThan(body.text.indexOf('Rate this visit'));
      expect(body.htmlBody.indexOf(reviewUrl)).toBeLessThan(
        body.htmlBody.indexOf('Rate this visit'),
      );
      expect(body.text).not.toContain(tenantId);
      expect(body.text).not.toContain(visitId);
    }

    const withoutStars = buildReviewRequestBody({
      tenantName: 'Acme Cleaning',
      reviewUrl,
      starLinks: [],
    });
    expect(withoutStars.text).toContain(reviewUrl);
    expect(withoutStars.text).not.toContain('Rate this visit');
  });

  it('keeps the review link on the visit summary when stars are included', () => {
    const summary = buildVisitSummaryBody({
      tenantName: 'Acme Cleaning',
      doneItems: [{ label: 'Kitchen' }],
      photos: [],
      sharePhotos: false,
      reviewUrl,
      starLinks,
    });
    const followUp = visitFollowUpCopy({ reviewUrl, starLinks });
    expect(summary.text).toContain(reviewUrl);
    expect(summary.text.indexOf(reviewUrl)).toBeLessThan(summary.text.indexOf('Rate this visit'));
    expect(followUp.html.indexOf('Leave a review')).toBeLessThan(
      followUp.html.indexOf('Rate this visit'),
    );
    expect(summary.text).not.toContain(tenantId);
    expect(summary.htmlBody).not.toContain(visitId);
  });
});
