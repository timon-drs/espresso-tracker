const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../coach.js');
const { simulateDialIn } = require('../scripts/simulate.js');

// A medium-roast shot at the default ratio (18 g → 38 g ≈ 1:2.1) inside the 25–32 s window.
// Like the app, the taste token (sour/balanced/bitter) is derived from the slider value.
let n = 0;
const token = v => (v <= -1 ? 'sour' : v >= 1 ? 'bitter' : 'balanced');
const shot = (o = {}) => {
  const s = { id: 's' + n++, date: '2026-12-01', bean: 'Test', roast: 'medium',
    grind: 3.0, doseIn: 18, yieldOut: 38, timeSec: 28, tasteVal: 0, cremaQ: 3, rating: 3, notes: '', ...o };
  return { ...s, taste: token(s.tasteVal) };
};
const onGrid = x => Math.abs(x * 20 - Math.round(x * 20)) < 1e-9; // multiple of 0.05

test('extraction state: taste sets the sign of the error', () => {
  assert.equal(C.exState(shot({ tasteVal: -2 })), 'under');
  assert.equal(C.exState(shot({ tasteVal: 2 })), 'over');
  assert.equal(C.exState(shot({ tasteVal: 0 })), 'balanced');
});

test('extraction state: a fast shot with pale crema counts as under-extracted even at neutral taste', () => {
  assert.equal(C.exState(shot({ timeSec: 20, cremaQ: 1 })), 'under');
  assert.equal(C.exState(shot({ timeSec: 20 })), 'balanced'); // time alone is only a weak signal
});

test('shot-time window follows the roast, falls back to the user setting when unknown', () => {
  assert.deepEqual(C.shotWindow({ roast: 'light' }), [28, 38]);
  assert.deepEqual(C.shotWindow({ roast: 'dark' }), [22, 30]);
  assert.deepEqual(C.shotWindow({ roast: 'unknown' }, { tMin: 24, tMax: 30 }), [24, 30]);
  assert.deepEqual(C.shotWindow({}), [25, 32]);
});

test('ratio target: roast default, user fallback for unknown roast', () => {
  assert.equal(C.adaptiveTarget([], 'medium').target, 2.1);
  assert.equal(C.adaptiveTarget([], 'dark').target, 1.9);
  assert.equal(C.adaptiveTarget([], 'unknown', { targetRatio: 2.3 }).target, 2.3);
});

test('ratio target: learned from the best shot, clamped to the roast range', () => {
  const learned = C.adaptiveTarget([shot({ yieldOut: 40, rating: 5 })], 'medium');
  assert.equal(learned.target, 2.2);
  assert.equal(learned.source, 'learned from your best shot');
  const wild = C.adaptiveTarget([shot({ yieldOut: 60, rating: 5 })], 'medium');
  assert.equal(wild.target, 2.5); // range 1.9–2.4, plus 0.1 tolerance
});

test('ratio target: nudged longer when recent shots keep tasting sour', () => {
  const t = C.adaptiveTarget([shot({ tasteVal: -2 }), shot({ tasteVal: -2 })], 'medium');
  assert.equal(t.target, 2.25);
  assert.match(t.source, /nudged longer/);
});

test('grind: sour → finer, bitter → coarser, bigger step for bigger errors', () => {
  assert.equal(+C.coach([shot({ tasteVal: -2 })]).to, 2.8);
  assert.equal(+C.coach([shot({ tasteVal: -1 })]).to, 2.9);
  assert.equal(+C.coach([shot({ tasteVal: 2 })]).to, 3.2);
});

test('grind: once a sour and a bitter shot bracket the optimum, the next step is the midpoint', () => {
  const rec = C.coach([shot({ grind: 3.0, tasteVal: 2 }), shot({ grind: 3.4, tasteVal: -2 })]);
  assert.equal(rec.param, 'Grind');
  assert.equal(+rec.to, 3.2);
  assert.deepEqual([rec.bounds.lower, rec.bounds.upper], [3.0, 3.4]);
  assert.match(rec.reasons[0], /bracketed the optimum/);
});

test('grind: recommendations stay on the 0.05 grid of the grinder dial', () => {
  const rec = C.coach([shot({ grind: 3.0, tasteVal: 2 }), shot({ grind: 3.15, tasteVal: -2 })]);
  assert.ok(onGrid(+rec.to), rec.to);
  assert.ok(+rec.to > 3.0 && +rec.to < 3.15);
});

