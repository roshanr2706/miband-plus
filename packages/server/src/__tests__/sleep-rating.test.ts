import crypto from 'node:crypto';
import { formatDateInTz, shiftIsoDate } from '@miband-pulse/core';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { BearerAuthManager } from '../auth/bearer.js';
import type { AppConfig } from '../config.js';
import { PulseDatabase } from '../storage/db.js';
import { SyncScheduler } from '../sync/scheduler.js';

const TOKEN = 'static-tok-123';

function createTestServer() {
  const key = crypto.randomBytes(32);
  const db = new PulseDatabase(':memory:', key);
  const config: AppConfig = {
    port: 3000,
    host: '127.0.0.1',
    dataDir: '/tmp',
    timeZone: 'Asia/Taipei',
    apiAuthPassword: 'pw-for-tests',
    apiAccessToken: TOKEN,
    appSecret: '',
    corsOrigin: '',
    syncIntervalMinutes: 0,
  };
  const auth = new BearerAuthManager({ password: 'pw-for-tests', staticAccessToken: TOKEN, signingKey: key, db });
  const scheduler = new SyncScheduler(db, config.timeZone, 0);
  return { app: createApp({ config, db, auth, scheduler }), db };
}

const headers = { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' };

describe('Server sleep ratings', () => {
  it('stores one rating per date and prunes and clears them', () => {
    const db = new PulseDatabase(':memory:', crypto.randomBytes(32));
    try {
      const v0 = db.getDataVersion();
      db.saveSleepRating('2026-12-10', 2);
      expect(db.getDataVersion()).toBeGreaterThan(v0);
      db.saveSleepRating('2026-12-11', 1);
      db.saveSleepRating('2026-12-11', 4);
      expect([...db.getSleepRatingsByDateRange('2026-12-01', '2026-12-31')]).toEqual([
        ['2026-12-10', 2],
        ['2026-12-11', 4],
      ]);
      db.pruneOldMetrics('2026-12-11');
      expect([...db.getSleepRatingsByDateRange('2026-12-01', '2026-12-31')]).toEqual([['2026-12-11', 4]]);
      db.clearHealthMetrics();
      expect(db.getSleepRatingsByDateRange('2026-12-01', '2026-12-31').size).toBe(0);
    } finally {
      db.close();
    }
  });

  it('stores what was learned per user, and forgets it on request', async () => {
    const { app, db } = createTestServer();
    try {
      const row = { date: '2026-12-10', offset: 3.5, lossScale: 0.85, active: true, reset: false };
      db.saveRecoveryTuning(row);
      expect(db.getRecoveryTuningByDateRange('2026-12-01', '2026-12-31')).toEqual([row]);
      const res = await app.request('/api/recovery/learning', { method: 'DELETE', headers });
      expect(res.status).toBe(200);
      expect(db.getRecoveryTuningByDateRange('2000-01-01', '2100-01-01').at(-1)).toMatchObject({
        active: false,
        reset: true,
      });
      db.clearHealthMetrics();
      expect(db.getRecoveryTuningByDateRange('2000-01-01', '2100-01-01')).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('saves through PUT /api/sleep/rating and shows it on that day', async () => {
    const { app, db } = createTestServer();
    try {
      const today = formatDateInTz(Math.floor(Date.now() / 1000), 'Asia/Taipei');
      const yesterday = shiftIsoDate(today, -1);
      const put = (body: unknown) =>
        app.request('/api/sleep/rating', { method: 'PUT', headers, body: JSON.stringify(body) });
      const ratingOn = async (date: string) =>
        ((await (await app.request(`/api/dashboard/day/${date}`, { headers })).json()) as { sleepRating: number | null })
          .sleepRating;

      expect(await ratingOn(yesterday)).toBeNull();
      expect((await put({ date: yesterday, rating: 2 })).status).toBe(200);
      expect(await ratingOn(yesterday)).toBe(2);
      expect(await ratingOn(today)).toBeNull();
      expect((await put({ date: yesterday, rating: 9 })).status).toBe(400);
      expect((await put({ date: shiftIsoDate(today, 1), rating: 3 })).status).toBe(400);
    } finally {
      db.close();
    }
  });
});
