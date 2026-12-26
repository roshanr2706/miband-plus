# How the scores are calculated

This page explains every score in MiBand Pulse, from the data the band sends to the number on screen. It lists the formulas, thresholds and weights in one place so the wiki and the UI text can be checked against the code. Each section names the file and function that implement it; if this page and the code ever disagree, the code is right and this page needs fixing.

All calculations live in `packages/core/src/analytics/`. They are pure functions: the server and the phone app load the data, and core turns it into numbers, so both always show the same result.

## Contents

- [Shared building blocks](#shared-building-blocks)
- [Max heart rate](#max-heart-rate)
- [Resting heart rate](#resting-heart-rate)
- [Strain and heart-rate zones](#strain-and-heart-rate-zones)
- [Running strain](#running-strain)
- [Sleep](#sleep)
- [Recovery](#recovery)
- [Stress](#stress)
- [Energy (calories)](#energy-calories)
- [Strength log](#strength-log)
- [Training load and strain target](#training-load-and-strain-target)
- [Cardio fitness (VO2 max and fitness age)](#cardio-fitness-vo2-max-and-fitness-age)
- [Health monitor](#health-monitor)
- [Travel and jet lag](#travel-and-jet-lag)
- [Coaching features](#coaching-features)
- [Data quality rules](#data-quality-rules)

## Shared building blocks

**Personal baselines** (`computeStats` in `recovery.ts`). Most scores compare today with the previous 60 days of the same person:

- Mean and sample standard deviation (SD) of the previous 60 days, never including today.
- With 7 or more values, the list is first Winsorized: values further than 3 robust SDs from the median are pulled in to that limit. The robust SD is `1.4826 × median absolute deviation`, the factor that makes it match the SD of normally distributed data. One fever or loose-strap night therefore cannot widen the SD for weeks and hide real fatigue.
- The SD never falls below a floor per metric (HRV 5 ms, ln HRV 0.12, resting HR 2.5 bpm, breathing 1.0 breaths/min, SpO2 0.8 %), so a very steady person's tiny night-to-night changes do not turn into big Z-scores.

**Z-scores** are `(today − baseline mean) / baseline SD`. HRV is compared in log space (ln RMSSD, the Plews and Buchheit method) because HRV is skewed; its "percent from baseline" uses the geometric mean `exp(mean(ln HRV))` so it always has the same sign as the Z-score.

**Main overnight sleep** (`getPrimaryOvernightEpisode` in `dashboardHelpers.ts`). Sessions less than 2 hours apart are joined into one episode, so a night split by a long awakening counts once. The night's main sleep is the longest episode, however short; nothing is classed as a nap. Each night belongs to the date you woke up.

## Max heart rate

`resolveEffectiveMaxHr` and `resolveEffectiveMaxHrForDate` in `strain.ts`. Used by strain, zones, stress, energy and VO2 max.

1. A max heart rate you enter in Settings (120–230 bpm) always wins.
2. Otherwise, the second-highest `maxHr` among workouts of at least 10 minutes in the 60 days up to the evaluated date, when it is higher than the age formula. The second-highest is used so one optical spike cannot set it. It may exceed the age formula by at most 25 bpm and never exceeds 220 bpm.
3. Otherwise the Tanaka (2001) formula: `208 − 0.7 × age`.

Workouts after a date never change that date's max heart rate, so past days are not rewritten by later training.

## Resting heart rate

For each date, the first available of:

1. The band's own daily resting heart rate.
2. Resting heart rate from sleep (`calculateSleepRestingHr` in `sleepRestingHr.ts`): the lowest steady 15-minute stretch of sleeping heart rate. A 15-minute window slides across the night minute by minute; it needs at least 8 minutes with a reading, and its highest and lowest minute may differ by at most 8 bpm. The result is the mean of the qualifying window with the lowest mean, rounded to whole bpm, and only kept if it is within 30–130 bpm. It is computed after each sync and stored per sleep session.
3. The night's duration-weighted average sleeping heart rate (main sleep only).

Values outside 30–130 bpm are ignored everywhere.

A date with no sleep has no resting heart rate. The lowest readings of a day spent awake are well above a sleeping resting heart rate, so using them would look like a sudden rise and would lift the 60-day baseline. Strain, stress and calories use the 60-day average on such a date. Today shows the last recorded value with its date (`lastRestingHr`).

## Strain and heart-rate zones

`calculateDailyStrain` in `strain.ts`.

**Heart-rate reserve.** `%HRR = (HR − resting HR) / (max HR − resting HR)`, clamped to 0–1.05. The reserve is never taken as less than 40 bpm. Resting HR falls back to 60 bpm when missing.

**Zones** (`hrZones.ts`): zone 1 50–60 %, zone 2 60–70 %, zone 3 70–80 %, zone 4 80–90 %, zone 5 90 % and above. Aerobic minutes are zones 2–5. The percentages are of heart-rate reserve (Karvonen; Swain and Leutholtz 1997) or, if chosen in Settings, of max heart rate. This changes zone times and aerobic minutes, never strain.

**Workout zones** use the same limits, worked out from the heart-rate samples during the workout. When samples cover less than 80 % of it (each counts for at most 2 minutes), Xiaomi's own zone times are shown instead and labelled as such; their limits are not known.

**TRIMP** (Banister 1991). For each heart-rate sample:

```
dTRIMP = minutes × weight × %HRR × a × exp(k × %HRR)
```

| Sex | a | k |
| --- | --- | --- |
| Male | 0.64 | 1.92 |
| Female | 0.86 | 1.67 |
| Other / not set | 0.75 | 1.80 |

- Only samples above 25 % HRR count. The weight ramps smoothly from 0.12 at 25 % HRR to 1.0 at 50 % HRR (`0.12 + 0.88 × t²`, where `t` goes from 0 to 1 across that range), so everyday movement adds a little without a step at the threshold.
- A sample covers the time since the previous one, up to 10 minutes. For gaps over 1 minute the midpoint heart rate is used, so one spike does not stretch across the whole gap. A gap over 15 minutes is treated as the band being off the wrist and only credits a single minute.

**Strain percent and index.** The day's TRIMP is compressed on a log scale:

```
strain % = min(100, ln(1 + TRIMP / 14) / ln(1 + ceiling / 14) × 100)
strain index (0–21) = strain % / 100 × 21
```

**Personal ceiling** (`resolveStrainCeiling`). 240 TRIMP is 100 % unless your training shows you can do more: the ceiling is your second-hardest day of logged workouts in the 90 days before, never below 240 and at most 960. The same long run is then less strain for someone who often does them. The second-hardest is used so that one event does not set it, and only logged workouts count, because a long or sleepless day does not make you fitter.

A quiet office day (about 5–10 TRIMP) lands around 10–18 %; a 45–60 minute run (about 60–120 TRIMP) lands around 56–75 %.

This is the effort of one calendar day. Training load, calories, sleep need and the weekly plan use it. The strain you see on Today, Trends, the widget and in the strain target is the running strain below.

## Running strain

`createCarryover` in `carryover.ts`. Strain does not restart at midnight. It is a running TRIMP total that effort adds to and sleep clears:

```
after a sleep:   carried = (total before sleep) × (1 − cleared)
without a sleep: carried = total so far
running strain = strain %(carried + effort since)
```

**How much a sleep clears.** `cleared = min(1, sleep / (0.9 × base need)) × quality`. Quality is 1 for a normal night. It drops by up to 0.3 when deep and REM are under half their target shares, and by up to 0.2 when efficiency is under 85 % (all of it at 75 %). One full, normal night always clears everything.

**When there was no sleep.** The total is carried only if the band was on. The app looks at heart rate from 18:00 the evening before (or your last wake-up, if later) until noon:

| What it finds | Result |
| --- | --- |
| No gap of 3 hours or more, and heart rate stayed above sleeping level | Awake: everything is carried |
| A gap of 3 hours or more, or no heart rate at all on a past day | Band off: nothing is carried |
| 3 hours or more within 5 bpm of your usual sleeping heart rate | Probably a sleep that did not sync: nothing is carried |
| Today, no readings for 3 hours or more and less than 24 hours awake | Not synced yet: nothing is carried |

- Your usual sleeping heart rate is the median of up to 7 recent nights. Without one, nothing is carried.
- Each date is worked out from the 7 days before it, so Today and Trends show the same value.
- A past day runs until bed, so effort after midnight stays with the day before.

These limits and shares are this app's own choices, not published values.

## Sleep

### Sleep need

`calculateSleepNeed` in `sleep.ts`.

```
need = base need + min(90, 0.4 × prior sleep debt) + strain extra
strain extra = min(45, (yesterday's strain % − 40) / 60 × 45), only when strain % > 40
```

If yesterday had no sleep because you were awake for 24 hours or more, prior sleep debt is your whole base need. If the band was off, it is 0.

### Sleep score (0–100)

`calculateSleepAnalysis` in `sleep.ts`. Every day with recorded sleep gets a score, however short the sleep was.

| Component | Weight | Weight with consistency |
| --- | --- | --- |
| Duration | 70 % | 60 % |
| Stages | 20 % | 20 % |
| Continuity | 10 % | 10 % |
| Consistency | — | 10 % |

The consistency weights apply when there are at least 4 recent nights to judge regularity.

- **Duration**: `(effective sleep / max(180, need))^1.85 × 100`, capped at a ratio of 1. Effective sleep is all sleep recorded that day: the main sleep plus any other sleep, counted in full.
- **Stages**: half deep and half REM, each scored against a target share of the night's staged sleep: deep 20 %, REM 23 % (adult polysomnography norms, Ohayon et al. 2004). Without stage data the duration score is used.
- **Continuity** (Ohayon et al. 2017, National Sleep Foundation): efficiency maps 75 % → 0, 85 % → 50, 95 % → 100. Points are then subtracted for time awake after 20 minutes (1 per minute, up to 20), for falling asleep in more than 30 minutes (0.5 per minute, up to 15), and for each awakening after the first (5 each, up to 15).
- **Consistency**: the sleep regularity score below.
- **Cap**: the final score never exceeds `duration ratio × 100 + 2`, so a short night cannot score well on stages alone.

**Sleep score used by Recovery** (`calculateRecoverySleepScore`): the same score with yesterday's strain left out of sleep need. Carried-over debt still counts. High strain already lowers Recovery through HRV and resting HR, so counting it again here would punish a full, good night.

### Sleep regularity (0–100)

`calculateSleepRegularity` in `sleep.ts`. Uses the last 14 main sleeps and needs at least 4.

```
spread = average of the circular SDs of bedtime and wake time (minutes)
regularity = 100 × exp(−(spread / 75)^1.5)
```

Circular SDs treat 23:50 and 00:10 as 20 minutes apart. Each night is read in the time zone it was recorded in, so travel does not look like irregular sleep. Labels: 30 minutes or less is consistent, up to 60 minutes is moderate, more is irregular. **Social jet lag** is the shift between weekend and weekday sleep midpoints.

### Other sleep values

- **Breathing rate**: normal adult range 12–20 breaths/min, also compared with the 60-day personal baseline.
- **Overnight heart-rate low point** (`calculateOvernightHrDip`): where the night's lowest 15-minute heart rate falls, as a share of the night. Early (first 50 %) is typical of a restful night; late (after 75 %) often follows late meals, alcohol or evening training.

## Recovery

`calculateRecovery` in `recovery.ts`. A score from 1 to 100 for the morning.

### Bands with HRV

| Component | Weight |
| --- | --- |
| Overnight ln HRV Z-score | 45 % |
| Resting HR Z-score (lower is better) | 30 % |
| Sleep score for Recovery | 25 % |

Each Z-score becomes a 5–100 sub-score centered on 70 at baseline:

```
z ≥ 0: 70 + 15 × z   (z capped at +2.0 → 100)
z < 0: 70 + 26 × z   (z capped at −2.5 → 5)
```

The steeper negative slope makes real illness or fatigue reach the red zone reliably.

- With fewer than 3 prior nights in a baseline, its component sits at 70 instead of swinging on a baseline that is mostly noise.
- While one baseline is established (3 or more nights) and the other is not, the unestablished one is left out of the average, so a placeholder 70 cannot dilute a real signal.
- During jet-lag adaptation, negative HRV and resting-HR Z-scores are multiplied by 0.65.
- Missing components drop out and the remaining weights are rescaled to 100 %.

### Bands without HRV

Used when there is no HRV tonight and none in the baseline, for example on a Xiaomi Smart Band 10:

| Component | Weight |
| --- | --- |
| Resting HR Z-score | 45 % |
| Sleep score for Recovery | 30 % |
| Breathing rate Z-score (lower is better; needs 3 prior nights) | 15 % |
| Heart-rate low point timing | 10 % |

Timing sub-score: 85 when the low point falls in the first 40 % of the night, then 0.75 points lower per percentage point later, down to 40.

### Final score and zone

- **SpO2 penalty**: if the overnight SpO2 average is under 94 %, subtract `min(15, (94 − SpO2) × 5)`.
- **Lost sleep**: subtract up to 45 points for sleep lost over the past weeks (see [Lost sleep](#lost-sleep)).
- **Your own rating**: add −8, −4, 0, +2 or +4 for how you say you feel (see [How you feel](#how-you-feel)).
- **What was learned from your answers**: up to 8 points either way, off until it has proved itself (see [Learning from your answers](#learning-from-your-answers)).
- **Zone**: 67 or more is green, 34–66 yellow, below 34 red. The zone is "calibrating" until a baseline has 3 nights.
- **Calibrating label**: shown until 7 nights of history.

### Lost sleep

`sleepLoss.ts`, applied by `createCarryover` in `carryover.ts`. The model follows how far behind on sleep you are, hour by hour, over the last 28 days. It has the shape and the time constants of the Unified Model of Performance [1, 2], which was fitted to tests of alertness after both skipped nights and weeks of short ones. Two numbers run from 0 (rested) towards 1:

| Part | While awake | While asleep |
| --- | --- | --- |
| Pressure (fast) | climbs towards 1, time constant 40 h | falls towards the debt level, time constant 2.11 h |
| Debt (slow) | climbs towards 1, time constant 7 days | falls towards `1 − 24 h / base need`, time constant 7 days |

- Sleeping exactly your base need every day keeps debt level. That level is also the floor, so sleeping longer clears debt but banks nothing.
- Naps count. Hours awake run from the main sleep less any later naps, so a short nap does not restart them.
- The points stop where the score would have been without that sleep (the last score run down by the hours awake, below), because a very short sleep already scores low. A nap after a night awake never costs more than that.
- A day the band was off counts as an ordinary day and leaves earlier debt in place.

```
excess = pressure on waking − rested pressure − 0.07
points off Recovery = min(45, 150 × excess)
```

What that gives with a 7.5-hour base need:

| Pattern | Points off Recovery |
| --- | --- |
| One night of 5 h, or one of 4 h | 0, or 6 (the sleep score drops as well) |
| 45 hours awake, then 9 h of sleep | 7, then 3 the next morning |
| Sleeping 10 h every other day | 9 after 4 days, 15 after 6, 28 after 14, 34 after 28: it falls, then levels out |
| Sleeping 8 h every other day | 19 after 4 days, 36 after 8, then the 45 limit |
| 6 h every night | 10 after a week, 18 after two, 21 after four |
| 4 h every night | 17 after 3 nights, 39 after a week, then the 45 limit |
| Back to 8 h a night after 14 days of every other day | 22, 16, 11, 7, 3, then 0 |

**Days without sleep.** When you wore the band and did not sleep (see [Running strain](#running-strain)), Recovery is the last scored morning, run down by the hours awake with the same 40-hour time constant:

```
recovery = last score × e ^ (−(hours awake − 16) / 40)   (no change up to 16 hours)
```

It is carried for at most 3 days after the last sleep. If the band was off, there is no score.

**What the studies found, and what is this app's own choice.**

- Short nights add up. Two weeks of 4 or 6 hours a night slowed people as much as one or two nights with no sleep, and they mostly did not notice [3].
- The loss often levels off instead of growing forever. With 5 or 7 hours a night performance fell and then held steady; with 3 hours it kept falling [4]. Modelling puts the turning point at about 4 hours of sleep per 24 [5].
- One long night helps but does not fix a run of short ones [6], and neither did three nights of 8 hours [4]. In a study that repeated two 3-hour nights and one 10-hour night, each long night restored less than the one before [7].
- Exercise suffers too, by about 7.6 % on average across 77 studies, and by about 0.4 % for each hour awake on shortened nights [8]. The review did not find that slope for fully skipped nights; using it there is this app's own choice. Endurance drops more than strength [8, 9]. After 30 hours awake people ran about 3 % less far at the same felt effort [10], and sprinted slower with less glycogen in the muscle [11].
- None of these studies used a wrist recovery score, and none tested sleeping every other day for weeks. The 0.07 allowance, the 150 points, the 45-point limit and the numbers in the table above are this app's own sizing. The two time constants of debt and pressure come from tests of alertness, not of heart rate or muscle.

References: [1] Rajdev et al. 2013, J Theor Biol. [2] Ramakrishnan et al. 2016, Sleep. [3] Van Dongen et al. 2003, Sleep. [4] Belenky et al. 2003, J Sleep Res. [5] McCauley et al. 2009, J Theor Biol. [6] Banks et al. 2010, Sleep. [7] St. Hilaire et al. 2017, Sleep. [8] Craven et al. 2022, Sports Med. [9] Front Physiol 2025, PMC11996801. [10] Oliver et al. 2009, Eur J Appl Physiol. [11] Skein et al. 2011, Med Sci Sports Exerc.

### How you feel

`sleepRatingPoints` in `sleepRating.ts`. Every day, once a night has synced or you have been awake for 24 hours, the app asks "How do you feel?". The recovery score and the day's summary stay hidden in the app until you answer or close the question, so the number does not sway the answer. The home screen widget still shows the score.

| Answer | Points on Recovery |
| --- | --- |
| Awful | −8 |
| Bad | −4 |
| OK, or no answer | 0 |
| Good | +2 |
| Great | +4 |

- The answer counts for that day. The strain target follows Recovery, so it moves too.
- On a day without sleep, Awful and Bad still lower the carried score; Good and Great do not raise it.
- Good and Great add nothing while points are being taken off for lost sleep, because people who are short of sleep mostly do not notice how much it affects them [3].
- Why ask at all: across 56 studies, how athletes said they felt followed their training load better than objective measures did (Saw et al. 2016, Br J Sports Med, PMC4789708). The point sizes are this app's own choice, kept small so the band's numbers decide most of the score.

### Learning from your answers

`recoveryTuning.ts`. Each answer stands for a score (25, 45, 65, 80, 92 from Awful to Great). The app compares it with the score before that day's answer and before anything learned, and fits two numbers over the last 90 days:

| Learned | Meaning | Limit |
| --- | --- | --- |
| Offset | the score is steadily too harsh or too kind for you | ±8 points |
| Lost-sleep factor | lost sleep hits you harder or softer | 0.7–1.3 × the points taken off |

- **Feeling good is not enough to raise the score.** A day where you feel better than the score only counts when daytime and overnight resting heart rate are no more than 1 SD above your median of the 28 days before. Daytime resting heart rate is the 20th percentile while awake. Feeling worse always counts.
- **The fit is least squares pulled towards no change**, so a few answers, or noisy ones, move it little.
- **It stays off until it has proved itself**: 21 answers, answers that rise and fall with the score (so the same answer every day teaches nothing), and at least 5 % less error than the plain score when each answer is predicted from only the ones before it. It switches off again when it stops helping.
- **A learned bonus is held back** while points are taken off for lost sleep or low SpO₂, or when resting heart rate, HRV or breathing is 1 SD worse than usual.
- **Past scores do not change.** Each day's numbers are worked out once, from earlier days only, and stored. Reset learning on the Recovery tab forgets earlier answers from the next day on.
- In a simulation of 300 people for 120 days each, people whose answers already agreed with the score had learning switched on 4 % of the time, with a mean error of 0.1 points. A score 8 points too kind was corrected to 2.4 points off. One 8 points too harsh was corrected less, to 6.9, because raising the score needs more proof.
- The limits, the scores each answer stands for and the pull towards no change are this app's own choice.

## Stress

`deriveAutonomicStressSamples`, `calculateDailyStress` and `resolveDailyStress` in `stress.ts`. The default source is calculated from heart rate; Settings can switch to the band's own stress readings.

**Excluded time.** Sleep, and logged workouts from 2 minutes before to 45 minutes after, are left out.

**Bins.** Awake heart rate is grouped into bins sized to the band's sampling rate: 15 minutes for about once a minute (3 readings needed), 30 minutes for every 5–10 minutes, 60 minutes for sparser sampling (2 readings needed).

**Unlogged exercise is skipped.** A bin is skipped when it has 3000 or more steps per hour, or when its peak heart rate reaches 50 % HRR together with 1000 or more steps per hour or a median at that level. After bins reaching 60 % HRR, the next 15 minutes are also skipped. Steps come from minute steps when they cover at least 90 % of the hour, otherwise from the hourly total.

**Score per bin.**

```
calm reference = resting HR + 0.08 × HRR
walking lift = min(12, (steps per hour − 250) / 1000 × 4.5) bpm, above 250 steps/h
score = 20 + ((25th-percentile HR − walking lift − calm reference) / HRR) × 300, clamped to 1–100
```

Neighbouring bins are lightly smoothed with weights 0.2, 0.6 and 0.2, never across gaps.

**Levels**: under 30 relaxed, 30–59 normal, 60–79 moderate, 80 and above high.

**Balance score**: `100 − 0.85 × average − min(20, 0.5 × % high + 0.2 × % moderate)`. 67 or more is restorative, 40 or more balanced, lower strained.

## Energy (calories)

`calculateBmrKcal`, `keytelKcalPerMin` and `calculateHrEnergy` in `energy.ts`.

- **Resting burn (BMR)**: Mifflin–St Jeor (1990), from height, weight, age and sex.
- **Active burn**: above the flex heart rate, Keytel et al. (2005) equation 2, which uses heart rate, weight, age and VO2 max. When no VO2 max has been calibrated, the FRIEND Registry median for your age and sex is used: male `54.4 − 0.38 × age`, female `45.8 − 0.34 × age`, other `50.1 − 0.36 × age`.
- **Flex heart rate** (Spurr et al. 1988): `max(95, resting HR + 30 % HRR)`, with a 12 bpm ramp-in so the switch is smooth.
- **Checked against steps.** Heart rate alone overestimates, because a long shift, stress, caffeine or lack of sleep raise it without exercise. As in the branched model of Brage et al. (2004), minutes above the flex heart rate use heart rate in full when you are both walking (30–60 steps a minute, ramped) and above about 50 % HRR (ramped from 40 to 60 %), half when only one is true, and movement alone when neither is. Movement is the energy of the steps, plus 1 MET for being on your feet when there are 50 or more steps in the quarter hour around it (the 2024 Compendium of Physical Activities gives 1.8 METs for light standing work and 2 for very slow walking). The step limits are this app's own choice.
- **Logged workouts and activities you confirmed** always use heart rate in full. An unlogged ride has no steps, so confirm or log it to have it counted in full.
- **Everyday walking below the flex heart rate**: credited from the remaining steps.
- **Time handling**: sleep time never counts as active, and gaps follow the same rules as strain.

## Strength log

`strength.ts`. Sessions are typed in: exercises, sets, reps, weight and one effort rating (1–10) for the whole session.

**Load.** Wrist heart rate reads too low while gripping a bar, and lifting raises it less than the work deserves, so a rated session counts for at least its session effort times its minutes (session-RPE; Foster 2001, McGuigan 2004). Effort 1–10 is read as 10–100 % HRR in the TRIMP formula above, for the whole session. This mapping is this app's own. Only the part heart rate missed is added, so nothing counts twice; zones do not change, and a session without a rating adds nothing.

**Sets per muscle** cover the last 7 days. A set counts 1 for the muscles an exercise trains and 0.5 for the ones that help (the fractional counting of Pelland et al.).

**Records** compare sets by estimated one-rep max, `weight × (1 + reps / 30)` (Epley), for up to 10 reps. Exercises without weight compare reps, and holds compare seconds.

## Training load and strain target

`calculateTrainingLoad` and `calculateTargetStrain` in `trainingLoad.ts`.

**Load.** Daily TRIMP goes into exponentially weighted averages (Williams et al. 2017) with bias correction for short histories:

- Acute: 7 days, `λ = 2 / 8`.
- Chronic: 28 days, `λ = 2 / 29`, computed over 56 days so the result has converged.
- Gaps of up to 7 days without the band pause the decay instead of counting as rest.

**Acute:chronic ratio.** `ACWR = acute / max(8, chronic)`. It is shown once there are 8 worn days, 4 of them in the last week; the status stays "calibrating" until 14 worn days.

| Status | Rule |
| --- | --- |
| Overreaching | ACWR above 1.35 and acute TRIMP of 20 or more |
| Undertraining | ACWR below 0.8, or acute TRIMP under 12 |
| Productive | ACWR 1.0 or more |
| Maintaining | Otherwise |

**Weekly aerobic minutes** are compared with the WHO goal of 150 minutes.

**Longest run** (`longRun.ts`). The suggested limit for the next run is 10 % beyond the longest of the past 30 days. A run past the limit that applied to it is pointed out for a week. In 5,205 runners, such runs came with more overuse injuries while the weekly load ratio did not predict them (Schuster Brandt Frandsen et al. 2025).

**Strain target** (percent range for today, compared with the running strain):

| Recovery | Target |
| --- | --- |
| Green, 85 or more | 55–75 % |
| Green | 50–70 % |
| Yellow | 30–50 % |
| Red | 0–25 % |
| Not scored yet | 35–55 % |

Adjustments:

- A health-monitor alert caps the target at 0–25 %.
- Overreaching lowers both ends by 10 points (the top never goes below 15 %).
- Undertraining on a green day is marked as a boost.
- Lost sleep scales the whole range by the estimated exercise capacity: `100 − 0.4 × (hours awake − 16) − 30 × excess`, never below 85 %. The 0.4 % per hour is from Craven et al. 2022, measured on shortened nights; the 30 and the 85 % limit are this app's own sizing (see [Lost sleep](#lost-sleep)).

## Cardio fitness (VO2 max and fitness age)

`evaluateWorkoutVo2Detailed` and `calculateCardioFitness` in `fitness.ts`. Only real outdoor workouts count; there is no estimate from resting heart rate alone.

**Runs.** Qualifying runs:

- 15 minutes or more, 1.5 km or more.
- 90–350 m/min.
- 55–98 % HRR.
- Cadence of 115 steps/min or more when reported.
- Flat.

```
VO2 max = 3.5 + (c × speed in m/min) / %HRR
```

Here `c = 0.200` (the ACSM running equation) at 134 m/min or faster, rising linearly to 0.220 at 90 m/min, because slow jogging costs more oxygen per metre (Hall et al. 2004).

**Brisk walks.** Qualifying walks: 15 minutes or more, 1.6 km or more, 83–125 m/min, 30–85 % HRR, flat. They use the Kline et al. (1987) Rockport 1-mile walk test equation. Walks are only used when there are no qualifying runs.

**Guards** that reject a workout:

- **Hills**: more than 30 m/km of climb (25 for walks) with at least 50 m in total (40 for walks), or a net one-way grade above 2 %.
- **Forgotten stop**: heart-rate zones covering less than 65 % of a run, or 35 % of a walk.
- **Elevation glitches**: elevation readings that are impossible are ignored rather than counted.

**Smoothing.** The latest 10 estimates are combined in date order with a clamped exponential average: `α = 0.3`, each step limited to ±2.5 mL/kg/min. The first two are averaged to start.

**Fitness age.** The age at which your VO2 max equals the FRIEND Registry median, clamped to `min(18, age)` – `max(80, age)`. The rating (poor to superior) uses the FRIEND percentile bands for your age and sex.

## Health monitor

`calculateHealthMonitor` in `healthMonitor.ts`. Each signal needs 7 baseline days before it is judged.

| Signal | Elevated | Alert |
| --- | --- | --- |
| Resting HR | Z ≥ 1.5 and +3 bpm | Z ≥ 2.0 and +4 bpm |
| ln HRV | Z ≤ −1.0 | Z ≤ −1.5 |
| Overnight SpO2 (median of 3 or more readings) | below 95 % | below 94 %, or 2.5 points under your baseline and below 95.5 % |
| Breathing rate | 20 or more, or Z ≥ 1.5 and +1.5 | 21 or more, or Z ≥ 2.0 and +2.0 |

The SpO2 signal is judged against the absolute thresholds as soon as there are 3 readings; the personal-baseline part needs 7 days.

**Status: alert.** Any one of these:

- Resting HR and HRV both at alert.
- SpO2 at alert.
- Any two alerts.
- Resting HR Z ≥ 2.5 together with two flagged signals.

**Status: watch.**

- Normally: resting HR and HRV both flagged, resting HR at alert, breathing at alert, or HRV Z ≤ −2.0.
- During jet-lag adaptation the watch rules are stricter, so the time-zone change alone does not raise it.

**Status: normal** when at least one signal could be judged; otherwise calibrating.

## Travel and jet lag

`calculateTravelStatus` in `travel.ts`. Travel is detected when the recorded UTC offset shifts by 3 hours or more from a time zone held for at least 2 days, so 1-hour DST changes and short hops are ignored.

The adaptation window is `ceil(hours / 1.2)` days eastward and `ceil(hours / 1.5)` days westward, each clamped to 2–7 days. During it, Recovery and the health monitor soften negative signals as described above.

## Coaching features

### Detected activity

`detectActivities` in `activityDetect.ts`.

- **What counts**: stretches of 10 minutes or more with per-minute heart rate at or above 50 % HRR, where dips under 3 minutes do not break a stretch.
- **What is skipped**: time during sleep or a logged workout.
- **Labels**: running from 135 steps/min on average, walking from 60, otherwise cardio such as cycling or the gym.
- **Band-confirmed**: when the band rated at least half the minutes as active.

### Short hard bursts

`calculateShortBursts` in `dailyLife.ts`. Minutes at 60 % HRR or more with at least 20 steps in that minute and the two before it, or at 130 steps/min or more, outside sleep, workouts and detected activities. Efforts of 10 minutes or more are left out as exercise. Needs per-minute steps, because heart rate alone cannot tell stairs from stress. Such bursts were linked to lower mortality in people who do not exercise (Stamatakis et al. 2022, observational), so the app shows the number and sets no goal.

### Heart rate when walking

`calculateWalkingHrTrend` in `dailyLife.ts`. The weekly median heart rate of minutes within 10 steps/min of your usual walking pace (80–129 steps/min), leaving out the first two minutes of a walk and weeks with under 10 such minutes. The change compares the last two weeks with the first two and needs four. Heat, hills, caffeine and illness move it too, so it is not part of any score.

### Bedtime planner

`planBedtime` in `bedtimePlanner.ts`.

```
time in bed = sleep need / efficiency + time to fall asleep
bedtime = wake time − time in bed, rounded to 5 minutes
```

- **Sleep need**: as above, with today's debt and strain. After a day without sleep, the debt is your whole base need.
- **Efficiency**: last night's value, clamped to 75–100 %, default 90 %.
- **Time to fall asleep**: clamped to 5–45 minutes, default 15.
- **Wake time**: an override you set, then your usual wake time, then 07:00.

### Daily summary

`buildDailySummary` in `dailySummary.ts`. A headline from Recovery, up to two reasons, and one piece of advice from the health monitor and strain target. A reason is mentioned only when it is beyond normal noise:

- HRV 10 % or more from baseline.
- Resting HR 3 bpm or more from baseline.
- Sleep debt of 60 minutes or more.
- Awake for 20 hours or more.
- A sleep score of 85 or more.

### Habit journal

`buildHabitsResponse` in `habits.ts`. Compares the morning after days with a habit to the morning after logged days without it: next-day resting HR, sleep score and recovery over the last 90 days.

- **When it shows**: after 21 logged days, with at least 4 days on each side.
- **Effect size**: Cohen's d. 0.2 or more is small, 0.5 or more moderate, 0.8 or more strong.

It shows an association in your own data, not proof of cause.

### Weekly plan

`buildWeeklyPlan` in `weeklyPlan.ts`. Monday-to-Sunday progress against three targets:

| Target | Default | Measured as |
| --- | --- | --- |
| Cardio | 150 minutes | Aerobic minutes (zones 2–5) |
| Average strain | 35 % | Average over finished days that have heart rate |
| Bedtime spread | 30 minutes | Circular SD of bedtimes over the last 7 nights, needs 3 |

The bedtime spread always uses the latest 7 nights with sleep, whichever week they fall in, so it does not restart on Monday. Nights without sleep are passed over, looking back at most 14 days. The card says how many nights it used. A finished week counts back from its Sunday.

### Notifications

`planNotifications` in `notifications.ts`, after each sync:

- **Recovery ready**: once a day.
- **How do you feel**: once a day until you answer. It replaces Recovery ready, so the score does not sway the answer.
- **Strain target reached** (running strain): once a day.
- **Warning signs** (health monitor at alert): once a day.
- **Bedtime**: a reminder at the planned bedtime.

### Body age

`buildBodyAge` in `bodyAge.ts`. A weekly estimate for the last 8 weeks, shown as an estimate for motivation and not a medical measure.

```
start = age + 0.5 × (fitness age − age)      (age when there is no fitness age)
body age = start + sum of factors, factors clamped to ±8 years in total,
           result clamped to [max(15, age − 12), age + 12]
```

| Factor | Years |
| --- | --- |
| Resting HR | (resting HR − 60) / 5, clamped to ±3 |
| Sleep regularity | (70 − regularity) / 15, clamped to ±2 |
| Steps | above 7000: −(steps − 7000) / 2000, at most −1.5; below 7000: (7000 − steps) / 2000, at most +2 |
| Cardio minutes per week (left out for a week with no heart rate) | 1 − minutes / 75, clamped to −2 – +1 |

## Data quality rules

These ranges are applied everywhere a value is read. Anything outside is treated as a sensor artifact and ignored.

| Value | Accepted range |
| --- | --- |
| Heart rate sample | 25–240 bpm for strain; 30–230 bpm for stress |
| Resting heart rate | 30–130 bpm |
| HRV (RMSSD) | 5–300 ms |
| Breathing rate | 6–40 breaths/min |
| SpO2 | 70–100 % |
| Main overnight sleep | 3 hours or more |
| Band off the wrist | a heart-rate gap over 15 minutes |

**Nothing new from the band.** After a successful sync, the app compares the sync time with the newest heart-rate reading or end of sleep. If that is 6 hours old or more, a banner says since when and asks the user to open Mi Fitness, because a band that was worn but not synced looks the same as one that was off. No value is estimated for the gap. Dismissing it covers that gap for the rest of the day. It is not shown when the band has recorded nothing in the loaded days.
