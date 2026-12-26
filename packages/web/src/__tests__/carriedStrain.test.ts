import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RecoveryStrainChart } from '../components/charts/RecoveryStrainChart';
import { RecoveryBreakdownCard } from '../components/today/RecoveryBreakdownCard';
import { RecoveryPanel } from '../components/today/RecoveryPanel';
import { TargetStrainCard } from '../components/today/TargetStrainCard';
import { StrainPanel } from '../components/today/StrainPanel';
import { demoApiRequest } from '../lib/demoData';
import type { DailyOverview, TrendsResponse } from '../lib/types';

const text = (html: string) =>
  html
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

const demo = () => demoApiRequest<DailyOverview>('/api/dashboard/today');
const strainText = (data: DailyOverview, lang: 'en' | 'zh-TW' = 'en') =>
  text(renderToString(createElement(StrainPanel, { lang, data })));

const carried = (d: DailyOverview, over: Partial<DailyOverview['runningStrain']>): DailyOverview => ({
  ...d,
  runningStrain: {
    strainPct: 88,
    strainIndex: 18.4,
    carriedIndex: 9.3,
    status: 'short_sleep',
    awakeHours: 10,
    sleptMin: 220,
    ...over,
  },
});

describe('carried strain and recovery on screen', () => {
  it('shows the running strain with no explanation under it', async () => {
    const d = await demo();
    const plain = strainText(carried(d, { status: 'rested', carriedIndex: 0 }));
    expect(plain).toContain('18.4');
    for (const status of ['short_sleep', 'awake', 'poor_sleep'] as const) {
      expect(strainText(carried(d, { status })), status).toBe(plain);
    }
  });

  it('shows a carried recovery without an explanation or an empty breakdown', async () => {
    const d = await demo();
    const data: DailyOverview = {
      ...d,
      bedtimePlan: null,
      recovery: {
        ...d.recovery,
        score: 40,
        zone: 'yellow',
        hrvComponent: null,
        rhrComponent: null,
        sleepComponent: null,
        breathComponent: null,
        sleepHrComponent: null,
        carried: { fromDate: '2026-06-14', awakeHours: 31.6 },
      },
    };
    const html = text(
      renderToString(createElement(RecoveryPanel, { lang: 'en', data, loading: false, onGoSettings: () => {} })),
    );
    expect(html).toContain('40%');
    expect(html).not.toContain('32h');
    expect(html).not.toContain('Recovery Breakdown');
  });

  it('shows the points taken off for lost sleep', async () => {
    const d = await demo();
    const html = text(
      renderToString(
        createElement(RecoveryBreakdownCard, {
          lang: 'en',
          data: { ...d, recovery: { ...d.recovery, sleepLossPenalty: 16 } },
        }),
      ),
    );
    expect(html).toContain('Sleep loss: -16 pts');
  });

  it('shows how much the sleep rating moved the score, only when it did', async () => {
    const d = await demo();
    const card = (sleepRatingAdjustment: number, lang: 'en' | 'zh-TW' = 'en') =>
      text(
        renderToString(
          createElement(RecoveryBreakdownCard, {
            lang,
            data: { ...d, recovery: { ...d.recovery, sleepRatingAdjustment } },
          }),
        ),
      );
    expect(card(-8)).toContain('How you feel: -8 pts');
    expect(card(2)).toContain('How you feel: +2 pts');
    expect(card(-8, 'zh-TW')).toContain('-8');
    expect(card(0)).not.toContain('How you slept');
  });

  it('does not explain a goal lowered by sleep loss', async () => {
    const d = await demo();
    const card = (capacityPct: number) =>
      text(
        renderToString(
          createElement(TargetStrainCard, { lang: 'en', target: { ...d.targetStrain, capacityPct } }),
        ),
      );
    expect(card(94)).toBe(card(100));
  });

  it('draws the running strain in Trends', async () => {
    const trends = await demoApiRequest<TrendsResponse>('/api/dashboard/trends?days=7');
    const points = trends.points.map((p) => ({ ...p, strainIndex: 1.1, runningStrainIndex: 19.9 }));
    const html = text(renderToString(createElement(RecoveryStrainChart, { points })));
    expect(html).toContain('19.9');
    expect(html).not.toContain('1.1 ');
  });
});
