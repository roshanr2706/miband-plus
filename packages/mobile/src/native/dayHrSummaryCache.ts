import { type DayHrSummary, formatDateInTz, type HeartRateSample, shiftIsoDate } from '@miband-pulse/core';

/**
 * Heart-rate summaries of days already read, kept in memory while the app runs. Every view needs
 * the same weeks of load history, and on the phone they are the slowest thing it reads.
 *
 * A sync only rewrites the last days, so it drops those and later ones and the rest stays.
 */
export class DayHrSummaryCache {
  /** Null for a date that was read and has no usable heart rate. */
  private readonly days = new Map<string, DayHrSummary | null>();
  private version = 0;

  /** Summaries of `startDate` to `endDate`, reading only the stretch that is not kept yet. */
  async get(
    startDate: string,
    endDate: string,
    read: (from: string, to: string) => Promise<DayHrSummary[]>,
  ): Promise<DayHrSummary[]> {
    const found = new Map(this.days);
    const missing: string[] = [];
    const dates: string[] = [];
    for (let date = startDate; date <= endDate; date = shiftIsoDate(date, 1)) {
      dates.push(date);
      if (!found.has(date)) missing.push(date);
    }
    if (missing.length > 0) {
      const from = missing[0];
      const to = missing[missing.length - 1];
      const version = this.version;
      const rows = new Map((await read(from, to)).map((day) => [day.date, day]));
      for (const date of dates) {
        if (date < from || date > to) continue;
        const day = rows.get(date) ?? null;
        found.set(date, day);
        // Readings written while this was being read may be missing from it.
        if (version === this.version) this.days.set(date, day);
      }
    }
    return dates.flatMap((date) => found.get(date) ?? []);
  }

  /** Forgets the days that `samples` were written to. Call it after writing, even if that failed. */
  written(samples: readonly HeartRateSample[], timeZone: string): void {
    if (samples.length === 0) return;
    let first = Infinity;
    for (const s of samples) first = Math.min(first, s.timestamp);
    // Two days earlier: a reading's date follows its own UTC offset, which may differ from `timeZone`
    // and from the one it was saved with before.
    const firstDate = shiftIsoDate(formatDateInTz(first, timeZone), -2);
    this.version++;
    for (const date of this.days.keys()) if (date >= firstDate) this.days.delete(date);
  }

  /** Forgets the days before `date`, or every day, once their readings were deleted. */
  removedBefore(date?: string): void {
    this.version++;
    for (const day of this.days.keys()) if (date == null || day < date) this.days.delete(day);
  }
}
