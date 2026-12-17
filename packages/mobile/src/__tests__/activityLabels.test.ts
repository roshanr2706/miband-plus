import type { MiHttpTransport } from '@miband-pulse/core';
import { describe, expect, it } from 'vitest';
import { createMobileBackendAdapter } from '../native/mobileBackend.js';
import { InMemoryCredentialStore } from '../native/secureCredentials.js';
import { InMemoryHealthStore } from '../native/sqliteStore.js';

// Synthetic fixtures only.
const at = (h: number, m = 0) =>
  Math.floor(Date.parse('2026-12-12T00:00:00+08:00') / 1000) + h * 3600 + m * 60;

describe('Mobile detected-activity labels', () => {
  it('PUT /api/activities/label validates, stores and replaces overlapping labels', async () => {
    const store = new InMemoryHealthStore();
    const { adapter } = createMobileBackendAdapter({
      store,
      credentials: new InMemoryCredentialStore(),
      transport: {
        request: async () => {
          throw new Error('no network in this test');
        },
      } satisfies MiHttpTransport,
      getTimeZone: () => 'Asia/Taipei',
      platform: 'android',
    });
    const put = (body: unknown) =>
      adapter.request<{ ok: boolean }>('/api/activities/label', {
        method: 'PUT',
        body: JSON.stringify(body),
      });

    await expect(put({ startTime: at(10), endTime: at(10), kind: 'walking' })).rejects.toThrow(
      /Invalid activity label/,
    );
    expect((await put({ startTime: at(10), endTime: at(10, 20), kind: 'walking' })).ok).toBe(true);
    await put({ startTime: at(10, 2), endTime: at(10, 22), dismissed: true });
    expect(await store.getActivityLabelsByDateRange('2026-12-12', '2026-12-12')).toEqual([
      { startTime: at(10, 2), endTime: at(10, 22), date: '2026-12-12', kind: null, dismissed: true, effort: null, note: null },
    ]);

    await store.clearHealthMetrics();
    expect(await store.getActivityLabelsByDateRange('2026-12-01', '2026-12-31')).toEqual([]);
  });
});
