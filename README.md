# Glassblower's Kiln

**A 100% hands-free biometric glassblowing studio and paced breath sanctuary powered by the [Presage SmartSpectra SDK](https://github.com/Presage-Security/SmartSpectra).**

Your real-time breath waveform inflates molten glass down a virtual blowpipe. Your breathing pace and pulse composure control kiln heat and crystal annealing clarity. Your facial expressions and electrodermal activity (EDA) shift glaze chemistry in real time. A deliberate double-blink advances every stage from **Gather -> Blow & Shape -> Anneal -> Exhibit** with zero hands required.

Built for the **DEV Presage SmartSpectra SDK Challenge: Round Two** targeting:
- **Best Game or Interactive Experience** (4 handcrafted vessel commissions with contour fidelity, crystal clarity, symmetry grading, and PNG keepsakes)
- **Best Accessibility or Wellbeing Use** (100% hands-free blink + breath operation, Open Calm Sanctuary mode, keyboard shortcuts, High Contrast mode, Reduced Motion mode, and procedural Web Audio pacing)

![Glassblower's Kiln — Completed Grade S Celadon Jade Vessel with Live SmartSpectra Signals](docs/exhibit-celadon.jpg)

![Glassblower's Kiln — Live Blow & Shape Stage with Real-Time Pulse, Breathing & EDA Waveforms](docs/live-blowing.jpg)

> **Live Demo Video (1:58):** [Watch on YouTube](https://youtu.be/M0yoJ3FmlnU) · [Download MP4 (GitHub Release v1.0.0)](https://github.com/cyber6058/glassblowers-kiln/releases/download/v1.0.0/glassblowers-kiln-live-demo.mp4)

---

## How Human Signals Drive the Kiln

| Presage SmartSpectra Signal | Studio Mechanic | Why It Feels Natural |
| --- | --- | --- |
| **Chest / Abdomen Breathing Trace** (`breathing.upperTrace` / `lowerTrace`) | Blowpipe airflow & molten glass inflation | Exhaling smoothly expands the glowing glass contour toward the golden commission blueprint; rushing creates heat ripples. |
| **Breathing Rate (BPM) & Pulse Stability** (`breathing.rate`, `cardio.pulseRate`) | Kiln temperature (`820°C–1150°C`) & Annealing clarity | Paced breathing (`5–11 BPM`) and a calm pulse near your rolling baseline cool the furnace into a golden annealing zone (`860°C`) that turns cloudy glass crystal clear. |
| **HRV (`cardio.hrv.rmssd`) & Arterial Trace** | Visual kiln heartbeat aura & ambient hum | Gives subtle somatic presence without distracting clinical dashboards. |
| **Facial Expressions & EDA Proxy** (`face.expression`, `eda.trace`) | Glaze chemistry (`Celadon Jade`, `Cobalt Opal`, `Amber Sun`, `Ruby Ember`, `Aurora Pearl`) | Calm composure fires cool Celadon or Cobalt glazes; smiling warms the glass into Ruby Ember; surprise infuses Aurora Pearl. *(Note: EDA trace activates after ~35s of steady tracking per SmartSpectra SDK design.)* |
| **Blink Detection** (`face.blinking`) | Hands-free stage control | A debounced **double-blink** (two deliberate blinks `220–1250ms` apart) advances from Gather -> Blow -> Anneal -> Exhibit -> Next Vessel without touching a mouse or keyboard. |
| **Validation Status Codes** (`validationStatus`) | Live framing & lighting guidance | Translates SDK codes (e.g., dim light, chest out of frame, excessive movement) into gentle plain-English hints. |

---

## Prerequisites

- **Node.js >= 20** (tested on Windows 11 with Node v24 + built-in webcam; `@smartspectra/node-sdk` ships prebuilt native runtimes for Windows `x64`, macOS `arm64`, and Linux `x64`/`arm64`)
- A **webcam** (or a local face+chest `.mp4` test clip via `useFile()`)
- A free **Presage SmartSpectra API key** from [physiology.presagetech.com](https://physiology.presagetech.com/)
  - *Tip for DEV challenge participants:* redeem promo code `PRESAGEDEV26` on the Presage portal for 2 free months of SmartSpectra Premium (first 250 redemptions, valid through Jan 4, 2027 UTC).

---

## Quick Start

```bash
git clone https://github.com/cyber6058/glassblowers-kiln.git
cd glassblowers-kiln
npm install
```

### Option A — Environment Variable or `.env` File (Recommended)

Copy `.env.example` to `.env` and set your key:

```bash
cp .env.example .env
# Edit .env and set SMARTSPECTRA_API_KEY=...
npm start
```

Or pass it directly in your shell:

```powershell
# PowerShell (Windows)
$env:SMARTSPECTRA_API_KEY="your_api_key_here"
npm.cmd start
```

```bash
# macOS / Linux
SMARTSPECTRA_API_KEY="your_api_key_here" npm start
```

Then open **http://127.0.0.1:3847** in your browser.

### Option B — Enter API Key in the Consent Gate UI

Run `npm start`, open **http://127.0.0.1:3847**, review the **Camera Consent & Privacy Gate**, select your camera (or enter a local video file path), paste your API key into the password field (kept strictly in RAM, never saved to disk), check the consent box, optionally run **Check Device Readiness**, and click **Start Live SmartSpectra Studio**.

### Testing Without a Live Camera (Judges / CI)

1. **Pre-recorded Video Mode (Real SmartSpectra SDK):** In the Consent Gate, enter the path to any local `.mp4` video showing a face and upper chest. The server uses `sdk.useFile(videoFile, { interframeDelayMs: 33 })` to run real SmartSpectra physiological processing on the file.
2. **Non-Live Preview Sandbox:** Click **Open Non-Live Preview Sandbox** to inspect the glassblowing canvas, accessibility modes, and HUD layout without an API key. The top badge clearly labels this mode `SANDBOX PREVIEW (NON-LIVE)`.

### Running Automated Tests

```bash
npm test
```

*(On Windows PowerShell with restricted script policies, use `npm.cmd test` and `npm.cmd start`.)*

---

## Controls & Accessibility

- **100% Hands-Free:** Breath shapes the glass; **double-blink** advances stages and cycles to the next commission.
- **Keyboard Equivalents:**
  - `1` – `4`: Switch vessel commission blueprint
  - `Space` / `Enter`: Advance stage (`Gather -> Blow -> Anneal -> Exhibit -> Next Vessel`)
  - `M`: Toggle procedural Web Audio soundscape
- **Visual Comfort:** One-click **High Contrast** and **Reduced Motion** toggles (also automatically honors `prefers-reduced-motion`).

---

## Architecture

```text
Webcam / Video File
       │
       ▼
@smartspectra/node-sdk (Local Native C++ Engine — on-device metrics)
       │  protobuf metrics + validationStatus + checkDeviceReadiness()
       ▼
src/sdk-bridge.js + src/signals.js
       │  Consent Gate (HTTP 403) + Breath/Composure/Glaze/Double-Blink Engine
       ▼  Server-Sent Events (/api/stream, 127.0.0.1 only)
public/app.js + src/kiln.js
       │  60fps HTML5 Canvas Molten-to-Crystal Kiln + Web Audio Soundscape
```

---

## Consent and Data Handling

1. **Explicit Opt-In Before Camera Access:** Neither the camera nor `checkDeviceReadiness()` ever activates on page load. Both `POST /api/session/start` and `POST /api/readiness` enforce `consent === true` server-side (returning HTTP `403` otherwise) and require checking the consent box in the **Camera Consent & Privacy Gate**.
2. **On-Device Physiological Processing:** All breathing traces, pulse rate, HRV, blink, expression, and EDA signals are computed locally on your machine by `@smartspectra/node-sdk`. Raw camera frames are never written to disk, never sent to the browser, and never uploaded to any third-party AI API.
3. **Network Boundary & Optional SDK Telemetry:**
   - Presage servers are contacted for API key authentication and credit/usage checks required by SmartSpectra SDK.
   - SmartSpectra's optional diagnostic telemetry is **explicitly disabled by default** (`enableTelemetry: false`). Users may opt in via the unchecked checkbox in the Consent Gate; per Presage's telemetry documentation, when enabled, telemetry sends aggregate session/readiness diagnostics correlated to your authenticated API account (never raw video frames or measured physiological vitals).
4. **Zero Persistence & One-Click Wipe:** All biometric waveforms, rolling baselines, and exhibited vessels live strictly in volatile RAM. Clicking the persistent **Stop Camera & Wipe** button immediately calls `stopAsync()` + `destroy()` on the native SDK handle, clears all server and browser buffers, unchecks consent, and resets the studio. Files are only written to disk if you explicitly click **Save Vessel PNG** to download your artwork.
5. **Non-Medical Disclaimer:** Glassblower's Kiln is an interactive creative craft game and mindful breathing ritual. It is **not** a medical device and must not be used for medical diagnosis, clinical monitoring, or treatment decisions.
