/**
 * Glassblowing vessel blueprints, physics simulation, and scoring.
 * Shared between browser UI and Node unit tests.
 */

export const SLICE_COUNT = 28;

export const GLAZE_PALETTES = {
  'celadon': {
    name: 'Celadon Jade',
    core: '#9ce6d4',
    mid: '#3ca396',
    rim: '#e2fff7',
    glow: 'rgba(104, 224, 198, 0.45)',
  },
  'cobalt-opal': {
    name: 'Cobalt Opal',
    core: '#94c5ff',
    mid: '#2d5fb8',
    rim: '#e8f3ff',
    glow: 'rgba(110, 168, 255, 0.48)',
  },
  'amber-gold': {
    name: 'Amber Sun',
    core: '#ffd178',
    mid: '#d46a1c',
    rim: '#fff3cf',
    glow: 'rgba(255, 169, 64, 0.55)',
  },
  'crimson-ember': {
    name: 'Ruby Ember',
    core: '#ff9684',
    mid: '#b8253b',
    rim: '#ffe1db',
    glow: 'rgba(255, 96, 112, 0.5)',
  },
  'aurora-pearl': {
    name: 'Aurora Pearl',
    core: '#d8b4ff',
    mid: '#5c4bc4',
    rim: '#f5e8ff',
    glow: 'rgba(196, 150, 255, 0.5)',
  },
};

function sampleProfile(fn) {
  const out = [];
  for (let i = 0; i < SLICE_COUNT; i++) {
    const t = i / (SLICE_COUNT - 1); // 0 = base, 1 = rim
    out.push(Number(fn(t).toFixed(3)));
  }
  return out;
}

export const COMMISSIONS = [
  {
    id: 'kyoto-chawan',
    name: 'Kyoto Tea Vessel',
    subtitle: 'Grounded belly · calm introductory craft',
    hint: 'Follow the broad belly with easy, even exhales.',
    sweep: { speed: 0.108, width: 0.2, spill: 0.025 },
    zones: [[0.18, 'foot'], [0.74, 'belly'], [1, 'rim']],
    targetClarity: 75,
    difficulty: 'Apprentice',
    profile: sampleProfile((t) => 0.24 + 0.34 * Math.sin(Math.pow(t, 0.72) * Math.PI * 0.88) + 0.04 * t),
  },
  {
    id: 'tidepool-lantern',
    name: 'Tidepool Lantern',
    subtitle: 'Luminous pear swell · graceful narrow collar',
    hint: 'Fill the low belly. Ease off at the collar.',
    sweep: { speed: 0.098, width: 0.145, spill: 0.07 },
    zones: [[0.15, 'foot'], [0.62, 'belly'], [0.9, 'collar'], [1, 'rim']],
    targetClarity: 80,
    difficulty: 'Artisan',
    profile: sampleProfile((t) => {
      const belly = 0.46 * Math.exp(-Math.pow((t - 0.36) / 0.26, 2));
      const lip = 0.16 * Math.exp(-Math.pow((t - 0.98) / 0.11, 2));
      return 0.19 + belly + lip;
    }),
  },
  {
    id: 'starlight-amphora',
    name: 'Starlight Amphora',
    subtitle: 'High shoulder · crisp slender neck',
    hint: 'Shape the high shoulder. Let the neck draw in.',
    sweep: { speed: 0.091, width: 0.12, spill: 0.09 },
    zones: [[0.32, 'base'], [0.73, 'shoulder'], [0.93, 'neck'], [1, 'rim']],
    targetClarity: 84,
    difficulty: 'Master',
    profile: sampleProfile((t) => {
      const shoulder = 0.44 * Math.exp(-Math.pow((t - 0.58) / 0.22, 2));
      const neck = -0.11 * Math.exp(-Math.pow((t - 0.84) / 0.09, 2));
      const flare = 0.15 * Math.pow(Math.max(0, t - 0.86) / 0.14, 1.5);
      return 0.20 + shoulder + neck + flare;
    }),
  },
  {
    id: 'imperial-gourd',
    name: 'Imperial Double Gourd',
    subtitle: 'Two breath swells · pinched waist equilibrium',
    hint: 'Round each lobe separately. Rest at the waist.',
    sweep: { speed: 0.082, width: 0.105, spill: 0.115 },
    zones: [[0.44, 'lower lobe'], [0.58, 'waist'], [0.86, 'upper lobe'], [1, 'rim']],
    targetClarity: 86,
    difficulty: 'Grandmaster',
    profile: sampleProfile((t) => {
      const low = 0.42 * Math.exp(-Math.pow((t - 0.27) / 0.17, 2));
      const high = 0.30 * Math.exp(-Math.pow((t - 0.72) / 0.14, 2));
      return 0.17 + low + high;
    }),
  },
];

