/**
 * Live Presage SmartSpectra SDK bridge for Node.js (Windows, macOS, Linux).
 * Supports native camera capture, pre-recorded video file input, device readiness
 * checks, explicit telemetry opt-out, and an isolated non-live sandbox preview mode.
 */
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import {
  SmartSpectraSDK,
  CameraSelection,
  MetricType,
  ProcessingStatus,
  SmartSpectraErrorCode,
  SmartSpectraLogLevel,
  breathingMetrics,
  cardioMetrics,
  decodeMetrics,
} from '@smartspectra/node-sdk';
import { BiometricStateEngine, describeValidation, extractSmartSpectraSnapshot } from './signals.js';

export const REQUESTED_METRICS = [
  ...breathingMetrics,
  ...cardioMetrics,
  MetricType.BLINKING,
  MetricType.TALKING,
  MetricType.EXPRESSIONS,
  MetricType.EDA_TRACE,
];

export const CORE_METRICS = [
  ...breathingMetrics,
  MetricType.PULSE_RATE,
  MetricType.BLINKING,
];

export function normalizeApiKey(raw) {
  if (typeof raw !== 'string') return '';
  let key = raw.trim();
  key = key.replace(/^SMARTSPECTRA_API_KEY\s*=\s*/i, '').trim();
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
    key = key.slice(1, -1).trim();
  }
  return key;
}

const STATUS_LABELS = {
  [ProcessingStatus.kUninitialized]: 'uninitialized',
  [ProcessingStatus.kIdle]: 'idle',
  [ProcessingStatus.kStarting]: 'starting',
  [ProcessingStatus.kRunning]: 'running',
  [ProcessingStatus.kStopping]: 'stopping',
  [ProcessingStatus.kError]: 'error',
};

export class SmartSpectraBridge extends EventEmitter {
  constructor() {
    super();
    this.sdk = null;
    this.sandboxTimer = null;
    this.engine = new BiometricStateEngine();
    this.mode = 'idle'; // 'idle' | 'live-camera' | 'live-file' | 'sandbox'
    this.status = 'idle';
    this.telemetryEnabled = false;
    this.consentGranted = false;
    this.lastValidation = describeValidation(0, 'Awaiting explicit camera consent');
    this.lastMetrics = null;
    this.lastError = null;
    this.lastReadiness = null;
    this.sandboxStartMs = 0;
    this.sandboxControls = { breathRate: 7.5, composure: 0.82, expression: 'neutral' };
  }

  static listCameras() {
    try {
      return SmartSpectraSDK.availableCameras();
    } catch {
      return [];
    }
  }

  getState() {
    return {
      mode: this.mode,
      isLiveSdk: this.mode === 'live-camera' || this.mode === 'live-file',
      status: this.status,
      consentGranted: this.consentGranted,
      telemetryEnabled: this.telemetryEnabled,
      sdkVersion: SmartSpectraSDK.version || '3.5.x',
      validation: this.lastValidation,
      lastMetrics: this.lastMetrics,
      lastError: this.lastError,
      lastReadiness: this.lastReadiness,
    };
  }

  async checkReadiness({ apiKey, cameraId = '', enableTelemetry = false }) {
    const cleanKey = normalizeApiKey(apiKey);
    if (!cleanKey) {
      throw new Error('SmartSpectra API key is required for device readiness check.');
    }
    await this.stop();
    const probe = new SmartSpectraSDK({
      apiKey: cleanKey,
      requestedMetrics: REQUESTED_METRICS,
      enableTelemetry: Boolean(enableTelemetry),
      logLevel: SmartSpectraLogLevel.kWarning,
    });
    try {
      if (cameraId) {
        probe.useCamera(CameraSelection.byId(cameraId), { width: 1280, height: 720, fps: 30 });
      } else {
        probe.useCamera(CameraSelection.default, { width: 1280, height: 720, fps: 30 });
      }
      const result = await probe.checkDeviceReadiness();
      this.lastReadiness = {
        verdict: result?.verdict || 'inconclusive',
        reason: result?.reason || '',
        checkedAt: new Date().toISOString(),
      };
      return this.lastReadiness;
    } finally {
      await probe.destroy();
    }
  }

