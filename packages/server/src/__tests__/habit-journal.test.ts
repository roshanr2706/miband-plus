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

describe('Server habit journal', () => {
  it('stores, replaces, prunes and clears entries', () => {
    const db = new PulseDatabase(':memory:', crypto.randomBytes(32));
    try {
      const v0 = db.getDataVersion();
      db.saveHabitLog('2026-12-10', { alcohol: true, late_meal: false });
      expect(db.getDataVersion()).toBeGreaterThan(v0);
      db.saveHabitLog('2026-12-11', { alcohol: false, late_meal: true });
      db.saveHabitLog('2026-12-11', { alcohol: true, late_meal: false });
      expect([...db.getHabitLogByDateRange('2026-12-01', '2026-12-31')]).toEqual([
        ['2026-12-10', { alcohol: true, late_meal: false }],
        ['2026-12-11', { alcohol: true, late_meal: false }],
      ]);
      db.pruneOldMetrics('2026-12-11');
      expect([...db.getHabitLogByDateRange('2026-12-01', '2026-12-31').keys()]).toEqual(['2026-12-11']);
      db.clearHealthMetrics();
      expect(db.getHabitLogByDateRange('2026-12-01', '2026-12-31').size).toBe(0);
    } finally {
      db.close();
    }
  });

  it('serves GET /api/habits and validates PUT /api/habits/log', async () => {
    const { app, db } = createTestServer();
    try {
      const today = formatDateInTz(Math.floor(Date.now() / 1000), 'Asia/Taipei');
      const yesterday = shiftIsoDate(today, -1);
      const put = (body: unknown) =>
        app.request('/api/habits/log', { method: 'PUT', headers, body: JSON.stringify(body) });

      expect((await put({ date: yesterday, done: ['alcohol'] })).status).toBe(200);
      expect((await put({ date: shiftIsoDate(today, 1), done: [] })).status).toBe(400);
      expect((await put({ date: yesterday, done: ['unknown'] })).status).toBe(400);

      const res = await app.request('/api/habits', { headers });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { loggedDays: number; log: Array<{ date: string; done: string[] }>; habits: unknown[] };
      expect(body.loggedDays).toBe(1);
      expect(body.log).toEqual([{ date: yesterday, done: ['alcohol'] }]);
      expect(body.habits).toHaveLength(4);
    } finally {
      db.close();
    }
  });
});
