import { describe, expect, it } from 'vitest';
import { MARKETING_FAQ, MARKETING_FEATURE_SHOWCASES } from '@/lib/marketing/homepageContent';

const QUESTIONS = [
  'Will a repeating schedule create two visits for the same time?',
  'Who hears about a cancellation?',
  'What happens if a card hold fails?',
  'Can I see quality next to revenue?',
  'Are features sold as add-ons?',
];

describe('homepage pain-point copy', () => {
  it('states the shipped workflows without counts, testimonials, or competitor names', () => {
    const answers = QUESTIONS.map((question) => {
      const item = MARKETING_FAQ.find((entry) => entry.question === question);
      expect(item?.answer).toBeTruthy();
      return item?.answer ?? '';
    });
    const text = [
      ...answers,
      ...MARKETING_FEATURE_SHOWCASES.flatMap((feature) => [
        feature.title,
        feature.description,
        ...feature.bullets,
      ]),
    ].join('\n');
    expect(text).toContain('next 60 days');
    expect(text).toContain('at risk');
    expect(text).toContain('quote close rate');
    expect(text).toContain('only prepaid extra');
    expect(text).not.toMatch(/jobber|housecall|swept|testimonial/i);
    expect(text).not.toMatch(/\d+\s+customers/i);
    expect(text).not.toMatch(/\d+%/);
  });
});
