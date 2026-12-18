# Glassblower's Kiln

Time your exhale to shape hot glass. Blink twice to lock the silhouette and watch it cool. A webcam and [Presage SmartSpectra](https://github.com/Presage-Security/SmartSpectra) supply the controls after setup. The camera-free preview lets you try the same kiln with simulated input.

[**Watch the original webcam run**](https://youtu.be/M0yoJ3FmlnU) · [**Download the 42-second v1.1 tour**](https://github.com/cyber6058/glassblowers-kiln/releases/download/v1.1.0/glassblowers-kiln-four-commissions.mp4) · [DEV Round Two entry](https://dev.to/cyber6058/glassblowers-kiln-a-100-hands-free-biometric-glassblowing-studio-powered-by-presage-smartspectra-3fem)

![Four vessels made by the game's renderer using simulated input, from a simple cup to a double gourd](docs/four-commissions.jpg)

## Try it in a minute

Use Node.js 20 or later on a desktop with a supported native SDK runtime. The lockfile pins SmartSpectra 3.5.0. Tested on Windows x64 with Node.js 24.

```sh
git clone https://github.com/cyber6058/glassblowers-kiln.git
cd glassblowers-kiln
npm ci
npm start
```

Open [127.0.0.1:3847](http://127.0.0.1:3847) in one browser tab. In Windows PowerShell, use `npm.cmd` if script execution is restricted.

- **Preview** — Choose **Try preview without camera or key**. Leave camera consent unchecked. Wait for the moving band, then tap **F** to blow and **F** again to ease off. Tap **B** twice about half a second apart to begin annealing. The preview sends two simulated blink samples through the game's double-blink detector. **Resume auto** restores the simulated breath wave.
- **Webcam** — Get a [Presage API key](https://physiology.presagetech.com/), select a camera, enter the key and opt in. Choose **Start Live SmartSpectra Studio**. Frame your face and upper chest in steady light. You can optionally run **Check Device Readiness**, which also opens the camera. The server reads `SMARTSPECTRA_API_KEY` from your environment or a local `.env` if the key field is empty.
- **Local video** — With consent from the person in the recording, enter an absolute video file path along with the API key and opt in. Start the studio to send the file to the local SDK through `useFile()`. The badge distinguishes video from webcam and preview. The demo screen recordings show the UI and cannot serve as face-and-chest source clips.

## Playing the four commissions

The two gold marks show the target width where the band crosses the glass. A comfortable exhale adds volume at that height. On a later pass, ease off to let overblown glass draw back. There is no countdown. Skip a pass whenever you want.

| Commission | Where to add air | Where to ease off |
| --- | --- | --- |
| Kyoto Tea Vessel | Across the wide belly | When the rim meets the outline |
| Tidepool Lantern | Low on the vessel | Along the narrow collar |
| Starlight Amphora | At the high shoulder | Through the neck below the flared lip |
| Imperial Double Gourd | Each lobe separately | At the waist between the lobes |

![The double gourd during a sandbox session. The moving band crosses the lower lobe and the cue calls for less air.](docs/shape-the-gourd.jpg)

The kiln suggests annealing at 91% fidelity. You can lock the shape earlier. Let cooling finish to build clarity. The score combines **60% silhouette fidelity**, **25% clarity** and **15% symmetry**. Fidelity accounts for both average contour error and the largest local miss. Symmetry estimates how even the profile is from slice to slice. The glass rotates around a shared axis.

**Calm Sanctuary** opens a freeform kiln with no target or displayed grade. In either mode you can save a finished vessel as a PNG or move on to another piece.

## Controls

| Input | Effect |
| --- | --- |
| Exhale / ease off | Shape / settle the glass under the moving band |
| Two blinks 220–1,250 ms apart | Advance one stage, with a 1.6 s cooldown between pairs |
| Space or Enter on the kiln | Advance. On a button these keys activate the focused control |
| 1–4 or arrow keys in the commission list | Start a different commission |
| M | Toggle the kiln soundscape |
| F / B in preview | Toggle manual air / send one simulated blink |
| High Contrast / Motion Reduced | Improve contrast / reduce decorative motion |

![A simulated first blink arms the control, a second starts cooling, then the double gourd appears on its plinth.](docs/blink-and-anneal.gif)

## How the signals change the glass

- [SDK bridge](src/sdk-bridge.js) decodes SmartSpectra samples locally. [HTTP server](src/server.js) sends metrics and camera guidance over a loopback event stream.
- [Signal engine](src/signals.js) derives airflow from a falling chest or abdomen trace. Breathing pace, pulse relative to a rolling baseline and movement smoothness contribute to composure. This affects kiln temperature, the ambient hum and clarity. A smile or surprise selects a warm or violet glaze. Otherwise composure selects the palette. HRV and EDA are displayed when available.
- [Kiln simulation](src/kiln.js) models 28 slices. Each mold has a different tool width, sweep speed and response to excess airflow. The [canvas studio](public/app.js) renders the changing profile and shows the first and second blink separately. A stalled input stream pauses the simulation.

## Demo and tests

The [original webcam MP4](https://github.com/cyber6058/glassblowers-kiln/releases/download/v1.0.0/glassblowers-kiln-live-demo.mp4) shows consent, live SDK signals, the original scoring system and a wipe. The [v1.1 tour](docs/glassblowers-kiln-four-commissions.mp4) includes seven seconds from that recording at 0:03. The four new challenges and freeform scenes use scripted sandbox inputs. The labels show which sections are sped up. At 0:28 the simulated blink pair and cooling play at normal speed.

Run `npm test` for the signal, physics, consent, teardown, retry and local HTTP tests. They use synthetic traces and SDK doubles. The [craft regression test](tests/craft.test.js) compares a fixed rhythm with a player following only the visible cues. The fixed rhythm earns S on at most one vessel. Following the cues can earn S on all four.

## Consent and data handling

The studio is a creative game. It makes no clinical measurements for medical decisions. Breathe normally and take breaks as needed.

1. Live capture and camera readiness require explicit consent before the server opens the device. Preview runs a signal generator and requires no camera permission.
2. The local native SDK processes frames. The app never records, uploads or sends raw frames to the browser. Presage handles authentication and credit checks. Optional SDK diagnostics are off by default. Opting in permits aggregate session and readiness diagnostics associated with your account. No third-party AI service processes your session.
3. Use a trusted local machine. One process serves one active studio on loopback. Rolling signals, session controls and gallery contents stay in memory. **Stop Camera & Wipe** clears the browser, revokes the session, releases the native SDK and ignores stale callbacks. If teardown cannot be confirmed, the studio offers a retry. An active session also shuts down after its last event stream has been disconnected for three seconds.
4. Saved PNGs, source videos and any key you configured in an environment variable or `.env` remain yours to delete. The game does not persist a key entered in the setup form.

Submitted to the [Presage SmartSpectra SDK Challenge, Round Two](https://dev.to/challenges/presage-2026-12-09) for Best Game or Interactive Experience and Best Accessibility or Wellbeing Use. Developed with AI coding assistance.
