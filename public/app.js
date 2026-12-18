import { COMMISSIONS, GLAZE_PALETTES, KilnSimulation, SLICE_COUNT, STAGES } from '/shared/kiln.js';

const $ = (id) => document.getElementById(id);

const canvas = $('kilnCanvas');
const ctx = canvas.getContext('2d');
const sparkPulseCtx = $('sparkPulse').getContext('2d');
const sparkBreathCtx = $('sparkBreath').getContext('2d');

const sim = new KilnSimulation({ mode: 'challenge', commissionIndex: 0 });
const gallery = [];
const pulseTraceBuf = [];
const breathTraceBuf = [];
const embers = Array.from({ length: 46 }, () => ({
  x: Math.random(),
  y: Math.random(),
  r: 1 + Math.random() * 2.4,
  vy: 0.04 + Math.random() * 0.09,
  drift: (Math.random() - 0.5) * 0.04,
}));

const IDLE_BIO = Object.freeze({
  pulseBpm: null,
  breathingBpm: null,
  hrvRmssd: null,
  edaValue: null,
  breathPhase: 'steady',
  airflow: 0.08,
  smoothness: 0.75,
  composure: 0.7,
  kilnTempC: 920,
  glaze: 'amber-gold',
  dominantExpression: 'neutral',
  arterialTrace: 0,
  chestTrace: 0,
  blinkArmed: false,
  source: 'idle',
});
let latestBio = IDLE_BIO;
let lastSampleAt = -Infinity;
let signalPaused = true;
let sessionEpoch = 0;
let setupBusy = false;
let pendingSetup = null;
let needsWipeRetry = false;

let audioEnabled = true;
let reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let audioCtx = null;
let kilnOsc = null;
let kilnGain = null;
let breathNoiseGain = null;
let eventSource = null;
let lastFrameMs = performance.now();
let lastStageSeen = sim.stage;
let isSessionLive = false;

function ensureAudio() {
  if (!audioEnabled || audioCtx) return;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return;
  audioCtx = new AudioCtx();
  kilnOsc = audioCtx.createOscillator();
  kilnOsc.type = 'sine';
  kilnOsc.frequency.value = 110;
  kilnGain = audioCtx.createGain();
  kilnGain.gain.value = 0.015;
  kilnOsc.connect(kilnGain).connect(audioCtx.destination);
  kilnOsc.start();

  // Gentle filtered air tone for breath airflow feedback.
  const bufferSize = audioCtx.sampleRate * 2;
  const noiseBuffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
  const data = noiseBuffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
  const noise = audioCtx.createBufferSource();
  noise.buffer = noiseBuffer;
  noise.loop = true;
  const filter = audioCtx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = 460;
  filter.Q.value = 2.2;
  breathNoiseGain = audioCtx.createGain();
  breathNoiseGain.gain.value = 0.0;
  noise.connect(filter).connect(breathNoiseGain).connect(audioCtx.destination);
  noise.start();
}

function playGlassChime(freqs = [523.25, 659.25, 783.99]) {
  if (!audioEnabled) return;
  ensureAudio();
  if (!audioCtx) return;
  const now = audioCtx.currentTime;
  freqs.forEach((f, idx) => {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(f, now + idx * 0.07);
    gain.gain.setValueAtTime(0.0001, now + idx * 0.07);
    gain.gain.exponentialRampToValueAtTime(0.045, now + idx * 0.07 + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.07 + 0.9);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(now + idx * 0.07);
    osc.stop(now + idx * 0.07 + 0.95);
  });
}

function updateAmbientAudio() {
  if (!audioCtx || !kilnGain || !breathNoiseGain) return;
  const now = audioCtx.currentTime;
  if (!audioEnabled || !isSessionLive || signalPaused) {
    kilnGain.gain.setTargetAtTime(0.0001, now, 0.15);
    breathNoiseGain.gain.setTargetAtTime(0.0001, now, 0.15);
    return;
  }
  const humFreq = 98 + (1 - (latestBio.composure ?? 0.7)) * 52;
  kilnOsc.frequency.setTargetAtTime(humFreq, now, 0.2);
  kilnGain.gain.setTargetAtTime(0.018, now, 0.2);
  const airVol = latestBio.breathPhase === 'exhale' ? Math.min(0.045, (latestBio.airflow || 0) * 0.05) : 0.002;
  breathNoiseGain.gain.setTargetAtTime(airVol, now, 0.12);
}

function renderCommissions(restoreFocus = false) {
  const list = $('commissionList');
  list.innerHTML = '';
  COMMISSIONS.forEach((c, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'comm-btn' + (idx === sim.commissionIndex ? ' active' : '');
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(idx === sim.commissionIndex));
    btn.tabIndex = idx === sim.commissionIndex ? 0 : -1;
    // Trace the same 28 slices used for scoring, from foot to rim and back.
    const edge = c.profile.map((r, i) => [r * 18, 38 - 36 * i / (c.profile.length - 1)]);
    const outline = [...edge.map(([x, y]) => [15 - x, y]), ...edge.reverse().map(([x, y]) => [15 + x, y])];
    btn.innerHTML = `<svg aria-hidden="true" viewBox="0 0 30 40"><polygon points="${outline.join(' ')}" fill="currentColor" fill-opacity=".14" stroke="currentColor" stroke-width="1.3"/></svg>
      <strong>${idx + 1}. ${c.name} · ${c.difficulty}</strong><span>${c.hint}</span>`;
    function choose(index) {
      sim.selectCommission(index);
      lastStageSeen = sim.stage;
      syncExhibitCard();
      renderCommissions(true);
      playGlassChime([440, 554.37]);
    }
    btn.addEventListener('click', () => choose(idx));
    btn.addEventListener('keydown', (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const delta = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
      if (!delta) return;
      event.preventDefault();
      choose(idx + delta);
    });
    list.appendChild(btn);
  });
  if (restoreFocus) list.children[sim.commissionIndex].focus();
}

function renderGallery() {
  const container = $('galleryList');
  $('galleryCount').textContent = `${gallery.length} vessel${gallery.length === 1 ? '' : 's'} (RAM only)`;
  if (gallery.length === 0) {
    container.innerHTML = '<p class="small-note">Complete a vessel to exhibit it here. Nothing is stored to disk unless you click Save Vessel PNG.</p>';
    return;
  }
  container.innerHTML = '';
  gallery.slice().reverse().forEach((entry) => {
    const row = document.createElement('div');
    row.className = 'gallery-item';
    const info = document.createElement('div');
    const scored = entry.mode === 'challenge' && sim.mode === 'challenge';
    const grade = scored ? `[${entry.grade}] ` : '';
    const points = scored ? ` · ${entry.total} pts` : '';
    info.innerHTML = `<strong>${grade}${entry.commissionName}</strong><br><span class="muted">${entry.glazeName}${points}</span>`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'icon-btn';
    btn.textContent = 'PNG';
    btn.setAttribute('aria-label', `Save ${entry.glazeName} ${entry.commissionName} as PNG`);
    btn.addEventListener('click', () => exportVesselPng(entry));
    row.append(info, btn);
    container.appendChild(row);
  });
}

function syncExhibitCard() {
  const card = $('exhibitCard');
  if (sim.stage === 'exhibit' && sim.completedReport) {
    const r = sim.completedReport;
    const scored = r.mode === 'challenge';
    $('exhibitGrade').classList.toggle('hidden', !scored);
    $('exhibitGrade').textContent = scored ? r.grade : '';
    $('exhibitTitle').textContent = r.commissionName;
    $('exhibitGlaze').textContent = scored ? `${r.glazeName} · Overall ${r.total}/100` : r.glazeName;
    $('exhibitStats').textContent = scored
      ? `Silhouette Fidelity ${r.fidelity}% · Crystal Clarity ${r.clarity}% · Symmetry ${r.symmetry}%`
      : 'A freeform sculpture shaped by your breath.';
    card.classList.remove('hidden');
  } else {
    if (card.contains(document.activeElement)) canvas.focus();
    card.classList.add('hidden');
    for (const id of ['exhibitGrade', 'exhibitTitle', 'exhibitGlaze', 'exhibitStats']) $(id).textContent = '';
  }
}

