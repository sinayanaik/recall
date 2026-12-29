// The speed both teleprompters keep, in pure Node (src/notes/teleprompter-pace.js,
// and documentPace in src/documents/pdf-reading-path.js).
//
//   node tools/teleprompter-pace-check.mjs
//
// "It often plays fast and slow." The checks there were asked the session what
// speed it was going at, and it was always the right one; what they never asked
// was where the text had got to. So here a phone's frames — on time, late, and
// on time again — go through the same sums the loop makes, and what is looked
// at is how far the text moved in each second of the clock. Then: what is read
// off a note's markdown to turn words a minute into pixels, which has to be the
// note's prose and nothing else, and the same whatever part of it is on screen;
// and the one speed a PDF goes at, which a heading, a table and the labels of a
// figure must have no say in. The browser halves are in teleprompter-check and
// pdf-teleprompter-check.

import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, file)).href);
const P = await load("src/notes/teleprompter-pace.js");
const R = await load("src/documents/pdf-reading-path.js");

const results = [];
function must(name, fn) {
  let outcome;
  try { outcome = fn(); } catch (error) { outcome = String(error?.stack || error); }
  results.push([outcome === true, name, outcome]);
}
const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance;

// ── Frames ──────────────────────────────────────────────────────────────────

const WPM = 200;

// `pattern`, in ms a frame, over and over for `seconds`.
function frames(pattern, seconds) {
  const out = [];
  for (let t = 0, i = 0; t < seconds * 1000; i += 1) {
    out.push(pattern[i % pattern.length]);
    t += pattern[i % pattern.length];
  }
  return out;
}

// Those frames through the loop's own sums: the share of the speed set that the
// text really moved at in each second.
function secondsOf(list) {
  const clock = P.newWordClock();
  const rate = WPM / 60;
  const out = [];
  let t = 0;
  let words = 0;
  let from = { t: 0, words: 0 };
  list.forEach((ms) => {
    P.easePace(clock, WPM, Math.min(P.FRAME_COUNT_MAX_S, ms / 1000));
    const step = rate * P.paceFactor(clock) * P.frameMoveSeconds(ms);
    P.wordsDueFor(clock, WPM, 1, Math.min(P.FRAME_COUNT_MAX_S, ms / 1000));
    P.wordsDone(clock, step, true);
    t += ms / 1000;
    words += step;
    if (t - from.t >= 1) {
      out.push((words - from.words) / (t - from.t) / rate);
      from = { t, words };
    }
  });
  return out;
}

const percent = (list) => list.map((share) => Math.round(share * 100)).join(" ");

for (const [name, list] of [
  ["a 120Hz phone missing every other frame for six seconds", [...frames([8.3], 3), ...frames([8.3, 16.7], 6), ...frames([8.3], 8)]],
  ["a 120Hz phone with every third frame three late", [...frames([8.3], 3), ...frames([8.3, 8.3, 25], 6), ...frames([8.3], 8)]],
  ["a 60Hz phone with one frame in four three late", [...frames([16.7], 3), ...frames([16.7, 16.7, 16.7, 50], 6), ...frames([16.7], 8)]],
  ["a screen that goes from 120Hz to 60Hz and back", [...frames([8.3], 4), ...frames([16.7], 4), ...frames([8.3], 4)]]
]) {
  must(`${name}: the text goes at the speed set in every second, during and after`, () => {
    const seen = secondsOf(list);
    return (seen.length > 10 && seen.every((share) => near(share, 1, 0.03))) || `percent of the speed set, each second: ${percent(seen)}`;
  });
}

must("a stall is not a lurch, and what it leaves is made up too gently to see", () => {
  if (P.frameMoveSeconds(700) > 0.1) return `a 700ms frame moves the text by ${P.frameMoveSeconds(700)}s of it`;
  const seen = secondsOf([...frames([16.7], 3), 700, ...frames([16.7], 40)]);
  const after = seen.slice(4);
  const fastest = Math.max(...after);
  if (fastest > 1.035) return `after a stall it ran at ${percent(after)} percent`;
  return near(after[after.length - 1], 1, 0.01) || `still at ${percent(after.slice(-3))} percent 40s later`;
});

must("a minute put away is not a minute owed", () => {
  const clock = P.newWordClock();
  P.wordsDueFor(clock, WPM, 1, 60);
  return clock.due - clock.done <= WPM / 60 + 1e-9 || `${clock.due} words owed`;
});

must("▶ starts at exactly the speed set, whatever was owed before it", () => {
  const clock = P.newWordClock();
  for (let i = 0; i < 200; i += 1) {
    P.wordsDueFor(clock, WPM, 1, 0.1);
    P.easePace(clock, WPM, 0.1);
  }
  const before = P.paceFactor(clock);
  P.rebaseWordClock(clock, { measure: true });
  return (before > 1.02 && P.paceFactor(clock) === 1 && clock.due === clock.done) || `${before} → ${P.paceFactor(clock)}`;
});

// ── A note's prose ──────────────────────────────────────────────────────────

const PROSE = "The reader follows the line in the band while the text rises at the pace they chose and nothing else moves";
const PROSE_WORDS = PROSE.split(" ").length;

