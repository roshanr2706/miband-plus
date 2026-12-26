import { MUSCLE_GROUPS, STRENGTH_EXERCISES } from '@miband-pulse/core';
import { Plus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { type Lang, useCopy } from '../../lib/i18n';
import { type DraftExercise, exerciseName, fromDraft, isTimed, muscleName, toDraft } from '../../lib/strength';
import type { StrengthExercise, StrengthSession } from '../../lib/types';
import { EffortPicker } from '../EffortPicker';

const INPUT_CLS =
  'min-w-0 rounded-lg bg-surface-mid px-2.5 py-2 text-on-surface focus:outline-none focus:ring-2 focus:ring-strain';
const LABEL_CLS = 'font-label text-label-sm uppercase text-on-variant';
const OWN = 'own';

function localParts(sec: number): { date: string; time: string } {
  const d = new Date(sec * 1000);
  const two = (n: number) => String(n).padStart(2, '0');
  return {
    date: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`,
    time: `${two(d.getHours())}:${two(d.getMinutes())}`,
  };
}

export interface StrengthDraft {
  startTime: number;
  endTime: number;
  effort: number | null;
  exercises: StrengthExercise[];
  replaces: number | null;
}

/** Bottom sheet to log or edit a strength session. */
export function StrengthSheet({
  lang,
  initial,
  recent,
  onSave,
  onDelete,
  onClose,
}: {
  lang: Lang;
  /** A saved session to edit, or just the time of a new one. */
  initial: StrengthSession | { startTime: number; endTime: number };
  recent: StrengthExercise[];
  onSave: (draft: StrengthDraft) => Promise<void>;
  onDelete?: () => Promise<void>;
  onClose: () => void;
}) {
  const t = useCopy(lang);
  const saved = 'exercises' in initial ? initial : null;
  const start = localParts(initial.startTime);
  const [date, setDate] = useState(start.date);
  const [time, setTime] = useState(start.time);
  const [minutes, setMinutes] = useState(
    String(Math.max(1, Math.round((initial.endTime - initial.startTime) / 60))),
  );
  const [effort, setEffort] = useState(saved?.effort ?? null);
  const [drafts, setDrafts] = useState<DraftExercise[]>(() => (saved?.exercises ?? []).map(toDraft));
  const [ownName, setOwnName] = useState<string | null>(null);
  const [ownMuscle, setOwnMuscle] = useState<string>(MUSCLE_GROUPS[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  const add = (ex: StrengthExercise) => setDrafts((list) => [...list, toDraft(ex)]);
  const update = (key: string, change: (d: DraftExercise) => DraftExercise) =>
    setDrafts((list) => list.map((d) => (d.key === key ? change(d) : d)));

  const pick = (id: string) => {
    if (id === OWN) {
      setOwnName('');
      return;
    }
    // Starting from last time's sets makes it quick to log, and easy to add a little.
    const last = recent.find((e) => e.id === id);
    add(last ?? { id, label: null, muscle: null, sets: [{ reps: isTimed(id) ? 30 : 8, kg: null }] });
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      onClose();
    } catch {
      setError(t.habitsSaveFailed);
      setBusy(false);
    }
  };

  const save = () => {
    const exercises = fromDraft(drafts);
    const startTime = Math.floor(new Date(`${date}T${time}`).getTime() / 1000);
    const length = Number(minutes);
    const timeOk =
      Number.isFinite(startTime) &&
      startTime * 1000 <= Date.now() &&
      Number.isFinite(length) &&
      length >= 1 &&
      length <= 360;
    if (!exercises || !timeOk) {
      setError(timeOk ? t.strengthNeedSets : t.strengthCheckTime);
      return;
    }
    // Keep the exact start when only the shown minute matches it.
    const sameStart = date === start.date && time === start.time;
    const from = sameStart ? initial.startTime : startTime;
    void run(() =>
      onSave({
        startTime: from,
        endTime: from + Math.round(length) * 60,
        effort,
        exercises,
        replaces: saved?.startTime ?? null,
      }),
    );
  };

  const used = new Set(drafts.map((d) => d.id));
  const recentLeft = recent.filter((e) => !used.has(e.id));
  const others = Object.keys(STRENGTH_EXERCISES).filter(
    (id) => !used.has(id) && !recentLeft.some((e) => e.id === id),
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t.strengthTitle}
        data-strength-sheet="true"
        onClick={(e) => e.stopPropagation()}
        className="pulse-sheet max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-surface-low p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:rounded-3xl"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-headline text-headline-md text-on-surface">{t.strengthTitle}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.activityClose}
            className="rounded-full bg-surface-mid p-2 text-on-variant hover:text-on-surface"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-[1.35fr_1.2fr_0.65fr] gap-2 text-sm">
          <label className="flex min-w-0 flex-col gap-1">
            <span className={LABEL_CLS}>{t.strengthDate}</span>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={INPUT_CLS} />
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className={LABEL_CLS}>{t.strengthStart}</span>
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={INPUT_CLS} />
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className={LABEL_CLS}>{t.strengthMinutes}</span>
            <input
              type="text"
              inputMode="numeric"
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
              className={`${INPUT_CLS} tabular-nums`}
            />
          </label>
        </div>

        <div className="mt-5 space-y-4">
          {drafts.map((d) => (
            <div key={d.key} data-exercise={d.id}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="truncate text-sm font-semibold text-on-surface">{exerciseName(t, d)}</h3>
                <button
                  type="button"
                  onClick={() => setDrafts((list) => list.filter((x) => x.key !== d.key))}
                  aria-label={`${t.habitsRemove}: ${exerciseName(t, d)}`}
                  className="p-1 text-on-variant hover:text-on-surface"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <div className="mt-1.5 space-y-1.5">
                {d.sets.map((s, i) => {
                  const change = (patch: Partial<typeof s>) =>
                    update(d.key, (x) => ({
                      ...x,
                      sets: x.sets.map((o, j) => (j === i ? { ...o, ...patch } : o)),
                    }));
                  return (
                    <div key={i} className="flex items-center gap-2 text-sm text-on-variant">
                      <span className="w-4 shrink-0 font-mono text-mono-sm tabular-nums">{i + 1}</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={s.kg}
                        placeholder="–"
                        aria-label={`${exerciseName(t, d)} ${i + 1}: kg`}
                        onChange={(e) => change({ kg: e.target.value })}
                        className={`${INPUT_CLS} w-0 flex-1 text-right tabular-nums`}
                      />
                      <span>{isTimed(d.id) ? 'kg' : 'kg ×'}</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={s.reps}
                        aria-label={`${exerciseName(t, d)} ${i + 1}: ${t.strengthReps}`}
                        onChange={(e) => change({ reps: e.target.value })}
                        className={`${INPUT_CLS} w-0 flex-1 tabular-nums`}
                      />
                      {isTimed(d.id) && <span>s</span>}
                      <button
                        type="button"
                        onClick={() => update(d.key, (x) => ({ ...x, sets: x.sets.filter((_, j) => j !== i) }))}
                        aria-label={`${t.habitsRemove}: ${exerciseName(t, d)} ${i + 1}`}
                        className="p-1 hover:text-on-surface"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
                <button
                  type="button"
                  onClick={() =>
                    update(d.key, (x) => ({
                      ...x,
                      sets: [...x.sets, { ...(x.sets[x.sets.length - 1] ?? { kg: '', reps: '8' }) }],
                    }))
                  }
                  className="inline-flex items-center gap-1 py-1 text-xs text-on-variant hover:text-on-surface"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  {t.strengthAddSet}
                </button>
              </div>
            </div>
          ))}

          {ownName == null ? (
            <select
              value=""
              aria-label={t.strengthAddExercise}
              onChange={(e) => pick(e.target.value)}
              className={`${INPUT_CLS} w-full text-sm`}
            >
              <option value="" disabled>
                {t.strengthAddExercise}
              </option>
              {recentLeft.map((e) => (
                <option key={e.id} value={e.id}>
                  {exerciseName(t, e)}
                </option>
              ))}
              {recentLeft.length > 0 && <option disabled>──</option>}
              {others.map((id) => (
                <option key={id} value={id}>
                  {exerciseName(t, { id, label: null })}
                </option>
              ))}
              <option value={OWN}>{t.strengthOwnExercise}</option>
            </select>
          ) : (
            <div className="flex gap-2 text-sm">
              <input
                value={ownName}
                maxLength={40}
                autoFocus
                placeholder={t.strengthOwnName}
                aria-label={t.strengthOwnName}
                onChange={(e) => setOwnName(e.target.value)}
                className={`${INPUT_CLS} w-0 flex-[1.4]`}
              />
              <select
                value={ownMuscle}
                aria-label={t.strengthMuscle}
                onChange={(e) => setOwnMuscle(e.target.value)}
                className={`${INPUT_CLS} w-0 flex-1`}
              >
                {MUSCLE_GROUPS.map((m) => (
                  <option key={m} value={m}>
                    {muscleName(t, m)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  const label = ownName.trim();
                  if (label) {
                    const id = `custom:${label.toLowerCase()}`;
                    add({ id, label, muscle: ownMuscle, sets: [{ reps: 8, kg: null }] });
                  }
                  setOwnName(null);
                }}
                className="shrink-0 px-2 text-on-surface"
              >
                {ownName.trim() ? t.habitsAdd : t.habitsCancel}
              </button>
            </div>
          )}
        </div>

        <EffortPicker lang={lang} effort={effort} onChange={setEffort} />

        {error && <p className="mt-3 font-body text-body-sm text-recovery-red">{error}</p>}
        <div className="mt-4 flex items-center justify-between gap-2">
          {onDelete ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(onDelete)}
              className="rounded-full px-3 py-2 font-label text-label-sm uppercase text-on-variant hover:text-recovery-red disabled:opacity-50"
            >
              {t.strengthDelete}
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            disabled={busy}
            onClick={save}
            className="rounded-full bg-on-surface px-6 py-2 font-label text-label-lg uppercase text-surface disabled:opacity-50"
          >
            {t.activitySave}
          </button>
        </div>
      </div>
    </div>
  );
}
