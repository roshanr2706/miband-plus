import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RecoveryStrainChart } from '../components/charts/RecoveryStrainChart';
import { HealthPanel } from '../components/today/HealthPanel';
import { OverviewPanel } from '../components/today/OverviewPanel';
import { RecoveryPanel } from '../components/today/RecoveryPanel';
import { StrainPanel } from '../components/today/StrainPanel';
import { TodayView } from '../components/TodayView';
import { demoApiRequest } from '../lib/demoData';
import { copy } from '../lib/i18n';
import type { DailyOverview, TrendsResponse } from '../lib/types';

const t = copy.en;
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ');

const today = () => demoApiRequest<DailyOverview>('/api/dashboard/today');

/** Demo Today after a night with no sleep: the band was worn, but nothing overnight exists. */
async function skippedNight(): Promise<DailyOverview> {
  const d = await today();
  return {
    ...d,
    hrvMs: null,
    hrvRange: null,
    restingHrBpm: null,
    lastRestingHr: { bpm: 52, date: '2026-12-22' },
    spo2Avg: null,
    recovery: {
      ...d.recovery,
      score: null,
      zone: 'pending',
      hrvComponent: null,
      rhrComponent: null,
      sleepComponent: null,
      breathComponent: null,
      sleepHrComponent: null,
      hrvDeltaPct: null,
      rhrDeltaBpm: null,
    },
    sleep: {
      ...d.sleep,
      durationMin: 0,
      score: null,
      hasOvernight: false,
      bedtimeTs: null,
      wakeTimeTs: null,
      naps: [],
      breathRate: null,
    },
    healthMonitor: {
      ...d.healthMonitor,
      status: 'calibrating',
      reasonCodes: [],
      signals: d.healthMonitor.signals.map((s) => ({
        ...s,
        value: null,
        severity: 'no_data' as const,
      })),
    },
  };
}

/** Demo Today on a day the band was never worn (or has not synced). */
async function bandOff(): Promise<DailyOverview> {
  const d = await skippedNight();
  return {
    ...d,
    steps: 0,
    stress: { ...d.stress, sampleCount: 0, avg: null, latest: null, level: null },
    stressSeries: [],
    heartRateSeries: [],
    workouts: [],
    detectedActivities: [],
    strain: { ...d.strain, strainIndex: 0, strainPct: 0, rawTrimp: 0, peakBpm: null, avgBpm: null },
  };
}

const overview = (d: DailyOverview) =>
  renderToString(
    createElement(OverviewPanel, { lang: 'en', data: d, banners: null, onOpen: () => {} }),
  );
const health = (d: DailyOverview) =>
  renderToString(
    createElement(HealthPanel, { lang: 'en', data: d, banners: null, onGoSettings: () => {} }),
  );
const todayView = (d: DailyOverview, isToday = true, bandGapReported = false) =>
  renderToString(
    createElement(TodayView, {
      lang: 'en',
      data: d,
      loading: false,
      selectedDate: d.date,
      todayDate: d.date,
      isToday,
      bandGapReported,
      onShiftDate: () => {},
      onSelectDate: () => {},
      onGoToday: () => {},
      onGoSettings: () => {},
      deviceName: null,
      initialSub: 'overview',
    }),
  );

