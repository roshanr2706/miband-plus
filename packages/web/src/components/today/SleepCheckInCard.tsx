import { X } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { type Lang, useCopy } from '../../lib/i18n';
import { Panel } from '../ui/pulse';

interface SleepCheckInCardProps {
  lang: Lang;
  /** The answer already saved for this day, if any. */
  rating: number | null;
  onRate: (rating: number) => Promise<void>;
  /** Shows a close button; left out where the card is a permanent part of the page. */
  onDismiss?: () => void;
  children?: ReactNode;
}

/** "How do you feel?" with five answers. One tap saves, and a later tap changes the answer. */
export function SleepCheckInCard({ lang, rating, onRate, onDismiss, children }: SleepCheckInCardProps) {
  const t = useCopy(lang);
  const [saving, setSaving] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const labels = [t.sleepRating1, t.sleepRating2, t.sleepRating3, t.sleepRating4, t.sleepRating5];
  const selected = saving ?? rating;

  const rate = async (value: number) => {
    setSaving(value);
    setFailed(false);
    try {
      await onRate(value);
    } catch {
      setFailed(true);
    } finally {
      setSaving(null);
    }
  };

  return (
    <Panel>
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-title text-title-md text-on-surface">{t.sleepCheckInTitle}</h2>
        {onDismiss && (
          <button
            type="button"
            aria-label={t.dismiss}
            onClick={onDismiss}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-on-variant hover:bg-surface-high"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      <div className="grid grid-cols-5 gap-1.5">
        {labels.map((label, i) => {
          const on = selected === i + 1;
          return (
            <button
              key={label}
              type="button"
              aria-pressed={on}
              disabled={saving != null}
              onClick={() => void rate(i + 1)}
              className={`rounded-xl px-1 py-2.5 font-label text-label-sm transition-colors ${
                on ? 'bg-on-surface text-surface' : 'bg-surface-mid text-on-surface hover:bg-surface-high'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>
      {failed && (
        <p role="alert" className="font-body text-body-sm text-stress-high">
          {t.habitsSaveFailed}
        </p>
      )}
      {children}
    </Panel>
  );
}
