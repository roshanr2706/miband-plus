import { type Lang, useCopy } from '../lib/i18n';
import { PULSE_HEX } from './ui/pulse';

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

/** "How hard was it?", 1–10. Tapping the chosen number again clears it. */
export function EffortPicker({
  lang,
  effort,
  onChange,
  disabled = false,
}: {
  lang: Lang;
  effort: number | null;
  onChange: (effort: number | null) => void;
  disabled?: boolean;
}) {
  const t = useCopy(lang);
  return (
    <>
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
      <div className="mt-2 grid grid-cols-10 gap-1" role="radiogroup" aria-label={t.activityEffort}>
        {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => {
          const on = effort != null && n <= effort;
          return (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={effort === n}
              disabled={disabled}
              onClick={() => onChange(effort === n ? null : n)}
              className="flex h-10 items-end justify-center rounded-md pb-1 font-mono text-mono-sm tabular-nums transition-colors"
              style={{
                backgroundColor: on ? effortHex(effort) : 'var(--s-mid)',
                color: on ? '#08090b' : undefined,
                opacity: on ? 0.55 + (n / effort) * 0.45 : 1,
              }}
            >
              {n}
            </button>
          );
        })}
      </div>
    </>
  );
}
