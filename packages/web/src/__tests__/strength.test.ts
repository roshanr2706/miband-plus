import { STRENGTH_EXERCISES, MUSCLE_GROUPS } from '@miband-pulse/core';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ActivityView } from '../components/ActivityView';
import { LongRunWarning } from '../components/LongRunWarning';
import { StrengthSheet } from '../components/strength/StrengthSheet';
import { WorkoutRow } from '../components/workouts/WorkoutRow';
import { demoApiRequest } from '../lib/demoData';
import { copy, SUPPORTED_LANGUAGES } from '../lib/i18n';
import { exerciseName, fromDraft, muscleName, setText, toDraft } from '../lib/strength';
import type { StrengthResponse, TrendsResponse, WorkoutSummary } from '../lib/types';

const squat = { id: 'squat', label: null, muscle: null, sets: [{ reps: 5, kg: 82.5 }, { reps: 8, kg: null }] };

describe('strength log form', () => {
  it('has a name for every built-in exercise and muscle in every language', () => {
    for (const { code } of SUPPORTED_LANGUAGES) {
      for (const id of Object.keys(STRENGTH_EXERCISES)) expect(exerciseName(copy[code], { id, label: null })).not.toBe(id);
      for (const m of MUSCLE_GROUPS) expect(muscleName(copy[code], m)).not.toBe(m);
    }
  });

  it('reads what was typed, comma decimals included, and drops empty sets', () => {
    const draft = toDraft(squat);
    expect(fromDraft([draft])).toEqual([squat]);
    draft.sets = [{ kg: '62,5', reps: '6' }, { kg: '', reps: '' }];
    expect(fromDraft([draft])?.[0].sets).toEqual([{ reps: 6, kg: 62.5 }]);
    for (const bad of [{ kg: 'x', reps: '5' }, { kg: '50', reps: '5.5' }, { kg: '-1', reps: '5' }]) {
      expect(fromDraft([{ ...draft, sets: [bad] }])).toBeNull();
    }
    expect(fromDraft([])).toBeNull();
  });

  it('shows a saved session ready to edit', () => {
    const html = renderToString(
      createElement(StrengthSheet, {
        lang: 'en',
        initial: { startTime: 1_797_000_000, endTime: 1_797_003_600, date: '2026-12-11', effort: 8, exercises: [squat] },
        recent: [squat],
        onSave: async () => undefined,
        onDelete: async () => undefined,
        onClose: () => undefined,
      }),
    );
    expect(html).toContain('value="82.5"');
    expect(html).toContain('8<!-- -->/10');
    expect(html).toContain(copy.en.strengthDelete);
  });

  it('formats sets', () => {
    expect(squat.sets.map((s) => setText(s, squat.id))).toEqual(['82.5 kg × 5', '× 8']);
    expect(setText({ reps: 60, kg: null }, 'plank')).toBe('60 s');
  });
});

describe('new demo data on the Activity tab', () => {
  it('has strength sessions, a walking trend, short bursts and own-limit zones', async () => {
    const s = await demoApiRequest<StrengthResponse>('/api/strength');
    expect(s.sessions.length).toBeGreaterThan(0);
    const trends = await demoApiRequest<TrendsResponse>('/api/dashboard/trends?days=30');
    expect(trends.walkingHr?.weeks.length).toBeGreaterThanOrEqual(4);
    expect(trends.workouts.some((w) => w.hrZones)).toBe(true);
    const html = renderToString(
      createElement(ActivityView, { lang: 'en', trends, days: 30, onChangeDays: () => undefined }),
    );
    expect(html).toContain(copy.en.walkingHrTitle);
    expect(html).toContain(copy.en.longRunLimitLabel);
  });

  it('labels zones with their limits, or says they are Xiaomi’s', async () => {
    const trends = await demoApiRequest<TrendsResponse>('/api/dashboard/trends?days=30');
    const own = trends.workouts.find((w) => w.hrZones) as WorkoutSummary;
    const row = (workout: WorkoutSummary) =>
      renderToString(
        createElement(WorkoutRow, {
          workout,
          rowKey: 'k',
          lang: 'en',
          compact: false,
          isExpanded: true,
          onToggleExpand: () => undefined,
        }),
      );
    expect(row(own)).toContain(`Z2 ≥${own.hrZones!.bounds[1]}`);
    expect(row(own)).not.toContain(copy.en.workoutZonesFromXiaomi);
    expect(row({ ...own, hrZones: null })).toContain(copy.en.workoutZonesFromXiaomi);
  });

  it('words the long-run warning', () => {
    const html = renderToString(
      createElement(LongRunWarning, { lang: 'en', over: { date: '2026-12-20', distanceM: 10000, percent: 25 } }),
    );
    expect(html).toContain('25% longer');
  });
});
