import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { BearerAuthManager } from '../auth/bearer.js';
import type { AppConfig } from '../config.js';
import { PulseDatabase } from '../storage/db.js';
import { SyncScheduler } from '../sync/scheduler.js';

const withDb = (run: (db: PulseDatabase) => void) => {
  const db = new PulseDatabase(':memory:', crypto.randomBytes(32));
  try {
    run(db);
  } finally {
    db.close();
  }
};

describe('Server sleep goal', () => {
  it('follows age until a goal is saved, then never changes it', () => {
    withDb((db) => {
      expect(db.getUserProfile()).toMatchObject({ baseSleepNeedMin: 480, sleepNeedFromAge: true });
      db.saveUserProfile({ language: 'en' });
      db.saveUserProfile({ age: 15 });
      expect(db.getUserProfile()).toMatchObject({ baseSleepNeedMin: 540, sleepNeedFromAge: true });
      db.saveUserProfile({ baseSleepNeedMin: 450 });
      db.saveUserProfile({ age: 70 });
      expect(db.getUserProfile().baseSleepNeedMin).toBe(450);
      db.saveUserProfile({ age: 12 });
      expect(db.getUserProfile().baseSleepNeedMin).toBe(450);
      expect(db.getUserProfile()).not.toHaveProperty('sleepNeedFromAge');
    });
  });

  it('serves a suggested goal from the person\'s own nights, without applying it', async () => {
    const key = crypto.randomBytes(32);
    const db = new PulseDatabase(':memory:', key);
    const config: AppConfig = {
      port: 3000,
      host: '127.0.0.1',
      dataDir: '/tmp',
      timeZone: 'UTC',
      apiAuthPassword: 'pw-for-tests',
      apiAccessToken: 'static-tok-123',
      appSecret: '',
      corsOrigin: '',
      syncIntervalMinutes: 0,
    };
    const auth = new BearerAuthManager({
      password: 'pw-for-tests',
      staticAccessToken: 'static-tok-123',
      signingKey: key,
      db,
    });
    const app = createApp({ config, db, auth, scheduler: new SyncScheduler(db, 'UTC', 0) });
    const load = async () =>
      (await (
        await app.request('/api/settings', { headers: { Authorization: 'Bearer static-tok-123' } })
      ).json()) as { profile: { baseSleepNeedMin: number }; sleepNeedOffer: unknown };
    try {
      expect((await load()).sleepNeedOffer).toBeNull();
      const wakeToday = Math.floor(Date.now() / 86_400_000) * 86_400 + 7 * 3600;
      db.upsertSleepSessions(
        Array.from({ length: 41 }, (_, i) => {
          const endTime = wakeToday - (i + 1) * 86_400;
          const startTime = endTime - 520 * 60;
          return {
            startTime,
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
        'UTC',
      );
      expect(await load()).toMatchObject({
        profile: { baseSleepNeedMin: 480 },
        sleepNeedOffer: { needMin: 525, nights: 40 },
      });
    } finally {
      db.close();
    }
  });
});
