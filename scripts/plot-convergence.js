/* Renders docs/coach-convergence.svg: one simulated dial-in, shot by shot.
   Run: node scripts/plot-convergence.js  (no dependencies) */
const fs = require('fs');
const path = require('path');
const { simulateDialIn } = require('./simulate.js');

const OPT = 3.27, START = 4.2;
const run = simulateDialIn({ optimum: OPT, start: START, sensitivity: 15 });
const steps = run.steps;

// bracket after each shot: sour shots bound the grind from above, bitter shots from below
let upper = null, lower = null;
const bounds = steps.map(s => {
  if (s.tasteVal <= -1) upper = upper == null ? s.grind : Math.min(upper, s.grind);
  if (s.tasteVal >= 1) lower = lower == null ? s.grind : Math.max(lower, s.grind);
  return { upper, lower };
});

const W = 760, H = 430, m = { l: 64, r: 210, t: 46, b: 52 };
const pw = W - m.l - m.r, ph = H - m.t - m.b;
const yMin = 3.0, yMax = 4.3;
const X = i => m.l + (pw * i) / (steps.length - 1);
const Y = g => m.t + ph * (1 - (g - yMin) / (yMax - yMin));
const col = v => (v <= -1 ? '#c99a06' : v >= 1 ? '#d64545' : '#2e9d5b');
const label = v => ({ '-3': 'very sour', '-2': 'sour', '-1': 'slightly sour', '0': 'balanced', '1': 'slightly bitter', '2': 'bitter', '3': 'very bitter' })[v];
const f = x => x.toFixed(1);
const out = [];
const add = s => out.push(s);

