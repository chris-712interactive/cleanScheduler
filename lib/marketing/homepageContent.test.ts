import { describe, expect, it } from 'vitest';
import {
  HELP_CENTER_FAQ,
  MARKETING_FAQ,
  MARKETING_FEATURE_SHOWCASES,
  MARKETING_HOME_FAQ,
  marketingFeatureBulletText,
} from '@/lib/marketing/homepageContent';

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
        ...feature.bullets.map(marketingFeatureBulletText),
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

describe('homepage FAQ', () => {
  it('keeps a short homepage list and the full set on the help center FAQ', () => {
    expect(MARKETING_HOME_FAQ.length).toBeGreaterThanOrEqual(6);
    expect(MARKETING_HOME_FAQ.length).toBeLessThanOrEqual(8);
    expect(MARKETING_FAQ.length).toBeGreaterThan(MARKETING_HOME_FAQ.length);

    for (const item of MARKETING_HOME_FAQ) {
      expect(HELP_CENTER_FAQ.some((entry) => entry.question === item.question)).toBe(true);
    }

    for (const question of QUESTIONS) {
      expect(HELP_CENTER_FAQ.some((entry) => entry.question === question)).toBe(true);
    }
  });
});

describe('homepage SMS showcase', () => {
  it('uses an SMS preview instead of the reschedule screenshot', () => {
    const sms = MARKETING_FEATURE_SHOWCASES.find((feature) => feature.id === 'sms');
    expect(sms?.visual).toBe('sms');
    expect(sms?.imageSrc).toBeUndefined();
    expect(sms?.imageAlt.toLowerCase()).toContain('sms');
  });
});
