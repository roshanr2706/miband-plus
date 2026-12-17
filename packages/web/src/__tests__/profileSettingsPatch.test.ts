import { readFileSync } from 'node:fs';
import { DEFAULT_USER_PROFILE, normalizeUserProfilePatch } from '@miband-pulse/core';
import { describe, expect, it } from 'vitest';

describe('Settings form does not overwrite the planned wake time', () => {
  it('leaves plannedWake out of the profile it sends', () => {
    const src = readFileSync(new URL('../components/settings/ProfileSettingsCard.tsx', import.meta.url), 'utf8');
    // Every field edited outside this form is stripped before sending.
    const strip = src.match(/const \{([^}]*)\.\.\.formFields\s*\} =\s*profile;/);
    expect(strip?.[1]).toMatch(/plannedWake: _plannedWake/);
    expect(strip?.[1]).toMatch(/habits: _habits/);
    expect(strip?.[1]).toMatch(/notifications: _notifications/);
    expect(strip?.[1]).toMatch(/weeklyTargets: _weeklyTargets/);
    expect(src).toMatch(/\.\.\.formFields,/);
  });

  it('a patch without plannedWake keeps the stored value', () => {
    const stored = normalizeUserProfilePatch(DEFAULT_USER_PROFILE, {
      plannedWake: { date: '2026-12-13', min: 330 },
    });
    expect(normalizeUserProfilePatch(stored, { age: 41, stepGoal: 9000 }).plannedWake).toEqual({
      date: '2026-12-13',
      min: 330,
    });
  });
});
