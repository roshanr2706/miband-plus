import type { DayHrSummary, UserProfileSettings } from '../storage/types.js';
import { buildDateList, shiftIsoDate } from '../time/index.js';
import { meanValidRhr } from './dashboardHelpers.js';
import { effortFromSummary } from './hrSummary.js';
import { resolveStrainRestingHr, type StrainResult, whoCardioMinutes } from './strain.js';
import type { DailyLoadEntry } from './trainingLoad.js';
import { type DailyLoad, LOAD_HISTORY_DAYS, wornLoadDays } from './wornDays.js';

/** Days averaged for the resting HR of a day that has none, as for daily strain. */
const RHR_FALLBACK_DAYS = 60;

export interface LoadHistoryInput {
  profile: Pick<UserProfileSettings, 'sex'>;
  summaries: Map<string, DayHrSummary>;
  restingHrFor: (date: string) => number | null;
  maxHrFor: (date: string) => number;
}

export interface LoadHistory {
  /** Was the band worn long enough on `date` to know its load? */
  isWorn(date: string): boolean;
  /** Training-load entries for the `days` ending on `date`, whose own strain is passed in. */
  loadEntries(
    date: string,
    days: number,
    today: { strain: StrainResult; hasHr: boolean; isPartialDay: boolean },
  ): DailyLoadEntry[];
}

type ScoredLoad = DailyLoad & { cardioMin: number };

/**
 * Past daily loads from heart-rate summaries, shared by Today and Trends so both see the same
 * history for a date. A date scores its whole history with its own max HR and resting HR fallback.
 */
export function createLoadHistory(input: LoadHistoryInput): LoadHistory {
  const summaries = [...input.summaries.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  const loadCache = new Map<string, ScoredLoad>();
  const contextCache = new Map<string, { maxHr: number; fallbackRhr: number | null }>();

  const contextFor = (date: string) => {
    let context = contextCache.get(date);
    if (!context) {
      const rhrs = buildDateList(shiftIsoDate(date, -1), RHR_FALLBACK_DAYS)
        .map(input.restingHrFor)
        .filter((v): v is number => v != null);
      context = { maxHr: input.maxHrFor(date), fallbackRhr: meanValidRhr(rhrs) };
      contextCache.set(date, context);
    }
    return context;
  };

  /** Loads of the `LOAD_HISTORY_DAYS` ending on `endDate`, as `endDate` scores them. */
  const loadsUpTo = (endDate: string): ScoredLoad[] => {
    const { maxHr, fallbackRhr } = contextFor(endDate);
    const out: ScoredLoad[] = [];
    const from = shiftIsoDate(endDate, 1 - LOAD_HISTORY_DAYS);
    for (const summary of summaries) {
      const { date } = summary;
      if (date < from || date > endDate) continue;
      const rhr = resolveStrainRestingHr(input.restingHrFor(date) ?? fallbackRhr, maxHr);
      const key = `${date}|${maxHr}|${rhr}`;
      let load = loadCache.get(key);
      if (!load) {
        const effort = effortFromSummary(summary, rhr, maxHr, input.profile.sex);
        load = {
          date,
          rawTrimp: effort.rawTrimp,
          wornMin: summary.wornMin,
          cardioMin: whoCardioMinutes(effort),
        };
        loadCache.set(key, load);
      }
      out.push(load);
    }
    return out;
  };

  const wornUpTo = (date: string) => {
    const loads = loadsUpTo(date);
    return { loads, worn: wornLoadDays(shiftIsoDate(date, 1), loads) };
  };

  return {
    isWorn: (date) => wornUpTo(date).worn.has(date),
    loadEntries(date, days, today) {
      const { loads, worn } = wornUpTo(date);
      const byDate = new Map(loads.map((l) => [l.date, l]));
      return buildDateList(date, days).map((d): DailyLoadEntry => {
        if (d === date) {
          return {
            date: d,
            rawTrimp: today.strain.rawTrimp,
            aerobicMin: whoCardioMinutes(today.strain),
            hasHrData: today.hasHr && (today.isPartialDay || worn.has(d)),
            isPartialDay: today.isPartialDay,
          };
        }
        const load = byDate.get(d);
        return {
          date: d,
          rawTrimp: load?.rawTrimp ?? 0,
          aerobicMin: load?.cardioMin ?? 0,
          hasHrData: worn.has(d),
        };
      });
    },
  };
}
