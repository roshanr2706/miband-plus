import { ChevronRight, Plane, ShieldAlert, ShieldCheck } from 'lucide-react';
import { memo } from 'react';
import { getDemoHealthAlertDate, getDemoTravelDate, IS_DEMO_MODE } from '../../lib/demoMode';
import { formatUtcOffsetShort } from '../../lib/format';
import { type Lang, useCopy } from '../../lib/i18n';
import type { DailyOverview, HealthMonitorReasonCode, HealthMonitorSignal } from '../../lib/types';

interface TravelAndHealthBannersProps {
  lang: Lang;
  data: DailyOverview | null;
  todayDate: string;
  isToday: boolean;
  onSelectDate: (isoDate: string) => void;
  onGoToday: () => void;
}

export const TravelAndHealthBanners = memo(function TravelAndHealthBanners({
  lang,
  data,
  todayDate,
  isToday,
  onSelectDate,
  onGoToday,
}: TravelAndHealthBannersProps) {
  const t = useCopy(lang);

  const healthReasonMap: Record<HealthMonitorReasonCode, string> = {
    rhr_hrv_strain: t.healthReasonRhrHrv,
    low_spo2: t.healthReasonLowSpo2,
    spo2_under_90: t.healthReasonSpo2Under90,
    rhr_spike: t.healthReasonRhrSpike,
    hrv_drop: t.healthReasonHrvDrop,
    breath_rate_elevated: t.healthReasonBreathElevated,
  };

  const formatHealthSignalChip = (sig: HealthMonitorSignal): { label: string; detail: string } => {
    switch (sig.key) {
      case 'rhr': {
        const deltaStr = sig.delta != null ? ` (${sig.delta > 0 ? '+' : ''}${sig.delta})` : '';
        return { label: t.healthSignalRhr, detail: `${sig.value ?? '—'} bpm${deltaStr}` };
      }
      case 'hrv': {
        const deltaStr = sig.delta != null ? ` (${sig.delta > 0 ? '+' : ''}${sig.delta}%)` : '';
        return { label: t.healthSignalHrv, detail: `${sig.value ?? '—'} ms${deltaStr}` };
      }
      case 'spo2':
        return { label: t.healthSignalSpo2, detail: `${sig.value ?? '—'}%` };
      case 'breath_rate': {
        const deltaStr = sig.delta != null ? ` (${sig.delta > 0 ? '+' : ''}${sig.delta})` : '';
        return {
          label: t.healthSignalBreath,
          detail: `${sig.value ?? '—'} ${t.breathUnit}${deltaStr}`,
        };
      }
    }
  };

  return (
    <>
      {data?.travelStatus?.active &&
        data.travelStatus.originOffsetMin != null &&
        data.travelStatus.currentOffsetMin != null &&
        data.travelStatus.circadianShiftHours != null &&
        data.travelStatus.direction != null &&
        data.travelStatus.daysSinceArrival != null &&
        data.travelStatus.estimatedAdaptationDays != null && (
          <div className="flex flex-col gap-2 rounded-2xl bg-surface-low p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 font-label text-label-sm uppercase text-on-surface">
                <Plane className="h-4 w-4 shrink-0 text-strain" />
                <span>{t.travelTitle}</span>
              </h3>
              <div className="flex items-center gap-2">
                <span className="shrink-0 whitespace-nowrap font-mono text-mono-sm tabular-nums text-strain">
                  {`${formatUtcOffsetShort(data.travelStatus.originOffsetMin)} → ${formatUtcOffsetShort(data.travelStatus.currentOffsetMin)}`}
                </span>
                {IS_DEMO_MODE && !isToday && (
                  <button
                    type="button"
                    onClick={onGoToday}
                    className="shrink-0 whitespace-nowrap rounded-full bg-surface-high px-3 py-1 font-label text-label-sm uppercase text-on-surface"
                  >
                    {t.backToToday}
                  </button>
                )}
              </div>
            </div>
            <p className="font-body text-body-sm text-on-variant">
              {t.travelSummary
                .replace(
                  '{dir}',
                  data.travelStatus.direction === 'eastward'
                    ? t.travelDirectionEast
                    : t.travelDirectionWest,
                )
                .replace('{shift}', String(Math.abs(data.travelStatus.circadianShiftHours)))
                .replace('{day}', String(data.travelStatus.daysSinceArrival + 1))
                .replace('{total}', String(data.travelStatus.estimatedAdaptationDays))}
            </p>
          </div>
        )}

      {data?.healthMonitor &&
        (data.healthMonitor.status === 'alert' || data.healthMonitor.status === 'watch') &&
        (() => {
          const hm = data.healthMonitor;
          const isAlert = hm.status === 'alert';
          const flaggedSignals = hm.signals.filter(
            (s) => s.severity === 'alert' || s.severity === 'elevated',
          );
          const reasons = hm.reasonCodes
            .map((code) => healthReasonMap[code])
            .filter(Boolean)
            .slice(0, 2);

          return (
            <div className="flex flex-col gap-1 rounded-2xl bg-surface-low p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 font-label text-label-sm uppercase text-on-surface">
                  <ShieldAlert
                    className={`h-4 w-4 shrink-0 ${
                      isAlert ? 'text-recovery-red' : 'text-stress-amber'
                    }`}
                  />
                  <span>{t.healthMonitorTitle}</span>
                </h3>
                <div className="flex items-center gap-2">
                  <span
                    className={`shrink-0 whitespace-nowrap font-label text-label-sm uppercase ${
                      isAlert ? 'text-recovery-red' : 'text-stress-amber'
                    }`}
                  >
                    {isAlert ? t.healthStatusAlert : t.healthStatusWatch}
                  </span>
                  {IS_DEMO_MODE && !isToday && (
                    <button
                      type="button"
                      onClick={onGoToday}
                      className="shrink-0 whitespace-nowrap rounded-full bg-surface-high px-3 py-1 font-label text-label-sm uppercase text-on-surface"
                    >
                      {t.backToToday}
                    </button>
                  )}
                </div>
              </div>

              {flaggedSignals.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {flaggedSignals.map((sig) => {
                    const chip = formatHealthSignalChip(sig);
                    const sigAlert = sig.severity === 'alert';
                    return (
                      <span
                        key={sig.key}
                        className={`inline-flex items-center gap-1.5 rounded-lg bg-surface-mid px-2.5 py-1 font-mono text-mono-sm tabular-nums ${
                          sigAlert ? 'text-recovery-red' : 'text-stress-amber'
                        }`}
                      >
                        <span className="text-on-variant">{chip.label}</span>
                        <strong className="font-semibold">{chip.detail}</strong>
                      </span>
                    );
                  })}
                </div>
              )}

              {reasons.length > 0 && (
                <p className="mt-2 font-body text-body-sm text-on-surface">{reasons.join(' ')}</p>
              )}
              <p className="mt-1 font-body text-body-sm text-on-variant">{t.healthDisclaimer}</p>
            </div>
          );
        })()}

      {IS_DEMO_MODE &&
        data?.healthMonitor &&
        data.healthMonitor.status === 'normal' &&
        !data.travelStatus?.active &&
        (() => {
          const baseDate = todayDate || data.date;
          const demoAlertDate = getDemoHealthAlertDate(baseDate);
          const demoTravelDate = getDemoTravelDate(baseDate);
          if (!demoAlertDate && !demoTravelDate) return null;
          return (
            <div className="flex flex-col gap-2 rounded-2xl bg-surface-low p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-label text-label-sm uppercase text-on-surface">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-recovery-green" />
                  {t.healthMonitorTitle}
                </span>
                <span className="truncate font-body text-body-sm text-on-variant">
                  {t.demoHealthNormalHint}
                </span>
              </div>
              {[
                demoAlertDate && {
                  key: 'alert',
                  date: demoAlertDate,
                  label: t.demoHealthPreviewBtn,
                  Icon: ShieldAlert,
                  chip: 'bg-recovery-red/15 text-recovery-red',
                },
                demoTravelDate && {
                  key: 'travel',
                  date: demoTravelDate,
                  label: t.demoTravelPreviewBtn,
                  Icon: Plane,
                  chip: 'bg-strain/15 text-strain',
                },
              ]
                .filter((row): row is Exclude<typeof row, '' | null | undefined> => Boolean(row))
                .map(({ key, date, label, Icon, chip }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => onSelectDate(date)}
                    className="flex w-full items-center gap-3 rounded-xl bg-surface-mid px-3 py-2 text-left transition-colors hover:bg-surface-high"
                  >
                    <span
                      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${chip}`}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="flex-1 font-label text-label-sm uppercase text-on-surface">
                      {label}
                    </span>
                    <span className="font-mono text-mono-sm text-on-variant">{date.slice(5)}</span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-on-variant" />
                  </button>
                ))}
            </div>
          );
        })()}
    </>
  );
});
