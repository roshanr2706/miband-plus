import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SleepStagesCard } from '../components/today/SleepStagesCard';
import { copy, SUPPORTED_LANGUAGES } from '../lib/i18n';
import type { SleepAnalysisResult } from '../lib/types';

const render = (sampleDays: number) =>
  renderToString(
    createElement(SleepStagesCard, {
      lang: 'en',
      onGoSettings: () => {},
      sleep: {
        durationMin: 450,
        deepMin: 80,
        remMin: 100,
        lightMin: 270,
        awakeMin: 20,
        efficiency: 95,
        sleepNeedMin: 480,
        restorativePct: 40,
        regularity: {
          score: 90,
          bedtimeStdMin: 15,
          wakeTimeStdMin: 15,
          avgStdMin: 15,
          socialJetlagMin: null,
          sampleDays,
          status: 'consistent',
        },
      } as unknown as SleepAnalysisResult,
    }),
  ).replace(/<!--.*?-->/g, '');

describe('bedtime regularity tile', () => {
  it('is marked as an early estimate until it counts toward the score', () => {
    expect(render(7)).toContain('Early estimate');
    expect(render(7)).not.toContain('Steady');
    expect(render(8)).toContain('Steady');
    expect(render(8)).not.toContain('Early estimate');
  });

  it('says 20% and 8 nights in every language', () => {
    for (const { code } of SUPPORTED_LANGUAGES) {
      expect(copy[code].tipSleepRegularityDetail).toMatch(/20%/);
      expect(copy[code].tipSleepRegularityDetail).toMatch(/8/);
    }
  });
});
