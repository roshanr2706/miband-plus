import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SCHEMA_VERSION } from '@miband-pulse/core';
import { afterEach, describe, expect, it } from 'vitest';
import { PulseDatabase } from '../storage/db.js';

// Synthetic fixtures only.
const TZ = 'Asia/Taipei';
const at = (date: string, h: number, m = 0) =>
  Math.floor(Date.parse(`${date}T00:00:00+08:00`) / 1000) + h * 3600 + m * 60;

const doneStatus = {
  lastSyncAt: 1765000000,
  lastSyncStatus: 'ok' as const,
  lastSyncError: null,
  lastCounts: { heartRate: 0, restingHr: 0, sleep: 0, spo2: 0, steps: 2, calories: 0, workouts: 0 },
};

function emptyBatch() {
  return { heartRate: [], restingHr: [], sleep: [], spo2: [], stress: [], calories: [], workouts: [] };
}

describe('Server minute steps storage (schema v7+)', () => {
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

  function tempDbPath(): string {
    const p = path.join(
      os.tmpdir(),
      `miband-minute-steps-${Date.now()}-${Math.random().toString(36).slice(2)}.db`,
    );
    tempFiles.push(p);
    return p;
  }

  it('upgrades a v6 database by adding steps_minute', () => {
    const dbPath = tempDbPath();
    const key = crypto.randomBytes(32);
    new PulseDatabase(dbPath, key).close();

    // Turn it back into a v6 database: no steps_minute table, schema_version 6.
    const raw = new DatabaseSync(dbPath);
    raw.exec(`DROP TABLE steps_minute; UPDATE kv_store SET value = '6' WHERE key = 'schema_version';`);
    raw.close();

    new PulseDatabase(dbPath, key).close();

    const inspect = new DatabaseSync(dbPath);
    const table = inspect
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'steps_minute'")
      .get() as { name: string } | undefined;
    const index = inspect
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_steps_minute_user_date_ts'",
      )
      .get() as { name: string } | undefined;
    const ver = inspect
      .prepare("SELECT value FROM kv_store WHERE key = 'schema_version'")
      .get() as { value: string } | undefined;
    inspect.close();
    expect(table?.name).toBe('steps_minute');
    expect(index?.name).toBe('idx_steps_minute_user_date_ts');
    expect(ver?.value).toBe(String(SCHEMA_VERSION));
  });

  it('stores, reads back, prunes and clears minute steps alongside hourly steps', () => {
    const db = new PulseDatabase(tempDbPath(), crypto.randomBytes(32));
    try {
      db.commitSyncBatch(
        {
          ...emptyBatch(),
          steps: [
            { timestamp: at('2026-12-10', 9), steps: 30 },
            { timestamp: at('2026-12-12', 9), steps: 150 },
          ],
          minuteSteps: [
            { timestamp: at('2026-12-10', 9, 5), steps: 30 },
            { timestamp: at('2026-12-12', 9, 2), steps: 100 },
            { timestamp: at('2026-12-12', 9, 1), steps: 50 },
          ],
        },
        TZ,
        'default',
        doneStatus,
      );

      expect(db.getMinuteStepsByDateRange('2026-12-12', '2026-12-12')).toEqual(
        new Map([
          [
            '2026-12-12',
            [
              { ts: at('2026-12-12', 9, 1), steps: 50 },
              { ts: at('2026-12-12', 9, 2), steps: 100 },
            ],
          ],
        ]),
      );

      // A later sync that reports 0 for a minute must not erase steps already stored.
      db.commitSyncBatch(
        { ...emptyBatch(), steps: [], minuteSteps: [{ timestamp: at('2026-12-12', 9, 1), steps: 0 }] },
        TZ,
        'default',
        doneStatus,
      );
      expect(db.getMinuteStepsByDateRange('2026-12-12', '2026-12-12').get('2026-12-12')).toHaveLength(2);

      // Batches without minute steps (older callers) still commit.
      db.commitSyncBatch({ ...emptyBatch(), steps: [] }, TZ, 'default', doneStatus);

      db.pruneOldMetrics('2026-12-11');
      expect(db.getMinuteStepsByDateRange('2026-12-01', '2026-12-31')).toEqual(
        new Map([
          [
            '2026-12-12',
            [
              { ts: at('2026-12-12', 9, 1), steps: 50 },
              { ts: at('2026-12-12', 9, 2), steps: 100 },
            ],
          ],
        ]),
      );

      db.clearHealthMetrics();
      expect(db.getMinuteStepsByDateRange('2026-12-01', '2026-12-31').size).toBe(0);
    } finally {
      db.close();
    }
  });
});
