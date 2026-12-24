import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NOTIFICATION_PREFS,
  DEFAULT_USER_PROFILE,
  formatDateInTz,
  getLocalMinutesOfDay,
  localTimeToEpochSec,
  NOTIFICATION_IDS,
  normalizeUserProfilePatch,
  planNotifications,
} from '../index.js';

const TZ = 'Asia/Taipei';
const ALL_ON = { recoveryReady: true, bedtime: true, strainTarget: true, warningSigns: true, sleepCheckIn: false };
const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);

// Synthetic overview with only the fields the planner reads.
function overview(over: Record<string, unknown> = {}) {
  return {
    date: '2026-12-12',
    recovery: { score: 72 },
    sleep: { hasOvernight: true, score: 85 },
    strain: { strainPct: 20 },
    targetStrain: { minPct: 40, maxPct: 60, currentPct: 48, progressStatus: 'in_zone' },
    healthMonitor: { status: 'normal', flaggedCount: 0 },
    bedtimePlan: { forDate: '2026-12-13', bedtimeMin: 22 * 60 + 10, wakeTimeMin: 405, sleepNeedMin: 450 },
    ...over,
  } as unknown as Parameters<typeof planNotifications>[0];
}

describe('localTimeToEpochSec', () => {
  it('converts local wall-clock time, including across DST changes', () => {
    expect(localTimeToEpochSec('2026-12-12', 22 * 60 + 10, TZ)).toBe(at('2026-12-12T22:10:00+08:00'));
    for (const [date, min, tz] of [
      ['2026-03-08', 23 * 60, 'America/New_York'], // spring-forward day
      ['2026-11-01', 21 * 60 + 30, 'America/New_York'], // fall-back day
      ['2026-06-01', 0, 'Asia/Kolkata'],
    ] as const) {
      const sec = localTimeToEpochSec(date, min, tz);
      expect(formatDateInTz(sec, tz)).toBe(date);
      expect(getLocalMinutesOfDay(sec, tz)).toBe(min);
    }
  });
});

describe('planNotifications', () => {
  const now = at('2026-12-12T09:00:00+08:00');

  it('sends recovery, strain and warning once a day and schedules tonight\'s bedtime', () => {
    const plan = planNotifications(
      overview({ healthMonitor: { status: 'alert', flaggedCount: 3 } }),
      ALL_ON,
      {},
      now,
      TZ,
    );
    expect(plan.immediate.map((n) => [n.kind, n.values])).toEqual([
      ['recovery_ready', { recovery: 72, sleep: 85 }],
      ['strain_target', { strain: 48, min: 40, max: 60 }],
      ['warning_signs', { count: 3 }],
    ]);
    expect(plan.ledger).toEqual({ recovery_ready: '2026-12-12', strain_target: '2026-12-12', warning_signs: '2026-12-12' });
    expect(plan.bedtime).toMatchObject({ id: NOTIFICATION_IDS.bedtime, atSec: at('2026-12-12T22:10:00+08:00') });

    const again = planNotifications(overview({ healthMonitor: { status: 'alert', flaggedCount: 3 } }), ALL_ON, plan.ledger, now + 3600, TZ);
    expect(again.immediate).toEqual([]);
    expect(again.bedtime).not.toBeNull();
    // A new day sends again.
    const tomorrow = planNotifications(overview({ date: '2026-12-13' }), ALL_ON, plan.ledger, now + 86400, TZ);
    expect(tomorrow.immediate.map((n) => n.kind)).toEqual(['recovery_ready', 'strain_target']);
  });

  it('respects each switch and skips what is not due', () => {
    expect(planNotifications(overview(), DEFAULT_NOTIFICATION_PREFS, {}, now, TZ)).toEqual({ immediate: [], bedtime: null, ledger: {} });
    const notDue = planNotifications(
      overview({
        recovery: { score: null },
        targetStrain: { minPct: 40, maxPct: 60, currentPct: 20, progressStatus: 'below' },
        healthMonitor: { status: 'watch', flaggedCount: 1 },
        bedtimePlan: null,
      }),
      ALL_ON,
      {},
      now,
      TZ,
    );
    expect(notDue).toEqual({ immediate: [], bedtime: null, ledger: {} });
    // A past day's overview never triggers anything.
    expect(planNotifications(overview({ date: '2026-12-11' }), ALL_ON, {}, now, TZ).immediate).toEqual([]);
  });

  it('puts an after-midnight bedtime on the morning date and drops one that has passed', () => {
    const late = planNotifications(
      overview({ bedtimePlan: { forDate: '2026-12-13', bedtimeMin: 30, wakeTimeMin: 540, sleepNeedMin: 480 } }),
      ALL_ON,
      {},
      now,
      TZ,
    );
    expect(late.bedtime?.atSec).toBe(at('2026-12-13T00:30:00+08:00'));
    const passed = planNotifications(overview(), ALL_ON, {}, at('2026-12-12T22:30:00+08:00'), TZ);
    expect(passed.bedtime).toBeNull();
  });
});

describe('notification switches in the profile', () => {
  it('are absent by default, merge partial updates and ignore bad values', () => {
    expect('notifications' in normalizeUserProfilePatch(DEFAULT_USER_PROFILE, {})).toBe(false);
    const p = normalizeUserProfilePatch(DEFAULT_USER_PROFILE, { notifications: { bedtime: true } as never });
    expect(p.notifications).toEqual({ ...DEFAULT_NOTIFICATION_PREFS, bedtime: true });
    const q = normalizeUserProfilePatch(p, { notifications: { recoveryReady: true, bedtime: 'yes' } as never });
    expect(q.notifications).toEqual({ ...DEFAULT_NOTIFICATION_PREFS, bedtime: true, recoveryReady: true });
    expect(normalizeUserProfilePatch(q, { notifications: 'x' as never }).notifications).toEqual(q.notifications);
    expect(normalizeUserProfilePatch(q, { age: 50 }).notifications).toEqual(q.notifications);
  });
});
