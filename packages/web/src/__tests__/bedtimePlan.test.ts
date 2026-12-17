import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BedtimePlanCard } from '../components/today/BedtimePlanCard';
import { formatMinuteOfDay, parseMinuteOfDay } from '../lib/format';
import { copy, SUPPORTED_LANGUAGES } from '../lib/i18n';
import type { BedtimePlan } from '../lib/types';

const plan: BedtimePlan = {
  forDate: '2026-12-13',
  wakeTimeMin: 405,
  wakeSource: 'usual',
  sleepNeedMin: 470,
  timeInBedMin: 537,
  bedtimeMin: 21 * 60 + 50,
  efficiencyPct: 90,
  latencyMin: 15,
};
const render = (p: BedtimePlan, editable = true) =>
  renderToString(
    createElement(BedtimePlanCard, { lang: 'en', plan: p, ...(editable ? { onSetWake: async () => {} } : {}) }),
  ).replace(/<!--.*?-->/g, '');

describe('BedtimePlanCard', () => {
  it('shows the bedtime, wake time, source and durations', () => {
    const html = render(plan);
    expect(html).toContain('21:50');
    expect(html).toContain('Wake 06:45 (your usual) · 7h 50m of sleep needed · 8h 57m in bed');
    expect(html).toContain('>Change wake time<');
    expect(html).not.toContain('>Use usual time<');
  });

  it('offers going back to the usual time only after an override, and no buttons when read-only', () => {
    expect(render({ ...plan, wakeSource: 'override' })).toContain('>Use usual time<');
    expect(render({ ...plan, wakeSource: 'override' })).toContain('set for tomorrow');
    expect(render(plan, false)).not.toContain('>Change wake time<');
  });

  it('formats and parses times of day', () => {
    expect(formatMinuteOfDay(0)).toBe('00:00');
    expect(formatMinuteOfDay(1439)).toBe('23:59');
    expect(formatMinuteOfDay(-10)).toBe('23:50');
    expect(parseMinuteOfDay('06:45')).toBe(405);
    expect(parseMinuteOfDay('24:00')).toBeNull();
    expect(parseMinuteOfDay('nope')).toBeNull();
  });

  it('has every string in every language', () => {
    const keys = Object.keys(copy.en).filter((k) => k.startsWith('bedtime'));
    expect(keys.length).toBe(13);
    for (const { code } of SUPPORTED_LANGUAGES) {
      for (const k of keys) expect(copy[code][k as keyof typeof copy.en], `${code}.${k}`).toBeTruthy();
    }
  });
});
