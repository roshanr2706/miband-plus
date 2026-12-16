import { memo, useState } from 'react';
import { type Lang, useCopy } from '../lib/i18n';
import { formatClockHm } from '../lib/format';
import type { DatedDetectedActivity, DetectedActivityKind } from '../lib/types';
import { Card } from './ui';

const KINDS: DetectedActivityKind[] = ['walking', 'running', 'cycling', 'cardio', 'other'];

export interface ActivityLabelChoice {
  startTime: number;
  endTime: number;
  kind?: DetectedActivityKind | null;
  dismissed?: boolean;
}

interface DetectedActivitiesCardProps {
  lang: Lang;
  activities: DatedDetectedActivity[];
  /** Saves a choice; omitted = read-only. */
  onSaveLabel?: (choice: ActivityLabelChoice) => Promise<void>;
  /** Show each activity's date (multi-day lists). */
  showDate?: boolean;
}

/**
 * Exercise found in heart rate but not logged. Each one can be confirmed, given another type
 * or dismissed; the choice is stored and applied on later views.
 */
export const DetectedActivitiesCard = memo(function DetectedActivitiesCard({
  lang,
  activities,
  onSaveLabel,
  showDate = false,
}: DetectedActivitiesCardProps) {
  const t = useCopy(lang);
  const [busyKey, setBusyKey] = useState<number | null>(null);
  const [editingKey, setEditingKey] = useState<number | null>(null);
  const [error, setError] = useState(false);

  if (activities.length === 0) return null;

  const kindLabels: Record<DetectedActivityKind, string> = {
    walking: t.detectedKindWalking,
    running: t.detectedKindRunning,
    cycling: t.detectedKindCycling,
    cardio: t.detectedKindCardio,
    other: t.detectedKindOther,
  };
  const kindLabel = (k: DetectedActivityKind) => kindLabels[k];

  const save = async (a: DatedDetectedActivity, choice: Omit<ActivityLabelChoice, 'startTime' | 'endTime'>) => {
    if (!onSaveLabel) return;
    setBusyKey(a.startTime);
    setError(false);
    try {
      await onSaveLabel({ startTime: a.startTime, endTime: a.endTime, ...choice });
      setEditingKey(null);
    } catch {
      setError(true);
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <Card>
      <div className="flex items-baseline justify-between">
        <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
          {t.detectedActivitiesTitle}
        </h3>
        <span className="text-[11px] text-zinc-500 dark:text-zinc-400">{t.detectedActivitiesHint}</span>
      </div>
      <ul className="mt-3 divide-y divide-zinc-200/80 dark:divide-white/8" data-detected-activities="true">
        {activities.map((a) => {
          const busy = busyKey === a.startTime;
          return (
            <li key={`${a.date}-${a.startTime}`} className="py-2.5 first:pt-0 last:pb-0">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  {kindLabel(a.kind)}
                  {!a.confirmed && (
                    <span className="ml-1.5 text-[11px] font-normal text-zinc-500 dark:text-zinc-400">
                      {t.detectedGuess}
                    </span>
                  )}
                </span>
                <span className="text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
                  {showDate ? `${a.date.slice(5)} · ` : ''}
                  {formatClockHm(a.startTime)}–{formatClockHm(a.endTime)}
                </span>
              </div>
              <div className="mt-0.5 text-xs tabular-nums text-zinc-600 dark:text-zinc-300">
                {[
                  t.detectedDuration.replace('{n}', String(a.durationMin)),
                  a.avgBpm != null ? t.detectedAvgHr.replace('{n}', String(a.avgBpm)) : null,
                  t.detectedStrain.replace('{n}', a.strainIndex.toFixed(1)),
                  a.stepsPerMin != null ? t.detectedCadence.replace('{n}', String(a.stepsPerMin)) : null,
                  a.bandConfirmed ? t.detectedBandAgrees : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
              {onSaveLabel && (
                <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
                  {!a.confirmed && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void save(a, { kind: a.kind })}
                      className="rounded-md bg-zinc-900 px-2 py-1 font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
                    >
                      {t.detectedConfirm}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setEditingKey(editingKey === a.startTime ? null : a.startTime)}
                    className="rounded-md px-2 py-1 text-zinc-700 ring-1 ring-zinc-300 disabled:opacity-50 dark:text-zinc-200 dark:ring-white/15"
                  >
                    {t.detectedChangeType}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void save(a, { dismissed: true })}
                    className="rounded-md px-2 py-1 text-zinc-500 disabled:opacity-50 dark:text-zinc-400"
                  >
                    {t.detectedDismiss}
                  </button>
                </div>
              )}
              {onSaveLabel && editingKey === a.startTime && (
                <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
                  {KINDS.map((k) => (
                    <button
                      key={k}
                      type="button"
                      disabled={busy}
                      onClick={() => void save(a, { kind: k })}
                      className={`rounded-md px-2 py-1 ring-1 disabled:opacity-50 ${
                        k === a.kind
                          ? 'ring-zinc-900 text-zinc-900 dark:ring-zinc-100 dark:text-zinc-100'
                          : 'ring-zinc-300 text-zinc-600 dark:ring-white/15 dark:text-zinc-300'
                      }`}
                    >
                      {kindLabel(k)}
                    </button>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {error && <p className="mt-2 text-xs text-red-600 dark:text-red-400">{t.detectedSaveFailed}</p>}
    </Card>
  );
});
