import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FitnessTrendChart } from '../components/charts/FitnessTrendChart';
import { BackupCard } from '../components/settings/BackupCard';
import { demoApiRequest } from '../lib/demoData';
import { copy, SUPPORTED_LANGUAGES } from '../lib/i18n';
import type { TrendsResponse } from '../lib/types';

const text = (html: string) => html.replace(/<!--.*?-->/g, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

describe('fitness trend chart', () => {
  it('shows both views for runs in the demo', async () => {
    const { fitnessTrend } = await demoApiRequest<TrendsResponse>('/api/dashboard/trends?days=30');
    expect(fitnessTrend?.points.length).toBeGreaterThan(5);
    const html = text(renderToString(createElement(FitnessTrendChart, { lang: 'en', trend: fitnessTrend! })));
    expect(html).toContain(copy.en.fitnessTrendEfficiency);
    expect(html).toContain('mL/kg/min');
  }, 60_000);

  it('has no efficiency choice for walks', () => {
    const points = ['2026-12-01', '2026-12-08'].map((date, i) => ({ date, vo2Max: 40 + i, beatsPerKm: null }));
    const html = text(
      renderToString(createElement(FitnessTrendChart, { lang: 'en', trend: { points, vo2Change: 1, beatsChange: null } })),
    );
    expect(html).not.toContain(copy.en.fitnessTrendEfficiency);
    expect(html).toContain('+ 1 mL/kg/min'.replace('+ ', '+'));
  });
});

describe('backup card', () => {
  it('offers saving and restoring in every language', () => {
    for (const { code } of SUPPORTED_LANGUAGES) {
      const html = text(
        renderToString(createElement(BackupCard, { lang: code, adapter: {}, disabled: false, onRestored: () => {} })),
      );
      for (const key of ['backupTitle', 'backupHint', 'backupSave', 'backupRestore'] as const) {
        expect(html).toContain(copy[code][key].replace(/'/g, '&#x27;'));
      }
    }
  });
});
