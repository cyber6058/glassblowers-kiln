import assert from 'node:assert/strict';
import test from 'node:test';
import { COMMISSIONS, KilnSimulation } from '../src/kiln.js';

const dt = 1 / 60;
const exhale = { airflow: 0.4, composure: 0.85, smoothness: 0.85, breathPhase: 'exhale' };
const inhale = { ...exhale, airflow: 0.08, breathPhase: 'inhale' };

function finish(sim, cooling = inhale) {
  assert.equal(sim.advanceStage(), 'anneal');
  for (let frame = 0; frame < 600 && sim.stage === 'anneal'; frame++) sim.step(dt, cooling);
  assert.equal(sim.stage, 'exhibit');
  return sim.completedReport;
}

test('following the band can earn S on all four molds while one fixed rhythm cannot', () => {
  const fixed = [];
  for (const [commissionIndex, commission] of COMMISSIONS.entries()) {
    assert.ok(commission.hint.length > 0);
    const sim = new KilnSimulation({ commissionIndex });
    for (let frame = 0; frame < 3600; frame++) {
      sim.step(dt, frame % 360 < 180 ? exhale : inhale);
    }
    const automatic = finish(sim);
    fixed.push(automatic.grade);

    // Same signal strength. Use only the displayed cue, with a two-second
    // minimum between changes, so a player need not react frame by frame.
    sim.resetVessel();
    let signal = inhale;
    let changedAt = 0;
    for (let frame = 0; frame < 3600; frame++) {
      if (sim.cue.startsWith('Ready')) break;
      const next = sim.cue.startsWith('Shape') ? exhale : inhale;
      if (next !== signal && frame - changedAt >= 120) {
        changedAt = frame;
        signal = next;
      }
      sim.step(dt, signal);
    }
    assert.match(sim.snapshot().cue, /Ready to anneal/, commission.name);
    const guided = finish(sim);
    assert.equal(guided.grade, 'S', commission.name);
    if (commissionIndex > 0) assert.ok(guided.total > automatic.total, commission.name);
  }
  assert.ok(fixed.filter((grade) => grade === 'S').length <= 1);
});

test('a light sweep corrects overblown glass and a steady anneal improves clarity', () => {
  const sim = new KilnSimulation({ commissionIndex: 3 });
  for (let frame = 0; frame < 1800; frame++) sim.step(dt, exhale);
  const overblown = sim.fidelity();
  for (let frame = 0; frame < 1440; frame++) sim.step(dt, inhale);
  assert.ok(sim.fidelity() > overblown + 10);
  const beforeCooling = sim.clarity * 100;
  const clear = finish(sim);
  assert.ok(clear.clarity > beforeCooling);
  sim.resetVessel();
  sim.advanceStage();
  const cloudy = finish(sim, { ...inhale, composure: 0.3, smoothness: 0.3 });
  assert.ok(clear.clarity > cloudy.clarity + 20);
});

test('sanctuary uses the same freeform tool regardless of the previous commission', () => {
  const play = (commissionIndex) => {
    const sim = new KilnSimulation({ commissionIndex, mode: 'sanctuary' });
    for (let frame = 0; frame < 720; frame++) sim.step(dt, exhale);
    assert.match(sim.snapshot().cue, /your own pace/);
    const report = finish(sim);
    for (const field of ['grade', 'total', 'symmetry', 'fidelity']) assert.ok(!(field in report));
    return report.radii;
  };
  assert.deepEqual(play(0), play(3));
});
