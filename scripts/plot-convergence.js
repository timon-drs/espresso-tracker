/* Renders docs/coach-convergence.svg: the same simulated bean dialed in twice,
   once with fixed 0.2 steps and once with the coach's adaptive steps.
   Run: npm run plot  (no dependencies) */
const fs = require('fs');
const path = require('path');
const { simulateDialIn } = require('./simulate.js');

const OPT = 3.27, START = 5.7, SENS = 15;
const fixed = simulateDialIn({ optimum: OPT, start: START, sensitivity: SENS, cfg: { stepMode: 'fixed' } });
const adapt = simulateDialIn({ optimum: OPT, start: START, sensitivity: SENS });

const W = 800, H = 480, m = { l: 64, r: 232, t: 58, b: 52 };
const pw = W - m.l - m.r, ph = H - m.t - m.b;
const nMax = Math.max(fixed.shots, adapt.shots);
const yMin = 3.0, yMax = 5.8;
const X = i => m.l + (pw * i) / (nMax - 1);
const Y = g => m.t + ph * (1 - (g - yMin) / (yMax - yMin));
const col = v => (v <= -1 ? '#c99a06' : v >= 1 ? '#d64545' : '#2e9d5b');
const f = x => x.toFixed(1);
const fmt = g => String(Math.round(g * 100) / 100);
const out = [];
const add = s => out.push(s);

