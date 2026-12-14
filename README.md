# Espresso Tracker

A web app for dialing in espresso. You log each shot (dose, yield, time, grind, taste), and a rule-based coach tells you the one parameter to change next and by how much.

**Live demo:** https://timon-drs.github.io/espresso-tracker/?demo (opens with sample data)
**Use it with your own data:** https://timon-drs.github.io/espresso-tracker/

![Coach view with demo data](docs/coach.png)

## The problem

Dialing in a new bag of coffee usually means changing several things at once and forgetting what worked last week. Generic advice ("grind finer if sour") ignores your own history, the roast level and the grinder you have.

## Features

- **Shot log** with a live check of brew ratio, flow rate and the time window for the roast level
- **Dial-in coach**: one recommended change per shot, with the reasoning, the expected effect and the source it is based on
- **Defect detection**: sour (under-extraction), bitter (over-extraction), channeling and choked shots
- **Adaptive brew ratio** that starts from the roast level and adjusts itself per bean
- **Bean profiles**: the best shot per bean, loadable as a starting point
- **History and trend chart** per bean and metric
- **First-try lookup** for common coffees, so the first shot of a new bag is not a blind guess
- **Data safety**: rolling snapshots in the browser, an export reminder, and (in Chrome/Edge) an optional backup file that is rewritten on every save
- **Demo mode** with 15 sample shots across three beans, kept separate from your own data

![History with demo data](docs/history.png)

## Dialing in as a control problem

Dialing in is a feedback loop with a noisy, slow sensor:

- **Plant:** each shot is one sample of an unknown system, the grinder and bean.
- **Error sign:** the taste tells you which way you are off. Sour means under-extracted (grind finer), bitter means over-extracted (grind coarser). It does not tell you how far.
- **Actuator:** the grind setting.

Every shot costs 18 g of coffee, so the goal is to converge in as few samples as possible without oscillating.

The coach handles it in two phases:

1. **Approach.** While every shot errs on the same side, it steps in that direction. The step is larger when the taste error is large.
2. **Bisection.** As soon as one shot is sour and another bitter (at comparable dose and ratio), the optimum is bracketed between their grind settings. Every further recommendation is the midpoint, so the interval halves with each shot instead of swinging back and forth.

![Simulated dial-in: five sour shots step finer, the sixth overshoots to bitter, the seventh lands in the middle of the bracket](docs/coach-convergence.svg)

The plot comes from a closed-loop simulation (`scripts/simulate.js`). A simulated grinder has a hidden optimum and responds to the grind like a real one: finer is slower and more bitter, coarser is faster and more sour. The real coach runs against it until it reports "optimum". `npm run plot` regenerates the figure.

## How the coach decides

The coach is a small rule-based inference engine in [`coach.js`](coach.js), separate from the user interface: no DOM, no storage, just functions from a shot history to a recommendation. The knowledge lives in a data object (`ESPRESSO_KB`), and the engine that evaluates it is generic.

1. **Signals.** For the latest shot of a bean the engine derives brew ratio, flow rate (g/s), position relative to the shot-time window, an extraction score from taste and crema, and the grind settings of earlier shots that were sour or bitter.
2. **Rules with sources.** Each rule has a condition, a priority, a confidence and a cited source. Examples: a fast, sour shot at a grind that already worked before points to channeling, so fix the puck before grinding finer (Barista Hustle). Very low flow with an over-long shot is a choke, so open the grind clearly (Rao, *The Professional Barista's Handbook*). The general under/over-extraction rules follow Rao (2008), Hoffmann (2020) and the SCA brewing guidelines. The rule with the highest priority × confidence wins; the runners-up are shown as "also weighed".
3. **Roast-aware time windows.** The common 25–32 s rule only holds for medium roasts. Light roasts are denser and extract more slowly (28–38 s, ratio around 1:2.5), dark roasts are more soluble (22–30 s, ratio around 1:1.9).
4. **Bracketing the grind.** Sour shots set an upper bound on the grind, bitter shots a lower bound. With both known, the next setting is the midpoint, rounded to the 0.05 resolution of the grinder dial.
5. **Self-adjusting brew ratio.** Each bean starts with the default ratio for its roast. If a shot is balanced and rated 4★ or more, its ratio becomes the target. If the last shots keep tasting sour (or bitter), the target moves slightly longer (or shorter) within the range for that roast. The ratio rule never moves in a direction that would make the current taste worse.

I study energy engineering with a focus on control and optimization, and the coach is built the same way: measure, compare to a target, change one input at a time, and narrow the feasible interval until it converges.

## Tests

```
npm test
```

The test suite (`test/coach.test.js`, Node's built-in test runner, no dependencies) covers:

- the error sign from taste, crema and shot time;
- roast-dependent time windows and ratio targets, including learning from the best shot and clamping to the roast range;
- step direction and size, bisection, and rounding to the grinder's 0.05 resolution;
- every rule, including the guard that never moves the ratio against the current taste, and the priority order;
- closed-loop convergence: from 0.8 grind steps too fine or too coarse, around four different hidden optima, the coach must settle within 0.1 of the optimum in at most 8 shots.

GitHub Actions runs the suite on every push.

## Privacy and your data

Everything stays in your browser (`localStorage`). There is no server, no account and no tracking. Export and import use plain JSON files, and old backups are migrated on import. Demo data is stored under its own key and never mixes with your shots.

## How it is built

- Plain HTML, CSS and JavaScript, no build step and no dependencies (apart from the Poppins web font)
- `espresso-tracker.html` is the interface, `coach.js` the coaching logic. The same file runs in the browser and in Node for the tests.
- Canvas for the trend chart
- File System Access API and IndexedDB for the optional auto-backup file
- Hosted on GitHub Pages

Run it locally by opening `espresso-tracker.html` in a browser (keep `coach.js` next to it).

## Built with Claude Code

I designed the features and the coaching logic and wrote this project together with [Claude Code](https://claude.com/claude-code), which I used for implementation, refactoring and testing.
