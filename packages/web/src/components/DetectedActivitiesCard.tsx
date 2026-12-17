import { Bike, Dumbbell, Flame, Footprints, HeartPulse, NotebookPen, X } from 'lucide-react';
import { memo, type ReactNode, useEffect, useState } from 'react';
import { formatClockHm } from '../lib/format';
import { type Lang, useCopy } from '../lib/i18n';
import type { DatedDetectedActivity, DetectedActivityKind } from '../lib/types';
import { formatHm, Panel, PanelHeader, PULSE_HEX } from './ui/pulse';

const KINDS: DetectedActivityKind[] = ['walking', 'running', 'cycling', 'cardio', 'other'];
const NOTE_MAX = 500;

export interface ActivityLabelChoice {
  startTime: number;
  endTime: number;
  kind?: DetectedActivityKind | null;
  dismissed?: boolean;
  /** How hard it felt, 1–10; `null` clears it. */
  effort?: number | null;
  note?: string | null;
}

type SaveLabel = (choice: ActivityLabelChoice) => Promise<void>;

const KIND_ICON: Record<DetectedActivityKind, typeof Bike> = {
  walking: Footprints,
  running: Flame,
  cycling: Bike,
  cardio: HeartPulse,
  other: Dumbbell,
};

export function DetectedKindIcon({
  kind,
  className,
}: {
  kind: DetectedActivityKind;
  className?: string;
}) {
  const Icon = KIND_ICON[kind];
  return <Icon className={className ?? 'h-4 w-4'} aria-hidden="true" />;
}

export function useKindLabel(lang: Lang): (k: DetectedActivityKind) => string {
  const t = useCopy(lang);
  const labels: Record<DetectedActivityKind, string> = {
    walking: t.detectedKindWalking,
    running: t.detectedKindRunning,
    cycling: t.detectedKindCycling,
    cardio: t.detectedKindCardio,
    other: t.detectedKindOther,
  };
  return (k) => labels[k];
}

/** Colour for an effort rating: calm blue at 1, through green and amber, to orange at 10. */
export function effortHex(effort: number): string {
  if (effort <= 2) return PULSE_HEX.sleepBlue;
  if (effort <= 4) return PULSE_HEX.recoveryGreen;
  if (effort <= 6) return PULSE_HEX.recoveryAmber;
  if (effort <= 8) return PULSE_HEX.stressHigh;
  return PULSE_HEX.recoveryRed;
}

function effortWord(t: ReturnType<typeof useCopy>, effort: number): string {
  if (effort <= 2) return t.effortVeryEasy;
  if (effort <= 4) return t.effortEasy;
  if (effort <= 6) return t.effortModerate;
  if (effort <= 8) return t.effortHard;
  return t.effortMax;
}

/** One row in an activity list: coloured chip with icon and duration, name, start and end. */
export function ActivityRow({
  chipColor,
  icon,
  value,
  label,
  sub,
  start,
  end,
  onClick,
}: {
  chipColor: string;
  icon: ReactNode;
  value: string;
  label: string;
  sub?: ReactNode;
  start: string;
  end: string;
  onClick?: () => void;
}) {
  const body = (
    <>
      <div className="flex min-w-0 items-center gap-3">
        <span
          className="inline-flex min-w-[84px] items-center gap-2 rounded-md px-3 py-2 font-title text-title-md tabular-nums text-[#08090b]"
          style={{ backgroundColor: chipColor }}
        >
          {icon}
          <span>{value}</span>
        </span>
        <span className="flex min-w-0 flex-col items-start">
          <span className="truncate font-label text-label-lg uppercase text-on-surface">
            {label}
          </span>
          {sub}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <div className="flex flex-col items-end font-mono text-mono-sm tabular-nums text-on-variant">
          <span>{start}</span>
          <span>{end}</span>
        </div>
        <span
          className="h-7 w-1 rounded-full"
          style={{ backgroundColor: chipColor }}
          aria-hidden="true"
        />
      </div>
    </>
  );
  const cls = 'flex w-full items-center justify-between gap-3 rounded-xl bg-surface-mid p-2';
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      className={`${cls} text-left transition-colors hover:bg-surface-high`}
    >
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** Effort and note markers under a detected activity's name. */
function ActivityMarks({ lang, a }: { lang: Lang; a: DatedDetectedActivity }) {
  const t = useCopy(lang);
  if (a.effort == null && !a.note) return null;
  return (
    <span className="mt-0.5 flex items-center gap-2 font-mono text-mono-sm text-on-variant">
      {a.effort != null && (
        <span className="inline-flex items-center gap-1">
          <span
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: effortHex(a.effort) }}
            aria-hidden="true"
          />
          {t.activityEffortShort.replace('{n}', String(a.effort))}
        </span>
      )}
      {a.note && <NotebookPen className="h-3.5 w-3.5" aria-label={t.activityNote} />}
    </span>
  );
}

