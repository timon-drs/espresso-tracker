/* Closed-loop simulation: the coach dials in a simulated grinder/bean.

   Plant model (deliberately simple, monotonic, like a real grinder):
   - grind setting g: lower = finer. The bean has an unknown optimum g*.
   - finer than g*  → more extraction → bitter, slower shot
   - coarser than g* → less extraction → sour, faster shot
   Taste is reported on the app's -3 (very sour) … +3 (very bitter) scale, rounded like a
   person would on the slider, and the user rates a balanced shot 5 stars.

   The loop: pull a shot at the current settings → log it → ask the coach → apply the
   single change it recommends → repeat until the coach says "optimum".  */
const C = require('../coach.js');

function plant(g, { optimum, sensitivity = 8, baseTime = 28, timePerStep = 12 }) {
  const err = optimum - g;                       // > 0: too fine → bitter
  const tasteVal = Math.max(-3, Math.min(3, Math.round(err * sensitivity)));
  const timeSec = Math.max(8, Math.min(60, Math.round(baseTime + err * timePerStep)));
  return { tasteVal, timeSec };
}

function simulateDialIn({ optimum = 3.2, start = 4.0, roast = 'medium', dose = 18, maxShots = 25, sensitivity = 8, cfg = {} } = {}) {
  const hist = [];
  let grind = start;
  let yieldOut = Math.round(dose * C.ESPRESSO_KB.ratioByRoast[roast].default);
  const steps = [];
  for (let i = 0; i < maxShots; i++) {
    const { tasteVal, timeSec } = plant(grind, { optimum, sensitivity });
    const shot = {
      id: 's' + i, date: '2026-12-' + String(i + 1).padStart(2, '0'), bean: 'Sim', roast,
      grind, doseIn: dose, yieldOut, timeSec, tasteVal, cremaQ: 3,
      taste: tasteVal <= -1 ? 'sour' : tasteVal >= 1 ? 'bitter' : 'balanced',
      rating: Math.abs(tasteVal) === 0 ? 5 : Math.max(1, 4 - Math.abs(tasteVal)), notes: ''
    };
    hist.push(shot);
    const rec = C.coach(hist, cfg);
    steps.push({ shot: i + 1, grind, tasteVal, timeSec, state: rec.state, diagnosis: rec.diagnosis,
      lower: rec.bounds ? rec.bounds.lower : null, upper: rec.bounds ? rec.bounds.upper : null,
      next: rec.param === 'Grind' ? +rec.to : null, param: rec.param });
    if (rec.state === 'optimum') return { converged: true, shots: i + 1, final: grind, steps };
    if (rec.param === 'Grind') grind = +rec.to;
    else if (rec.param === 'Yield') yieldOut = parseFloat(rec.to);
    // anything else ("confirm", "inside the corridor"): reproduce the same setting
  }
  return { converged: false, shots: maxShots, final: grind, steps };
}

module.exports = { plant, simulateDialIn };

if (require.main === module) {
  const r = simulateDialIn();
  console.log(JSON.stringify(r, null, 2));
}
