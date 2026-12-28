<div align="center">

<img src="packages/web/public/icon.svg" alt="MiBand+ logo" width="88" height="88" />

# MiBand+

**Recovery, strain, sleep and training insights for your Xiaomi band, on your phone. Free, open source, no subscription.**

*Forked from [MiBand Pulse](https://github.com/chiehmin/miband-pulse) by [Chieh-Min Wang (chiehmin)](https://github.com/chiehmin). The engine, Xiaomi sync and most of the science are theirs; MiBand+ adds a redesigned app and the features listed below.*

**[Website](https://roshanr.tech/miband-plus)** · **[Live demo](https://roshanr.tech/miband-plus/demo/)** · **[Download](https://github.com/roshanr2706/miband-plus/releases)** · **[How the numbers work](docs/algorithms.md)** · **[iOS sideload guide](docs/ios-sideload.md#english-guide)**

[![Release](https://img.shields.io/github/v/release/roshanr2706/miband-plus?include_prereleases&style=flat&label=Release&color=16e040)](https://github.com/roshanr2706/miband-plus/releases)
[![Mobile build](https://img.shields.io/github/actions/workflow/status/roshanr2706/miband-plus/mobile.yml?branch=main&style=flat&label=Mobile%20build)](https://github.com/roshanr2706/miband-plus/actions/workflows/mobile.yml)
[![License: CC BY-NC-SA 4.0](https://img.shields.io/badge/License-CC%20BY--NC--SA%204.0-6b7280?style=flat)](LICENSE)

</div>

---

## Screenshots

<p align="center">
  <img src="docs/screenshots/readme-hero.png" alt="MiBand+ Today screen on desktop and phone (dark theme)" width="100%" />
</p>

<p align="center">
  <img src="docs/screenshots/readme-mobile.png" alt="MiBand+ phone screens: Today, Trends, Activity and Settings" width="100%" />
</p>

<p align="center">
  <img src="docs/screenshots/readme-trends.png" alt="MiBand+ 30-day trends on desktop (light theme)" width="100%" />
</p>

Screenshots use the built-in demo data, not a real person's.

---

## What MiBand+ adds

Everything in MiBand Pulse 0.2.7, plus:

- **Redesigned app.** New Today, Activity and Trends layout, with Overview, Health, Recovery and Strain sub-tabs and swipeable card stacks.
- **More accurate numbers.**
  - Max heart rate uses your own workouts when they beat the age formula.
  - Yesterday's strain no longer lowers today's recovery twice.
  - Strain is a running total that sleep clears, so a short or skipped night carries it over, and recovery counts the sleep you missed. Lost sleep builds up over weeks the way sleep studies describe, so sleeping every other day pulls recovery and the strain goal down until they level out.
  - Resting heart rate comes from your lowest steady heart rate while asleep.
- **Bands without HRV** (for example the Smart Band 10). They get their own recovery formula, and HRV tiles, rows and charts are hidden instead of left blank.
- **New data.** Minute-level steps, Xiaomi active minutes and stand hours.
- **Scores that fit you.** Strain is measured against your hardest logged workouts of the last 90 days, SpO₂ and breathing against your own usual, and Recovery learns from how you say you feel. [Where the numbers come from](docs/algorithms.md#where-the-numbers-come-from) says which parts rest on studies and which are this app's own choice.
- **Detected activities.** Exercise you didn't log is found from heart rate and listed with your other activities. You can set its type, how hard it felt (1–10) and a note.
- **Sleep.** Bedtime and wake-time consistency count toward the sleep score, and a bedtime planner suggests when to go to bed tonight.
- **Habits and planning.**
  - A habit journal shows which habits go with a clear difference the next day.
  - A weekly plan ends with a Sunday recap.
  - Today opens with a plain-words summary.
- **Training.**
  - A strength log with personal records and sets per muscle. Lifting counts toward strain by how hard it felt.
  - A warning after a run much longer than your recent ones.
  - VO₂ max and running efficiency (heartbeats per km) over time.
  - Heart rate at your usual walking pace over the weeks, and short hard bursts in daily life.
  - Heart rate zones use the same limits everywhere, by heart rate reserve or max heart rate.
- **On your phone.**
  - Optional notifications for recovery, bedtime, strain, warning signs and how you feel.
  - An Android home screen widget.
  - Backup: your logs, settings and history in one file you can restore on a new phone.
- **Body age.** A weekly estimate.
- **No analytics.** The usage stats MiBand Pulse sends are turned off in MiBand+ builds.

Most of these are also offered back to MiBand Pulse as pull requests.

## What it calculates

Every metric is implemented in [`packages/core/src/analytics/`](packages/core/src/analytics) and explained in [docs/algorithms.md](docs/algorithms.md).

| Metric | What It Measures |
|---|---|
| **Recovery (`0–100%`) & 7-Day HRV Status** | Overnight `ln(HRV)` (37.5%), resting HR (37.5%; the band's own value, else the lowest steady 15-min stretch of sleeping HR), Sleep Score (25%) & low-SpO₂ penalty vs. your 60-day baseline, plus a 7-day HRV adaptation band. Bands without HRV use resting HR (30%), average sleeping HR (25%), Sleep (30%) & overnight breathing rate vs. baseline (15%), and HRV cards are hidden. Lost sleep over the past weeks takes points off, your answer to "How do you feel?" moves the score a little, and over time your answers fit it to you |
| **Health Monitor (Body Anomaly Radar)** | Watches 4 overnight vitals (RHR, `ln(HRV)`, median SpO₂ ≥3 readings & breath rate) vs. your MAD-Winsorized 60-day baseline; escalates `Watch`, then `Alert` on a second night in a row (at once for a large resting HR rise), auto-caps target strain at `0–25%` on Alert, and shields marginal noise during jet lag |
| **Cardiovascular Strain (`0–100%` / `0–21`)** | Sex-specific Banister exponential TRIMP with quadratic light-movement ramp, scored against your own ceiling from logged workouts, and carried on through a night without sleep, 15-min off-wrist protection, 5 HR zones (by heart rate reserve or max heart rate) & ambient hourly steps overlay, plus Xiaomi-rated active minutes (today & 7 days) and stand hours when the band reports them |
| **Sleep Score, Depth & Jet-Lag Guard** | Bedtime/wake-up times with every sleep counted in full, however short, Borbély Process S dynamic need, Deep/REM/efficiency, latency, awakenings, regularity (20% of the score once 8+ recent nights exist; social jetlag), breathing rate & jet-lag protection, plus a bedtime planner (tonight's bedtime from sleep need, debt and your usual or chosen wake time) |
| **Autonomic Daytime Stress & HRV Link** | How high heart rate runs while not exercising: a 15-min `p25` heart rate model vs. 60-day RHR/HRR with per-bin step compensation from minute-level steps (hourly totals as fallback), cross-midnight 45m workout EPOC (detected activities count as workouts) & unlogged-exercise filtering (switchable to Xiaomi native in Settings), plus a Stress × Next-Day HRV comparison (from 21 paired days, and only when the gap is clearer than chance) |
| **Habit Journal** | Tick yesterday's habits each morning (alcohol, late meal, caffeine after 2 pm, screens in bed, or your own); after 21 logged days, next-day resting HR, sleep score and recovery are compared with and without each habit, and only effects clearer than chance are shown |
| **Strength Log** | Exercises, sets, reps, weight and session effort; estimated one-rep-max records, weekly sets per muscle, and a load for strain that tops up what wrist heart rate misses |
| **Phone Notifications** | Optional, each off by default (Android/iOS app only): recovery ready after the morning sync, a daily question about how you feel, a reminder at tonight's planned bedtime, strain target reached, and warning signs from the health monitor; once a day each, sent on the phone with no server involved |
| **Weekly Plan & Sunday Recap** | Editable Monday–Sunday targets for cardio minutes (default 150, hard minutes count twice), average strain (35%) and bedtime consistency (±30 min); progress all week on Today and a recap on Sunday with average sleep and recovery |
| **Plain-Words Daily Summary** | How recovered you are in a few words at the top of Today, with up to two reasons (HRV or resting HR off baseline, short or good sleep) and one piece of advice from the strain target and health monitor; deterministic and fully offline |
| **Android Home Screen Widget** | Today's recovery (zone-coloured), strain and sleep score on the home screen, refreshed after every sync; light/dark aware, labels in your app language, tap to open the app |
| **Body Age (estimate)** | Weekly estimate on the Activity tab: starts from your age, then adjusted for VO₂ max against the median for your age and sex, resting HR, sleep regularity, daily steps and weekly cardio minutes, with an 8-week trend and each factor's effect in years. Labelled as an estimate, not a medical measure |
| **Today vs. 7D vs. 30D Comparison** | Leakage-free `[D-7..D-1]` & `[D-30..D-1]` comparison table across 9 recovery & activity metrics with polarity-aware deltas |
| **Elevation-Aware VO₂ max & Fitness Age** | Flat outdoor run (ACSM) & brisk walk (Rockport) calibration with automatic hill & forgotten-timer filtering, per-workout VO₂ max & FRIEND age norms |
| **Automatic Activity Detection** | Finds exercise you didn't log: 10+ minutes at or above 50% of heart rate reserve (dips under 3 min don't break it; sleep & logged workouts skipped), with strain, zones, average HR, a walk/run/cardio guess from step cadence and the band's own active-minute check; confirm, change type or dismiss each one |
| **Training Load (ACWR) & Workouts** | 7-day acute vs. 28-day chronic balance, weekly cardio-minutes goal (hard minutes count twice), sport-filterable workout logs with expandable HR zones/pace/elevation/SpO₂ & Flex-HR calorie burn |

> **Not a medical device.** MiBand+ is a wellness and training tool. Its numbers are estimates.

---

## Install

MiBand+ is in beta. Builds come from GitHub Actions on this repo.

### Android

1. Download the `.apk` from the **[latest release](https://github.com/roshanr2706/miband-plus/releases)**. For the newest build, use the **[nightly](https://github.com/roshanr2706/miband-plus/releases/tag/nightly)** (`miband-pulse-nightly-android.apk`).
2. Open it and allow installs from your browser or file manager.

MiBand+ has its own app ID, so it installs next to MiBand Pulse instead of replacing it. Releases and nightlies are signed with the same key, so updates install over each other and keep your data.

To get updates automatically, add `https://github.com/roshanr2706/miband-plus` in [Obtainium](https://github.com/ImranR98/Obtainium) and turn on **Include prereleases**.

### iOS

Download the unsigned `.ipa` from the [releases](https://github.com/roshanr2706/miband-plus/releases) and sideload it with AltStore or Sideloadly, using a free Apple ID. See the [iOS sideload guide](docs/ios-sideload.md#english-guide).

### First-time Mi account setup

1. Open **Settings → Mi Fitness Account**, enter your Xiaomi Email/Phone/ID and Password, and tap **Sign In to Mi Account**.
2. Complete **Email or SMS OTP (2FA)** or **Captcha** inline if Xiaomi prompts for verification.
3. MiBand+ auto-detects your regional Mi Health shard (e.g. `sg`, `cn`, `us`, `de`, `ru`, `i2`), pulls today's metrics in seconds, and finishes a **60-day background backfill** for your personal baselines.

### Self-hosting

MiBand+ is focused on the phone app. To run the web app on your own server (Docker or Node.js), follow MiBand Pulse's [self-hosting guide](https://github.com/chiehmin/miband-pulse/wiki/Architecture-and-Self-Hosting).

---

## Privacy

- Your Xiaomi login and health data go only to Xiaomi's own servers (`account.xiaomi.com`, `*.hlth.io.mi.com`). Your health history stays on your phone in SQLite. A backup file is not encrypted and holds your health data, but never your Xiaomi sign-in or account ID.
- Xiaomi session tokens are encrypted with the Android Keystore or the iOS Keychain. Your password is never saved.
- MiBand+ builds send no analytics. The only other request is the update check against this repo's GitHub releases.

---

## Credits and license

- **MiBand Pulse** by [Chieh-Min Wang (chiehmin)](https://github.com/chiehmin) is the project MiBand+ is built on: [github.com/chiehmin/miband-pulse](https://github.com/chiehmin/miband-pulse). If you like MiBand+, please star and support the original.
- Xiaomi sign-in and request signing were inspired by [better-mi-fitness-sync](https://github.com/ilyasaftr/better-mi-fitness-sync).
- **License:** [CC BY-NC-SA 4.0](LICENSE), the same as MiBand Pulse. The original work is copyright © 2026 Chieh-Min Wang; MiBand+ changes are shared under the same license. No commercial use.
- **Development:** `npm test`, `npm run typecheck`, `npm run build` and `npm run build:mobile`. Contributor notes are in [AGENTS.md](AGENTS.md).
