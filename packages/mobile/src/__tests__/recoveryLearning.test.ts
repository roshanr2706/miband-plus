import {
  buildDailyOverviewAsync,
  buildTrendsAsync,
  type DailyOverview,
  formatDateInTz,
  type MiHttpTransport,
  shiftIsoDate,
} from '@miband-pulse/core';
import { describe, expect, it } from 'vitest';
import { createMobileBackendAdapter } from '../native/mobileBackend.js';
import { InMemoryCredentialStore } from '../native/secureCredentials.js';
import { InMemoryHealthStore } from '../native/sqliteStore.js';

const tz = 'America/Dawson_Creek';
const today = formatDateInTz(Math.floor(Date.now() / 1000), tz);

function setup() {
  const store = new InMemoryHealthStore();
  const { adapter } = createMobileBackendAdapter({
    store,
    credentials: new InMemoryCredentialStore(),
    transport: {} as unknown as MiHttpTransport,
    getTimeZone: () => tz,
    platform: 'android',
  });
  const open = () => adapter.request<DailyOverview>('/api/dashboard/today');
  return { store, adapter, open };
}

describe('recovery learning on the phone', () => {
  it('stores nothing until there are 21 answers, then one row a day', async () => {
    const { store, open } = setup();
    for (let i = 1; i <= 20; i++) await store.saveSleepRating(shiftIsoDate(today, -i), 3);
    expect((await open()).learning).toMatchObject({ answers: 20, needed: 21, active: false });
    expect(await store.getRecoveryTuningByDateRange('2000-01-01', today)).toEqual([]);
    await store.saveSleepRating(shiftIsoDate(today, -21), 3);
    await open();
    const rows = await store.getRecoveryTuningByDateRange('2000-01-01', today);
    // Answers without any band data to compare them with teach nothing.
    expect(rows).toMatchObject([{ date: today, active: false }]);
  });

  it('starts over on request', async () => {
    const { store, adapter, open } = setup();
    for (let i = 0; i <= 25; i++) await store.saveSleepRating(shiftIsoDate(today, -i), 3);
    await store.saveRecoveryTuning({ date: today, offset: 5, lossScale: 0.9, active: true, reset: false });
    expect((await open()).learning).toMatchObject({ active: true, offset: 5 });
    await adapter.request('/api/recovery/learning', { method: 'DELETE' });
    expect((await open()).learning).toMatchObject({ active: false, answers: 0, offset: 0 });
  });

  it('gives Today and Trends the same number', async () => {
    const { store } = setup();
    const nowSec = Math.floor(Date.now() / 1000);
    const night = (i: number) => {
      const start = nowSec - i * 86400 - 10 * 3600;
      return { start, end: start + 8 * 3600 };
    };
    await store.saveUserProfile({ age: 25, sex: 'male', weightKg: 70 });
    await store.upsertBatch(
      {
        heartRate: Array.from({ length: 20 }, (_, i) => i).flatMap((i) =>
          Array.from({ length: 48 }, (_, k) => ({ timestamp: night(i).start + k * 600, bpm: 52 + (k % 5) })),
        ),
        restingHr: [],
        sleep: [],
        spo2: [],
        steps: [],
        calories: [],
        workouts: [],
        stress: [],
      } as unknown as Parameters<typeof store.upsertBatch>[0],
      tz,
    );
    await store.saveRecoveryTuning({ date: shiftIsoDate(today, -10), offset: 4, lossScale: 1, active: true, reset: false });
    const t = await buildTrendsAsync(store, 7, today, 'default', tz);
    for (const p of t.points) {
      const d = await buildDailyOverviewAsync(store, p.date, tz);
      expect(d.recovery.score).toBe(p.recoveryScore);
      expect(d.activeCalories).toBe(p.activeCalories);
    }
  });
});
