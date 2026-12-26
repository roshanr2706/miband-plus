import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ActivityView } from '../components/ActivityView';
import { HealthPanel } from '../components/today/HealthPanel';
import { WorkoutRow } from '../components/workouts/WorkoutRow';
import { demoApiRequest } from '../lib/demoData';
import { copy, SUPPORTED_LANGUAGES } from '../lib/i18n';
import type { DailyOverview, TrendsResponse } from '../lib/types';

/** What core gives someone of 22 who only walks. */
const roughFitness = (f: TrendsResponse['cardioFitness']): TrendsResponse['cardioFitness'] => ({
  ...f,
  vo2Max: 47.3,
  rating: null,
  fitnessAge: null,
  ageDelta: null,
  actualAge: 22,
  method: 'walking_calibrated',
  roughEstimate: true,
});

describe('VO2 max from walks under 30', () => {
  it('shows the number with a rough estimate label, and no fitness age', async () => {
    const trends = await demoApiRequest<TrendsResponse>('/api/dashboard/trends?days=30');
    const today = await demoApiRequest<DailyOverview>('/api/dashboard/today');
    const workout = trends.workouts[0];
    for (const { code } of SUPPORTED_LANGUAGES) {
      const t = copy[code];
      const activity = renderToString(
        createElement(ActivityView, {
          lang: code,
          trends: { ...trends, workouts: [], cardioFitness: roughFitness(trends.cardioFitness) },
          days: 30,
          onChangeDays: () => {},
        }),
      );
      const health = renderToString(
        createElement(HealthPanel, {
          lang: code,
          data: { ...today, cardioFitness: roughFitness(today.cardioFitness) },
          onGoSettings: () => {},
        } as Parameters<typeof HealthPanel>[0]),
      );
      const row = (vo2RoughEstimate?: boolean) =>
        renderToString(
          createElement(WorkoutRow, {
            lang: code,
            workout: { ...workout, vo2MaxEstimate: 47.3, vo2RoughEstimate },
            rowKey: 'w',
            compact: false,
            isExpanded: false,
            onToggleExpand: () => {},
          }),
        );
      for (const html of [activity, health]) {
        expect(html).toContain('47.3');
        expect(html).toContain(t.roughEstimate);
        expect(html).toContain(t.fitnessAgeNeedsRun);
        expect(html).not.toContain(t.cardioFitnessUncalibratedTitle);
      }
      expect(row(true)).toContain(t.roughEstimate);
      expect(row()).toContain('47.3');
      expect(row()).not.toContain(t.roughEstimate);
    }
  });
});
