import { useCallback, useEffect, useRef, useState } from 'react';
import type { PulseApiClient } from '../../lib/api';
import { shiftIsoDate } from '../../lib/format';
import { type CopyDict, type Lang, useCopy } from '../../lib/i18n';
import type { HabitDefinition, HabitMetricImpact, HabitsResponse } from '../../lib/types';
import { Card } from '../ui';

interface HabitJournalCardProps {
  lang: Lang;
  api: PulseApiClient;
  todayDate: string;
  /** Changes when new data may have arrived (e.g. after a sync), to refresh the impact. */
  refreshKey?: string;
}

const BUILT_IN_LABEL_KEYS: Record<string, keyof CopyDict> = {
  alcohol: 'habitAlcohol',
  late_meal: 'habitLateMeal',
  late_caffeine: 'habitLateCaffeine',
  screens_in_bed: 'habitScreensInBed',
};

export function habitLabel(t: CopyDict, habit: HabitDefinition): string {
  const key = BUILT_IN_LABEL_KEYS[habit.id];
  return habit.label ?? (key ? String(t[key]) : habit.id);
}

function metricLabel(t: CopyDict, m: HabitMetricImpact['metric']): string {
  return m === 'restingHrBpm' ? t.habitsMetricRhr : m === 'sleepScore' ? t.habitsMetricSleep : t.habitsMetricRecovery;
}

export function formatImpactDelta(m: HabitMetricImpact): string {
  if (m.delta == null) return '';
  const sign = m.delta > 0 ? '+' : m.delta < 0 ? '−' : '±';
  const abs = Math.abs(m.delta);
  return m.metric === 'restingHrBpm' ? `${sign}${abs.toFixed(1)} bpm` : `${sign}${Math.round(abs)}`;
}

function impactTone(m: HabitMetricImpact): string {
  if (m.strength == null || m.strength === 'none') return 'text-zinc-500 dark:text-zinc-400';
  return m.worse ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400';
}

/**
 * Morning habit journal: tick what happened yesterday, and after ~3 weeks of entries see how
 * each habit relates to the next day's resting HR, sleep score and recovery.
 */
