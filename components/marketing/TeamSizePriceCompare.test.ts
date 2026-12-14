/**
 * @vitest-environment happy-dom
 */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { PLATFORM_TIER_ENTITLEMENTS } from '@/lib/billing/entitlements';
import { TeamSizePriceCompare } from './TeamSizePriceCompare';

let root: Root | null = null;

afterEach(() => {
  root?.unmount();
  root = null;
  document.body.innerHTML = '';
});

async function renderSlider() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(createElement(TeamSizePriceCompare));
  });
  return host;
}

function setRange(host: HTMLElement, value: string) {
  const input = host.querySelector('input[type="range"]');
  if (!(input instanceof HTMLInputElement)) {
    throw new Error('missing range input');
  }
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('TeamSizePriceCompare', () => {
  it('starts at 5 cleaners with published prices and the list-price footnote', async () => {
    const host = await renderSlider();
    const text = host.textContent ?? '';
    const starter = PLATFORM_TIER_ENTITLEMENTS.starter.monthlyPriceUsd;

    expect(text).toContain('5 cleaners');
    expect(text).toContain(`$${starter}/mo`);
    expect(text).toContain('Starter');
    expect(text).toContain('$165/mo');
    expect(text).toContain('Essentials');
    expect(text).toContain('$109/mo');
    expect(text).toContain('Pro: $39 + $14 per team member');
    expect(text).toContain('ZenMaid Starter is capped at 40 appointments a month.');
    expect(text).toContain(
      'Prices are list prices for monthly billing as of December 14, 2026, before taxes and add-ons.',
    );

    const input = host.querySelector('input[type="range"]');
    expect(input?.getAttribute('aria-valuetext')).toBe('5 cleaners');
    expect(input?.getAttribute('min')).toBe('1');
    expect(input?.getAttribute('max')).toBe('20');

    const links = [...host.querySelectorAll('a')].map((anchor) => anchor.getAttribute('href'));
    expect(links).toContain('/pricing');
    expect(links).toContain('https://www.getjobber.com/pricing/');
    expect(links).toContain('https://www.housecallpro.com/pricing/');
    expect(links).toContain('https://get.zenmaid.com/pricing');
  });

  it('updates the quoted plan when the slider moves to 10 cleaners', async () => {
    const host = await renderSlider();
    await act(async () => {
      setRange(host, '10');
    });

    const text = host.textContent ?? '';
    expect(text).toContain('10 cleaners');
    expect(text).toContain('Business');
    expect(text).toContain(`$${PLATFORM_TIER_ENTITLEMENTS.business.monthlyPriceUsd}/mo`);
    expect(text).toContain('Connect');
    expect(text).toContain('$299/mo');
    expect(text).not.toContain('Custom quote');
  });
});
