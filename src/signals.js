/**
 * Pure biometric signal extractor and state engine for SmartSpectra SDK payloads.
 * All processing runs locally in memory; no biometric data is persisted to disk.
 */

export const EXPRESSION_NAMES = {
  0: 'unspecified',
  1: 'angry',
  2: 'contempt',
  3: 'disgust',
  4: 'fear',
  5: 'happy',
  6: 'neutral',
  7: 'sad',
  8: 'surprise',
};

const VALIDATION_MESSAGES = {
  0: { ok: true, text: 'Signal clear — steady framing and lighting' },
  1: { ok: false, text: 'No face detected — center your face and shoulders in view' },
  2: { ok: false, text: 'Multiple faces detected — keep one person in frame' },
  3: { ok: false, text: 'Center your face inside the camera frame' },
  4: { ok: false, text: 'Adjust your distance to the camera' },
  5: { ok: false, text: 'Lighting is too dim — face a soft light source' },
  6: { ok: false, text: 'Lighting is too bright — reduce harsh backlight' },
  7: { ok: false, text: 'Upper chest not visible — step back slightly for breathing trace' },
  10: { ok: false, text: 'Camera auto-exposing — hold still for a moment' },
  11: { ok: false, text: 'Frame rate is low — close heavy camera apps or improve light' },
  12: { ok: false, text: 'Excessive movement — sit comfortably and stay steady' },
  13: { ok: false, text: 'Move slightly farther from the camera' },
  14: { ok: false, text: 'Move slightly closer to the camera' },
  15: { ok: false, text: 'Lower your head slightly into frame center' },
  16: { ok: false, text: 'Raise your head slightly into frame center' },
  17: { ok: false, text: 'Face forward toward the camera' },
};

export function describeValidation(code, hint = '') {
  const mapped = VALIDATION_MESSAGES[code];
  if (mapped) {
    return { code, ok: mapped.ok, text: hint || mapped.text };
  }
  return { code, ok: code === 0, text: hint || 'Calibrating camera signal' };
}

function lastOf(arr) {
  return Array.isArray(arr) && arr.length > 0 ? arr[arr.length - 1] : null;
}

