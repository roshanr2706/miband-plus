import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { BearerAuthManager } from '../auth/bearer.js';
import type { AppConfig } from '../config.js';
import { PulseDatabase } from '../storage/db.js';
import { SyncScheduler } from '../sync/scheduler.js';

const TOKEN = 'static-tok-123';

describe('Server weekly plan route', () => {
  it('serves the plan with the stored targets and refreshes after they change', async () => {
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
    const app = createApp({ config, db, auth, scheduler: new SyncScheduler(db, config.timeZone, 0) });
    const headers = { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' };
    try {
      const first = (await (await app.request('/api/weekly-plan', { headers })).json()) as {
        targets: { cardioMin: number };
        thisWeek: { cardioMin: number; weekStart: string };
      };
      expect(first.targets.cardioMin).toBe(150);
      expect(first.thisWeek.cardioMin).toBe(0);
      await app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ weeklyTargets: { cardioMin: 200, avgStrainPct: 40, bedtimeSpreadMin: 25 } }),
      });
      const second = (await (await app.request('/api/weekly-plan', { headers })).json()) as {
        targets: { cardioMin: number; avgStrainPct: number; bedtimeSpreadMin: number };
      };
      expect(second.targets).toEqual({ cardioMin: 200, avgStrainPct: 40, bedtimeSpreadMin: 25 });
    } finally {
      db.close();
    }
  });
});
