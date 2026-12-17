<div align="center">

<img src="packages/web/public/icon.svg" alt="MiBand Pulse Logo" width="88" height="88" />

# MiBand Pulse

**Unlock the full physiology potential of your Xiaomi Mi Band — a free, open-source Android & iOS mobile app powered by transparent sports science, with zero subscriptions.**

[English](README.md) · [繁體中文](README.zh-TW.md)

**[Website](https://cmwang.dev/miband-pulse/)** · **[Live Demo](https://cmwang.dev/miband-pulse/demo/)** · **[Download APK / IPA](https://github.com/chiehmin/miband-pulse/releases/latest)** · **[Metrics & Formulas Wiki](https://github.com/chiehmin/miband-pulse/wiki/Metrics-and-Algorithms)** · **[Algorithms (in repo)](docs/algorithms.md)** · **[iOS Sideload Guide](docs/ios-sideload.md#english-guide)**

[![Latest Release](https://img.shields.io/github/v/release/chiehmin/miband-pulse?style=flat&label=Release&color=10b981)](https://github.com/chiehmin/miband-pulse/releases/latest)
[![CI & Docker](https://img.shields.io/github/actions/workflow/status/chiehmin/miband-pulse/ci.yml?style=flat&label=CI%20%26%20Docker)](https://github.com/chiehmin/miband-pulse/actions)
[![License: CC BY-NC-SA 4.0](https://img.shields.io/badge/License-CC%20BY--NC--SA%204.0-6b7280?style=flat)](LICENSE)
[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-PayPal-f59e0b?style=flat&logo=paypal&logoColor=white)](https://www.paypal.com/ncp/payment/9DTDTDPS7HE38)

</div>

---

## Screenshots

<p align="center">
  <img src="docs/screenshots/readme-hero.png" alt="MiBand Pulse — Desktop &amp; Mobile Today Dashboard (Dark Theme)" width="100%" />
  <br />
  <sub><b>Today Dashboard (Dark)</b> · Recovery, Strain &amp; Sleep rings, Overnight HRV, Resting HR, SpO₂, Health Monitor Radar, Sleep Depth &amp; HR + Steps Curve</sub>
</p>

<p align="center">
  <img src="docs/screenshots/readme-mobile.png" alt="MiBand Pulse — Mobile App 4-Tab Overview (Today, Trends, Activity &amp; Settings)" width="100%" />
  <br />
  <sub><b>Standalone Mobile App (4 Tabs · Android / iOS)</b> · Today (Dark), Trends &amp; 7D/30D Compare (Light), Activity &amp; VO₂ max (Dark), and Mi Cloud Settings (Dark)</sub>
</p>

<p align="center">
  <img src="docs/screenshots/readme-trends.png" alt="MiBand Pulse — Desktop 30-Day Baseline Trends &amp; Comparison (Light Theme)" width="100%" />
  <br />
  <sub><b>Long-Term Trends (Light)</b> · Today vs. 7D vs. 30D Baseline Table, 30-Day Recovery vs. Strain, Overnight HRV, Resting HR &amp; Stress × HRV Correlation</sub>
</p>

---

## Why MiBand Pulse?

Modern Xiaomi wearables (like **Mi Band 11** / **Mi Band 10 Pro** and Xiaomi watches) already capture rich raw signals — continuous heart rate, resting HR, daytime stress, sleep stages, SpO₂, workouts, and overnight **HRV** — yet the default companion app leaves two gaps:

1. **Missing readiness, stress & training load insights:** Official Mi Fitness lacks baseline-driven HRV Recovery, Health Monitor anomaly alerts, Stress × HRV correlation, Banister TRIMP Strain, ACWR weekly load balance, Today vs. 7D/30D baseline tables, and elevation-aware VO₂ max / Fitness Age.
2. **Restricted Apple Health bridge on iOS:** Overnight HRV and complete readiness data are not exported to Apple Health, preventing iPhone users from feeding band metrics into third-party analytics apps.

### What MiBand Pulse Calculates

Every metric is implemented transparently in [`packages/core/src/analytics/`](packages/core/src/analytics) and organized across **4 clean tabs** (`Today`, `Trends`, `Activity`, `Settings`):

| Metric | What It Measures |
|---|---|
| **Recovery (`0–100%`) & 7-Day HRV Status** | Overnight `ln(HRV)` (45%), resting HR (30%; the band's own value, else the lowest steady 15-min stretch of sleeping HR), Sleep Score (25%) & low-SpO₂ penalty vs. your 60-day baseline, plus a 7-day HRV adaptation band. Bands without HRV use resting HR (45%), Sleep (30%), overnight breathing rate vs. baseline (15%) & HR low point timing (10%), and HRV cards are hidden |
| **Health Monitor (Body Anomaly Radar)** | Watches 4 overnight vitals (RHR, `ln(HRV)`, median SpO₂ ≥3 readings & breath rate) vs. your MAD-Winsorized 60-day baseline; escalates `Watch` / `Alert`, auto-caps target strain at `0–25%` on Alert, and shields marginal noise during jet lag |
| **Cardiovascular Strain (`0–100%` / `0–21`)** | Sex-specific Banister exponential TRIMP with quadratic light-movement ramp, 15-min off-wrist protection, 5 HR zones & ambient hourly steps overlay, plus Xiaomi-rated active minutes (today & 7 days) and stand hours when the band reports them |
| **Sleep Score, Depth & Jet-Lag Guard** | Bedtime/wake-up times & daytime naps (35% sleep-debt credit), Borbély Process S dynamic need, Deep/REM/efficiency, latency, awakenings, regularity (10% of the score once 4+ recent nights exist; social jetlag), breathing rate & jet-lag protection, plus a bedtime planner (tonight's bedtime from sleep need, debt and your usual or chosen wake time) |
| **Autonomic Daytime Stress & HRV Link** | Proprietary Whoop-style non-exercise 15-min `p25` floor-HR model vs. 60-day RHR/HRR with per-bin step compensation from minute-level steps (hourly totals as fallback), cross-midnight 45m workout EPOC (detected activities count as workouts) & unlogged-exercise filtering (switchable to Xiaomi native in Settings), plus Stress × Next-Day HRV correlation |
| **Habit Journal** | Tick yesterday's habits each morning (alcohol, late meal, caffeine after 2 pm, screens in bed, or your own); after 21 logged days, next-day resting HR, sleep score and recovery are compared with and without each habit |
| **Phone Notifications** | Optional, each off by default (Android/iOS app only): recovery ready after the morning sync, a reminder at tonight's planned bedtime, strain target reached, and warning signs from the health monitor; once a day each, sent on the phone with no server involved |
| **Weekly Plan & Sunday Recap** | Editable Monday–Sunday targets for cardio minutes (default 150), average strain (35%) and bedtime consistency (±30 min); progress all week on Today and a recap on Sunday with average sleep and recovery |
| **Plain-Words Daily Summary** | A short rule-based paragraph at the top of Today: recovery headline, up to two reasons (HRV or resting HR off baseline, short or good sleep) and one piece of advice from the strain target and health monitor; deterministic and fully offline |
| **Android Home Screen Widget** | Today's recovery (zone-coloured), strain and sleep score on the home screen, refreshed after every sync; light/dark aware, labels in your app language, tap to open the app |
| **Body Age (estimate)** | Weekly estimate on the Activity tab: starts between your age and fitness age, then adjusted for resting HR, sleep regularity, daily steps and weekly cardio minutes, with an 8-week trend and each factor's effect in years. Labelled as an estimate, not a medical measure |
| **Today vs. 7D vs. 30D Comparison** | Leakage-free `[D-7..D-1]` & `[D-30..D-1]` comparison table across 9 recovery & activity metrics with polarity-aware deltas |
| **Elevation-Aware VO₂ max & Fitness Age** | Flat outdoor run (ACSM) & brisk walk (Rockport) calibration with automatic hill & forgotten-timer filtering, per-workout VO₂ max & FRIEND age norms |
| **Automatic Activity Detection** | Finds exercise you didn't log: 10+ minutes at or above 50% of heart rate reserve (dips under 3 min don't break it; sleep & logged workouts skipped), with strain, zones, average HR, a walk/run/cardio guess from step cadence and the band's own active-minute check; confirm, change type or dismiss each one |
| **Training Load (ACWR) & Workouts** | 7-day acute vs. 28-day chronic balance, weekly Z2+ cardio goal, sport-filterable workout logs with expandable HR zones/pace/elevation/SpO₂ & Flex-HR calorie burn |

### Spotlight: Health Monitor (Body Anomaly Radar)

Multi-vital autonomic shifts often appear **1–2 days before** you feel feverish or overtrained. Every morning, [`calculateHealthMonitor`](packages/core/src/analytics/healthMonitor.ts) screens four overnight signals against your personal 60-day MAD-Winsorized baseline (requiring `≥ 7` baseline days to avoid first-week false alarms):

- **4 Tracked Overnight Signals:** Resting HR (`z ≥ +1.5 / +2.0` & `+3 / +4 bpm`), overnight `ln(HRV)` (`z ≤ -1.0 / -1.5`), overnight median SpO₂ (`< 95% / < 94%` or `≥ 2.5%` personal drop), and respiratory rate (`≥ 20 / ≥ 21 br/min` or personal spike).
- **Tiered Alerts & Auto Strain Cap:** Escalates cleanly across `Normal` → `Watch Closely` → `Rest Advised` (`alert`). When `Rest Advised` triggers, today's **Target Strain automatically caps at `0–25%` (`0.0–5.3`)**.
- **Cross-Timezone Jet-Lag Protection:** During flights crossing `≥ 3 hours` of timezone offset, marginal RHR/HRV-only `Watch` alerts are suppressed while all `Alert`, SpO₂, and respiratory-rate alerts remain active.
- 👉 **[Preview an Alert Day in the Live Demo](https://cmwang.dev/miband-pulse/demo/nightly/?lang=en&preview=alert)** · 📖 **[Full Radar Thresholds & Rules (Wiki)](https://github.com/chiehmin/miband-pulse/wiki/Metrics-and-Algorithms#8-health-monitor-body-anomaly-radar)**

> 📖 **Full Equations & Thresholds:** Read the **[GitHub Wiki — Metrics & Algorithms](https://github.com/chiehmin/miband-pulse/wiki/Metrics-and-Algorithms)**.

> **Disclaimer:** MiBand Pulse is an open-source wellness and training analytics tool, **not a medical device**.

---

## Quick Start (Android & iOS App)

Install MiBand Pulse directly on your phone. Your 155-day HR/SpO₂/stress history and 1-year sleep/workout history stay locally on your device in SQLite, with Xiaomi credentials secured in **Android Keystore (AES-256-GCM) / iOS device-only Keychain**.

### Android (`.apk`)
- 👉 **[Download Latest Signed Android APK](https://github.com/chiehmin/miband-pulse/releases/latest)** · ✨ **[Add Stable Channel to Obtainium](https://apps.obtainium.imranr.dev/redirect?r=obtainium%3A%2F%2Fapp%2F%257B%2522id%2522%253A%2522dev.cmwang.mibandpulse%2522%252C%2522url%2522%253A%2522https%253A%252F%252Fgithub.com%252Fchiehmin%252Fmiband-pulse%2522%252C%2522author%2522%253A%2522chiehmin%2522%252C%2522name%2522%253A%2522MiBand%2520Pulse%2522%252C%2522additionalSettings%2522%253A%2522%257B%255C%2522includePrereleases%255C%2522%253Afalse%252C%255C%2522fallbackToOlderReleases%255C%2522%253Atrue%252C%255C%2522apkFilterRegEx%255C%2522%253A%255C%2522miband-pulse-%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B-android%255C%255C%255C%255C.apk%2524%255C%2522%257D%2522%257D)**
- Signed with a persistent release key — future versions notify you in-app and upgrade cleanly in place without losing history or login.

### iOS (`.ipa` via AltStore)
- ✨ **[One-Tap Add to AltStore](https://cmwang.dev/miband-pulse/#altstore-source)** (`https://cmwang.dev/miband-pulse/altstore-source.json`)
- 👉 **[Download Latest Unsigned iOS IPA](https://github.com/chiehmin/miband-pulse/releases/latest)** · 📖 **[Full iOS Sideloading Guide](docs/ios-sideload.md#english-guide)**
- Uses a free Apple ID (no paid Developer account required) via **AltStore** or **Sideloadly**, with Wi-Fi auto-refresh via AltServer.

### First-Time Mi Account Setup
1. Open **Settings → Mi Fitness Account**, enter your Xiaomi Email/Phone/ID and Password, and tap **Sign In to Mi Account**.
2. Complete **Email or SMS OTP (2FA)** or **Captcha** inline if Xiaomi prompts for verification.
3. MiBand Pulse auto-detects your regional Mi Health shard (e.g. `sg`, `cn`, `us`, `de`, `ru`, `i2`), pulls today's metrics in seconds, and finishes a **60-day background backfill** for your personal baselines.

<details>
<summary><b>🧪 Nightly Builds (Pre-release Testing)</b> — Rolling preview APK (Obtainium), iOS AltStore &amp; Web Demo Nightly</summary>

Nightly builds are published automatically after passing CI + Android Emulator smoke tests, display `vX.Y.Z-nightly+<sha>` in Settings, and never affect stable updates:
- **Web Demo Nightly** *(live preview of `main`)*: https://cmwang.dev/miband-pulse/demo/nightly/
- **Nightly Pre-release:** https://github.com/chiehmin/miband-pulse/releases/tag/nightly
- **Android Nightly (Obtainium One-Tap):** [Add Nightly to Obtainium](https://apps.obtainium.imranr.dev/redirect?r=obtainium%3A%2F%2Fapp%2F%257B%2522id%2522%253A%2522dev.cmwang.mibandpulse%2522%252C%2522url%2522%253A%2522https%253A%252F%252Fgithub.com%252Fchiehmin%252Fmiband-pulse%2522%252C%2522author%2522%253A%2522chiehmin%2522%252C%2522name%2522%253A%2522MiBand%2520Pulse%2520Nightly%2522%252C%2522additionalSettings%2522%253A%2522%257B%255C%2522includePrereleases%255C%2522%253Atrue%252C%255C%2522fallbackToOlderReleases%255C%2522%253Atrue%252C%255C%2522filterReleaseTitlesByRegEx%255C%2522%253A%255C%2522%255ENightly%2520Preview%255C%2522%252C%255C%2522releaseTitleAsVersion%255C%2522%253Atrue%252C%255C%2522versionExtractionRegEx%255C%2522%253A%255C%2522%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B%255C%255C%255C%255C.%255B0-9%255D%252B-nightly%255C%255C%255C%255C%252B%255B0-9%255D%252B%255C%2522%252C%255C%2522versionDetection%255C%2522%253Atrue%252C%255C%2522refreshBeforeDownload%255C%2522%253Atrue%252C%255C%2522apkFilterRegEx%255C%2522%253A%255C%2522miband-pulse-nightly-android%255C%255C%255C%255C.apk%2524%255C%2522%257D%2522%257D) · Direct APK: [`miband-pulse-nightly-android.apk`](https://github.com/chiehmin/miband-pulse/releases/download/nightly/miband-pulse-nightly-android.apk)
- **iOS Nightly (AltStore):** [One-Tap Nightly Channel on Website](https://cmwang.dev/miband-pulse/#nightly-channel) · Direct IPA: [`miband-pulse-nightly-ios-unsigned.ipa`](https://github.com/chiehmin/miband-pulse/releases/download/nightly/miband-pulse-nightly-ios-unsigned.ipa)
- **iOS Nightly AltStore Source URL** *(AltStore → Sources → `+`)*:
  ```text
  https://cmwang.dev/miband-pulse/altstore-nightly-source.json
  ```
- **Docker Nightly** *(`linux/amd64` &amp; `linux/arm64`, also aliased as `:main`)*: `ghcr.io/chiehmin/miband-pulse:nightly`

</details>

### Optional: Self-Hosted Web App (Docker / Node.js)

Need 24/7 background sync, multi-user accounts, a browser Web App (add to home screen in Chrome or Safari without 7-day refreshes), or Apple Health HRV export via iOS Shortcuts? You can optionally self-host via Docker or Node.js (`linux/amd64` & `linux/arm64`) — see the **[Self-Hosting Guide (Wiki)](https://github.com/chiehmin/miband-pulse/wiki/Architecture-and-Self-Hosting)** or expand the quick snippet below:

<details>
<summary><b>Quick Docker Compose snippet</b></summary>

```yaml
services:
  miband-pulse:
    image: ghcr.io/chiehmin/miband-pulse:latest
    pull_policy: always
    restart: unless-stopped
    ports:
      - "127.0.0.1:3000:3000"
    environment:
      - TZ=Asia/Taipei
      - API_AUTH_PASSWORD=
    volumes:
      - ./data:/app/data
```

Start with `docker compose up -d` and open `http://localhost:3000`.

</details>

---

## Privacy & Security

- **Zero third-party health servers:** Your Mi credentials and health data connect **only** to official Xiaomi endpoints (`account.xiaomi.com`, `sts-hlth.io.mi.com`, `hlth.io.mi.com`, `*.hlth.io.mi.com`). Mobile `MiHttpPlugin` enforces HTTPS + domain allowlisting and strips auth headers across redirects.
- **Encrypted credentials at rest:** Xiaomi session tokens are encrypted using **Android Keystore (AES-256-GCM) / iOS device-only Keychain** (excluded from backups) on mobile, or **AES-256-GCM** encrypted credential storage inside SQLite on self-hosted servers (using a local `0600` secret key). Your Xiaomi password is never saved to disk.
- **Optional cookieless usage stats:** To count active installs and upgrades, the app sends anonymous heartbeats to [Umami](https://umami.is/) — `install` once on first open, `app_updated` once per version upgrade (`from_version` → `version`), and (once Xiaomi setup & sync finish) at most one `daily_active` per day and one `monthly_active` per month — tagged with a **random install ID** generated locally (self-hosted servers use one random instance ID). `daily_active` includes platform, normalized app version (e.g. `0.2.3` or `0.2.3-nightly`), UI language/theme, screen resolution, Mi cloud region, resolved public wearable model name (e.g. `Xiaomi Smart Band 11 NFC`, or whitelisted `miwear.watch.*` slug fallback — never serial/MAC/nickname), 7-day workout count, whether overnight HRV is available, and a coarse install-age bucket. Ad-hoc events report Mi login step outcomes (`success` / `challenge` / coarse error category), deduplicated sync error categories, and manual region switches. Requests go directly to Umami Cloud first and only fall back to an author-hosted Cloudflare Workers relay (`mp-edge.chiehmin18.workers.dev`) forwarding the identical anonymous payload when Umami Cloud is unreachable. No cookies, and never any Xiaomi ID, email, device serial/MAC, or raw health data. The app also checks GitHub Releases for updates. You can toggle off anonymous analytics anytime in **Settings**.

---

## Support, Acknowledgments & License

- ☕ **[Buy Me a Coffee via PayPal](https://www.paypal.com/ncp/payment/9DTDTDPS7HE38)** *(optional — MiBand Pulse is 100% free, open-source, and ad-free)*
- **Acknowledgments:** Xiaomi Passport crypto (`SkippedRC4`, `MiCloudSigner`, STS `clientSign`) and payload keys were inspired by [better-mi-fitness-sync](https://github.com/ilyasaftr/better-mi-fitness-sync).
- **Development:** Run `npm test`, `npm run typecheck`, `npm run build`, and `npm run build:mobile` — full build & mobile dev commands are documented on the [Wiki](https://github.com/chiehmin/miband-pulse/wiki/Architecture-and-Self-Hosting#local-development--mobile-builds).
- **License:** Copyright © 2026 **Chieh-Min Wang (chiehmin)** — licensed under **[CC BY-NC-SA 4.0](LICENSE)** (Attribution-NonCommercial-ShareAlike 4.0 International).
