---
title: "Glassblower's Kiln: A 100% Hands-Free Biometric Glassblowing Studio Powered by Presage SmartSpectra SDK"
published: true
id: 5280368
url: https://dev.to/cyber6058/glassblowers-kiln-a-100-hands-free-biometric-glassblowing-studio-powered-by-presage-smartspectra-3fem
published_at: 2026-12-16T07:37:02Z
edited_at: 2026-12-18T02:56:15Z
tags: devchallenge, presagechallenge, javascript, a11y
cover_image: https://media2.dev.to/dynamic/image/width=1000,height=420,fit=cover,gravity=auto,format=auto/https%3A%2F%2Fdev-to-uploads.s3.us-east-2.amazonaws.com%2Fuploads%2Farticles%2Fysuqlus32iljkus3gm4g.jpg
---

*This is a submission for the [Presage SmartSpectra SDK Challenge: Round Two](https://dev.to/challenges/presage-2026-12-09)*

## What I Built

The hardest part of blowing a glass gourd is leaving the middle alone.

In **Glassblower's Kiln**, a band of hot glass travels up and down the vessel. Exhale as it crosses the lower bulb, ease off at the waist, then blow again for the smaller bulb. Keep blowing through the middle and the two bulbs merge. A few seconds later the band comes back, giving you another chance to narrow the waist.

![Four vessels shaped with simulated inputs, from the broad Kyoto Tea Vessel to the two lobes of the Imperial Double Gourd](https://raw.githubusercontent.com/cyber6058/glassblowers-kiln/v1.1.0/docs/four-commissions.jpg)

Each commission asks you to change your timing. The **Kyoto Tea Vessel** has a broad belly. The **Tidepool Lantern** swells low and tapers to a narrow collar. The **Starlight Amphora** moves the shoulder higher. The **Imperial Double Gourd** asks you to separate those two bulbs. The gold marks show the target width where the glass is hot.

Once you've set up the webcam, you can shape, anneal and exhibit a piece hands-free. A double blink starts cooling. At the exhibit, another takes you to the next piece.

## Demo

**[Watch the 42-second studio tour (MP4)](https://github.com/cyber6058/glassblowers-kiln/releases/download/v1.1.0/glassblowers-kiln-four-commissions.mp4)**

The live webcam excerpt at 0:03–0:10 comes from the original recording below. The new v1.1 sequences use scripted inputs so you can compare all four shapes. Some shaping passes are sped up. Watch at 0:28 for the double blink at normal speed.

![Simulated first and second blinks trigger annealing and the glass begins to cool](https://raw.githubusercontent.com/cyber6058/glassblowers-kiln/v1.1.0/docs/blink-and-anneal.gif)

**Original live SmartSpectra session (v1.0, 1:58)**

{% youtube M0yoJ3FmlnU %}

[YouTube](https://youtu.be/M0yoJ3FmlnU) · [Original MP4](https://github.com/cyber6058/glassblowers-kiln/releases/download/v1.0.0/glassblowers-kiln-live-demo.mp4)

This run shows camera consent, live framing feedback, the first vessel and the final wipe. It uses the original scoring system.

## Code

[Source and setup guide on GitHub](https://github.com/cyber6058/glassblowers-kiln) · [v1.1.0 release](https://github.com/cyber6058/glassblowers-kiln/releases/tag/v1.1.0)

With Node.js 20+ installed, run `npm ci` and `npm start` in the cloned repository. Open `http://127.0.0.1:3847`.

- **Preview** without a camera or API key. Pick a commission with **1–4**, press **F** to alternate between blowing and settling, then tap **B** twice about half a second apart to simulate two blinks.
- **Live** play uses a webcam and a [Presage API key](https://physiology.presagetech.com/). Give consent, check your framing and breathe at a comfortable pace.

## How It Responds to Human Signals

The SmartSpectra Node.js SDK runs locally. A Node server streams processed signals over localhost to the Canvas studio.

- **Breath** drives airflow from the slope of the chest and abdomen traces. The hot band distributes that pressure across nearby slices of a 28-slice profile. A lighter pass can draw overblown glass back in.
- **Breathing rate, smoothness and pulse** affect kiln heat and clarity. The game tracks pulse drift against your own rolling baseline.
- **Expression and composure** select the glaze. A smile can turn it Ruby Ember. HRV and EDA are displayed for context only.
- **Blinking** uses two rising edges 220–1,250 ms apart, followed by a 1.6-second lockout. Stale signals pause play.

An early version rewarded the same rhythm on every piece. I changed the score to weigh silhouette fidelity (60%), clarity (25%) and symmetry (15%). A bulge at the waist now matters even when the rest of the profile fits.

In a [repeatable simulation](https://github.com/cyber6058/glassblowers-kiln/blob/v1.1.0/tests/craft.test.js), one fixed breathing pattern earned an S on **one of four** pieces. Following the width cues earned an S on **all four**. This tests the game mechanics with synthetic signals. Human playtesting is still needed to assess difficulty.

## Prize Categories

- **Best Game or Interactive Experience** — Players time their breath, correct mistakes on the next pass and choose when to freeze the shape. Finished pieces can be saved as PNGs.
- **Best Accessibility or Wellbeing Use** — For players with limited hand mobility, breath and blinks carry the session after setup. Keyboard controls, high contrast and reduced motion offer other ways to play. **Calm Sanctuary** removes grades and points, including from exported keepsakes.

## Consent and Data Handling

The server requires explicit consent before camera readiness checks or live capture. The SDK processes video on-device. The app never records or uploads camera frames or sends signals to an external AI service.

Presage authenticates the API key and checks credits. Optional telemetry is off by default. Enabling it shares aggregate session and readiness diagnostics linked to the Presage account, excluding video and measured vitals.

**Stop Camera & Wipe** stops capture and clears in-memory signals, baselines, the gallery and the entered key. The server also clears the session after the last stream disconnects for three seconds. Exported PNGs, user-supplied video files and keys configured outside the app stay on disk or in your environment.

This is a creative game with no medical or diagnostic purpose.

## Agent Session

I used an AI coding agent to check the SDK interfaces, refine the shaping model and write automated tests for scoring, consent, blink timing and session cleanup. The v1.1 checks used simulated signals and SDK mocks.
