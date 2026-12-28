import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  buildPackedHrSql,
  calculateDailyStrain,
  DAY_HR_SUMMARY_SQL,
  DEFAULT_USER_ID,
  formatDateInTz,
  type HeartRateSample,
  mapDayHrSummaryRow,
  type RawDayHrSummaryRow,
  STANDALONE_SQLITE_SCHEMA_STATEMENTS,
  type StrainOptions,
  summarizeDayHr,
  effortFromSummary,
  unpackHrRow,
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

/** The query on the phone's own tables, which have no user column. */
function phoneRows() {
  const phone = new DatabaseSync(':memory:');
  for (const sql of STANDALONE_SQLITE_SCHEMA_STATEMENTS) phone.exec(sql);
  const insert = phone.prepare(
    'INSERT OR IGNORE INTO heart_rate_samples (ts, date, bpm) VALUES (?, ?, ?)',
  );
  for (const s of SAMPLES) insert.run(s.timestamp, formatDateInTz(s.timestamp, TZ), s.bpm);
  const rows = phone.prepare(DAY_HR_SUMMARY_SQL).all(START, END);
  return (rows as unknown as RawDayHrSummaryRow[]).map(mapDayHrSummaryRow);
}

describe('daily heart rate summary from SQL', () => {
  it('gives the TRIMP of the raw readings for every day and person', () => {
    const raw = serverDb().getHeartRateByDateRange(START, END);
    const rows = phoneRows();
    expect(rows.map((r) => r.date)).toEqual([...raw.keys()]);
    expect(rows.length).toBeGreaterThan(14);
    for (const row of rows) {
      const hr = raw.get(row.date) as HeartRateSample[];
      for (const p of PEOPLE) {
        const day = calculateDailyStrain(hr, p);
        const trimp = effortFromSummary(row, day.restingHrUsed, day.maxHrUsed, p.sex).trimp;
        expect(Math.abs(trimp - day.rawTrimp)).toBeLessThanOrEqual(0.051 + day.rawTrimp * 0.0001);
      }
    }
  });

  it('is bit for bit what the raw readings give, so it does not matter where a day comes from', () => {
    const db = serverDb();
    const raw = [...db.getHeartRateByDateRange(START, END)];
    expect(phoneRows()).toEqual(raw.map(([date, samples]) => summarizeDayHr(date, samples)));
    expect(db.getDayHrSummaryByDateRange(START, END)).toEqual(phoneRows());
  });

  it('counts at most 15 minutes for a gap, so a band left on the table is not worn', () => {
    const rows = new Map(phoneRows().map((r) => [r.date, r]));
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

  it('starts with SELECT, as Android asks of a query', () => {
    expect(DAY_HR_SUMMARY_SQL.startsWith('SELECT')).toBe(true);
    expect(buildPackedHrSql({ multiUser: false }).startsWith('SELECT')).toBe(true);
  });

  it('copes with a day that has no usable reading', () => {
    expect(summarizeDayHr('2026-01-01', [])).toEqual({
      date: '2026-01-01',
      wornMin: 0,
      minutesByBpm: [],
    });
    expect(effortFromSummary({ date: '2026-01-01', wornMin: 0, minutesByBpm: [] }, 60, 187, 'male').trimp).toBe(0);
  });
});

describe('packed heart-rate readings', () => {
  it('gives back every reading by date, in order, with its source', () => {
    const samples = SAMPLES.map((s, i) => (i % 97 === 0 ? { ...s, source: 'single_heart_rate' } : s));
    const db = new PulseDatabase(':memory:', crypto.randomBytes(32));
    db.upsertHeartRateSamples(samples, TZ, DEFAULT_USER_ID);
    const expected = new Map<string, HeartRateSample[]>();
    const rows = db.db.prepare('SELECT ts, date, bpm, source FROM heart_rate_samples ORDER BY date, ts').all();
    for (const r of rows as Array<{ ts: number; date: string; bpm: number; source: string }>) {
      const day = expected.get(r.date) ?? [];
      expected.set(r.date, [...day, { timestamp: r.ts, bpm: r.bpm, source: r.source }]);
    }
    const packed = db.getHeartRateByDateRange(START, END);
    expect([...packed]).toEqual([...expected]);
    expect([...packed.values()].flat().some((s) => s.source === 'single_heart_rate')).toBe(true);
    expect(db.getHeartRateByDateRange(START, END, 'someone-else').size).toBe(0);
  });

  it('copes with timestamps that roll over, a 41-hour date and readings out of order', () => {
    const from = 1_799_999_000;
    const times = [from, from + 990, from + 1_000, from + 41 * 3600];
    const readings = times.map((t) => `${t % 1_000_000}:70`);
    const unpack = (r: string[]) =>
      unpackHrRow({ date: '2027-01-15', from_ts: from, readings: r.join(',') }).map((s) => s.timestamp);
    expect(unpack(readings)).toEqual(times);
    expect(unpack([readings[2], readings[0], readings[3], readings[1]])).toEqual(times);
  });
});
