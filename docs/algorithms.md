# How the scores are calculated

This page explains every score in MiBand Pulse, from the data the band sends to the number on screen. It lists the formulas, thresholds and weights in one place so the wiki and the UI text can be checked against the code. Each section names the file and function that implement it; if this page and the code ever disagree, the code is right and this page needs fixing.

All calculations live in `packages/core/src/analytics/`. They are pure functions: the server and the phone app load the data, and core turns it into numbers, so both always show the same result.

## Where the numbers come from

There is no agreed formula for a recovery score. Most wearable makers don't publish their weights, and there is little independent testing of these scores (review of 14 by Doherty et al. 2025, [doi 10.1515/teb-2025-0001](https://doi.org/10.1515/teb-2025-0001)). We found no study that gives weights to use. So the scores here mix two kinds of numbers, and each section says which is which.

**Parts with studies behind them:**

- The formulas for training load (Banister), max heart rate (Tanaka), resting burn (Mifflin–St Jeor), calories from heart rate (Keytel) and VO2 max (ACSM and Rockport), and the fitness age table (FRIEND).
- Which signals to watch, and in which direction: resting HR up, HRV down, breathing up, short or irregular sleep.
- The guideline sleep need for your age, the shape of the lost-sleep model and its time constants.
- The WHO goal of 150 cardio minutes a week, where a hard minute counts as two.

**Choices made for this app:**

- How much each part weighs in Recovery and in the sleep score, and how a reading becomes points.
- The colour limits, the strain scale and target ranges, the stress formula, and most minimum day counts, caps and rounding.

Nothing here was fitted on real users of this app. The choices were checked against published figures and on made-up people, not against how real users recovered. Treat the scores as a guide to your own ups and downs, not as a measurement to compare with someone else's.

## Contents

