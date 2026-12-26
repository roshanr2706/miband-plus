import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  buildDayHrSummarySql,
  calculateDailyStrain,
  DEFAULT_USER_ID,
  type HeartRateSample,
  mapDayHrSummaryRow,
  type RawDayHrSummaryRow,
  STANDALONE_SQLITE_SCHEMA_STATEMENTS,
  type StrainOptions,
  summarizeDayHr,
  trimpFromSummary,
} from '@miband-pulse/core';
import { describe, expect, it } from 'vitest';
import { PulseDatabase } from '../storage/db.js';

// Made-up days only. New York changed its clocks on 2026-03-08 and 2026-11-01.
const TZ = 'America/New_York';
const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);

/** A repeatable stream of numbers from 0 to 1. */
function random(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

/** Readings from `from` to `to`, `step()` seconds apart, wandering between rest and hard effort. */
function readings(from: number, to: number, seed: number, step: (r: number) => number): HeartRateSample[] {
  const r = random(seed);
  const out: HeartRateSample[] = [];
  let bpm = 90;
  for (let t = from; t < to; t += Math.max(1, Math.round(step(r())))) {
    bpm = Math.max(45, Math.min(195, bpm + (r() - 0.48) * 14));
    out.push({ timestamp: t, bpm: Math.round(bpm) });
  }
  return out;
}

const minutely = () => 60;
const mixed = (r: number) => [1, 7, 60, 61, 300, 600, 601, 900, 901, 2400][Math.floor(r * 10)];

/** Days with the band off for an hour, readings every second to every 40 minutes, and midnight. */
const SAMPLES: HeartRateSample[] = [
  // Two days in a row, straight across midnight.
  ...readings(at('2026-06-01T04:00:00Z'), at('2026-06-03T04:00:00Z'), 7, minutely),
  // An hour off the wrist, then on again.
  ...readings(at('2026-06-10T10:00:00Z'), at('2026-06-10T15:00:00Z'), 8, minutely),
  ...readings(at('2026-06-10T16:00:00Z'), at('2026-06-10T22:00:00Z'), 9, minutely),
  // Every kind of gap, either side of each limit.
  ...readings(at('2026-06-14T04:00:00Z'), at('2026-06-20T04:00:00Z'), 11, mixed),
  // Clock changes: a 23-hour and a 25-hour day.
  ...readings(at('2026-03-07T05:00:00Z'), at('2026-03-10T04:00:00Z'), 12, (r) => 30 + r * 90),
  ...readings(at('2026-10-31T04:00:00Z'), at('2026-11-03T05:00:00Z'), 13, (r) => 30 + r * 90),
  // A single reading, and sensor errors.
  { timestamp: at('2026-07-01T16:00:00Z'), bpm: 150 },
  { timestamp: at('2026-07-04T16:00:00Z'), bpm: 150 },
  { timestamp: at('2026-07-04T16:01:00Z'), bpm: 0 },
  { timestamp: at('2026-07-04T16:02:00Z'), bpm: 250 },
  { timestamp: at('2026-07-04T16:03:00Z'), bpm: 160 },
];
/** The same second twice, as overlapping syncs send it. */
const DUPLICATES = SAMPLES.filter((_, i) => i % 50 === 0).map((s) => ({ ...s }));

const PEOPLE: Array<StrainOptions & { restingHr: number }> = [
  { age: 11, sex: 'female', restingHr: 78 },
  { age: 34, sex: 'male', restingHr: 44 },
  { age: 45, sex: 'other', restingHr: 63 },
  { age: 82, sex: 'female', restingHr: 71 },
];

function serverDb(): PulseDatabase {
  const db = new PulseDatabase(':memory:', crypto.randomBytes(32));
  db.upsertHeartRateSamples([...SAMPLES, ...DUPLICATES], TZ, DEFAULT_USER_ID);
  return db;
}

const START = '2026-01-01';
const END = '2026-12-31';

describe('daily heart rate summary from SQL', () => {
  it('gives the TRIMP of the raw readings for every day and person', () => {
    const db = serverDb();
    const raw = db.getHeartRateByDateRange(START, END);
    const rows = db.getDayHrSummaryByDateRange(START, END);
    expect(rows.map((r) => r.date)).toEqual([...raw.keys()]);
    expect(rows.length).toBeGreaterThan(14);
    for (const row of rows) {
      const hr = raw.get(row.date) as HeartRateSample[];
      for (const p of PEOPLE) {
        const day = calculateDailyStrain(hr, p);
        const trimp = trimpFromSummary(row, day.restingHrUsed, day.maxHrUsed, p.sex);
        expect(Math.abs(trimp - day.rawTrimp)).toBeLessThanOrEqual(0.051 + day.rawTrimp * 0.0001);
      }
    }
  });

  it('is the same as the fallback worked out from raw readings', () => {
    const db = serverDb();
    const raw = db.getHeartRateByDateRange(START, END);
    const sorted = (pairs: Array<[number, number]>) => [...pairs].sort((a, b) => a[0] - b[0]);
    for (const row of db.getDayHrSummaryByDateRange(START, END)) {
      const js = summarizeDayHr(row.date, raw.get(row.date) as HeartRateSample[]);
      expect(row.wornMin).toBeCloseTo(js.wornMin, 6);
      const [a, b] = [sorted(row.minutesByBpm), sorted(js.minutesByBpm)];
      expect(a.map(([bpm]) => bpm)).toEqual(b.map(([bpm]) => bpm));
      a.forEach(([, min], i) => expect(min).toBeCloseTo(b[i][1], 6));
    }
  });

  it('counts at most 15 minutes for a gap, so a band left on the table is not worn', () => {
    const rows = new Map(serverDb().getDayHrSummaryByDateRange(START, END).map((r) => [r.date, r]));
    // 10:00–15:00 and 16:00–22:00 UTC with readings a minute apart, plus 15 of the 61 minutes off.
    expect(rows.get('2026-06-10')?.wornMin).toBeCloseTo(299 + 359 + 15, 6);
    expect(rows.get('2026-07-01')?.wornMin).toBe(0);
    // The 23-hour day of the spring clock change.
    expect(rows.get('2026-03-08')?.wornMin).toBeGreaterThan(22.9 * 60);
    expect(rows.get('2026-03-08')?.wornMin).toBeLessThanOrEqual(23 * 60);
  });

  it('keeps users apart', () => {
    const db = serverDb();
    expect(db.getDayHrSummaryByDateRange(START, END, 'someone-else')).toEqual([]);
  });

  it('runs on the phone schema, which has no user column', () => {
    const phone = new DatabaseSync(':memory:');
    for (const sql of STANDALONE_SQLITE_SCHEMA_STATEMENTS) phone.exec(sql);
    const db = serverDb();
    const insert = phone.prepare('INSERT INTO heart_rate_samples (ts, date, bpm) VALUES (?, ?, ?)');
    for (const [date, hr] of db.getHeartRateByDateRange(START, END)) {
      for (const s of hr) insert.run(s.timestamp, date, s.bpm);
    }
    const sql = buildDayHrSummarySql({ multiUser: false });
    expect(sql.trim().startsWith('SELECT')).toBe(true);
    const rows = phone.prepare(sql).all(START, END) as unknown as RawDayHrSummaryRow[];
    expect(rows.map(mapDayHrSummaryRow)).toEqual(db.getDayHrSummaryByDateRange(START, END));
  });

  it('copes with a day that has no usable reading', () => {
    expect(summarizeDayHr('2026-01-01', [])).toEqual({
      date: '2026-01-01',
      wornMin: 0,
      minutesByBpm: [],
    });
    expect(trimpFromSummary({ date: '2026-01-01', wornMin: 0, minutesByBpm: [] }, 60, 187, 'male')).toBe(0);
  });
});