function advanceStudioStage() {
  if (!isSessionLive || signalPaused || !$('consentModal').classList.contains('hidden')) return;
  const prev = sim.stage;
  if (prev === 'exhibit') {
    if (sim.mode === 'challenge') {
      sim.selectCommission(sim.commissionIndex + 1);
      renderCommissions();
    } else {
      sim.resetVessel();
    }
    playGlassChime([493.88, 659.25]);
    lastStageSeen = sim.stage;
    syncExhibitCard();
    return;
  }
  const next = sim.advanceStage();
  if (next === 'exhibit' && sim.completedReport) {
    gallery.push(sim.completedReport);
    renderGallery();
    playGlassChime([523.25, 659.25, 783.99, 1046.5]);
  } else {
    playGlassChime([493.88, 659.25]);
  }
  lastStageSeen = sim.stage;
  syncExhibitCard();
}

function exportVesselPng(report) {
  if (!gallery.includes(report)) return;
  const scored = report.mode === 'challenge' && sim.mode === 'challenge';
  const out = document.createElement('canvas');
  out.width = 840;
  out.height = 1040;
  const g = out.getContext('2d');
  const pal = GLAZE_PALETTES[report.glaze] || GLAZE_PALETTES['amber-gold'];

  // Gallery studio lighting backdrop.
  const bg = g.createRadialGradient(420, 390, 30, 420, 460, 620);
  bg.addColorStop(0, '#221c2a');
  bg.addColorStop(0.45, '#121018');
  bg.addColorStop(1, '#07060a');
  g.fillStyle = bg;
  g.fillRect(0, 0, out.width, out.height);

  // Subtle glaze atmospheric spotlight behind vessel.
  const spot = g.createRadialGradient(420, 420, 20, 420, 440, 340);
  spot.addColorStop(0, pal.glow);
  spot.addColorStop(1, 'rgba(0, 0, 0, 0)');
  g.save();
  g.globalAlpha = 0.52;
  g.fillStyle = spot;
  g.fillRect(0, 0, out.width, out.height);
  g.restore();

  // Fine museum exhibition frame.
  g.strokeStyle = 'rgba(255, 255, 255, 0.09)';
  g.lineWidth = 1.5;
  g.strokeRect(28, 28, out.width - 56, out.height - 56);

  drawGlassVessel(g, {
    cx: 420,
    topY: 145,
    height: 525,
    maxHalfW: 245,
    radii: report.radii,
    pal,
    anneal: 1,
    heatGlow: 0.04,
    pulseBeat: 0,
    clarity: (report.clarity ?? 92) / 100,
    phaseTime: 1.4,
    showPedestal: true,
  });

  // Museum placard divider & typography.
  const divGrad = g.createLinearGradient(200, 772, 640, 772);
  divGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
  divGrad.addColorStop(0.5, 'rgba(255, 232, 185, 0.35)');
  divGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  g.strokeStyle = divGrad;
  g.lineWidth = 1.2;
  g.beginPath();
  g.moveTo(200, 772);
  g.lineTo(640, 772);
  g.stroke();

  g.fillStyle = '#f6f2eb';
  g.font = '700 38px Segoe UI, sans-serif';
  g.textAlign = 'center';
  g.fillText(report.commissionName, 420, 832);

  g.fillStyle = pal.core;
  g.font = '600 23px Segoe UI, sans-serif';
  g.fillText(scored ? `${report.glazeName}   ·   Grade ${report.grade} (${report.total}/100)` : report.glazeName, 420, 876);

  g.fillStyle = '#b4afc0';
  g.font = '17px Segoe UI, sans-serif';
  g.fillText(
    scored ? `Fidelity ${report.fidelity}%   ·   Clarity ${report.clarity}%   ·   Symmetry ${report.symmetry ?? 95}%` : 'Freeform glass',
    420,
    920
  );

  g.fillStyle = 'rgba(180, 175, 192, 0.65)';
  g.font = '14px Segoe UI, sans-serif';
  g.fillText("GLASSBLOWER'S KILN  ·  " + (latestBio.source === 'sandbox-non-live' ? 'Sandbox preview' : 'Presage SmartSpectra SDK'), 420, 964);

  const link = document.createElement('a');
  link.download = `${report.mode === 'sanctuary' ? 'freeform' : report.commissionId}-${Date.now()}.png`;
  link.href = out.toDataURL('image/png');
  link.click();
  link.removeAttribute('href');
  out.width = 0;
}

function drawSparkline(c, values, strokeColor) {
  const w = c.canvas.width;
  const h = c.canvas.height;
  c.clearRect(0, 0, w, h);
  if (values.length < 2) return;
  const minV = Math.min(...values);
  const maxV = Math.max(...values);
  const span = Math.max(1e-4, maxV - minV);
  c.beginPath();
  values.forEach((v, idx) => {
    const x = (idx / (values.length - 1)) * w;
    const y = h - 4 - ((v - minV) / span) * (h - 8);
    if (idx === 0) c.moveTo(x, y);
    else c.lineTo(x, y);
  });
  c.strokeStyle = strokeColor;
  c.lineWidth = 2;
  c.stroke();
}

// Deterministic suspended artisan bubbles inside the glass wall.
const GLASS_BUBBLES = Array.from({ length: 24 }, (_, idx) => {
  const s1 = Math.sin((idx + 1) * 12.9898) * 43758.5453;
  const s2 = Math.sin((idx + 1) * 78.233) * 19341.213;
  const s3 = Math.sin((idx + 1) * 39.425) * 28411.77;
  const f1 = s1 - Math.floor(s1);
  const f2 = s2 - Math.floor(s2);
  const f3 = s3 - Math.floor(s3);
  return {
    u: (f1 - 0.5) * 1.48, // relative horizontal position inside half-width (-0.74..0.74)
    v: 0.1 + f2 * 0.78,   // vertical normalized height (0 = base, 1 = rim)
    r: 1.4 + f3 * 3.4,
    phase: f1 * Math.PI * 2,
  };
});

function traceVesselOutline(g, pointsLeft, pointsRight, cx, bottomY) {
  const topLeft = pointsLeft[pointsLeft.length - 1];
  const topRight = pointsRight[pointsRight.length - 1];
  const baseHalf = Math.max(10, (pointsRight[0].x - pointsLeft[0].x) / 2);

  g.beginPath();
  g.moveTo(pointsLeft[0].x, pointsLeft[0].y);
  for (let i = 1; i < pointsLeft.length; i++) {
    const prev = pointsLeft[i - 1];
    const cur = pointsLeft[i];
    g.quadraticCurveTo(prev.x, prev.y, (prev.x + cur.x) / 2, (prev.y + cur.y) / 2);
  }
  g.lineTo(topLeft.x, topLeft.y);
  g.quadraticCurveTo(cx, topLeft.y - Math.max(8, baseHalf * 0.12), topRight.x, topRight.y);
  for (let i = pointsRight.length - 2; i >= 0; i--) {
    const next = pointsRight[i + 1];
    const cur = pointsRight[i];
    g.quadraticCurveTo(next.x, next.y, (next.x + cur.x) / 2, (next.y + cur.y) / 2);
  }
  g.lineTo(pointsRight[0].x, pointsRight[0].y);
  g.quadraticCurveTo(cx, bottomY + Math.max(10, baseHalf * 0.18), pointsLeft[0].x, pointsLeft[0].y);
  g.closePath();
}

