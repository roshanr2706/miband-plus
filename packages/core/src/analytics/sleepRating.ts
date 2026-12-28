/**
 * How the user says they feel today: 1 (awful) to 5 (great). Named "sleep rating" in the code, the
 * API and the database because it started as a question about sleep.
 */
export const SLEEP_RATING_MIN = 1;
export const SLEEP_RATING_MAX = 5;

/** Points each answer adds to Recovery, from awful to great. The sizes are this app's own. */
const RATING_POINTS = [-8, -4, 0, 2, 4] as const;

/** A bonus shrinks by the points lost to missing sleep, down to nothing. Points off are kept. */
export function bonusAfterLoss(points: number, lostPoints: number): number {
  return points > 0 ? Math.max(0, points - lostPoints) : points;
}

/**
 * Points to add to Recovery for how the user says they feel. It is a nudge: the band's
 * numbers still decide most of the score. A good answer adds less by every point lost to missing
 * sleep, because people who lack sleep mostly do not feel how much (Van Dongen 2003).
 */
export function sleepRatingPoints(rating: number | null | undefined, lostPoints: number): number {
  const points = rating == null ? 0 : (RATING_POINTS[rating - 1] ?? 0);
  return bonusAfterLoss(points, lostPoints);
}

/** Reads `{ date, rating }` sent by the app; null unless it is a valid rating up to `today`. */
export function parseSleepRatingPayload(
  body: unknown,
  today: string,
): { date: string; rating: number } | null {
  if (!body || typeof body !== 'object') return null;
  const { date, rating } = body as Record<string, unknown>;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) return null;
  if (typeof rating !== 'number' || !Number.isInteger(rating)) return null;
  if (rating < SLEEP_RATING_MIN || rating > SLEEP_RATING_MAX) return null;
  return { date, rating };
}
