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
    targetClarity: 75,
    difficulty: 'Apprentice',
    profile: sampleProfile((t) => 0.24 + 0.34 * Math.sin(Math.pow(t, 0.72) * Math.PI * 0.88) + 0.04 * t),
  },
  {
    id: 'tidepool-lantern',
    name: 'Tidepool Lantern',
    subtitle: 'Luminous pear swell · graceful narrow collar',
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
      // Sweep the shaping zone smoothly along the vessel height.
      const sweepSpeed = 0.11 + (phase === 'inhale' ? 0.08 : 0.03);
      this.blowCursor += this.blowDirection * sweepSpeed * dt;
      if (this.blowCursor >= 0.92) {
        this.blowCursor = 0.92;
        this.blowDirection = -1;
      } else if (this.blowCursor <= 0.10) {
        this.blowCursor = 0.10;
        this.blowDirection = 1;
      }

      const targetProfile = this.commission.profile;
      const instability = clamp(1 - smoothness * 0.65 - composure * 0.35, 0, 0.85);
      this.rippleEnergy = this.rippleEnergy * 0.9 + instability * airflow * 0.25;

      for (let i = 0; i < SLICE_COUNT; i++) {
        const t = i / (SLICE_COUNT - 1);
        const dist = Math.abs(t - this.blowCursor);
        const influence = Math.exp(-Math.pow(dist / 0.19, 2));

        if (phase === 'exhale' && airflow > 0.14) {
          if (this.mode === 'challenge') {
            // Pulls softly toward target contour while obeying real breath force (over-blowing can overshoot).
            const desired = targetProfile[i];
            const overblow = (1 - composure) * 0.12;
            const push = (desired + overblow - this.radii[i]) * airflow * 1.15 * influence * dt;
            const wave = Math.sin(this.elapsedSec * 7 + i * 0.9) * this.rippleEnergy * 0.018 * influence;
            this.radii[i] = clamp(this.radii[i] + push + wave, 0.12, 0.78);
          } else {
            // Open Sanctuary: organic breathing sculpture shaped purely by breath rhythm & composure.
            const organic = 0.22 + airflow * 0.34 * influence;
            this.radii[i] = clamp(this.radii[i] + (organic - this.radii[i]) * 0.55 * influence * dt, 0.14, 0.72);
          }
        } else if (phase === 'steady') {
          // Gentle centrifugal smoothing while spinning the blowpipe.
          const prev = this.radii[Math.max(0, i - 1)];
          const next = this.radii[Math.min(SLICE_COUNT - 1, i + 1)];
          const avg = (prev + this.radii[i] + next) / 3;
          this.radii[i] += (avg - this.radii[i]) * composure * 0.7 * dt;
        }
      }

      const clarityDelta = (composure * 0.6 + smoothness * 0.4 - 0.45) * 0.18 * dt;
      this.clarity = clamp(this.clarity + clarityDelta, 0.2, 0.99);
      return this.snapshot();
    }

    if (this.stage === 'anneal') {
      // Annealing stage: slow, composed breathing smooths imperfections and crystallizes clarity.
      const annealSpeed = 0.08 + composure * 0.22 + smoothness * 0.08;
      this.annealProgress = clamp(this.annealProgress + annealSpeed * dt, 0, 1);
      for (let i = 1; i < SLICE_COUNT - 1; i++) {
        const smooth = (this.radii[i - 1] + this.radii[i] * 2 + this.radii[i + 1]) / 4;
        this.radii[i] += (smooth - this.radii[i]) * (0.4 + composure * 0.9) * dt;
      }
      this.clarity = clamp(this.clarity + (0.14 + composure * 0.26) * dt, 0.2, 1.0);
      if (this.annealProgress >= 1) {
        this.stage = 'exhibit';
        this.completedReport = this.evaluateVessel();
      }
      return this.snapshot();
    }

    return this.snapshot();
  }

  evaluateVessel() {
    const target = this.commission.profile;
    let absErr = 0;
    let roughness = 0;
    for (let i = 0; i < SLICE_COUNT; i++) {
      absErr += Math.abs(this.radii[i] - target[i]);
      if (i > 0 && i < SLICE_COUNT - 1) {
        const mid = (this.radii[i - 1] + this.radii[i + 1]) / 2;
        roughness += Math.abs(this.radii[i] - mid);
      }
    }
    const meanErr = absErr / SLICE_COUNT;
    const fidelity = this.mode === 'sanctuary'
      ? Math.round(clamp(92 - (roughness / SLICE_COUNT) * 260, 72, 100))
      : Math.round(clamp(100 - meanErr * 230, 0, 100));
    const clarityPct = Math.round(clamp(this.clarity * 100, 0, 100));
    const symmetry = Math.round(clamp(100 - (roughness / SLICE_COUNT) * 420, 35, 100));
    const total = Math.round(fidelity * 0.5 + clarityPct * 0.35 + symmetry * 0.15);
    const grade = total >= 90 ? 'S' : total >= 80 ? 'A' : total >= 68 ? 'B' : 'C';

    return {
      mode: this.mode,
      commissionId: this.commission.id,
      commissionName: this.mode === 'sanctuary' ? 'Open Kiln Sculpture' : this.commission.name,
      glaze: this.glaze,
      glazeName: GLAZE_PALETTES[this.glaze]?.name || 'Amber Sun',
      fidelity,
      clarity: clarityPct,
      symmetry,
      total,
      grade,
      radii: this.radii.map((r) => Number(r.toFixed(3))),
      craftedAt: new Date().toISOString(),
    };
  }

  snapshot() {
    return {
      mode: this.mode,
      stage: this.stage,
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