function drawGlassVessel(
  g,
  {
    cx,
    topY,
    height,
    maxHalfW,
    radii,
    pal,
    anneal = 0.5,
    heatGlow = 0.2,
    pulseBeat = 0,
    clarity = 0.85,
    phaseTime = 0,
    showPedestal = true,
  }
) {
  const bottomY = topY + height;
  const pointsLeft = [];
  const pointsRight = [];
  let maxRadiusPx = 0;

  for (let i = 0; i < radii.length; i++) {
    const t = i / (radii.length - 1); // 0 = bottom, 1 = top rim
    const y = bottomY - t * height;
    const w = radii[i] * maxHalfW * (1 + pulseBeat * 0.014);
    if (w > maxRadiusPx) maxRadiusPx = w;
    pointsLeft.push({ x: cx - w, y, w });
    pointsRight.push({ x: cx + w, y, w });
  }

  const baseHalf = Math.max(14, pointsLeft[0].w);
  const topLeft = pointsLeft[pointsLeft.length - 1];
  const topRight = pointsRight[pointsRight.length - 1];
  const rimHalf = Math.max(8, (topRight.x - topLeft.x) / 2);

  g.save();

  // 1. Studio obsidian plinth & refracted glass caustic light pool underneath.
  if (showPedestal) {
    const floorY = bottomY + Math.max(12, baseHalf * 0.16);

    // Subtle dark studio surface horizon line.
    const horizonGrad = g.createLinearGradient(cx - maxHalfW * 1.4, floorY - 6, cx + maxHalfW * 1.4, floorY - 6);
    horizonGrad.addColorStop(0, 'rgba(255,255,255,0)');
    horizonGrad.addColorStop(0.5, 'rgba(255,255,255,0.09)');
    horizonGrad.addColorStop(1, 'rgba(255,255,255,0)');
    g.strokeStyle = horizonGrad;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(cx - maxHalfW * 1.35, floorY - 4);
    g.lineTo(cx + maxHalfW * 1.35, floorY - 4);
    g.stroke();

    // Soft contact shadow right below the glass foot.
    g.save();
    g.beginPath();
    g.ellipse(cx, floorY, baseHalf * 1.18, Math.max(7, baseHalf * 0.22), 0, 0, Math.PI * 2);
    g.fillStyle = 'rgba(0, 0, 0, 0.58)';
    g.fill();

    // Colored caustic refraction pool transmitted through the glass onto the plinth.
    const causticR = maxRadiusPx * 1.25;
    const caustic = g.createRadialGradient(cx, floorY + 2, 4, cx, floorY + 4, causticR);
    caustic.addColorStop(0, heatGlow > 0.45 ? 'rgba(255, 165, 68, 0.45)' : pal.glow);
    caustic.addColorStop(0.45, heatGlow > 0.45 ? 'rgba(255, 108, 28, 0.18)' : 'rgba(180, 215, 255, 0.10)');
    caustic.addColorStop(1, 'rgba(0, 0, 0, 0)');
    g.save();
    g.translate(cx, floorY + 4);
    g.scale(1.15, 0.28);
    g.beginPath();
    g.arc(0, 0, causticR, 0, Math.PI * 2);
    g.fillStyle = caustic;
    g.fill();
    g.restore();

    // Soft mirror reflection of the lower vessel foot on the glossy plinth.
    const reflGrad = g.createLinearGradient(cx, floorY, cx, floorY + height * 0.18);
    reflGrad.addColorStop(0, heatGlow > 0.45 ? 'rgba(255, 146, 62, 0.22)' : pal.glow);
    reflGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    g.beginPath();
    g.moveTo(cx - baseHalf * 0.92, floorY + 2);
    g.quadraticCurveTo(cx, floorY + 14, cx + baseHalf * 0.92, floorY + 2);
    g.lineTo(cx + baseHalf * 1.15, floorY + height * 0.15);
    g.lineTo(cx - baseHalf * 1.15, floorY + height * 0.15);
    g.closePath();
    g.fillStyle = reflGrad;
    g.globalAlpha = 0.42;
    g.fill();
    g.restore();
  }

  // 2. Outer atmospheric luminance halo.
  g.save();
  g.shadowColor = heatGlow > 0.45 ? 'rgba(255, 132, 44, 0.72)' : pal.glow;
  g.shadowBlur = 38 + pulseBeat * 14;
  traceVesselOutline(g, pointsLeft, pointsRight, cx, bottomY);
  g.fillStyle = heatGlow > 0.55 ? 'rgba(255, 136, 46, 0.25)' : 'rgba(18, 28, 46, 0.35)';
  g.fill();
  g.restore();

  // 3. Clipped internal 3D blown glass layers.
  g.save();
  traceVesselOutline(g, pointsLeft, pointsRight, cx, bottomY);
  g.clip();

  // Layer A: Base vertical gemstone / glaze body gradient.
  const bodyGrad = g.createLinearGradient(cx, topY, cx, bottomY);
  bodyGrad.addColorStop(0, pal.rim);
  bodyGrad.addColorStop(0.24, pal.core);
  bodyGrad.addColorStop(0.68, pal.mid);
  bodyGrad.addColorStop(1, '#091120');
  g.fillStyle = bodyGrad;
  g.globalAlpha = 0.86 + anneal * 0.1;
  g.fillRect(cx - maxRadiusPx - 16, topY - 24, (maxRadiusPx + 16) * 2, height + 48);

  // Layer B: Cylindrical 3D optical thickness & Fresnel edge absorption.
  const cylGrad = g.createLinearGradient(cx - maxRadiusPx, topY, cx + maxRadiusPx, topY);
  cylGrad.addColorStop(0.0, 'rgba(4, 8, 18, 0.78)');
  cylGrad.addColorStop(0.11, 'rgba(255, 255, 255, 0.22)');
  cylGrad.addColorStop(0.28, 'rgba(255, 255, 255, 0.12)');
  cylGrad.addColorStop(0.52, 'rgba(20, 28, 48, 0.06)');
  cylGrad.addColorStop(0.78, 'rgba(6, 10, 24, 0.46)');
  cylGrad.addColorStop(0.92, 'rgba(255, 255, 255, 0.20)');
  cylGrad.addColorStop(1.0, 'rgba(4, 8, 18, 0.72)');
  g.globalAlpha = 1;
  g.fillStyle = cylGrad;
  g.fillRect(cx - maxRadiusPx - 16, topY - 24, (maxRadiusPx + 16) * 2, height + 48);

  // Layer C: Luminous backlit belly bloom (simulates studio softbox shining through translucent glass).
  const coreLight = g.createRadialGradient(
    cx - maxRadiusPx * 0.16,
    topY + height * 0.40,
    maxRadiusPx * 0.08,
    cx,
    topY + height * 0.46,
    maxRadiusPx * 1.25
  );
  coreLight.addColorStop(0, 'rgba(255, 255, 255, 0.34)');
  coreLight.addColorStop(0.45, pal.glow);
  coreLight.addColorStop(1, 'rgba(0, 0, 0, 0)');
  g.save();
  g.globalCompositeOperation = 'screen';
  g.fillStyle = coreLight;
  g.fillRect(cx - maxRadiusPx - 16, topY - 24, (maxRadiusPx + 16) * 2, height + 48);
  g.restore();

  // Layer D: Hand-marvered Murano iridescent glaze swirl ribbons.
  g.save();
  g.globalCompositeOperation = 'screen';
  for (let s = 0; s < 3; s++) {
    const yBase = topY + height * (0.26 + s * 0.23);
    const drift = Math.sin(phaseTime * 0.7 + s * 1.9) * 14;
    g.beginPath();
    g.moveTo(cx - maxRadiusPx * 1.15, yBase + 36 + drift);
    g.bezierCurveTo(
      cx - maxRadiusPx * 0.35,
      yBase - 42 - drift,
      cx + maxRadiusPx * 0.35,
      yBase + 46 + drift,
      cx + maxRadiusPx * 1.15,
      yBase - 26 - drift
    );
    const veinGrad = g.createLinearGradient(cx - maxRadiusPx, yBase, cx + maxRadiusPx, yBase);
    veinGrad.addColorStop(0, 'rgba(255,255,255,0)');
    veinGrad.addColorStop(0.35, s === 1 ? pal.rim : pal.core);
    veinGrad.addColorStop(0.7, pal.glow);
    veinGrad.addColorStop(1, 'rgba(255,255,255,0)');
    g.strokeStyle = veinGrad;
    g.lineWidth = Math.max(8, maxRadiusPx * (0.14 - s * 0.02));
    g.globalAlpha = (0.16 + anneal * 0.08) * (1 - heatGlow * 0.45);
    g.lineCap = 'round';
    g.stroke();
  }
  g.restore();

  // Layer E: Molten furnace incandescence blend during Gather & Blow.
  if (heatGlow > 0.08) {
    const molten = g.createRadialGradient(
      cx,
      topY + height * 0.56,
      maxRadiusPx * 0.06,
      cx,
      topY + height * 0.48,
      height * 0.62
    );
    molten.addColorStop(0, `rgba(255, 248, 210, ${Math.min(0.95, heatGlow * 1.05)})`);
    molten.addColorStop(0.34, `rgba(255, 152, 46, ${Math.min(0.88, heatGlow * 0.92)})`);
    molten.addColorStop(0.72, `rgba(208, 52, 16, ${Math.min(0.75, heatGlow * 0.78)})`);
    molten.addColorStop(1, `rgba(92, 18, 10, ${Math.min(0.45, heatGlow * 0.45)})`);
    g.fillStyle = molten;
    g.fillRect(cx - maxRadiusPx - 16, topY - 24, (maxRadiusPx + 16) * 2, height + 48);
  }

  // Layer F: Solid thick-glass pontil base cushion at the bottom 13%.
  const baseZoneY = bottomY - height * 0.11;
  const baseGrad = g.createLinearGradient(cx, baseZoneY, cx, bottomY + 12);
  baseGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
  baseGrad.addColorStop(0.45, 'rgba(255, 255, 255, 0.22)');
  baseGrad.addColorStop(0.82, 'rgba(10, 18, 34, 0.48)');
  baseGrad.addColorStop(1, 'rgba(255, 255, 255, 0.32)');
  g.fillStyle = baseGrad;
  g.fillRect(cx - maxRadiusPx, baseZoneY, maxRadiusPx * 2, height * 0.16);

  // Inner curved thick-glass meniscus highlight above the solid base.
  g.beginPath();
  g.moveTo(cx - baseHalf * 0.85, baseZoneY + 10);
  g.quadraticCurveTo(cx, bottomY - 4, cx + baseHalf * 0.85, baseZoneY + 10);
  g.strokeStyle = 'rgba(255, 255, 255, 0.34)';
  g.lineWidth = 2.2;
  g.stroke();

  // Layer G: Suspended artisan micro-bubbles inside the glass wall.
  const bubbleCount = Math.round(10 + (1 - clarity) * 14);
  for (let b = 0; b < Math.min(GLASS_BUBBLES.length, bubbleCount); b++) {
    const bub = GLASS_BUBBLES[b];
    const sliceFloat = bub.v * (radii.length - 1);
    const sIdx = Math.min(radii.length - 1, Math.max(0, Math.round(sliceFloat)));
    const localW = pointsLeft[sIdx].w;
    const bx = cx + bub.u * localW * 0.82;
    const bob = Math.sin(phaseTime * 1.1 + bub.phase) * (heatGlow > 0.3 ? 3.5 : 0.8);
    const by = bottomY - bub.v * height + bob;
    const br = bub.r * (0.65 + (1 - clarity) * 0.55);

    g.beginPath();
    g.arc(bx, by, br, 0, Math.PI * 2);
    g.fillStyle = 'rgba(255, 255, 255, 0.14)';
    g.fill();
    g.strokeStyle = 'rgba(255, 255, 255, 0.34)';
    g.lineWidth = 0.8;
    g.stroke();

    // Micro specular glint on top-left of each bubble.
    g.beginPath();
    g.arc(bx - br * 0.32, by - br * 0.32, Math.max(0.6, br * 0.28), 0, Math.PI * 2);
    g.fillStyle = 'rgba(255, 255, 255, 0.72)';
    g.fill();
  }

  // Layer H: Primary left curved studio softbox reflection (wide glow + sharp filament).
  const drawContourRibbon = (pts, factor, lineWidth, strokeStyle, startIdx = 2, endTrim = 2) => {
    g.beginPath();
    for (let i = startIdx; i < pts.length - endTrim; i++) {
      const p = pts[i];
      const rx = cx + (p.x - cx) * factor;
      if (i === startIdx) g.moveTo(rx, p.y);
      else {
        const prev = pts[i - 1];
        const px = cx + (prev.x - cx) * factor;
        g.quadraticCurveTo(px, prev.y, (px + rx) / 2, (prev.y + p.y) / 2);
      }
    }
    g.strokeStyle = strokeStyle;
    g.lineWidth = lineWidth;
    g.lineCap = 'round';
    g.stroke();
  };

  const leftSoftGrad = g.createLinearGradient(cx, topY + height * 0.08, cx, bottomY - height * 0.12);
  leftSoftGrad.addColorStop(0, 'rgba(255, 255, 255, 0.06)');
  leftSoftGrad.addColorStop(0.24, 'rgba(255, 255, 255, 0.36)');
  leftSoftGrad.addColorStop(0.62, 'rgba(255, 255, 255, 0.22)');
  leftSoftGrad.addColorStop(1, 'rgba(255, 255, 255, 0.04)');
  drawContourRibbon(pointsLeft, 0.69, Math.max(10, maxRadiusPx * 0.13), leftSoftGrad, 2, 2);

  const leftSharpGrad = g.createLinearGradient(cx, topY + height * 0.06, cx, bottomY - height * 0.16);
  leftSharpGrad.addColorStop(0, 'rgba(255, 255, 255, 0.15)');
  leftSharpGrad.addColorStop(0.22, 'rgba(255, 255, 255, 0.88)');
  leftSharpGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.45)');
  leftSharpGrad.addColorStop(1, 'rgba(255, 255, 255, 0.08)');
  drawContourRibbon(pointsLeft, 0.72, Math.max(2.4, maxRadiusPx * 0.025), leftSharpGrad, 3, 2);

  // Subtle right counter-light Fresnel bounce reflection.
  const rightBounceGrad = g.createLinearGradient(cx, topY + height * 0.12, cx, bottomY - height * 0.12);
  rightBounceGrad.addColorStop(0, 'rgba(255, 255, 255, 0.05)');
  rightBounceGrad.addColorStop(0.35, 'rgba(235, 248, 255, 0.38)');
  rightBounceGrad.addColorStop(0.75, 'rgba(255, 255, 255, 0.16)');
  rightBounceGrad.addColorStop(1, 'rgba(255, 255, 255, 0.03)');
  drawContourRibbon(pointsRight, 0.84, Math.max(3.5, maxRadiusPx * 0.038), rightBounceGrad, 2, 2);

  // End clipped body.
  g.restore();

  // 4. Outer glass wall silhouette rim stroke.
  traceVesselOutline(g, pointsLeft, pointsRight, cx, bottomY);
  g.lineWidth = 2.0;
  g.strokeStyle = heatGlow > 0.55 ? 'rgba(255, 234, 178, 0.92)' : pal.rim;
  g.globalAlpha = 0.88;
  g.stroke();

  // 5. Double-wall rim lip & luminous interior throat.
  const rimRy = Math.max(5, rimHalf * 0.19);
  const mouthGrad = g.createLinearGradient(cx, topLeft.y - rimRy, cx, topLeft.y + rimRy);
  mouthGrad.addColorStop(0, 'rgba(8, 12, 22, 0.62)');
  mouthGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.22)');
  mouthGrad.addColorStop(1, 'rgba(255, 255, 255, 0.36)');

  g.beginPath();
  g.ellipse(cx, topLeft.y, rimHalf, rimRy, 0, 0, Math.PI * 2);
  g.fillStyle = mouthGrad;
  g.fill();

  // Inner wall thickness ring.
  g.beginPath();
  g.ellipse(cx, topLeft.y + 1, Math.max(4, rimHalf - 3.5), Math.max(3, rimRy - 1.5), 0, 0, Math.PI * 2);
  g.strokeStyle = 'rgba(255, 255, 255, 0.26)';
  g.lineWidth = 1.1;
  g.stroke();

  // Crisp bright front-rim specular lip arc.
  g.beginPath();
  g.ellipse(cx, topLeft.y, rimHalf, rimRy, 0, 0.08 * Math.PI, 0.92 * Math.PI);
  g.strokeStyle = heatGlow > 0.55 ? '#fff2cc' : '#ffffff';
  g.lineWidth = 2.2;
  g.globalAlpha = 0.92;
  g.stroke();

  // Softer back-rim edge.
  g.beginPath();
  g.ellipse(cx, topLeft.y, rimHalf, rimRy, 0, Math.PI, Math.PI * 2);
  g.strokeStyle = pal.rim;
  g.lineWidth = 1.4;
  g.globalAlpha = 0.62;
  g.stroke();

  g.restore();
}

