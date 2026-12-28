import type { Hono } from 'hono';
import {
  buildBodyAge,
  buildDailyOverview,
  buildHabitsResponse,
  buildStrengthResponse,
  buildSleepNeedOffer,
  buildTrends,
  buildWeeklyPlan,
  dedupeStoredSleepRows,
  formatDateInTz,
  parseActivityLabelPayload,
  getLocalHourInTz,
  parseHabitLogPayload,
  parseSleepRatingPayload,
  parseStrengthPayload,
  resetTuningRow,
  resolveHabits,
  shiftIsoDate,
  updateRecoveryTuning,
} from '@miband-pulse/core';
import type { AppEnv, RouteDeps } from '../http/types.js';
import { isValidIsoCalendarDate, readJsonObject } from '../http/validation.js';

export function registerDashboardAndSettingsRoutes(app: Hono<AppEnv>, deps: RouteDeps): void {
  const { config, db, auth, scheduler, cache, bootNonce } = deps;

  app.get('/api/dashboard/today', (c) => {
    const userId = c.get('userId');
    const nowSec = Math.floor(Date.now() / 1000);
    const today = formatDateInTz(nowSec, config.timeZone);
    const hourBucket = getLocalHourInTz(nowSec, config.timeZone);
    updateRecoveryTuning(db, today, config.timeZone, userId);
    const ver = db.getDataVersion(userId);
    const syncing = scheduler.isSyncing(userId);
    const cacheKey = `today:${userId}:${today}:${hourBucket}:v${ver}:s${syncing ? 1 : 0}`;
    const etag = `W/"${bootNonce}:${cacheKey}"`;
    return cache.sendCachedJson(
      c,
      cacheKey,
      etag,
      userId,
      ver,
      () => {
        const overview = buildDailyOverview(db, today, config.timeZone, userId);
        return {
          ...overview,
          miConnected: db.hasMiCredentials(userId),
          syncStatus: db.getSyncStatus(userId),
          syncing,
        };
      },
      'today',
    );
  });

  app.get('/api/dashboard/day/:date', (c) => {
    const userId = c.get('userId');
    const date = c.req.param('date');
    if (!isValidIsoCalendarDate(date)) {
      return c.json({ error: 'Invalid date format. Expected valid YYYY-MM-DD.' }, 400);
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const today = formatDateInTz(nowSec, config.timeZone);
    const hourBucket = date === today ? getLocalHourInTz(nowSec, config.timeZone) : 0;
    const ver = db.getDataVersion(userId);
    const syncing = scheduler.isSyncing(userId);
    const cacheKey = `day:${userId}:${date}:${today}:${hourBucket}:v${ver}:s${syncing ? 1 : 0}`;
    const etag = `W/"${bootNonce}:${cacheKey}"`;
    return cache.sendCachedJson(
      c,
      cacheKey,
      etag,
      userId,
      ver,
      () => {
        const overview = buildDailyOverview(db, date, config.timeZone, userId);
        return {
          ...overview,
          miConnected: db.hasMiCredentials(userId),
          syncStatus: db.getSyncStatus(userId),
          syncing,
        };
      },
      `day:${date}`,
    );
  });

  app.get('/api/dashboard/trends', (c) => {
    const userId = c.get('userId');
    const rawDays = Number(c.req.query('days') ?? 30);
    const days = Math.min(
      90,
      Math.max(7, Number.isFinite(rawDays) && rawDays > 0 ? Math.round(rawDays) : 30),
    );
    const nowSec = Math.floor(Date.now() / 1000);
    const today = formatDateInTz(nowSec, config.timeZone);
    const hourBucket = getLocalHourInTz(nowSec, config.timeZone);
    updateRecoveryTuning(db, today, config.timeZone, userId);
    const ver = db.getDataVersion(userId);
    const cacheKey = `trends:${userId}:${days}:${today}:${hourBucket}:v${ver}`;
    const etag = `W/"${bootNonce}:${cacheKey}"`;
    return cache.sendCachedJson(
      c,
      cacheKey,
      etag,
      userId,
      ver,
      () => buildTrends(db, days, today, userId, config.timeZone),
      `trends:${days}`,
    );
  });

  // --- Detected activities: confirm, change type or dismiss (scoped per user) ---

  app.put('/api/activities/label', async (c) => {
    const userId = c.get('userId');
    const parsedBody = await readJsonObject(c);
    const label = parsedBody.ok ? parseActivityLabelPayload(parsedBody.data, config.timeZone) : null;
    if (!label) {
      return c.json({ error: 'Invalid activity label payload.' }, 400);
    }
    db.saveActivityLabel(label, userId);
    return c.json({ ok: true, label });
  });

  // --- Habit journal (scoped per user) ---

  app.get('/api/habits', (c) => {
    const userId = c.get('userId');
    const nowSec = Math.floor(Date.now() / 1000);
    const today = formatDateInTz(nowSec, config.timeZone);
    const hourBucket = getLocalHourInTz(nowSec, config.timeZone);
    const ver = db.getDataVersion(userId);
    const cacheKey = `habits:${userId}:${today}:${hourBucket}:v${ver}`;
    const etag = `W/"${bootNonce}:${cacheKey}"`;
    return cache.sendCachedJson(
      c,
      cacheKey,
      etag,
      userId,
      ver,
      () => buildHabitsResponse(db, today, userId, config.timeZone),
      'habits',
    );
  });

  app.put('/api/habits/log', async (c) => {
    const userId = c.get('userId');
    const parsedBody = await readJsonObject(c);
    const today = formatDateInTz(Math.floor(Date.now() / 1000), config.timeZone);
    const habits = resolveHabits(db.getUserProfile(userId).habits);
    const parsed = parsedBody.ok ? parseHabitLogPayload(parsedBody.data, habits, today) : null;
    if (!parsed) {
      return c.json({ error: 'Invalid habit log payload.' }, 400);
    }
    db.saveHabitLog(parsed.date, parsed.entry, userId);
    return c.json({ ok: true });
  });

  // --- How the user feels, and what is learned from it (scoped per user) ---

  app.put('/api/sleep/rating', async (c) => {
    const userId = c.get('userId');
    const parsedBody = await readJsonObject(c);
    const today = formatDateInTz(Math.floor(Date.now() / 1000), config.timeZone);
    const parsed = parsedBody.ok ? parseSleepRatingPayload(parsedBody.data, today) : null;
    if (!parsed) {
      return c.json({ error: 'Invalid sleep rating payload.' }, 400);
    }
    db.saveSleepRating(parsed.date, parsed.rating, userId);
    return c.json({ ok: true });
  });

  app.delete('/api/recovery/learning', (c) => {
    const today = formatDateInTz(Math.floor(Date.now() / 1000), config.timeZone);
    db.saveRecoveryTuning(resetTuningRow(today), c.get('userId'));
    return c.json({ ok: true });
  });

  // --- Strength log (scoped per user) ---

  app.get('/api/strength', (c) => {
    const userId = c.get('userId');
    const today = formatDateInTz(Math.floor(Date.now() / 1000), config.timeZone);
    const ver = db.getDataVersion(userId);
    const cacheKey = `strength:${userId}:${today}:v${ver}`;
    const etag = `W/"${bootNonce}:${cacheKey}"`;
    return cache.sendCachedJson(
      c,
      cacheKey,
      etag,
      userId,
      ver,
      () => buildStrengthResponse(db, today, userId),
      'strength',
    );
  });

  app.put('/api/strength', async (c) => {
    const parsedBody = await readJsonObject(c);
    const nowSec = Math.floor(Date.now() / 1000);
    const parsed = parsedBody.ok ? parseStrengthPayload(parsedBody.data, config.timeZone, nowSec) : null;
    if (!parsed) {
      return c.json({ error: 'Invalid strength session payload.' }, 400);
    }
    db.saveStrengthSession(parsed.session, parsed.replaces, c.get('userId'));
    return c.json({ ok: true });
  });

  app.delete('/api/strength/:startTime', (c) => {
    const startTime = Number(c.req.param('startTime'));
    if (!Number.isInteger(startTime)) {
      return c.json({ error: 'Invalid strength session.' }, 400);
    }
    db.deleteStrengthSession(startTime, c.get('userId'));
    return c.json({ ok: true });
  });

  // --- Weekly plan (scoped per user) ---

  app.get('/api/weekly-plan', (c) => {
    const userId = c.get('userId');
    const nowSec = Math.floor(Date.now() / 1000);
    const today = formatDateInTz(nowSec, config.timeZone);
    const hourBucket = getLocalHourInTz(nowSec, config.timeZone);
    const ver = db.getDataVersion(userId);
    const cacheKey = `weekly:${userId}:${today}:${hourBucket}:v${ver}`;
    const etag = `W/"${bootNonce}:${cacheKey}"`;
    return cache.sendCachedJson(
      c,
      cacheKey,
      etag,
      userId,
      ver,
      () => buildWeeklyPlan(db, today, userId, config.timeZone),
      'weekly',
    );
  });

  // --- Body age (scoped per user) ---

  app.get('/api/body-age', (c) => {
    const userId = c.get('userId');
    const nowSec = Math.floor(Date.now() / 1000);
    const today = formatDateInTz(nowSec, config.timeZone);
    const ver = db.getDataVersion(userId);
    const cacheKey = `bodyage:${userId}:${today}:v${ver}`;
    const etag = `W/"${bootNonce}:${cacheKey}"`;
    return cache.sendCachedJson(
      c,
      cacheKey,
      etag,
      userId,
      ver,
      () => buildBodyAge(db, today, userId, config.timeZone),
      'bodyage',
    );
  });

  // --- Optional iOS Shortcuts HRV Export Endpoint (scoped per user) ---

  app.get('/api/export/hrv', (c) => {
    const userId = c.get('userId');
    const rawDays = Number(c.req.query('days') ?? 7);
    const days = Math.min(90, Math.max(1, Math.round(Number.isFinite(rawDays) && rawDays > 0 ? rawDays : 7)));
    const nowSec = Math.floor(Date.now() / 1000);
    const endDate = formatDateInTz(nowSec, config.timeZone);
    const startDate = shiftIsoDate(endDate, -days);
    // Pad query window by ±1 calendar day so midnight-straddling overlapping rows merge cleanly
    // AND eastward-traveling users' completed morning sleep (date = endDate + 1) is not dropped.
    const sessions = dedupeStoredSleepRows(
      db.getSleepSessionsByDateRange(shiftIsoDate(startDate, -1), shiftIsoDate(endDate, 1), userId),
    );
    const samples = sessions
      .filter(
        (s) =>
          s.date >= startDate &&
          s.endTime <= nowSec + 3600 &&
          s.avgHrvMs != null &&
          Number.isFinite(s.avgHrvMs) &&
          s.avgHrvMs >= 5 &&
          s.avgHrvMs <= 300,
      )
      .map((s) => ({
        date: s.date,
        timestamp: s.hrvAnalysisTimeSec ?? s.endTime,
        isoTime: new Date((s.hrvAnalysisTimeSec ?? s.endTime) * 1000).toISOString(),
        hrvMs: s.avgHrvMs,
        minHrvMs: s.minHrvMs,
        maxHrvMs: s.maxHrvMs,
      }));
    return c.json({ unit: 'ms', count: samples.length, samples });
  });

  // --- Settings (scoped per user) ---

  app.get('/api/settings', (c) => {
    const userId = c.get('userId');
    return c.json({
      profile: db.getUserProfile(userId, config.syncIntervalMinutes),
      timeZone: config.timeZone,
      authRequired: auth.isAuthRequired(),
      sleepNeedOffer: buildSleepNeedOffer(
        db,
        formatDateInTz(Math.floor(Date.now() / 1000), config.timeZone),
        userId,
      ),
    });
  });

  app.put('/api/settings', async (c) => {
    const userId = c.get('userId');
    const parsedBody = await readJsonObject(c);
    if (!parsedBody.ok) {
      return c.json({ error: 'Invalid settings payload.' }, 400);
    }
    const updated = db.saveUserProfile(parsedBody.data, userId, config.syncIntervalMinutes);
    scheduler.updateInterval(updated.syncIntervalMinutes);
    return c.json({ ok: true, profile: updated });
  });
}