  async startLive({
    apiKey,
    cameraId = '',
    videoFile = '',
    enableTelemetry = false,
    consent = false,
    useCoreMetricsOnly = false,
  }) {
    if (!consent) {
      throw new Error('Explicit camera/biometric consent is required before starting SmartSpectra.');
    }
    const cleanKey = normalizeApiKey(apiKey);
    if (!cleanKey) {
      throw new Error('Missing SMARTSPECTRA_API_KEY. Register free at physiology.presagetech.com.');
    }
    if (videoFile && !fs.existsSync(videoFile)) {
      throw new Error('Specified video file does not exist on disk.');
    }

    await this.stop();
    this.engine.reset();
    this.consentGranted = true;
    this.telemetryEnabled = Boolean(enableTelemetry);
    this.lastError = null;
    this.lastMetrics = null;
    this.mode = videoFile ? 'live-file' : 'live-camera';
    this.status = 'starting';
    this.lastValidation = {
      code: 0,
      ok: true,
      text: 'Authenticating API key & opening camera with SmartSpectra SDK...',
    };

    const metricsList = useCoreMetricsOnly ? CORE_METRICS : REQUESTED_METRICS;
    const sdk = new SmartSpectraSDK({
      apiKey: cleanKey,
      requestedMetrics: metricsList,
      enableTelemetry: this.telemetryEnabled,
      logLevel: SmartSpectraLogLevel.kWarning,
    });
    this.sdk = sdk;

    sdk.on('processingStatus', (code) => {
      this.status = STATUS_LABELS[code] || 'running';
      if (this.status === 'running' && !this.lastMetrics && !this.lastError) {
        this.lastValidation = {
          code: 0,
          ok: true,
          text: useCoreMetricsOnly
            ? 'SmartSpectra running (core metrics) — center your face and upper chest in frame'
            : 'SmartSpectra camera active — center your face and upper chest in frame (locking pulse & breath...)',
        };
        this.emit('validation', this.lastValidation);
      }
      this.emit('status', this.getState());
    });

    sdk.on('validationStatus', (code, _ts, hint) => {
      if (this.status === 'error') return;
      this.lastValidation = describeValidation(code, hint);
      this.emit('validation', this.lastValidation);
    });

    sdk.on('metrics', (buf, timestampUs) => {
      try {
        if (this.status === 'starting') {
          this.status = 'running';
          this.emit('status', this.getState());
        }
        const decoded = decodeMetrics(buf);
        const snap = extractSmartSpectraSnapshot(decoded, timestampUs);
        if (!snap) return;
        const enriched = this.engine.ingest(snap);
        if (!enriched) return;
        this.lastMetrics = { ...enriched, source: this.mode };
        this.emit('metrics', this.lastMetrics);
      } catch (err) {
        this.lastError = { code: -1, message: 'Failed to decode metrics packet', retryable: true };
        this.emit('sdkError', this.lastError);
      }
    });

    sdk.on('error', (code, message, retryable) => {
      // Auto-fallback to core metrics if an API key plan does not authorize premium metrics.
      if (code === SmartSpectraErrorCode.kMetricNotAuthorized && !useCoreMetricsOnly) {
        this.startLive({
          apiKey: cleanKey,
          cameraId,
          videoFile,
          enableTelemetry,
          consent: true,
          useCoreMetricsOnly: true,
        }).catch(() => {});
        return;
      }

      const lowFps = code === SmartSpectraErrorCode.kSustainedLowFrameRate;
      const authFailed = code === SmartSpectraErrorCode.kAuthenticationFailed;
      const friendlyMessage = authFailed
        ? 'API Key rejected (401 Authentication Failed). Verify you copied the full Physiology API key from physiology.presagetech.com (not Key ID or promo code).'
        : lowFps
          ? 'SmartSpectra stopped due to sustained low frame rate. Improve lighting and start a fresh session.'
          : message || 'SmartSpectra SDK error';

      this.lastError = {
        code,
        message: friendlyMessage,
        retryable: Boolean(retryable),
      };
      this.status = 'error';
      this.lastValidation = { code, ok: false, text: friendlyMessage };
      this.emit('sdkError', this.lastError);
      this.emit('validation', this.lastValidation);
      this.emit('status', this.getState());
    });

    try {
      if (videoFile) {
        sdk.useFile(videoFile, { interframeDelayMs: 33 });
      } else if (cameraId) {
        sdk.useCamera(CameraSelection.byId(cameraId), { width: 1280, height: 720, fps: 30 });
      } else {
        sdk.useCamera(CameraSelection.default, { width: 1280, height: 720, fps: 30 });
      }

      sdk.start();
    } catch (err) {
      await this.stop();
      this.lastError = {
        code: -1,
        message: err?.message || 'Failed to start SmartSpectra capture',
        retryable: true,
      };
      this.status = 'error';
      this.emit('sdkError', this.lastError);
      this.emit('status', this.getState());
      throw err;
    }

    this.emit('status', this.getState());
    return this.getState();
  }

