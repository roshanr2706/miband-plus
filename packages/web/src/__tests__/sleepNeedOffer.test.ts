import { DEFAULT_USER_PROFILE } from '@miband-pulse/core';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfileSettingsCard } from '../components/settings/ProfileSettingsCard';
import { PulseApiClient } from '../lib/api';
import { copy, SUPPORTED_LANGUAGES } from '../lib/i18n';
import type { SleepNeedOffer, UserProfileSettings } from '../lib/types';

// There is no DOM here, so taps are tested by calling the handler the rendered button was given.
const buttons = vi.hoisted(() => [] as Array<{ children?: unknown; onClick?: () => void }>);
vi.mock('react/jsx-dev-runtime', async (load) => {
  const real = await load<typeof import('react/jsx-dev-runtime')>();
  const jsxDEV: typeof real.jsxDEV = (type, props, ...rest) => {
    if (type === 'button') buttons.push(props as (typeof buttons)[number]);
    return real.jsxDEV(type, props, ...rest);
  };
  return { ...real, jsxDEV };
});
beforeEach(() => {
  buttons.length = 0;
});

const render = (profile: Partial<UserProfileSettings>, offer: SleepNeedOffer | null, api = new PulseApiClient(), onDataChanged = () => {}) =>
  renderToString(
    createElement(ProfileSettingsCard, {
      lang: 'en',
      api,
      initialLoading: false,
      initialProfile: { ...DEFAULT_USER_PROFILE, ...profile },
      sleepNeedOffer: offer,
      onChangeLang: () => {},
      onDataChanged,
    }),
  ).replace(/<!--.*?-->/g, '');

describe('sleep goal in Settings', () => {
  it('offers the goal from the person\'s own nights in one line with a button', () => {
    const html = render({}, { needMin: 525, nights: 62 });
    expect(html).toContain('Your own nights suggest a goal of 8h 45m.');
    expect(html).toContain('>Use it<');
  });

  it('shows nothing without an offer, or when it no longer fits the goal or age', () => {
    const text = 'Your own nights suggest';
    expect(render({}, null)).not.toContain(text);
    expect(render({ baseSleepNeedMin: 540, sleepNeedFromAge: undefined }, { needMin: 525, nights: 62 })).not.toContain(text);
    expect(render({ age: 70 }, { needMin: 525, nights: 62 })).not.toContain(text);
  });

  it('shows the goal for the age while none was saved, and lists the longest recommended goal', () => {
    expect(render({ age: 15 }, null)).toContain('<option value="540" selected="">');
    expect(render({ age: 15, baseSleepNeedMin: 450, sleepNeedFromAge: undefined }, null)).toContain(
      '<option value="450" selected="">',
    );
    expect(render({ age: 11 }, null)).toContain('<option value="660">');
  });

  const GUIDELINE = 'The middle of the guideline for your age is';
  const saved = (age: number, baseSleepNeedMin: number) => ({ age, baseSleepNeedMin, sleepNeedFromAge: undefined });

  it('shows the guideline for the age when the saved goal is at least 30 minutes below it', () => {
    const html = render(saved(34, 450), null);
    expect(html).toContain(`${GUIDELINE} 8h.`);
    expect(html).toContain('>Use it<');
    expect(render(saved(15, 450), null)).toContain(`${GUIDELINE} 9h.`);
    expect(render(saved(11, 540), null)).toContain(`${GUIDELINE} 10h.`);
    expect(render(saved(70, 420), null)).toContain(`${GUIDELINE} 7h 30m.`);
  });

  it('shows no guideline near or above it, without a saved goal, or next to an offer', () => {
    expect(render(saved(34, 465), null)).not.toContain(GUIDELINE);
    expect(render(saved(34, 540), null)).not.toContain(GUIDELINE);
    expect(render(saved(70, 435), null)).not.toContain(GUIDELINE);
    expect(render({ age: 15 }, null)).not.toContain(GUIDELINE);
    const both = render(saved(34, 450), { needMin: 525, nights: 62 });
    expect(both).toContain('Your own nights suggest');
    expect(both).not.toContain(GUIDELINE);
  });

  it('saves only the goal when "Use it" is tapped, and nothing before that', async () => {
    for (const [offer, needMin] of [[{ needMin: 525, nights: 62 }, 525], [null, 480]] as const) {
      buttons.length = 0;
      const api = new PulseApiClient();
      const update = vi.spyOn(api, 'updateSettings').mockResolvedValue({ profile: DEFAULT_USER_PROFILE } as never);
      const changed = vi.fn();
      render(saved(34, 450), offer, api, changed);
      expect(update).not.toHaveBeenCalled();
      const use = buttons.filter((b) => b.children === 'Use it');
      expect(use).toHaveLength(1);
      use[0].onClick!();
      await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
      expect(update.mock.calls).toEqual([[{ baseSleepNeedMin: needMin }]]);
    }
  });

  it('has the texts in every language', () => {
    for (const { code } of SUPPORTED_LANGUAGES) {
      expect(copy[code].sleepNeedOffer).toContain('{need}');
      expect(copy[code].sleepNeedGuideline).toContain('{need}');
      expect(copy[code].sleepNeedOfferUse).toBeTruthy();
    }
  });
});
