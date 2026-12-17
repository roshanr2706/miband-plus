import { describe, expect, it } from 'vitest';
import { copy, SUPPORTED_LANGUAGES } from '../lib/i18n';

describe('home widget strings', () => {
  it('has the labels the widget uses in every language', () => {
    for (const { code } of SUPPORTED_LANGUAGES) {
      for (const k of ['recovery', 'strain', 'sleep'] as const) expect(copy[code][k]).toBeTruthy();
      expect(copy[code].widgetUpdatedAt).toContain('{time}');
    }
  });
});
