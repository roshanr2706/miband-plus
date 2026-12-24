import type { MiHttpTransport, NotificationLedger } from '@miband-pulse/core';
import { describe, expect, it } from 'vitest';
import { createMobileBackendAdapter } from '../native/mobileBackend.js';
import { MobileNotifier, type NotificationDriver } from '../native/notifications.js';
import { InMemoryCredentialStore } from '../native/secureCredentials.js';
import { InMemoryHealthStore } from '../native/sqliteStore.js';

function fakeDriver(granted = true) {
  const sent: Array<{ id: number; title: string; body: string; atSec: number | null }> = [];
  const cancelled: number[] = [];
  let requested = 0;
  const driver: NotificationDriver = {
    checkPermission: async () => granted,
    requestPermission: async () => {
      requested++;
      return granted;
    },
    send: async (n) => {
      sent.push(n);
    },
    cancel: async (id) => {
      cancelled.push(id);
    },
  };
  return { driver, sent, cancelled, requests: () => requested };
}

function memoryLedger() {
  let ledger: NotificationLedger = {};
  return { get: () => ledger, set: (l: NotificationLedger) => (ledger = l) };
}

const text = async (n: { kind: string }) => ({ title: n.kind, body: 'synthetic' });

describe('MobileNotifier', () => {
  it('does nothing but cancel the bedtime reminder while every switch is off', async () => {
    const store = new InMemoryHealthStore();
    const { driver, sent, cancelled } = fakeDriver();
    await new MobileNotifier({ store, driver, ledger: memoryLedger(), text, getTimeZone: () => 'Asia/Taipei' }).run();
    expect(sent).toEqual([]);
    expect(cancelled).toEqual([7104]);
  });

  it('sends nothing without permission', async () => {
    const store = new InMemoryHealthStore();
    await store.saveUserProfile({ notifications: { recoveryReady: true, bedtime: true, strainTarget: true, warningSigns: true, sleepCheckIn: false } });
    const { driver, sent } = fakeDriver(false);
    await new MobileNotifier({ store, driver, ledger: memoryLedger(), text, getTimeZone: () => 'Asia/Taipei' }).run();
    expect(sent).toEqual([]);
  });

  it('coalesces overlapping runs', async () => {
    const store = new InMemoryHealthStore();
    await store.saveUserProfile({ notifications: { recoveryReady: false, bedtime: true, strainTarget: false, warningSigns: false, sleepCheckIn: false } });
    const { driver, sent, cancelled } = fakeDriver();
    const n = new MobileNotifier({ store, driver, ledger: memoryLedger(), text, getTimeZone: () => 'Asia/Taipei' });
    await Promise.all([n.run(), n.run(), n.run()]);
    // First run plus one coalesced rerun: each either schedules or cancels the bedtime reminder.
    expect(sent.length + cancelled.length).toBe(2);
    expect(sent.every((s) => s.id === 7104 && s.atSec != null)).toBe(true);
  });
});

describe('Mobile notification routes', () => {
  const stubTransport = {} as unknown as MiHttpTransport;

  it('reports unsupported without a driver', async () => {
    const { adapter } = createMobileBackendAdapter({
      store: new InMemoryHealthStore(),
      credentials: new InMemoryCredentialStore(),
      transport: stubTransport,
      getTimeZone: () => 'Asia/Taipei',
      platform: 'android',
    });
    expect(await adapter.request('/api/notifications/permission', { method: 'POST' })).toEqual({ supported: false, granted: false });
  });

  it('asks for permission and re-plans when settings change', async () => {
    const store = new InMemoryHealthStore();
    const fake = fakeDriver();
    const { adapter } = createMobileBackendAdapter({
      store,
      credentials: new InMemoryCredentialStore(),
      transport: stubTransport,
      getTimeZone: () => 'Asia/Taipei',
      platform: 'android',
      notifications: { driver: fake.driver, text, ledger: memoryLedger() },
    });
    expect(await adapter.request('/api/notifications/permission')).toEqual({ supported: true, granted: true });
    expect(await adapter.request('/api/notifications/permission', { method: 'POST' })).toEqual({ supported: true, granted: true });
    expect(fake.requests()).toBe(1);
    const actions = () => fake.sent.length + fake.cancelled.length;
    await new Promise((r) => setTimeout(r, 50)); // let the run started by the permission grant finish
    const before = actions();
    await adapter.request('/api/settings', { method: 'PUT', body: JSON.stringify({ notifications: { bedtime: true } }) });
    await new Promise((r) => setTimeout(r, 50));
    expect(actions()).toBeGreaterThan(before);
  });
});