export function HabitJournalCard({ lang, api, todayDate, refreshKey }: HabitJournalCardProps) {
  const t = useCopy(lang);
  const logDate = shiftIsoDate(todayDate, -1);
  const [data, setData] = useState<HabitsResponse | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [savedFor, setSavedFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draftList, setDraftList] = useState<HabitDefinition[]>([]);
  const [newLabel, setNewLabel] = useState('');
  const apiRef = useRef(api);
  apiRef.current = api;

  const load = useCallback(async () => {
    const activeApi = apiRef.current;
    try {
      const res = await activeApi.getHabits();
      if (apiRef.current !== activeApi) return;
      setData(res);
      const entry = res.log.find((l) => l.date === logDate);
      setChecked(new Set(entry?.done ?? []));
      setSavedFor(entry ? logDate : null);
    } catch {
      // The card stays hidden when habits can't be loaded.
    }
  }, [logDate]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  if (!data) return null;

  const toggle = (id: string) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setSavedFor(null);
  };

  const saveLog = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.saveHabitLog(
        logDate,
        data.habits.filter((h) => checked.has(h.id)).map((h) => h.id),
      );
      await load();
    } catch {
      setError(t.habitsSaveFailed);
    } finally {
      setBusy(false);
    }
  };

  const saveList = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.updateSettings({ habits: draftList });
      setEditing(false);
      await load();
    } catch {
      setError(t.habitsSaveFailed);
    } finally {
      setBusy(false);
    }
  };

  const addHabit = () => {
    const label = newLabel.trim().slice(0, 40);
    if (!label || draftList.length >= 12) return;
    setDraftList((prev) => [...prev, { id: `c-${Date.now().toString(36)}`, label }]);
    setNewLabel('');
  };

  const ready = data.impact.filter((i) => i.status === 'ready');

  return (
    <Card>
      <div className="flex items-baseline justify-between">
        <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{t.habitsTitle}</h3>
        {!editing && (
          <button
            type="button"
            onClick={() => {
              setDraftList(data.habits);
              setEditing(true);
            }}
            className="text-xs text-zinc-500 dark:text-zinc-400"
          >
            {t.habitsEditList}
          </button>
        )}
      </div>

      {!editing && (
        <>
          <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-300">{t.habitsYesterdayPrompt}</p>
          <div className="mt-2 flex flex-wrap gap-1.5" data-habit-log={logDate}>
            {data.habits.map((h) => (
              <button
                key={h.id}
                type="button"
                aria-pressed={checked.has(h.id)}
                onClick={() => toggle(h.id)}
                className={`rounded-full px-2.5 py-1 text-xs ring-1 ${
                  checked.has(h.id)
                    ? 'bg-zinc-900 text-white ring-zinc-900 dark:bg-zinc-100 dark:text-zinc-900 dark:ring-zinc-100'
                    : 'text-zinc-700 ring-zinc-300 dark:text-zinc-200 dark:ring-white/15'
                }`}
              >
                {habitLabel(t, h)}
              </button>
            ))}
          </div>
          <div className="mt-2 flex items-center gap-2 text-xs">
            <button
              type="button"
              disabled={busy}
              onClick={() => void saveLog()}
              className="rounded-md bg-zinc-900 px-2.5 py-1 font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
            >
              {t.habitsSave}
            </button>
            {savedFor === logDate && <span className="text-zinc-500 dark:text-zinc-400">{t.habitsSaved}</span>}
          </div>

          <div className="mt-3 border-t border-zinc-200 pt-2 dark:border-white/10">
            <p className="text-xs font-medium text-zinc-700 dark:text-zinc-200">{t.habitsImpactTitle}</p>
            {data.loggedDays < data.minLoggedDays ? (
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                {t.habitsCollecting
                  .replace('{n}', String(data.loggedDays))
                  .replaceAll('{min}', String(data.minLoggedDays))}
              </p>
            ) : (
              <>
                <ul className="mt-1 space-y-1.5">
                  {data.impact.map((i) => (
                    <li key={i.habit.id} className="text-xs" data-habit-impact={i.habit.id}>
                      <span className="font-medium text-zinc-800 dark:text-zinc-100">{habitLabel(t, i.habit)}</span>{' '}
                      {i.status === 'ready' ? (
                        <span className="tabular-nums">
                          {i.metrics.map((m, idx) => (
                            <span key={m.metric} className={impactTone(m)}>
                              {idx > 0 ? ' · ' : ''}
                              {metricLabel(t, m.metric)}{' '}
                              {m.delta == null || m.strength === 'none' ? t.habitsNoEffect : formatImpactDelta(m)}
                            </span>
                          ))}
                          <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">
                            {t.habitsDays.replace('{with}', String(i.daysWith)).replace('{without}', String(i.daysWithout))}
                          </span>
                        </span>
                      ) : (
                        <span className="text-zinc-500 dark:text-zinc-400">{t.habitsNotEnough}</span>
                      )}
                    </li>
                  ))}
                </ul>
                {ready.length > 0 && (
                  <p className="mt-2 text-[11px] text-zinc-500 dark:text-zinc-400">{t.habitsImpactHint}</p>
                )}
              </>
            )}
          </div>
        </>
      )}

      {editing && (
        <div className="mt-2 space-y-1.5 text-xs">
          {draftList.map((h) => (
            <div key={h.id} className="flex items-center justify-between">
              <span className="text-zinc-800 dark:text-zinc-100">{habitLabel(t, h)}</span>
              <button
                type="button"
                onClick={() => setDraftList((prev) => prev.filter((x) => x.id !== h.id))}
                className="text-zinc-500 dark:text-zinc-400"
              >
                {t.habitsRemove}
              </button>
            </div>
          ))}
          <div className="flex gap-1.5">
            <label className="sr-only" htmlFor="habit-new-input">
              {t.habitsNewPlaceholder}
            </label>
            <input
              id="habit-new-input"
              value={newLabel}
              maxLength={40}
              placeholder={t.habitsNewPlaceholder}
              onChange={(e) => setNewLabel(e.target.value)}
              className="min-w-0 flex-1 rounded-md border border-zinc-300 bg-transparent px-2 py-1 dark:border-white/15"
            />
            <button
              type="button"
              disabled={!newLabel.trim() || draftList.length >= 12}
              onClick={addHabit}
              className="rounded-md px-2 py-1 ring-1 ring-zinc-300 disabled:opacity-50 dark:ring-white/15"
            >
              {t.habitsAdd}
            </button>
          </div>
          <div className="flex gap-1.5 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => void saveList()}
              className="rounded-md bg-zinc-900 px-2.5 py-1 font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
            >
              {t.habitsSave}
            </button>
            <button type="button" onClick={() => setEditing(false)} className="px-2 py-1 text-zinc-500 dark:text-zinc-400">
              {t.habitsCancel}
            </button>
          </div>
        </div>
      )}
      {error && <p className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</p>}
    </Card>
  );
}
