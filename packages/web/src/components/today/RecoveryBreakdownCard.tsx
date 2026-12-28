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

  const weights = data.recovery.weights ?? {};
  const rhrBpm = data.recovery.rhrBpm ?? data.restingHrBpm;
  const hrvRows = [
    {
      key: 'hrv' as const,
      label: t.hrvContrib,
      value: data.recovery.hrvComponent,
      hasReading: data.hrvMs != null,
      detail:
        data.hrvMs != null ? (
          <>
            <span className="font-medium text-zinc-700 dark:text-zinc-200">{data.hrvMs} ms</span>
            {data.recovery.hrvComponent != null && data.recovery.hrvBaseline ? (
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
      key: 'rhr' as const,
      label: t.rhrContrib,
      value: data.recovery.rhrComponent,
      hasReading: rhrBpm != null,
      detail:
        rhrBpm != null ? (
          <>
            <span className="font-medium text-zinc-700 dark:text-zinc-200">
              {rhrBpm} bpm
            </span>
            {data.recovery.rhrComponent != null && data.recovery.rhrBaseline ? (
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
      key: 'sleep' as const,
      label: t.sleepContrib,
      value: data.recovery.sleepComponent,
      hasReading: false,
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
    rhrRow,
    {
      key: 'sleepHr' as const,
      label: t.sleepHrContrib,
      value: data.recovery.sleepHrComponent ?? null,
      hasReading: data.recovery.sleepHrBpm != null,
      detail:
        data.recovery.sleepHrBpm != null ? (
          <>
            <span className="font-medium text-zinc-700 dark:text-zinc-200">
              {data.recovery.sleepHrBpm} bpm
            </span>
            {data.recovery.sleepHrBaseline != null && (
              <>
                {' '}
                vs {t.baselineShort} {data.recovery.sleepHrBaseline} bpm
              </>
            )}
          </>
        ) : null,
    },
    sleepRow,
    {
      key: 'breath' as const,
      label: t.breathContrib,
      value: data.recovery.breathComponent ?? null,
      hasReading: data.sleep.breathRate != null,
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
  ];
  // A night without HRV (sync gap or a band that skipped it) drops the HRV row instead of a blank.
  const hasHrvTonight = data.hrvMs != null || data.recovery.hrvComponent != null;
  const rows =
    data.recovery.mode === 'no_hrv'
      ? noHrvRows
      : hrvRows.filter((r) => r.key !== 'hrv' || hasHrvTonight);

  return (
    <Card className="flex h-full flex-col justify-between">
      <div>
        <h3 className="section-title flex items-center gap-1.5">
          <span>{t.recoveryBreakdown}</span>
        </h3>
        <div className="mt-3.5 space-y-3.5">
          {rows.map((row) => {
            const weight = weights[row.key];
            const weightPct = weight != null ? Math.round(weight * 100) : null;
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
                    {row.value != null
                      ? `${row.value}%`
                      : row.hasReading
                        ? t.healthCalibratingShort
                        : '—'}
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
