import type { DailyOverview, MiHttpTransport, StrengthResponse } from '@miband-pulse/core';
import { describe, expect, it } from 'vitest';
import { createMobileBackendAdapter } from '../native/mobileBackend.js';
import { InMemoryCredentialStore } from '../native/secureCredentials.js';
import { InMemoryHealthStore } from '../native/sqliteStore.js';

const transport = {
  request: async () => {
    throw new Error('network not used in this test');
  },
} as unknown as MiHttpTransport;

describe('Mobile strength log', () => {
  it('saves, edits and deletes a session, refreshing the cached screens', async () => {
    const store = new InMemoryHealthStore();
    const { adapter } = createMobileBackendAdapter({
      store,
      credentials: new InMemoryCredentialStore(),
      transport,
      getTimeZone: () => 'Asia/Taipei',
      platform: 'android',
    });
    const now = Math.floor(Date.now() / 1000);
    const body = {
      startTime: now - 1200,
      endTime: now - 1,
      effort: 8,
      exercises: [{ id: 'row', sets: [{ reps: 8, kg: 50 }] }],
    };
    const put = (b: unknown) =>
      adapter.request<{ ok: boolean }>('/api/strength', { method: 'PUT', body: JSON.stringify(b) });
    const before = await adapter.request<DailyOverview>('/api/dashboard/today');
    await put(body);
    await expect(put({ ...body, exercises: [] })).rejects.toThrow('Invalid strength');
    const [saved] = await store.getStrengthSessionsByDateRange('2000-01-01', '2999-01-01');
    const after = await adapter.request<DailyOverview>(`/api/dashboard/day/${saved.date}`);
    expect(after.strain.rawTrimp).toBeGreaterThan(before.strain.rawTrimp);

    await put({ ...body, startTime: now - 900, replaces: body.startTime });
    const list = await adapter.request<StrengthResponse>('/api/strength');
    expect(list.sessions.map((s) => s.startTime)).toEqual([now - 900]);
    await adapter.request(`/api/strength/${now - 900}`, { method: 'DELETE' });
    expect((await adapter.request<StrengthResponse>('/api/strength')).sessions).toEqual([]);
  });
});