must("a note's prose is read, and nothing in it that is not prose", () => {
  const note = [
    "---", "title: Front matter that is not read", "tags: zzz", "---", "",
    "# zzz heading", "", PROSE, "",
    "- zzz a list item", "  that zzz carries on", "", "1. zzz numbered", "",
    "| zzz | table |", "| --- | --- |", "| zzz | cell |", "",
    "> zzz a quotation", "zzz that carries on lazily", "",
    "```js", "const zzz = 1;", "", "zzz still inside the fence, after a blank line", "```", "",
    "~~~", "zzz", "```", "zzz a fence of the other kind does not close it", "~~~", "",
    "$$", "zzz = \\sum x", "$$", "", "$$ zzz = 1 $$", "",
    "    zzz indented code", "", "![zzz](zzz.png)", "", "<div>zzz</div>", "",
    "zzz setext heading of four words or more", "=====", "",
    `**${PROSE}** [a link](https://example.com/zzz/zzz-zzz) and $zzz$ [[Zzz page|a page]] ![zzz](z.png)`
  ].join("\n");
  const profile = P.noteProseProfile(note);
  const text = profile.map((paragraph) => paragraph.sample).join(" / ");
  if (/zzz/i.test(text)) return `read what is not prose: ${text}`;
  if (/https?:|[*[\]`$]/.test(text)) return `markdown left in: ${text}`;
  if (profile[0]?.words !== PROSE_WORDS || profile[0].sampled !== PROSE_WORDS) return `${JSON.stringify(profile[0])}, of ${PROSE_WORDS} words`;
  return (profile.length === 2 && text.includes("a link") && text.includes("a page")) || `${profile.length} paragraphs: ${text}`;
});

must("an empty note, a note of nothing but code and a missing one have no prose, and still a speed", () => {
  for (const note of ["", null, undefined, "```\ncode here and more of it\n```", "# Only\n\n- a\n- b"]) {
    const profile = P.noteProseProfile(note);
    if (profile.length) return `${JSON.stringify(note)}: ${JSON.stringify(profile)}`;
    if (!(P.proseWordsPerPx({ width: 400, line: 30, gap: 15, referenceWordPx: 50, paragraphs: profile }) > 0)) return "no speed";
  }
  return true;
});

must("a book is sampled from end to end, and quickly", () => {
  const chapter = (word) => Array.from({ length: 4000 }, () => `${`${word} `.repeat(50).trim()}.`).join("\n\n");
  const book = `${chapter("first")}\n\n${chapter("middle")}\n\n${chapter("last")}`;
  const t0 = performance.now();
  const profile = P.noteProseProfile(book);
  const ms = performance.now() - t0;
  const shares = ["first", "middle", "last"].map((word) => profile.filter((paragraph) => paragraph.sample.startsWith(word)).length);
  if (shares.some((count) => count < 25)) return `paragraphs from each chapter: ${shares}`;
  const measured = profile.reduce((sum, paragraph) => sum + paragraph.sampled, 0);
  if (measured > 6000) return `${measured} words to measure`;
  return ms < 1500 || `${Math.round(ms)}ms on ${(book.length / 1e6).toFixed(1)}MB`;
});

// A note's paragraphs as the browser would set them, words 50px wide.
const SET = { width: 400, line: 30, gap: 15, referenceWordPx: 50 };
const setAt = (words, options = {}) => P.proseWordsPerPx({ ...SET, ...options, paragraphs: words.map((count) => ({ words: count, wordPx: 50 })) });

must("a paragraph is whole lines: the words a minute set are the words read, whatever is left over on the last", () => {
  // Seven and a half words to a line, on average.
  for (const words of [23, 31, 38, 46, 61, 91]) {
    const real = words / (Math.ceil(words / 7.5) * 30 + 15);
    const said = setAt(Array(60).fill(words));
    if (!near(said / real, 1, 0.02)) return `paragraphs of ${words} words: ${((said / real - 1) * 100).toFixed(1)}% out`;
  }
  return true;
});

must("the speed is the pages of prose's, not outvoted by a chapter of one-line dialogue", () => {
  const prose = setAt(Array(20).fill(90));
  const mixed = setAt([...Array(20).fill(90), ...Array(40).fill(6)]);
  return near(mixed / prose, 1, 0.04) || `${((mixed / prose - 1) * 100).toFixed(1)}% apart`;
});

must("a few labels in a note of lists do not make it race", () => {
  const labels = setAt([4, 5, 4, 6]) / setAt([]);
  if (!near(labels, 1, 0.05)) return `${((labels - 1) * 100).toFixed(1)}% from plain prose`;
  const short = setAt([35, 50, 28]);
  const real = 113 / ((5 + 7 + 4) * 30 + 3 * 15);
  return near(short / real, 1, 0.05) || `a note of three paragraphs: ${((short / real - 1) * 100).toFixed(1)}% out`;
});

must("a paragraph is as much narrower as the sections it is inside", () => {
  const long = Array(30).fill("word").join(" ");
  const depths = (note) => P.noteProseProfile(note).map((paragraph) => paragraph.depth).join(" ");
  // A lone title is no section; a skipped level is one step; a new chapter closes the last.
  const threaded = depths(`# Title\n\n${long}\n\n## One\n\n${long}\n\n#### Deep\n\n${long}\n\n- a\n- b\n\nTwo\n---\n\n${long}\n\n***\n\n${long}`);
  if (threaded !== "0 1 2 1 1") return `depths ${threaded}`;
  const deep = P.proseWordsPerPx({ ...SET, step: 40, paragraphs: Array(60).fill({ words: 90, wordPx: 50, depth: 2 }) });
  const narrow = P.proseWordsPerPx({ ...SET, width: 320, paragraphs: Array(60).fill({ words: 90, wordPx: 50, depth: 0 }) });
  return near(deep / narrow, 1, 0.001) || `${deep} against ${narrow}`;
});

must("a script with no spaces between its words is not measured without end", () => {
  const profile = P.noteProseProfile(Array.from({ length: 5 }, () => `${"語".repeat(3000)} ${"文".repeat(3000)} a b`).join("\n\n"));
  return (profile.length === 5 && profile.every((paragraph) => paragraph.sample.length <= 600 && paragraph.sampled >= 1)) || JSON.stringify(profile).slice(0, 200);
});

must("twice the width is close to twice the words a pixel, and nothing to go by is no answer", () => {
  const ratio = setAt(Array(40).fill(90), { width: 800 }) / setAt(Array(40).fill(90));
  if (!(ratio > 1.6 && ratio < 2.1)) return `${ratio}`;
  return P.proseWordsPerPx({ ...SET, width: 0 }) === 0 || "an answer from no width";
});

// ── A PDF ───────────────────────────────────────────────────────────────────

const PITCH = 12 / 800;
const stretch = (kind, words, lines, y0 = 0.1) => ({
  kind, words, lines, linePitch: PITCH, y0, y1: y0 + lines * PITCH,
  x0: 0.1, x1: kind === "full" ? 0.9 : 0.48
});
const pageOf = (...segments) => ({ segments, heightUnits: 800 });

must("a segment has as many lines of travel as it has lines, a heading of one line included", () => {
  for (const lines of [1, 2, 40]) {
    const { start, end } = R.segmentTravel(stretch("full", 10, lines));
    if (!near((end - start) / PITCH, lines, 0.01)) return `${lines} line(s): ${((end - start) / PITCH).toFixed(2)} of travel`;
  }
  return true;
});

must("a PDF goes at the speed of its text: headings, tables and a figure's labels have no say", () => {
  const body = [pageOf(stretch("full", 480, 40)), pageOf(stretch("full", 500, 40)), pageOf(stretch("full", 470, 40))];
  const plain = R.documentPace(body);
  const mixed = R.documentPace([
    ...body,
    pageOf(stretch("full", 3, 1), stretch("full", 26, 14, 0.2), stretch("full", 400, 20, 0.5)),
    pageOf(stretch("full", 40, 30))
  ]);
  if (!near(plain.full, 1, 0.03)) return `${plain.full} points a word for 12 words on a 12-point line`;
  return near(mixed.full / plain.full, 1, 0.05) || `${plain.full.toFixed(3)} → ${mixed.full.toFixed(3)}`;
});

must("a paper in columns: the columns are measured, and the abstract follows from them", () => {
  const pace = R.documentPace([
    pageOf(stretch("full", 6, 1), stretch("full", 90, 6, 0.15), stretch("column", 230, 40, 0.3), stretch("column", 235, 40, 0.3)),
    pageOf(stretch("column", 240, 40), stretch("column", 238, 40))
  ]);
  if (!near(pace.column, 480 / 236, 0.1)) return `a column: ${pace.column}`;
  return near(pace.column / pace.full, 0.8 / 0.38, 0.05) || `full ${pace.full}, column ${pace.column}`;
});

must("no text at all, or nothing but short stretches, still has a speed", () => {
  for (const paths of [[], null, [pageOf()], [pageOf(stretch("full", 12, 1))]]) {
    const pace = R.documentPace(paths);
    if (!(pace.full > 0.3 && pace.full < 3) || !(pace.column > pace.full)) return JSON.stringify([paths, pace]);
  }
  return true;
});

must("the pages it is read off are spread through the PDF, and always the same", () => {
  const list = R.pacePages(100, 5);
  if (JSON.stringify(list) !== JSON.stringify([11, 31, 51, 71, 91])) return JSON.stringify(list);
  if (JSON.stringify(R.pacePages(3, 5)) !== "[1,2,3]" || R.pacePages(0, 5).length) return "a short PDF";
  const seven = R.pacePages(7, 5);
  return (new Set(seven).size === 5 && Math.max(...seven) <= 7) || JSON.stringify(seven);
});

results.forEach(([ok, name, outcome]) => console.log(`${ok ? "ok  " : "FAIL"}  ${name}${ok ? "" : `\n        ${outcome}`}`));
const failed = results.filter(([ok]) => !ok).length;
console.log(`\nCHECK: ${results.length} checks · ${failed} failed`);
process.exit(failed ? 1 : 0);
