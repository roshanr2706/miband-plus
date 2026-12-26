import { useEffect, useRef, useState } from 'react';
import type { PulseApiClient } from '../lib/api';
import { type CopyDict, type Lang, useCopy } from '../lib/i18n';
import type { BodyAgeContribution, BodyAgeEstimate, BodyAgeResponse } from '../lib/types';
import { Card } from './ui';

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}

export function bodyAgeDeltaText(t: CopyDict, est: BodyAgeEstimate, actualAge: number): string {
  const delta = Math.round((est.bodyAge - actualAge) * 10) / 10;
  if (Math.abs(delta) < 1) return t.bodyAgeSame;
  return fill(delta < 0 ? t.bodyAgeYounger : t.bodyAgeOlder, { years: Math.abs(delta).toFixed(1) });
}

export function factorText(t: CopyDict, c: BodyAgeContribution): string {
  const label =
    c.factor === 'restingHr'
      ? t.bodyAgeFactorRhr
      : c.factor === 'sleepRegularity'
        ? t.bodyAgeFactorSleep
        : c.factor === 'steps'
          ? t.bodyAgeFactorSteps
          : t.bodyAgeFactorCardio;
  return fill(label, { value: c.value == null ? '–' : c.value.toLocaleString('en-US') });
}

export function yearsText(years: number): string {
  if (years === 0) return '±0';
  return `${years > 0 ? '+' : '−'}${Math.abs(years).toFixed(1)}`;
}

/** One row per part of the estimate, VO2 max included when there is one. `years` is null without data. */
export function bodyAgeRows(
  t: CopyDict,
  est: BodyAgeEstimate,
  actualAge: number,
): Array<{ key: string; text: string; years: number | null }> {
  const rows = est.contributions.map((c) => ({
    key: c.factor as string,
    text: factorText(t, c),
    years: c.value == null ? null : c.years,
  }));
  if (est.baseSource !== 'fitness_age') return rows;
  const vo2Years = Math.round((est.base - actualAge) * 10) / 10;
  return [{ key: 'vo2Max', text: 'VO₂ max', years: vo2Years }, ...rows];
}

/** Weekly body age estimate with its factors and an 8-week trend. */
export function BodyAgeCard({ lang, api, refreshKey }: { lang: Lang; api: PulseApiClient; refreshKey?: string }) {
  const t = useCopy(lang);
  const [data, setData] = useState<BodyAgeResponse | null>(null);
  const apiRef = useRef(api);
  apiRef.current = api;

  useEffect(() => {
    const activeApi = api;
    activeApi
      .getBodyAge()
      .then((res) => {
        if (apiRef.current === activeApi) setData(res);
      })
      .catch(() => undefined);
  }, [api, refreshKey]);

  if (!data) return null;
  const cur = data.current;
  if (!cur || cur.factorsAvailable < 2) return null;
  const values = data.weeks.map((w) => w.bodyAge);
  const lo = Math.min(...values, data.actualAge) - 1;
  const hi = Math.max(...values, data.actualAge) + 1;

  return (
    <Card>
      <div className="flex items-baseline justify-between">
        <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{t.bodyAgeTitle}</h3>
        <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] text-zinc-600 dark:bg-white/10 dark:text-zinc-300">
          {t.bodyAgeEstimate}
        </span>
      </div>
      <div className="mt-2 flex items-baseline gap-2" data-body-age={cur.bodyAge}>
        <span className="text-3xl font-bold tabular-nums text-zinc-900 dark:text-zinc-50">
          {cur.bodyAge.toFixed(1)}
        </span>
        <span className="text-xs text-zinc-600 dark:text-zinc-300">{bodyAgeDeltaText(t, cur, data.actualAge)}</span>
      </div>
      <ul className="mt-2 space-y-1 text-xs">
        {bodyAgeRows(t, cur, data.actualAge).map(({ key, text, years }) => (
          <li key={key} className="flex justify-between gap-2">
            <span className="text-zinc-700 dark:text-zinc-200">{text}</span>
            <span
              className={`tabular-nums ${
                (years ?? 0) < 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : (years ?? 0) > 0
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              {years == null ? '–' : yearsText(years)}
            </span>
          </li>
        ))}
      </ul>
      {data.weeks.length >= 2 && (
        <div className="mt-3">
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{t.bodyAgeTrend}</p>
          <div className="mt-1 flex h-12 items-end gap-1" aria-hidden="true">
            {data.weeks.map((w) => (
              <div
                key={w.date}
                title={`${w.date}: ${w.bodyAge.toFixed(1)}`}
                className="flex-1 rounded-sm bg-zinc-400/70 dark:bg-zinc-500/70"
                style={{ height: `${Math.max(8, ((w.bodyAge - lo) / Math.max(1, hi - lo)) * 100)}%` }}
              />
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}
