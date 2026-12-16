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

  const save = async (
    a: DatedDetectedActivity,
    choice: Omit<ActivityLabelChoice, 'startTime' | 'endTime'>,
  ) => {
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
        <h3 className="font-label text-label-sm uppercase text-on-surface">
          {t.detectedActivitiesTitle}
        </h3>
        <span className="font-body text-body-sm text-on-variant">{t.detectedActivitiesHint}</span>
      </div>
      <ul className="mt-3 flex flex-col gap-2" data-detected-activities="true">
        {activities.map((a) => {
          const busy = busyKey === a.startTime;
          return (
            <li key={`${a.date}-${a.startTime}`} className="rounded-xl bg-surface-mid px-3 py-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-label text-label-lg uppercase text-on-surface">
                  {kindLabel(a.kind)}
                  {!a.confirmed && (
                    <span className="ml-1.5 font-body text-body-sm normal-case text-on-variant">
                      {t.detectedGuess}
                    </span>
                  )}
                </span>
                <span className="font-mono text-mono-sm tabular-nums text-on-variant">
                  {showDate ? `${a.date.slice(5)} · ` : ''}
                  {formatClockHm(a.startTime)}–{formatClockHm(a.endTime)}
                </span>
              </div>
              <div className="mt-0.5 font-mono text-mono-sm tabular-nums text-on-variant">
                {[
                  t.detectedDuration.replace('{n}', String(a.durationMin)),
                  a.avgBpm != null ? t.detectedAvgHr.replace('{n}', String(a.avgBpm)) : null,
                  t.detectedStrain.replace('{n}', a.strainIndex.toFixed(1)),
                  a.stepsPerMin != null
                    ? t.detectedCadence.replace('{n}', String(a.stepsPerMin))
                    : null,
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
                      className="rounded-full bg-on-surface px-3 py-1 font-label text-label-sm uppercase text-surface disabled:opacity-50"
                    >
                      {t.detectedConfirm}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setEditingKey(editingKey === a.startTime ? null : a.startTime)}
                    className="rounded-full bg-surface-high px-3 py-1 font-label text-label-sm uppercase text-on-surface disabled:opacity-50"
                  >
                    {t.detectedChangeType}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void save(a, { dismissed: true })}
                    className="rounded-full px-3 py-1 font-label text-label-sm uppercase text-on-variant disabled:opacity-50"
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
                      className={`rounded-full px-3 py-1 font-label text-label-sm uppercase disabled:opacity-50 ${
                        k === a.kind ? 'bg-strain text-white' : 'bg-surface-high text-on-variant'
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
      {error && (
        <p className="mt-2 font-body text-body-sm text-recovery-red">{t.detectedSaveFailed}</p>
      )}
    </Card>
  );
});