/** A detected activity as a regular activity row; tapping it opens its sheet. */
export function DetectedActivityRow({
  lang,
  a,
  showDate = false,
  onOpen,
}: {
  lang: Lang;
  a: DatedDetectedActivity;
  showDate?: boolean;
  onOpen?: () => void;
}) {
  const kindLabel = useKindLabel(lang);
  return (
    <ActivityRow
      chipColor={PULSE_HEX.strain}
      icon={<DetectedKindIcon kind={a.kind} />}
      value={formatHm(a.durationMin)}
      label={kindLabel(a.kind)}
      sub={<ActivityMarks lang={lang} a={a} />}
      start={`${showDate ? `${a.date.slice(5)} ` : ''}${formatClockHm(a.startTime)}`}
      end={formatClockHm(a.endTime)}
      onClick={onOpen}
    />
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-surface-mid px-3 py-2">
      <div className="font-label text-label-sm uppercase text-on-variant">{label}</div>
      <div className="font-title text-title-md tabular-nums text-on-surface">{value}</div>
    </div>
  );
}

const ZONE_HEX = ['#8baac4', '#16e040', '#e5b800', '#fb9129', '#ff4d4d'];

/**
 * Detail sheet for one detected activity: its numbers, and the user's type, effort rating and
 * note. Saving always sends the whole state, so a save never wipes another field.
 */
