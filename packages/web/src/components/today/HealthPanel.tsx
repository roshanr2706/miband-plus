import { memo, type ReactNode } from "react";
import { type Lang, useCopy } from "../../lib/i18n";
import type { DailyOverview } from "../../lib/types";
import { InfoTip } from "../InfoTip";
import { Panel, PanelHeader, PULSE_HEX } from "../ui/pulse";
import { DailyBurnCard } from "./DailyBurnCard";
import { HeartRateCard } from "./HeartRateCard";

interface HealthPanelProps {
  lang: Lang;
  data: DailyOverview;
  banners: ReactNode;
  onGoSettings: () => void;
}

/** Particle ring: dots scattered around a circle, deterministic so it never flickers. */
function ParticleRing({ color, active }: { color: string; active: boolean }) {
  const dots: Array<{ x: number; y: number; r: number; o: number }> = [];
  let seed = 7;
  const rand = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
  for (let i = 0; i < 260; i += 1) {
    const a = rand() * Math.PI * 2;
    const spread = (rand() - 0.5) * 16;
    const radius = 80 + spread;
    dots.push({
      x: 100 + Math.cos(a) * radius,
      y: 100 + Math.sin(a) * radius,
      r: 0.8 + rand() * 1.9,
      o: 0.25 + rand() * 0.75,
    });
  }
  return (
    <svg
      viewBox="0 0 200 200"
      className="absolute inset-0 h-full w-full"
      style={active ? { filter: `drop-shadow(0 0 6px ${color}66)` } : undefined}
      aria-hidden="true"
    >
      {dots.map((d, i) => (
        <circle
          key={i}
          cx={d.x}
          cy={d.y}
          r={d.r}
          fill={active ? color : "currentColor"}
          opacity={d.o}
          className={active ? undefined : "text-outline"}
        />
      ))}
    </svg>
  );
}

function VitalTile({
  label,
  tip,
  value,
  unit,
  sub,
}: {
  label: string;
  tip?: ReactNode;
  value: string;
  unit?: string;
  sub: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-xl bg-surface-mid p-3">
      <span className="flex items-center gap-1 font-label text-label-sm uppercase text-on-variant">
        {label}
        {tip}
      </span>
      <span className="flex flex-wrap items-baseline gap-1">
        <span className="font-headline text-headline-md tabular-nums text-on-surface">
          {value}
        </span>
        {unit && (
          <span className="font-body text-body-sm text-on-variant">{unit}</span>
        )}
      </span>
      <span className="min-h-4 font-mono text-mono-sm tabular-nums text-on-variant">
        {sub}
      </span>
    </div>
  );
}

