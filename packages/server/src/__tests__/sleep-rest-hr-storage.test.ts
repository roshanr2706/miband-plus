import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { HeartRateSample, SleepSession } from '@miband-pulse/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PulseDatabase } from '../storage/db.js';

// Synthetic fixtures only.
const TZ = 'Asia/Taipei';
const ts = (date: string, h: number, m = 0) =>
  Math.floor(Date.parse(`${date}T00:00:00+08:00`) / 1000) + h * 3600 + m * 60;
const WAKE_DATE = '2026-12-12';
const START = ts(WAKE_DATE, -1);
const END = ts(WAKE_DATE, 7);

/** 23:00-07:00 at one reading a minute; steady 51-53 bpm for 30 minutes from 03:00. */
function nightHr(): HeartRateSample[] {
  return Array.from({ length: 8 * 60 }, (_, i) => ({
    timestamp: START + i * 60,
    bpm: i >= 240 && i < 270 ? 51 + (i % 3) : 60 + (i % 7),
  }));
}

function session(endTime = END): SleepSession {
  return {
    startTime: START,
    endTime,
    durationMin: Math.round((endTime - START) / 60) - 30,
    deepMin: 90,
    lightMin: 250,
    remMin: 90,
    awakeMin: 20,
    efficiency: 94,
    stages: [],
    avgHrvMs: null,
    minHrvMs: null,
    maxHrvMs: null,
    hrvAnalysisTimeSec: null,
    avgHr: 62,
    inBedStart: START,
    inBedEnd: endTime,
    tzIn15Min: 32,
    tzOffsetMin: 480,
  };
}

const doneStatus = {
  lastSyncAt: 1765000000,
  lastSyncStatus: 'ok' as const,
  lastSyncError: null,
  lastCounts: { heartRate: 0, restingHr: 0, sleep: 1, spo2: 0, steps: 0, calories: 0, workouts: 0 },
};

function batch(partial: { heartRate?: HeartRateSample[]; sleep?: SleepSession[] }) {
  return {
    heartRate: partial.heartRate ?? [],
    restingHr: [],
    sleep: partial.sleep ?? [],
    spo2: [],
    stress: [],
    steps: [],
    calories: [],
    workouts: [],
  };
}

describe('Server sleep resting HR (schema v7)', () => {
  const tempFiles: string[] = [];

  afterEach(() => {
    vi.useRealTimers();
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
      `miband-sleep-rest-hr-${Date.now()}-${Math.random().toString(36).slice(2)}.db`,
    );
    tempFiles.push(p);
    return p;
  }

  it('upgrades a v6 database by adding sleep_sessions.rest_hr', () => {
    const dbPath = tempDbPath();
    const key = crypto.randomBytes(32);
    new PulseDatabase(dbPath, key).close();

    const raw = new DatabaseSync(dbPath);
    raw.exec(
      `ALTER TABLE sleep_sessions DROP COLUMN rest_hr; UPDATE kv_store SET value = '6' WHERE key = 'schema_version';`,
    );
    raw.close();

    new PulseDatabase(dbPath, key).close();

    const inspect = new DatabaseSync(dbPath);
    const cols = (inspect.prepare('PRAGMA table_info(sleep_sessions)').all() as Array<{ name: string }>).map(
      (c) => c.name,
    );
    const ver = inspect
      .prepare("SELECT value FROM kv_store WHERE key = 'schema_version'")
      .get() as { value: string } | undefined;
    inspect.close();
    expect(cols).toContain('rest_hr');
    expect(ver?.value).toBe('12');
  });

  it('fills rest_hr after sync, keeps it on re-sync, and recalculates when the night changes', () => {
    // Syncs happen the morning after the night.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date((END + 2 * 3600) * 1000));
    const db = new PulseDatabase(tempDbPath(), crypto.randomBytes(32));
    try {
      // Sleep arrives before the night's heart rate: nothing to calculate yet.
      db.commitSyncBatch(batch({ sleep: [session()] }), TZ, 'default', doneStatus);
      expect(db.getSleepSessionsByDateRange(WAKE_DATE, WAKE_DATE)[0].restHr).toBeNull();

      // Heart rate arrives in a later sync: filled in.
      db.commitSyncBatch(batch({ heartRate: nightHr() }), TZ, 'default', doneStatus);
      expect(db.getSleepSessionsByDateRange(WAKE_DATE, WAKE_DATE)[0].restHr).toBe(52);

      // Same session synced again: value kept.
      db.commitSyncBatch(batch({ sleep: [session()] }), TZ, 'default', doneStatus);
      expect(db.getSleepSessionsByDateRange(WAKE_DATE, WAKE_DATE)[0].restHr).toBe(52);

      // The night is extended (later wake): recalculated over the new window, same low stretch.
      const laterEnd = END + 40 * 60;
      db.commitSyncBatch(
        batch({
          sleep: [session(laterEnd)],
          heartRate: Array.from({ length: 40 }, (_, i) => ({ timestamp: END + i * 60, bpm: 64 })),
        }),
        TZ,
        'default',
        doneStatus,
      );
      const row = db.getSleepSessionsByDateRange(WAKE_DATE, WAKE_DATE)[0];
      expect(row.endTime).toBe(laterEnd);
      expect(row.restHr).toBe(52);
    } finally {
      db.close();
    }
  });

  it('marks old nights without usable heart rate as unavailable so they are not retried', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date((END + 1800) * 1000));
    const db = new PulseDatabase(tempDbPath(), crypto.randomBytes(32));
    try {
      db.commitSyncBatch(batch({ sleep: [session()] }), TZ, 'default', doneStatus);
      expect(db.fillSleepRestHr('default', END + 3600)).toBe(0);
      expect(db.fillSleepRestHr('default', END + 3 * 86400)).toBe(1);
      expect(db.getSleepSessionsByDateRange(WAKE_DATE, WAKE_DATE)[0].restHr).toBe(0);
      expect(db.fillSleepRestHr('default', END + 4 * 86400)).toBe(0);
    } finally {
      db.close();
    }
  });
});