function drawGhostBlueprint(g, cx, topY, height, maxHalfW, profile) {
  const bottomY = topY + height;
  g.save();
  g.setLineDash([7, 7]);
  g.strokeStyle = 'rgba(255, 215, 130, 0.48)';
  g.lineWidth = 2;
  for (const sign of [-1, 1]) {
    g.beginPath();
    for (let i = 0; i < profile.length; i++) {
      const t = i / (profile.length - 1);
      const y = bottomY - t * height;
      const x = cx + sign * profile[i] * maxHalfW;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
  }
  g.restore();
}

// Practice overrides the simulated airflow only. Live SDK frames never use it.
let practiceMode = 'auto';
let blinkNoticeUntil = 0;
const stagePanel = canvas.closest('.kiln-stage');
function chooseFlow(mode) {
  practiceMode = mode;
  $('practiceFlow').setAttribute('aria-pressed', String(mode === 'blow'));
  $('practiceFlow').firstChild.textContent = mode === 'blow' ? 'Ease off ' : 'Blow ';
  $('practiceAuto').setAttribute('aria-pressed', String(mode === 'auto'));
  $('practiceAuto').textContent = mode === 'auto' ? 'Auto breath on' : 'Resume auto';
}
$('practiceFlow').addEventListener('click', () => chooseFlow(practiceMode === 'blow' ? 'rest' : 'blow'));
$('practiceAuto').addEventListener('click', () => chooseFlow(practiceMode === 'auto' ? 'rest' : 'auto'));
$('practiceBlink').addEventListener('click', async () => {
  if ($('practice').hidden || !isSessionLive) return;
  const epoch = sessionEpoch;
  try {
    const res = await fetch('/api/sandbox/controls', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ blink: true }),
    });
    if (!res.ok) throw new Error();
  } catch {
    if (epoch === sessionEpoch) $('blinkIndicator').textContent = 'Blink unavailable';
  }
});

