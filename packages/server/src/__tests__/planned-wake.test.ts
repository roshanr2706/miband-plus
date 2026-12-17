import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { PulseDatabase } from '../storage/db.js';

describe('Server planned wake time (bedtime planner)', () => {
  it('stores, keeps and clears plannedWake in the profile, and refreshes cached views', () => {
    const db = new PulseDatabase(':memory:', crypto.randomBytes(32));
    try {
      const v0 = db.getDataVersion();
      db.saveUserProfile({ plannedWake: { date: '2026-12-13', min: 330 } });
      expect(db.getUserProfile().plannedWake).toEqual({ date: '2026-12-13', min: 330 });
      expect(db.getDataVersion()).toBeGreaterThan(v0);
      db.saveUserProfile({ age: 41 });
      expect(db.getUserProfile().plannedWake).toEqual({ date: '2026-12-13', min: 330 });
      db.saveUserProfile({ plannedWake: { date: '2026-12-13', min: 9999 } });
      expect(db.getUserProfile().plannedWake).toEqual({ date: '2026-12-13', min: 330 });
      db.saveUserProfile({ plannedWake: null });
      expect(db.getUserProfile().plannedWake).toBeNull();
    } finally {
      db.close();
    }
  });
});
