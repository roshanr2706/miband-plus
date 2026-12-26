import { Flame } from 'lucide-react';
import { memo, useMemo } from 'react';
import { getLanguageMeta, type Lang, useCopy } from '../../lib/i18n';
import type { TrendPoint } from '../../lib/types';
import { formatHm, Panel, PanelHeader, PULSE_HEX } from '../ui/pulse';

interface TrendsHighlightsProps {
  lang: Lang;
  points: TrendPoint[];
  deviceName: string | null;
  /** False for bands that never record HRV: the HRV card is hidden. */
  hasHrv?: boolean;
  /** Which card to render (each is its own card in the page layout). */
  section: 'insight' | 'vitals' | 'sleep' | 'streak';
}

const MILESTONES = [3, 7, 14, 21, 30, 45, 60, 90, 120, 180, 365];

function avg(values: Array<number | null | undefined>): number | null {
  const v = values.filter((x): x is number => x != null && Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

function hasWear(p: TrendPoint): boolean {
  return p.steps > 0 || p.sleepDurationMin > 0 || p.restingHrBpm != null || p.hrvMs != null;
}

/** Thin sparkline with no axes or gridlines (template trend cards). */
function Sparkline({ values, color }: { values: Array<number | null>; color: string }) {
  const pts = values
    .map((v, i) => (v == null || !Number.isFinite(v) ? null : { i, v }))
    .filter((p): p is { i: number; v: number } => p != null);
  if (pts.length < 2) return <div className="h-8" />;
  const min = Math.min(...pts.map((p) => p.v));
  const max = Math.max(...pts.map((p) => p.v));
  const span = max - min || 1;
  const n = Math.max(1, values.length - 1);
  const d = pts
    .map((p, k) => `${k === 0 ? 'M' : 'L'} ${(p.i / n) * 100} ${28 - ((p.v - min) / span) * 24}`)
    .join(' ');
  return (
    <svg viewBox="0 0 100 32" preserveAspectRatio="none" className="h-8 w-full" aria-hidden="true">
      <path
        d={d}
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export const TrendsHighlights = memo(function TrendsHighlights({
  lang,
  points,
  deviceName,
  hasHrv = true,
  section,
}: TrendsHighlightsProps) {
  const t = useCopy(lang);
  const intl = getLanguageMeta(lang).intlLocale;

  const model = useMemo(() => {
    const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));

    // Weekly recovery averages, newest bucket last
    const weeks: Array<{ label: string; value: number | null }> = [];
    for (let end = sorted.length; end > 0 && weeks.length < 6; end -= 7) {
      const slice = sorted.slice(Math.max(0, end - 7), end);
      weeks.unshift({
        label: '',
        value: avg(slice.map((p) => p.recoveryScore)),
      });
    }
    weeks.forEach((w, i) => {
      w.label = `W${i + 1}`;
    });
    const firstWeek = weeks.find((w) => w.value != null)?.value ?? null;
    const lastWeek = weeks.length ? weeks[weeks.length - 1].value : null;
    const recoveryDelta =
      firstWeek != null && lastWeek != null && weeks.length > 1
        ? Math.round(lastWeek - firstWeek)
        : null;

    const head = sorted.slice(0, 7);
    const tail = sorted.slice(-7);
    // Only days whose resting HR came from the same source as the newest one are compared.
    const rhrSource = [...tail].reverse().find((p) => p.restingHrBpm != null)?.restingHrSource;
    const rhrOf = (p: TrendPoint) => (p.restingHrSource === rhrSource ? p.restingHrBpm : null);
    const rhrNow = avg(tail.map(rhrOf));
    const rhrThen = avg(head.map(rhrOf));
    const hrvNow = avg(tail.map((p) => p.hrvMs));
    const hrvThen = avg(head.map((p) => p.hrvMs));

    const nights = sorted.filter((p) => p.sleepDurationMin > 0);
    const avgSleep = avg(nights.map((p) => p.sleepDurationMin));
    const avgSleepScore = avg(nights.map((p) => p.sleepScore));

    // Wear streak: consecutive days with band data ending at the latest day (today may still be empty)
    let i = sorted.length - 1;
    if (i >= 0 && !hasWear(sorted[i])) i -= 1;
    let streak = 0;
    while (i - streak >= 0 && hasWear(sorted[i - streak])) streak += 1;
    const streakStart = streak > 0 ? sorted[i - streak + 1].date : null;
    let best = 0;
    let run = 0;
    for (const p of sorted) {
      run = hasWear(p) ? run + 1 : 0;
      best = Math.max(best, run);
    }
    const week = sorted.slice(-7);
    const next = MILESTONES.find((m) => m > streak) ?? streak + 30;
    const prev = [...MILESTONES].reverse().find((m) => m <= streak) ?? 0;

    return {
      weeks,
      recoveryDelta,
      rhrNow,
      rhrDelta: rhrNow != null && rhrThen != null ? rhrNow - rhrThen : null,
      rhrSeries: sorted.map((p) => p.restingHrBpm),
      hrvNow,
      hrvDeltaPct:
        hrvNow != null && hrvThen != null && hrvThen > 0
          ? ((hrvNow - hrvThen) / hrvThen) * 100
          : null,
      hrvSeries: sorted.map((p) => p.hrvMs),
      avgSleep,
      avgSleepScore,
      nights: nights.length,
      streak,
      streakStart,
      best,
      week,
      next,
      prev,
    };
  }, [points]);

  if (points.length === 0) return null;

  const maxWeek = Math.max(1, ...model.weeks.map((w) => w.value ?? 0));
  const insight =
    model.recoveryDelta == null || model.recoveryDelta === 0
      ? t.trendInsightFlat
      : (model.recoveryDelta > 0 ? t.trendInsightUp : t.trendInsightDown).replace(
          '{pct}',
          `${Math.abs(model.recoveryDelta)}%`,
        );
  const pctToken = model.recoveryDelta ? `${Math.abs(model.recoveryDelta)}%` : null;
  const [insightBefore, insightAfter] = pctToken ? insight.split(pctToken) : [insight, ''];

  const fmtDate = (iso: string) =>
    new Date(`${iso}T00:00:00`).toLocaleDateString(intl, {
      month: 'short',
      day: 'numeric',
    });
  const weekday = (iso: string) =>
    new Date(`${iso}T00:00:00`).toLocaleDateString(intl, { weekday: 'short' });
  const progress =
    model.next > model.prev ? ((model.streak - model.prev) / (model.next - model.prev)) * 100 : 0;

  return (
    <>
      {section === 'insight' && (
        <>
          <Panel>
            <p className="font-title text-title-md text-on-surface">
              {insightBefore}
              {pctToken && (
                <span
                  className={
                    (model.recoveryDelta ?? 0) > 0 ? 'text-recovery-green' : 'text-stress-high'
                  }
                >
                  {pctToken}
                </span>
              )}
              {insightAfter}
            </p>
            <PanelHeader title={t.weeklyProgress} />
            <div className="flex h-36 items-end justify-around gap-2">
              {model.weeks.map((w, idx) => {
                const last = idx === model.weeks.length - 1;
                const h = w.value != null ? Math.max(8, (w.value / maxWeek) * 100) : 8;
                return (
                  <div key={w.label} className="flex flex-1 flex-col items-center gap-1.5">
                    <span
                      className={`font-mono text-mono-sm tabular-nums ${last ? 'font-semibold text-on-surface' : 'text-on-variant'}`}
                    >
                      {w.value != null ? `${Math.round(w.value)}%` : '—'}
                    </span>
                    <div className="flex h-20 w-full max-w-[36px] items-end">
                      <div
                        className="w-full rounded-lg"
                        style={{
                          height: `${h}%`,
                          backgroundColor: last ? PULSE_HEX.recoveryGreen : PULSE_HEX.sleepBlue,
                          opacity: last ? 1 : 0.8,
                        }}
                      />
                    </div>
                    <span
                      className={`font-mono text-mono-sm ${last ? 'font-semibold text-on-surface' : 'text-on-variant'}`}
                    >
                      {w.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </Panel>
        </>
      )}
      {section === 'vitals' && (
        <>
          <div className={`grid gap-3 ${hasHrv ? 'grid-cols-2' : 'grid-cols-1'}`}>
            <Panel className="gap-2">
              <PanelHeader
                title={t.healthSignalRhr}
                right={
                  model.rhrDelta != null ? (
                    <span
                      className={`font-mono text-mono-sm tabular-nums ${model.rhrDelta <= 0 ? 'text-recovery-green' : 'text-stress-amber'}`}
                    >
                      {model.rhrDelta > 0 ? '+' : ''}
                      {model.rhrDelta.toFixed(0)} bpm
                    </span>
                  ) : undefined
                }
              />
              <span className="font-headline text-headline-md tabular-nums text-on-surface">
                {model.rhrNow != null ? `${Math.round(model.rhrNow)} bpm` : '—'}
              </span>
              <Sparkline values={model.rhrSeries} color={PULSE_HEX.strain} />
            </Panel>
            {hasHrv && (
              <Panel className="gap-2">
                <PanelHeader
                  title={t.healthSignalHrv}
                  right={
                    model.hrvDeltaPct != null ? (
                      <span
                        className={`font-mono text-mono-sm tabular-nums ${model.hrvDeltaPct >= 0 ? 'text-recovery-green' : 'text-stress-high'}`}
                      >
                        {model.hrvDeltaPct >= 0 ? '+' : ''}
                        {model.hrvDeltaPct.toFixed(0)}%
                      </span>
                    ) : undefined
                  }
                />
                <span className="font-headline text-headline-md tabular-nums text-on-surface">
                  {model.hrvNow != null ? `${Math.round(model.hrvNow)} ms` : '—'}
                </span>
                <Sparkline values={model.hrvSeries} color={PULSE_HEX.recoveryGreen} />
              </Panel>
            )}
          </div>
        </>
      )}
      {section === 'sleep' && (
        <>
          <Panel>
            <PanelHeader title={t.sleepConsistencyTitle} />
            <div className="grid grid-cols-3 gap-2">
              {[
                {
                  label: t.avgSleepLabel,
                  value: formatHm(model.avgSleep),
                  cls: 'text-on-surface',
                },
                {
                  label: t.avgSleepScoreLabel,
                  value: model.avgSleepScore != null ? `${Math.round(model.avgSleepScore)}%` : '—',
                  cls: 'text-recovery-green',
                },
                {
                  label: t.nightsLoggedLabel,
                  value: String(model.nights),
                  cls: 'text-on-surface',
                },
              ].map((tile) => (
                <div
                  key={tile.label}
                  className="flex flex-col items-center gap-1 rounded-xl bg-surface-mid px-2 py-3 text-center"
                >
                  <span className={`font-title text-title-md tabular-nums ${tile.cls}`}>
                    {tile.value}
                  </span>
                  <span className="font-label text-label-sm uppercase text-on-variant">
                    {tile.label}
                  </span>
                </div>
              ))}
            </div>
          </Panel>
        </>
      )}
      {section === 'streak' && (
        <>
          <Panel className="items-center gap-4">
            <div className="flex flex-col items-center text-center">
              <Flame
                className="h-14 w-14 text-[#8ab4ff]"
                fill="#8ab4ff"
                fillOpacity={0.35}
                aria-hidden="true"
              />
              <span className="font-display text-display-lg tabular-nums text-on-surface">
                {model.streak}
              </span>
              <span className="font-title text-title-md text-on-surface">{t.dayStreakTitle}</span>
              <span className="font-body text-body-sm text-on-variant">
                {t.dayStreakSub.replace('{device}', deviceName || t.bandFallbackName)}
              </span>
            </div>
            <div className="grid w-full grid-cols-2 divide-x divide-outline-variant text-center">
              <div className="flex flex-col gap-0.5">
                <span className="font-title text-title-md text-on-surface">
                  {model.streakStart ? fmtDate(model.streakStart) : '—'}
                </span>
                <span className="font-body text-body-sm text-on-variant">
                  {t.streakStartedLabel}
                </span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="font-title text-title-md tabular-nums text-on-surface">
                  {model.best}
                </span>
                <span className="font-body text-body-sm text-on-variant">{t.maxStreakLabel}</span>
              </div>
            </div>
            <div className="w-full rounded-xl bg-surface-mid p-3">
              <span className="font-label text-label-sm uppercase text-on-surface">
                {t.thisWeekLabel}
              </span>
              <div className="mt-2 grid grid-cols-7 gap-1 text-center">
                {model.week.map((p) => (
                  <div key={p.date} className="flex flex-col items-center gap-1">
                    <span className="font-label text-label-sm uppercase text-on-variant">
                      {weekday(p.date)}
                    </span>
                    <Flame
                      className={`h-5 w-5 ${hasWear(p) ? 'text-[#8ab4ff]' : 'text-outline'}`}
                      fill={hasWear(p) ? '#8ab4ff' : 'none'}
                      fillOpacity={0.35}
                      aria-hidden="true"
                    />
                  </div>
                ))}
              </div>
            </div>
            <div className="flex w-full items-center gap-3">
              <span className="font-title text-title-md tabular-nums text-on-surface">
                {model.prev}
              </span>
              <div className="flex flex-1 flex-col items-center gap-1">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-high">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${Math.max(0, Math.min(100, progress))}%`,
                      backgroundColor: PULSE_HEX.stressHigh,
                    }}
                  />
                </div>
                <span className="text-center font-body text-body-sm text-on-variant">
                  {t.nextMilestone.replace('{n}', String(model.next - model.streak))}
                </span>
              </div>
              <span className="font-title text-title-md tabular-nums text-on-variant">
                {model.next}
              </span>
            </div>
          </Panel>
        </>
      )}
    </>
  );
});
