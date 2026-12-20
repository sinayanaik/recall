// The time left on the Notes teleprompter (src/notes/teleprompter.js), from
// how fast the text has REALLY been going, and shown as a clock that ticks.
//
// "I don't think the remaining time calculation is very efficient … it is not
// updated very continuously … look at the past behaviour for some time and
// update the remaining time more correctly." It used to be a model only: the
// words left over the words a minute set. It never looked at what the reading
// had actually done, and it was shown to the minute ("≈ 12 min left"), so it
// stood still for a minute at a time and then stepped.
//
// Now the session keeps, once a second of playing, how many words of the note
// are still to come (the progress row's count). The slope of that over the
// last two minutes of playing is the pace the note is really read at, in its
// own words a second — whatever the type, the screen, the pictures and tables
// in it, or the frames a slow phone drops. The time left is the words left
// over that pace, blended with the model's while there is too little to go
// by: the model alone for the first ten seconds, the real pace for nine parts
// in ten after fifty.
//
// A move the reader makes — a step, a scroll, a pause and ▶ — is a jump in the
// words left that no pace explains. So each run of playing between two moves
// is its own segment, and the pace is one slope fitted through all of them,
// each with its own starting point: the pace before the move still counts,
// and the jump does not.
//
// What is shown counts down a second for every second played, and only
// eases toward what the sums say (over a few seconds), so it ticks evenly
// and never jumps — and stands still while paused.
//
// Pure: no DOM, no clock of its own. tools/teleprompter-eta-check.mjs drives it.

// A sample a second of playing, the last two minutes of them.
const SAMPLE_S = 1;
const HISTORY_S = 120;

// Less playing than this says nothing about the pace.
const MIN_SPAN_S = 10;

// How far the real pace is trusted over the model: from nothing at
// MIN_SPAN_S to BLEND_MAX at BLEND_FULL_S of playing.
const BLEND_FULL_S = 50;
const BLEND_MAX = 0.9;

// How quickly what is shown follows a new estimate.
const SHOWN_EASE_S = 5;

export function newPaceHistory() {
  return { samples: [], segment: 0, lastAt: -Infinity };
}

export function resetPaceHistory(history) {
  history.samples.length = 0;
  history.lastAt = -Infinity;
  history.segment += 1;
}

// The reader moved: what follows is not on the same line as what went before.
export function newPaceSegment(history) {
  history.segment += 1;
  history.lastAt = -Infinity;
}

// `playS`: seconds of playing at full speed so far in the session; `wordsLeft`:
// the note's words still to come.
export function recordPace(history, playS, wordsLeft) {
  if (!Number.isFinite(playS) || !(wordsLeft >= 0)) return;
  if (playS - history.lastAt < SAMPLE_S) return;
  history.lastAt = playS;
  history.samples.push({ t: playS, w: wordsLeft, s: history.segment });
  while (history.samples.length && history.samples[0].t < playS - HISTORY_S) history.samples.shift();
}

// The slope through every segment, each about its own mean (a pooled
// least-squares fit), and the words left now on that line.
export function paceFit(history) {
  const groups = new Map();
  for (const sample of history.samples) {
    let group = groups.get(sample.s);
    if (!group) {
      group = { points: [], t: 0, w: 0 };
      groups.set(sample.s, group);
    }
    group.points.push(sample);
    group.t += sample.t;
    group.w += sample.w;
  }
  let sxy = 0;
  let sxx = 0;
  let span = 0;
  let last = null;
  for (const group of groups.values()) {
    const n = group.points.length;
    group.t /= n;
    group.w /= n;
    last = group;
    if (n < 2) continue;
    span += group.points[n - 1].t - group.points[0].t;
    for (const point of group.points) {
      const dx = point.t - group.t;
      sxy += dx * (point.w - group.w);
      sxx += dx * dx;
    }
  }
  if (!last || span < MIN_SPAN_S || !(sxx > 0)) return null;
  const rate = -sxy / sxx;
  if (!(rate > 0)) return null;
  // On the line through the newest segment, at its newest sample; a segment
  // of one sample is taken as it is.
  const newest = last.points[last.points.length - 1];
  const wordsLeft = last.points.length >= 2 ? last.w - rate * (newest.t - last.t) : newest.w;
  return { rate, span, wordsLeft: Math.max(0, wordsLeft), at: newest.t, current: newest.s === history.segment };
}

// How much of the estimate is the real pace's, after `span` seconds of playing.
export function paceWeight(span) {
  return Math.min(BLEND_MAX, Math.max(0, (span - MIN_SPAN_S) / (BLEND_FULL_S - MIN_SPAN_S)));
}

// What the sums say is left: `modelMs` (the speed set's estimate, or null),
// blended with the real pace's.
//   gapWords   words between where the progress row counts from and where the
//              text ends, which the real pace never reaches
//   nowS       the seconds played now: the fitted line is carried on to here
//              from its last sample, a few seconds back
//   liveWords  the words left where the text is now, by a rougher count —
//              taken when the line cannot say: the text has `moved` since the
//              last sample (a scroll while paused), or no sample has been
//              taken since the last move
export function targetTimeLeftMs(history, modelMs, { gapWords = 0, nowS = null, liveWords = null, moved = false } = {}) {
  const fit = paceFit(history);
  if (!fit) return modelMs;
  let words;
  if (!moved && fit.current) words = fit.wordsLeft - (Number.isFinite(nowS) ? fit.rate * Math.max(0, nowS - fit.at) : 0);
  else if (Number.isFinite(liveWords)) words = liveWords;
  else return modelMs;
  const observed = (Math.max(0, words - gapWords) / fit.rate) * 1000;
  if (modelMs == null) return fit.span >= BLEND_FULL_S ? observed : null;
  const weight = paceWeight(fit.span);
  return modelMs * (1 - weight) + observed * weight;
}

// ── What is shown ─────────────────────────────────────────────────────────

export function newShownTimeLeft() {
  return { ms: null };
}

// Forget what was shown: the next estimate is shown as it is.
export function resetShownTimeLeft(shown) {
  shown.ms = null;
}

// `playS` seconds were played and `dtS` passed since the last step: count the
// one down, and ease toward `targetMs` over the other.
export function stepShownTimeLeft(shown, targetMs, playS, dtS) {
  if (targetMs == null || !Number.isFinite(targetMs)) {
    if (shown.ms != null && playS > 0) shown.ms = Math.max(0, shown.ms - playS * 1000);
    return shown.ms;
  }
  if (shown.ms == null) {
    shown.ms = Math.max(0, targetMs);
    return shown.ms;
  }
  shown.ms = Math.max(0, shown.ms - Math.max(0, playS) * 1000);
  if (dtS > 0) shown.ms += (targetMs - shown.ms) * (1 - Math.exp(-dtS / SHOWN_EASE_S));
  shown.ms = Math.max(0, shown.ms);
  return shown.ms;
}

// 12:34, or 1:02:03 from an hour.
export function formatClock(ms) {
  const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}
