import crypto from 'node:crypto';
import type { DailyOverview, StrengthResponse, TrendsResponse } from '@miband-pulse/core';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { BearerAuthManager } from '../auth/bearer.js';
import type { AppConfig } from '../config.js';
import { PulseDatabase } from '../storage/db.js';
import { SyncScheduler } from '../sync/scheduler.js';

const TOKEN = 'static-tok-123';
const headers = { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' };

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

describe('Server strength log', () => {
  it('saves, moves and deletes a session, and counts it towards strain on both screens', async () => {
    const { app, db } = createTestServer();
    try {
      const now = Math.floor(Date.now() / 1000);
      const get = async <T>(path: string) => (await (await app.request(path, { headers })).json()) as T;
      const put = (body: unknown) =>
        app.request('/api/strength', { method: 'PUT', headers, body: JSON.stringify(body) });
      const body = {
        startTime: now - 1200,
        endTime: now - 1,
        effort: 8,
        exercises: [{ id: 'squat', sets: [{ reps: 5, kg: 80 }] }],
      };
      db.upsertHeartRateSamples(
        Array.from({ length: 30 }, (_, i) => ({ timestamp: now - i * 60, bpm: 90 })),
        'Asia/Taipei',
      );
      const before = await get<DailyOverview>('/api/dashboard/today');
      expect((await put(body)).status).toBe(200);
      expect((await put({ ...body, effort: 99 })).status).toBe(400);

      const after = await get<DailyOverview>(`/api/dashboard/day/${db.getStrengthSessionsByDateRange('2000-01-01', '2999-01-01')[0].date}`);
      expect(after.strain.rawTrimp).toBeGreaterThan(before.strain.rawTrimp);
      const trends = await get<TrendsResponse>('/api/dashboard/trends?days=7');
      expect(trends.points.find((p) => p.date === after.date)?.rawTrimp).toBe(after.strain.rawTrimp);
      expect(trends.points.find((p) => p.date === after.date)?.runningStrainPct).toBe(after.runningStrain.strainPct);

      expect((await put({ ...body, startTime: now - 1000, replaces: body.startTime })).status).toBe(200);
      const list = await get<StrengthResponse>('/api/strength');
      expect(list.sessions.map((s) => s.startTime)).toEqual([now - 1000]);
      expect(list.records[0]).toMatchObject({ id: 'squat', best: { reps: 5, kg: 80 } });

      expect((await app.request('/api/strength/nope', { method: 'DELETE', headers })).status).toBe(400);
      await app.request(`/api/strength/${now - 1000}`, { method: 'DELETE', headers });
      expect((await get<StrengthResponse>('/api/strength')).sessions).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('keeps sessions per user and clears them with the rest of the data', () => {
    const db = new PulseDatabase(':memory:', crypto.randomBytes(32));
    try {
      const s = { startTime: 1_797_000_000, endTime: 1_797_003_600, date: '2026-12-11', effort: null, exercises: [] };
      db.saveStrengthSession(s, null);
      expect(db.getStrengthSessionsByDateRange('2026-12-01', '2026-12-31')).toEqual([s]);
      expect(db.getStrengthSessionsByDateRange('2026-12-01', '2026-12-31', 'someone-else')).toEqual([]);
      db.clearHealthMetrics();
      expect(db.getStrengthSessionsByDateRange('2026-12-01', '2026-12-31')).toEqual([]);
    } finally {
      db.close();
    }
  });
});
