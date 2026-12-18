import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { setImmediate, setTimeout as delay } from 'node:timers/promises';
import { ProcessingStatus, SmartSpectraErrorCode } from '@smartspectra/node-sdk';
import { SmartSpectraBridge } from '../src/sdk-bridge.js';
import { createAppServer } from '../src/server.js';

const live = { apiKey: 'fake-key-for-stub-only', consent: true };

function stubSession(overrides = {}) {
  const sessions = [];
  const bridge = new SmartSpectraBridge({
    createSdk(options) {
      const sdk = Object.assign(new EventEmitter(), {
        options,
        useCamera() {},
        start() { this.emit('processingStatus', ProcessingStatus.kRunning); },
        async stopAsync() { this.stopped = true; },
        async destroy() { this.destroyed = true; },
        ...overrides,
      });
      sessions.push(sdk);
      return sdk;
    },
  });
  return { bridge, sessions };
}

test('live capture and readiness both require literal consent and telemetry opt-in', async () => {
  const { bridge, sessions } = stubSession({ checkDeviceReadiness: () => ({ verdict: 'ready' }) });
  for (const consent of [false, undefined, 1, 'true']) {
    await assert.rejects(bridge.startLive({ ...live, consent }), /consent/);
    await assert.rejects(bridge.checkReadiness({ ...live, consent }), /consent/);
  }
  assert.equal(sessions.length, 0);
  await bridge.checkReadiness({ ...live, enableTelemetry: 'false' });
  await bridge.startLive({ ...live, enableTelemetry: 'true' });
  assert.ok(sessions.every((s) => !s.options.enableTelemetry));
  assert.ok(sessions[0].destroyed);
  await bridge.stop();
  assert.ok(sessions[1].stopped && sessions[1].destroyed);
  assert.equal(bridge.getState().consentGranted, false);
});

test('wipe invalidates old callbacks, resets telemetry, and never broadcasts stale biometrics', async () => {
  const { bridge, sessions } = stubSession();
  await bridge.startLive({ ...live, enableTelemetry: true });
  const [sdk] = sessions;
  bridge.lastMetrics = { pulseBpm: 78 };
  bridge.engine.pulseBaselineSamples.push(78);
  const states = [];
  bridge.on('status', (state) => states.push(state));
  const wiped = bridge.wipe();
  sdk.emit('error', SmartSpectraErrorCode.kMetricNotAuthorized);
  sdk.emit('processingStatus', ProcessingStatus.kRunning);
  await wiped;
  sdk.emit('metrics', Buffer.alloc(0), 1000);
  sdk.emit('validationStatus', 5, 0, 'late');
  sdk.emit('error', SmartSpectraErrorCode.kMetricNotAuthorized);
  await setImmediate();
  assert.equal(sessions.length, 1);
  assert.ok(sdk.stopped && sdk.destroyed);
  assert.deepEqual(bridge.engine.pulseBaselineSamples, []);
  assert.ok(states.length && states.every((s) => !s.lastMetrics && !s.telemetryEnabled && !s.consentGranted));
  assert.equal(bridge.getState().mode, 'idle');
  assert.notEqual(bridge.getState().validation.text, 'late');
  assert.equal(bridge.getState().lastMetrics, null);
});

test('wipe cancels pending plan fallback before any replacement camera is opened', async () => {
  let release;
  const { bridge, sessions } = stubSession({
    stopAsync: () => new Promise((resolve) => { release = resolve; }),
  });
  await bridge.startLive(live);
  sessions[0].emit('error', SmartSpectraErrorCode.kMetricNotAuthorized);
  const wipe = bridge.wipe();
  release();
  await wipe;
  await setImmediate();
  assert.ok(sessions[0].destroyed);
  assert.equal(sessions.length, 1);
  assert.equal(bridge.getState().mode, 'idle');
});

test('a pending readiness check drains before wipe completes and cannot restore its result', async () => {
  let finish;
  const { bridge, sessions } = stubSession({
    checkDeviceReadiness: () => new Promise((resolve) => { finish = resolve; }),
  });
  const cancelled = assert.rejects(bridge.checkReadiness(live), /cancelled/);
  await setImmediate();
  const wipe = bridge.wipe();
  assert.ok(!sessions[0].destroyed);
  finish({ verdict: 'ready' });
  await Promise.all([cancelled, wipe]);
  assert.ok(sessions[0].destroyed);
  assert.equal(bridge.getState().lastReadiness, null);
});

