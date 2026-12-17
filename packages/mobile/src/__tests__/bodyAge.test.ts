import type { MiHttpTransport } from '@miband-pulse/core';
import { describe, expect, it } from 'vitest';
import { createMobileBackendAdapter } from '../native/mobileBackend.js';
import { InMemoryCredentialStore } from '../native/secureCredentials.js';
import { InMemoryHealthStore } from '../native/sqliteStore.js';

describe('Mobile body age route', () => {
  it('serves the estimate and follows profile changes', async () => {
    const { adapter } = createMobileBackendAdapter({
      store: new InMemoryHealthStore(),
      credentials: new InMemoryCredentialStore(),
      transport: {} as unknown as MiHttpTransport,
      getTimeZone: () => 'Asia/Taipei',
      platform: 'android',
    });
    expect(await adapter.request<{ actualAge: number }>('/api/body-age')).toMatchObject({ actualAge: 30 });
    await adapter.request('/api/settings', { method: 'PUT', body: JSON.stringify({ age: 52 }) });
    expect(await adapter.request<{ actualAge: number; isEstimate: boolean }>('/api/body-age')).toEqual(
      expect.objectContaining({ actualAge: 52, isEstimate: true }),
    );
  });
});
