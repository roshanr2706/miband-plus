import { useState } from 'react';
import { type Lang, useCopy } from '../../lib/i18n';
import type { DailyOverview } from '../../lib/types';

/** What the app has learned from the user's answers, in one line, with a way to start over. */
export function LearningNote({
  lang,
  learning,
  onReset,
}: {
  lang: Lang;
  learning: DailyOverview['learning'];
  onReset?: () => Promise<void>;
}) {
  const t = useCopy(lang);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!learning || learning.answers === 0) return null;

  const offset = Math.round(learning.offset);
  const text = learning.active
    ? t.learningActive
        .replace('{pts}', `${offset > 0 ? '+' : ''}${offset}`)
        .replace('{loss}', learning.lossScale.toFixed(2))
    : learning.answers < learning.needed
      ? t.learningCollecting
          .replace('{n}', String(learning.answers))
          .replace('{needed}', String(learning.needed))
      : t.learningNotBetter;

  const reset = async () => {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setBusy(true);
    setFailed(false);
    try {
      await onReset?.();
      setConfirming(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex items-start justify-between gap-3">
      <p className="font-body text-body-sm text-on-variant">{failed ? t.habitsSaveFailed : text}</p>
      {onReset && learning.answers >= learning.needed && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void reset()}
          className="shrink-0 font-label text-label-sm text-on-surface underline underline-offset-2 disabled:opacity-60"
        >
          {confirming ? t.learningResetConfirm : t.learningReset}
        </button>
      )}
    </div>
  );
}
