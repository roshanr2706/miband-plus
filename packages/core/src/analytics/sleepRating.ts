/** How the user says a night went: 1 (awful) to 5 (great). */
export const SLEEP_RATING_MIN = 1;
export const SLEEP_RATING_MAX = 5;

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
