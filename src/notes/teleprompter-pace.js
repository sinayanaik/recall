// The speed both teleprompters keep (src/notes/teleprompter.js and
// src/documents/pdf-teleprompter.js): how far a frame moves the text, the
// small debt a stall leaves, and what a note's prose says about the words a
// line of it holds.
//
// "I think the wpm teleprompter roller isn't reliable, it often plays fast and
// slow." The speed the sums came to was steady; the text on the screen was
// not. A frame that came late moved the text by little more than an ordinary
// frame's worth, and the word clock then sped it up by as much as an eighth to
// make that good: on a phone busy for six seconds the text fell to three
// quarters of the speed set and then ran a tenth over it for the next ten. So:
//
//   • A frame moves the text by the time that really passed (frameMoveSeconds).
//     Where the text is on the screen is then the speed times the clock,
//     however many frames were dropped on the way there.
//   • Only a stall is cut short, and what it leaves is made up at a rate
//     nobody can see (PACE_MIN, PACE_MAX) or not at all.
//
// The check that matters looks at where the text IS, second by second, not at
// the speed the sums say: tools/teleprompter-pace-check.mjs, and the browser
// halves in teleprompter-check and pdf-teleprompter-check.

import { outlineTopLevel, sectionLineDepths } from "./section-lines.js?v=__BUILD__";

// ── A frame ─────────────────────────────────────────────────────────────────

// The most of one frame the text is moved by. A frame that comes one, two or
// four late is not a jump — at 40px a second a tenth of a second is four
// pixels, and the eye, which is following a steady speed, finds the text where
// it expected it. Past this the page stalled, the text stood still long enough
// to be seen standing, and moving it on by all of that would be a lurch.
export const FRAME_MOVE_MAX_S = 0.1;

// The most of one frame the clock COUNTS. Longer is not a slow frame but a
// stall — a tab all but hidden, a debugger — and is not owed.
export const FRAME_COUNT_MAX_S = 2;

// `elapsedMs` since the last frame; the seconds this frame moves the text by.
export function frameMoveSeconds(elapsedMs) {
  return elapsedMs > 0 ? Math.min(FRAME_MOVE_MAX_S, elapsedMs / 1000) : 0;
}

// ── The word clock ──────────────────────────────────────────────────────────
//
// The words the speed set says should have reached the band by now, against
// the words that have: all a stall ever leaves. Only while it plays and
// nothing holds it — a pause, a hold while the type changes, a move the reader
// made each start the count afresh (rebaseWordClock), because none of them is
// time to be made up.

// The most the speed is ever nudged to make up a stall. A change of speed
// under about a twentieth is not seen; this is half of that. It was an eighth
// (a quarter on a PDF), which was.
export const PACE_MIN = 0.97;
export const PACE_MAX = 1.03;

// How long a gap takes to close, and how long the nudge takes to come and go:
// never between one frame and the next.
const PACE_CATCHUP_S = 10;
const PACE_EASE_S = 1.5;

// More behind or ahead than this is not carried: at so small a nudge it would
// be a minute and more of it.
const PACE_LAG_CAP_S = 1;

// After this long at full speed the words counted are a measure worth showing.
const MEASURE_MIN_S = 3;

