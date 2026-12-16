import type { TrendPoint } from './types';

/** Recovery zone hex color for SVG fills & strokes. */
export function recoveryZoneHex(zone: TrendPoint['recoveryZone']): string {
  switch (zone) {
    case 'green':
      return '#16e040';
    case 'yellow':
      return '#e5b800';
    case 'red':
      return '#f43f5e';
    default:
      return '#40464e';
  }
}

/** Recovery zone Tailwind text color class. */
export function recoveryZoneTextCls(zone: TrendPoint['recoveryZone']): string {
  switch (zone) {
    case 'green':
      return 'text-emerald-600 dark:text-emerald-400';
    case 'yellow':
      return 'text-amber-600 dark:text-amber-400';
    case 'red':
      return 'text-rose-600 dark:text-rose-400';
    default:
      return 'text-zinc-500 dark:text-zinc-400';
  }
}

/** Stress level (1–100) hex color for SVG charts & gauges. */
export function stressZoneHex(value: number): string {
  if (value < 30) return '#16e040';
  if (value < 60) return '#0ea5e9';
  if (value < 80) return '#e5b800';
  return '#f43f5e';
}

/** Stress level (1–100) Tailwind text color class. */
export function stressZoneTextCls(value: number): string {
  if (value < 30) return 'text-emerald-600 dark:text-emerald-400';
  if (value < 60) return 'text-sky-600 dark:text-sky-400';
  if (value < 80) return 'text-amber-600 dark:text-amber-400';
  return 'text-rose-600 dark:text-rose-400';
}
