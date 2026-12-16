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
const ts = (date: string, h: number, m = 0) =>
  Math.floor(Date.parse(`${date}T00:00:00+08:00`) / 1000) + h * 3600 + m * 60;

const doneStatus = {
  lastSyncAt: 1765000000,
  lastSyncStatus: 'ok' as const,
  lastSyncError: null,
  lastCounts: { heartRate: 0, restingHr: 0, sleep: 0, spo2: 0, steps: 0, calories: 0, workouts: 0 },
};

function emptyBatch() {
  return {
    heartRate: [],
    restingHr: [],
    sleep: [],
    spo2: [],
    stress: [],
    steps: [],
    calories: [],
    workouts: [],
  };
}

describe('Server active minutes and stand hours (schema v8)', () => {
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
      `miband-intensity-${Date.now()}-${Math.random().toString(36).slice(2)}.db`,
    );
    tempFiles.push(p);
    return p;
  }

  it('upgrades a v7 database by adding both tables', () => {
    const dbPath = tempDbPath();
    const key = crypto.randomBytes(32);
    new PulseDatabase(dbPath, key).close();
    const raw = new DatabaseSync(dbPath);
    raw.exec(
      `DROP TABLE active_minutes; DROP TABLE stand_hours; UPDATE kv_store SET value = '7' WHERE key = 'schema_version';`,
    );
    raw.close();

    new PulseDatabase(dbPath, key).close();

    const inspect = new DatabaseSync(dbPath);
    const tables = (
      inspect
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('active_minutes', 'stand_hours')")
        .all() as Array<{ name: string }>
    ).map((r) => r.name);
    const ver = inspect
      .prepare("SELECT value FROM kv_store WHERE key = 'schema_version'")
      .get() as { value: string } | undefined;
    inspect.close();
    expect(tables.sort()).toEqual(['active_minutes', 'stand_hours']);
    expect(ver?.value).toBe(String(SCHEMA_VERSION));
  });

  it('stores, reads back, prunes and clears active minutes and stand hours', () => {
    const db = new PulseDatabase(tempDbPath(), crypto.randomBytes(32));
    try {
      db.commitSyncBatch(
        {
          ...emptyBatch(),
          activeMinutes: [
            { timestamp: ts('2026-12-12', 9, 1) },
            { timestamp: ts('2026-12-12', 9, 0) },
            { timestamp: ts('2026-12-09', 18, 0) },
          ],
          standHours: [
            { startTime: ts('2026-12-12', 9), endTime: ts('2026-12-12', 9, 10) },
            { startTime: ts('2026-12-12', 10), endTime: ts('2026-12-12', 10, 5) },
            { startTime: ts('2026-12-09', 11), endTime: ts('2026-12-09', 11, 5) },
          ],
        },
        TZ,
        'default',
        doneStatus,
      );
      // Re-sync of the same entries does not duplicate them.
      db.commitSyncBatch(
        {
          ...emptyBatch(),
          activeMinutes: [{ timestamp: ts('2026-12-12', 9, 0) }],
          standHours: [{ startTime: ts('2026-12-12', 9), endTime: ts('2026-12-12', 9, 20) }],
        },
        TZ,
        'default',
        doneStatus,
      );

      expect(db.getActiveMinutesByDateRange('2026-12-12', '2026-12-12')).toEqual(
        new Map([['2026-12-12', [ts('2026-12-12', 9, 0), ts('2026-12-12', 9, 1)]]]),
      );
      expect(db.getStandHoursByDateRange('2026-12-01', '2026-12-31')).toEqual(
        new Map([
          ['2026-12-09', 1],
          ['2026-12-12', 2],
        ]),
      );

      db.pruneOldMetrics('2026-12-10');
      expect([...db.getActiveMinutesByDateRange('2026-12-01', '2026-12-31').keys()]).toEqual([
        '2026-12-12',
      ]);
      expect([...db.getStandHoursByDateRange('2026-12-01', '2026-12-31').keys()]).toEqual([
        '2026-12-12',
      ]);

      db.clearHealthMetrics();
      expect(db.getActiveMinutesByDateRange('2026-12-01', '2026-12-31').size).toBe(0);
      expect(db.getStandHoursByDateRange('2026-12-01', '2026-12-31').size).toBe(0);
    } finally {
      db.close();
    }
  });
});