- [Where the numbers come from](#where-the-numbers-come-from)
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
- The SD never falls below a floor per metric (HRV 5 ms, ln HRV 0.12, resting and sleeping HR 2.5 bpm, breathing 0.7 breaths/min in Recovery and 1.0 in the health monitor), so a very steady person's tiny night-to-night changes do not turn into big Z-scores.

The 60 days follow Quer et al. 2021. The 3 robust SDs, the 7 values and the floors are this app's own choice.

**Z-scores** are `(today − baseline mean) / baseline SD`. HRV is compared in log space (ln RMSSD, the Plews and Buchheit method) because HRV is skewed; its "percent from baseline" uses the geometric mean `exp(mean(ln HRV))` so it always has the same sign as the Z-score.

**Main overnight sleep** (`getPrimaryOvernightEpisode` in `dashboardHelpers.ts`). Sessions up to 2 hours apart are joined into one episode, with 2 hours of gaps in all, so a night split by a long awakening counts once. A sleep under 90 minutes is not joined to one of 6 hours or more when they are over 1 hour apart, because that is a separate nap. The night's main sleep is the longest episode, however short; nothing is classed as a nap. Each night belongs to the date you woke up. These limits are this app's own choice.

## Max heart rate

`resolveEffectiveMaxHr` and `resolveEffectiveMaxHrForDate` in `strain.ts`. Used by strain, zones, stress, energy and VO2 max.

1. A max heart rate you enter in Settings (120–230 bpm) always wins.
2. Otherwise, the second-highest `maxHr` among workouts of at least 10 minutes in the 365 days up to the evaluated date, when it is higher than the age formula. A year is safe because max heart rate only falls about 0.7 bpm a year (Tanaka 2001), and it keeps two easy months from changing every score. The second-highest is used so one optical spike cannot set it. It may exceed the age formula by at most 25 bpm and never exceeds 220 bpm.
3. Otherwise the Tanaka (2001) formula: `208 − 0.7 × age`.

The formula is published. The 10 minutes, the 365 days, the second-highest value and the limits of 25 and 220 bpm are this app's own choice.

Workouts after a date never change that date's max heart rate, so past days are not rewritten by later training.

## Resting heart rate

For each date, the first available of:

1. The band's own daily resting heart rate.
2. Resting heart rate from sleep (`calculateSleepRestingHr` in `sleepRestingHr.ts`): the lowest steady 15-minute stretch of sleeping heart rate. A 15-minute window slides across the night minute by minute; it needs at least 8 minutes with a reading, and its highest and lowest minute may differ by at most 8 bpm. The result is the mean of the qualifying window with the lowest mean, rounded to whole bpm, and only kept if it is within 30–130 bpm. It is computed after each sync and stored per sleep session.
3. The night's duration-weighted average sleeping heart rate (main sleep only).

Values outside 30–130 bpm are ignored everywhere. The 15-minute stretch, its 8 readings and the 8 bpm are this app's own choice.

The three run at different levels for the same person, so each value keeps its source. Recovery and the health monitor compare a night only with nights from its own source. Strain, stress, calories and fitness use all of them.

A date with no sleep has no resting heart rate. The lowest readings of a day spent awake are well above a sleeping resting heart rate, so using them would look like a sudden rise and would lift the 60-day baseline. Strain, stress and calories use the 60-day average on such a date. Today shows the last recorded value with its date (`lastRestingHr`).

## Strain and heart-rate zones

`calculateDailyStrain` in `strain.ts`.

**Heart-rate reserve.** `%HRR = (HR − resting HR) / (max HR − resting HR)`, clamped to 0–1.05. The reserve is never taken as less than 40 bpm. Resting HR falls back to 60 bpm when missing.

**Zones** (`hrZones.ts`): zone 1 50–60 %, zone 2 60–70 %, zone 3 70–80 %, zone 4 80–90 %, zone 5 90 % and above. The percentages are of heart-rate reserve (Swain and Leutholtz 1997 support it as a measure of effort) or, if chosen in Settings, of max heart rate. The cut points are this app's own choice. The setting changes zone times, never strain or cardio minutes.

**Workout zones** use the same limits, worked out from the heart-rate samples during the workout. When samples cover less than 80 % of it (each counts for at most 2 minutes), Xiaomi's own zone times are shown instead and labelled as such; their limits are not known.

**Cardio minutes** (`whoCardioMinutes`): minutes at 40–59 % HRR + 2 × minutes at 60 % HRR and up. ACSM calls 40–59 % HRR moderate and 60 % and up vigorous, and the WHO (2020) counts one vigorous minute as two moderate ones.

**TRIMP** (Banister 1991). For each heart-rate sample:

```
dTRIMP = minutes × weight × %HRR × a × exp(k × %HRR)
```

| Sex | a | k |
| --- | --- | --- |
| Male | 0.64 | 1.92 |
| Female | 0.86 | 1.67 |
| Other / not set | 0.75 | 1.80 |

The values for men and women are the published ones. The row between them is this app's own choice, about halfway.

- Only effort above 30 % HRR counts, with a weight of `0.12 + 0.88 × t²` where `t` goes from 0 at 30 % HRR to 1 at 40 %, and full weight above that. The 30 % floor and a lower weight below 40 % follow Google's Cardio Load paper (2025), which also scores wrist heart rate all day; 40 % is where moderate effort starts (ACSM). The 0.12 and the square are this app's own choice. Sitting usually stays under 30 % HRR, so a desk day adds little or nothing.
- A sample covers the time since the previous one, up to 10 minutes. For gaps over 1 minute the midpoint heart rate is used, so one spike does not stretch across the whole gap. A gap over 15 minutes is treated as the band being off the wrist and only credits a single minute. The 10 and 15 minutes are this app's own choice.

**Strain percent and index.** The day's TRIMP is compressed on a log scale:

```
strain % = min(100, ln(1 + TRIMP / 14) / ln(1 + ceiling / 14) × 100)
strain index (0–21) = strain % / 100 × 21
```

**Personal ceiling** (`resolveStrainCeiling`). 240 TRIMP is 100 % unless your training shows you can do more: the ceiling is your second-hardest day of logged workouts in the 90 days before, never below 240 and at most 960. The same long run is then less strain for someone who often does them. The second-hardest is used so that one event does not set it, and only logged workouts count, because a long or sleepless day does not make you fitter.

On the ordinary ceiling an hour's brisk walk at 45 % HRR (about 40 TRIMP) lands around 47 %; a 45–60 minute run (about 60–120 TRIMP) lands around 57–78 %. The log curve, 14 and 240 are this app's own choice.

**Worn day** (`wornLoadDays`): 10 hours or more of heart rate, where a gap adds 15 minutes at most, or a TRIMP of at least half your chronic load so far (30 before there is one) and at least 15. A band worn only for workouts therefore still builds a training load, light sessions included. On other days the load is unknown, not 0. Ten hours is the usual rule in studies with movement sensors (CDC review, 2012); the TRIMP rule and its two limits are this app's own choice.

This is the effort of one calendar day. Training load, calories, sleep need and the weekly plan use it. The strain you see on Today, Trends, the widget and in the strain target is the running strain below.

## Running strain

`createCarryover` in `carryover.ts`. Strain does not restart at midnight. It is a running TRIMP total that effort adds to and sleep clears:

```
after a sleep:   carried = total before sleep − cleared × min(total before sleep, ceiling)
without a sleep: carried = total so far
running strain = strain %(carried + effort since)
```

**How much a sleep clears.** `cleared = min(1, sleep / (0.9 × base need)) × quality`, where 0.9 × base need is never taken as less than 3 hours. Quality is 1 for a normal night. It drops by up to 0.3 when deep and REM are under half their target shares (16 % and 21 %, the same as in the sleep score), and by up to 0.2 when efficiency is under 85 % (all of it at 75 %). A full, normal night clears up to your ceiling, the load that scores 100 % for you, so every ordinary day is gone by morning. What is above that, as after a marathon, stays for the next night. Measurements in runners support the direction (Hynynen 2010: the night after a marathon looked far less recovered than after moderate exercise; Stanley 2013: hard sessions need more than a day). The size of one night is this app's own choice.

**When there was no sleep.** The total is carried only if the band was on. The app looks at heart rate from 18:00 the evening before (or your last wake-up, if later) until noon:

| What it finds | Result |
| --- | --- |
| No gap of 3 hours or more, and heart rate stayed above sleeping level | Awake: everything is carried |
| A gap of 3 hours or more, or no heart rate at all on a past day | Band off: nothing is carried |
| 3 hours or more within 5 bpm of your usual sleeping heart rate | Probably a sleep that did not sync: nothing is carried |
| Today, no readings for 3 hours or more and less than 24 hours awake | Not synced yet: nothing is carried |

- Your usual sleeping heart rate is the median of up to 7 nights in the last 14 days. Without one, nothing is carried.
- Each date is worked out from the 7 days before it, so Today and Trends show the same value.
- A past day runs until bed, so effort after midnight stays with the day before.

These limits and shares are this app's own choices, not published values.

## Sleep

### Sleep need

`calculateSleepNeed` in `sleep.ts`.

```
need = base need + min(90, 0.4 × prior sleep debt) + strain extra
strain extra = min(20, (yesterday's strain % − 40) / 60 × 20), only when strain % > 40
```

- **Base need** is your sleep goal in Settings. Until you choose one, it is the middle of the range the National Sleep Foundation's expert panel recommends for your age: 10 h up to age 13, 9 h for 14–17, 8 h for 18–64 and 7.5 h from 65. In adults under 40 this agrees with lab estimates of 8.2 h (Van Dongen et al. 2003, 48 people) and 8.4 h (Kitamura et al. 2016, 15 people). No lab study used here covers ages 40 to 59. A goal you saved is never changed.
- **A goal from your own sleep** (`sleepNeedOffer.ts`): Settings offers a higher goal when the 75th percentile of your daily sleep over the last 90 days is at least 15 minutes above your goal. It needs 30 days, is rounded to 15 minutes and stays within the range for your age; if that leaves less than 15 minutes above your goal, nothing is offered. A lower goal is never offered, because people who sleep too little mostly do not notice (Van Dongen et al. 2003). Days after a skipped night are left out: that long sleep shows what was owed, not what is needed (Kitamura et al. 2016). The 75th percentile and the month of nights follow a study of 462 adults wearing rings, read only as a [press release](https://www.eurekalert.org/news-releases/1146599) and abstract. It is a reference point, not a measure of need. The 90 days and the 15 minutes are this app's own choices.
- **The guideline for your age**: when a goal you saved is 30 minutes or more below the default for your age and there is no goal from your own sleep to offer, Settings shows that default in one line with a button to use it. Nothing changes until you tap it. The 30 minutes are this app's own choice.
- **Debt share**: 0.4 and the 90-minute cap are this app's own choices.
- **Strain extra**: no study found shows that a hard day raises sleep need by much. Elite athletes said they need 8.3 h, about 18 minutes above the adult midpoint (Sargent et al. 2021), and training load did not change how long athletes slept. The 20-minute cap follows from that. The 40 % start is this app's own choice.

If yesterday had no sleep because you were awake for 24 hours or more, prior sleep debt is your whole base need. If the band was off, it is 0.

### Sleep score (0–100)

`calculateSleepAnalysis` in `sleep.ts`. Every day with recorded sleep gets a score, however short the sleep was.

| Component | Weight | Weight with consistency |
| --- | --- | --- |
| Duration | 80 % | 60 % |
| Stages | 10 % | 10 % |
| Continuity | 10 % | 10 % |
| Consistency | — | 20 % |

The consistency weights apply once 8 of the last 14 days have a main sleep to judge regularity by.

No study gives weights for a nightly score, so the sizes are this app's own choice. The order follows the evidence. Bands measure total sleep and its timing best. Stages are weak: against a sleep lab, a Mi Band 5 found 33 % of true deep sleep and 19 % of true REM (PMC10238963, 45 adults; no such test of a newer Xiaomi band was found). In about 61,000 people, regular sleep went with lower mortality even more clearly than long sleep did (Windred et al. 2024).

- **Duration**: `(effective sleep / max(180, need))^1.85 × 100`, capped at a ratio of 1. Effective sleep is all sleep recorded that day: the main sleep plus any other sleep, counted in full.
- **Stages**: half deep and half REM, each scored against a target share of the night's staged sleep: deep 16 %, REM 21 %, where the "good" range for adults starts (Ohayon et al. 2017). The targets do not change with age, because studies disagree on whether stages do. Without stage data the duration score is used.
- **Continuity**: efficiency maps 75 % → 0, 85 % → 50, 95 % → 100. Points are then subtracted for time awake after 20 minutes (1 per minute, up to 20), for falling asleep in more than 30 minutes (0.5 per minute, up to 15), and for each long awakening after the first (5 each, up to 15). A long awakening lasts more than 5 minutes; from age 65, two are free. The 20 minutes, 30 minutes, 5 minutes and the extra awakening at 65 are from the National Sleep Foundation panel (Ohayon et al. 2017). The points and the efficiency line are this app's own choices. The panel calls 85 % good and 74 % poor, but a Mi Band 5 read about 6 points too high, so the line is centred on 85 %. The awakenings shown on the card count every wake of a minute or more.
- **Consistency**: the sleep regularity score below.
- **Cap**: the final score never exceeds `duration ratio × 100 + 2`, so a short night cannot score well on stages alone.

**Sleep score used by Recovery** (`calculateRecoverySleepScore`): the same score, consistency included, with yesterday's strain left out of sleep need. The two differ only after a day above 40 % strain. Carried-over debt still counts. High strain already lowers Recovery through HRV and resting HR, so counting it again here would punish a full, good night.

### Sleep regularity (0–100)

`calculateSleepRegularity` in `sleep.ts`. Uses the main sleeps of the last 14 days. It is shown from 4 nights, marked as an early estimate, and counts toward the sleep score from 8, because a spread over 7 days or fewer looks more regular than it is (Fischer et al. 2021, PMC8503839). A main sleep under 3 hours is left out: on a day without a proper sleep the longest one can be a nap, and its clock time is not a bedtime. Some people sleep in two near-equal parts, and which one is longer changes from day to day. So the first sleep of the day that is at least 3 hours, and at least 75 % as long as the longest, is the one whose times count (`getScheduleEpisodes` in `dashboardHelpers.ts`). The weekly bedtime goal and body age read bedtimes the same way. Sleep duration and stages still use the longest sleep. The 3 hours, the 75 % and the 4 nights are this app's own choices.

```
spread = average of the circular SDs of bedtime and wake time (minutes)
regularity = 100 × exp(−(spread / 75)^1.5)
```

Circular SDs treat 23:50 and 00:10 as 20 minutes apart. Each night is read in the time zone it was recorded in, so travel does not look like irregular sleep. Labels: 30 minutes or less is consistent, up to 60 minutes is moderate, more is irregular. A study of 1,992 adults used the same limits for bedtime (PMC7237955); in it only a spread over 90 minutes was clearly linked to heart disease. The curve itself is this app's own choice. **Social jet lag** is the shift between weekend and weekday sleep midpoints.

### Other sleep values

- **Breathing rate** (`checkBreathRate` in `breathing.ts`): compared with your own usual once 7 earlier nights have one; "watch" and "high" use the same limits as the [health monitor](#health-monitor). Under 10 breaths/min is "low" when it is also at least 1.5 under your usual. Until 7 nights, 10, 20 and 21 are the limits for everyone. A breath quality score from the band under 70 also shows as "watch" (app's own choice).
- **Overnight heart-rate low point** (`calculateOvernightHrDip`): where the night's lowest 15-minute heart rate falls, as a share of the night. Shown as a plain fact and in no score.

## Recovery

`calculateRecovery` in `recovery.ts`. A score from 1 to 100 for the morning.

### Bands with HRV

| Component | Weight |
| --- | --- |
| Overnight ln HRV Z-score | 37.5 % |
| Resting HR Z-score (lower is better) | 37.5 % |
| Sleep score for Recovery | 25 % |

Each Z-score becomes a 5–100 sub-score centered on 70 at baseline:

```
z ≥ 0: 70 + 15 × z   (z capped at +2.0 → 100)
z < 0: 70 + 26 × z   (z capped at −2.5 → 5)
```

The steeper negative slope makes real illness or fatigue reach the red zone reliably. The mapping is this app's own choice.

- **Baseline**: the 60 nights before, never the night itself (Quer et al. 2021 used up to 60 days). A component counts once its baseline has 7 nights. For over 80 % of people a usual resting HR was settled after seven nights (Alavi et al. 2022, PMC8799466).
- **Resting HR**: compared only with nights whose value came from the same [source](#resting-heart-rate). The band's own value and the average over the night can differ by 10 bpm for the same person, and mixing them looked like a jump. Until there are 7 nights from tonight's source, the average sleeping HR is compared with its own earlier nights instead, so a sick night still shows on one odd night or in the first week with another band. The app stores no name of the band with its readings, so a new band that measures the same way but reads higher or lower still looks like a change in you for some weeks.
- During jet-lag adaptation, HRV and resting-HR Z-scores that count against you are multiplied by 0.65.
- Missing components drop out and the remaining weights are rescaled to 100 %. `calculateRecovery` returns the share each one got.
- **Why these weights**: they are the app's own choice. Most makers don't publish theirs (Doherty et al. 2025), and we found no study that gives any. HRV and resting HR count the same because studies disagree on which one says more: resting HR for illness and alcohol (Altini and Plews 2021, PMC8659706) and training overload (Nuuttila et al. 2024, PMC11541970), HRV for how people say they feel (Flatt et al. 2018, PMC6162498).

### Bands without HRV

Used when there is no HRV tonight and none in the baseline, for example on a Xiaomi Smart Band 10:

| Component | Weight |
| --- | --- |
| Resting HR Z-score (lower is better) | 30 % |
| Average sleeping HR Z-score (lower is better) | 25 % |
| Sleep score for Recovery | 30 % |
| Breathing rate Z-score (lower is better) | 15 % |

- **Average sleeping HR** is the mean over the main sleep, against your own 60 nights. After training overload it rose along with slower running times (Nuuttila et al. 2024), and it rose by 1.4 to 8.7 bpm with low to high alcohol intake (Pietilä et al. 2018, PMC5878366). It shares the heart part of the score with resting HR; the split is this app's own choice.
- **Breathing rate** uses an SD of at least 0.7 breaths/min: people's nights differ by 0.51 ± 0.20 (Miller et al. 2020, PMC7728254).
- The time of the heart-rate low point used to count for 10 %. It was removed: no study was found that ties it to recovery, and in over 25,000 nights it hardly followed heart rate level (Fudolig et al. 2024).

### Final score and zone

- **SpO2 penalty**: see [Usual SpO2](#usual-spo2).
- **Lost sleep**: subtract up to 45 points for sleep lost over the past weeks (see [Lost sleep](#lost-sleep)).
- **Your own rating**: add −8, −4, 0, +2 or +4 for how you say you feel (see [How you feel](#how-you-feel)).
- **What was learned from your answers**: up to 8 points either way, off until it has proved itself (see [Learning from your answers](#learning-from-your-answers)).
- **Zone**: 67 or more is green, 34–66 yellow, below 34 red. The cut-offs split the scale in thirds and are this app's own choice.
- **Calibrating**: until one baseline has 7 nights there is nothing to compare with, so there is no score and Recovery reads "calibrating". The same goes for a later night whose heart readings have nothing to be compared with; the sleep score never stands in for them. The label stays until the baselines in use have 14 nights (this app's own choice).
- **A band that has never given heart data in sleep**: Recovery is the sleep score alone, less the points for SpO2 and lost sleep.

### 7-day HRV status

`calculateHrvStatus` in `recovery.ts`, shown in Trends. It is not part of Recovery. It compares the average ln HRV of the last 7 nights with the 60 nights before, in SDs (never less than 0.12):

| Status | 7-night average |
| --- | --- |
| Low | more than 1.0 SD under your usual |
| Slightly low | 0.5 to 1.0 SD under |
| Balanced | from 0.5 SD under to 1.0 SD over |
| Elevated | more than 1.0 SD over |

It needs 3 nights in the last 7 and 14 in the 60 before. A 7-day average of ln HRV, with half an SD as the smallest change worth noticing, is the method of Plews, Laursen and Buchheit. The other two limits and the night counts are this app's own choice.

### Usual SpO2

`spo2.ts`, used by Recovery and the health monitor. A night's value is the median of 3 or more readings during the main sleep. **Usual** is the median of those values over the previous 60 days, once there are 14 nights.

```
usual known, tonight under 94 %:  points off = min(15, max(0, 5 × (usual − 2 − tonight)))
usual not known yet:              points off = min(15, max(0, 5 × (90 − tonight)))
```

- Why not one cut-off for everyone: the average night in 33,080 watch users was 95.4 ± 1.5 % (https://www.nature.com/articles/s41746-023-00851-6), readings run lower with age (95.1 ± 2.0 over 60, https://pubmed.ncbi.nlm.nih.gov/8989066/) and at altitude (86.9 % at 2,761 m, PMC8035920), and wrist sensors can be 2 to 4 points off (PMC10674783). Someone who always sleeps at 92 % loses nothing; someone who usually sleeps at 96 % still loses 5 points at 93 %.
- **A new level**: when at least 6 of the last 7 measured nights (tonight left out) are more than 2 points under the usual of the nights before them, and the median of the 7 is 90 % or more, that median becomes the usual at once. People settle at altitude over one to two weeks, and another band can read a few points lower. A new level under 90 % is not taken over this way and stays flagged as a drop. The 6 of 7 nights are this app's own choice; one odd night does not undo it.
- The 14 nights, the 2 points of slack, 5 points per % and the limit of 15 are this app's own choice. No study links wrist SpO2 to next-day recovery, and no accuracy study was found for Xiaomi bands.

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

What that gives with an 8-hour base need:

| Pattern | Points off Recovery |
| --- | --- |
| One night of 5 h, or one of 4 h | 0 (the sleep score already drops) |
| 45 hours awake, then two nights of 9 h | 9, then 4 |
| Sleeping 10 h every other day | 12 after 4 days, 19 after 6, 34 after 14, 40 after 28: it falls, then levels out |
| Sleeping 8 h every other day | 22 after 4 days, 40 after 8, then the 45 limit |
| 7 h every night | 2 after a week, 7 after two, 9 after four |
| 6 h every night | 16 after a week, 24 after two, 29 after four |
| 4 h every night | 20 after 3 nights, 41 after a week, then the 45 limit |
| Back to 8 h a night after 14 days of 10 h every other day | 29, 23, 19, 15, 12, 9, 6, 4, 2, then 0 |

In the published model one unit is 18.35 missed responses (lapses) on a 10-minute reaction test. So 0.07 is 1.3 lapses, each lapse beyond that costs about 8 points, and the limit is reached at 6.8.

**Days without sleep.** When you wore the band and did not sleep (see [Running strain](#running-strain)), Recovery is the last scored morning, run down by the hours awake with the same 40-hour time constant:

```
recovery = last score × e ^ (−(hours awake − 16) / 40)   (no change up to 16 hours)
```

Points added that morning by your answer or by learning shrink by every point lost this way. It is carried for at most 3 days after the last sleep. If the band was off, there is no score.

**What the studies found, and what is this app's own choice.**

- Short nights add up. Two weeks of 4 or 6 hours a night slowed people as much as one or two nights with no sleep, and they mostly did not notice [3].
- The loss often levels off instead of growing forever. With 5 or 7 hours a night performance fell and then held steady; with 3 hours it kept falling [4]. Modelling puts the turning point at about 4 hours of sleep per 24 [5].
- One long night helps but does not fix a run of short ones [6], and neither did three nights of 8 hours [4]. In a study that repeated two 3-hour nights and one 10-hour night, each long night restored less than the one before [7].
- Exercise suffers too, by about 7.6 % on average across 77 studies, and by about 0.3 % for each hour awake in a night without sleep [8, PMC9584849]. That slope is small and uncertain (−0.30 %, 95 % CI −0.59 to 0.01). Endurance drops more than strength [8, 9]. After 30 hours awake people ran about 3 % less far at the same felt effort [10], and sprinted slower with less glycogen in the muscle [11].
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
- Good and Great shrink by every point taken off for lost sleep, down to nothing, because people who are short of sleep mostly do not notice how much it affects them [3].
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
- **A learned bonus is held back** while points are taken off for low SpO₂, or when resting heart rate, sleeping heart rate, HRV or breathing is 1 SD worse than usual. Points taken off for lost sleep shrink it one for one, so a longer nap does not suddenly score lower.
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

**Balance score**: `100 − 0.85 × average − min(20, 0.5 × % high + 0.2 × % moderate)`. 67 or more is restorative, 40 or more balanced, lower strained. It restates the average and the time spent high.

**What it can and cannot say.** The score shows how high heart rate runs while you are not exercising. Coffee, heat, illness, standing and excitement raise it as well. In 730 students a watch's stress score hardly followed how stressed they said they were (Siepe and Fried 2025), and in 657 workers HRV from a watch explained about 1 % of it (PMC9389384). Every number in the formula is this app's own choice, and two people's scores cannot be compared.

**Stress and next-night HRV** (`calculateStressHrvCorrelation`): days split at a stress of 45, or at your own median when too few fall on one side. It needs 21 days with an HRV reading the night after, 7 on each side, and average stress at least 6 points apart between the two sides. It says "lower" or "higher" only when the gap in mean ln HRV is more than 2 standard errors. Otherwise it says there is no clear difference. The 7 and the 6 points are this app's own choice; the 21 matches the habit journal.

## Energy (calories)

`calculateBmrKcal`, `keytelKcalPerMin`, `calculateHrEnergy` and `totalBurnKcal` in `energy.ts`.

- **Resting burn (BMR)**: Mifflin–St Jeor (1990), from height, weight, age and sex.
- **Where active burn comes from**: heart rate, when your weight is set and there are at least 2 hours of readings while awake. With 30 minutes to 2 hours, heart rate is used only if it gives at least as much as the band's own calories. Otherwise the band's own calories are shown. These limits are this app's own choice.
- **Active burn**: above the flex heart rate, Keytel et al. (2005) equation 2, which uses heart rate, weight, age and VO2 max. When no VO2 max has been calibrated, or only a rough one from walks under 30, the FRIEND median for your age and sex is used (see [Cardio fitness](#cardio-fitness-vo2-max-and-fitness-age)). The equation comes from people aged 18 to 45 who exercise regularly, so it is less certain for others.
- **Flex heart rate**: `max(95, resting HR + 30 % HRR)`, with a 12 bpm ramp-in so the switch is smooth. The flex heart rate method is published (Spurr et al. 1988; Ceesay et al. 1989), but there each person's value is measured in a laboratory. The 95, the 30 % and the 12 are this app's own choices.
- **Checked against steps.** Heart rate alone overestimates, because a long shift, stress, caffeine or lack of sleep raise it without exercise. As in the branched model of Brage et al. (2004), minutes above the flex heart rate use heart rate in full when you are both walking (30–60 steps a minute, ramped) and above about 50 % HRR (ramped from 40 to 60 %), half when only one is true, and movement alone when neither is. Movement is the energy of the steps, plus 1 MET for being on your feet when there are 50 or more steps in the quarter hour around it (the 2024 Compendium of Physical Activities gives 1.8 METs for light standing work and 2 for very slow walking). The step limits are this app's own choice.
- **Logged workouts and activities you confirmed** always use heart rate in full. An unlogged ride has no steps, so confirm or log it to have it counted in full.
- **Everyday walking below the flex heart rate**: credited from the remaining steps, at 0.032 kcal per step at 70 kg, scaled by weight (app's own choice, inside the range of published walking costs).
- **A workout without heart rate** adds its own calories, and its steps are left out of everyday walking.
- **Total burn**: `(resting + active) / 0.9`. Digesting food takes about 10 % of a day's energy, range 5 to 15 % (Westerterp 2004). Resting and active burn are shown without it.
- **Time handling**: sleep time never counts as active, and gaps follow the same rules as strain.

## Strength log

`strength.ts`. Sessions are typed in: exercises, sets, reps, weight and one effort rating (1–10) for the whole session.

**Load.** Wrist heart rate reads too low while gripping a bar, and lifting raises it less than the work deserves, so a rated session counts for at least its session effort times its minutes (session-RPE; Foster 2001, McGuigan 2004). The load is effort × minutes, so it rises evenly with effort. A minute at effort 5.5 counts as a minute at 50 % HRR in the TRIMP formula above, because ACSM puts moderate exercise at 5–6 out of 10 and at 40–59 % HRR. Using that to join the two scales is this app's own choice; no study was found that converts one into the other for lifting. For a man with the lowest ceiling, 45 minutes at effort 8 is 55 % strain and 75 minutes 71 %. Only the part heart rate missed is added, so nothing counts twice; zones do not change, and a session without a rating adds nothing.

**Sets per muscle** cover the last 7 days. A set counts 1 for the muscles an exercise trains and 0.5 for the ones that help (the fractional counting of Pelland et al.).

**Records** compare sets by estimated one-rep max, `weight × (1 + reps / 30)` (Epley), for up to 10 reps. Exercises without weight compare reps, and holds compare seconds.

## Training load and strain target

`calculateTrainingLoad` and `calculateTargetStrain` in `trainingLoad.ts`.

**Load.** Daily TRIMP goes into exponentially weighted averages (Williams et al. 2017) with bias correction for short histories:

- Acute: 7 days, `λ = 2 / 8`.
- Chronic: 28 days, `λ = 2 / 29`, computed over 56 days so the result has converged.
- Days that were not [worn days](#strain-and-heart-rate-zones) are left out, however long the gap, instead of counting as rest. Coming back to normal training after weeks without the band therefore does not look like a sudden rise.

**Acute:chronic ratio.** `ACWR = acute / max(8, chronic)`. It is shown once there are 8 worn days, 4 of them in the last week; the status stays "calibrating" until 14 worn days.

| Status | Rule |
| --- | --- |
| Overreaching | ACWR above 1.35 and acute TRIMP of 20 or more |
| Undertraining | ACWR below 0.8, or acute TRIMP under 12 |
| Productive | ACWR 1.0 or more |
| Maintaining | Otherwise |

The app shows overreaching as "Rising fast". Polar uses about the same limits (0.8, 1.0 and 1.3). The 1.35, the TRIMP limits, the 8 in the ratio and the day counts are this app's own choice. The ratio says how fast your load is changing. It does not predict injuries: a review of that idea concluded it should be dropped (Impellizzeri et al. 2020, PMC7534938).

**Weekly cardio minutes** (see [Strain and heart-rate zones](#strain-and-heart-rate-zones)) in the last 7 days are compared with the WHO goal for adults of 150 moderate-equivalent minutes.

**Longest run** (`longRun.ts`). The suggested limit for the next run is 10 % beyond the longest of the past 30 days. A run past the limit that applied to it is pointed out for a week. In 5,205 runners, such runs came with more overuse injuries while the weekly load ratio did not predict them (Schuster Brandt Frandsen et al. 2025).

**Strain target** (percent range for today, compared with the running strain):

| Recovery | Target |
| --- | --- |
| Green, 85 or more | 55–75 % |
| Green | 50–70 % |
| Yellow | 30–50 % |
| Red | 0–25 % |
| Not scored yet | 35–55 % |

These ranges and the adjustments below are this app's own choice, except where a study is named.

Adjustments:

- A health-monitor alert caps the target at 0–25 %.
- Overreaching lowers both ends by 10 points (the top never goes below 15 %). A red day already has the lowest range and stays as it is.
- Undertraining on a green day is marked as a boost.
- Lost sleep scales the whole range by the estimated exercise capacity: `100 − 0.3 × (hours awake − 16) − 30 × excess`, never below 85 %. The 0.3 % per hour is from Craven et al. 2022; the 30 and the 85 % limit are this app's own sizing (see [Lost sleep](#lost-sleep)).

## Cardio fitness (VO2 max and fitness age)

`evaluateWorkoutVo2Detailed` and `calculateCardioFitness` in `fitness.ts`. Only real outdoor workouts from the last 60 days count; there is no estimate from resting heart rate alone.

**Runs.** Qualifying runs:

- 15 minutes or more, 1.5 km or more.
- 90–350 m/min.
- 55–98 % HRR.
- Cadence of 115 steps/min or more when reported.
- Flat.

```
VO2 max = 3.5 + (0.200 × speed in m/min) / %HRR
```

The 0.200 is the ACSM running equation, used at every speed. Published energy costs for slow jogging (2024 Adult Compendium) sit slightly below it, not above.

**Brisk walks.** Qualifying walks: 15 minutes or more, 1.6 km or more, 83–125 m/min, 30–85 % HRR, flat. They use the Kline et al. (1987) Rockport 1-mile walk test equation. Walks are only used when there are no qualifying runs, and only from age 18. The test was built on 343 people of 30 to 69 ([Kline et al. 1987](https://pubmed.ncbi.nlm.nih.gov/3600239/)). Under 30, studies disagree: in college students it read [16 to 18 % too high in men and 22 to 23 % in women](https://scholarworks.library.uni.edu/facpub/4368/), [34 college men read slightly low](https://minds.wisc.edu/items/32417c41-336e-4aa6-8e4b-427882f00316), and in [navy staff of 18 to 39](https://academic.oup.com/milmed/article-pdf/178/7/753/23663597/milmed-d-12-00369.pdf) it read high for the least fit and low for the fittest. So from 18 to 29 the app shows the number with the label "rough estimate" and uses it for nothing else: no rating, no fitness age, and not in body age or calories. The paper uses the heart rate of the last quarter mile and the app the average of the whole walk, which reads slightly high (about 1 mL/kg/min).

**Guards** that reject a workout:

- **Hills**: more than 30 m/km of climb (25 for walks) with at least 50 m in total (40 for walks), or a net one-way grade above 2 %.
- **Forgotten stop**: heart-rate zones covering less than 65 % of a run, or 35 % of a walk.
- **Elevation glitches**: elevation readings that are impossible are ignored rather than counted.

The limits for a qualifying run or walk, these guards and the smoothing below are this app's own choice.

**Smoothing.** The latest 10 estimates are combined in date order with a clamped exponential average: `α = 0.3`, each step limited to ±2.5 mL/kg/min. The first two are averaged to start.

A walk also needs your weight. A result under 12 mL/kg/min is raised to 12, and one above 78 for a run or 62 for a walk is lowered to that (app's own choice).

**Fitness age.** The age at which the median VO2 max for your sex equals yours, from `min(20, age)` to `max(84.5, age)`, rounded. People under 20 are compared with age 20 and people over 84.5 with age 84.5, and the distance from there is added to their real age (app's own choice, so that nobody's fitness age jumps at the edge of the reference table).

**Reference values.** Treadmill percentiles from the FRIEND registry, 22,379 tests at ages 20 to 89 (Kaminsky et al. 2022), in mL/kg/min:

| | 20s | 30s | 40s | 50s | 60s | 70s | 80s |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Men 20th | 35.2 | 29.8 | 26.7 | 22.2 | 18.5 | 15.9 | 14.8 |
| Men 40th | 43.6 | 37.0 | 32.4 | 26.9 | 22.8 | 19.1 | 16.6 |
| Men 50th | 46.5 | 39.7 | 35.3 | 29.2 | 24.6 | 20.6 | 17.6 |
| Men 60th | 49.0 | 43.4 | 37.9 | 31.8 | 26.5 | 22.2 | 18.4 |
| Men 80th | 54.5 | 50.0 | 45.2 | 38.3 | 32.0 | 25.9 | 21.4 |
| Women 20th | 27.2 | 21.9 | 19.7 | 18.5 | 15.4 | 14.0 | 12.6 |
| Women 40th | 34.0 | 26.4 | 23.9 | 21.5 | 18.3 | 16.2 | 14.7 |
| Women 50th | 36.6 | 28.3 | 25.7 | 22.9 | 19.6 | 17.2 | 15.4 |
| Women 60th | 39.0 | 31.0 | 27.7 | 24.6 | 20.9 | 18.3 | 16.0 |
| Women 80th | 44.8 | 37.0 | 33.0 | 28.4 | 24.3 | 20.8 | 18.4 |

These numbers are from secondary sources: two sites that print the same table and cite the paper, with a third that agrees on the median. The paper's own table was not available to check against. FRIEND is a registry of US laboratories.

Each value sits at the middle of its decade (24.5, 34.5 and so on) with straight lines between. Below 24.5 the slope between the 20s and 30s continues down to age 20, then stays flat. Above 84.5 it is flat. "Other" is the mean of men and women.

**Rating.** Poor below the 20th percentile, fair up to the 40th, good up to the 60th, excellent up to the 80th, superior above. The percentiles are data; the five labels are this app's own choice.

**Trend** (`fitnessTrend.ts`). For each day with a run that counted, the VO2 max the card showed that day, so the line ends on today's number. **Efficiency** is heartbeats per km, `average heart rate × minutes / km`, over that day's calibrated flat runs; fewer beats for the same distance means fitter. Heat, wind and pace move it too, so its change compares the medians of the first and last three runs and needs six. Walks have no efficiency line, and walks and runs are never mixed.

## Health monitor

`calculateHealthMonitor` in `healthMonitor.ts`. It says how far the night was from your own usual, not why: in the study behind the two-night rule, alerts also came from stress, hard exercise, alcohol, travel and vaccines (Alavi et al. 2022, PMC8799466). It is not a test for illness. Resting HR and HRV need 7 earlier nights before they are judged, and resting HR is compared only with nights from the same [source](#resting-heart-rate), or average sleeping HR with average sleeping HR while there are fewer than 7 of those, as in Recovery.

| Signal | Elevated | Alert |
| --- | --- | --- |
| Resting HR | Z ≥ 1.5 and +3 bpm | Z ≥ 2.0 and +4 bpm |
| ln HRV | Z ≤ −1.0 | Z ≤ −1.5 |
| Overnight SpO2 | 2 points under your [usual](#usual-spo2) and below 95 %, or any night below 90 % | 2.5 points under your usual and below 94 % |
| Breathing rate | Z ≥ 1.5 and +1.5 breaths/min | Z ≥ 2.0 and +2.0 breaths/min |

The +3 and +4 bpm come from Alavi et al. 2022. The Z limits beside them, and those for HRV and breathing, are this app's own choice.

Breathing uses fixed limits of 20 and 21 breaths/min only until there are 7 earlier nights. 90 % of healthy adults sleep at 11.8 to 19.2 (Natarajan et al. 2021, PMC8443549), so for some people more than 20 is normal every night.

SpO2 needs 14 earlier nights before it is compared with your usual level. A night below 90 % is flagged from the first night on, because it is far under what healthy sleepers show even when it is usual for you. By itself it gives "watch" with a suggestion to talk to a doctor if it keeps happening, not a rest day every day.

**Status: alert.** It takes two recorded nights in a row (at most 3 days apart): tonight meets one of the rules below, and the night before was at least "watch" for something other than a steady SpO2 under 90 %. One night is enough when it meets one of these rules, resting HR is 7 bpm or more above usual (the median rise in Mishra et al. 2020, PMC9020268) and a second signal is off. Any other first night shows as "watch".

- Resting HR and HRV both at alert.
- SpO2 at alert.
- Any two alerts.
- Resting HR Z ≥ 2.5 and at least one other signal off.

**Status: watch.**

- A first night that meets an alert rule.
- SpO2 below 90 %.
- Normally: resting HR and HRV both flagged, resting HR at alert, breathing at alert, or HRV Z ≤ −2.0.
- During jet-lag adaptation the watch rules are stricter, so the time-zone change alone does not raise it.

**Status: normal** when at least one signal could be judged; otherwise calibrating.

## Travel and jet lag

`calculateTravelStatus` in `travel.ts`. Travel is detected when the recorded UTC offset shifts by 3 hours or more from a time zone held for at least 2 days, so 1-hour DST changes and short hops are ignored. Both limits are this app's own choice.

The adaptation window is one day per hour eastward and `ceil(hours / 1.5)` days westward, each clamped to 2–10 days. The body clock shifts by about 57 minutes a day after flying east and 92 after flying west (PMC2829880); the CDC gives 1 and 1.5 hours. The 10-day limit is this app's own choice. During it, Recovery and the health monitor soften negative signals as described above. No study was found for the 0.65 used in Recovery; it is this app's own choice.

## Coaching features

### Detected activity

`detectActivities` in `activityDetect.ts`.

- **What counts**: stretches of 10 minutes or more with per-minute heart rate at or above 50 % HRR, where dips under 3 minutes do not break a stretch.
- **What is skipped**: time during sleep or a logged workout.
- **Labels**: running from 135 steps/min on average, walking from 60, otherwise cardio such as cycling or the gym.
- **Band-confirmed**: when the band rated at least half the minutes as active.

All of these numbers are this app's own choice.

### Short hard bursts

`calculateShortBursts` in `dailyLife.ts`. Minutes at 60 % HRR or more with at least 20 steps in that minute and the two before it, or at 130 steps/min or more, outside sleep, workouts and detected activities. Efforts of 10 minutes or more are left out as exercise. Needs per-minute steps, because heart rate alone cannot tell stairs from stress. Such bursts were linked to lower mortality in people who do not exercise (Stamatakis et al. 2022, observational), so the app shows the number and sets no goal.

### Heart rate when walking

`calculateWalkingHrTrend` in `dailyLife.ts`. The weekly median heart rate of minutes within 10 steps/min of your usual walking pace (80–129 steps/min), leaving out the first two minutes of a walk and weeks with under 10 such minutes. The change compares the last two weeks with the first two and needs four. Heat, hills, caffeine and illness move it too, so it is not part of any score.

### Bedtime planner

`planBedtime` in `bedtimePlanner.ts`.

```
time in bed = sleep need + time to fall asleep + time awake during the night
bedtime = wake time − time in bed, rounded to 5 minutes
```

- **Sleep need**: as above, with today's debt and strain. The debt is the same one tomorrow's sleep score will use. After a day without sleep, it is your whole base need.
- **Time to fall asleep and time awake** (`sleepHabits.ts`): the medians of your last 14 main sleeps of 3 hours or more that recorded them, within 60 days. With fewer than 7 the defaults are 15 and 35 minutes, from healthy adults in a sleep lab (PMC11511193). One night's reading can be off by an hour or more, so a single night never decides. They are clamped to 5–45 and 10–90 minutes. These counts and limits are this app's own choices.
- **Wake time**: an override you set, then your usual wake time (`resolveUsualWakeMin` in `sleepHabits.ts`, once there are 4 nights of 3 hours or more), then 07:00. The usual wake time is the average over 14 days; for a night in two near-equal parts, the end of the last part. When wake times spread by more than 2 hours, as with rotating shifts, nobody wakes at the average, so the latest one is used (app's own choice).

### Daily summary

`buildDailySummary` in `dailySummary.ts`. The heading says how recovered you are (or that your usual levels are still being learned). Under it are up to two reasons and one piece of advice from the health monitor and strain target. The reasons, strongest first:

- HRV or resting HR at least 1 SD from your usual. A fixed 10 % or 3 bpm would be an ordinary night for many people: HRV varies by about 27 % from night to night in the same person (Miller et al. 2020, PMC7728254) and resting HR by about 3 bpm (Quer et al. 2020, PMC7001906). 1 SD is this app's own choice.
- Sleep debt of 60 minutes or more.
- Awake for 20 hours or more.
- A sleep score of 85 or more.

### Today against your averages

`computePeriodComparison` in `comparison.ts`. Compares a day with the averages of the 7 and the 30 days before it, never including the day itself. Resting HR is compared only with days from the same [source](#resting-heart-rate). A change gets a colour only when it is larger than the dead band:

```
dead band = max(fixed value, 0.5 × SD of your own values in the 30 days before)
```

Your own spread is used once there are 7 values, and the fixed value alone before that. Fixed values: Recovery 2, HRV 1 ms, resting HR 1 bpm, sleep 10 minutes, SpO2 0.5, steps 300, active burn 30 kcal, strain 3, stress 2. All of these, the half and the 7 are this app's own choices. As a guide to size, resting HR varied by about 3 bpm within a person in a study of 92,457 adults with a wearable (PMC7001906). While today is still running, steps, active burn and strain below the average are not marked as worse.

### Habit journal

`buildHabitsResponse` in `habits.ts`. Compares the morning after days with a habit to the morning after logged days without it: next-day resting HR (only from its most common [source](#resting-heart-rate) on those mornings), sleep score and recovery over the last 90 days.

- **When it shows**: after 21 logged days, with at least 4 days on each side.
- **Effect size**: Cohen's d. 0.2 or more is small, 0.5 or more moderate, 0.8 or more strong.
- **Clearer than chance**: an effect is shown only when it passes a test. Otherwise the card says "no clear effect".
  - Each habit and metric gets a two-sided t-test on `t = d × √(days with × days without / n × q)` with `max(2, n × q − 2)` degrees of freedom.
  - `q = (1 − rY × rH) / (1 + rY × rH)` shrinks the sample when both the metric (`rY`) and the habit (`rH`) carry over from one day to the next. Each is the correlation over pairs of consecutive dates, held between 0 and 0.9, and 0 with fewer than 10 pairs.
  - All comparisons on the card are then judged together with the Benjamini-Hochberg rule at 0.10, so about one shown effect in ten may be chance.
  - No spread inside the groups means no claim.

The t-test and the Benjamini-Hochberg rule are published methods. The one-line form of `q`, the 0.10, the minimum days and the 90 days are this app's own choices. Cohen's labels describe size only and are arbitrary cut-offs (Lakens 2013). With everyday effect sizes, expect "no clear effect" for the first month or two.

It shows an association in your own data, not proof of cause.

### Weekly plan

`buildWeeklyPlan` in `weeklyPlan.ts`. Monday-to-Sunday progress against three targets:

| Target | Default | Measured as |
| --- | --- | --- |
| Cardio | 150 minutes | Cardio minutes: moderate once, vigorous twice |
| Average strain | 35 % | Average over finished days on which the band was worn (see [Strain and heart-rate zones](#strain-and-heart-rate-zones)) |
| Bedtime spread | 30 minutes | Circular SD of bedtimes over the last 7 nights, needs 3 |

The 150 minutes are the WHO goal. 30 minutes is the limit for consistent sleep under [Sleep regularity](#sleep-regularity-0100). The 35 % is this app's own choice.

The bedtime spread always uses the latest 7 nights with a main sleep (3 hours or more, see [Sleep regularity](#sleep-regularity-0100)), whichever week they fall in, so it does not restart on Monday. Other nights are passed over, looking back at most 14 days. The card says how many nights it used. A finished week counts back from its Sunday.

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
body age = age + clamp(V + R + S + A, −8, 8), never below min(15, age)
```

| Part | Years | Size taken from |
| --- | --- | --- |
| V, VO2 max | −0.33 × (VO2 max − median for age and sex), clamped to ±5; 0 when there is no VO2 max or only a rough one from walks under 30 | Hazard ratio 0.89 per MET, pooled review (PMC11103301) |
| R, resting HR | (resting HR − 65) × 0.086, clamped to −1.5 – +3 | Risk ratio 1.09 per 10 bpm (PMC4754196) |
| S, sleep regularity | below 70: (70 − regularity) / 15, at most +3; above: −(regularity − 70) / 40 | Hazard ratios by fifth, 1 / 0.80 / 0.75 / 0.72 / 0.70 (PMC10782501) |
| A, activity | mean of the steps and cardio years below; the one that is known when the other is missing | |
| Steps a day | 3500: +5.5, 5800: +0.5, 7000: 0, 7800: −0.4, 10900: −1.9 | Hazard ratios 1 / 0.60 / 0.55 / 0.47 at 3,553 / 5,801 / 7,842 / 10,901 steps (PubMed 35247352) |
| Cardio minutes a week (a hard minute counts as two, as on Activity) | 0: +3.7, 75: +1.1, 150: 0, 300: −0.4 | Risk ratios 0.77 / 0.69 / 0.66 at 4.375 / 8.75 / 17.5 MET hours a week ([pooled analysis](https://ora.ox.ac.uk/objects/uuid:c40754db-0077-4fbc-9d17-4bc9a65a8d9b/files/rfx719p96m)) |

Steps and cardio follow straight lines between the points and stay flat outside them.

**From risk to years.** `years = 10 × ln(hazard ratio)`, because the yearly risk of dying rises by about 10 % per year of age (Spiegelhalter 2016). This holds from about 30 to 95, so the estimate is weaker for younger people.

**What is this app's own choice**:

- Adding effects from separate studies. They overlap, they are not proof of cause, and the sum is rough.
- Counting steps and cardio as one factor, because they measure the same behaviour.
- The neutral points of 70 for regularity, 7,000 steps and 150 cardio minutes, all the limits, and the lowest body age of 15. The app's regularity score is not the index the study used, so only the size of the effect matches.
- A resting HR of 65 is neutral, close to the mean of 65.5 bpm in 92,457 adults with a wearable (PMC7001906). Without a resting HR from the band the app uses one from sleep, which is lower, so those users get a bonus of under a year.
- Low step counts partly reflect existing illness, so +5.5 is an upper bound.

**Days needed.** Steps and cardio are each judged only in a week with at least 4 finished days (app's own choice) that have 10 hours of heart rate or more, the same limit as for a [worn day](#strain-and-heart-rate-zones). So a new user, a week with the band off, or a band worn only at night is not read as inactive. Steps are averaged over those days alone. Today's unfinished steps are left out of the average.

## Data quality rules

These ranges are applied everywhere a value is read. Anything outside is treated as a sensor artifact and ignored. The ranges are this app's own choice.

| Value | Accepted range |
| --- | --- |
| Heart rate sample | 25–240 bpm for strain; 30–230 bpm for stress |
| Resting heart rate | 30–130 bpm |
| HRV (RMSSD) | 5–300 ms |
| Breathing rate | 6–40 breaths/min |
| SpO2 | 70–100 % |
| Main overnight sleep | any length; 3 hours or more to count toward usual bedtimes, wake times and time awake |
| Band off the wrist | a heart-rate gap over 15 minutes |
| Worn day, for load and average strain | 10 hours of heart rate, or at least half your usual load (and 15 TRIMP or more) |

**Nothing new from the band.** After a successful sync, the app compares the sync time with the newest heart-rate reading or end of sleep. If that is 6 hours old or more, a banner says since when and asks the user to open Mi Fitness, because a band that was worn but not synced looks the same as one that was off. The 6 hours are this app's own choice. No value is estimated for the gap. Dismissing it covers that gap for the rest of the day. It is not shown when the band has recorded nothing in the loaded days.
