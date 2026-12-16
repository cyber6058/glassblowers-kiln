import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import {
  BiometricStateEngine,
  describeValidation,
  extractSmartSpectraSnapshot,
} from '../src/signals.js';
import { COMMISSIONS, KilnSimulation, SLICE_COUNT } from '../src/kiln.js';
import { CORE_METRICS, normalizeApiKey, REQUESTED_METRICS, SmartSpectraBridge } from '../src/sdk-bridge.js';
import { createAppServer } from '../src/server.js';

function httpRequest(port, method, reqPath, body = null) {
  return new Promise((resolve, reject) => {
    const payload = body !== null ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers: payload
          ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
          : {},
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // Non-JSON response
          }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test('extractSmartSpectraSnapshot normalizes decoded protobuf payloads', () => {
  const decoded = {
    cardio: {
      pulseRate: [{ value: 68.4, confidence: 92, stable: true }],
      arterialPressureTrace: [{ value: 0.41 }],
      hrv: [{ rmssd: 54.2, sdnn: 61.0 }],
    },
    breathing: {
      rate: [{ value: 7.5, confidence: 89, stable: true }],
      upperTrace: [{ value: 4.25 }],
      lowerTrace: [{ value: 3.9 }],
    },
    eda: {
      trace: [{ value: 1.48 }],
    },
    face: {
      blinking: [{ detected: true }],
      talking: [{ detected: false }],
      expression: [
        {
          scores: [
            { type: 6, confidence: 20 },
            { type: 5, confidence: 81.6 },
          ],
        },
      ],
    },
  };

  const snap = extractSmartSpectraSnapshot(decoded, 1_700_000_000_000_000);
  assert.equal(snap.pulseBpm, 68.4);
  assert.equal(snap.pulseStable, true);
  assert.equal(snap.hrvRmssd, 54.2);
  assert.equal(snap.breathingBpm, 7.5);
  assert.equal(snap.chestTrace, 4.25);
  assert.equal(snap.edaValue, 1.48);
  assert.equal(snap.blinking, true);
  assert.equal(snap.talking, false);
  assert.equal(snap.dominantExpression, 'happy');
  assert.equal(snap.expressionConfidence, 82);

  assert.equal(extractSmartSpectraSnapshot(Buffer.from('raw')), null);
});

test('BiometricStateEngine detects exhale airflow, composure, and glaze chemistry', () => {
  const engine = new BiometricStateEngine();
  const trace = [10, 9, 7, 4, 1];
  let out = null;
  for (let i = 0; i < trace.length; i++) {
    out = engine.ingest({
      timestampMs: 1000 + i * 200,
      pulseBpm: 66,
      pulseConfidence: 90,
      pulseStable: true,
      arterialTrace: 0.2,
      hrvRmssd: 58,
      hrvSdnn: 63,
      breathingBpm: 7.2,
      breathingConfidence: 90,
      breathingStable: true,
      chestTrace: trace[i],
      abdomenTrace: trace[i],
      edaValue: 1.3,
      blinking: false,
      talking: false,
      dominantExpression: 'neutral',
      expressionConfidence: 80,
    });
  }

  assert.equal(out.breathPhase, 'exhale');
  assert.ok(out.airflow > 0.3, `Expected strong exhale airflow, got ${out.airflow}`);
  assert.ok(out.composure >= 0.78, `Expected calm composure >= 0.78, got ${out.composure}`);
  assert.equal(out.glaze, 'celadon');
  assert.ok(out.kilnTempC >= 820 && out.kilnTempC <= 940);

  const smile = engine.ingest({
    timestampMs: 2200,
    pulseBpm: 67,
    pulseConfidence: 90,
    pulseStable: true,
    arterialTrace: 0.1,
    hrvRmssd: 56,
    hrvSdnn: 60,
    breathingBpm: 7.5,
    breathingConfidence: 90,
    breathingStable: true,
    chestTrace: 1.0,
    abdomenTrace: 1.0,
    edaValue: 1.4,
    blinking: false,
    talking: false,
    dominantExpression: 'happy',
    expressionConfidence: 88,
  });
  assert.equal(smile.glaze, 'crimson-ember');
});

test('BiometricStateEngine double-blink triggers only on deliberate pair with debounce', () => {
  const engine = new BiometricStateEngine();
  const sample = (timestampMs, blinking) =>
    engine.ingest({
      timestampMs,
      pulseBpm: 70,
      pulseConfidence: 85,
      pulseStable: true,
      arterialTrace: 0,
      hrvRmssd: 45,
      hrvSdnn: 50,
      breathingBpm: 8,
      breathingConfidence: 85,
      breathingStable: true,
      chestTrace: 0,
      abdomenTrace: 0,
      edaValue: null,
      blinking,
      talking: false,
      dominantExpression: 'neutral',
      expressionConfidence: 70,
    });

  // Single blink arms detector but does not trigger.
  const b1 = sample(1000, true);
  assert.equal(b1.doubleBlinkTriggered, false);
  assert.equal(b1.blinkArmed, true);

  sample(1120, false);

  // Second blink 500ms after first triggers hands-free stage advance.
  const b2 = sample(1500, true);
  assert.equal(b2.doubleBlinkTriggered, true);
  assert.equal(b2.blinkArmed, false);

  // Immediate third blink within refractory window must not re-trigger.
  sample(1650, false);
  const b3 = sample(2000, true);
  assert.equal(b3.doubleBlinkTriggered, false);
});

test('describeValidation maps SmartSpectra validation status codes', () => {
  assert.equal(describeValidation(0).ok, true);
  assert.equal(describeValidation(5).ok, false);
  assert.match(describeValidation(5).text, /dim/i);
  assert.equal(describeValidation(7).ok, false);
  assert.match(describeValidation(7).text, /chest/i);
});

test('KilnSimulation advances gather -> blow -> anneal -> exhibit and scores vessels', () => {
  const sim = new KilnSimulation({ mode: 'challenge', commissionIndex: 0 });
  assert.equal(sim.stage, 'gather');
  assert.equal(sim.radii.length, SLICE_COUNT);

  const calmExhale = {
    airflow: 0.72,
    composure: 0.9,
    smoothness: 0.92,
    breathPhase: 'exhale',
    glaze: 'celadon',
  };

  for (let i = 0; i < 60 && sim.stage === 'gather'; i++) {
    sim.step(0.1, calmExhale);
  }
  assert.equal(sim.stage, 'blow');

  for (let i = 0; i < 140; i++) {
    sim.step(0.1, calmExhale);
  }
  sim.advanceStage();
  assert.equal(sim.stage, 'anneal');

  for (let i = 0; i < 80 && sim.stage === 'anneal'; i++) {
    sim.step(0.1, { ...calmExhale, breathPhase: 'steady', airflow: 0.1 });
  }
  assert.equal(sim.stage, 'exhibit');
  assert.ok(sim.completedReport);
  assert.equal(sim.completedReport.commissionId, COMMISSIONS[0].id);
  assert.equal(sim.completedReport.glaze, 'celadon');
  assert.ok(sim.completedReport.clarity >= 75);
  assert.ok(['S', 'A', 'B', 'C'].includes(sim.completedReport.grade));

  sim.setMode('sanctuary');
  assert.equal(sim.mode, 'sanctuary');
  assert.equal(sim.stage, 'gather');
});

test('REQUESTED_METRICS excludes unsupported SDK metrics and normalizeApiKey strips common copy artifacts', () => {
  assert.ok(REQUESTED_METRICS.length >= 10);
  assert.ok(CORE_METRICS.length >= 5);
  // Ensure no undefined entries (which would trigger kConfigurationFailed in SmartSpectraSDK).
  for (const metric of [...REQUESTED_METRICS, ...CORE_METRICS]) {
    assert.notEqual(metric, undefined);
  }
  assert.equal(normalizeApiKey('  "abc123"  '), 'abc123');
  assert.equal(normalizeApiKey("SMARTSPECTRA_API_KEY='xyz789'"), 'xyz789');
  assert.equal(normalizeApiKey(''), '');
});

test('HTTP server enforces consent gate (403), serves studio assets, streams sandbox SSE, and wipes cleanly', async () => {
  const bridge = new SmartSpectraBridge();
  const { server } = createAppServer({ bridge, envApiKey: '' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const statusRes = await httpRequest(port, 'GET', '/api/status');
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.json.mode, 'idle');
    assert.equal(statusRes.json.consentGranted, false);
    assert.equal(statusRes.json.telemetryEnabled, false);
    assert.ok(Array.isArray(statusRes.json.cameras));

    const indexRes = await httpRequest(port, 'GET', '/');
    assert.equal(indexRes.status, 200);
    assert.match(indexRes.text, /Camera Consent &amp; Privacy Gate/);

    const kilnJsRes = await httpRequest(port, 'GET', '/shared/kiln.js');
    assert.equal(kilnJsRes.status, 200);
    assert.match(kilnJsRes.text, /export class KilnSimulation/);

    // Consent gate must reject start and readiness without explicit consent=true.
    const deniedStart = await httpRequest(port, 'POST', '/api/session/start', { mode: 'sandbox', consent: false });
    assert.equal(deniedStart.status, 403);

    const deniedReady = await httpRequest(port, 'POST', '/api/readiness', { consent: false });
    assert.equal(deniedReady.status, 403);

    // Path traversal must return 404.
    const traversal = await httpRequest(port, 'GET', '/..%2Fpackage.json');
    assert.equal(traversal.status, 404);

    // Start non-live sandbox preview with explicit consent.
    const startRes = await httpRequest(port, 'POST', '/api/session/start', { mode: 'sandbox', consent: true });
    assert.equal(startRes.status, 200);
    assert.equal(startRes.json.mode, 'sandbox');
    assert.equal(startRes.json.isLiveSdk, false);

    // Verify SSE receives at least one metrics packet.
    const receivedMetric = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for SSE metrics')), 3000);
      const req = http.get({ hostname: '127.0.0.1', port, path: '/api/stream' }, (res) => {
        let buffer = '';
        res.on('data', (chunk) => {
          buffer += chunk.toString('utf8');
          if (buffer.includes('event: metrics')) {
            clearTimeout(timer);
            req.destroy();
            resolve(buffer);
          }
        });
      });
      req.on('error', (err) => {
        if (err.code !== 'ECONNRESET') reject(err);
      });
    });
    assert.match(receivedMetric, /"source":"sandbox-non-live"/);

    // Wipe stops session and clears consent + in-memory metrics.
    const wipeRes = await httpRequest(port, 'POST', '/api/session/wipe');
    assert.equal(wipeRes.status, 200);
    assert.equal(wipeRes.json.mode, 'idle');
    assert.equal(wipeRes.json.consentGranted, false);
    assert.equal(wipeRes.json.lastMetrics, null);
  } finally {
    await server.closeAll();
  }
});
