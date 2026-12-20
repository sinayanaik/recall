// The reading log, in pure Node (src/stats/reading-log.js): how long each
// chapter of a file took, kept in the file and merged between devices.
//
//   node tools/reading-log-check.mjs
//
// "For a specific book and note I want a detailed analysis stored of how much
// time a chapter took … and this should sync throughout." Each device writes
// only its own entry, so a merge is a union that can never lose minutes; a
// reset travels as a stamp; a chapter keeps its history when a heading is
// added above it; and the file is saved — and so synced — every few minutes of
// reading, not on every heartbeat.

import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const L = await import(pathToFileURL(path.join(ROOT, "src/stats/reading-log.js")).href);

const results = [];
function must(name, fn) {
  let outcome;
  try { outcome = fn(); } catch (error) { outcome = String(error?.stack || error); }
  results.push([outcome === true, name, outcome]);
}

const MIN = 60 * 1000;
const book = [
  { start: 0, title: "Introduction" },
  { start: 1000, title: "The Roads" },
  { start: 4000, title: "Notes" },
  { start: 6000, title: "Notes" }
];
const keyed = L.keyedChapters(book, 9000);
const ch = (i) => keyed[i];

must("chapters are keyed by title and which one of that title, and know their length", () => {
  const keys = keyed.map((c) => c.key).join(",");
  return (keys === "introduction#1,the roads#1,notes#1,notes#2" && keyed[1].units === 3000 && keyed[3].units === 3000) || `${keys} / ${keyed.map((c) => c.units)}`;
});

must("a heading added above leaves every chapter's key where it was", () => {
  const more = L.keyedChapters([{ start: 0, title: "Preface" }, ...book.map((c) => ({ ...c, start: c.start + 200 }))], 9200);
  const keys = more.map((c) => c.key).slice(1).join(",");
  return keys === keyed.map((c) => c.key).join(",") || keys;
});

must("the chapter a place is in, and the front matter before the first", () => {
  const late = L.keyedChapters([{ start: 300, title: "One" }], 1000);
  return (L.chapterAt(keyed, 4500, 9000).key === "notes#1" && L.chapterAt(late, 100, 1000).key === L.FRONT_MATTER_KEY) || "wrong chapter";
});

must("time and words go to the chapter and the device, by hand and by teleprompter apart", () => {
  let log = L.emptyReadingLog();
  log = L.creditChapter(log, "phone", "notes", ch(1), { ms: 4 * MIN, units: 800, now: 1000 });
  log = L.creditChapter(log, "phone", "notes", ch(1), { ms: 2 * MIN, units: 600, mode: "teleprompter", now: 2000 });
  const entry = log.parts.notes.chapters["the roads#1"].dev.phone;
  return (entry.ms === 4 * MIN && entry.units === 800 && entry.tpMs === 2 * MIN && entry.tpUnits === 600 && entry.first === 1000 && entry.last === 2000) || JSON.stringify(entry);
});

must("crediting gives a new log and leaves the one given alone", () => {
  const before = L.emptyReadingLog();
  const after = L.creditChapter(before, "phone", "notes", ch(0), { ms: MIN, now: 5 });
  return (before !== after && !Object.keys(before.parts).length) || "the log given was changed";
});

must("two devices' logs merge as a union: nobody's minutes are lost", () => {
  const phone = L.creditChapter(L.emptyReadingLog(), "phone", "notes", ch(1), { ms: 10 * MIN, units: 2000, now: 100 });
  const laptop = L.creditChapter(L.emptyReadingLog(), "laptop", "notes", ch(1), { ms: 5 * MIN, units: 1000, now: 200 });
  const a = L.mergeReadingLogs(phone, laptop);
  const b = L.mergeReadingLogs(laptop, phone);
  const row = L.chapterRows(a, "notes", keyed)[1];
  return (JSON.stringify(a) === JSON.stringify(b) && row.ms === 15 * MIN && row.units === 3000 && row.devices.length === 2) || JSON.stringify(row);
});

must("the same device's entry: the copy written last wins, and a finish anywhere stays", () => {
  let older = L.creditChapter(L.emptyReadingLog(), "phone", "notes", ch(1), { ms: 3 * MIN, now: 100 });
  older = L.markChapterDone(older, "phone", "notes", ch(1), 150);
  const newer = L.creditChapter(L.creditChapter(L.emptyReadingLog(), "phone", "notes", ch(1), { ms: 3 * MIN, now: 100 }), "phone", "notes", ch(1), { ms: 2 * MIN, now: 300 });
  const entry = L.mergeReadingLogs(older, newer).parts.notes.chapters["the roads#1"].dev.phone;
  return (entry.ms === 5 * MIN && entry.done === 150) || JSON.stringify(entry);
});