export const STAGES = ['gather', 'blow', 'anneal', 'exhibit'];

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export class KilnSimulation {
  constructor({ mode = 'challenge', commissionIndex = 0 } = {}) {
    this.mode = mode; // 'challenge' | 'sanctuary'
    this.commissionIndex = commissionIndex % COMMISSIONS.length;
    this.resetVessel();
  }

  get commission() {
    return COMMISSIONS[this.commissionIndex];
  }

  get cue() {
    if (this.stage === 'gather') return 'Warming the glass';
    if (this.stage === 'anneal') return 'Let the glass cool · breathe comfortably';
    if (this.stage === 'exhibit') return 'Vessel complete';
    if (this.mode === 'sanctuary') return 'Breathe at your own pace';

    if (this.fidelity() >= 91) return 'Ready to anneal · double-blink or Space';
    const { profile, zones } = this.commission;
    const i = Math.round(this.blowCursor * (SLICE_COUNT - 1));
    const gap = profile[i] - this.radii[i];
    const [, zone] = zones.find(([end]) => this.blowCursor <= end);
    if (gap > 0.02) return `Shape the ${zone}`;
    return gap < -0.035 ? `Ease off · settle the ${zone}` : `Ease off · ${zone} on target`;
  }

  setMode(mode) {
    this.mode = mode === 'sanctuary' ? 'sanctuary' : 'challenge';
    this.resetVessel();
  }

  selectCommission(index) {
    this.commissionIndex = ((index % COMMISSIONS.length) + COMMISSIONS.length) % COMMISSIONS.length;
    this.resetVessel();
  }

  resetVessel() {
    this.stage = 'gather';
    this.gatherHeat = 0.25;
    this.blowCursor = 0.18; // Moves slowly from base -> rim while blowing
    this.blowDirection = 1;
    this.annealProgress = 0;
    this.radii = Array.from({ length: SLICE_COUNT }, (_, i) => {
      const t = i / (SLICE_COUNT - 1);
      return 0.16 + 0.05 * Math.sin(t * Math.PI);
    });
    this.clarity = 0.55;
    this.rippleEnergy = 0;
    this.glaze = 'amber-gold';
    this.glazeMix = { celadon: 0, 'cobalt-opal': 0, 'amber-gold': 1, 'crimson-ember': 0, 'aurora-pearl': 0 };
    this.elapsedSec = 0;
    this.completedReport = null;
  }

  advanceStage() {
    const idx = STAGES.indexOf(this.stage);
    if (idx < 0) return this.stage;
    if (this.stage === 'exhibit') {
      this.resetVessel();
      return this.stage;
    }
    this.stage = STAGES[idx + 1];
    if (this.stage === 'exhibit') {
      this.completedReport = this.evaluateVessel();
    }
    return this.stage;
  }

  step(dtSec, bio) {
    const dt = clamp(dtSec, 0.005, 0.15);
    this.elapsedSec += dt;

    const airflow = clamp(bio?.airflow ?? 0.1, 0, 1);
    const composure = clamp(bio?.composure ?? 0.65, 0.1, 1);
    const smoothness = clamp(bio?.smoothness ?? 0.7, 0.1, 1);
    const phase = bio?.breathPhase || 'steady';
    const glazeKey = bio?.glaze && GLAZE_PALETTES[bio.glaze] ? bio.glaze : 'amber-gold';

    if (this.stage !== 'exhibit') {
      this.glazeMix[glazeKey] = (this.glazeMix[glazeKey] || 0) + dt * (0.4 + composure * 0.6);
      let topGlaze = this.glaze;
      let topVal = -1;
      for (const [k, val] of Object.entries(this.glazeMix)) {
        if (val > topVal) {
          topVal = val;
          topGlaze = k;
        }
      }
      this.glaze = topGlaze;
    }

    if (this.stage === 'gather') {
      // Warming the molten gather: steady breathing raises gather readiness smoothly.
      const rate = 0.14 + composure * 0.18 + airflow * 0.1;
      this.gatherHeat = clamp(this.gatherHeat + rate * dt, 0, 1);
      for (let i = 0; i < SLICE_COUNT; i++) {
        const t = i / (SLICE_COUNT - 1);
        const target = 0.17 + 0.08 * Math.sin(t * Math.PI) * this.gatherHeat;
        this.radii[i] += (target - this.radii[i]) * Math.min(1, dt * 2.5);
      }
      if (this.gatherHeat >= 0.99) {
        this.stage = 'blow';
      }
      return this.snapshot();
    }

    if (this.stage === 'blow') {
      // The hot band moves independently of the player's breathing. Narrower
      // tools take longer to traverse the vessel, allowing time to reposition.
      const challenge = this.mode === 'challenge';
      const { speed, width, spill } = this.commission.sweep;
      const sweepSpeed = challenge ? speed : (phase === 'inhale' ? 0.19 : 0.14);
      this.blowCursor += this.blowDirection * sweepSpeed * dt;
      if (this.blowCursor >= 0.95) {
        this.blowCursor = 1.9 - this.blowCursor;
        this.blowDirection = -1;
      } else if (this.blowCursor <= 0.05) {
        this.blowCursor = 0.1 - this.blowCursor;
        this.blowDirection = 1;
      }

      const targetProfile = this.commission.profile;
      const instability = clamp(1 - smoothness * 0.65 - composure * 0.35, 0, 0.85);
      const pressure = phase === 'exhale' ? clamp((airflow - 0.12) / 0.42, 0, 1) : 0;
      this.rippleEnergy += (instability * pressure - this.rippleEnergy) * (1 - Math.exp(-6 * dt));

      for (let i = 0; i < SLICE_COUNT; i++) {
        const t = i / (SLICE_COUNT - 1);
        const dist = Math.abs(t - this.blowCursor);
        const influence = Math.exp(-Math.pow(dist / (challenge ? width : 0.19), 2));

        if (challenge) {
          // The mold guides expansion until the glass reaches the outline.
          // More air can still push through it. On a later light pass, surface
          // tension draws excess glass back around a narrow neck or waist.
          const gap = targetProfile[i] - this.radii[i];
          const expansion = gap > 0 ? Math.min(0.32, 0.085 + gap * 0.85) : spill;
          const settle = Math.min(0, gap) * 0.75 * Math.max(0, 1 - pressure * 4);
          const wave = Math.sin(this.elapsedSec * 7 + i * 0.9) * this.rippleEnergy * 0.13;
          const change = (pressure * expansion + settle + wave) * influence * dt;
          this.radii[i] = clamp(this.radii[i] + change, 0.1, 0.78);
        } else if (phase === 'exhale' && airflow > 0.14) {
          // Open Sanctuary: organic breathing sculpture shaped purely by breath rhythm & composure.
          const organic = 0.22 + airflow * 0.34 * influence;
          this.radii[i] = clamp(this.radii[i] + (organic - this.radii[i]) * 0.55 * influence * dt, 0.14, 0.72);
        } else if (phase === 'steady') {
          // Gentle centrifugal smoothing while spinning the blowpipe.
          const prev = this.radii[Math.max(0, i - 1)];
          const next = this.radii[Math.min(SLICE_COUNT - 1, i + 1)];
          const avg = (prev + this.radii[i] + next) / 3;
          this.radii[i] += (avg - this.radii[i]) * composure * 0.7 * dt;
        }
      }

      // While hot, glass stays somewhat cloudy. Waiting alone cannot polish it.
      const hotClarity = 0.25 + composure * 0.32 + smoothness * 0.2;
      this.clarity += (hotClarity - this.clarity) * (1 - Math.exp(-0.45 * dt));
      return this.snapshot();
    }

    if (this.stage === 'anneal') {
      // Annealing stage: slow, composed breathing smooths imperfections and crystallizes clarity.
      const annealSpeed = 0.08 + composure * 0.22 + smoothness * 0.08;
      this.annealProgress = clamp(this.annealProgress + annealSpeed * dt, 0, 1);
      for (let i = 1; i < SLICE_COUNT - 1; i++) {
        const smooth = (this.radii[i - 1] + this.radii[i] * 2 + this.radii[i + 1]) / 4;
        this.radii[i] += (smooth - this.radii[i]) * (0.25 + composure * 0.35) * dt;
      }
      const coolClarity = 0.33 + 0.42 * composure + 0.25 * smoothness;
      this.clarity += (coolClarity - this.clarity) * (1 - Math.exp(-1.1 * dt));
      if (this.annealProgress >= 1) {
        this.stage = 'exhibit';
        this.completedReport = this.evaluateVessel();
      }
      return this.snapshot();
    }

    return this.snapshot();
  }

  fidelity() {
    // A pinched waist or a narrow neck can occupy just a few slices. Include
    // the largest local miss so the rest of the vessel cannot hide one bulge.
    const target = this.commission.profile;
    let absErr = 0;
    let peakErr = 0;
    for (let i = 0; i < SLICE_COUNT; i++) {
      const err = Math.abs(this.radii[i] - target[i]);
      absErr += err;
      peakErr = Math.max(peakErr, err);
    }
    const error = 0.7 * absErr / SLICE_COUNT + 0.3 * peakErr;
    return Math.round(clamp(100 - error * 260, 0, 100));
  }

  evaluateVessel() {
    const vessel = {
      mode: this.mode,
      glaze: this.glaze,
      glazeName: GLAZE_PALETTES[this.glaze]?.name || 'Amber Sun',
      radii: this.radii.map((r) => Number(r.toFixed(3))),
      clarity: Math.round(clamp(this.clarity * 100, 0, 100)),
      craftedAt: new Date().toISOString(),
    };
    // Keep the optical clarity needed to draw a PNG. Freeform pieces have no score.
    if (this.mode === 'sanctuary') return { ...vessel, commissionName: 'Open Kiln Sculpture' };
    let roughness = 0;
    for (let i = 1; i < SLICE_COUNT - 1; i++) {
      const mid = (this.radii[i - 1] + this.radii[i + 1]) / 2;
      roughness += Math.abs(this.radii[i] - mid);
    }
    const fidelity = this.fidelity();
    const symmetry = Math.round(clamp(100 - (roughness / SLICE_COUNT) * 420, 35, 100));
    const total = Math.round(fidelity * 0.6 + vessel.clarity * 0.25 + symmetry * 0.15);
    const grade = total >= 90 ? 'S' : total >= 80 ? 'A' : total >= 68 ? 'B' : 'C';

    return {
      ...vessel,
      commissionId: this.commission.id,
      commissionName: this.commission.name,
      fidelity,
      symmetry,
      total,
      grade,
    };
  }

  snapshot() {
    return {
      mode: this.mode,
      stage: this.stage,
      cue: this.cue,
      commissionIndex: this.commissionIndex,
      commission: this.commission,
      gatherHeat: Number(this.gatherHeat.toFixed(3)),
      blowCursor: Number(this.blowCursor.toFixed(3)),
      annealProgress: Number(this.annealProgress.toFixed(3)),
      clarity: Number(this.clarity.toFixed(3)),
      glaze: this.glaze,
      radii: this.radii.map((r) => Number(r.toFixed(3))),
      completedReport: this.completedReport,
    };
  }
}
