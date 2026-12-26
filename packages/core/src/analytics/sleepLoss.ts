/**
 * How far behind on sleep someone is, hour by hour, in the shape of the Unified Model of
 * Performance (Rajdev et al. 2013; Ramakrishnan et al. 2016), with its published time constants:
 *
 * - `pressure` is the fast part: it climbs with every hour awake and mostly clears in one sleep.
 * - `debt` is the slow part and the level `pressure` can fall back to: it takes about a week to
 *   build or clear, so one long night only partly fixes a run of short ones, and a steady pattern
 *   such as sleeping every other day settles at its own level instead of falling forever.
 *
 * Both run from 0 (rested) towards 1. The point and percent scales below are this app's own
 * choices, sized against the studies in docs/algorithms.md; the studies do not give them.
 */
export interface SleepLossState {
  pressure: number;
  debt: number;
}

const HOURS_AWAKE_TIME_CONSTANT = 40;
const SLEEP_TIME_CONSTANT_HOURS = 2.11;
const DEBT_TIME_CONSTANT_HOURS = 7 * 24;

/**
 * App's own choices. In the published model one unit is 18.35 lapses on a 10-minute reaction test,
 * so `FREE_LOSS` (which the sleep score already covers, about one night two and a half hours
 * short) is 1.3 lapses, a lapse beyond it costs about 8 points, and the limit is 6.8 lapses.
 */
const FREE_LOSS = 0.07;
const POINTS_PER_UNIT = 150;
const MAX_POINTS = 45;

/** Recovery starts to fall after a normal day awake. */
const AWAKE_FREE_HOURS = 16;

/**
 * Exercise performance lost per hour awake when no sleep was had at all: -0.30 % (95 % CI -0.59 to
 * 0.01, Craven et al. 2022). A small and uncertain effect.
 */
const CAPACITY_PCT_PER_HOUR_AWAKE = 0.3;
/** App's own choices, sized so weeks of short nights cost about the 7.6 % Craven et al. found. */
const CAPACITY_PCT_PER_UNIT = 30;
const CAPACITY_MIN_PCT = 85;

const approach = (from: number, to: number, hours: number, timeConstant: number) =>
  to + (from - to) * Math.exp(-hours / timeConstant);

/**
 * Debt on waking for someone who always sleeps exactly `needMin`. It is also the floor: sleeping
 * longer than that clears debt but banks no credit, since it may only mean the need is higher.
 */
function restedDebt(needMin: number): number {
  const payback = 1 - 1440 / needMin;
  const asleep = Math.exp(-needMin / 60 / DEBT_TIME_CONSTANT_HOURS);
  const awake = Math.exp(-(24 - needMin / 60) / DEBT_TIME_CONSTANT_HOURS);
  return (payback + (1 - awake - payback) * asleep) / (1 - awake * asleep);
}

/** Hours awake followed by hours asleep. Sleeping `needMin` in every 24 hours keeps debt level. */
export function stepSleepLoss(
  state: SleepLossState,
  awakeHours: number,
  asleepHours: number,
  needMin: number,
): SleepLossState {
  const payback = 1 - 1440 / needMin;
  const awakeDebt = approach(state.debt, 1, awakeHours, DEBT_TIME_CONSTANT_HOURS);
  const awakePressure = approach(state.pressure, 1, awakeHours, HOURS_AWAKE_TIME_CONSTANT);
  const debt = Math.max(
    restedDebt(needMin),
    approach(awakeDebt, payback, asleepHours, DEBT_TIME_CONSTANT_HOURS),
  );
  return { debt, pressure: approach(awakePressure, debt, asleepHours, SLEEP_TIME_CONSTANT_HOURS) };
}

/** An ordinary day: `needMin` asleep, the rest awake. */
export function stepOrdinaryDay(state: SleepLossState, needMin: number): SleepLossState {
  return stepSleepLoss(state, 24 - needMin / 60, needMin / 60, needMin);
}

/** Where someone who always sleeps exactly `needMin` stands on waking. */
export function restedState(needMin: number): SleepLossState {
  const debt = restedDebt(needMin);
  let state: SleepLossState = { debt, pressure: debt };
  for (let i = 0; i < 3; i++) state = stepOrdinaryDay(state, needMin);
  return state;
}

/** Loss on waking beyond what one short night explains, 0 when rested. */
export function excessSleepLoss(state: SleepLossState, rested: SleepLossState): number {
  return Math.max(0, state.pressure - rested.pressure - FREE_LOSS);
}

export function sleepLossPoints(excess: number): number {
  return Math.round(Math.min(MAX_POINTS, excess * POINTS_PER_UNIT));
}

/** Share of the last recovery score that is left after `awakeHours` without sleep. */
export function awakeRecoveryShare(awakeHours: number): number {
  return Math.exp(-Math.max(0, awakeHours - AWAKE_FREE_HOURS) / HOURS_AWAKE_TIME_CONSTANT);
}

/** Estimated exercise performance, as a percent of what this person manages when rested. */
export function exerciseCapacityPct(excess: number, awakeHours: number | null): number {
  const awake = Math.max(0, (awakeHours ?? 0) - AWAKE_FREE_HOURS) * CAPACITY_PCT_PER_HOUR_AWAKE;
  return Math.round(Math.max(CAPACITY_MIN_PCT, 100 - awake - excess * CAPACITY_PCT_PER_UNIT));
}
