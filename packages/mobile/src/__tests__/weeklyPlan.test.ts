import type { MiHttpTransport } from '@miband-pulse/core';
import { describe, expect, it } from 'vitest';
import { createMobileBackendAdapter } from '../native/mobileBackend.js';
import { InMemoryCredentialStore } from '../native/secureCredentials.js';
import { InMemoryHealthStore } from '../native/sqliteStore.js';

describe('Mobile weekly plan route', () => {
  it('serves the plan and picks up new targets after a settings change', async () => {
    const { adapter } = createMobileBackendAdapter({
      store: new InMemoryHealthStore(),
      credentials: new InMemoryCredentialStore(),
      transport: {} as unknown as MiHttpTransport,
      getTimeZone: () => 'Asia/Taipei',
      platform: 'android',
    });
    const a = await adapter.request<{ targets: { cardioMin: number } }>('/api/weekly-plan');
    expect(a.targets.cardioMin).toBe(150);
    await adapter.request('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({ weeklyTargets: { cardioMin: 90 } }),
    });
    const b = await adapter.request<{ targets: { cardioMin: number } }>('/api/weekly-plan');
    expect(b.targets.cardioMin).toBe(90);
  });
});
