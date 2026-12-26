# Review guide for `to-be-reviewed`

This branch starts from `main` at `1a64f46` and adds the parts of the skipped-nights and continuous-strain patch that `main` does not have yet. `main` already holds its own version of the third round (learning from answers, calories checked against steps, a strain ceiling from your workouts). Where the two did the same job, the version on `main` was kept.

This page says what changed and why, what was left out, and what still needs a decision. Every formula and source is in [algorithms.md](algorithms.md), which matches the code on this branch. Delete this page when you merge.

- [What you will notice first](#what-you-will-notice-first)
- [Decisions for you](#decisions-for-you)
- [What changed, commit by commit](#what-changed-commit-by-commit)
- [Known problems](#known-problems)
- [Kept from main](#kept-from-main)
- [Left out of the patch](#left-out-of-the-patch)
- [Which numbers have a source](#which-numbers-have-a-source)
- [Data and upgrade](#data-and-upgrade)
- [Tests](#tests)
- [What to check on a phone](#what-to-check-on-a-phone)

## What you will notice first

This branch's demo data, scored by the code on `main` and by the code here. The demo on `main` itself has slightly different data, so it shows other numbers.

| | Alex, main | Alex, here | Jamie, main | Jamie, here |
| --- | --- | --- | --- | --- |
| Recovery today | 87 | 87 | 78 | 78 |
| Average recovery, 30 days | 72.4 | 71.9 | 71.6 | 71.5 |
| Strain today | 65 % | 62 % | 68 % | 67 % |
| Sleep score today | 93 | 94 | 97 | 97 |
| Total burn today | 2364 kcal | 2627 kcal | 1842 kcal | 2047 kcal |
| Cardio minutes this week | 210 | 495 | 215 | 510 |
| Body age | 20.0 | 24.9 | 18.5 | 22.2 |

- **Cardio minutes** roughly double, because the WHO counts a hard minute as two and moderate effort starts at 40 % of heart rate reserve, not 60 %.
- **Body age** moves the most. Its parts now have the size that studies of mortality give them, and fitness no longer counts for half the gap between real age and fitness age.
- **Total burn** is about 11 % higher. It includes the energy that digesting food takes. Active burn is the same for anyone with a VO2 max from a run. For others it differs by a few percent, because the reference table behind it changed.
- **Strain moves with the kind of day.** Light movement counts for less and a brisk walk for more. For a person of 30 with a resting heart rate of 60: 16 hours at 95 bpm goes from 43 % to 0 %, an hour's walk at 115 bpm from 30 % to 44 %, 16 hours at 105 bpm from 73 % to 80 %, and an hour's run at 150 bpm stays at 72 %. Compare this one with a long work shift of your own.
- **A new user sees no recovery score for the first 7 nights.** `main` starts comparing after 3 nights and gives a score from the first one.

## Decisions for you

None of these block a merge. Each says what the branch does if you change nothing.

1. **Strain ceiling: yours or the patch's.** The branch keeps yours: 100 % is your second-hardest day of logged workouts in 90 days, between 240 and 960 TRIMP. The patch scaled strain by the usual load of the last 28 worn days, from all-day heart rate. For the same 60 minutes at 150 bpm it gave about 80 to an untrained person, 58 to an athlete and 84 to a new user. Yours needs workouts to be logged, and a person who trains without logging stays on 240. The patch's worked without logging, but a physical job raised it too.
2. **Learning: yours or the patch's.** The branch keeps yours. The patch asked a second question ("How do you feel today?"), used daytime heart rate as a signal of its own, and learned personal weights as well as a level, up to 10 points a day. Yours is simpler, asks once, and holds a learned bonus back when the body says otherwise.
3. **A nap after a night awake can score lower than a shorter nap.** This is how `main` works and the branch leaves it. With a learned bonus of 8 points, a made-up person who stayed awake all night gets 66 without a nap, 68 after a nap of 4 hours, 60 after 5 hours and 62 after 6. With nothing learned but a "Great" answer it is 64 after 4 hours and 60 after 5. The cause: the learned bonus and the points for a good answer are dropped completely as soon as any points come off for lost sleep. A fix would be to shrink the bonus by the points taken off. It was not made here because it changes what your learning reads.
4. **A run logged without heart rate counts its walking twice.** Also on `main` today. The workout adds its own calories and its steps are paid again as walking, about 134 kcal for a 30 minute run (472 instead of 338). The patch solved it in a file of its own (`stepCredit.ts`), which does not fit your step check, so the fix has to be made in `energy.ts`.
5. **No score in the first 7 nights.** The studies used here need about 7 nights before a usual resting heart rate settles. If an empty Recovery tab in week one is worse for you than a weak number, the limit is `MIN_BASELINE_NIGHTS` in `recovery.ts`.

## What changed, commit by commit

The commits build on each other. After each one the type check and all tests passed.

### 1. Strain: `e349e55`

| Before | Now | Why |
| --- | --- | --- |
| Cardio minutes are zones 2 to 5, each minute once | 40 to 59 % of heart rate reserve once, 60 % and up twice | The weekly goal of 150 comes from the WHO, so the counting has to be the WHO's too (WHO 2020, ACSM) |
| Max heart rate from workouts of the last 60 days | Last 365 days | It falls about 0.7 bpm a year (Tanaka 2001). Two easy months used to change every score |
| A day with the band off could count as rest | Unknown, left out of the load | Coming back after weeks without the band looked like a sudden rise |
| One full night clears any strain | One night clears up to your ceiling, the rest carries over | After a marathon, runners look less recovered than after a normal session (Hynynen 2010, Stanley 2013) |
| Effort counts from 25 % of heart rate reserve and in full from 50 % | From 30 % and in full from 40 % | Google's Cardio Load paper (2025) also uses 30 % for all-day wrist heart rate, and moderate effort starts at 40 % (ACSM) |

Files: `strain.ts`, `carryover.ts`, `trainingLoad.ts`, `wornDays.ts`, `loadHistory.ts`, `hrSlices.ts`, `hrSummary.ts`.

### 2. Sleep: `3b8551d`

| Before | Now | Why |
| --- | --- | --- |
| Weights 70/20/10, or 60/20/10/10 with consistency from 4 nights | 80/10/10, or 60/10/10/20 from 8 nights | Bands are poor at sleep stages (a Mi Band 5 found 33 % of true deep sleep, PMC10238963). Regular sleep goes with lower mortality more clearly than long sleep does (Windred 2024) |
| Stage targets 20 % deep, 23 % REM | 16 % and 21 % | Where "good" starts for adults (Ohayon 2017) |
| Sleep need starts at 7.5 h for everyone | By age: 8 h for 18 to 64 | Middle of the National Sleep Foundation's range for that age |
| A hard day adds up to 45 minutes of sleep need | Up to 20 | No study shows more. Athletes say they need about 18 minutes above the adult midpoint (Sargent 2021) |
| Exercise capacity falls 0.4 % per hour awake | 0.3 % | Craven 2022 gives 0.3 % for nights without sleep. The 0.4 % is for shortened nights |
| The bedtime planner uses last night's numbers and counts the time to fall asleep twice | Your median of the last 14 nights, counted once | One bad night could move the bedtime by about 90 minutes |

Settings can also suggest a higher sleep goal from your own nights. It never changes a goal by itself. Files: `sleep.ts`, `sleepHabits.ts`, `sleepNeedOffer.ts`, `domain/sleepNeed.ts`, `sleepLoss.ts`, `bedtimePlanner.ts`, `ProfileSettingsCard.tsx`.

Also changed: only a wake of more than 5 minutes costs sleep score points, and two of them are free from age 65.

### 3. Fitness, calories and habits: `5e3c925`

- **VO2 max reference values** are the FRIEND registry's table (22,379 tests) and replace a straight-line estimate. Fitness age and the ratings come from it. The numbers are from two sites that reprint the table, because the paper itself was not available.
- **Slow running** uses the ACSM equation at every speed. The extra cost on `main` below 134 m/min went the wrong way against the 2024 Compendium.
- **Body age** takes the size of each part from published risk ratios and turns them into years. See [Body age](algorithms.md#body-age).
- **Total burn** is divided by 0.9 for digestion (Westerterp 2004).
- **The habit journal** shows an effect only when it is clearer than chance. It used to show any difference of a certain size, so with several habits some would show up by luck.
- **"Today against your averages"** colours a change only when it is larger than half your own normal spread.

Files: `bodyAge.ts`, `friendNorms.ts`, `fitness.ts`, `energy.ts`, `habitStats.ts`, `habits.ts`, `comparison.ts`.

### 4. Recovery and health monitor: `31a68c4`

| Before | Now | Why |
| --- | --- | --- |
| With HRV: HRV 45, resting HR 30, sleep 25 | 37.5, 37.5, 25 | Studies disagree on which of the two says more, so they count the same |
| Without HRV: resting HR 45, sleep 30, breathing 15, time of the heart rate low 10 | Resting HR 30, average sleeping HR 25, sleep 30, breathing 15 | No study ties the time of the low point to recovery. Average sleeping HR rises after training overload and alcohol (Nuuttila 2024, Pietilä 2018) |
| Compared from 3 nights on, with a placeholder of 70 before that | 7 nights needed, "calibrating" until 14 | For most people a usual resting HR settles after 7 nights (Alavi 2022) |
| SpO₂ under 94 % costs points for everyone | Compared with your own usual level once it is known | Normal levels differ with age, altitude and band |
| Breathing over 20 a minute is flagged for everyone | Compared with your own usual | For some healthy people more than 20 is normal every night (Natarajan 2021) |
| One bad night can give an alert | Two nights in a row, unless resting HR is far up and a second signal is off | Alavi 2022 |

A raised sleeping heart rate now also holds back a bonus from your learning. That is the only thing changed around the learning. Files: `recovery.ts`, `healthMonitor.ts`, `nightlyVitals.ts`, `spo2.ts`, `breathing.ts`, `stress.ts`, `travel.ts`, `RecoveryBreakdownCard.tsx`, `HealthPanel.tsx`.

Also changed:

- The comparison of stress with the next night's HRV needs 21 days, 7 on each side (7 and 2 before).
- The jet lag window lasts up to 10 days (7 before), and flying east counts one day per hour.
- Night-to-night changes in breathing count from a spread of 0.7 breaths a minute in Recovery (1.0 before).
- The daily summary names HRV or resting HR when it is 1 SD from your usual, instead of a fixed 10 % or 3 bpm.

### 5. Unusual cases: `1b4cd1f`

- A night slept in two parts, or a nap longer than the night, no longer looks like an irregular bedtime.
- With rotating shifts the bedtime planner uses the latest wake time. The average would be a time nobody wakes at.
- A band worn only for a short workout still counts toward the training load.
- Body age judges steps and cardio only from days with 10 hours of heart rate, at least 4 in a week.
- A VO2 max from a walk is a rough estimate under age 30 and feeds nothing else, because the test was built on people of 30 to 69.
- Settings mentions the guideline sleep need when a saved goal is 30 minutes or more below it.

### 6. Speed: `44e9dda`

Heart rate is read as one packed row per day, and the phone keeps finished days in memory. The scores are the same with and without this part. This commit also compares resting heart rate only with nights measured the same way, so a new band does not look like illness.

A year of made-up data at one reading a minute, median of several loads, in milliseconds. "Phone" is the phone's database code run on a computer, not a real phone. The machine is shared, so read these as rough.

| | main | here |
| --- | --- | --- |
| Today, server | 119 | 74 |
| Today, phone, first after start | 169 | 186 |
| Today, phone, after that | 123 | 42 |
| Trends 30 days, phone | 209 | 148 |
| Trends 90 days, phone | 446 | 327 |

### 7. SpO₂ after a change of level: `a6d34b3`

After moving to altitude or to another band, the new SpO₂ level becomes your usual once 6 of the last 7 nights are on it. One odd night no longer restarts the count.

### 8. Texts, docs and demo: `c20a4fe`, `54e2f7f`, `84ed556`

- `algorithms.md` has a section on [where the numbers come from](algorithms.md#where-the-numbers-come-from), and every section says which numbers are this app's own choice.
- Advice texts are plainer. Claims that strain predicts injury are gone, because a review found the method should be dropped (Impellizzeri 2020).
- The word next to the stress number now describes that number.
- Demo mode has answers to "How do you feel?" and steps by the minute, so your learning and your calorie check show something there.
- Body age counts moderate cardio the same way as the weekly card.

## Known problems

A separate review of the branch found these. The code was not changed for them, so that it stays exactly what the tests ran on.

1. **Today and Trends can differ for one date.** After a night awake followed by a sleep with low SpO₂, Today takes off too many points (33 on Today against 37 in Trends in one made-up case). It is in `main` too, and more often there. `dailyOverview.ts` line 167 passes `baselineOvernightSpo2ByDate`, which leaves out the shown date. Fix: `(date) => date === effectiveDate ? overnightSpo2Vals : (baselineOvernightSpo2ByDate?.get(date) ?? [])`. With that in a scratch copy, 2,450 made-up days had no difference left.
2. **The resting heart rate card in Trends can show the wrong baseline.** This one is new here. When the last night was measured another way than the nights before, the card shows the average sleeping heart rate as the baseline (55.8 instead of 47 in one case) while the chart plots resting heart rate. Only the card is wrong, not Recovery. It is in `trends.ts` around line 431.
3. **Small leftovers:** `trimpFromSummary` in `hrSummary.ts` is used only by a test, and nothing on screen reads the carry status `heavy_load`.

## Kept from main

These work as they do on `main`, apart from the sleeping heart rate check from commit 4:

- Learning from "How do you feel?" (`recoveryTuning.ts`, `tuningRows.ts`, the `recovery_tuning` table, the note and reset on the Recovery tab).
- Calories checked against steps (the Brage 2004 branched model in `energy.ts`). Only the fallback VO2 max behind it changed.
- The strain ceiling from logged workouts (`resolveStrainCeiling`).
- The cap on a nap after a night awake.
- The shorter texts from `1a64f46`. The explanations you removed were not brought back.

## Left out of the patch

| Part | Why |
| --- | --- |
| Strain scaled by usual load (`strainScale.ts`) | Your ceiling does this job. See decision 1 |
| The patch's own learning, its second question, its Settings card and its storage | Your learning does this job. See decision 2 |
| `stepCredit.ts` | Your step check does this job, apart from decision 4 |
| Lines about carried strain and exercise capacity on the cards | You removed them in `1a64f46` |
| Capping a learned bonus after a nap | Depends on the patch's learning. See decision 3 |
| A stress score fitted to each person, and a recovery score that ignores small changes | Looked at earlier and dropped. No study supports a specific formula |

The separate skipped-nights patches add nothing more. Each of their changes is on `main`, or was replaced or shortened there later.

## Which numbers have a source

Not all of them, and that is stated next to each number in [algorithms.md](algorithms.md). In short:

- **From studies:** the formulas for training load, max heart rate, resting burn, calories from heart rate and VO2 max, the direction of every recovery signal, sleep need by age, the time constants of lost sleep, WHO cardio minutes and the risk ratios in body age.
- **This app's own choice:** the weights in Recovery and in the sleep score, how a reading turns into points, colour limits, the strain scale, the stress formula and most minimum day counts. No study was found that publishes weights for a recovery score. A review of 14 commercial scores says most makers don't share theirs ([Doherty 2025](https://doi.org/10.1515/teb-2025-0001)).

Nothing was fitted on real users. The checks used published figures and made-up people.

## Data and upgrade

- **No new database version.** The schema stays at 14.
- **A saved sleep goal stays.** Anyone who saved their profile before has 7.5 h or their own number stored, and keeps it. Settings shows the guideline and a button when the goal is well below it. Only a profile without a saved goal follows age.
- **The phone keeps more history:** 180 days of heart rate instead of 155, and 460 days of daily values instead of 365. A year of workouts is needed for max heart rate. Days already deleted do not come back, so it fills up over time.
- **Past days are calculated again**, so older scores in Trends can differ from what you saw then. Learned values already stored for past days stay as they are.

## Tests

- The last full run passed: 825 tests, 1 skipped, none failed. It was made just before `54e2f7f`.
- On `84ed556` the type check, the architecture check, the version check and both builds (web and phone) ran without errors.
- The commit after that adds this page and changes other docs and two code comments. Nothing was run again for it.
- New tests cover WHO minutes, worn days, sleep need and score, SpO₂ levels, mixed resting heart rate sources, FRIEND values, habit statistics, total burn, the phone's day cache and the demo answers.
- Tests on `main` that pinned a number changed here were updated to the new number.

## What to check on a phone

The screens were only read as text here, never seen on a phone. Please look at:

1. **Today and the Recovery tab:** the four rows of a band without HRV, and "calibrating" with a new or empty profile.
2. **Settings, profile card:** the sleep goal, the suggestion from your own nights and the guideline line with its button.
3. **Activity:** the weekly cardio minutes, which fill much faster now, and the "rough estimate" label on VO2 max from a walk.
4. **Body age card:** the new values and the text for weeks with too few worn days.
5. **Health monitor:** the messages for one odd night and for two in a row.
6. **After a real sync:** Today loads, the widget and the app show the same recovery and strain, and Trends for 90 days opens at a normal speed.
7. **Trends over the last week or two:** your own days with little or no sleep should still look right to you.
