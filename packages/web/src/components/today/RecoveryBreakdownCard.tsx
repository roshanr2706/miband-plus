import { memo } from 'react';
import { formatMinutes, type Lang, useCopy } from '../../lib/i18n';
import type { DailyOverview } from '../../lib/types';
import { Card } from '../ui';

interface RecoveryBreakdownCardProps {
  lang: Lang;
  data: DailyOverview;
}

export const RecoveryBreakdownCard = memo(function RecoveryBreakdownCard({
  lang,
  data,
}: RecoveryBreakdownCardProps) {
  const t = useCopy(lang);

  // Mirror packages/core/src/analytics/recovery.ts asymmetric warm-up weighting:
  // when one physiological baseline is established (>= 3d) and the other is still < 3d,
  // omit the unestablished placeholder from active weights so percentages match the gauge.
  const hrvEstablished =
    data.recovery.hrvComponent != null && (data.recovery.hrvBaseline?.count ?? 0) >= 3;
  const rhrEstablished =
    data.recovery.rhrComponent != null && (data.recovery.rhrBaseline?.count ?? 0) >= 3;
  const includeHrvWeight =
    data.recovery.hrvComponent != null && (hrvEstablished || !rhrEstablished);
  const includeRhrWeight =
    data.recovery.rhrComponent != null && (rhrEstablished || !hrvEstablished);

  // Bands that do not record HRV use the no-HRV formula (core `NO_HRV_RECOVERY_WEIGHTS`):
  // Resting HR 45%, Sleep 30%, Breathing Rate 15%, HR Low Point 10%, renormalized over the
  // components available tonight.
  const noHrvBand = data.recovery.mode === 'no_hrv';

  const hrvRows = [
    {
      key: 'hrv',
      label: t.hrvContrib,
      value: data.recovery.hrvComponent,
      includedInScore: includeHrvWeight,
      rawWeight: 0.45,
      color: 'bg-emerald-500 dark:bg-emerald-400',
      detail:
        data.hrvMs != null ? (
          <>
            <span className="font-medium text-zinc-700 dark:text-zinc-200">{data.hrvMs} ms</span>
            {data.recovery.hrvBaseline ? (
              <>
                {' '}
                vs {t.baselineShort} {data.recovery.hrvBaseline.mean} ms
                {data.recovery.hrvDeltaPct != null && (
                  <span
                    className={`ml-1 font-medium ${
                      data.recovery.hrvDeltaPct >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    ({data.recovery.hrvDeltaPct >= 0 ? '+' : ''}
                    {data.recovery.hrvDeltaPct}%)
                  </span>
                )}
              </>
            ) : null}
          </>
        ) : null,
    },
    {
      key: 'rhr',
      label: t.rhrContrib,
      value: data.recovery.rhrComponent,
      includedInScore: includeRhrWeight,
      rawWeight: 0.3,
      color: 'bg-rose-500 dark:bg-rose-400',
      detail:
        data.restingHrBpm != null ? (
          <>
            <span className="font-medium text-zinc-700 dark:text-zinc-200">
              {data.restingHrBpm} bpm
            </span>
            {data.recovery.rhrBaseline ? (
              <>
                {' '}
                vs {t.baselineShort} {data.recovery.rhrBaseline.mean} bpm
                {data.recovery.rhrDeltaBpm != null && (
                  <span
                    className={`ml-1 font-medium ${
                      data.recovery.rhrDeltaBpm <= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    ({data.recovery.rhrDeltaBpm > 0 ? '+' : ''}
                    {data.recovery.rhrDeltaBpm} bpm)
                  </span>
                )}
              </>
            ) : null}
          </>
        ) : null,
    },
    {
      key: 'sleep',
      label: t.sleepContrib,
      value: data.recovery.sleepComponent,
      includedInScore: data.recovery.sleepComponent != null,
      rawWeight: 0.25,
      color: 'bg-indigo-500 dark:bg-indigo-400',
      detail:
        data.sleep.durationMin > 0 ? (
          <>
            <span className="font-medium text-zinc-700 dark:text-zinc-200">
              {formatMinutes(data.sleep.durationMin)}
            </span>
            {' / '}
            {t.sleepNeedShort} {formatMinutes(data.sleep.sleepNeedMin)}
            {' · '}
            {t.deepRemLabel} {data.sleep.restorativePct}%
          </>
        ) : null,
    },
  ];

  const [, rhrRow, sleepRow] = hrvRows;
  const noHrvRows = [
    { ...rhrRow, includedInScore: data.recovery.rhrComponent != null, rawWeight: 0.45 },
    { ...sleepRow, rawWeight: 0.3 },
    {
      key: 'breath',
      label: t.breathContrib,
      value: data.recovery.breathComponent ?? null,
      includedInScore: data.recovery.breathComponent != null,
      rawWeight: 0.15,
      color: 'bg-sky-500 dark:bg-sky-400',
      detail:
        data.sleep.breathRate != null ? (
          <>
            <span className="font-medium text-zinc-700 dark:text-zinc-200">
              {data.sleep.breathRate} {t.breathUnit}
            </span>
            {data.recovery.breathBaseline != null && (
              <>
                {' '}
                vs {t.baselineShort} {data.recovery.breathBaseline} {t.breathUnit}
              </>
            )}
          </>
        ) : null,
    },
    {
      key: 'hrDip',
      label: t.hrDipContrib,
      value: data.recovery.hrDipComponent ?? null,
      includedInScore: data.recovery.hrDipComponent != null,
      rawWeight: 0.1,
      color: 'bg-violet-500 dark:bg-violet-400',
      detail:
        data.sleep.hrDip != null ? (
          <>
            <span className="font-medium text-zinc-700 dark:text-zinc-200">
              {data.sleep.hrDip.nadirBpm} bpm
            </span>{' '}
            {t.hrDipIntoNight.replace('{pct}', String(data.sleep.hrDip.nadirPct))}
          </>
        ) : null,
    },
  ];
  // A night without HRV (sync gap or a band that skipped it) drops the HRV row instead of a blank.
  const hasHrvTonight = data.hrvMs != null || data.recovery.hrvComponent != null;
  const rawRows = noHrvBand ? noHrvRows : hrvRows.filter((r) => r.key !== 'hrv' || hasHrvTonight);
  const activeWeightSum = rawRows.reduce(
    (sum, r) => sum + (r.includedInScore ? r.rawWeight : 0),
    0,
  );

  return (
    <Card className="flex h-full flex-col justify-between">
      <div>
        <h3 className="section-title flex items-center gap-1.5">
          <span>{t.recoveryBreakdown}</span>
        </h3>
        <div className="mt-3.5 space-y-3.5">
          {rawRows.map((row) => {
            const weightPct =
              row.includedInScore && activeWeightSum > 0
                ? Math.round((row.rawWeight / activeWeightSum) * 100)
                : null;
            return (
              <div key={row.key} className="flex flex-col gap-2 rounded-xl bg-surface-mid px-3 py-2.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="flex min-w-0 items-baseline gap-1.5">
                    <span className="truncate font-label text-label-sm uppercase text-on-surface">
                      {row.label}
                    </span>
                    {weightPct != null && (
                      <span className="shrink-0 font-mono text-[10px] tabular-nums text-on-variant">
                        {t.weightShort}
                        {weightPct}%
                      </span>
                    )}
                  </span>
                  <span
                    className={`shrink-0 font-mono text-mono-sm tabular-nums ${
                      row.value == null
                        ? 'text-on-variant'
                        : row.value >= 50
                          ? 'text-recovery-green'
                          : 'text-stress-amber'
                    }`}
                  >
                    {row.value != null ? `${row.value}%` : '—'}
                  </span>
                </div>
                {/* Impact bar (collage): grows from the centre, right/green above 50, left/amber below. */}
                <div className="relative h-1.5 w-full rounded-full bg-surface-high">
                  <span className="absolute inset-y-[-3px] left-1/2 w-px bg-outline" aria-hidden="true" />
                  {row.value != null && (
                    <span
                      className="absolute inset-y-0 rounded-full"
                      style={
                        row.value >= 50
                          ? {
                              left: '50%',
                              width: `${(((row.value - 50) / 50) * 50).toFixed(2)}%`,
                              backgroundColor: '#16e040',
                              boxShadow: '0 0 8px #16e04066',
                            }
                          : {
                              right: '50%',
                              width: `${(((50 - row.value) / 50) * 50).toFixed(2)}%`,
                              backgroundColor: '#e5b800',
                              boxShadow: '0 0 8px #e5b80066',
                            }
                      }
                    />
                  )}
                </div>
                {row.detail && (
                  <div className="font-body text-body-sm tabular-nums text-on-variant">
                    {row.detail}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {data.recovery.spo2Penalty > 0 && (
        <p className="mt-3 text-[11px] font-medium text-amber-600 dark:text-amber-400">
          {t.spo2PenaltyNote
            .replace('{val}', String(data.spo2Avg ?? '—'))
            .replace('{pts}', String(data.recovery.spo2Penalty))}
        </p>
      )}
      {(data.recovery.sleepLossPenalty ?? 0) > 0 && (
        <p className="mt-3 text-[11px] font-medium text-amber-600 dark:text-amber-400">
          {t.sleepLossNote.replace('{pts}', String(data.recovery.sleepLossPenalty))}
        </p>
      )}
      {Boolean(data.recovery.tuningAdjustment) && (
        <p className="mt-3 text-[11px] font-medium text-on-variant">
          {t.tuningNote.replace(
            '{pts}',
            `${data.recovery.tuningAdjustment! > 0 ? '+' : ''}${data.recovery.tuningAdjustment}`,
          )}
        </p>
      )}
      {Boolean(data.recovery.sleepRatingAdjustment) && (
        <p className="mt-3 text-[11px] font-medium text-on-variant">
          {t.sleepRatingNote.replace(
            '{pts}',
            `${data.recovery.sleepRatingAdjustment! > 0 ? '+' : ''}${data.recovery.sleepRatingAdjustment}`,
          )}
        </p>
      )}
    </Card>
  );
});
