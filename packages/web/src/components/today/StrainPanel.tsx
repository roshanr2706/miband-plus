import { memo } from 'react';
import { type Lang, useCopy } from '../../lib/i18n';
import type { DailyOverview } from '../../lib/types';
import { formatHm, Panel, PanelHeader, PULSE_HEX, Ring, SemiGauge, StatBar } from '../ui/pulse';
import { WorkoutsCard } from '../WorkoutsCard';
import { DaytimeStressCard } from './DaytimeStressCard';
import { stressLevelCls } from './OverviewPanel';
import { TargetStrainCard } from './TargetStrainCard';

interface StrainPanelProps {
  lang: Lang;
  data: DailyOverview;
}

export const StrainPanel = memo(function StrainPanel({ lang, data }: StrainPanelProps) {
  const t = useCopy(lang);
  const st = data.stress && data.stress.sampleCount > 0 ? data.stress : null;
  const stressValue = st ? (st.latest ?? st.avg) : null;
  const levelText =
    st?.level === 'relaxed'
      ? t.stressRelaxed
      : st?.level === 'moderate'
        ? t.stressModerate
        : st?.level === 'high'
          ? t.stressHigh
          : st?.level === 'normal'
            ? t.stressNormal
            : '—';

  const z = data.strain.zones;
  const zoneTotal = z.zone1 + z.zone2 + z.zone3 + z.zone4 + z.zone5;
  const zoneRows = [
    { n: 5, m: z.zone5, color: PULSE_HEX.stressHigh, cls: 'text-stress-high' },
    { n: 4, m: z.zone4, color: PULSE_HEX.stressAmber, cls: 'text-stress-amber' },
    { n: 3, m: z.zone3, color: PULSE_HEX.recoveryGreen, cls: 'text-recovery-green' },
    { n: 2, m: z.zone2, color: PULSE_HEX.strain, cls: 'text-strain' },
    { n: 1, m: z.zone1, color: PULSE_HEX.sleepBlue, cls: 'text-sleep-blue' },
  ];

  return (
    <div className="flex flex-col gap-4">
      <section className="grid grid-cols-2 items-stretch gap-3">
        <div className="flex items-center justify-center rounded-2xl bg-surface-low p-4">
          <Ring
            pct={data.strain.strainIndex / 21}
            color={PULSE_HEX.strain}
            stroke={7}
            className="h-32 w-32"
          >
            <span className="font-display text-display-lg-mobile tabular-nums text-on-surface">
              {data.strain.strainIndex.toFixed(1)}
            </span>
            <span className="font-label text-label-sm uppercase text-on-variant">{t.strain}</span>
            <span className="font-mono text-mono-sm tabular-nums text-on-variant">
              {Math.round(data.strain.strainPct)}%
            </span>
          </Ring>
        </div>
        <div className="flex flex-col items-center justify-between gap-2 rounded-2xl bg-surface-low p-4">
          <span className="font-label text-label-sm uppercase text-on-surface">
            {t.stressMonitor}
          </span>
          <SemiGauge pct={stressValue != null ? stressValue / 100 : null}>
            <span className="font-headline text-headline-md tabular-nums text-on-surface">
              {stressValue != null ? Math.round(stressValue) : '—'}
            </span>
          </SemiGauge>
          <span className={`font-label text-label-sm uppercase ${stressLevelCls(st?.level)}`}>
            {levelText}
          </span>
        </div>
      </section>

      {data.targetStrain && <TargetStrainCard lang={lang} target={data.targetStrain} />}

      {zoneTotal > 0 && (
        <Panel>
          <PanelHeader
            title={t.heartRateZonesTitle}
            right={
              <span className="font-mono text-mono-sm tabular-nums text-on-variant">
                {t.totalSuffix.replace('{t}', formatHm(zoneTotal))}
              </span>
            }
          />
          <div className="flex flex-col gap-2">
            {zoneRows.map((row) => (
              <StatBar
                key={row.n}
                label={t.zoneN.replace('{n}', String(row.n))}
                labelCls={row.cls}
                pct={(row.m / zoneTotal) * 100}
                value={formatHm(row.m)}
                color={row.color}
              />
            ))}
          </div>
        </Panel>
      )}

      {st && <DaytimeStressCard lang={lang} stress={st} stressSeries={data.stressSeries} />}

      {data.workouts.length > 0 && <WorkoutsCard lang={lang} workouts={data.workouts} compact />}
    </div>
  );
});
