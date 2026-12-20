// The word clock both teleprompters keep (src/notes/teleprompter.js and
// src/documents/pdf-teleprompter.js): the words the speed set says should have
// reached the band by now, against the words that have.
//
// Words a minute is a promise about words, and neither teleprompter can move
// words directly — the note's moves pixels at a measured words-per-pixel, the
// PDF's moves a cursor through segments and glides from one to the next. Some
// of the time that passes moves no words: a glide between two columns, a zoom
// landing, a frame so long on a slow phone that only part of it is moved (a
// whole one at once would be a jump). Small, but always the same way and
// different on every screen — the same 200 wpm read slower on a phone than on
// a desktop. So the words due are counted on the real clock and the words done
// as the text moves, and the speed is nudged, by at most a quarter, until the
// two agree. Over any minute of playing, the words that pass the band are the
// words a minute set.
//
// Only while it plays and nothing holds it: a pause, a hold while the type
// changes, a move the reader made — each starts the count afresh
// (rebaseWordClock), because none of them is time to be made up.

// How long a gap takes to close: long enough that the nudge is never seen as a
// change of speed, short enough that a glide's words are made up within the
// next paragraph or two.
const PACE_CATCHUP_S = 8;

const PACE_MIN = 0.8;
export const PACE_MAX = 1.25;

// A clock made `{ steady: true }` — the note's teleprompter — nudges far more
// gently, and never in a step. The note moves the text at one visual speed,
// and a nudge of a quarter, applied the frame the lag appeared, was a surge
// the reader saw: a long frame, then the text racing for a second or two to
// make it up. So the factor stays within an eighth either way, and is itself
// eased (easePace) so it changes over a couple of seconds and never between
// one frame and the next.
// Since the note's speed became one steady pace for the file
// (src/notes/teleprompter.js), its clock counts the words moved at that same
// steady density, so all it is ever owed is the time a long frame did not
// move: it no longer speeds the text through a list to make up words.
// The PDF's glides between columns owe more, more often, and keep the
// defaults above.
const STEADY_PACE = { min: 0.88, max: 1.12, catchup: 10 };
const STEADY_PACE_EASE_S = 1.5;

// More behind or ahead than this is not carried: a page whose reading path
// took a while to build, or a stall the frame clock could not see past, is
// forgiven rather than rushed through for the next half-minute.
const PACE_LAG_CAP_S = 4;

// The most of one frame the text is MOVED by: a longer frame (a long note's
// span being laid out, a slow phone) moves this much, and the clock makes up
// the rest over the next few seconds rather than in one jump.
export const FRAME_MOVE_MAX_S = 0.25;

// The most of one frame the clock COUNTS. Longer is not a slow frame but a
// stall — a tab all but hidden, a debugger — and is not owed.
export const FRAME_COUNT_MAX_S = 2;

// After this long at full speed the words counted are a measure worth showing.
const MEASURE_MIN_S = 3;

export function newWordClock({ steady = false } = {}) {
  return { due: 0, done: 0, seconds: 0, counted: 0, steady, pace: 1 };
}

// A frame's worth of time at `ease` (0–1) of the speed set.
export function wordsDueFor(clock, wpm, ease, dt) {
  if (!(wpm > 0) || !(dt > 0)) return;
  clock.due += (wpm / 60) * ease * dt;
  if (ease >= 1) clock.seconds += dt;
  const cap = (wpm / 60) * PACE_LAG_CAP_S;
  clock.due = Math.min(clock.done + cap, Math.max(clock.done - cap, clock.due));
}

// Words that reached the band this frame. `full`: the frame was at full speed,
// so the words go in the measure too.
export function wordsDone(clock, words, full) {
  if (!(words > 0)) return;
  clock.done += words;
  if (full) clock.counted += words;
}

// The factor that would close the gap now.
function paceTarget(clock, wpm) {
  const rate = wpm / 60;
  if (!(rate > 0)) return 1;
  const lag = clock.due - clock.done;
  if (clock.steady) {
    return Math.min(STEADY_PACE.max, Math.max(STEADY_PACE.min, 1 + lag / (rate * STEADY_PACE.catchup)));
  }
  return Math.min(PACE_MAX, Math.max(PACE_MIN, 1 + lag / (rate * PACE_CATCHUP_S)));
}

// The factor on the speed set that closes the gap: on a steady clock, the
// eased one.
export function paceFactor(clock, wpm) {
  return clock.steady ? clock.pace : paceTarget(clock, wpm);
}

// A steady clock's factor, moved a frame's worth toward the one that would
// close the gap now. Once a frame, by whoever moves the text.
export function easePace(clock, wpm, dt) {
  if (!clock.steady || !(dt > 0)) return;
  clock.pace += (paceTarget(clock, wpm) - clock.pace) * (1 - Math.exp(-dt / STEADY_PACE_EASE_S));
}

// ── The frame's cadence ───────────────────────────────────────────────────
//
// How much of a frame to MOVE the text by. Not the whole of a long one: a
// frame that came 200ms late, moved by all 200ms, is a jump of a dozen pixels
// in a text otherwise moving one or two — the "periodic jumps" a slow phone
// showed. So a frame moves by at most a little over the screen's own interval
// (the median of the last few dozen, so a 60Hz and a 120Hz screen are each
// held to their own), and the word clock makes up the rest, gently, over the
// seconds after.
const CADENCE_FRAMES = 31;
const CADENCE_SLACK = 1.6;
const CADENCE_DEFAULT_MS = 1000 / 60;

export function newFrameCadence() {
  return { intervals: [], median: CADENCE_DEFAULT_MS, sinceSort: 0 };
}

// `elapsedMs` since the last frame; the seconds this frame moves the text by.
export function frameMoveSeconds(cadence, elapsedMs) {
  if (!(elapsedMs > 0)) return 0;
  // A stall is not the screen's interval; leave it out of the median.
  if (elapsedMs < 100) {
    cadence.intervals.push(elapsedMs);
    if (cadence.intervals.length > CADENCE_FRAMES) cadence.intervals.shift();
    cadence.sinceSort += 1;
    if (cadence.sinceSort >= 8 || cadence.intervals.length < 8) {
      cadence.sinceSort = 0;
      const sorted = [...cadence.intervals].sort((a, b) => a - b);
      cadence.median = sorted[sorted.length >> 1];
    }
  }
  return Math.min(FRAME_MOVE_MAX_S, elapsedMs / 1000, (cadence.median * CADENCE_SLACK) / 1000);
}

// Nothing owed and nothing ahead; the measure, too, when `measure`.
export function rebaseWordClock(clock, { measure = false } = {}) {
  clock.due = clock.done;
  if (measure) {
    clock.seconds = 0;
    clock.counted = 0;
  }
}

// The words a minute that really passed the band since the measure began, or
// null until it has run long enough to say.
export function measuredClockWpm(clock) {
  return clock.seconds >= MEASURE_MIN_S ? (clock.counted / clock.seconds) * 60 : null;
}