must("a reset travels as a stamp: older entries go everywhere, newer ones stay", () => {
  const phone = L.creditChapter(L.emptyReadingLog(), "phone", "notes", ch(0), { ms: MIN, now: 100 });
  const laptop = L.creditChapter(L.emptyReadingLog(), "laptop", "notes", ch(0), { ms: MIN, now: 300 });
  const reset = L.resetReadingLog(phone, "notes", 200);
  const merged = L.mergeReadingLogs(reset, L.mergeReadingLogs(phone, laptop));
  const devs = Object.keys(merged.parts.notes?.chapters?.["introduction#1"]?.dev || {});
  // ...and a device crediting after the reset starts that entry afresh.
  const again = L.creditChapter(L.mergeReadingLogs(reset, phone), "phone", "notes", ch(0), { ms: MIN, now: 400 });
  const fresh = again.parts.notes.chapters["introduction#1"].dev.phone.ms;
  return (devs.join() === "laptop" && fresh === MIN) || `${devs} / ${fresh}`;
});

must("the file's pace is every device's, by hand and by teleprompter apart", () => {
  let log = L.creditChapter(L.emptyReadingLog(), "phone", "notes", ch(0), { ms: 6 * MIN, units: 1200, now: 1 });
  log = L.creditChapter(log, "laptop", "notes", ch(1), { ms: 4 * MIN, units: 800, now: 2 });
  log = L.creditChapter(log, "laptop", "notes", ch(1), { ms: 2 * MIN, units: 600, mode: "teleprompter", now: 3 });
  const hand = L.filePace(log, "notes", "hand");
  const tp = L.filePace(log, "notes", "teleprompter");
  return (hand.ms === 10 * MIN && Math.abs(hand.msPerUnit - 300) < 1e-9 && Math.abs(tp.msPerUnit - 200) < 1e-9 && L.filePace(log, "doc:primary") === null) || JSON.stringify({ hand, tp });
});

must("the rows: every chapter in order, the earliest finish, and headings since removed at the end", () => {
  let log = L.creditChapter(L.emptyReadingLog(), "phone", "notes", ch(2), { ms: MIN, now: 10 });
  log = L.markChapterDone(log, "phone", "notes", ch(2), 20);
  log = L.creditChapter(log, "laptop", "notes", { key: "old heading#1", title: "Old heading", index: 7, units: 50 }, { ms: MIN, now: 30 });
  const rows = L.chapterRows(log, "notes", keyed);
  return (rows.length === 5 && rows[2].done === 20 && rows[2].ms === MIN && rows[4].current === false && rows[4].title === "Old heading") || JSON.stringify(rows.map((r) => [r.key, r.ms, r.done, r.current]));
});

must("the signature moves every five minutes and on a finish, not on every heartbeat", () => {
  let log = L.creditChapter(L.emptyReadingLog(), "phone", "notes", ch(0), { ms: 1000, now: 1 });
  const first = L.readingLogSignature(log);
  log = L.creditChapter(log, "phone", "notes", ch(0), { ms: 5000, now: 2 });
  const beat = L.readingLogSignature(log);
  log = L.creditChapter(log, "phone", "notes", ch(0), { ms: 5 * MIN, now: 3 });
  const minutes = L.readingLogSignature(log);
  log = L.markChapterDone(log, "phone", "notes", ch(0), 4);
  const done = L.readingLogSignature(log);
  return (first === beat && beat !== minutes && minutes !== done) || [first, beat, minutes, done].join(" / ");
});

must("anything odd in a stored log is made safe", () => {
  const log = L.normaliseReadingLog({ parts: { notes: { chapters: { x: { dev: { a: { ms: "12", last: 5, units: -3 }, b: "junk" } }, y: 4 } } }, resetAt: { notes: "x" } });
  const entry = log.parts.notes.chapters.x.dev.a;
  return (entry.ms === 12 && entry.units === 0 && !log.parts.notes.chapters.x.dev.b && !log.parts.notes.chapters.y) || JSON.stringify(log);
});

console.log("── reading log ──");
let failures = 0;
for (const [ok, name, detail] of results) {
  if (!ok) failures += 1;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${name}${ok ? "" : " — " + detail}`);
}
console.log(`\n  ${results.length} checks · ${failures} failed`);
process.exit(failures ? 1 : 0);
