import { ChevronDown } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PulseApiClient } from '../../lib/api';
import { type Lang, useCopy } from '../../lib/i18n';
import { exerciseName, isTimed, muscleName, setText } from '../../lib/strength';
import type { StrengthResponse, StrengthSession } from '../../lib/types';
import { Card } from '../ui';
import { StrengthSheet } from './StrengthSheet';

const SHOWN = 3;
/** Length first offered for a session the band did not record. */
const DEFAULT_LENGTH_SEC = 45 * 60;

/** Logged strength sessions, sets per muscle this week, and personal records. */
export function StrengthCard({
  lang,
  api,
  refreshKey,
  onChanged,
}: {
  lang: Lang;
  api: PulseApiClient;
  refreshKey?: string;
  /** Called after a save or delete, since lifting counts towards strain. */
  onChanged?: () => Promise<void> | void;
}) {
  const t = useCopy(lang);
  const [data, setData] = useState<StrengthResponse | null>(null);
  const [open, setOpen] = useState<StrengthSession | { startTime: number; endTime: number } | null>(null);
  const [all, setAll] = useState(false);
  const apiRef = useRef(api);
  apiRef.current = api;

  const load = useCallback(async () => {
    const activeApi = apiRef.current;
    try {
      const res = await activeApi.getStrength();
      if (apiRef.current === activeApi) setData(res);
    } catch {
      // The card stays hidden when the log can't be loaded.
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, api, refreshKey]);

  const close = useCallback(() => setOpen(null), []);
  if (!data) return null;

  const changed = async () => {
    await load();
    void onChanged?.();
  };
  const startNew = () => {
    const now = Math.floor(Date.now() / 1000);
    setOpen(data.unlogged ?? { startTime: now - DEFAULT_LENGTH_SEC, endTime: now });
  };
  const most = Math.max(1, ...data.weeklySets.map((m) => m.sets));
  const saved = open && 'exercises' in open ? open : null;
  const records = all ? data.records : data.records.slice(0, SHOWN);
  const sessions = all ? data.sessions : data.sessions.slice(0, SHOWN);

  return (
    <Card className="lg:col-span-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="section-title">{t.strengthTitle}</h3>
        <button
          type="button"
          onClick={startNew}
          className="rounded-full bg-on-surface px-3.5 py-1.5 font-label text-label-sm uppercase text-surface"
        >
          {data.unlogged ? t.strengthLogWorkout : t.strengthLog}
        </button>
      </div>

      {data.weeklySets.length > 0 && (
        <div className="mt-3">
          <h4 className="text-[11px] text-zinc-500 dark:text-zinc-400">{t.strengthWeeklySets}</h4>
          <ul className="mt-1.5 grid gap-x-6 gap-y-1.5 sm:grid-cols-2" data-weekly-sets="true">
            {data.weeklySets.map((m) => (
              <li key={m.muscle} className="flex items-center gap-2 text-xs">
                <span className="w-20 shrink-0 truncate text-zinc-700 dark:text-zinc-200">
                  {muscleName(t, m.muscle)}
                </span>
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-high">
                  <span
                    className="block h-full rounded-full bg-strain"
                    style={{ width: `${(m.sets / most) * 100}%` }}
                  />
                </span>
                <span className="w-7 text-right tabular-nums text-zinc-900 dark:text-zinc-100">{m.sets}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {records.length > 0 && (
        <div className="mt-4">
          <h4 className="text-[11px] text-zinc-500 dark:text-zinc-400">{t.strengthRecords}</h4>
          <ul className="mt-1 space-y-1.5" data-strength-records="true">
            {records.map((r) => (
              <li key={r.id} className="flex items-baseline justify-between gap-2 text-xs">
                <span className="truncate text-zinc-700 dark:text-zinc-200">
                  {exerciseName(t, r)}
                  {r.isNew && (
                    <span className="ml-1.5 text-emerald-600 dark:text-emerald-400">{t.strengthNewRecord}</span>
                  )}
                </span>
                <span className="shrink-0 tabular-nums text-zinc-900 dark:text-zinc-100">
                  {setText(r.best, r.id)}
                  {r.oneRepMaxKg != null && r.best.reps > 1 && !isTimed(r.id) && (
                    <span className="ml-1.5 text-zinc-500 dark:text-zinc-400">
                      {t.strengthOneRepMax.replace('{kg}', String(Math.round(r.oneRepMaxKg)))}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {sessions.length > 0 && (
        <div className="mt-4">
          <h4 className="text-[11px] text-zinc-500 dark:text-zinc-400">{t.strengthSessions}</h4>
          <ul className="mt-1 divide-y divide-zinc-200 dark:divide-white/5">
            {sessions.map((s) => (
              <li key={s.startTime}>
                <button
                  type="button"
                  onClick={() => setOpen(s)}
                  className="flex w-full items-baseline justify-between gap-3 py-2 text-left text-xs"
                >
                  <span className="shrink-0 tabular-nums text-zinc-500 dark:text-zinc-400">
                    {s.date.slice(5)}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-zinc-800 dark:text-zinc-100">
                    {s.exercises.map((e) => exerciseName(t, e)).join(', ')}
                  </span>
                  {s.effort != null && (
                    <span className="shrink-0 tabular-nums text-zinc-500 dark:text-zinc-400">
                      {t.activityEffortShort.replace('{n}', String(s.effort))}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(data.records.length > SHOWN || data.sessions.length > SHOWN) && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          className="mt-2 inline-flex items-center gap-1 text-xs text-zinc-500 dark:text-zinc-400"
        >
          {all ? t.strengthLess : t.strengthMore}
          <ChevronDown className={`h-3.5 w-3.5 ${all ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
      )}

      {open && (
        <StrengthSheet
          key={open.startTime}
          lang={lang}
          initial={open}
          recent={data.recentExercises}
          onClose={close}
          onSave={async (draft) => {
            await api.saveStrength(draft);
            await changed();
          }}
          onDelete={
            saved
              ? async () => {
                  await api.deleteStrength(saved.startTime);
                  await changed();
                }
              : undefined
          }
        />
      )}
    </Card>
  );
}
