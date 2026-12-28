import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TodayView } from '../components/TodayView';
import { demoApiRequest } from '../lib/demoData';
import { copy } from '../lib/i18n';
import type { DailyOverview } from '../lib/types';

/** The word beside the stress number describes that number, not the day's average. */
describe('stress tile', () => {
  const render = (data: DailyOverview, sub: 'overview' | 'strain') =>
    renderToString(
      createElement(TodayView, {
        lang: 'en', data, loading: false, selectedDate: data.date, todayDate: data.date, isToday: true,
        onShiftDate: () => {}, onSelectDate: () => {}, onGoToday: () => {}, onGoSettings: () => {},
        deviceName: 'Band', initialSub: sub,
      }),
    );
  const word = (html: string, value: number) =>
    new RegExp(`>${value}</span><span class="[^"]*">([^<]+)</span>`).exec(html)?.[1];

  it.each(['overview', 'strain'] as const)('names the level of the latest value on %s', async (sub) => {
    const day = await demoApiRequest<DailyOverview>('/api/dashboard/today');
    const at = (latest: number) => ({ ...day, stress: { ...day.stress!, latest, avg: 44, level: 'normal' as const } });
    expect(word(render(at(21), sub), 21)).toBe(copy.en.stressRelaxed);
    expect(word(render(at(44), sub), 44)).toBe(copy.en.stressNormal);
    expect(word(render(at(63), sub), 63)).toBe(copy.en.stressModerate);
    expect(word(render(at(91), sub), 91)).toBe(copy.en.stressHigh);
  });
});