export function newWordClock() {
  return { due: 0, done: 0, seconds: 0, counted: 0, pace: 1 };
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

// The factor on the speed set.
export function paceFactor(clock) {
  return clock.pace;
}

// The factor, moved a frame's worth toward the one that would close the gap
// now. Once a frame, by whoever moves the text.
export function easePace(clock, wpm, dt) {
  const rate = wpm / 60;
  if (!(rate > 0) || !(dt > 0)) return;
  const target = Math.min(PACE_MAX, Math.max(PACE_MIN, 1 + (clock.due - clock.done) / (rate * PACE_CATCHUP_S)));
  clock.pace += (target - clock.pace) * (1 - Math.exp(-dt / PACE_EASE_S));
}

// Nothing owed and nothing ahead; the measure, too, and the speed itself, when
// `measure`: a ▶ or a new speed starts at exactly the speed set.
export function rebaseWordClock(clock, { measure = false } = {}) {
  clock.due = clock.done;
  if (measure) {
    clock.seconds = 0;
    clock.counted = 0;
    clock.pace = 1;
  }
}

// The words a minute that really passed the band since the measure began, or
// null until it has run long enough to say.
export function measuredClockWpm(clock) {
  return clock.seconds >= MEASURE_MIN_S ? (clock.counted / clock.seconds) * 60 : null;
}

// ── What a note's prose is like ─────────────────────────────────────────────
//
// Words a minute become pixels a second through the words a line of the note
// holds, and that has to be the same number wherever in the note the reader
// presses ▶. It used to be learned from the paragraphs that happened to be on
// the screen, again at every ▶: the same 300 words a minute was 27 pixels a
// second started in one chapter of a note and 38 started in another, and moved
// at each touch. So it is read off the WHOLE note, once, from its markdown —
// which is there from end to end even when only the chapter on screen has been
// drawn: some of its paragraphs, evenly spaced, for how wide its words are,
// and how long its paragraphs run.

// Paragraphs looked at, and the words taken from each for the width of a word.
const PROFILE_PARAGRAPHS = 90;
const PROFILE_WORDS_EACH = 60;
const PROFILE_CHARS_EACH = 600;
// Shorter than this is a caption, a label or a line on its own.
const PROFILE_MIN_WORDS = 4;

// A paragraph longer than this is counted as this long: one page with no break
// in it is not a reason to run the whole note slower.
const PARAGRAPH_WORDS_MAX = 160;
// What a note with no prose in it goes by: plain prose, a paragraph this long.
// It counts for less the more prose the note has, and for nothing once the
// note's own is worth as much — but a note of lists with "Things to check:"
// over one of them does not run at the speed of three words to a paragraph.
const REFERENCE_PARAGRAPH_WORDS = 60;

const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})/;
const NOT_PROSE_LINE = /^(?: {4,}|\t| {0,3}(?:#{1,6}(?:\s|$)|[-*+]\s|\d{1,9}[.)]\s|>|\||\[[^\]]+\]:|:{3}|<\/?(?:div|table|t[rhd]|thead|tbody|svg|path|g|pre|script|style|iframe|figure|details|summary|img|video|audio|source|br|hr)\b|<!--))/i;
const RULE_LINE = /^[\s\-=*_]{3,}$/;
const HEADING_LINE = /^ {0,3}(#{1,6})(?:\s|$)/;
// Under a line of text these make it a heading.
const HEADING_UNDERLINE = /^ {0,3}(=+|-+)\s*$/;
// The most steps a section is set in (styles/a5-section-lines.css).
const DEPTH_MAX = 6;

function inlineProse(source) {
  return source
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/!\[\[[^\]]*\]\]/g, " ")
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]*>/g, "")
    .replace(/\$\$?[^$]*\$\$?/g, " ")
    .replace(/\bhttps?:\/\/\S+/g, " ")
    .replace(/[*`~]|==|__/g, "");
}

// Each paragraph of plain prose: where it `start`s and `end`s in the markdown,
// and how many sections deep it is (src/notes/section-lines.js).
function proseParagraphs(markdown) {
  const found = [];
  // Every heading's level and, for a paragraph, 0, in the note's order.
  const levels = [];
  let fence = "";
  let math = false;
  let start = -1;
  let end = -1;
  // A list item, a table row or a quotation carries on to the next blank line.
  let skipping = false;
  const close = () => {
    if (start >= 0) {
      found.push({ start, end, block: levels.length });
      levels.push(0);
    }
    start = -1;
  };
  let at = 0;
  // Front matter: a block of settings between two rules, at the very top.
  if (/^---\r?\n/.test(markdown)) {
    const closing = markdown.indexOf("\n---", 3);
    if (closing > 0 && closing < 8000) at = closing + 4;
  }
  while (at < markdown.length) {
    let next = markdown.indexOf("\n", at);
    if (next < 0) next = markdown.length;
    const line = markdown.slice(at, Math.min(next, at + 200));
    const mark = FENCE_LINE.exec(line);
    if (fence) {
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length) fence = "";
    } else if (mark) {
      close();
      fence = mark[1];
    } else if (math) {
      if (markdown.slice(at, next).includes("$$")) math = false;
    } else if (!line.trim()) {
      close();
      skipping = false;
    } else if (/^\s*\$\$/.test(line)) {
      close();
      if (!markdown.slice(at, next).trim().slice(2).includes("$$")) math = true;
    } else if (NOT_PROSE_LINE.test(line) || RULE_LINE.test(line)) {
      const underline = start >= 0 && HEADING_UNDERLINE.exec(line);
      if (underline) {
        start = -1;
        levels.push(underline[1][0] === "=" ? 1 : 2);
      }
      close();
      const heading = HEADING_LINE.exec(line);
      if (heading) levels.push(heading[1].length);
      skipping = !heading && !RULE_LINE.test(line);
    } else if (!skipping) {
      if (start < 0) start = at;
      end = next;
    }
    at = next + 1;
  }
  close();
  const depths = sectionLineDepths(levels, outlineTopLevel(levels));
  return found.map(({ start: from, end: to, block }) => ({ start: from, end: to, depth: Math.min(DEPTH_MAX, depths[block]) }));
}

// Some of the note's paragraphs, from one end of it to the other: how many
// `words` each has, and a `sample` of them as plain text, `sampled` words long,
// to measure their width by, and how many sections `depth` it is in.
export function noteProseProfile(markdown) {
  const text = String(markdown || "");
  const found = proseParagraphs(text);
  const step = Math.max(1, found.length / PROFILE_PARAGRAPHS);
  const out = [];
  for (let i = 0; Math.floor(i) < found.length; i += step) {
    const { start, end, depth } = found[Math.floor(i)];
    const all = inlineProse(text.slice(start, Math.min(end, start + 20000))).match(/\S+/g) || [];
    if (all.length < PROFILE_MIN_WORDS) continue;
    const sample = all.slice(0, PROFILE_WORDS_EACH).join(" ").slice(0, PROFILE_CHARS_EACH);
    out.push({ words: Math.min(PARAGRAPH_WORDS_MAX, all.length), sample, sampled: sample.split(" ").length, depth });
  }
  return out;
}

// The words a pixel of the note's paragraphs packs, set `width` wide — less
// `step` for each section they are inside — on lines of `line` with `gap`
// between them. `paragraphs` are { words, wordPx, depth }: how long each is,
// how wide its average word is with the space after it, and how deep it is.
// `referenceWordPx` is plain prose's word in the same type.
//
// Each is set in whole lines, as the browser will set it: a paragraph of four
// and a bit is five lines tall, and in a note of paragraphs all about as long,
// counting the bit as half a line ran a tablet 7% fast. They count by their
// length, so a chapter of dialogue does not outvote the pages around it.
export function proseWordsPerPx({ width, step = 0, line, gap, referenceWordPx, paragraphs = [] }) {
  if (!(width > 0) || !(line > 0) || !(referenceWordPx > 0)) return 0;
  const space = Math.max(0, gap || 0);
  // A line ends, on average, half a word short of its width.
  const linesOf = (words, wordPx, depth) => (words * wordPx) / Math.max(wordPx, width - (depth || 0) * step - wordPx / 2);
  const reference = REFERENCE_PARAGRAPH_WORDS;
  // As deep as the note's own are, on average.
  const all = paragraphs.reduce((sum, paragraph) => sum + paragraph.words, 0);
  const depth = all ? paragraphs.reduce((sum, paragraph) => sum + paragraph.words * (paragraph.depth || 0), 0) / all : 0;
  const own = paragraphs.reduce((sum, paragraph) => sum + paragraph.words * paragraph.words, 0);
  const share = Math.max(0, 1 - own / (reference * reference));
  let words = share * reference * reference;
  let px = share * reference * ((linesOf(reference, referenceWordPx, depth) + 0.5) * line + space);
  paragraphs.forEach((paragraph) => {
    words += paragraph.words * paragraph.words;
    px += paragraph.words * (Math.ceil(linesOf(paragraph.words, paragraph.wordPx, paragraph.depth)) * line + space);
  });
  return words / px;
}