test('sandbox blink clicks use double-blink detection and cannot modify a live capture', async (t) => {
  const { bridge } = stubSession();
  t.after(() => bridge.wipe());
  await bridge.startSandbox({ consent: true });
  const tap = () => bridge.updateSandboxControls({ blink: true });
  tap();
  assert.equal(bridge.lastMetrics.doubleBlinkTriggered, false);
  assert.equal(bridge.lastMetrics.blinkArmed, true);
  await delay(320);
  tap();
  assert.equal(bridge.lastMetrics.doubleBlinkTriggered, true);
  await bridge.startLive(live);
  tap();
  assert.equal(bridge.lastMetrics, null);
  assert.equal(bridge.engine.pendingBlinkMs, -Infinity);
});

test('server rejects cross-origin capture and wipes after the final SSE client disconnects', async (t) => {
  const { bridge, sessions } = stubSession();
  const { server } = createAppServer({ bridge, envApiKey: '', disconnectGraceMs: 60 });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.closeAll());
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (headers) => fetch(base + '/api/session/start', {
    method: 'POST', headers, body: JSON.stringify(live),
  });
  const json = { 'Content-Type': 'application/json' };
  assert.equal((await post({ ...json, Origin: 'https://example.com' })).status, 403);
  assert.equal((await post({ 'Content-Type': 'text/plain' })).status, 415);
  assert.equal(sessions.length, 0);
  const stream = await fetch(base + '/api/stream');
  const backup = await fetch(base + '/api/stream');
  assert.equal((await post({ ...json, Origin: base })).status, 200);
  await stream.body.cancel();
  await delay(120);
  assert.equal(bridge.getState().mode, 'live-camera');
  const wiped = once(bridge, 'wiped', { signal: AbortSignal.timeout(2000) });
  await backup.body.cancel();
  await wiped;
  assert.equal(bridge.getState().mode, 'idle');
  assert.ok(sessions[0].destroyed);
});

test('another tab cannot replace active capture, sandbox or an in-progress readiness check', async (t) => {
  t.mock.method(SmartSpectraBridge, 'listCameras', () => []);
  let finishProbe;
  const { bridge, sessions } = stubSession({
    checkDeviceReadiness: () => new Promise((resolve) => {
      finishProbe = resolve;
      bridge.emit('probing');
    }),
  });
  const { server } = createAppServer({ bridge, envApiKey: '' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    finishProbe?.({ verdict: 'ready' });
    return server.closeAll();
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (path, data = live) => fetch(base + '/api/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const preview = { mode: 'sandbox', consent: true };
  const assertBusy = async () => {
    assert.equal((await post('session/start')).status, 409);
    assert.equal((await post('session/start', preview)).status, 409);
    assert.equal((await post('readiness')).status, 409);
  };
  const probing = once(bridge, 'probing');
  const pending = post('readiness');
  await probing;
  await assertBusy();
  const wiping = once(bridge, 'wiped');
  const wipe = post('session/wipe');
  await wiping;
  finishProbe({ verdict: 'ready' });
  assert.equal((await pending).status, 409);
  assert.equal((await wipe).status, 200);
  const starting = once(bridge, 'starting');
  let releaseStart;
  const start = bridge.startSandbox.bind(bridge);
  t.mock.method(bridge, 'startSandbox', async (options) => {
    await new Promise((resolve) => {
      releaseStart = resolve;
      bridge.emit('starting');
    });
    return start(options);
  }, { times: 1 });
  const pendingStart = post('session/start', preview);
  await starting;
  await assertBusy();
  releaseStart();
  assert.equal((await pendingStart).status, 200);
  bridge.updateSandboxControls({ blink: true });
  await assertBusy();
  const status = await (await fetch(base + '/api/status')).json();
  assert.equal(status.mode, 'sandbox');
  assert.ok(bridge.lastMetrics);
  assert.ok(!('lastMetrics' in status));
  assert.equal((await post('session/stop')).status, 200);
  assert.equal((await post('session/start')).status, 200);
  await assertBusy();
  assert.equal(bridge.getState().mode, 'live-camera');
  assert.equal(sessions.length, 2);
  assert.equal((await post('session/wipe')).status, 200);
  assert.ok(sessions[1].destroyed);
  assert.equal((await post('session/start')).status, 200);
  sessions[2].emit('error', SmartSpectraErrorCode.kAuthenticationFailed, 'expired', false);
  assert.equal(bridge.getState().status, 'error');
  assert.equal((await post('session/start', preview)).status, 200);
});
