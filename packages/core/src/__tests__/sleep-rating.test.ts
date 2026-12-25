import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NOTIFICATION_PREFS,
  type NotificationPrefs,
  parseSleepRatingPayload,
  planNotifications,
} from '../index.js';

describe('parseSleepRatingPayload', () => {
  const today = '2026-12-24';

  it('takes a whole rating from 1 to 5 for today or an earlier day', () => {
    expect(parseSleepRatingPayload({ date: today, rating: 1 }, today)).toEqual({ date: today, rating: 1 });
    expect(parseSleepRatingPayload({ date: '2026-12-20', rating: 5 }, today)).toEqual({
      date: '2026-12-20',
      rating: 5,
    });
  });

  it('rejects everything else', () => {
    for (const bad of [
      null,
      'x',
      {},
      { date: today },
      { date: today, rating: 0 },
      { date: today, rating: 6 },
      { date: today, rating: 2.5 },
      { date: today, rating: '3' },
      { date: '2026-12-25', rating: 3 },
      { date: '24/12/2026', rating: 3 },
    ]) {
      expect(parseSleepRatingPayload(bad, today), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe('the "how do you feel" notification', () => {
  const TZ = 'America/Dawson_Creek';
  const now = Math.floor(Date.parse('2026-12-24T09:00:00-07:00') / 1000);
  const on: NotificationPrefs = { ...DEFAULT_NOTIFICATION_PREFS, sleepCheckIn: true };
  const overview = (over: Record<string, unknown> = {}) =>
    ({
      date: '2026-12-24',
      recovery: { score: 72 },
      sleep: { hasOvernight: true, score: 85, durationMin: 432 },
      sleepRating: null,
      targetStrain: { minPct: 40, maxPct: 60, currentPct: 10, progressStatus: 'below' },
      healthMonitor: { status: 'normal', flaggedCount: 0 },
      bedtimePlan: null,
      ...over,
    }) as unknown as Parameters<typeof planNotifications>[0];
  const kinds = (o: ReturnType<typeof overview>, prefs = on, ledger = {}) =>
    planNotifications(o, prefs, ledger, now, TZ).immediate.map((n) => n.kind);

  it('asks once after the night has synced', () => {
    const plan = planNotifications(overview(), on, {}, now, TZ);
    expect(plan.immediate).toMatchObject([{ kind: 'sleep_check_in', values: {}, atSec: null }]);
    expect(kinds(overview(), on, plan.ledger)).toEqual([]);
  });

  it('asks after a skipped night, but not on a normal evening', () => {
    const awake = (awakeHours: number) =>
      overview({ sleep: { hasOvernight: false }, recovery: { score: 40, carried: { awakeHours } } });
    expect(kinds(awake(30))).toEqual(['sleep_check_in']);
    expect(kinds(awake(17))).toEqual([]);
  });

  it('takes the place of "recovery ready", so the score does not sway the answer', () => {
    const both = { ...on, recoveryReady: true };
    const plan = planNotifications(overview(), both, {}, now, TZ);
    expect(plan.immediate.map((n) => n.kind)).toEqual(['sleep_check_in']);
    expect(kinds(overview({ sleepRating: 4 }), both, plan.ledger)).toEqual([]);
    expect(kinds(overview({ sleepRating: 4 }), both)).toEqual(['recovery_ready']);
  });

  it('does not ask without a night, once answered, or when switched off', () => {
    expect(kinds(overview({ sleep: { hasOvernight: false, durationMin: 40 } }))).toEqual([]);
    expect(kinds(overview({ sleepRating: 3 }))).toEqual([]);
    expect(kinds(overview(), DEFAULT_NOTIFICATION_PREFS)).toEqual([]);
  });
});
