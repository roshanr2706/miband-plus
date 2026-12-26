import type { CopyDict } from './i18n';
import type { StrengthExercise, StrengthSet } from './types';

export function exerciseName(t: CopyDict, ex: { id: string; label: string | null }): string {
  return ex.label ?? t[`exercise_${ex.id}` as keyof CopyDict] ?? ex.id;
}

export function muscleName(t: CopyDict, muscle: string): string {
  return t[`muscle_${muscle}` as keyof CopyDict] ?? muscle;
}

/** Held for time, so its "reps" are seconds. */
export const isTimed = (id: string) => id === 'plank';

/** "80 kg × 5", "× 12" for bodyweight, or "60 s" for a hold. */
export function setText(set: StrengthSet, id = ''): string {
  const amount = isTimed(id) ? `${set.reps} s` : `× ${set.reps}`;
  return set.kg ? `${set.kg} kg ${amount}` : amount;
}

/** Sets as the form edits them: text, so a half-typed number is never lost. */
export interface DraftExercise extends Omit<StrengthExercise, 'sets'> {
  key: string;
  sets: Array<{ kg: string; reps: string }>;
}

let nextKey = 0;

export function toDraft(ex: StrengthExercise): DraftExercise {
  nextKey += 1;
  return {
    ...ex,
    key: `${ex.id}-${nextKey}`,
    sets: ex.sets.map((s) => ({ kg: s.kg == null ? '' : String(s.kg), reps: String(s.reps) })),
  };
}

const toNumber = (text: string) => Number(text.trim().replace(',', '.'));

/** The exercises to save, without empty sets; null when nothing valid is left or a number is wrong. */
export function fromDraft(drafts: DraftExercise[]): StrengthExercise[] | null {
  const out: StrengthExercise[] = [];
  for (const d of drafts) {
    const sets: StrengthSet[] = [];
    for (const s of d.sets) {
      if (s.reps.trim() === '') continue;
      const reps = toNumber(s.reps);
      const kg = s.kg.trim() === '' ? 0 : toNumber(s.kg);
      if (!Number.isInteger(reps) || reps < 1 || reps > 500) return null;
      if (!Number.isFinite(kg) || kg < 0 || kg > 1000) return null;
      sets.push({ reps, kg: kg || null });
    }
    if (sets.length > 0) out.push({ id: d.id, label: d.label, muscle: d.muscle, sets });
  }
  return out.length > 0 ? out : null;
}
