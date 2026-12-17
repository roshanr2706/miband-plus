import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SCHEMA_VERSION } from '@miband-pulse/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { BearerAuthManager } from '../auth/bearer.js';
import type { AppConfig } from '../config.js';
import { PulseDatabase } from '../storage/db.js';
import { SyncScheduler } from '../sync/scheduler.js';

// Synthetic fixtures only.
const at = (date: string, h: number, m = 0) =>
  Math.floor(Date.parse(`${date}T00:00:00+08:00`) / 1000) + h * 3600 + m * 60;

describe('Server detected-activity labels (schema v9)', () => {
  const tempFiles: string[] = [];
  afterEach(() => {
    for (const f of tempFiles.splice(0)) {
      for (const suffix of ['', '-wal', '-shm']) {
        try {
          fs.unlinkSync(`${f}${suffix}`);
        } catch {
          // ignore
        }
      }
    }
  });

  it('upgrades a v8 database by adding activity_labels', () => {
    const dbPath = path.join(os.tmpdir(), `miband-labels-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
    tempFiles.push(dbPath);
    const key = crypto.randomBytes(32);
    new PulseDatabase(dbPath, key).close();
    const raw = new DatabaseSync(dbPath);
    raw.exec(`DROP TABLE activity_labels; UPDATE kv_store SET value = '8' WHERE key = 'schema_version';`);
    raw.close();
    new PulseDatabase(dbPath, key).close();
    const inspect = new DatabaseSync(dbPath);
    const table = inspect
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'activity_labels'")
      .get();
    const ver = inspect.prepare("SELECT value FROM kv_store WHERE key = 'schema_version'").get() as
      | { value: string }
      | undefined;
    inspect.close();
    expect(table).toBeTruthy();
    expect(ver?.value).toBe(String(SCHEMA_VERSION));
  });

  it('upgrades a v11 database by adding effort and note to activity_labels', () => {
    const dbPath = path.join(os.tmpdir(), `miband-labels-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
    tempFiles.push(dbPath);
    const key = crypto.randomBytes(32);
    new PulseDatabase(dbPath, key).close();
    const raw = new DatabaseSync(dbPath);
    raw.exec(
      `ALTER TABLE activity_labels DROP COLUMN note; ALTER TABLE activity_labels DROP COLUMN effort; UPDATE kv_store SET value = '11' WHERE key = 'schema_version';`,
    );
    raw.close();
    new PulseDatabase(dbPath, key).close();
    const inspect = new DatabaseSync(dbPath);
    const cols = (inspect.prepare('PRAGMA table_info(activity_labels)').all() as Array<{ name: string }>).map(
      (c) => c.name,
    );
    inspect.close();
    expect(cols).toEqual(expect.arrayContaining(['effort', 'note']));
  });

  it('saves, replaces overlapping labels, keeps users apart, prunes and clears', () => {
    const db = new PulseDatabase(':memory:', crypto.randomBytes(32));
    try {
      const v0 = db.getDataVersion();
      db.saveActivityLabel({
        startTime: at('2026-12-12', 10),
        endTime: at('2026-12-12', 10, 20),
        date: '2026-12-12',
        kind: 'walking',
        dismissed: false,
      });
      expect(db.getDataVersion()).toBeGreaterThan(v0);
      // The span shifted after a later sync: the new label replaces the overlapping one.
      db.saveActivityLabel({
        startTime: at('2026-12-12', 10, 2),
        endTime: at('2026-12-12', 10, 22),
        date: '2026-12-12',
        kind: null,
        dismissed: true,
      });
      db.saveActivityLabel({
        startTime: at('2026-12-01', 18),
        endTime: at('2026-12-01', 18, 30),
        date: '2026-12-01',
        kind: 'cycling',
        dismissed: false,
      });
      expect(db.getActivityLabelsByDateRange('2026-12-12', '2026-12-12')).toEqual([
        {
          startTime: at('2026-12-12', 10, 2),
          endTime: at('2026-12-12', 10, 22),
          date: '2026-12-12',
          kind: null,
          dismissed: true,
          effort: null,
          note: null,
        },
      ]);
      expect(db.getActivityLabelsByDateRange('2026-12-01', '2026-12-31', 'someone-else')).toEqual([]);

      db.pruneOldMetrics('2026-12-05');
      expect(db.getActivityLabelsByDateRange('2026-11-01', '2026-12-31').map((l) => l.date)).toEqual([
        '2026-12-12',
      ]);
      db.clearHealthMetrics();
      expect(db.getActivityLabelsByDateRange('2026-11-01', '2026-12-31')).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('PUT /api/activities/label validates the body and stores the label', async () => {
    const key = crypto.randomBytes(32);
    const db = new PulseDatabase(':memory:', key);
    const config: AppConfig = {
      port: 3000,
      host: '127.0.0.1',
      dataDir: '/tmp',
      timeZone: 'Asia/Taipei',
      apiAuthPassword: '',
      apiAccessToken: 'static-tok-123',
      appSecret: '',
      corsOrigin: '',
      syncIntervalMinutes: 0,
    };
    const auth = new BearerAuthManager({
      password: '',
      staticAccessToken: 'static-tok-123',
      signingKey: key,
      db,
    });
    const app = createApp({ config, db, auth, scheduler: new SyncScheduler(db, config.timeZone, 0) });
    const put = (body: unknown, token = 'static-tok-123') =>
      app.request('/api/activities/label', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    try {
      expect((await put({ startTime: at('2026-12-12', 10), endTime: at('2026-12-12', 10, 20) }, 'wrong')).status).toBe(401);
      expect((await put({ startTime: at('2026-12-12', 10), endTime: at('2026-12-12', 10), kind: 'walking' })).status).toBe(400);
      expect((await put({ startTime: at('2026-12-12', 10), endTime: at('2026-12-12', 10, 20), kind: 'swim' })).status).toBe(400);
      expect((await put({ startTime: at('2026-12-12', 10), endTime: at('2026-12-12', 10, 20), effort: 12 })).status).toBe(400);
      const ok = await put({
        startTime: at('2026-12-12', 0, 30),
        endTime: at('2026-12-12', 1),
        kind: 'running',
        effort: 6,
        note: 'tempo',
      });
      expect(ok.status).toBe(200);
      // Dated in the server's time zone: 00:30 local is still 2026-12-12.
      expect(db.getActivityLabelsByDateRange('2026-12-12', '2026-12-12')).toEqual([
        {
          startTime: at('2026-12-12', 0, 30),
          endTime: at('2026-12-12', 1),
          date: '2026-12-12',
          kind: 'running',
          dismissed: false,
          effort: 6,
          note: 'tempo',
        },
      ]);
    } finally {
      db.close();
    }
  });
});