add(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Inter, Segoe UI, Helvetica, Arial, sans-serif">`);
add(`<rect width="${W}" height="${H}" rx="12" fill="#ffffff"/>`);
add(`<text x="${m.l}" y="26" font-size="15" font-weight="600" fill="#1d1d1f">How the coach dials in the grind (simulated bean, true optimum ${OPT})</text>`);

// grid + y axis
for (let g = 3.0; g <= 4.3 + 1e-9; g += 0.2) {
  const y = Y(g);
  add(`<line x1="${m.l}" x2="${m.l + pw}" y1="${f(y)}" y2="${f(y)}" stroke="#ececf0"/>`);
  add(`<text x="${m.l - 10}" y="${f(y + 4)}" font-size="11" fill="#6e6e73" text-anchor="end">${g.toFixed(1)}</text>`);
}
add(`<text transform="translate(16 ${m.t + ph / 2}) rotate(-90)" font-size="11.5" fill="#6e6e73" text-anchor="middle">Grind setting (lower = finer)</text>`);
steps.forEach((s, i) => add(`<text x="${f(X(i))}" y="${H - m.b + 20}" font-size="11" fill="#6e6e73" text-anchor="middle">${s.shot}</text>`));
add(`<text x="${m.l + pw / 2}" y="${H - 12}" font-size="11.5" fill="#6e6e73" text-anchor="middle">Shot</text>`);

// bracket: shaded where both bounds are known, plus the upper-bound staircase
const both = bounds.map((b, i) => (b.upper != null && b.lower != null ? i : -1)).filter(i => i >= 0);
if (both.length) {
  const i0 = both[0], i1 = steps.length - 1, b = bounds[i0];
  add(`<rect x="${f(X(i0) - 14)}" y="${f(Y(b.upper))}" width="${f(X(i1) - X(i0) + 28)}" height="${f(Y(b.lower) - Y(b.upper))}" fill="#2e9d5b" fill-opacity=".10" stroke="#2e9d5b" stroke-opacity=".35" stroke-dasharray="3 3" rx="4"/>`);
}
let stair = '';
bounds.forEach((b, i) => {
  if (b.upper == null) return;
  const x0 = X(i), x1 = i < steps.length - 1 ? X(i + 1) : X(i) + 14;
  stair += (stair ? ` L${f(x0)},${f(Y(b.upper))}` : `M${f(x0)},${f(Y(b.upper))}`) + ` L${f(x1)},${f(Y(b.upper))}`;
});
add(`<path d="${stair}" fill="none" stroke="#c99a06" stroke-width="1.5" stroke-dasharray="5 4" opacity=".8"/>`);

// true optimum
add(`<line x1="${m.l}" x2="${m.l + pw}" y1="${f(Y(OPT))}" y2="${f(Y(OPT))}" stroke="#86868b" stroke-width="1.2" stroke-dasharray="2 4"/>`);

// path of recommended grinds
add(`<path d="${steps.map((s, i) => (i ? 'L' : 'M') + f(X(i)) + ',' + f(Y(s.grind))).join(' ')}" fill="none" stroke="#e08a00" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`);
steps.forEach((s, i) => {
  add(`<circle cx="${f(X(i))}" cy="${f(Y(s.grind))}" r="7" fill="${col(s.tasteVal)}" stroke="#fff" stroke-width="2.5"/>`);
  add(`<text x="${f(X(i))}" y="${f(Y(s.grind) + 24)}" font-size="11" fill="#1d1d1f" text-anchor="middle">${s.grind.toFixed(2).replace(/0$/, '')}</text>`);
});

// annotations (right column)
const ax = m.l + pw + 26;
const note = (y, head, body, c) => {
  add(`<text x="${ax}" y="${y}" font-size="12" font-weight="600" fill="${c}">${head}</text>`);
  body.forEach((t, k) => add(`<text x="${ax}" y="${y + 16 + k * 14}" font-size="11" fill="#424245">${t}</text>`));
};
const iB = both.length ? both[0] : steps.length - 1;
note(m.t + 18, 'Shots 1–5: sour', ['each sour shot lowers the', 'upper bound; step finer 0.2'], '#a07a00');
note(m.t + 92, `Shot ${steps[iB].shot}: overshoot, bitter`, [`optimum is now bracketed`, `between ${bounds[iB].lower} and ${bounds[iB].upper}`], '#d64545');
note(m.t + 160, `Shot ${steps.at(-1).shot}: midpoint ${steps.at(-1).grind}`, ['balanced, 5 stars:', 'recipe locked'], '#2e9d5b');

// legend
const ly = H - m.b - 92;
[['#c99a06', 'sour'], ['#2e9d5b', 'balanced'], ['#d64545', 'bitter']].forEach(([c, t], k) => {
  add(`<circle cx="${ax + 6}" cy="${ly + k * 17}" r="5" fill="${c}"/>`);
  add(`<text x="${ax + 18}" y="${ly + 4 + k * 17}" font-size="11" fill="#424245">${t}</text>`);
});
add(`<line x1="${ax}" x2="${ax + 14}" y1="${ly + 51}" y2="${ly + 51}" stroke="#86868b" stroke-width="1.2" stroke-dasharray="2 4"/>`);
add(`<text x="${ax + 18}" y="${ly + 55}" font-size="11" fill="#424245">true optimum (hidden)</text>`);
add(`<line x1="${ax}" x2="${ax + 14}" y1="${ly + 68}" y2="${ly + 68}" stroke="#c99a06" stroke-width="1.5" stroke-dasharray="5 4"/>`);
add(`<text x="${ax + 18}" y="${ly + 72}" font-size="11" fill="#424245">upper bound (sour shots)</text>`);
add(`<rect x="${ax}" y="${ly + 80}" width="14" height="10" rx="2" fill="#2e9d5b" fill-opacity=".12" stroke="#2e9d5b" stroke-opacity=".4" stroke-dasharray="3 3"/>`);
add(`<text x="${ax + 18}" y="${ly + 89}" font-size="11" fill="#424245">bracket around the optimum</text>`);
add('</svg>');

const file = path.join(__dirname, '..', 'docs', 'coach-convergence.svg');
fs.writeFileSync(file, out.join('\n') + '\n');
console.log(`wrote ${path.relative(process.cwd(), file)} · ${run.shots} shots, converged=${run.converged}, final grind ${run.final}`);