export const HealthPanel = memo(function HealthPanel({
  lang,
  data,
  banners,
  onGoSettings,
}: HealthPanelProps) {
  const t = useCopy(lang);
  const cf = data.cardioFitness;
  const noHrvBand = data.recovery.mode === "no_hrv";
  const stepGoal = data.stepGoal > 0 ? data.stepGoal : 8000;
  const stepPct = Math.round((data.steps / stepGoal) * 100);

  const evaluated = data.healthMonitor.signals.filter(
    (s) => s.severity !== "no_data",
  );
  const inRange = evaluated.filter((s) => s.severity === "normal").length;
  const allIn = evaluated.length > 0 && inRange === evaluated.length;

  const ageDelta = cf.ageDelta;
  const ageNote =
    ageDelta != null && ageDelta < 0
      ? t.youngerBy.replace("{n}", String(Math.abs(Math.round(ageDelta))))
      : null;

  return (
    <div className="flex flex-col gap-4">
      {banners}

      <Panel className="items-center">
        <div className="relative flex aspect-square w-full max-w-[240px] items-center justify-center">
          <ParticleRing
            color={PULSE_HEX.recoveryGreen}
            active={cf.fitnessAge != null}
          />
          <div className="relative flex flex-col items-center text-center">
            <span className="font-display text-display-lg tabular-nums text-on-surface">
              {cf.fitnessAge != null ? cf.fitnessAge : "—"}
            </span>
            <span className="font-label text-label-sm uppercase text-on-variant">
              {t.fitnessAgeLabel}
            </span>
            {ageNote ? (
              <span className="mt-1 font-body text-body-sm text-recovery-green">
                {ageNote}
              </span>
            ) : cf.fitnessAge == null ? (
              <span className="mt-1 max-w-[150px] font-body text-body-sm text-on-variant">
                {t.cardioFitnessUncalibratedTitle}
              </span>
            ) : null}
          </div>
        </div>
        <div className="grid w-full grid-cols-3 gap-2 border-t border-outline-variant pt-3 text-center">
          <div className="flex flex-col gap-1">
            <span className="font-mono text-mono-sm tabular-nums text-on-surface">
              {cf.actualAge}
            </span>
            <span className="font-label text-label-sm uppercase text-on-variant">
              {t.actualAgeLabel}
            </span>
          </div>
          <div className="flex flex-col gap-1">
            <span className="font-mono text-mono-sm tabular-nums text-recovery-green">
              {cf.vo2Max != null ? cf.vo2Max.toFixed(1) : "—"}
            </span>
            <span className="font-label text-label-sm uppercase text-on-variant">
              VO₂ max
            </span>
          </div>
          <div className="flex flex-col gap-1">
            <span className="font-mono text-mono-sm tabular-nums text-recovery-green">
              {data.restingHrBpm != null ? `${data.restingHrBpm} bpm` : "—"}
            </span>
            <span className="font-label text-label-sm uppercase text-on-variant">
              {t.healthSignalRhr}
            </span>
          </div>
        </div>
      </Panel>

      <Panel>
        <PanelHeader
          title={t.vitalsTitle}
          right={
            evaluated.length > 0 ? (
              <span
                className={`font-label text-label-sm uppercase ${
                  allIn ? "text-recovery-green" : "text-stress-amber"
                }`}
              >
                {t.inRangeBadge
                  .replace("{n}", String(inRange))
                  .replace("{total}", String(evaluated.length))}
              </span>
            ) : undefined
          }
        />
        <div className="grid grid-cols-2 gap-2">
          {noHrvBand ? (
            // Bands without HRV: overnight breathing rate (a no-HRV Recovery input) instead of
            // an HRV tile that would never fill in.
            <VitalTile
              label={t.breathContrib}
              tip={<InfoTip text={t.tipBreathDetail} align="left" />}
              value={
                data.sleep.breathRate != null
                  ? String(data.sleep.breathRate)
                  : "—"
              }
              unit={data.sleep.breathRate != null ? t.breathUnit : undefined}
              sub={
                data.recovery.breathBaseline != null
                  ? `${t.baseline} ${data.recovery.breathBaseline} ${t.breathUnit}`
                  : "—"
              }
            />
          ) : (
            <VitalTile
              label={t.hrv}
              tip={<InfoTip text={t.tipHrv} align="left" />}
              value={data.hrvMs != null ? String(data.hrvMs) : "—"}
              unit={data.hrvMs != null ? "ms" : undefined}
              sub={
                data.recovery.hrvDeltaPct != null ? (
                  <>
                    <span
                      className={
                        data.recovery.hrvDeltaPct >= 0
                          ? "text-recovery-green"
                          : "text-stress-high"
                      }
                    >
                      {data.recovery.hrvDeltaPct >= 0 ? "+" : ""}
                      {data.recovery.hrvDeltaPct}%
                    </span>{" "}
                    · {t.baseline} {data.recovery.hrvBaseline?.mean}
                  </>
                ) : (
                  "—"
                )
              }
            />
          )}
          <VitalTile
            label={t.rhr}
            tip={<InfoTip text={t.tipRhr} align="right" />}
            value={data.restingHrBpm != null ? String(data.restingHrBpm) : "—"}
            unit={data.restingHrBpm != null ? "bpm" : undefined}
            sub={
              data.recovery.rhrDeltaBpm != null ? (
                <>
                  <span
                    className={
                      data.recovery.rhrDeltaBpm <= 0
                        ? "text-recovery-green"
                        : "text-stress-amber"
                    }
                  >
                    {data.recovery.rhrDeltaBpm > 0 ? "+" : ""}
                    {data.recovery.rhrDeltaBpm}
                  </span>{" "}
                  · {t.baseline} {data.recovery.rhrBaseline?.mean}
                </>
              ) : (
                "—"
              )
            }
          />
          <VitalTile
            label={t.spo2}
            value={data.spo2Avg != null ? String(data.spo2Avg) : "—"}
            unit={data.spo2Avg != null ? "%" : undefined}
            sub={
              data.spo2Avg == null ? (
                "—"
              ) : data.spo2Avg >= 95 ? (
                t.spo2NormalNote
              ) : (
                <span className="text-stress-amber">{t.spo2LowNote}</span>
              )
            }
          />
          <VitalTile
            label={t.steps}
            value={data.steps.toLocaleString()}
            unit={`/ ${stepGoal.toLocaleString()}`}
            sub={
              <span className="flex flex-col gap-1.5">
                <span className="block h-1.5 w-full overflow-hidden rounded-full bg-surface-high">
                  <span
                    className="block h-full rounded-full"
                    style={{
                      width: `${Math.min(100, stepPct)}%`,
                      backgroundColor:
                        data.steps >= stepGoal
                          ? PULSE_HEX.recoveryGreen
                          : PULSE_HEX.strain,
                    }}
                  />
                </span>
                {data.steps >= stepGoal ? (
                  <span className="text-recovery-green">
                    {t.stepGoalReached} · {stepPct}%
                  </span>
                ) : (
                  <span>
                    {stepPct}% ·{" "}
                    {t.stepGoalRemaining.replace(
                      "{n}",
                      (stepGoal - data.steps).toLocaleString(),
                    )}
                  </span>
                )}
                {/* Xiaomi-rated active minutes and stand hours; hidden when the band sends neither. */}
                {(data.activeMinutes != null || data.standHours != null) && (
                  <span data-xiaomi-activity="true">
                    {[
                      data.activeMinutes != null
                        ? t.activeMinutesShort
                            .replace("{n}", String(data.activeMinutes))
                            .replace(
                              "{w}",
                              String(
                                data.activeMinutes7d ?? data.activeMinutes,
                              ),
                            )
                        : null,
                      data.standHours != null
                        ? t.standHoursShort.replace(
                            "{n}",
                            String(data.standHours),
                          )
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                )}
              </span>
            }
          />
        </div>
      </Panel>

      <HeartRateCard lang={lang} data={data} />
      <DailyBurnCard lang={lang} data={data} onGoSettings={onGoSettings} />
    </div>
  );
});