  async startSandbox({ consent = false } = {}) {
    if (!consent) {
      throw new Error('Explicit acknowledgement is required before entering preview sandbox.');
    }
    await this.stop();
    this.engine.reset();
    this.consentGranted = true;
    this.telemetryEnabled = false;
    this.lastError = null;
    this.mode = 'sandbox';
    this.status = 'running';
    this.sandboxStartMs = Date.now();
    this.lastValidation = {
      code: 0,
      ok: true,
      text: 'NON-LIVE SANDBOX PREVIEW — connect SMARTSPECTRA_API_KEY for live webcam sensing',
    };

    this.sandboxTimer = setInterval(() => {
      const nowMs = Date.now();
      const t = (nowMs - this.sandboxStartMs) / 1000;
      const br = this.sandboxControls.breathRate;
      const comp = this.sandboxControls.composure;
      const breathWave = Math.sin((2 * Math.PI * br * t) / 60);
      const pulseBpm = 64 + (1 - comp) * 26 + Math.sin(t * 0.4) * 1.8;
      const arterial = Math.sin((2 * Math.PI * pulseBpm * t) / 60);
      const snap = {
        timestampMs: nowMs,
        pulseBpm: Number(pulseBpm.toFixed(1)),
        pulseConfidence: 88,
        pulseStable: true,
        arterialTrace: Number(arterial.toFixed(3)),
        hrvRmssd: Number((32 + comp * 38).toFixed(1)),
        hrvSdnn: Number((40 + comp * 34).toFixed(1)),
        breathingBpm: Number(br.toFixed(1)),
        breathingConfidence: 91,
        breathingStable: true,
        chestTrace: Number((breathWave * 12).toFixed(3)),
        abdomenTrace: Number((breathWave * 10.5).toFixed(3)),
        edaValue: t > 5 ? Number((1.2 + (1 - comp) * 2.1).toFixed(2)) : null,
        blinking: false,
        talking: false,
        dominantExpression: this.sandboxControls.expression,
        expressionConfidence: 84,
      };
      const enriched = this.engine.ingest(snap);
      this.lastMetrics = { ...enriched, source: 'sandbox-non-live' };
      this.emit('metrics', this.lastMetrics);
    }, 125);

    this.emit('status', this.getState());
    return this.getState();
  }

  updateSandboxControls({ breathRate, composure, expression } = {}) {
    if (typeof breathRate === 'number' && Number.isFinite(breathRate)) {
      this.sandboxControls.breathRate = Math.max(4, Math.min(24, breathRate));
    }
    if (typeof composure === 'number' && Number.isFinite(composure)) {
      this.sandboxControls.composure = Math.max(0.1, Math.min(1, composure));
    }
    if (typeof expression === 'string' && ['neutral', 'happy', 'surprise', 'sad'].includes(expression)) {
      this.sandboxControls.expression = expression;
    }
  }

  async stop() {
    if (this.sandboxTimer) {
      clearInterval(this.sandboxTimer);
      this.sandboxTimer = null;
    }
    if (this.sdk) {
      const current = this.sdk;
      this.sdk = null;
      try {
        await current.stopAsync();
      } catch {
        // Already stopped or errored.
      }
      try {
        await current.destroy();
      } catch {
        // Ignore teardown errors.
      }
    }
    this.mode = 'idle';
    this.status = 'idle';
    this.emit('status', this.getState());
  }

  async wipe() {
    await this.stop();
    this.engine.reset();
    this.consentGranted = false;
    this.lastMetrics = null;
    this.lastError = null;
    this.lastReadiness = null;
    this.lastValidation = describeValidation(0, 'All in-memory session data cleared');
    this.emit('wiped', { at: new Date().toISOString() });
    this.emit('status', this.getState());
    return this.getState();
  }
}
