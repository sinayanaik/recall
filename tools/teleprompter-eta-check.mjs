// The Notes teleprompter's time left, in pure Node (src/notes/teleprompter-eta.js).
//
//   node tools/teleprompter-eta-check.mjs
//
// "Look at the past behaviour for some time and update the remaining time more
// correctly": the time left is read off the real pace — the slope of the
// note's words left over the last two minutes of playing — blended with the
// speed set's estimate while there is too little to go by, and shown as a
// clock that counts down a second a second. The browser half (does the bar
// say m:ss, does it tick, is it right by the end of a real note) is in
// tools/teleprompter-check.mjs.

import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const E = await import(pathToFileURL(path.join(ROOT, "src/notes/teleprompter-eta.js")).href);

const results = [];
function must(name, fn) {
  let outcome;
  try { outcome = fn(); } catch (error) { outcome = String(error?.stack || error); }
  results.push([outcome === true, name, outcome]);
}

const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance;

// Words left falling at `rate` a second from `start`, sampled every quarter
// second for `seconds` of playing, from play time `t0`.
function play(history, { t0 = 0, seconds, start, rate, jitter = 0 }) {
  let t = t0;
  let seed = 12345;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  for (let i = 0; i <= seconds * 4; i += 1) {
    t = t0 + i / 4;
    const noise = jitter ? random() * jitter : 0;
    E.recordPace(history, t, Math.max(0, start - rate * (t - t0) + noise));
  }
  return t;
}

must("a sample a second, not one a watch tick", () => {
  const history = E.newPaceHistory();
  play(history, { seconds: 20, start: 5000, rate: 5 });
  return history.samples.length === 21 || `${history.samples.length} samples for 20s`;
});

must("too little playing says nothing about the pace", () => {
  const history = E.newPaceHistory();
  play(history, { seconds: 8, start: 5000, rate: 5 });
  return E.paceFit(history) === null && E.targetTimeLeftMs(history, 123000) === 123000 || "a pace from 8s";
});

must("the pace read is the pace played, through the counts' noise", () => {
  const history = E.newPaceHistory();
  play(history, { seconds: 60, start: 5000, rate: 4, jitter: 25 });
  const fit = E.paceFit(history);
  return (fit && near(fit.rate, 4, 0.15) && near(fit.wordsLeft, 5000 - 240, 15)) || JSON.stringify(fit);
});

must("a move is a new segment: the jump is not pace, and the pace before it still counts", () => {
  const history = E.newPaceHistory();
  const end = play(history, { seconds: 30, start: 5000, rate: 5 });
  // Backed up the note by 800 words, and on at the same pace.
  E.newPaceSegment(history);
  play(history, { t0: end + 1, seconds: 15, start: 5000 - 150 + 800, rate: 5 });
  const fit = E.paceFit(history);
  return (fit && near(fit.rate, 5, 0.05) && near(fit.span, 45, 1.5) && near(fit.wordsLeft, 5650 - 75, 3)) || JSON.stringify(fit);
});

must("the old pace ages out: two minutes of playing are kept", () => {
  const history = E.newPaceHistory();
  play(history, { seconds: 300, start: 20000, rate: 10 });
  return history.samples[0].t >= 300 - 120 - 1 || `oldest sample at ${history.samples[0].t}s`;
});

must("the real pace is trusted from 10s, at most nine parts in ten from 50s", () => {
  return (E.paceWeight(5) === 0 && E.paceWeight(10) === 0 && near(E.paceWeight(30), 0.5, 1e-9)
    && E.paceWeight(50) === 0.9 && E.paceWeight(500) === 0.9) || "weights off";
});

must("a model that is wrong gives way to the pace really read", () => {
  // Set at 300 wpm, really reading 4 words a second (240): the model says 1000
  // words left is 200s; the real pace, 250s.
  const history = E.newPaceHistory();
  play(history, { seconds: 70, start: 1280, rate: 4 });
  const target = E.targetTimeLeftMs(history, 200000);
  return near(target, 0.1 * 200000 + 0.9 * 250000, 1500) || `${Math.round(target)}ms`;
});

must("the words left where the text is now are used once it has moved", () => {
  const history = E.newPaceHistory();
  play(history, { seconds: 60, start: 3000, rate: 5 });
  const moved = E.targetTimeLeftMs(history, null, { liveWords: 4000, moved: true });
  // ...and after a move with no sample since, too.
  E.newPaceSegment(history);
  const fresh = E.targetTimeLeftMs(history, null, { liveWords: 3500 });
  return (near(moved, 800000, 2000) && near(fresh, 700000, 2000)) || `${Math.round(moved)}ms, ${Math.round(fresh)}ms`;
});

must("the line is carried on from its last sample to now", () => {
  const history = E.newPaceHistory();
  play(history, { seconds: 60, start: 3000, rate: 5 });
  // Five seconds since the last reading: 25 words fewer than it said.
  const target = E.targetTimeLeftMs(history, null, { nowS: 65 });
  return near(target, ((3000 - 300 - 25) / 5) * 1000, 500) || `${Math.round(target)}ms`;
});

must("what is shown counts down a second a second, and holds while paused", () => {
  const shown = E.newShownTimeLeft();
  E.stepShownTimeLeft(shown, 600000, 0, 0);
  let target = 600000;
  for (let i = 0; i < 40; i += 1) {
    target -= 250;
    E.stepShownTimeLeft(shown, target, 0.25, 0.25);
  }
  const afterPlay = shown.ms;
  for (let i = 0; i < 40; i += 1) E.stepShownTimeLeft(shown, target, 0, 0.25);
  return (near(afterPlay, 590000, 1) && near(shown.ms, 590000, 1)) || `${afterPlay} then ${shown.ms}`;
});

must("a new estimate is eased into, never jumped to, and reached in seconds", () => {
  const shown = E.newShownTimeLeft();
  E.stepShownTimeLeft(shown, 300000, 0, 0);
  let biggest = 0;
  let previous = shown.ms;
  let seconds = 0;
  while (Math.abs(shown.ms - 360000) > 1000 && seconds < 60) {
    E.stepShownTimeLeft(shown, 360000, 0, 0.25);
    biggest = Math.max(biggest, Math.abs(shown.ms - previous));
    previous = shown.ms;
    seconds += 0.25;
  }
  return (biggest < 4000 && seconds > 8 && seconds < 25) || `largest step ${Math.round(biggest)}ms, reached in ${seconds}s`;
});

must("forgotten, the next estimate is shown as it is", () => {
  const shown = E.newShownTimeLeft();
  E.stepShownTimeLeft(shown, 300000, 0, 0);
  E.resetShownTimeLeft(shown);
  return E.stepShownTimeLeft(shown, 90000, 0, 0.25) === 90000 || String(shown.ms);
});

must("m:ss, and h:mm:ss from an hour", () => {
  const cases = [[0, "0:00"], [4400, "0:04"], [59600, "1:00"], [754000, "12:34"], [3600000, "1:00:00"], [3723000, "1:02:03"]];
  const wrong = cases.filter(([ms, text]) => E.formatClock(ms) !== text);
  return !wrong.length || wrong.map(([ms, text]) => `${ms} → ${E.formatClock(ms)}, not ${text}`).join("; ");
});

console.log("── teleprompter time left ──");
let failures = 0;
for (const [ok, name, detail] of results) {
  if (!ok) failures += 1;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${name}${ok ? "" : " — " + detail}`);
}
console.log(`\n  ${results.length} checks · ${failures} failed`);
process.exit(failures ? 1 : 0);