function setLabel(id, text) {
  const node = $(id);
  if (node.textContent !== text) node.textContent = text;
}

function renderGuide(nowMs, sandbox) {
  const sanctuary = sim.mode === 'sanctuary';
  if (stagePanel.dataset.stage !== sim.stage) stagePanel.dataset.stage = sim.stage;
  $('craftGuide').hidden = !isSessionLive;
  if (!isSessionLive) return;
  if (signalPaused) {
    setLabel('craftLabel', 'Paused');
    setLabel('craftCue', 'Waiting for signals');
    setLabel('craftAdvice', 'Shaping resumes with the next sample.');
    setLabel('blinkIndicator', '');
    $('annealTrack').hidden = true;
    return;
  }
  const ready = sim.stage === 'blow' && !sanctuary && sim.cue.startsWith('Ready');
  const cooling = sim.stage === 'anneal';
  setLabel('craftLabel', sanctuary ? 'Freeform' : `Commission 0${sim.commissionIndex + 1} / 04`);
  setLabel('craftCue', cooling ? 'Annealing' : ready ? 'Ready to anneal' : sim.cue);
  const next = sandbox ? 'Tap Blink twice, 0.22–1.25 s apart.' : 'Double-blink or press Space.';
  const advice = cooling ? 'Breathe comfortably as the glass cools.' :
    sim.stage === 'exhibit' ? (sandbox ? 'Tap Blink twice for a new piece.' : 'Double-blink to start a new piece.') :
    ready ? next : sanctuary ? 'Follow your own rhythm. There is no target.' : sim.commission.hint;
  setLabel('craftAdvice', advice);
  $('annealTrack').hidden = !cooling;
  if (cooling) $('annealFill').style.width = `${Math.round(sim.annealProgress * 100)}%`;
  const paired = nowMs < blinkNoticeUntil;
  setLabel('blinkIndicator', paired ? '2 / 2 · advanced' : latestBio.blinkArmed ? '1 / 2 · blink again' : '');
  if (paired) setLabel('valBlink', '2× advanced');
}

