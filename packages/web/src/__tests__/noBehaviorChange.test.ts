import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Proof that refactors in core analytics change no output.
 *
 * Runs every demo family member through the analytics endpoints (today, the past 14 days,
 * trends at 7/30/90 days, habits, weekly plan, body age) at a fixed clock and time zone, then
 * compares a SHA-256 of each response with the stored snapshot. A failing key names the
 * response that changed. Only regenerate the snapshot (`vitest -u`) for an intended change.
 */

const FIXED_NOW = new Date('2026-06-15T10:00:00Z');
const TIME_ZONE = 'Asia/Taipei';

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)));
    }
    return v;
  });
}

const digest = (value: unknown) => createHash('sha256').update(canonical(value)).digest('hex').slice(0, 16);

describe('no behavior change on demo data', () => {
  const originalTz = process.env.TZ;

  beforeAll(() => {
    // The demo generator lays out samples on the host's UTC offset (in a browser that is the
    // demo's own time zone), so pin both the process zone and the zone the demo detects.
    process.env.TZ = TIME_ZONE;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(FIXED_NOW);
    const original = Intl.DateTimeFormat.prototype.resolvedOptions;
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (
      this: Intl.DateTimeFormat,
    ) {
      return { ...original.call(this), timeZone: TIME_ZONE };
    });
  });

  afterAll(() => {
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('every analytics response matches the stored digests', async () => {
    vi.resetModules();
    const { demoApiRequest } = await import('../lib/demoData');
    const { users } = await demoApiRequest<{ users: { id: string }[] }>('/api/users');
    const out: Record<string, string> = {};
    for (const [i, user] of users.entries()) {
      await demoApiRequest('/api/auth/switch', { method: 'POST', body: JSON.stringify({ userId: user.id }) });
      const member = `member${i}`;
      const today = await demoApiRequest<{ date: string }>('/api/dashboard/today');
      out[`${member}/today`] = digest(today);
      for (let d = 1; d <= 14; d++) {
        const date = new Date(Date.parse(`${today.date}T00:00:00Z`) - d * 86_400_000).toISOString().slice(0, 10);
        out[`${member}/day-${d}`] = digest(await demoApiRequest(`/api/dashboard/day/${date}`));
      }
      for (const days of [7, 30, 90]) {
        out[`${member}/trends-${days}`] = digest(await demoApiRequest(`/api/dashboard/trends?days=${days}`));
      }
      out[`${member}/habits`] = digest(await demoApiRequest('/api/habits'));
      out[`${member}/weekly-plan`] = digest(await demoApiRequest('/api/weekly-plan'));
      out[`${member}/body-age`] = digest(await demoApiRequest('/api/body-age'));
    }
    expect(Object.keys(out).length).toBeGreaterThan(20);
    await expect(JSON.stringify(out, null, 2) + '\n').toMatchFileSnapshot('./__snapshots__/noBehaviorChange.json');
  }, 60_000);
});
