import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DetectedActivitiesCard } from '../components/DetectedActivitiesCard';
import { copy, SUPPORTED_LANGUAGES } from '../lib/i18n';
import type { DatedDetectedActivity } from '../lib/types';

// Synthetic activity.
const ride: DatedDetectedActivity = {
  date: '2026-12-12',
  startTime: 1765519200,
  endTime: 1765520400,
  durationMin: 20,
  avgBpm: 134,
  peakBpm: 141,
  strainIndex: 6.4,
  rawTrimp: 30,
  zones: { zone1: 12, zone2: 8, zone3: 0, zone4: 0, zone5: 0 },
  steps: 60,
  stepsPerMin: 3,
  guess: 'cardio',
  kind: 'cardio',
  confirmed: false,
  bandActiveMinutes: 14,
  bandConfirmed: true,
};

const render = (activities: DatedDetectedActivity[], editable = true) =>
  renderToString(
    createElement(DetectedActivitiesCard, {
      lang: 'en',
      activities,
      ...(editable ? { onSaveLabel: async () => {} } : {}),
    }),
  ).replace(/<!--.*?-->/g, '');

describe('DetectedActivitiesCard', () => {
  it('shows the activity with its details and choices', () => {
    const html = render([ride]);
    expect(html).toContain('Detected Activity');
    expect(html).toContain('Cardio');
    expect(html).toContain('(guess)');
    expect(html).toContain('20 min · avg 134 bpm · strain 6.4 · 3 steps/min · band agrees');
    expect(html).toContain('>Confirm<');
    expect(html).toContain('>Change type<');
    expect(html).toContain('>Dismiss<');
  });

  it('hides Confirm once confirmed, hides buttons when read-only, and renders nothing when empty', () => {
    const confirmed = render([{ ...ride, kind: 'cycling', confirmed: true }]);
    expect(confirmed).toContain('Cycling');
    expect(confirmed).not.toContain('>Confirm<');
    expect(confirmed).not.toContain('(guess)');
    expect(render([ride], false)).not.toContain('>Dismiss<');
    expect(render([])).toBe('');
  });

  it('has every string in every language', () => {
    const keys = [
      'detectedActivitiesTitle',
      'detectedActivitiesHint',
      'detectedGuess',
      'detectedDuration',
      'detectedAvgHr',
      'detectedStrain',
      'detectedCadence',
      'detectedBandAgrees',
      'detectedConfirm',
      'detectedChangeType',
      'detectedDismiss',
      'detectedSaveFailed',
      'detectedKindWalking',
      'detectedKindRunning',
      'detectedKindCycling',
      'detectedKindCardio',
      'detectedKindOther',
    ] as const;
    for (const { code } of SUPPORTED_LANGUAGES) {
      for (const k of keys) expect(copy[code][k], `${code}.${k}`).toBeTruthy();
    }
  });
});
