---
title: "Glassblower's Kiln: A 100% Hands-Free Biometric Glassblowing Studio Powered by Presage SmartSpectra SDK"
published: false
tags: devchallenge, presagechallenge
cover_image: https://raw.githubusercontent.com/cyber6058/glassblowers-kiln/main/docs/exhibit-celadon.jpg
---

*This is a submission for the [Presage SmartSpectra SDK Challenge: Round Two](https://dev.to/challenges/presage-2026-12-09)*

## What I Built

**Glassblower's Kiln** turns your webcam into a 100% hands-free Venetian glassblowing studio and paced-breath sanctuary.

Instead of plotting clinical numbers on another dashboard, your real-time physiological signals from the **Presage SmartSpectra Node.js SDK** become physical studio instruments:

- **Your breath is the blowpipe:** Real-time chest/abdomen breathing traces inflate molten glass inside a 60fps HTML5 Canvas furnace. Steady exhales expand the glowing vessel smoothly toward golden commission blueprints (*Kyoto Tea Vessel*, *Tidepool Lantern*, *Starlight Amphora*, *Imperial Double Gourd*); rushed, jerky breathing introduces molten surface ripples.
- **Your composure is the kiln temperature:** Paced breathing (`5–11 BPM`) and a steady pulse near your rolling baseline cool the furnace into a golden annealing band (`~860°C`), turning cloudy molten glass crystal clear.
- **Your expression & autonomic tone are the glaze chemistry:** Calm composure fires **Celadon Jade** or **Cobalt Opal**; a genuine smile warms the glass into **Ruby Ember**; surprise infuses **Aurora Pearl**.
- **Your blink is your hands-free pedal:** A debounced **double-blink** advances cleanly through `Gather → Blow & Shape → Anneal → Exhibit → Next Vessel`, letting players craft an entire collection without ever touching a keyboard or mouse.

The studio offers two modes:
1. **Craft Challenge** — Shape four increasingly intricate vessel silhouettes scored on Silhouette Fidelity, Crystal Clarity, and Symmetry, then export finished glasswork as PNG keepsakes.
2. **Calm Sanctuary** — A score-free, organic breathing sculpture space with procedural Web Audio kiln hum and breath airflow soundscapes designed for restorative pacing.

## Demo

![Glassblower's Kiln — Grade S Celadon Jade Vessel with Live SmartSpectra Signals](https://raw.githubusercontent.com/cyber6058/glassblowers-kiln/main/docs/exhibit-celadon.jpg)

![Glassblower's Kiln — Live Molten Glass Blowing Driven by Real-Time Breathing, Pulse & EDA](https://raw.githubusercontent.com/cyber6058/glassblowers-kiln/main/docs/live-blowing.jpg)

**Full Live Webcam Demo Video (1:58 — uncut live run with Presage SmartSpectra SDK v3.5.0):**
- [Watch / Download Full Live Demo Video (MP4 on GitHub Releases)](https://github.com/cyber6058/glassblowers-kiln/releases/download/v1.0.0/glassblowers-kiln-live-demo.mp4)
<!-- Optional: if you also upload the MP4 to YouTube (Unlisted/Public), replace this comment with {% youtube YOUR_YOUTUBE_VIDEO_ID %} for an inline player right inside DEV! -->

What you see in the live capture:
- **0:00–0:07** Explicit **Camera Consent & Privacy Gate** (API key masked, SDK telemetry off by default, zero camera activation until confirmed).
- **0:07–0:16** Live SmartSpectra `validationStatus` coaching (*"Place more of the chest in view."* → *"Hold still and record."*) and green **`● LIVE SMARTSPECTRA SDK`** lock.
- **0:16–1:25** Real-time **Pulse waveform (65–68 BPM)**, **Breathing waveform (19.2 → 10.1 BPM)**, and **EDA Proxy** driving molten glass expansion, thermal ripples, kiln temperature (`904°C → 836°C`), glaze shift (`Cobalt Opal → Celadon Jade`), and fidelity climbing from `54% → 98%`.
- **1:35–1:50** **Anneal → Exhibit** crystallization revealing a **Grade S (99/100) Celadon Jade Kyoto Tea Vessel** (`Fidelity 98% · Clarity 100% · Symmetry 99%`).
- **1:50–1:58** One-click **`Stop Camera & Wipe`** immediately shutting down the camera and wiping all in-memory state.

## Code

{% github cyber6058/glassblowers-kiln %}

## How It Responds to Human Signals

Glassblower's Kiln runs `@smartspectra/node-sdk` natively on the user's machine (`src/sdk-bridge.js`) and streams normalized physiological states over localhost Server-Sent Events (`src/server.js`) into a shared physics simulation (`src/kiln.js`):

1. **Continuous Breath Airflow (`breathing.upperTrace`, `breathing.lowerTrace`)**: A rolling window computes normalized slope and smoothness (jerk). Falling trace phases drive blowpipe airflow into the molten gather; smoothness prevents thermal wobble on the glass wall.
2. **Thermal Equilibrium & Annealing (`breathing.rate`, `cardio.pulseRate`, `cardio.hrv`)**: Rather than judging against fixed medical norms, `BiometricStateEngine` (`src/signals.js`) builds an in-memory rolling median baseline of the player's own pulse during the session. Paced breathing (`5–11 BPM`) plus low upward pulse drift cools kiln heat (`820°C–1150°C`), accelerating annealing clarity and softening the ambient Web Audio furnace hum.
3. **Glaze Chemistry (`face.expression`, `eda.trace`)**: Dominant facial expression scores and composure select real-time glass shaders (`Celadon Jade`, `Cobalt Opal`, `Amber Sun`, `Ruby Ember`, `Aurora Pearl`), while live EDA trace readings surface once SmartSpectra's ~35-second warm-up completes.
4. **Hands-Free Stage Transitions (`face.blinking`)**: Rising-edge blink events pass through a deliberate double-blink state machine (`220ms–1250ms` inter-blink window + `1600ms` refractory debounce) so natural involuntary blinks never cause accidental stage skips.
5. **Graceful Signal Guidance (`validationStatus`)**: Every SmartSpectra validation status code (dim light, chest framing, excessive movement, low FPS) maps to gentle plain-English coaching in the studio bar, plus clean recovery for `kSustainedLowFrameRate`.

## Prize Categories

I am entering Glassblower's Kiln in **both** optional prize categories (in addition to Overall Winner):

- **Best Game or Interactive Experience:** A tactile, sensory-rich crafting game where physiology *is* the core physical mechanic—breath inflates glass, steadiness prevents warping, and expression alters glaze chemistry—complete with four progressive commissions, live contour blueprints, scoring, and keepsake PNG exports.
- **Best Accessibility or Wellbeing Use:** Designed from line one so users with limited hand mobility can play every stage completely hands-free via breath and double-blink, paired with full keyboard parity (`1–4`, `Space`, `M`), High Contrast and Reduced Motion toggles, and a pressure-free **Calm Sanctuary** breathing mode.

## Consent and Data Handling

Privacy and explicit consent are enforced architecturally, not just in copy:

- **Hard Consent Gate Before Camera Access:** The camera never opens on page load. Both `POST /api/session/start` and `POST /api/readiness` verify `consent === true` server-side and return HTTP `403` otherwise. Users can inspect the selected camera, optionally run `checkDeviceReadiness()`, or test with a local video file (`useFile()`) before starting.
- **On-Device Processing Only:** All pulse, breathing, HRV, blink, expression, and EDA signals are computed locally on the user's machine via `@smartspectra/node-sdk`. Raw camera frames are never recorded, written to disk, sent to the browser, or uploaded to third-party AI services.
- **Transparent Network Boundary & Opt-In Telemetry:** Presage servers are contacted only for API key authentication and credit checks required by the SDK. Diagnostic telemetry is **disabled by default** (`enableTelemetry: false`). Users may optionally check the telemetry box in the Consent Gate; as documented in SmartSpectra's privacy docs, when enabled, telemetry sends aggregate session/readiness diagnostics correlated to the authenticated Presage account (never raw video frames or measured physiological vitals).
- **Volatile RAM Only + One-Click Wipe:** Biometric waveforms, rolling baselines, and the session gallery live strictly in memory. Clicking the persistent **Stop Camera & Wipe** button immediately invokes `stopAsync()` and `destroy()` on the SDK, wipes all server and browser buffers, clears the in-memory API key input, and revokes session consent.
- **Non-Medical Creative Tool:** Glassblower's Kiln is purely a creative game and mindful breath ritual. It makes no medical, diagnostic, or clinical claims.

## Agent Session

Built iteratively with an AI coding agent after auditing the official `Presage-Security/SmartSpectra` Node.js SDK type definitions (`generated.d.ts`, `index.d.ts`, `device-readiness.md`, and `telemetry-and-privacy.md`) to avoid unsupported metric flags, handle Windows camera selection (`CameraSelection.byId` / `.default`), and verify the consent gate, SSE stream, physics engine, and wipe lifecycle with automated Node tests (`npm test`).
