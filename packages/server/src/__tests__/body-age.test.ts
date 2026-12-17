import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { BearerAuthManager } from '../auth/bearer.js';
import type { AppConfig } from '../config.js';
import { PulseDatabase } from '../storage/db.js';
import { SyncScheduler } from '../sync/scheduler.js';

const TOKEN = 'static-tok-123';

describe('Server body age route', () => {
  it('returns an estimate-labelled response for the user', async () => {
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
    try {
      db.saveUserProfile({ age: 45 });
      const res = await app.request('/api/body-age', { headers: { Authorization: `Bearer ${TOKEN}` } });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { actualAge: number; isEstimate: boolean; weeks: unknown[] };
      expect(body).toMatchObject({ actualAge: 45, isEstimate: true });
      expect(Array.isArray(body.weeks)).toBe(true);
    } finally {
      db.close();
    }
  });
});
