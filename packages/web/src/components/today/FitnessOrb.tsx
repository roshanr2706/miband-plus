import { memo, type ReactNode, useId, useMemo } from 'react';
import { PULSE_HEX } from '../ui/pulse';

/** How fitness age compares with actual age. */
export type OrbMood = 'good' | 'even' | 'bad' | 'idle';

export function orbMood(ageDelta: number | null | undefined, hasFitnessAge: boolean): OrbMood {
  if (!hasFitnessAge || ageDelta == null || !Number.isFinite(ageDelta)) return 'idle';
  if (ageDelta <= -1) return 'good';
  if (ageDelta >= 1) return 'bad';
  return 'even';
}

const MOOD_COLOR: Record<OrbMood, string> = {
  good: PULSE_HEX.recoveryGreen,
  even: PULSE_HEX.recoveryAmber,
  bad: PULSE_HEX.stressHigh,
  idle: PULSE_HEX.neutral,
};

export function orbMoodTextCls(mood: OrbMood): string {
  return mood === 'good'
    ? 'text-recovery-green'
    : mood === 'even'
      ? 'text-recovery-amber'
      : mood === 'bad'
        ? 'text-stress-high'
        : 'text-on-variant';
}

interface Dot {
  x: number;
  y: number;
  r: number;
  o: number;
  twinkle: boolean;
  delay: number;
}

/**
 * Deterministic dot field, densest at the rim and thinning toward the centre. The rim radius
 * wobbles with a few low-frequency waves and every dot gets jitter, so the outline reads as an
 * organic cloud rather than a drawn circle; a few strays drift past the edge.
 */
function buildLayer(seed: number, count: number, innerFrac: number): Dot[] {
  let s = seed;
  const rand = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  const p1 = rand() * Math.PI * 2;
  const p2 = rand() * Math.PI * 2;
  const p3 = rand() * Math.PI * 2;
  const rimAt = (a: number) =>
    84 * (1 + 0.055 * Math.sin(2 * a + p1) + 0.04 * Math.sin(3 * a + p2) + 0.025 * Math.sin(5 * a + p3));
  const dots: Dot[] = [];
  for (let i = 0; i < count; i += 1) {
    const a = rand() * Math.PI * 2;
    const rim = rimAt(a);
    const stray = rand() < 0.09;
    // Squared bias pushes most dots to the rim; strays sit just outside it.
    const depth = stray ? -rand() * 0.16 : rand() ** 2.2;
    const jitter = (rand() + rand() - 1) * 6;
    const radius = rim - depth * (rim * (1 - innerFrac)) + jitter;
    const edge = stray ? 0.35 : 1 - Math.max(0, depth);
    dots.push({
      x: 100 + Math.cos(a) * radius,
      y: 100 + Math.sin(a) * radius,
      r: 0.45 + rand() * (0.9 + edge * 0.9),
      o: (stray ? 0.1 : 0.15) + edge * 0.7 * (0.5 + rand() * 0.5),
      twinkle: rand() < 0.14,
      delay: rand() * 4,
    });
  }
  return dots;
}

/**
 * Animated particle orb behind the fitness age: a dense glowing rim of dots that slowly swirls
 * and breathes. Green when fitness age is younger than actual age, amber when level, orange
 * when older (it also churns faster), grey while uncalibrated. Motion stops under
 * prefers-reduced-motion.
 */
export const FitnessOrb = memo(function FitnessOrb({
  mood,
  children,
}: {
  mood: OrbMood;
  children?: ReactNode;
}) {
  const uid = useId().replace(/:/g, '');
  const color = MOOD_COLOR[mood];
  const layers = useMemo(
    () => [buildLayer(7, 300, 0.6), buildLayer(31, 220, 0.48), buildLayer(97, 110, 0.32)],
    [],
  );
  const speed = mood === 'bad' ? 0.55 : mood === 'idle' ? 1.8 : 1;
  const durations = [70 * speed, 110 * speed, 150 * speed];

  return (
    <div
      className={`pulse-orb relative flex aspect-square w-full max-w-[250px] items-center justify-center ${
        mood === 'bad' ? 'pulse-orb--restless' : ''
      }`}
      data-mood={mood}
    >
      <svg viewBox="0 0 200 200" className="absolute inset-0 h-full w-full" aria-hidden="true">
        <defs>
          <radialGradient id={`orb-fill-${uid}`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={color} stopOpacity="0" />
            <stop offset="58%" stopColor={color} stopOpacity="0.03" />
            <stop offset="84%" stopColor={color} stopOpacity={mood === 'idle' ? 0.12 : 0.3} />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </radialGradient>
          <radialGradient id={`orb-core-${uid}`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--s-low)" stopOpacity="0.95" />
            <stop offset="70%" stopColor="var(--s-low)" stopOpacity="0.6" />
            <stop offset="100%" stopColor="var(--s-low)" stopOpacity="0" />
          </radialGradient>
          <filter id={`orb-glow-${uid}`} x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="9" />
          </filter>
        </defs>
        <g className="pulse-orb__breathe">
          <circle
            cx="100"
            cy="100"
            r="86"
            fill="none"
            stroke={color}
            strokeOpacity={mood === 'idle' ? 0.08 : 0.22}
            strokeWidth="14"
            filter={`url(#orb-glow-${uid})`}
          />
          <circle cx="100" cy="100" r="96" fill={`url(#orb-fill-${uid})`} />
          {layers.map((dots, li) => (
            <g
              key={li}
              className="pulse-orb__spin"
              style={{
                animationDuration: `${durations[li]}s`,
                animationDirection: li === 1 ? 'reverse' : 'normal',
              }}
            >
              {dots.map((d, i) => (
                <circle
                  key={i}
                  cx={d.x}
                  cy={d.y}
                  r={d.r}
                  fill={color}
                  opacity={d.o}
                  className={d.twinkle ? 'pulse-orb__twinkle' : undefined}
                  style={d.twinkle ? { animationDelay: `${d.delay}s` } : undefined}
                />
              ))}
            </g>
          ))}
          <circle cx="100" cy="100" r="58" fill={`url(#orb-core-${uid})`} />
        </g>
      </svg>
      <div className="relative flex flex-col items-center text-center">{children}</div>
    </div>
  );
});
