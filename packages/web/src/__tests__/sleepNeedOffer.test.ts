import { DEFAULT_USER_PROFILE } from '@miband-pulse/core';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProfileSettingsCard } from '../components/settings/ProfileSettingsCard';
import { PulseApiClient } from '../lib/api';
import { copy, SUPPORTED_LANGUAGES } from '../lib/i18n';
import type { SleepNeedOffer, UserProfileSettings } from '../lib/types';

const render = (profile: Partial<UserProfileSettings>, offer: SleepNeedOffer | null) =>
  renderToString(
    createElement(ProfileSettingsCard, {
      lang: 'en',
      api: new PulseApiClient(),
      initialLoading: false,
      initialProfile: { ...DEFAULT_USER_PROFILE, ...profile },
      sleepNeedOffer: offer,
      onChangeLang: () => {},
      onDataChanged: () => {},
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

  it('has the texts in every language', () => {
    for (const { code } of SUPPORTED_LANGUAGES) {
      expect(copy[code].sleepNeedOffer).toContain('{need}');
      expect(copy[code].sleepNeedOfferUse).toBeTruthy();
    }
  });
});