function renderKilnFrame(nowMs) {
  const dt = Math.min(0.1, (nowMs - lastFrameMs) / 1000);
  lastFrameMs = nowMs;

  const sandbox = latestBio.source === 'sandbox-non-live' && !$('practice').hidden;
  signalPaused = nowMs - lastSampleAt > 2500;
  const manual = sandbox && practiceMode !== 'auto';
  const bio = signalPaused ? IDLE_BIO : manual ? { ...latestBio, breathPhase: practiceMode === 'blow' ? 'exhale' : 'steady',
    airflow: practiceMode === 'blow' ? 0.64 : 0 } : latestBio;
  if (isSessionLive && !signalPaused && $('consentModal').classList.contains('hidden')) {
    sim.step(dt, bio);
    if (sim.stage !== lastStageSeen) {
      if (sim.stage === 'exhibit' && sim.completedReport) {
        gallery.push(sim.completedReport);
        renderGallery();
        playGlassChime([523.25, 659.25, 783.99, 1046.5]);
      } else {
        playGlassChime([440, 587.33]);
      }
      lastStageSeen = sim.stage;
      syncExhibitCard();
    }
  }
  updateAmbientAudio();

  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
    canvas.width = Math.max(320, Math.round(rect.width * dpr));
    canvas.height = Math.max(320, Math.round(rect.height * dpr));
  }
  const w = canvas.width;
  const h = canvas.height;
  const cx = w * 0.5;
  const compact = rect.width <= 660;
  const exhibiting = sim.stage === 'exhibit';
  const topY = compact ? 193 * dpr : Math.max(118 * dpr, h * 0.185);
  const foot = exhibiting
    ? h - Math.max($('exhibitCard').offsetHeight + 50, compact && sandbox ? 245 : 0) * dpr
    : h - (compact && sandbox ? 162 : 118) * dpr;
  const vesselH = Math.max(130 * dpr, Math.min(foot - topY, h * 0.58));
  const maxHalfW = Math.min(w * 0.30, vesselH * 0.52);

  const pulseBeat = reducedMotion ? 0 : Math.sin(nowMs * 0.006) * (0.3 + Math.abs(latestBio.arterialTrace || 0) * 0.4);
  const heatGlow = sim.stage === 'gather' ? 0.92 : sim.stage === 'blow' ? 0.65 - sim.clarity * 0.25 : sim.stage === 'anneal' ? 0.45 * (1 - sim.annealProgress) : 0.08;
  const pal = GLAZE_PALETTES[sim.glaze] || GLAZE_PALETTES['amber-gold'];

  // Furnace chamber background.
  const bg = ctx.createRadialGradient(cx, h * 0.58, 20, cx, h * 0.55, Math.max(w, h) * 0.65);
  bg.addColorStop(0, heatGlow > 0.4 ? `rgba(255, 118, 32, ${0.26 + pulseBeat * 0.05})` : pal.glow);
  bg.addColorStop(0.55, '#171219');
  bg.addColorStop(1, '#09080c');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Rising kiln embers synced to breath & heat.
  if (!reducedMotion) {
    const airBoost = 1 + (latestBio.airflow || 0) * 3.2;
    embers.forEach((e) => {
      e.y -= e.vy * airBoost * dt;
      e.x += e.drift * dt;
      if (e.y < 0) {
        e.y = 1.02;
        e.x = 0.25 + Math.random() * 0.5;
      }
      ctx.beginPath();
      ctx.arc(e.x * w, e.y * h, e.r * dpr, 0, Math.PI * 2);
      ctx.fillStyle = heatGlow > 0.35 ? 'rgba(255, 178, 88, 0.55)' : pal.core;
      ctx.fill();
    });
  }

  // Steel blowpipe rod extending from the top rim.
  ctx.save();
  const pipeGrad = ctx.createLinearGradient(cx - 10 * dpr, 0, cx + 10 * dpr, 0);
  pipeGrad.addColorStop(0, '#2a2c36');
  pipeGrad.addColorStop(0.5, '#9ea3b8');
  pipeGrad.addColorStop(1, '#262830');
  ctx.fillStyle = pipeGrad;
  if (!exhibiting) ctx.fillRect(cx - 6 * dpr, 0, 12 * dpr, topY + 14 * dpr);

  // Breath airflow glow rushing down the blowpipe on exhale.
  if (sim.stage === 'blow' && bio.breathPhase === 'exhale' && bio.airflow > 0.12) {
    ctx.strokeStyle = 'rgba(130, 232, 255, 0.72)';
    ctx.lineWidth = (2 + bio.airflow * 5) * dpr;
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, topY + vesselH * (1 - sim.blowCursor));
    ctx.stroke();
  }
  ctx.restore();

  // Ghost blueprint target contour in Craft Challenge mode.
  if (sim.mode === 'challenge' && sim.stage !== 'exhibit') {
    drawGhostBlueprint(ctx, cx, topY, vesselH, maxHalfW, sim.commission.profile);
  }

  // Sculpted Venetian glass vessel.
  drawGlassVessel(ctx, {
    cx,
    topY,
    height: vesselH,
    maxHalfW,
    radii: sim.radii,
    pal,
    anneal: sim.stage === 'exhibit' ? 1 : sim.annealProgress,
    heatGlow,
    pulseBeat,
    clarity: sim.clarity,
    phaseTime: reducedMotion ? 1.4 : nowMs * 0.001,
    showPedestal: true,
  });

  // Active luminous shaping ring / jacks caliper indicator during Blow stage.
  if (sim.stage === 'blow') {
    const bandY = topY + vesselH * (1 - sim.blowCursor);
    const sliceIdx = Math.min(SLICE_COUNT - 1, Math.max(0, Math.round(sim.blowCursor * (SLICE_COUNT - 1))));
    const curW = sim.radii[sliceIdx] * maxHalfW;
    ctx.save();
    const ringGrad = ctx.createLinearGradient(cx - maxHalfW * 1.05, bandY, cx + maxHalfW * 1.05, bandY);
    ringGrad.addColorStop(0, 'rgba(255, 224, 150, 0)');
    ringGrad.addColorStop(0.22, 'rgba(255, 224, 150, 0.85)');
    ringGrad.addColorStop(0.5, 'rgba(145, 232, 255, 0.32)');
    ringGrad.addColorStop(0.78, 'rgba(255, 224, 150, 0.85)');
    ringGrad.addColorStop(1, 'rgba(255, 224, 150, 0)');
    ctx.strokeStyle = ringGrad;
    ctx.lineWidth = 2.2 * dpr;
    ctx.beginPath();
    ctx.moveTo(cx - maxHalfW * 1.05, bandY);
    ctx.lineTo(cx + maxHalfW * 1.05, bandY);
    ctx.stroke();

    // Glowing caliper dots flanking the live glass wall.
    for (const sign of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(cx + sign * (curW + 10 * dpr), bandY, 3.6 * dpr, 0, Math.PI * 2);
      ctx.fillStyle = bio.breathPhase === 'exhale' ? '#8ce8ff' : '#ffe096';
      ctx.fill();
      if (sim.mode === 'challenge') {
        const targetX = cx + sign * sim.commission.profile[sliceIdx] * maxHalfW;
        ctx.fillStyle = '#ffda86';
        ctx.fillRect(targetX - 1.4 * dpr, bandY - 8 * dpr, 2.8 * dpr, 16 * dpr);
      }
    }
    ctx.restore();
  }

  // Update lightweight HUD text.
  const sanctuary = sim.mode === 'sanctuary';
  $('hudOrder').textContent = sanctuary ? 'Freeform' : sim.commission.name;
  $('hudFidelity').textContent = isSessionLive && !sanctuary ? `${sim.fidelity()}%` : '--';
  $('hudClarity').textContent = isSessionLive && !sanctuary ? `${Math.round(sim.clarity * 100)}%` : '--';
  $('hudTemp').textContent = isSessionLive ? `${latestBio.kilnTempC || 920}°C` : '--';

  document.querySelectorAll('#stageStepper li').forEach((li) => {
    const st = li.dataset.stage;
    const curIdx = STAGES.indexOf(sim.stage);
    const idx = STAGES.indexOf(st);
    if (idx === curIdx) li.setAttribute('aria-current', 'step');
    else li.removeAttribute('aria-current');
    li.classList.toggle('active', idx === curIdx);
    li.classList.toggle('done', idx < curIdx);
  });

  renderGuide(nowMs, sandbox);
  const hintByStage = {
    gather: 'The band will start moving when the glass is warm.',
    blow: sandbox ? 'Toggle Blow (F) to shape the glass · Blink twice (B) to cool it' :
      sanctuary ? 'Shape the glass with each exhale · Double-blink or press Space to cool it'
        : 'Exhale at the gold marks · Double-blink or press Space to anneal',
    anneal: 'Cooling the glass · let the kiln finish for you',
    exhibit: 'Vessel cooled and exhibited · Double-blink or press Space to craft another',
  };
  const hint = !isSessionLive ? 'Start a session to shape the glass' :
    signalPaused ? 'Waiting for input · the kiln is paused' : hintByStage[sim.stage];
  if ($('stageHint').textContent !== hint) $('stageHint').textContent = hint;

  requestAnimationFrame(renderKilnFrame);
}

function updateMetricsUI(m) {
  lastSampleAt = performance.now();
  signalPaused = false;
  latestBio = m;
  $('valPulse').textContent = m.pulseBpm !== null ? Math.round(m.pulseBpm) : '--';
  $('subPulse').textContent = m.pulseConfidence !== null
    ? `Conf ${Math.round(m.pulseConfidence)}% · ${m.pulseStable ? 'Locked' : 'Settling'}`
    : 'Calibrating pulse...';
  $('valBreath').textContent = m.breathingBpm !== null ? m.breathingBpm.toFixed(1) : '--';
  $('subBreath').textContent = m.source === 'sandbox-non-live' && practiceMode !== 'auto'
    ? (practiceMode === 'blow' ? 'Manual · blowing' : 'Manual · resting')
    : `Phase: ${m.breathPhase} · Airflow ${Math.round((m.airflow || 0) * 100)}%`;
  $('valHrv').textContent = m.hrvRmssd !== null ? Math.round(m.hrvRmssd) : '--';
  $('valEda').textContent = m.edaValue !== null ? m.edaValue.toFixed(2) : '--';

  const pal = GLAZE_PALETTES[m.glaze] || GLAZE_PALETTES['amber-gold'];
  $('glazeSwatch').style.background = pal.core;
  $('valGlaze').textContent = pal.name;
  $('subExpr').textContent = `Expression: ${m.dominantExpression || 'neutral'}`;

  $('blinkRing').classList.toggle('armed', Boolean(m.blinkArmed));
  $('valBlink').textContent = m.doubleBlinkTriggered ? '2× Triggered!' : m.blinkArmed ? '1st Blink...' : m.blinking ? 'Blink' : 'Ready';

  if (m.arterialTrace !== null) {
    pulseTraceBuf.push(m.arterialTrace);
    if (pulseTraceBuf.length > 60) pulseTraceBuf.shift();
    drawSparkline(sparkPulseCtx, pulseTraceBuf, '#ff7875');
  }
  const breathSample = m.chestTrace !== null ? m.chestTrace : m.abdomenTrace;
  if (breathSample !== null) {
    breathTraceBuf.push(breathSample);
    if (breathTraceBuf.length > 60) breathTraceBuf.shift();
    drawSparkline(sparkBreathCtx, breathTraceBuf, '#6ce5c2');
  }

  if (m.doubleBlinkTriggered && $('consentModal').classList.contains('hidden')) {
    blinkNoticeUntil = performance.now() + 1500;
    advanceStudioStage();
  }
}