describe('screens on days with missing data', () => {
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'window');
  beforeEach(() => {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        location: { search: '' },
        matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      },
    });
  });
  afterEach(() => {
    if (prev) Object.defineProperty(globalThis, 'window', prev);
    else delete (globalThis as { window?: unknown }).window;
  });

  it('home rings and monitors stay buttons but have no arrows', async () => {
    const html = overview(await today());
    for (const label of [t.sleep, t.recovery, t.strain, t.healthMonitorTitle, t.stressMonitor]) {
      const button = html.split('<button').find((b) => text(`<${b}`).includes(label));
      expect(button, label).toBeTruthy();
      expect(button, label).not.toContain('lucide-chevron-right');
    }
  });

  it('home hides the health monitor until a signal can be judged', async () => {
    const d = await today();
    expect(text(overview(d))).toContain(t.healthMonitorTitle);
    const skipped = text(overview(await skippedNight()));
    expect(skipped).not.toContain(t.healthMonitorTitle);
    expect(skipped).toContain(t.stressMonitor);
    const off = text(overview(await bandOff()));
    expect(off).not.toContain(t.healthMonitorTitle);
    expect(off).not.toContain(t.stressMonitor);
    expect(off).not.toContain(t.todaysActivities);
  });

  it('vitals leave out 0 steps on a band-off day but keep the dated resting HR', async () => {
    const html = text(health({ ...(await bandOff()), activeMinutes: null, standHours: null }));
    expect(html).toContain('Resting HR (Dec 22)');
    expect(html).not.toContain(`${t.steps} 0`);
  });

  it('vitals show the last resting HR with its date after a skipped night', async () => {
    const html = text(health(await skippedNight()));
    expect(html).toContain('Resting HR (Dec 22)');
    expect(html).toContain('52 bpm');
    expect(html).not.toContain(t.spo2);
    expect(html).toContain(t.steps);
  });

  it('vitals drop the resting HR tile when there was never one, and collapse with nothing at all', async () => {
    const never = { ...(await skippedNight()), lastRestingHr: null };
    expect(text(health(never))).not.toContain(t.rhr);
    const none = text(
      health({ ...(await bandOff()), lastRestingHr: null, activeMinutes: null, standHours: null }),
    );
    expect(none).toContain(t.vitalsTitle);
    expect(none).toContain(t.notRecordedYet);
    expect(none).not.toContain(t.stepGoalRemaining.split('{n}')[1]);
    expect(none).not.toContain(t.hrCurve);
  });

  it('strain reads as missing, not 0, when there is no heart rate', async () => {
    const off = await bandOff();
    const strain = text(renderToString(createElement(StrainPanel, { lang: 'en', data: off })));
    expect(strain).not.toContain('0.0');
    expect(strain).not.toContain(t.stressMonitor);
    expect(text(overview(off))).not.toContain('0.0');
  });

  it('the recovery breakdown is hidden when nothing feeds it', async () => {
    const render = (d: DailyOverview) =>
      text(
        renderToString(
          createElement(RecoveryPanel, {
            lang: 'en',
            data: d,
            loading: false,
            onGoSettings: () => {},
          }),
        ),
      );
    expect(render(await today())).toContain(t.recoveryBreakdown);
    expect(render(await skippedNight())).not.toContain(t.recoveryBreakdown);
  });

  it('says so once when a day has no band data, and only then', async () => {
    const off = await bandOff();
    expect(text(todayView(off))).toContain(t.noBandDataToday);
    expect(text(todayView(off, false))).toContain(t.noBandDataPast);
    // The banner after a sync already says it for today.
    expect(text(todayView(off, true, true))).not.toContain(t.noBandDataToday);
    expect(text(todayView(off, false, true))).toContain(t.noBandDataPast);
    const disconnected = text(todayView({ ...off, miConnected: false }));
    expect(disconnected).not.toContain(t.noBandDataToday);
    // Awake all night with the band on is not a band-off day.
    expect(text(todayView(await skippedNight()))).not.toContain(t.noBandDataToday);
    expect(text(todayView(await today()))).not.toContain(t.noBandDataToday);
  });

  it('gives no training advice for a past day the band recorded nothing', async () => {
    const html = todayView(await bandOff(), false);
    const past = text(html);
    expect(html).not.toContain('data-daily-summary');
    expect(past).not.toContain(t.dailyOutlook);
    // Today can still sync, and a skipped night with the band on keeps its advice.
    expect(text(todayView(await bandOff()))).toContain(t.dailyOutlook);
    expect(text(todayView(await skippedNight(), false))).toContain(t.dailyOutlook);
  });

  it('the Trends chart breaks the strain line on days without heart rate', async () => {
    const { points } = await demoApiRequest<TrendsResponse>('/api/dashboard/trends?days=7');
    const chart = (pts: typeof points) =>
      renderToString(createElement(RecoveryStrainChart, { points: pts }));
    const nodes = (html: string) => (html.match(/r="3\.4"/g) ?? []).length;
    expect(nodes(chart(points))).toBe(7);
    const gap = points.map((p, i) =>
      i === 3 ? { ...p, hasHrData: false, strainPct: 0, strainIndex: 0 } : p,
    );
    expect(nodes(chart(gap))).toBe(6);
    expect(
      (
        chart(gap)
          .match(/ d="([^"]*)"/)?.[1]
          .match(/M/g) ?? []
      ).length,
    ).toBe(2);
  });
});