export function DetectedActivitySheet({
  lang,
  activity: a,
  onClose,
  onSave,
}: {
  lang: Lang;
  activity: DatedDetectedActivity;
  onClose: () => void;
  onSave?: SaveLabel;
}) {
  const t = useCopy(lang);
  const kindLabel = useKindLabel(lang);
  const [kind, setKind] = useState<DetectedActivityKind>(a.kind);
  const [effort, setEffort] = useState<number | null>(a.effort ?? null);
  const [note, setNote] = useState(a.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  const submit = async (choice: Omit<ActivityLabelChoice, 'startTime' | 'endTime'>) => {
    if (!onSave) return;
    setBusy(true);
    setError(false);
    try {
      await onSave({ startTime: a.startTime, endTime: a.endTime, ...choice });
      onClose();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  const zones = [a.zones.zone1, a.zones.zone2, a.zones.zone3, a.zones.zone4, a.zones.zone5];
  const zoneTotal = zones.reduce((s, z) => s + z, 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={kindLabel(kind)}
        data-activity-sheet="true"
        onClick={(e) => e.stopPropagation()}
        className="pulse-sheet max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-surface-low p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:rounded-3xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-[#08090b]"
              style={{ backgroundColor: PULSE_HEX.strain }}
            >
              <DetectedKindIcon kind={kind} className="h-5 w-5" />
            </span>
            <div>
              <h2 className="font-headline text-headline-md text-on-surface">{kindLabel(kind)}</h2>
              <p className="font-mono text-mono-sm tabular-nums text-on-variant">
                {a.date} · {formatClockHm(a.startTime)}–{formatClockHm(a.endTime)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.activityClose}
            className="rounded-full bg-surface-mid p-2 text-on-variant hover:text-on-surface"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label={t.activityDuration} value={formatHm(a.durationMin)} />
          <Stat label={t.avgHrShort} value={a.avgBpm != null ? `${a.avgBpm}` : '—'} />
          <Stat label={t.peakHr} value={a.peakBpm != null ? `${a.peakBpm}` : '—'} />
          <Stat label={t.strain} value={a.strainIndex.toFixed(1)} />
        </div>
        {zoneTotal > 0 && (
          <div className="mt-3">
            <div className="font-label text-label-sm uppercase text-on-variant">
              {t.heartRateZonesTitle}
            </div>
            <div className="mt-1.5 flex h-2.5 overflow-hidden rounded-full bg-surface-mid">
              {zones.map((z, i) =>
                z > 0 ? (
                  <span
                    key={i}
                    style={{
                      width: `${((z / zoneTotal) * 100).toFixed(2)}%`,
                      backgroundColor: ZONE_HEX[i],
                    }}
                  />
                ) : null,
              )}
            </div>
            <div className="mt-1 flex justify-between font-mono text-mono-sm tabular-nums text-on-variant">
              {zones.map((z, i) => (
                <span key={i}>
                  Z{i + 1} {z}m
                </span>
              ))}
            </div>
          </div>
        )}
        {a.steps != null && a.steps > 0 && (
          <p className="mt-2 font-mono text-mono-sm tabular-nums text-on-variant">
            {a.steps.toLocaleString()} {t.stepsUnit}
            {a.stepsPerMin != null
              ? ` · ${t.detectedCadence.replace('{n}', String(a.stepsPerMin))}`
              : ''}
          </p>
        )}

        <h3 className="mt-5 font-label text-label-sm uppercase text-on-variant">
          {t.activityType}
        </h3>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {KINDS.map((k) => (
            <button
              key={k}
              type="button"
              disabled={!onSave}
              aria-pressed={k === kind}
              onClick={() => setKind(k)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-label text-label-sm uppercase ${
                k === kind ? 'bg-strain text-white' : 'bg-surface-mid text-on-variant'
              }`}
            >
              <DetectedKindIcon kind={k} className="h-3.5 w-3.5" />
              {kindLabel(k)}
            </button>
          ))}
        </div>

        <div className="mt-5 flex items-baseline justify-between">
          <h3 className="font-label text-label-sm uppercase text-on-variant">{t.activityEffort}</h3>
          {effort != null && (
            <span
              className="font-label text-label-lg uppercase"
              style={{ color: effortHex(effort) }}
              data-effort-word="true"
            >
              {effort}/10 · {effortWord(t, effort)}
            </span>
          )}
        </div>
        <div
          className="mt-2 grid grid-cols-10 gap-1"
          role="radiogroup"
          aria-label={t.activityEffort}
        >
          {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => {
            const on = effort != null && n <= effort;
            return (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={effort === n}
                disabled={!onSave}
                onClick={() => setEffort(effort === n ? null : n)}
                className="flex h-10 items-end justify-center rounded-md pb-1 font-mono text-mono-sm tabular-nums transition-colors"
                style={{
                  backgroundColor: on ? effortHex(effort as number) : 'var(--s-mid)',
                  color: on ? '#08090b' : undefined,
                  opacity: on ? 0.55 + (n / (effort as number)) * 0.45 : 1,
                }}
              >
                {n}
              </button>
            );
          })}
        </div>

        <h3 className="mt-5 font-label text-label-sm uppercase text-on-variant">
          {t.activityNote}
        </h3>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, NOTE_MAX))}
          disabled={!onSave}
          rows={3}
          maxLength={NOTE_MAX}
          placeholder={t.activityNotePlaceholder}
          className="mt-2 w-full resize-none rounded-xl bg-surface-mid p-3 font-body text-body-md text-on-surface placeholder:text-on-variant focus:outline-none focus:ring-2 focus:ring-strain"
        />

        {error && (
          <p className="mt-2 font-body text-body-sm text-recovery-red">{t.detectedSaveFailed}</p>
        )}
        {onSave && (
          <div className="mt-4 flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void submit({ dismissed: true })}
              className="rounded-full px-3 py-2 font-label text-label-sm uppercase text-on-variant hover:text-recovery-red disabled:opacity-50"
            >
              {t.activityNotActivity}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void submit({
                  kind,
                  effort,
                  note: note.trim() ? note.trim() : null,
                  dismissed: false,
                })
              }
              className="rounded-full bg-on-surface px-6 py-2 font-label text-label-lg uppercase text-surface disabled:opacity-50"
            >
              {t.activitySave}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Rows plus the sheet for whichever row is open. */
export function DetectedActivityList({
  lang,
  activities,
  onSaveLabel,
  showDate = false,
}: {
  lang: Lang;
  activities: DatedDetectedActivity[];
  onSaveLabel?: SaveLabel;
  showDate?: boolean;
}) {
  const [open, setOpen] = useState<DatedDetectedActivity | null>(null);
  return (
    <>
      {activities.map((a) => (
        <DetectedActivityRow
          key={`d-${a.date}-${a.startTime}`}
          lang={lang}
          a={a}
          showDate={showDate}
          onOpen={() => setOpen(a)}
        />
      ))}
      {open && (
        <DetectedActivitySheet
          lang={lang}
          activity={open}
          onClose={() => setOpen(null)}
          onSave={onSaveLabel}
        />
      )}
    </>
  );
}

interface DetectedActivitiesCardProps {
  lang: Lang;
  activities: DatedDetectedActivity[];
  /** Saves a choice; omitted = read-only. */
  onSaveLabel?: SaveLabel;
  /** Show each activity's date (multi-day lists). */
  showDate?: boolean;
}

/** Activities found in heart rate, listed like any other activity. */
export const DetectedActivitiesCard = memo(function DetectedActivitiesCard({
  lang,
  activities,
  onSaveLabel,
  showDate = false,
}: DetectedActivitiesCardProps) {
  const t = useCopy(lang);
  if (activities.length === 0) return null;
  return (
    <Panel>
      <PanelHeader
        title={t.detectedActivitiesTitle}
        right={
          <span className="font-body text-body-sm text-on-variant">{t.detectedActivitiesHint}</span>
        }
      />
      <div className="flex flex-col gap-2" data-detected-activities="true">
        <DetectedActivityList
          lang={lang}
          activities={activities}
          onSaveLabel={onSaveLabel}
          showDate={showDate}
        />
      </div>
    </Panel>
  );
});