function updateStatusUI(state) {
  const badge = $('sourceBadge');
  $('sdkVersionTag').textContent = `SDK v${state.sdkVersion || '3.5'}`;
  isSessionLive = state.mode !== 'idle' && state.status !== 'error';
  $('sandboxPanel').classList.toggle('hidden', state.mode !== 'sandbox');
  $('practice').hidden = state.mode !== 'sandbox' || !isSessionLive;
  $('signalTitle').textContent = state.mode === 'sandbox' ? 'Sandbox Signals' :
    state.mode === 'live-file' ? 'SmartSpectra · video' :
    state.mode === 'idle' ? 'SmartSpectra Signals' : 'Live SmartSpectra Signals';

  if (state.status === 'error') {
    badge.className = 'badge badge-error';
    badge.textContent = 'Error — Check API Key / Setup';
  } else if (state.mode === 'live-camera' || state.mode === 'live-file') {
    if (state.status === 'running') {
      badge.className = 'badge badge-live';
      badge.textContent = state.mode === 'live-file' ? '● SMARTSPECTRA · FILE' : '● LIVE SMARTSPECTRA SDK';
    } else {
      badge.className = 'badge badge-sandbox';
      badge.textContent = '◌ CONNECTING SMARTSPECTRA...';
    }
  } else if (state.mode === 'sandbox') {
    badge.className = 'badge badge-sandbox';
    badge.textContent = '◌ SANDBOX PREVIEW (NON-LIVE)';
  } else {
    badge.className = 'badge badge-idle';
    badge.textContent = 'Camera Off';
  }

  const pill = $('validationPill');
  if (state.mode === 'sandbox') {
    pill.textContent = 'Simulated signals · camera off';
    pill.className = 'validation-pill';
  } else if (state.status === 'error' && state.lastError?.message) {
    pill.textContent = `SDK Error (${state.lastError.code}): ${state.lastError.message}`;
    pill.className = 'validation-pill warn';
  } else if (state.validation) {
    pill.textContent = state.validation.text;
    pill.className = 'validation-pill ' + (state.validation.ok ? 'ok' : 'warn');
  }
}

function connectStream() {
  const stream = new EventSource('/api/stream');
  eventSource = stream;
  stream.onerror = () => {
    if (stream !== eventSource) return;
    lastSampleAt = -Infinity;
    signalPaused = true;
    $('sourceBadge').textContent = 'Reconnecting…';
    $('sourceBadge').className = 'badge badge-sandbox';
  };
  // EventSource.close() cannot cancel events that are already in the task queue.
  const listen = (type, handler) => stream.addEventListener(type, (ev) => {
    if (stream === eventSource) handler(JSON.parse(ev.data));
  });
  listen('metrics', (metrics) => {
    if (isSessionLive) updateMetricsUI(metrics);
  });
  listen('status', (state) => {
    if (state.mode === 'idle' && !state.consentGranted) {
      clearSession();
      if (state.status === 'error') showConsentError(state.lastError?.message || 'SmartSpectra stopped. Check setup and restart.');
    } else updateStatusUI(state);
  });
  listen('validation', (v) => {
    $('validationPill').textContent = v.text;
    $('validationPill').className = 'validation-pill ' + (v.ok ? 'ok' : 'warn');
  });
  listen('sdkError', (e) => {
    $('validationPill').textContent = `SDK Error (${e.code}): ${e.message}`;
    $('validationPill').className = 'validation-pill warn';
  });
  listen('wiped', clearSession);
}

function syncSetupControls() {
  const active = Boolean(eventSource);
  for (const id of ['btnCheckReadiness', 'btnStartLive', 'btnStartSandbox', 'chkConsent',
    'chkTelemetry', 'apiKeyInput', 'videoFileInput', 'cameraSelect']) {
    $(id).disabled = active || setupBusy || needsWipeRetry;
  }
  $('btnReturnStudio').classList.toggle('hidden', !active);
  $('btnModalWipe').classList.toggle('hidden', !active && !needsWipeRetry && !pendingSetup);
  $('btnModalWipe').disabled = setupBusy && needsWipeRetry;
}

function setConsentGate(open) {
  $('consentModal').classList.toggle('hidden', !open);
  document.querySelector('.topbar').inert = open;
  document.querySelector('.workspace').inert = open;
  syncSetupControls();
  if (open) $('consentTitle').focus();
  else canvas.focus({ preventScroll: true });
}

function clearSession() {
  ++sessionEpoch;
  pendingSetup?.abort();
  pendingSetup = null;
  eventSource?.close();
  eventSource = null;
  isSessionLive = false;
  setupBusy = false;
  latestBio = IDLE_BIO;
  signalPaused = true;
  lastSampleAt = -Infinity;
  chooseFlow('auto');
  blinkNoticeUntil = 0;
  for (const id of ['blinkIndicator', 'craftCue', 'craftAdvice', 'craftLabel']) $(id).textContent = '';
  $('annealFill').style.width = '0';
  audioCtx?.close().catch(() => {});
  audioCtx = kilnOsc = kilnGain = breathNoiseGain = null;

  pulseTraceBuf.length = breathTraceBuf.length = gallery.length = 0;
  // Reset canvas backing stores and saved drawing paths, even in a suspended tab.
  for (const c of [canvas, sparkPulseCtx.canvas, sparkBreathCtx.canvas]) c.width = c.width;
  for (const ember of embers) {
    ember.x = Math.random();
    ember.y = Math.random();
  }
  sim.selectCommission(0);
  renderCommissions();
  setStudioMode('challenge');
  const defaults = {
    valPulse: '--', subPulse: 'Waiting for lock', valBreath: '--', subBreath: 'Phase: steady',
    valHrv: '--', valEda: '--', valBlink: 'Ready', valGlaze: '--', subExpr: 'Expression: --',
    hudTemp: '--', hudFidelity: '--', hudClarity: '--', hudOrder: sim.commission.name,
    stageHint: 'Start a session to shape the glass', readinessResult: '', sbBreathOut: '7.5', sbCompOut: '82%',
  };
  for (const [id, text] of Object.entries(defaults)) $(id).textContent = text;
  $('glazeSwatch').style.background = '';
  $('blinkRing').classList.remove('armed');
  $('chkConsent').checked = $('chkTelemetry').checked = false;
  $('apiKeyInput').value = $('videoFileInput').value = $('cameraSelect').value = '';
  $('sbBreath').value = $('sbBreath').defaultValue;
  $('sbComp').value = $('sbComp').defaultValue;
  $('sbExpr').selectedIndex = 0;
  $('readinessResult').classList.add('hidden');
  showConsentError('');
  updateStatusUI({ mode: 'idle', status: 'idle', validation: { ok: true, text: 'Awaiting a new session.' } });
  setConsentGate(true);
}

async function stopAndWipe() {
  if (setupBusy && needsWipeRetry) return;
  // Revoke access immediately, even if the server is unreachable.
  clearSession();
  const epoch = sessionEpoch;
  setupBusy = true;
  needsWipeRetry = true;
  syncSetupControls();
  $('sourceBadge').textContent = 'Stopping…';
  $('readinessResult').textContent = 'Clearing this session. Waiting for SmartSpectra to stop…';
  $('readinessResult').classList.remove('hidden');
  try {
    const res = await fetch('/api/session/wipe', { method: 'POST', signal: AbortSignal.timeout(15000) });
    const state = await res.json();
    if (sessionEpoch !== epoch) return;
    if (!res.ok || state.mode !== 'idle' || state.consentGranted !== false) throw new Error();
    needsWipeRetry = false;
    updateStatusUI(state);
  } catch {
    if (sessionEpoch !== epoch) return;
    $('sourceBadge').textContent = 'Stop unconfirmed';
    showConsentError('This tab is cleared. Camera shutdown could not be confirmed. Retry Stop & Wipe or stop the local server.');
  } finally {
    if (sessionEpoch === epoch) {
      $('readinessResult').textContent = '';
      $('readinessResult').classList.add('hidden');
      setupBusy = false;
      syncSetupControls();
      if (needsWipeRetry) $('btnModalWipe').focus();
    }
  }
}

async function loadInitialStatus() {
  const epoch = sessionEpoch;
  const res = await fetch('/api/status');
  const data = await res.json();
  if (epoch !== sessionEpoch || eventSource || setupBusy) return;
  $('sdkVersionTag').textContent = `SDK v${data.sdkVersion || '3.5'}`;

  const select = $('cameraSelect');
  select.innerHTML = '';
  const defOpt = document.createElement('option');
  defOpt.value = '';
  defOpt.textContent = 'Default Camera (SDK Auto)';
  select.appendChild(defOpt);
  for (const cam of data.cameras || []) {
    const opt = document.createElement('option');
    opt.value = cam.id;
    opt.textContent = cam.name || cam.id;
    select.appendChild(opt);
  }
  $('envKeyHint').textContent = data.hasEnvApiKey ? '(env key ready)' : '(required for live camera)';
}