add(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Inter, Segoe UI, Helvetica, Arial, sans-serif">`);
add(`<rect width="${W}" height="${H}" rx="12" fill="#ffffff"/>`);
add(`<text x="${m.l}" y="27" font-size="15" font-weight="600" fill="#1d1d1f">Dialing in from far off: ${fixed.shots} shots with fixed steps, ${adapt.shots} with adaptive steps</text>`);
add(`<text x="${m.l}" y="45" font-size="11.5" fill="#6e6e73">Simulated bean, start at grind ${START}, true optimum ${OPT} (unknown to the coach). One point per shot, coloured by taste.</text>`);

// grid + axes
for (let g = 3.0; g <= yMax + 1e-9; g += 0.4) {
  const y = Y(g);
  add(`<line x1="${m.l}" x2="${m.l + pw}" y1="${f(y)}" y2="${f(y)}" stroke="#ececf0"/>`);
  add(`<text x="${m.l - 10}" y="${f(y + 4)}" font-size="11" fill="#6e6e73" text-anchor="end">${g.toFixed(1)}</text>`);
}
add(`<text transform="translate(16 ${m.t + ph / 2}) rotate(-90)" font-size="11.5" fill="#6e6e73" text-anchor="middle">Grind setting (lower = finer)</text>`);
for (let i = 0; i < nMax; i++) add(`<text x="${f(X(i))}" y="${H - m.b + 20}" font-size="11" fill="#6e6e73" text-anchor="middle">${i + 1}</text>`);
add(`<text x="${m.l + pw / 2}" y="${H - 12}" font-size="11.5" fill="#6e6e73" text-anchor="middle">Shot</text>`);

// bracket of the adaptive run: from the first shot where a sour and a bitter shot both exist
let up = null, lo = null, iB = -1, bUp = null, bLo = null;
adapt.steps.forEach((s, i) => {
  if (s.tasteVal <= -1) up = up == null ? s.grind : Math.min(up, s.grind);
  if (s.tasteVal >= 1) lo = lo == null ? s.grind : Math.max(lo, s.grind);
  if (iB < 0 && up != null && lo != null) { iB = i; bUp = up; bLo = lo; }
});
if (iB >= 0) add(`<rect x="${f(X(iB) - 12)}" y="${f(Y(bUp))}" width="${f(X(adapt.shots - 1) - X(iB) + 24)}" height="${f(Y(bLo) - Y(bUp))}" fill="#2e9d5b" fill-opacity=".10" stroke="#2e9d5b" stroke-opacity=".4" stroke-dasharray="3 3" rx="4"/>`);

// true optimum
add(`<line x1="${m.l}" x2="${m.l + pw}" y1="${f(Y(OPT))}" y2="${f(Y(OPT))}" stroke="#86868b" stroke-width="1.2" stroke-dasharray="2 4"/>`);

// fixed-step run: grey, behind
const pathOf = st => st.map((s, i) => (i ? 'L' : 'M') + f(X(i)) + ',' + f(Y(s.grind))).join(' ');
add(`<path d="${pathOf(fixed.steps)}" fill="none" stroke="#b8b8bf" stroke-width="2" stroke-linejoin="round"/>`);
fixed.steps.forEach((s, i) => add(`<circle cx="${f(X(i))}" cy="${f(Y(s.grind))}" r="4" fill="${col(s.tasteVal)}" fill-opacity=".5" stroke="#fff" stroke-width="1.5"/>`));

// adaptive run: orange, in front, step size on each segment
add(`<path d="${pathOf(adapt.steps)}" fill="none" stroke="#e08a00" stroke-width="2.8" stroke-linejoin="round" stroke-linecap="round"/>`);
adapt.steps.forEach((s, i) => {
  if (!i || (iB >= 0 && i > iB)) return;          // label the approach steps; bisection steps are obvious
  const p = adapt.steps[i - 1], step = Math.abs(s.grind - p.grind);
  const mx = (X(i) + X(i - 1)) / 2, my = (Y(s.grind) + Y(p.grind)) / 2;
  add(`<text x="${f(mx - 9)}" y="${f(my + 2)}" font-size="10.5" fill="#b86f00" font-weight="600" text-anchor="end">${s.grind < p.grind ? '−' : '+'}${fmt(step)}</text>`);
});
adapt.steps.forEach((s, i) => {
  add(`<circle cx="${f(X(i))}" cy="${f(Y(s.grind))}" r="7" fill="${col(s.tasteVal)}" stroke="#fff" stroke-width="2.5"/>`);
  add(`<text x="${f(X(i) - 11)}" y="${f(Y(s.grind) + 4)}" font-size="11" fill="#1d1d1f" text-anchor="end">${fmt(s.grind)}</text>`);
});

// annotations (right column)
const ax = m.l + pw + 28;
const note = (y, head, body, c) => {
  add(`<text x="${ax}" y="${y}" font-size="12" font-weight="600" fill="${c}">${head}</text>`);
  body.forEach((t, k) => add(`<text x="${ax}" y="${y + 16 + k * 14}" font-size="11" fill="#424245">${t}</text>`));
};
note(m.t + 10, 'Still very sour: expand', ['the step doubles while the', 'error does not shrink:', '0.2 → 0.4 → 0.8 (capped)'], '#a07a00');
note(m.t + 84, 'Error shrinking: slow down', ['shot time back in the window,', 'so the next step is halved'], '#a07a00');
note(m.t + 144, `Shot ${iB + 1}: overshoot, bitter`, ['the optimum is now bracketed', `between ${fmt(bLo)} and ${fmt(bUp)}`], '#d64545');
note(m.t + 204, `Shot ${adapt.shots}: midpoint ${fmt(adapt.final)}`, ['bisection, balanced:', 'recipe locked'], '#2e9d5b');

// legend
const ly = H - m.b - 92;
add(`<line x1="${ax}" x2="${ax + 16}" y1="${ly}" y2="${ly}" stroke="#e08a00" stroke-width="2.8"/>`);
add(`<text x="${ax + 22}" y="${ly + 4}" font-size="11" fill="#424245">adaptive steps (${adapt.shots} shots)</text>`);
add(`<line x1="${ax}" x2="${ax + 16}" y1="${ly + 18}" y2="${ly + 18}" stroke="#b8b8bf" stroke-width="2"/>`);
add(`<text x="${ax + 22}" y="${ly + 22}" font-size="11" fill="#424245">fixed 0.2 steps (${fixed.shots} shots)</text>`);
[['#c99a06', 'sour'], ['#2e9d5b', 'balanced'], ['#d64545', 'bitter']].forEach(([c, t], k) => {
  add(`<circle cx="${ax + 6 + k * 64}" cy="${ly + 40}" r="5" fill="${c}"/>`);
  add(`<text x="${ax + 15 + k * 64}" y="${ly + 44}" font-size="11" fill="#424245">${t}</text>`);
});
add(`<line x1="${ax}" x2="${ax + 16}" y1="${ly + 60}" y2="${ly + 60}" stroke="#86868b" stroke-width="1.2" stroke-dasharray="2 4"/>`);
add(`<text x="${ax + 22}" y="${ly + 64}" font-size="11" fill="#424245">true optimum (hidden)</text>`);
add(`<rect x="${ax}" y="${ly + 72}" width="16" height="10" rx="2" fill="#2e9d5b" fill-opacity=".12" stroke="#2e9d5b" stroke-opacity=".4" stroke-dasharray="3 3"/>`);
add(`<text x="${ax + 22}" y="${ly + 81}" font-size="11" fill="#424245">bracket, halved every shot</text>`);
add('</svg>');

const file = path.join(__dirname, '..', 'docs', 'coach-convergence.svg');
fs.writeFileSync(file, out.join('\n') + '\n');
console.log(`wrote ${path.relative(process.cwd(), file)} · fixed ${fixed.shots} shots, adaptive ${adapt.shots} shots (final ${adapt.final})`);
