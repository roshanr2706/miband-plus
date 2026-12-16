import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { HeroVitalsSection } from '../components/today/HeroVitalsSection';
import { copy, SUPPORTED_LANGUAGES } from '../lib/i18n';
import type { DailyOverview } from '../lib/types';

// Synthetic day.
const baseDay = {
  hrvMs: 48,
  restingHrBpm: 55,
  spo2Avg: null,
  steps: 6000,
  stepGoal: 8000,
  sleep: { score: 80, durationMin: 450 },
  strain: { strainPct: 30, strainIndex: 8.1 },
  recovery: { score: 74, zone: 'green', hrvDeltaPct: null, hrvBaseline: null, notes: [] },
} as unknown as DailyOverview;

const render = (day: DailyOverview) =>
  renderToString(createElement(HeroVitalsSection, { lang: 'en', data: day, loading: false })).replace(
    /<!--.*?-->/g,
    '',
  );

describe('Xiaomi active minutes and stand hours on Today', () => {
  it('shows them under Steps when the band sends them', () => {
    const html = render({ ...baseDay, activeMinutes: 34, activeMinutes7d: 180, standHours: 9 } as DailyOverview);
    expect(html).toContain('Active 34 min (180 min / 7d) · Stood 9 h');
  });

  it('shows nothing for bands without these streams', () => {
    const html = render({ ...baseDay, activeMinutes: null, activeMinutes7d: null, standHours: null } as DailyOverview);
    expect(html).not.toContain('data-xiaomi-activity');
  });

  it('has the strings in every language', () => {
    for (const { code } of SUPPORTED_LANGUAGES) {
      expect(copy[code].activeMinutesShort).toContain('{n}');
      expect(copy[code].activeMinutesShort).toContain('{w}');
      expect(copy[code].standHoursShort).toContain('{n}');
    }
  });
});
