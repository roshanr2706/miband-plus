import { memo, useState } from 'react';
import { formatMinuteOfDay, parseMinuteOfDay } from '../../lib/format';
import { type Lang, useCopy } from '../../lib/i18n';
import type { BedtimePlan } from '../../lib/types';
import { Card } from '../ui';

interface BedtimePlanCardProps {
  lang: Lang;
  plan: BedtimePlan;
  /** Sets (minutes after midnight) or clears (`null`) the wake time for the plan's morning. */
  onSetWake?: (min: number | null) => Promise<void>;
}

function formatDuration(min: number): string {
  return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`;
}

/** Tonight's recommended bedtime, counted back from the wake time the user needs. */
export const BedtimePlanCard = memo(function BedtimePlanCard({ lang, plan, onSetWake }: BedtimePlanCardProps) {
  const t = useCopy(lang);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(formatMinuteOfDay(plan.wakeTimeMin));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const sourceLabel =
    plan.wakeSource === 'override'
      ? t.bedtimeWakeOverride
      : plan.wakeSource === 'usual'
        ? t.bedtimeWakeUsual
        : t.bedtimeWakeDefault;

  const submit = async (min: number | null) => {
    if (!onSetWake) return;
    setBusy(true);
    setError(false);
    try {
      await onSetWake(min);
      setEditing(false);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <div className="flex items-baseline justify-between">
        <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{t.bedtimeTitle}</h3>
        <span className="text-[11px] text-zinc-500 dark:text-zinc-400">{t.bedtimeTonight}</span>
      </div>
      <div className="mt-2 flex items-baseline gap-2" data-bedtime-plan="true">
        <span className="text-2xl font-bold tabular-nums text-zinc-900 dark:text-zinc-50">
          {formatMinuteOfDay(plan.bedtimeMin)}
        </span>
        <span className="text-xs text-zinc-500 dark:text-zinc-400">{t.bedtimeInBedBy}</span>
      </div>
      <p className="mt-1 text-xs tabular-nums text-zinc-600 dark:text-zinc-300">
        {t.bedtimeDetail
          .replace('{wake}', formatMinuteOfDay(plan.wakeTimeMin))
          .replace('{source}', sourceLabel)
          .replace('{sleep}', formatDuration(plan.sleepNeedMin))
          .replace('{bed}', formatDuration(plan.timeInBedMin))}
      </p>
      {onSetWake && !editing && (
        <div className="mt-2 flex gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => {
              setValue(formatMinuteOfDay(plan.wakeTimeMin));
              setEditing(true);
            }}
            className="rounded-md px-2 py-1 text-zinc-700 ring-1 ring-zinc-300 dark:text-zinc-200 dark:ring-white/15"
          >
            {t.bedtimeChangeWake}
          </button>
          {plan.wakeSource === 'override' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void submit(null)}
              className="rounded-md px-2 py-1 text-zinc-500 disabled:opacity-50 dark:text-zinc-400"
            >
              {t.bedtimeUseUsual}
            </button>
          )}
        </div>
      )}
      {onSetWake && editing && (
        <div className="mt-2 flex items-center gap-1.5 text-xs">
          <label className="sr-only" htmlFor="bedtime-wake-input">
            {t.bedtimeWakeLabel}
          </label>
          <input
            id="bedtime-wake-input"
            type="time"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="rounded-md border border-zinc-300 bg-transparent px-2 py-1 tabular-nums dark:border-white/15"
          />
          <button
            type="button"
            disabled={busy || parseMinuteOfDay(value) == null}
            onClick={() => void submit(parseMinuteOfDay(value))}
            className="rounded-md bg-zinc-900 px-2 py-1 font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
          >
            {t.bedtimeSave}
          </button>
          <button
            type="button"
            onClick={() => setEditing(false)}
            className="rounded-md px-2 py-1 text-zinc-500 dark:text-zinc-400"
          >
            {t.bedtimeCancel}
          </button>
        </div>
      )}
      {error && <p className="mt-2 text-xs text-red-600 dark:text-red-400">{t.bedtimeSaveFailed}</p>}
    </Card>
  );
});
