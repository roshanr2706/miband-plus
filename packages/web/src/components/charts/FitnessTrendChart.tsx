import { useState } from 'react';
import { type Lang, useCopy } from '../../lib/i18n';
import type { TrendsResponse } from '../../lib/types';
import { BaselineLineChart } from './BaselineLineChart';

type Metric = 'vo2' | 'efficiency';

/** VO2 max or heartbeats per km for each run in the range, under the fitness card's numbers. */
export function FitnessTrendChart({
  lang,
  trend,
}: {
  lang: Lang;
  trend: NonNullable<TrendsResponse['fitnessTrend']>;
}) {
  const t = useCopy(lang);
  const [chosen, setChosen] = useState<Metric>('vo2');
  const beats = trend.points.filter((p) => p.beatsPerKm != null);
  const hasBeats = beats.length >= 2;
  const metric = hasBeats ? chosen : 'vo2';
  const change = metric === 'vo2' ? trend.vo2Change : trend.beatsChange;
  const better = change != null && (metric === 'vo2' ? change > 0 : change < 0);
  const unit = metric === 'vo2' ? 'mL/kg/min' : t.fitnessTrendBeatsUnit;
  const options: Array<[Metric, string]> = [
    ['vo2', t.fitnessTrendVo2],
    ['efficiency', t.fitnessTrendEfficiency],
  ];

  return (
    <div className="mt-4">
      <div className="flex items-center justify-between gap-2">
        {hasBeats ? (
          <div className="flex gap-1 rounded-full bg-zinc-100/90 p-1 dark:bg-zinc-950/75">
            {options.map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={metric === key}
                onClick={() => setChosen(key)}
                className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                  metric === key
                    ? 'bg-surface-high text-on-surface'
                    : 'text-on-variant hover:text-on-surface'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        ) : (
          <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
            {t.fitnessTrendVo2}
          </span>
        )}
        {change != null && change !== 0 && (
          <span
            className={`text-xs font-medium tabular-nums ${better ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}
          >
            {change > 0 ? '+' : '−'}
            {Math.abs(change)} {unit}
          </span>
        )}
      </div>
      <div className="mt-2">
        <BaselineLineChart
          points={
            metric === 'vo2'
              ? trend.points.map((p) => ({ date: p.date, value: p.vo2Max }))
              : beats.map((p) => ({ date: p.date, value: p.beatsPerKm }))
          }
          mean={null}
          std={null}
          color="#10b981"
          unit={unit}
        />
      </div>
    </div>
  );
}
