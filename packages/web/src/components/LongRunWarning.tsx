import { type Lang, useCopy } from '../lib/i18n';
import type { LongRunCheck } from '../lib/types';

/** Shown for a week after a run well beyond the longest of the 30 days before it. */
export function LongRunWarning({ lang, over }: { lang: Lang; over: NonNullable<LongRunCheck['over']> }) {
  const t = useCopy(lang);
  return (
    <p className="mt-2 text-xs text-amber-700 dark:text-amber-300" data-long-run-warning="true">
      {t.longRunOver.replace('{date}', over.date.slice(5)).replace('{pct}', String(over.percent))}
    </p>
  );
}
