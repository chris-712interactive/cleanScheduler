import { escapeHtmlLite } from '@/lib/email/escapeHtml';
import { emailButtonHtml } from '@/lib/email/transactionalEmailLayout';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';

export type VisitRatingStarLink = { stars: number; href: string };

/** Public apex URL. The path is the opaque token only. */
export function visitRatingStarLinks(token: string): VisitRatingStarLink[] {
  const origin = getPublicOrigin(null);
  const path = `${origin}/rate/${encodeURIComponent(token)}`;
  return [1, 2, 3, 4, 5].map((stars) => ({
    stars,
    href: `${path}?stars=${stars}`,
  }));
}

/**
 * Review link first, then optional star links.
 * The review URL is included whenever it is set. A rating does not hide it.
 */
export function visitFollowUpCopy(input: {
  reviewUrl: string | null;
  starLinks: VisitRatingStarLink[];
  brandColor?: string;
}): { text: string; html: string } {
  const textParts: string[] = [];
  const htmlParts: string[] = [];
  const reviewUrl = input.reviewUrl?.trim() || null;
  if (reviewUrl) {
    textParts.push(`Leave a review: ${reviewUrl}`);
    htmlParts.push(
      `<p>If you would like to share a public review, use the link below.</p>`,
      emailButtonHtml({ href: reviewUrl, label: 'Leave a review', color: input.brandColor }),
    );
  }
  if (input.starLinks.length > 0) {
    textParts.push(
      '',
      'Rate this visit:',
      ...input.starLinks.map((link) => `${link.stars} star: ${link.href}`),
    );
    const stars = input.starLinks
      .map(
        (link) =>
          `<a href="${escapeHtmlLite(link.href)}">${escapeHtmlLite(String(link.stars))}</a>`,
      )
      .join(' · ');
    htmlParts.push(`<p>Rate this visit: ${stars}</p>`);
  }
  return { text: textParts.join('\n'), html: htmlParts.join('') };
}

export function buildReviewRequestBody(input: {
  tenantName: string;
  reviewUrl: string;
  starLinks: VisitRatingStarLink[];
  brandColor?: string;
}): { subject: string; text: string; htmlBody: string } {
  const followUp = visitFollowUpCopy({
    reviewUrl: input.reviewUrl,
    starLinks: input.starLinks,
    brandColor: input.brandColor,
  });
  const subject = `How did we do? — ${input.tenantName}`;
  const text = [
    'Hi,',
    '',
    `Thank you for choosing ${input.tenantName}.`,
    '',
    followUp.text,
    '',
    'Thank you,',
    input.tenantName,
  ].join('\n');
  const htmlBody = `
    <p>Hi,</p>
    <p>Thank you for choosing <strong>${escapeHtmlLite(input.tenantName)}</strong>.</p>
    ${followUp.html}
    <p style="margin:0;">Thank you,<br/>${escapeHtmlLite(input.tenantName)}</p>
  `.trim();
  return { subject, text, htmlBody };
}