function safeNum(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * Extract normalized fields from a decoded SmartSpectra protobuf payload.
 */
export function extractSmartSpectraSnapshot(decoded, timestampUs = Date.now() * 1000) {
  if (!decoded || typeof decoded !== 'object' || Buffer.isBuffer(decoded)) {
    return null;
  }

  const pulse = lastOf(decoded.cardio?.pulseRate);
  const pressure = lastOf(decoded.cardio?.arterialPressureTrace);
  const hrv = lastOf(decoded.cardio?.hrv);

  const breathRate = lastOf(decoded.breathing?.rate);
  const chest = lastOf(decoded.breathing?.upperTrace);
  const abdomen = lastOf(decoded.breathing?.lowerTrace);

  const eda = lastOf(decoded.eda?.trace);

  const blink = lastOf(decoded.face?.blinking);
  const talk = lastOf(decoded.face?.talking);
  const expr = lastOf(decoded.face?.expression);

  let dominantExpression = null;
  let expressionConfidence = null;
  if (expr && Array.isArray(expr.scores) && expr.scores.length > 0) {
    let best = null;
    for (const s of expr.scores) {
      if (!s || typeof s.confidence !== 'number') continue;
      if (!best || s.confidence > best.confidence) best = s;
    }
    if (best) {
      dominantExpression = EXPRESSION_NAMES[best.type] || 'neutral';
      expressionConfidence = Math.round(best.confidence);
    }
  }

  return {
    timestampMs: Math.round(Number(timestampUs) / 1000),
    pulseBpm: safeNum(pulse?.value),
    pulseConfidence: safeNum(pulse?.confidence),
    pulseStable: Boolean(pulse?.stable),
    arterialTrace: safeNum(pressure?.value),
    hrvRmssd: safeNum(hrv?.rmssd),
    hrvSdnn: safeNum(hrv?.sdnn),
    breathingBpm: safeNum(breathRate?.value),
    breathingConfidence: safeNum(breathRate?.confidence),
    breathingStable: Boolean(breathRate?.stable),
    chestTrace: safeNum(chest?.value),
    abdomenTrace: safeNum(abdomen?.value),
    edaValue: safeNum(eda?.value),
    blinking: typeof blink?.detected === 'boolean' ? blink.detected : null,
    talking: typeof talk?.detected === 'boolean' ? talk.detected : null,
    dominantExpression,
    expressionConfidence,
  };
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Stateful in-memory processor turning raw SmartSpectra samples into responsive
 * glassblowing controls (airflow, kiln composure, glaze chemistry, double-blink).
 */
export class BiometricStateEngine {
  constructor() {
    this.reset();
  }

  reset() {
    this.breathWindow = [];
    this.pulseBaselineSamples = [];
    this.pulseBaseline = null;
    this.lastPulseBpm = null;
    this.lastBreathingBpm = null;
    this.lastHrvRmssd = null;
    this.lastEda = null;
    this.edaBaselineSamples = [];
    this.lastExpression = 'neutral';
    this.prevBlinkState = false;
    this.lastBlinkRiseMs = -Infinity;
    this.pendingBlinkMs = -Infinity;
    this.lastDoubleBlinkMs = -Infinity;
    this.smoothedAirflow = 0;
    this.smoothedComposure = 0.65;
    this.breathPhase = 'steady';
  }

  ingest(snapshot) {
    if (!snapshot) return null;
    const nowMs = typeof snapshot.timestampMs === 'number' && Number.isFinite(snapshot.timestampMs)
      ? snapshot.timestampMs
      : Date.now();

    // 1. Update pulse & rolling baseline (used for relative thermal stability, never medical thresholds).
    if (snapshot.pulseBpm !== null && snapshot.pulseBpm >= 35 && snapshot.pulseBpm <= 190) {
      this.lastPulseBpm = snapshot.pulseBpm;
      if (snapshot.pulseStable || this.pulseBaselineSamples.length < 8) {
        this.pulseBaselineSamples.push(snapshot.pulseBpm);
        if (this.pulseBaselineSamples.length > 45) this.pulseBaselineSamples.shift();
        this.pulseBaseline = median(this.pulseBaselineSamples);
      }
    }
    if (snapshot.hrvRmssd !== null && snapshot.hrvRmssd > 0) {
      this.lastHrvRmssd = snapshot.hrvRmssd;
    }

    // 2. Breathing trace -> live phase & airflow intensity (0..1).
    if (snapshot.breathingBpm !== null && snapshot.breathingBpm > 2 && snapshot.breathingBpm < 45) {
      this.lastBreathingBpm = snapshot.breathingBpm;
    }
    const rawTrace = snapshot.chestTrace !== null ? snapshot.chestTrace : snapshot.abdomenTrace;
    if (rawTrace !== null) {
      this.breathWindow.push({ t: nowMs, v: rawTrace });
      while (this.breathWindow.length > 28) this.breathWindow.shift();
    }

    let rawAirflow = this.smoothedAirflow * 0.92;
    let smoothness = 0.7;
    if (this.breathWindow.length >= 4) {
      const vals = this.breathWindow.map((p) => p.v);
      const minV = Math.min(...vals);
      const maxV = Math.max(...vals);
      const span = Math.max(1e-4, maxV - minV);
      const recent = this.breathWindow.slice(-4);
      const delta = (recent[recent.length - 1].v - recent[0].v) / span;

      // Measure jerk/roughness of breath movement.
      let totalAbsDiff = 0;
      for (let i = 1; i < recent.length; i++) {
        totalAbsDiff += Math.abs(recent[i].v - recent[i - 1].v) / span;
      }
      smoothness = clamp(1 - Math.max(0, totalAbsDiff - Math.abs(delta)) * 1.4, 0.15, 1);

      // In chest/abdomen pleth traces, falling phase corresponds to steady exhale into the blowpipe.
      if (delta < -0.06) {
        this.breathPhase = 'exhale';
        rawAirflow = clamp(Math.abs(delta) * 2.1, 0.12, 1.0);
      } else if (delta > 0.06) {
        this.breathPhase = 'inhale';
        rawAirflow = clamp(Math.abs(delta) * 0.45, 0.0, 0.25);
      } else {
        this.breathPhase = 'steady';
        rawAirflow = 0.08;
      }
    }
    this.smoothedAirflow = this.smoothedAirflow * 0.65 + rawAirflow * 0.35;

    // 3. Composure / Annealing score (0..1): rewards paced breathing (5–11 BPM) + steady pulse near baseline.
    let paceScore = 0.65;
    if (this.lastBreathingBpm !== null) {
      if (this.lastBreathingBpm >= 5 && this.lastBreathingBpm <= 11) {
        paceScore = 1.0;
      } else if (this.lastBreathingBpm < 5) {
        paceScore = clamp(0.75 + (this.lastBreathingBpm / 5) * 0.25, 0.5, 1);
      } else {
        paceScore = clamp(1.0 - (this.lastBreathingBpm - 11) / 16, 0.2, 1);
      }
    }

    let pulseStability = 0.72;
    if (this.lastPulseBpm !== null && this.pulseBaseline !== null) {
      const drift = Math.max(0, this.lastPulseBpm - this.pulseBaseline);
      pulseStability = clamp(1.0 - drift / 18, 0.25, 1.0);
    }
    const targetComposure = clamp(paceScore * 0.48 + pulseStability * 0.32 + smoothness * 0.20, 0.1, 1.0);
    this.smoothedComposure = this.smoothedComposure * 0.8 + targetComposure * 0.2;

    // 4. EDA + Expression -> Glaze Chemistry palette.
    if (snapshot.edaValue !== null) {
      this.lastEda = snapshot.edaValue;
      this.edaBaselineSamples.push(snapshot.edaValue);
      if (this.edaBaselineSamples.length > 40) this.edaBaselineSamples.shift();
    }
    if (snapshot.dominantExpression && snapshot.dominantExpression !== 'unspecified') {
      this.lastExpression = snapshot.dominantExpression;
    }

    let glaze = 'amber-gold';
    if (this.lastExpression === 'happy') {
      glaze = 'crimson-ember';
    } else if (this.lastExpression === 'surprise') {
      glaze = 'aurora-pearl';
    } else if (this.smoothedComposure >= 0.78) {
      glaze = 'celadon';
    } else if (this.smoothedComposure >= 0.58) {
      glaze = 'cobalt-opal';
    }

    // 5. Deliberate Double-Blink detector for 100% hands-free stage control.
    let doubleBlinkTriggered = false;
    if (snapshot.blinking !== null) {
      const rising = snapshot.blinking && !this.prevBlinkState;
      this.prevBlinkState = snapshot.blinking;
      if (rising && nowMs - this.lastBlinkRiseMs >= 180) {
        this.lastBlinkRiseMs = nowMs;
        if (
          Number.isFinite(this.pendingBlinkMs) &&
          nowMs - this.pendingBlinkMs >= 220 &&
          nowMs - this.pendingBlinkMs <= 1250 &&
          nowMs - this.lastDoubleBlinkMs >= 1600
        ) {
          doubleBlinkTriggered = true;
          this.lastDoubleBlinkMs = nowMs;
          this.pendingBlinkMs = -Infinity;
        } else {
          this.pendingBlinkMs = nowMs;
        }
      }
      if (Number.isFinite(this.pendingBlinkMs) && nowMs - this.pendingBlinkMs > 1250) {
        this.pendingBlinkMs = -Infinity;
      }
    }

    // Kiln heat inversely mirrors composure (calm = golden annealing 860°C; tense = volatile 1140°C).
    const kilnTempC = Math.round(820 + (1 - this.smoothedComposure) * 330);

    return {
      ...snapshot,
      pulseBpm: this.lastPulseBpm,
      breathingBpm: this.lastBreathingBpm,
      hrvRmssd: this.lastHrvRmssd,
      edaValue: this.lastEda,
      dominantExpression: this.lastExpression,
      breathPhase: this.breathPhase,
      airflow: Number(this.smoothedAirflow.toFixed(3)),
      smoothness: Number(smoothness.toFixed(3)),
      composure: Number(this.smoothedComposure.toFixed(3)),
      kilnTempC,
      glaze,
      blinkArmed: Number.isFinite(this.pendingBlinkMs) && nowMs - this.pendingBlinkMs <= 1250,
      doubleBlinkTriggered,
    };
  }
}
