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
  it('shows the running strain and why some is left over', async () => {
    const d = await demo();
    const short = strainText(carried(d, {}));
    expect(short).toContain('18.4');
    expect(short).toContain('9.3 carried over after 3h 40m of sleep');
    expect(strainText(carried(d, { status: 'awake', awakeHours: 29.2 }))).toContain(
      '9.3 carried over, awake 29h',
    );
    expect(strainText(carried(d, { status: 'poor_sleep' }))).toContain('9.3 carried over after restless sleep');
  });

  it('adds no line when nothing is carried', async () => {
    expect(strainText(carried(await demo(), { status: 'rested', carriedIndex: 0 }))).not.toContain('carried over');
  });

  it('says a carried recovery comes from an earlier day and drops the empty breakdown', async () => {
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
        hrDipComponent: null,
        carried: { fromDate: '2026-06-14', awakeHours: 31.6 },
      },
    };
    const html = text(
      renderToString(createElement(RecoveryPanel, { lang: 'en', data, loading: false, onGoSettings: () => {} })),
    );
    expect(html).toContain('No sleep since your last score, awake 32h');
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
    expect(html).toContain('Recent sleep loss -16 pts');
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
    expect(card(-8)).toContain('How you slept: -8 pts');
    expect(card(2)).toContain('How you slept: +2 pts');
    expect(card(-8, 'zh-TW')).toContain('-8');
    expect(card(0)).not.toContain('How you slept');
  });

  it('says how much sleep loss lowers exercise capacity, only when it does', async () => {
    const d = await demo();
    const card = (capacityPct: number) =>
      text(
        renderToString(
          createElement(TargetStrainCard, { lang: 'en', target: { ...d.targetStrain, capacityPct } }),
        ),
      );
    expect(card(94)).toContain('After recent sleep loss you can do about 94% of your usual.');
    expect(card(100)).not.toContain('sleep loss');
  });

  it('draws the running strain in Trends', async () => {
    const trends = await demoApiRequest<TrendsResponse>('/api/dashboard/trends?days=7');
    const points = trends.points.map((p) => ({ ...p, strainIndex: 1.1, runningStrainIndex: 19.9 }));
    const html = text(renderToString(createElement(RecoveryStrainChart, { points })));
    expect(html).toContain('19.9');
    expect(html).not.toContain('1.1 ');
  });
});
