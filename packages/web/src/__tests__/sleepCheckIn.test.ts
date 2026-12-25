import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TodayView } from '../components/TodayView';
import { demoApiRequest } from '../lib/demoData';
import { copy, type Lang } from '../lib/i18n';
import { asksForSleepRating, readDismissedSleepCheckIn, storeDismissedSleepCheckIn } from '../lib/sleepCheckIn';
import type { DailyOverview } from '../lib/types';

const demo = () => demoApiRequest<DailyOverview>('/api/dashboard/today');
const noNight = (d: DailyOverview): DailyOverview => ({
  ...d,
  sleep: { ...d.sleep, hasOvernight: false, durationMin: 0 },
});

const render = (
  data: DailyOverview,
  over: Partial<Parameters<typeof TodayView>[0]> = {},
  lang: Lang = 'en',
) =>
  renderToString(
    createElement(TodayView, {
      lang,
      data,
      loading: false,
      selectedDate: data.date,
      todayDate: data.date,
      isToday: true,
      onShiftDate: () => {},
      onSelectDate: () => {},
      onGoToday: () => {},
      onGoSettings: () => {},
      deviceName: 'Band',
      initialSub: 'overview',
      onRateSleep: async () => {},
      onResetLearning: async () => {},
      ...over,
    }),
  );
const count = (html: string, s: string) => html.split(s).length - 1;

describe('the "how do you feel" banner', () => {
  it('asks on Today once the night is in, in every language', async () => {
    const d = { ...(await demo()), sleepRating: null };
    for (const lang of ['en', 'zh-TW', 'zh-CN'] as const) {
      const html = render(d, {}, lang);
      expect(count(html, copy[lang].sleepCheckInTitle)).toBe(1);
      expect(html).toContain(copy[lang].sleepRating1);
      expect(html).toContain(copy[lang].sleepRating5);
    }
  });

  it('is gone once answered, without a night, and on past days', async () => {
    const d = { ...(await demo()), sleepRating: null };
    const title = copy.en.sleepCheckInTitle;
    expect(render({ ...d, sleepRating: 4 })).not.toContain(title);
    expect(render(noNight(d))).not.toContain(title);
    expect(render(d, { isToday: false })).not.toContain(title);
    expect(render(d, { onRateSleep: undefined })).not.toContain(title);
  });

  it('does not depend on the missing band data banner', async () => {
    const d = { ...(await demo()), sleepRating: null };
    // The night synced and the band has been silent since: both are true, and both are said.
    expect(render(d, { bandGapReported: true })).toContain(copy.en.sleepCheckInTitle);
    // The band sent nothing for the night either: only the missing data is worth raising.
    expect(render(noNight(d), { bandGapReported: true })).not.toContain(copy.en.sleepCheckInTitle);
  });

  it('keeps the answer on the Recovery tab, where it can be changed', async () => {
    const d = await demo();
    const html = render({ ...d, sleepRating: 4 }, { initialSub: 'recovery' });
    expect(html).toContain(copy.en.sleepCheckInTitle);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Good</);
    expect(count(html, 'aria-pressed="true"')).toBe(1);
  });
});

describe('the score while the question is open', () => {
  const shows = (html: string, score: number) => html.includes(`>${Math.round(score)}%<`);

  it('waits for the answer on both tabs, then appears', async () => {
    const base = await demo();
    const d = { ...base, sleepRating: null, recovery: { ...base.recovery, score: 37 } };
    for (const initialSub of ['overview', 'recovery'] as const) {
      const open = render(d, { initialSub });
      expect(open).toContain(copy.en.sleepCheckInTitle);
      expect(shows(open, 37), initialSub).toBe(false);
      expect(shows(render({ ...d, sleepRating: 3 }, { initialSub }), 37), initialSub).toBe(true);
      expect(shows(render(d, { initialSub, isToday: false }), 37), initialSub).toBe(true);
    }
  });

  it('shows learning progress, then only a reset button', async () => {
    const d = { ...(await demo()), sleepRating: 3 };
    const learning = { answers: 5, needed: 21, active: false, offset: 0, lossScale: 1 };
    const html = (over: Partial<typeof learning>) =>
      render({ ...d, learning: { ...learning, ...over } }, { initialSub: 'recovery' });
    expect(html({})).toContain('Learning: 5/21');
    expect(html({})).not.toContain(copy.en.learningReset);
    for (const active of [false, true]) {
      const done = html({ answers: 30, active, offset: 3.2, lossScale: 0.85 });
      expect(done).toContain(copy.en.learningReset);
      expect(done).not.toContain('Learning:');
    }
  });
});

describe('dismissing the question', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lasts for that day only', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });
    const d = { ...(await demo()), sleepRating: null };
    expect(asksForSleepRating(d, true, readDismissedSleepCheckIn())).toBe(true);
    storeDismissedSleepCheckIn(d.date);
    expect(asksForSleepRating(d, true, readDismissedSleepCheckIn())).toBe(false);
    expect(asksForSleepRating({ ...d, date: '2099-01-01' }, true, readDismissedSleepCheckIn())).toBe(true);
  });
});

describe('demo mode', () => {
  it('saves a rating for the day', async () => {
    const { date } = await demo();
    await demoApiRequest('/api/sleep/rating', { method: 'PUT', body: JSON.stringify({ date, rating: 2 }) });
    expect((await demo()).sleepRating).toBe(2);
    await expect(
      demoApiRequest('/api/sleep/rating', { method: 'PUT', body: JSON.stringify({ date, rating: 0 }) }),
    ).rejects.toThrow('Invalid sleep rating payload.');
  });
});
