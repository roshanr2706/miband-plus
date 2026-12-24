import { useCallback, useEffect, useRef, useState } from 'react';
import type { PulseApiClient } from '../../lib/api';
import { type CopyDict, type Lang, useCopy } from '../../lib/i18n';
import type { WeeklyPlanResponse, WeeklyTargets, WeekSummary } from '../../lib/types';
import { Card } from '../ui';

interface WeeklyPlanCardProps {
  lang: Lang;
  api: PulseApiClient;
  /** Changes when new data may have arrived (e.g. after a sync). */
  refreshKey?: string;
}

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}

export function countMet(week: WeekSummary): number {
  return [week.met.cardio, week.met.strain, week.met.bedtime].filter((v) => v === true).length;
}

interface Row {
  key: 'cardio' | 'strain' | 'bedtime';
  label: string;
  value: string;
  /** 0–1 progress toward the target (bedtime: 1 when within the spread). */
  progress: number | null;
  met: boolean | null;
}

export function weekRows(t: CopyDict, week: WeekSummary, targets: WeeklyTargets): Row[] {
  return [
    {
      key: 'cardio',
      label: t.weeklyCardio,
      value: fill(t.weeklyCardioValue, { value: week.cardioMin, target: targets.cardioMin }),
      progress: targets.cardioMin > 0 ? Math.min(1, week.cardioMin / targets.cardioMin) : 1,
      met: week.met.cardio,
    },
    {
      key: 'strain',
      label: t.weeklyStrain,
      value:
        week.avgStrainPct == null
          ? '–'
          : fill(t.weeklyStrainValue, { value: Math.round(week.avgStrainPct), target: targets.avgStrainPct }),
      progress:
        week.avgStrainPct == null ? null : targets.avgStrainPct > 0 ? Math.min(1, week.avgStrainPct / targets.avgStrainPct) : 1,
      met: week.met.strain,
    },
    {
      key: 'bedtime',
      // The spread covers the latest nights, not the calendar week, so say how many.
      label:
        week.bedtimeSpreadMin == null
          ? t.weeklyBedtime
          : fill(t.weeklyBedtimeNights, { n: week.bedtimeNights }),
      value:
        week.bedtimeSpreadMin == null
          ? fill(t.weeklyBedtimeWaiting, { n: week.bedtimeNights })
          : fill(t.weeklyBedtimeValue, { value: week.bedtimeSpreadMin, target: targets.bedtimeSpreadMin }),
      progress:
        week.bedtimeSpreadMin == null
          ? null
          : Math.min(1, targets.bedtimeSpreadMin / Math.max(1, week.bedtimeSpreadMin)),
      met: week.met.bedtime,
    },
  ];
}

/** This week's targets and progress; on Sunday, a recap of the week. */
export function WeeklyPlanCard({ lang, api, refreshKey }: WeeklyPlanCardProps) {
  const t = useCopy(lang);
  const [data, setData] = useState<WeeklyPlanResponse | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<keyof WeeklyTargets, string>>({
    cardioMin: '',
    avgStrainPct: '',
    bedtimeSpreadMin: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const apiRef = useRef(api);
  apiRef.current = api;

  const load = useCallback(async () => {
    const activeApi = apiRef.current;
    try {
      const res = await activeApi.getWeeklyPlan();
      if (apiRef.current === activeApi) setData(res);
    } catch {
      // Card stays hidden when the plan can't be loaded.
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  if (!data) return null;
  const week = data.thisWeek;
  const recap = data.isRecapDay;

  const save = async () => {
    setBusy(true);
    setError(false);
    try {
      await api.updateSettings({
        weeklyTargets: {
          cardioMin: Number(draft.cardioMin),
          avgStrainPct: Number(draft.avgStrainPct),
          bedtimeSpreadMin: Number(draft.bedtimeSpreadMin),
        },
      });
      setEditing(false);
      await load();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  const fields: Array<{ key: keyof WeeklyTargets; label: string }> = [
    { key: 'cardioMin', label: t.weeklyTargetCardio },
    { key: 'avgStrainPct', label: t.weeklyTargetStrain },
    { key: 'bedtimeSpreadMin', label: t.weeklyTargetBedtime },
  ];

  return (
    <Card>
      <div className="flex items-baseline justify-between">
        <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
          {recap ? t.weeklyRecapTitle : t.weeklyTitle}
        </h3>
        {!editing && (
          <button
            type="button"
            onClick={() => {
              setDraft({
                cardioMin: String(data.targets.cardioMin),
                avgStrainPct: String(data.targets.avgStrainPct),
                bedtimeSpreadMin: String(data.targets.bedtimeSpreadMin),
              });
              setEditing(true);
            }}
            className="text-xs text-zinc-500 dark:text-zinc-400"
          >
            {t.weeklyEditTargets}
          </button>
        )}
      </div>
      {recap && (
        <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
          {fill(t.weeklyRecapSummary, { met: countMet(week) })}
        </p>
      )}

      {!editing && (
        <ul className="mt-2 space-y-2" data-weekly-plan={week.weekStart}>
          {weekRows(t, week, data.targets).map((r) => (
            <li key={r.key} className="text-xs">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-zinc-700 dark:text-zinc-200">{r.label}</span>
                <span className="tabular-nums text-zinc-900 dark:text-zinc-100">
                  {r.value}
                  {r.met === true && <span className="ml-1.5 text-emerald-600 dark:text-emerald-400">✓</span>}
                  {recap && r.met === false && (
                    <span className="ml-1.5 text-amber-600 dark:text-amber-400">{t.weeklyMissed}</span>
                  )}
                </span>
              </div>
              {r.progress != null && (
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-zinc-200 dark:bg-white/10">
                  <div
                    className={`h-full rounded-full ${r.met ? 'bg-emerald-500' : 'bg-zinc-500 dark:bg-zinc-400'}`}
                    style={{ width: `${Math.round(r.progress * 100)}%` }}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {!editing && recap && (
        <p className="mt-2 text-xs tabular-nums text-zinc-600 dark:text-zinc-300">
          {fill(t.weeklyRecapAverages, {
            sleep: week.avgSleepScore != null ? Math.round(week.avgSleepScore) : '–',
            recovery: week.avgRecovery != null ? Math.round(week.avgRecovery) : '–',
          })}
        </p>
      )}
      {!editing && !recap && data.lastWeek.daysElapsed === 7 && (
        <p className="mt-2 text-[11px] text-zinc-500 dark:text-zinc-400">
          {fill(t.weeklyLastWeek, { met: countMet(data.lastWeek) })}
        </p>
      )}

      {editing && (
        <div className="mt-2 space-y-1.5 text-xs">
          {fields.map(({ key, label }) => (
            <label key={key} className="flex items-center justify-between gap-2">
              <span className="text-zinc-700 dark:text-zinc-200">{label}</span>
              <input
                type="number"
                inputMode="numeric"
                value={draft[key]}
                onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
                className="w-20 rounded-md border border-zinc-300 bg-transparent px-2 py-1 text-right tabular-nums dark:border-white/15"
              />
            </label>
          ))}
          <div className="flex gap-1.5 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => void save()}
              className="rounded-md bg-zinc-900 px-2.5 py-1 font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
            >
              {t.weeklySave}
            </button>
            <button type="button" onClick={() => setEditing(false)} className="px-2 py-1 text-zinc-500 dark:text-zinc-400">
              {t.weeklyCancel}
            </button>
          </div>
        </div>
      )}
      {error && <p className="mt-2 text-xs text-red-600 dark:text-red-400">{t.weeklySaveFailed}</p>}
    </Card>
  );
}
