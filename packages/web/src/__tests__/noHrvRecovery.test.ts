import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { HealthPanel } from '../components/today/HealthPanel';
import { RecoveryBreakdownCard } from '../components/today/RecoveryBreakdownCard';
import { RecoveryPanel } from '../components/today/RecoveryPanel';
import { demoApiRequest } from '../lib/demoData';
import { copy, SUPPORTED_LANGUAGES } from '../lib/i18n';
import type { DailyOverview } from '../lib/types';

// Synthetic day from a band without HRV.
const noHrvDay = {
  hrvMs: null,
  hasRecentHrv: false,
  restingHrBpm: 55,
  spo2Avg: null,
  steps: 6000,
  stepGoal: 8000,
  sleep: {
    score: 80,
    durationMin: 450,
    sleepNeedMin: 450,
    restorativePct: 42,
    breathRate: 14.2,
    hrDip: { nadirBpm: 50, nadirTimestamp: 0, nadirPct: 35, status: 'early' },
  },
  strain: { strainPct: 30, strainIndex: 8.1 },
  recovery: {
    score: 74,
    zone: 'green',
    calibrating: false,
    hrvComponent: null,
    rhrComponent: 72,
    sleepComponent: 80,
    hrvBaseline: null,
    rhrBaseline: { mean: 55.5, std: 1, count: 20 },
    hrvDeltaPct: null,
    rhrDeltaBpm: -0.5,
    spo2Penalty: 0,
    notes: ['no_hrv'],
    mode: 'no_hrv',
    breathComponent: 70,
    sleepHrBpm: 61,
    sleepHrComponent: 78,
    sleepHrBaseline: 62.3,
    breathBaseline: 14.1,
    weights: { rhr: 0.3, sleepHr: 0.25, sleep: 0.3, breath: 0.15 },
  },
} as unknown as DailyOverview;

// The Health view renders every vitals section, so lay the synthetic fields over a full demo day.
async function withDemo(partial: DailyOverview): Promise<DailyOverview> {
  const full = await demoApiRequest<DailyOverview>('/api/dashboard/today');
  return {
    ...full,
    ...partial,
    sleep: { ...full.sleep, ...partial.sleep },
    recovery: { ...full.recovery, ...partial.recovery },
    strain: { ...full.strain, ...partial.strain },
  } as DailyOverview;
}

const strip = (html: string) => html.replace(/<!--.*?-->/g, '');

describe('Recovery for bands without HRV (web)', () => {
  it('breakdown shows each part with the share of the score that core gave it', () => {
    const t = copy.en;
    const html = strip(
      renderToString(createElement(RecoveryBreakdownCard, { lang: 'en', data: noHrvDay })),
    );
    expect(html).not.toContain(t.hrvContrib);
    expect(html).toContain(t.breathContrib);
    expect(html).toContain(t.sleepHrContrib);
    for (const w of ['30%', '25%', '15%']) expect(html).toContain(w);
    expect(html).toContain('61 bpm');
    expect(html).toContain('62.3 bpm');
    expect(html).not.toContain('into the night');
  });

  it('shows the value that was compared when resting HR had no nights of its own kind', async () => {
    // Resting HR 72, judged by an average sleeping HR of 80 against a usual 63.
    const recovery = { ...noHrvDay.recovery, rhrBpm: 80, rhrDeltaBpm: 17 };
    recovery.rhrBaseline = { mean: 63, std: 2.5, count: 60 };
    const day = await withDemo({ ...noHrvDay, restingHrBpm: 72, recovery });
    const panel = { lang: 'en' as const, data: day, loading: false, onGoSettings: () => {} };
    for (const card of [
      createElement(RecoveryBreakdownCard, { lang: 'en', data: day }),
      createElement(RecoveryPanel, panel),
      createElement(HealthPanel, { lang: 'en', data: day, banners: null, onGoSettings: () => {} }),
    ]) {
      const html = strip(renderToString(card)).replace(/<[^>]*>/g, ' ');
      expect(html).toMatch(/\b80 +bpm/);
      expect(html).not.toMatch(/\b72 +bpm/);
    }
  });

  it('shows a reading whose baseline is too short as calibrating, without a number or a share', () => {
    const day = {
      ...noHrvDay,
      recovery: {
        ...noHrvDay.recovery,
        breathComponent: null,
        breathBaseline: null,
        weights: { rhr: 0.353, sleepHr: 0.294, sleep: 0.353 },
      },
    } as DailyOverview;
    const html = strip(
      renderToString(createElement(RecoveryBreakdownCard, { lang: 'en', data: day })),
    );
    for (const w of ['35%', '29%']) expect(html).toContain(w);
    expect(html).toContain(copy.en.healthCalibratingShort);
  });

  it('replaces the HRV tile with breathing rate on Today', async () => {
    const t = copy.en;
    const html = strip(
      renderToString(
        createElement(HealthPanel, {
          lang: 'en',
          data: await withDemo(noHrvDay),
          banners: null,
          onGoSettings: () => {},
        }),
      ),
    );
    expect(html).not.toContain(t.hrv);
    expect(html).toContain(t.breathContrib);
    expect(html).toContain('14.2');
  });

  it('has every new string in every language', () => {
    for (const { code } of SUPPORTED_LANGUAGES) {
      for (const key of [
        'breathContrib',
        'sleepHrContrib',
        'hrDipIntoNight',
      ] as const) {
        expect(copy[code][key].length).toBeGreaterThan(0);
      }
      expect(copy[code].hrDipIntoNight).toContain('{pct}');
    }
  });
});