test('rule: a choked shot opens the grind clearly (large step) instead of nudging', () => {
  const rec = C.coach([shot({ yieldOut: 20, timeSec: 45, tasteVal: 2 })]);
  assert.equal(rec.diagnosis, 'Choked shot');
  assert.equal(+rec.to, 3.3);
});

test('rule: channeling is fixed at the puck, the grind stays', () => {
  const noted = C.coach([shot({ tasteVal: -2, notes: 'Visible channeling' })]);
  assert.equal(noted.diagnosis, 'Suspected channeling');
  assert.equal(noted.param, null);
  // inferred: fast and sour at a grind that already produced a great shot
  const inferred = C.coach([shot({ rating: 5 }), shot({ tasteVal: -2, timeSec: 20 })]);
  assert.equal(inferred.diagnosis, 'Suspected channeling');
});

test('rule: the ratio is locked first, but never in a direction that fights the taste', () => {
  const short = C.coach([shot({ yieldOut: 32, tasteVal: -1 })]); // 1:1.78, sour → lengthen helps
  assert.equal(short.diagnosis, 'Ratio off target');
  assert.equal(short.to, '38 g');
  const long = C.coach([shot({ yieldOut: 45, tasteVal: -2 })]); // 1:2.5, sour → shortening would hurt
  assert.equal(long.diagnosis, 'Under-extraction');
  assert.equal(long.param, 'Grind');
});

test('rule: balanced and rated 4–5 stars means dialed in; missing grind asks for data', () => {
  assert.equal(C.coach([shot({ rating: 5 })]).state, 'optimum');
  assert.equal(C.coach([shot({ grind: null, tasteVal: -2 })]).diagnosis, 'Missing grind data');
});

test('rules fire in priority × confidence order', () => {
  const rec = C.coach([shot({ yieldOut: 20, timeSec: 45, tasteVal: 2 })]);
  const byId = Object.fromEntries(C.ESPRESSO_KB.rules.map(r => [r.id, r]));
  const w = rec.trace.map(id => byId[id].priority * byId[id].confidence);
  assert.deepEqual(w, [...w].sort((a, b) => b - a));
  assert.equal(rec.trace[0], 'flow.choke');
});

test('bean lookup: specific names win over brand, descriptors give a guess', () => {
  assert.equal(C.lookupBean('Lavazza Crema e Gusto').roast, 'dark');
  assert.equal(C.lookupBean('Lavazza Super Crema').roast, 'medium');
  assert.deepEqual(C.lookupBean('Nordic light roast'), { name: 'Nordic light roast', roast: 'light', matched: false });
  assert.equal(C.lookupBean('Mystery beans'), null);
});

test('closed loop: the coach dials in a simulated grinder from either side', () => {
  for (const optimum of [2.8, 3.13, 3.27, 3.6])
    for (const start of [optimum - 0.8, optimum + 0.8]) {
      const r = simulateDialIn({ optimum, start: Math.round(start * 10) / 10, sensitivity: 15 });
      assert.ok(r.converged, `optimum ${optimum}, start ${start}: not converged`);
      assert.ok(r.shots <= 8, `optimum ${optimum}, start ${start}: ${r.shots} shots`);
      assert.ok(Math.abs(r.final - optimum) <= 0.1, `final ${r.final} vs ${optimum}`);
    }
});

test('closed loop: after an overshoot the coach bisects instead of stepping back and forth', () => {
  const r = simulateDialIn({ optimum: 3.27, start: 4.2, sensitivity: 15 });
  const grinds = r.steps.map(s => s.grind);
  assert.deepEqual(grinds.slice(-3), [3.4, 3.2, 3.3]); // sour at 3.4, bitter at 3.2 → midpoint 3.3
  assert.equal(r.steps.at(-1).state, 'optimum');
});

test('quick check: single-shot diagnosis against target and window', () => {
  const d = C.diagnose(shot({ tasteVal: -2, timeSec: 20 }), 2.1, [25, 32]);
  assert.equal(d.cls, 'under');
  assert.ok(d.signals.some(s => /below window/.test(s)));
  assert.equal(C.diagnose(shot(), 2.1, [25, 32]).cls, 'ok');
});
