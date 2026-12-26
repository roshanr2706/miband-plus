import type { MiHttpTransport } from '@miband-pulse/core';
import { describe, expect, it } from 'vitest';
import { createMobileBackendAdapter } from '../native/mobileBackend.js';
import { InMemoryCredentialStore } from '../native/secureCredentials.js';
import { InMemoryHealthStore } from '../native/sqliteStore.js';

describe('Mobile sleep goal suggestion', () => {
  it('serves it from the person\'s own nights, without applying it', async () => {
    const store = new InMemoryHealthStore();
    const { adapter } = createMobileBackendAdapter({
      store,
      credentials: new InMemoryCredentialStore(),
      transport: {} as unknown as MiHttpTransport,
      getTimeZone: () => 'UTC',
      platform: 'android',
    });
    const load = () =>
      adapter.request<{ profile: { baseSleepNeedMin: number }; sleepNeedOffer: unknown }>('/api/settings');
    expect((await load()).sleepNeedOffer).toBeNull();

    const wakeToday = Math.floor(Date.now() / 86_400_000) * 86_400 + 7 * 3600;
    await store.upsertBatch(
      {
        heartRate: [],
        restingHr: [],
        spo2: [],
        steps: [],
        calories: [],
        workouts: [],
        sleep: Array.from({ length: 41 }, (_, i) => {
          const endTime = wakeToday - (i + 1) * 86_400;
          return {
            startTime: endTime - 520 * 60,
            endTime,
            inBedStart: 0,
            inBedEnd: 0,
            durationMin: 520,
            deepMin: 80,
            lightMin: 330,
            remMin: 110,
            awakeMin: 0,
            efficiency: 95,
            stages: [],
            avgHrvMs: null,
            minHrvMs: null,
            maxHrvMs: null,
            hrvAnalysisTimeSec: null,
            avgHr: null,
            tzIn15Min: 0,
          };
        }),
      },
      'UTC',
    );
    expect(await load()).toMatchObject({
      profile: { baseSleepNeedMin: 480 },
      sleepNeedOffer: { needMin: 525, nights: 40 },
    });
  });
});