function showConsentError(msg) {
  $('consentError').textContent = msg;
  $('consentError').classList.toggle('hidden', !msg);
}

async function runSetup(action) {
  if (setupBusy || eventSource || needsWipeRetry) return;
  const preview = action === 'sandbox';
  const probe = action === 'readiness';
  showConsentError('');
  if (!preview && !$('chkConsent').checked) {
    $('chkConsent').focus();
    return showConsentError('Please check the camera consent box before using SmartSpectra.');
  }

  const epoch = sessionEpoch;
  const box = $('readinessResult');
  setupBusy = true;
  pendingSetup = new AbortController();
  syncSetupControls();
  try {
    if (!probe) ensureAudio();
    box.textContent = probe ? 'Checking device readiness…' : preview ? 'Opening camera-free preview…' : 'Starting SmartSpectra…';
    box.classList.remove('hidden');
    // Preview acknowledges only simulated input and never transmits live settings.
    const body = preview ? { mode: 'sandbox', consent: true } : {
      consent: true, apiKey: $('apiKeyInput').value, cameraId: $('cameraSelect').value,
      enableTelemetry: $('chkTelemetry').checked,
      ...(!probe && { mode: 'live', videoFile: $('videoFileInput').value }),
    };
    const res = await fetch(probe ? '/api/readiness' : '/api/session/start', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      signal: pendingSetup.signal,
    });
    const data = await res.json();
    if (epoch !== sessionEpoch) return;
    if (!res.ok) throw new Error(data.error || 'Could not start SmartSpectra.');
    if (probe) {
      box.textContent = `Device Readiness Verdict: ${String(data.verdict).toUpperCase()} — ${data.reason || 'Camera and metrics pipeline ready.'}`;
      return;
    }
    box.classList.add('hidden');
    box.textContent = '';
    $('apiKeyInput').value = $('videoFileInput').value = '';
    if (preview) $('chkConsent').checked = $('chkTelemetry').checked = false;
    updateStatusUI(data);
    connectStream();
    setConsentGate(false);
    playGlassChime([392, 523.25]);
  } catch (err) {
    if (epoch !== sessionEpoch) return;
    box.classList.add('hidden');
    box.textContent = '';
    showConsentError(err.message);
  } finally {
    if (epoch === sessionEpoch) {
      setupBusy = false;
      pendingSetup = null;
      syncSetupControls();
      if (!eventSource) $(probe ? 'btnCheckReadiness' : preview ? 'btnStartSandbox' : 'btnStartLive').focus();
    }
  }
}

$('btnCheckReadiness').addEventListener('click', () => runSetup('readiness'));
$('btnStartLive').addEventListener('click', () => runSetup('live'));
$('btnStartSandbox').addEventListener('click', () => runSetup('sandbox'));
$('btnStopWipe').addEventListener('click', stopAndWipe);
$('btnModalWipe').addEventListener('click', stopAndWipe);
$('btnReturnStudio').addEventListener('click', () => setConsentGate(false));
$('btnConsentOpen').addEventListener('click', () => {
  setConsentGate(true);
  const box = $('readinessResult');
  box.classList.remove('hidden');
  box.textContent = `${$('sourceBadge').textContent}. Stop and wipe this session to change setup.`;
});

function setStudioMode(mode) {
  sim.setMode(mode);
  lastStageSeen = sim.stage;
  const sanctuary = mode === 'sanctuary';
  for (const [id, pressed] of [['modeChallenge', !sanctuary], ['modeSanctuary', sanctuary]]) {
    $(id).classList.toggle('active', pressed);
    $(id).setAttribute('aria-pressed', String(pressed));
  }
  $('commissionList').classList.toggle('hidden', sanctuary);
  $('commissionPanel').querySelector('.panel-head').classList.toggle('hidden', sanctuary);
  for (const id of ['hudFidelity', 'hudClarity']) $(id).closest('.chip').classList.toggle('hidden', sanctuary);
  $('hudOrder').closest('.chip').querySelector('.chip-label').textContent = sanctuary ? 'Studio' : 'Order';
  renderGallery();
  syncExhibitCard();
}
$('modeChallenge').addEventListener('click', () => setStudioMode('challenge'));
$('modeSanctuary').addEventListener('click', () => setStudioMode('sanctuary'));

$('btnAdvance').addEventListener('click', advanceStudioStage);
$('btnResetVessel').addEventListener('click', () => {
  sim.resetVessel();
  lastStageSeen = sim.stage;
  syncExhibitCard();
});
$('btnNextVessel').addEventListener('click', () => {
  if (sim.mode === 'challenge') {
    sim.selectCommission(sim.commissionIndex + 1);
    renderCommissions();
  } else {
    sim.resetVessel();
  }
  lastStageSeen = sim.stage;
  syncExhibitCard();
});
$('btnDownloadPng').addEventListener('click', () => {
  if (sim.completedReport) exportVesselPng(sim.completedReport);
});

$('btnAudio').addEventListener('click', () => {
  audioEnabled = !audioEnabled;
  $('btnAudio').setAttribute('aria-pressed', String(audioEnabled));
  $('btnAudio').textContent = audioEnabled ? 'Sound On' : 'Sound Off';
  if (audioEnabled) ensureAudio();
});

$('btnContrast').addEventListener('click', () => {
  const on = document.body.classList.toggle('high-contrast');
  $('btnContrast').setAttribute('aria-pressed', String(on));
});

$('btnMotion').addEventListener('click', () => {
  reducedMotion = !reducedMotion;
  $('btnMotion').setAttribute('aria-pressed', String(reducedMotion));
  $('btnMotion').textContent = reducedMotion ? 'Motion Reduced' : 'Motion Full';
});

function syncSandboxSliders() {
  const breathRate = Number($('sbBreath').value);
  const composure = Number($('sbComp').value) / 100;
  const expression = $('sbExpr').value;
  $('sbBreathOut').textContent = breathRate.toFixed(1);
  $('sbCompOut').textContent = `${Math.round(composure * 100)}%`;
  fetch('/api/sandbox/controls', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ breathRate, composure, expression }),
  }).catch(() => {});
}
$('sbBreath').addEventListener('input', syncSandboxSliders);
$('sbComp').addEventListener('input', syncSandboxSliders);
$('sbExpr').addEventListener('change', syncSandboxSliders);

window.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
  if (!$('consentModal').classList.contains('hidden')) {
    if (e.key === 'Escape' && eventSource) setConsentGate(false);
    return;
  }
  if (e.target.isContentEditable || e.target.closest?.('input, textarea, select, a, summary')) return;
  if (e.code === 'Space' || e.code === 'Enter') {
    if (e.target.closest?.('button, [role="button"]')) return;
    e.preventDefault();
    if (!e.repeat) advanceStudioStage();
  } else if (e.repeat) {
    return;
  } else if (!$('practice').hidden && /^[bf]$/i.test(e.key)) {
    $(e.key.toLowerCase() === 'f' ? 'practiceFlow' : 'practiceBlink').click();
  } else if (sim.mode === 'challenge' && /^[1-4]$/.test(e.key)) {
    sim.selectCommission(Number(e.key) - 1);
    lastStageSeen = sim.stage;
    renderCommissions($('commissionList').contains(document.activeElement));
    syncExhibitCard();
  } else if (e.key.toLowerCase() === 'm') {
    $('btnAudio').click();
  }
});

$('btnMotion').setAttribute('aria-pressed', String(reducedMotion));
$('btnMotion').textContent = reducedMotion ? 'Motion Reduced' : 'Motion Full';

function initializeStudio() {
  clearSession();
  const epoch = sessionEpoch;
  loadInitialStatus().catch(() => {
    if (epoch === sessionEpoch && !eventSource) showConsentError('Unable to load devices. Check your local server.');
  });
}
initializeStudio();
window.addEventListener('pagehide', clearSession);
window.addEventListener('pageshow', (e) => { if (e.persisted) initializeStudio(); });
requestAnimationFrame(renderKilnFrame);
