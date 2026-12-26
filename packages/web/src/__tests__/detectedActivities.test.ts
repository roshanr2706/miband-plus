import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DetectedActivitiesCard,
  DetectedActivitySheet,
} from '../components/DetectedActivitiesCard';
import { effortHex } from '../components/EffortPicker';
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

const strip = (html: string) => html.replace(/<!--.*?-->/g, '');

const renderCard = (activities: DatedDetectedActivity[], editable = true) =>
  strip(
    renderToString(
      createElement(DetectedActivitiesCard, {
        lang: 'en',
        activities,
        ...(editable ? { onSaveLabel: async () => {} } : {}),
      }),
    ),
  );

const renderSheet = (activity: DatedDetectedActivity, editable = true) =>
  strip(
    renderToString(
      createElement(DetectedActivitySheet, {
        lang: 'en',
        activity,
        onClose: () => {},
        ...(editable ? { onSave: async () => {} } : {}),
      }),
    ),
  );

describe('DetectedActivitiesCard', () => {
  it('lists the activity as a plain activity row, with no guess wording', () => {
    const html = renderCard([ride]);
    expect(html).toContain('Auto-tracked');
    expect(html).toContain('Cardio');
    expect(html).toContain('0:20');
    expect(html).not.toContain('guess');
    expect(html).not.toContain('Confirm');
    // The row opens the activity sheet.
    expect(html).toMatch(/<button[^>]*type="button"[^>]*>.*Cardio/);
    expect(renderCard([])).toBe('');
  });

  it('shows the effort rating and a note marker on the row once set', () => {
    const html = renderCard([{ ...ride, confirmed: true, effort: 7, note: 'hills' }]);
    expect(html).toContain('Effort 7/10');
    expect(html).toContain('aria-label="Notes"');
    expect(renderCard([ride])).not.toContain('Effort');
  });
});

describe('DetectedActivitySheet', () => {
  it('shows the numbers, type choices, effort scale and note box', () => {
    const html = renderSheet({ ...ride, effort: 8, note: 'Felt strong' });
    expect(html).toContain('data-activity-sheet="true"');
    for (const text of ['Duration', 'Avg HR', '134', '141', '6.4', 'Heart rate zones']) {
      expect(html).toContain(text);
    }
    for (const k of ['Walk', 'Run', 'Cycling', 'Cardio', 'Other']) expect(html).toContain(k);
    expect(html).toContain('How hard was it?');
    expect(html.match(/role="radio"/g)).toHaveLength(10);
    expect(html).toContain('8/10 · Hard');
    expect(html).toContain('Felt strong');
    expect(html).toContain('>Save<');
    expect(html).toContain('>Not an activity<');
  });

  it('is read-only without a save handler', () => {
    const html = renderSheet(ride, false);
    expect(html).not.toContain('>Save<');
    expect(html).not.toContain('8/10');
  });

  it('colours effort from calm to hard', () => {
    expect(effortHex(1)).not.toBe(effortHex(10));
    expect(effortHex(5)).toBe(effortHex(6));
  });

  it('has every string in every language', () => {
    const keys = [
      'detectedActivitiesTitle',
      'detectedCadence',
      'detectedSaveFailed',
      'detectedKindWalking',
      'detectedKindRunning',
      'detectedKindCycling',
      'detectedKindCardio',
      'detectedKindOther',
      'activityType',
      'activityEffort',
      'activityEffortShort',
      'effortVeryEasy',
      'effortEasy',
      'effortModerate',
      'effortHard',
      'effortMax',
      'activityNote',
      'activityNotePlaceholder',
      'activitySave',
      'activityNotActivity',
      'activityClose',
      'activityDuration',
    ] as const;
    for (const { code } of SUPPORTED_LANGUAGES) {
      for (const k of keys) expect(copy[code][k], `${code}.${k}`).toBeTruthy();
    }
  });
});
