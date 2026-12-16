import { describe, expect, it } from 'vitest';
import { resolveOrder } from '../components/ui/CardStack';
import { copy, SUPPORTED_LANGUAGES } from '../lib/i18n';

describe('card layout order', () => {
  it('uses the default order when nothing is saved', () => {
    expect(resolveOrder(['a', 'b', 'c'], undefined)).toEqual(['a', 'b', 'c']);
  });

  it('keeps the saved order and drops cards that no longer exist', () => {
    expect(resolveOrder(['a', 'b', 'c'], { order: ['c', 'x', 'a', 'b'], hidden: [] })).toEqual([
      'c',
      'a',
      'b',
    ]);
  });

  it('slots a newly added card in after its default neighbour', () => {
    expect(resolveOrder(['a', 'b', 'new', 'c'], { order: ['c', 'b', 'a'], hidden: [] })).toEqual([
      'c',
      'b',
      'new',
      'a',
    ]);
  });

  it('has the editor strings in every language', () => {
    for (const { code } of SUPPORTED_LANGUAGES) {
      for (const key of [
        'customizeCards',
        'doneEditing',
        'resetLayout',
        'moveUp',
        'moveDown',
        'showCard',
        'hideCard',
        'onParAge',
      ] as const) {
        expect(copy[code][key].length).toBeGreaterThan(0);
      }
    }
  });
});
