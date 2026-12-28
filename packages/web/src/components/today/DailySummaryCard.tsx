import { memo } from 'react';
import { type CopyDict, formatMinutes, type Lang, useCopy } from '../../lib/i18n';
import type { DailySummary, SummaryLine } from '../../lib/types';
import { Card } from '../ui';

const KEYS: Record<SummaryLine['code'], keyof CopyDict> = {
  learning: 'summaryLearning',
  calibrating: 'summaryCalibrating',
  recovery_green: 'summaryRecoveryGreen',
  recovery_yellow: 'summaryRecoveryYellow',
  recovery_red: 'summaryRecoveryRed',
  hrv_low: 'summaryHrvLow',
  hrv_high: 'summaryHrvHigh',
  rhr_high: 'summaryRhrHigh',
  rhr_low: 'summaryRhrLow',
  sleep_short: 'summarySleepShort',
  sleep_good: 'summarySleepGood',
  awake_long: 'summaryAwakeLong',
  advice_rest: 'summaryAdviceRest',
  advice_train: 'summaryAdviceTrain',
  advice_easy: 'summaryAdviceEasy',
  advice_done: 'summaryAdviceDone',
};

/** One summary line as text in the user's language. */
export function summaryLineText(t: CopyDict, line: SummaryLine): string {
  const values: Record<string, string> = Object.fromEntries(
    Object.entries(line.values).map(([k, v]) => [k, String(v)]),
  );
  if (line.values.debtMin != null) values.debt = formatMinutes(line.values.debtMin);
  return String(t[KEYS[line.code]]).replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m);
}

/** The day in a few words, and the reasons and advice under it. */
export function summaryText(t: CopyDict, s: DailySummary): { title: string; details: string } {
  return {
    title: s.headline ? summaryLineText(t, s.headline) : t.summaryNoScore,
    details: [...s.reasons, ...(s.advice ? [s.advice] : [])].map((l) => summaryLineText(t, l)).join(' '),
  };
}

/** Rule-based plain-words summary of the day at the top of Today. */
export const DailySummaryCard = memo(function DailySummaryCard({
  lang,
  summary,
}: {
  lang: Lang;
  summary: DailySummary;
}) {
  const t = useCopy(lang);
  const { title, details } = summaryText(t, summary);
  if (!summary.headline && !details) return null;
  return (
    <Card>
      <h3 className="font-headline text-headline-md text-on-surface" data-daily-summary="true">
        {title}
      </h3>
      {details && <p className="mt-1 text-sm leading-relaxed text-on-variant">{details}</p>}
    </Card>
  );
});
