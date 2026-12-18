import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MetricComparisonCard } from '../components/MetricComparisonCard';
import { HeroVitalsSection } from '../components/today/HeroVitalsSection';
import { RecoveryBreakdownCard } from '../components/today/RecoveryBreakdownCard';
import { demoApiRequest } from '../lib/demoData';
import type { DailyOverview, TrendsResponse } from '../lib/types';

/** Demo Today data as a band that records no HRV would produce it. */
async function noHrvOverview(): Promise<DailyOverview> {
  const d = await demoApiRequest<DailyOverview>('/api/dashboard/today');
  return {
    ...d,
    hrvMs: null,
    recovery: {
      ...d.recovery,
      mode: 'no_hrv',
      hrvComponent: null,
      hrvBaseline: null,
      hrvDeltaPct: null,
    },
  };
}

const text = (html: string) => html.replace(/<[^>]+>/g, ' ');

describe('bands without HRV show no HRV blanks', () => {
  it('Today vitals show breathing rate instead of an HRV tile, or no tile at all', async () => {
    const d = await noHrvOverview();
    const html = text(
      renderToString(createElement(HeroVitalsSection, { lang: 'en', data: d, loading: false })),
    );
    expect(html).not.toContain('Overnight HRV');
    if (d.sleep.breathRate != null) expect(html).toContain(String(d.sleep.breathRate));

    // A band that normally records HRV, on a night with neither HRV nor breathing rate.
    const bare = { ...d, recovery: { ...d.recovery, mode: 'hrv' as const }, sleep: { ...d.sleep, breathRate: null } };
    const bareHtml = text(
      renderToString(createElement(HeroVitalsSection, { lang: 'en', data: bare, loading: false })),
    );
    expect(bareHtml).not.toContain('Overnight HRV');
    expect(bareHtml).not.toContain('Breathing');
  });

  it('an HRV-mode night with no HRV drops the HRV row from the breakdown', async () => {
    const d = await noHrvOverview();
    const hrvModeNight = { ...d, recovery: { ...d.recovery, mode: 'hrv' as const } };
    const html = text(renderToString(createElement(RecoveryBreakdownCard, { lang: 'en', data: hrvModeNight })));
    expect(html).not.toContain('Overnight HRV');

    const withHrv = await demoApiRequest<DailyOverview>('/api/dashboard/today');
    expect(text(renderToString(createElement(RecoveryBreakdownCard, { lang: 'en', data: withHrv })))).toContain(
      'Overnight HRV',
    );
  });

  it('the Trends comparison leaves HRV out of rows and the footer when the range has none', async () => {
    const trends = await demoApiRequest<TrendsResponse>('/api/dashboard/trends?days=30');
    const comparison = trends.periodComparison!;
    const forced = { ...comparison, excludedMetrics: [...comparison.excludedMetrics, 'hrv' as const] };
    const without = text(
      renderToString(createElement(MetricComparisonCard, { lang: 'en', comparison: forced, hasHrv: false })),
    );
    expect(without).not.toMatch(/\bHRV\b/);
    const withHrv = text(renderToString(createElement(MetricComparisonCard, { lang: 'en', comparison })));
    expect(withHrv).toMatch(/\bHRV\b/);
  });
});
