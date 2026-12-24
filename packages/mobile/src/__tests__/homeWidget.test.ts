import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildWidgetPayload, HomeWidgetUpdater, type WidgetPayload } from '../native/homeWidget.js';
import { InMemoryHealthStore } from '../native/sqliteStore.js';

const labels = { recovery: 'Recovery', strain: 'Strain', sleep: 'Sleep', updated: 'Updated {time}' };

// Synthetic overview with only the fields the widget reads.
function overview(over: Record<string, unknown> = {}) {
  return {
    date: '2026-12-12',
    recovery: { score: 71.6, zone: 'green' },
    strain: { strainPct: 20 },
    runningStrain: { strainPct: 42.4 },
    sleep: { hasOvernight: true, score: 84.5 },
    ...over,
  } as unknown as Parameters<typeof buildWidgetPayload>[0];
}

describe('buildWidgetPayload', () => {
  it('rounds the three numbers and fills the labels', () => {
    expect(buildWidgetPayload(overview(), labels, '07:42')).toEqual({
      date: '2026-12-12',
      recovery: 72,
      zone: 'green',
      strain: 42,
      sleep: 85,
      labelRecovery: 'Recovery',
      labelStrain: 'Strain',
      labelSleep: 'Sleep',
      footer: 'Updated 07:42',
    });
  });

  it('leaves recovery and sleep empty until last night is in', () => {
    const p = buildWidgetPayload(
      overview({ sleep: { hasOvernight: false, score: null }, recovery: { score: null, zone: 'pending' } }),
      labels,
      '06:00',
    );
    expect([p.recovery, p.zone, p.sleep, p.strain]).toEqual([null, '', null, 42]);
  });

  it('shows a recovery carried through a night without sleep', () => {
    const p = buildWidgetPayload(
      overview({
        sleep: { hasOvernight: false, score: null },
        recovery: { score: 40, zone: 'yellow', carried: { fromDate: '2026-12-11', awakeHours: 29 } },
      }),
      labels,
      '12:00',
    );
    expect([p.recovery, p.zone, p.sleep]).toEqual([40, 'yellow', null]);
  });
});

describe('HomeWidgetUpdater', () => {
  it('builds today in the user language and sends it to the bridge', async () => {
    const store = new InMemoryHealthStore();
    await store.saveUserProfile({ language: 'zh-TW' });
    const sent: WidgetPayload[] = [];
    const asked: string[] = [];
    const updater = new HomeWidgetUpdater({
      store,
      bridge: { update: async (p) => sent.push(p) },
      getTimeZone: () => 'Asia/Taipei',
      getLabels: async (lang) => {
        asked.push(lang);
        return labels;
      },
      now: () => Date.parse('2026-12-12T07:42:00+08:00'),
    });
    const p = await updater.refresh();
    expect(asked).toEqual(['zh-TW']);
    expect(sent).toEqual([p]);
    expect(p).toMatchObject({ date: '2026-12-12', recovery: null, sleep: null, footer: 'Updated 07:42' });
  });
});

describe('Android widget resources', () => {
  const root = new URL('../../android/app/src/main/', import.meta.url);
  const read = (p: string) => readFileSync(new URL(p, root), 'utf8');

  it('registers the plugin and the widget receiver', () => {
    expect(read('java/dev/cmwang/mibandpulse/MainActivity.java')).toContain('registerPlugin(PulseWidgetPlugin.class);');
    const manifest = read('AndroidManifest.xml');
    expect(manifest).toContain('android:name=".PulseWidgetProvider"');
    expect(manifest).toContain('android:resource="@xml/pulse_widget_info"');
    expect(read('java/dev/cmwang/mibandpulse/PulseWidgetPlugin.java')).toContain('@CapacitorPlugin(name = "PulseWidget")');
  });

  it('has the same widget strings in every language and night colours for every colour', () => {
    const names = (xml: string, tag: string) =>
      [...xml.matchAll(new RegExp(`<${tag} name="([^"]+)"`, 'g'))].map((m) => m[1]).sort();
    const en = names(read('res/values/widget_strings.xml'), 'string').filter((n) => n !== 'widget_empty_value');
    for (const dir of ['values-zh-rTW', 'values-zh-rCN']) {
      expect(names(read(`res/${dir}/widget_strings.xml`), 'string')).toEqual(en);
    }
    expect(names(read('res/values-night/widget_colors.xml'), 'color')).toEqual(
      names(read('res/values/widget_colors.xml'), 'color'),
    );
  });
});
