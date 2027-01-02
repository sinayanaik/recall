// The reading log: rows in the reader's own project, one a stretch of reading
// on one chapter (src/stats/reading-log.js, reading-log-live.js,
// reading-log-sync.js; supabase_setup.sql section 4f).
//
//   node tools/reading-log-check.mjs
//
// What would be quietly wrong if it broke:
//
//   • THE ROWS. A stretch of reading closes when the chapter, the mode or the
//     part changes, after two quiet minutes or at ten; reading NEVER asks for
//     the file to be saved.
//   • CHAPTERS THAT CHANGE. A heading renamed, a namesake inserted above, a
//     chapter renamed with its opening rewritten, a PDF's outline renamed:
//     each finds its time again — and what cannot be found is not guessed.
//   • THE SYNC. Rows go up by their own id, so a retry or a second device
//     never counts twice; what was sent is counted once before and after the
//     pull; a reset travels; a project without the tables keeps everything on
//     the device and does not throw into a sync.
//   • THE OLD LOG. A file's meta.readingLog becomes rows with ids worked out
//     from what they are, is taken out of the file only once they are up, and
//     an older copy of the file cannot bring it back.
//
// Plain Node: the modules are copied out with their ?v= stamps removed,
// localStorage is a map per "device", and the Supabase client is an in-memory
// project with the section 4f tables, triggers and the totals view.

import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const stage = mkdtempSync(path.join(tmpdir(), "recall-reading-log-"));

function destamp(dir) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) destamp(full);
    else if (entry.endsWith(".js")) {
      const text = readFileSync(full, "utf8");
      const clean = text.replaceAll("?v=__BUILD__", "");
      if (clean !== text) writeFileSync(full, clean);
    }
  }
}

const results = [];
let failures = 0;
const warnings = [];
const realWarn = console.warn;
console.warn = (...args) => { warnings.push(args.map(String).join(" ")); };

async function must(name, fn) {
  let detail;
  try {
    detail = await fn();
  } catch (error) {
    detail = `threw: ${error?.stack || error?.message || error}`;
  }
  const ok = detail === true;
  results.push([ok, name, ok ? "" : String(detail)]);
  if (!ok) failures += 1;
}

const MIN = 60 * 1000;
const T0 = Date.UTC(2026, 11, 1, 9, 0, 0);

try {
  cpSync(path.join(ROOT, "src"), path.join(stage, "src"), { recursive: true });
  destamp(path.join(stage, "src"));

  // ── A browser small enough for these modules, with swappable devices ───────
  const noElement = new Proxy({}, {
    get: (_, key) => (key === "querySelector" || key === "querySelectorAll" || key === "closest" ? () => null : undefined)
  });
  globalThis.document = {
    querySelector: () => null, querySelectorAll: () => [], getElementById: () => null,
    createElement: () => ({}), addEventListener: () => {},
    documentElement: noElement, body: noElement, head: { appendChild: (node) => node }
  };
  const devices = new Map();
  let current = new Map();
  const onDevice = (name) => {
    if (!devices.has(name)) devices.set(name, new Map());
    current = devices.get(name);
  };
  onDevice("phone");
  globalThis.localStorage = {
    getItem: (key) => (current.has(key) ? current.get(key) : null),
    setItem: (key, value) => current.set(key, String(value)),
    removeItem: (key) => current.delete(key),
    key: (index) => [...current.keys()][index] ?? null,
    get length() { return current.size; }
  };
  globalThis.window = globalThis;
  globalThis.addEventListener = () => {};
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  globalThis.BroadcastChannel = class { postMessage() {} close() {} addEventListener() {} };
  Object.defineProperty(globalThis, "navigator", {
    value: { onLine: true, userAgent: "Mozilla/5.0 (Linux; Android 14; Mobile) Chrome/120.0" },
    configurable: true, writable: true
  });
  globalThis.fetch = async () => { throw new Error("no network in this check"); };

  // A clock the stretches can be walked through.
  let now = T0;
  const realNow = Date.now;
  Date.now = () => now;

  const load = (rel) => import(path.join(stage, rel));
  const L = await load("src/stats/reading-log.js");
  const { state } = await load("src/core/state.js");
  const live = await load("src/stats/reading-log-live.js");
  const sync = await load("src/stats/reading-log-sync.js");
  const clientMod = await load("src/cloud/supabase-client.js");

  // ════════════════════════════════════════════════════════════════════════
  // The pure half
  // ════════════════════════════════════════════════════════════════════════

  const book = [
    { start: 0, title: "Introduction", sig: "s-intro" },
    { start: 1000, title: "The Roads", sig: "s-roads" },
    { start: 4000, title: "Notes", sig: "s-notes1" },
    { start: 6000, title: "Notes", sig: "s-notes2" }
  ];
  const keyed = L.keyedChapters(book, 9000);

  await must("chapters are keyed by title and which one of that title, and carry their fingerprint", () => {
    const keys = keyed.map((c) => c.key).join(",");
    return (keys === "introduction#1,the roads#1,notes#1,notes#2" && keyed[1].units === 3000 && keyed[2].sig === "s-notes1") || `${keys} / ${keyed.map((c) => c.units)}`;
  });

  await must("the chapter a place is in, and the front matter before the first", () => {
    const late = L.keyedChapters([{ start: 300, title: "One" }], 1000);
    return (L.chapterAt(keyed, 4500, 9000).key === "notes#1" && L.chapterAt(late, 100, 1000).key === L.FRONT_MATTER_KEY) || "wrong chapter";
  });

  await must("a chapter's fingerprint is its first words: not its heading, not its formatting", () => {
    const a = L.chapterSignature("The **cart** stood by the road, and the horse was [tired](x) of waiting for it.");
    const b = L.chapterSignature("The cart stood by the road and the horse was tired of waiting for it");
    const c = L.chapterSignature("A different opening entirely, about something else altogether here.");
    return (a && a === b && a !== c && L.chapterSignature("Too short") === "") || `${a} ${b} ${c}`;
  });

  await must("ids worked out from parts are the same every time, and shaped like a UUID", () => {
    const a = L.hashId(["x", "y"]);
    const b = L.hashId(["x", "y"]);
    const c = L.hashId(["x", "z"]);
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    // A random one is version 4. Its own shape, rather than this one with a 4 made an 8: one
    // in sixteen has a 4 at the start of the group before as well, and that was the one changed.
    const random = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    const sessions = Array.from({ length: 200 }, () => L.randomSessionId());
    return (a === b && a !== c && uuid.test(a) && sessions.every((id) => random.test(id)) && new Set(sessions).size === 200) || `${a} ${c} ${sessions.find((id) => !random.test(id)) || ""}`;
  });

  const ctx = (over = {}) => ({
    deckKey: "d1", partKey: "notes", kind: "notes", mode: "hand", chapter: keyed[1], chapterCount: 4,
    ms: 10000, units: 40, pos: 1200, total: 9000, now: T0, deviceId: "dev-a", deviceLabel: "Phone", ...over
  });

  await must("reading on one chapter grows one stretch: its time, words and where it was read", () => {
    let step = L.creditStretch(null, ctx());
    step = L.creditStretch(step.open, ctx({ now: T0 + 10000, pos: 1300 }));
    const open = step.open;
    return (!step.closed.length && open.activeMs === 20000 && open.units === 80 && open.posFrom === 1200 && open.posTo === 1300
      && open.chapterKey === "the roads#1" && open.chapterSig === "s-roads" && open.localDay === L.localDayOf(T0)) || JSON.stringify(open);
  });

  await must("a new chapter, a new mode, two quiet minutes or ten minutes each close the stretch", () => {
    const first = L.creditStretch(null, ctx()).open;
    const chapter = L.creditStretch(first, ctx({ chapter: keyed[2], now: T0 + 5000 }));
    const mode = L.creditStretch(first, ctx({ mode: "teleprompter", now: T0 + 5000 }));
    const quiet = L.creditStretch(first, ctx({ now: T0 + 3 * MIN }));
    const long = L.creditStretch({ ...first, activeMs: 10 * MIN }, ctx({ now: T0 + 5000 }));
    const same = L.creditStretch(first, ctx({ now: T0 + 90000 }));
    const closedOnce = [chapter, mode, quiet, long].every((step) => step.closed.length === 1 && step.closed[0].id === first.id && step.open.id !== first.id);
    return (closedOnce && !same.closed.length && same.open.id === first.id) || "wrong closes";
  });

  await must("a finish lands on the open stretch, or on a row of its own for another chapter", () => {
    const open = L.creditStretch(null, ctx()).open;
    const here = L.finishStretch(open, ctx({ now: T0 + 1000 }));
    const there = L.finishStretch(open, ctx({ chapter: keyed[0], now: T0 + 1000 }));
    return (here.open.finishedAt === T0 + 1000 && !here.closed.length && there.closed.length === 1
      && there.closed[0].chapterKey === "introduction#1" && there.closed[0].activeMs === 0 && there.closed[0].finishedAt === T0 + 1000
      && there.open === open && L.closeStretch({ ...open, activeMs: 0, units: 0 }) === null) || "wrong finish";
  });

  const row = (over) => ({
    id: L.randomSessionId(), deckKey: "d1", partKey: "notes", kind: "notes", mode: "hand", deviceId: "dev-a",
    startedAt: T0, endedAt: T0 + MIN, activeMs: MIN, units: 200, chapterKey: "the roads#1", chapterTitle: "The Roads",
    chapterIndex: 1, chapterStart: 1000, chapterUnits: 3000, chapterSig: "s-roads", finishedAt: 0, ...over
  });

  await must("rows add up per chapter: by hand and teleprompter apart, a row counted once, a reset honoured", () => {
    const a = row({ id: "a" });
    const rows = [a, a, row({ id: "b", mode: "teleprompter", activeMs: 2 * MIN, units: 900, endedAt: T0 + 5 * MIN }),
      row({ id: "c", endedAt: T0 - 1, startedAt: T0 - 2 })];
    const [record] = L.recordsFromRows(rows, { partKey: "notes", resetAt: T0 });
    return (record.handMs === MIN && record.tpMs === 2 * MIN && record.tpUnits === 900 && record.first === T0 && record.last === T0 + 5 * MIN) || JSON.stringify(record);
  });

  await must("an alias speaks only for reading that ended before it was made", () => {
    const aliases = { "notes#1": { to: "notes#2", at: T0 } };
    const records = L.recordsFromRows([row({ id: "p", chapterKey: "notes#1", endedAt: T0 - 1 }), row({ id: "q", chapterKey: "notes#1", endedAt: T0 + 1 })], { partKey: "notes", aliases });
    const keys = records.map((r) => r.key).sort().join();
    return keys === "notes#1,notes#2" || keys;
  });

  await must("rows logged under an old key count under the one its alias names, through a chain", () => {
    const rows = [row({ id: "x", chapterKey: "old#1" }), row({ id: "y", chapterKey: "older#1" })];
    const records = L.recordsFromRows(rows, { partKey: "notes", aliases: { "older#1": { to: "old#1" }, "old#1": { to: "the roads#1" } } });
    return (records.length === 1 && records[0].key === "the roads#1" && records[0].handMs === 2 * MIN) || JSON.stringify(records);
  });

  const rec = (key, over = {}) => ({
    key, title: "", index: 0, start: -1, units: 0, sig: "", handMs: MIN, tpMs: 0, handUnits: 100, tpUnits: 0, first: T0, last: T0, finishedAt: 0, ...over
  });

  await must("a renamed heading keeps its time: found by its first words", () => {
    const today = L.keyedChapters([book[0], { ...book[1], title: "The Old Roads" }, book[2], book[3]], 9000);
    const { map, aliases } = L.resolveChapterKeys([rec("the roads#1", { index: 1, sig: "s-roads" })], today);
    return (map.get("the roads#1") === "the old roads#1" && aliases.length === 1 && aliases[0].to === "the old roads#1") || JSON.stringify([...map]);
  });

  await must("a chapter of the same title inserted above: each keeps its own, by first words", () => {
    const today = L.keyedChapters([book[0], { start: 500, title: "Notes", sig: "s-new" }, ...book.slice(1)], 9000);
    const records = [rec("notes#1", { index: 2, sig: "s-notes1" }), rec("notes#2", { index: 3, sig: "s-notes2" })];
    const { map, aliases } = L.resolveChapterKeys(records, today);
    // Today notes#1 is the new one; the old notes#1 is now notes#2, and the
    // old notes#2 is notes#3.
    return (map.get("notes#1") === "notes#2" && map.get("notes#2") === "notes#3" && aliases.length === 2) || JSON.stringify([...map]);
  });

  await must("…and a key that still exists is taken as it is, never moved by a fingerprint", () => {
    const { map, aliases } = L.resolveChapterKeys([rec("the roads#1", { index: 1, sig: "s-other" })], keyed);
    return (map.get("the roads#1") === "the roads#1" && !aliases.length) || JSON.stringify([...map]);
  });

  await must("the same title, nearest of that name, when the fingerprint changed too", () => {
    const today = L.keyedChapters([book[0], { start: 200, title: "Notes", sig: "zz" }, book[1], { ...book[2], sig: "q1" }, { ...book[3], sig: "q2" }], 9000);
    const { map } = L.resolveChapterKeys([rec("notes#3", { index: 3, sig: "gone" })], today);
    return map.get("notes#3") === "notes#3" || JSON.stringify([...map]);
  });

  await must("renamed AND its opening rewritten: found as the one chapter standing where it stood", () => {
    const today = L.keyedChapters([book[0], { start: 1000, title: "Highways", sig: "rewritten" }, book[2], book[3]], 9000);
    const records = [rec("introduction#1", { index: 0 }), rec("the roads#1", { index: 1, sig: "s-roads" }), rec("notes#1", { index: 2 })];
    const { map } = L.resolveChapterKeys(records, today);
    return map.get("the roads#1") === "highways#1" || JSON.stringify([...map]);
  });

  await must("…but not when two logged chapters wait for one gap: that is left for the reader to move", () => {
    const today = L.keyedChapters([book[0], { start: 1000, title: "Merged", sig: "m" }, book[2], book[3]], 9000);
    const records = [rec("introduction#1", { index: 0 }), rec("a#1", { index: 1 }), rec("b#1", { index: 2 }), rec("notes#1", { index: 3 })];
    const { map } = L.resolveChapterKeys(records, today);
    return (map.get("a#1") === null && map.get("b#1") === null) || JSON.stringify([...map]);
  });

  await must("a chapter that is gone is not guessed: it is listed under earlier headings", () => {
    const today = L.keyedChapters([book[0], book[2], book[3]], 9000);
    const { map } = L.resolveChapterKeys([rec("introduction#1", { index: 0 }), rec("the roads#1", { index: 1, sig: "s-roads" }), rec("notes#1", { index: 2 }), rec("notes#2", { index: 3 })], today);
    const rows = L.chapterRowsFromRecords([rec("the roads#1", { index: 1, title: "The Roads" })], today, map);
    const earlier = rows.filter((r) => !r.current);
    return (map.get("the roads#1") === null && earlier.length === 1 && earlier[0].title === "The Roads") || JSON.stringify([...map]);
  });

  await must("a PDF's outline renamed: each chapter is found by the page it starts on", () => {
    const pdf = L.keyedChapters([{ start: 0, title: "Part I" }, { start: 12, title: "Part II" }, { start: 30, title: "Part III" }], 50);
    const renamed = L.keyedChapters([{ start: 0, title: "One" }, { start: 12, title: "Two" }, { start: 30, title: "Three" }], 50);
    const { map } = L.resolveChapterKeys([rec("part ii#1", { index: 1, start: 12 }), rec("part iii#1", { index: 2, start: 30 })], renamed, "pdf");
    return (map.get("part ii#1") === "two#1" && map.get("part iii#1") === "three#1" && pdf.length === 3) || JSON.stringify([...map]);
  });

  await must("the rows: every chapter in order, time added up across keys that resolve to it, earliest finish", () => {
    const records = [
      rec("the roads#1", { index: 1, handMs: 2 * MIN, finishedAt: T0 + 9 }),
      rec("old roads#1", { index: 1, handMs: MIN, tpMs: MIN, finishedAt: T0 + 5 })
    ];
    const map = new Map([["the roads#1", "the roads#1"], ["old roads#1", "the roads#1"]]);
    const rows = L.chapterRowsFromRecords(records, keyed, map);
    const roads = rows.find((r) => r.key === "the roads#1");
    return (rows.length === 4 && rows.every((r) => r.current) && roads.ms === 3 * MIN && roads.tpMs === MIN && roads.done === T0 + 5) || JSON.stringify(roads);
  });

  await must("the file's pace is every chapter's, by hand and by teleprompter apart", () => {
    const hand = L.paceFromRecords([rec("a", { handMs: 2 * MIN, handUnits: 400 }), rec("b", { handMs: MIN, handUnits: 200 })], "hand");
    const tp = L.paceFromRecords([rec("a")], "teleprompter");
    return (hand.ms === 3 * MIN && hand.units === 600 && tp === null) || JSON.stringify({ hand, tp });
  });

  // ── The old log ───────────────────────────────────────────────────────────

  const oldLog = (deviceId, ms, last, extra = {}) => ({
    v: 1, resetAt: {}, devices: { [deviceId]: "Phone" },
    parts: { notes: { chapters: { "one#1": { title: "One", index: 0, units: 500, dev: { [deviceId]: { ms, tpMs: 0, units: 300, tpUnits: 0, first: last - ms, last, done: 0, ...extra } } } } } }
  });

  await must("the old log becomes rows with ids worked out from what they are: by hand and teleprompter apart", () => {
    const log = oldLog("dev-a", 5 * MIN, T0, { tpMs: 2 * MIN, tpUnits: 100, done: T0 - 5 });
    const a = L.legacyRowsFromLog(log, "d1");
    const b = L.legacyRowsFromLog(JSON.parse(JSON.stringify(log)), "d1");
    const hand = a.find((r) => r.mode === "hand");
    const tp = a.find((r) => r.mode === "teleprompter");
    return (a.length === 2 && a.map((r) => r.id).join() === b.map((r) => r.id).join() && hand.activeMs === 5 * MIN
      && tp.activeMs === 2 * MIN && hand.finishedAt === T0 - 5 && !tp.finishedAt && hand.legacy && hand.legacyKey === "notes|one#1|dev-a"
      && L.legacyRowsFromLog(log, "d2")[0].id !== hand.id) || JSON.stringify(a);
  });

  await must("an entry noted as moved stays out of a merge with an older copy, and a newer one comes back", () => {
    const marker = L.markLegacyMoved(oldLog("dev-a", 5 * MIN, T0), { "notes|one#1|dev-a": T0 });
    const stale = L.mergeReadingLogs(marker, oldLog("dev-a", 5 * MIN, T0));
    const grown = L.mergeReadingLogs(oldLog("dev-a", 7 * MIN, T0 + MIN), marker);
    return (!L.legacyLogHasEntries(marker) && !L.legacyLogHasEntries(stale) && L.legacyLogHasEntries(grown)
      && stale.moved["notes|one#1|dev-a"] === T0) || JSON.stringify({ marker, stale });
  });

  await must("the file's signature moves when entries are taken out, not while reading", () => {
    const log = oldLog("dev-a", 5 * MIN, T0);
    const moved = L.markLegacyMoved(log, { "notes|one#1|dev-a": T0 });
    return (L.readingLogSignature(log) !== L.readingLogSignature(moved) && L.readingLogSignature(moved) === L.readingLogSignature(L.normaliseReadingLog(moved))) || "signature";
  });

  // ════════════════════════════════════════════════════════════════════════
  // The device and the project
  // ════════════════════════════════════════════════════════════════════════

  // An in-memory project: the three tables, their triggers, and the totals view.
  const USER = "user-1";
  const db = { reading_sessions: new Map(), reading_chapter_aliases: new Map(), reading_log_resets: new Map() };
  let tablesMissing = false;
  const calls = [];
  const aliasKey = (r) => `${r.user_id}|${r.deck_id}|${r.part_key}|${r.from_key}`;
  const resetKey = (r) => `${r.user_id}|${r.deck_id}|${r.part_key}`;
  const counted = () => [...db.reading_sessions.values()].map((s) => {
    const alias = db.reading_chapter_aliases.get(`${s.user_id}|${s.deck_id}|${s.part_key}|${s.chapter_key}`);
    return { ...s, chapter_key: alias ? alias.to_key : s.chapter_key };
  }).filter((s) => {
    const reset = db.reading_log_resets.get(`${s.user_id}|${s.deck_id}|${s.part_key}`);
    return !reset || Date.parse(s.ended_at) > Date.parse(reset.reset_at);
  });
  const totals = () => {
    const groups = new Map();
    for (const s of counted()) {
      const key = `${s.deck_id}|${s.part_key}|${s.chapter_key}`;
      const g = groups.get(key) || { deck_id: s.deck_id, part_key: s.part_key, chapter_key: s.chapter_key, hand_ms: 0, tp_ms: 0, hand_units: 0, tp_units: 0, first_at: s.started_at, last_at: s.ended_at, finished_at: null, chapter_title: s.chapter_title, chapter_index: s.chapter_index, chapter_start: s.chapter_start, chapter_units: s.chapter_units, chapter_sig: s.chapter_sig };
      g[s.mode === "hand" ? "hand_ms" : "tp_ms"] += s.active_ms;
      g[s.mode === "hand" ? "hand_units" : "tp_units"] += s.units;
      if (s.started_at < g.first_at) g.first_at = s.started_at;
      if (s.ended_at >= g.last_at) Object.assign(g, { last_at: s.ended_at, chapter_title: s.chapter_title, chapter_index: s.chapter_index, chapter_sig: s.chapter_sig });
      if (s.finished_at && (!g.finished_at || s.finished_at < g.finished_at)) g.finished_at = s.finished_at;
      groups.set(key, g);
    }
    return [...groups.values()];
  };
  const builder = (table) => {
    const q = { table, op: "select", filters: [], payload: null };
    const run = () => {
      calls.push(`${q.op}:${table}`);
      if (tablesMissing) return { data: null, error: { code: "PGRST205", message: `Could not find the table 'public.${table}' in the schema cache` } };
      const match = (r) => q.filters.every(([kind, col, val]) => (kind === "eq" ? r[col] === val : kind === "in" ? val.includes(r[col]) : kind === "lte" ? Date.parse(r[col]) <= Date.parse(val) : true));
      if (q.op === "select") {
        const rows = table === "reading_chapter_totals" ? totals() : [...(db[table]?.values() || [])];
        return { data: rows.filter(match).map((r) => ({ ...r })), error: null };
      }
      if (q.op === "upsert") {
        for (const raw of q.payload) {
          if (table === "reading_sessions") {
            const old = db.reading_sessions.get(raw.id);
            if (old && Date.parse(raw.ended_at) < Date.parse(old.ended_at)) continue;
            const next = { ...raw };
            if (old?.finished_at && (!next.finished_at || next.finished_at > old.finished_at)) next.finished_at = old.finished_at;
            db.reading_sessions.set(raw.id, next);
          } else if (table === "reading_chapter_aliases") {
            const old = db.reading_chapter_aliases.get(aliasKey(raw));
            if (old?.source === "manual" && raw.source === "auto") continue;
            db.reading_chapter_aliases.set(aliasKey(raw), { ...raw });
          } else if (table === "reading_log_resets") {
            const old = db.reading_log_resets.get(resetKey(raw));
            if (old && Date.parse(raw.reset_at) < Date.parse(old.reset_at)) continue;
            db.reading_log_resets.set(resetKey(raw), { ...raw });
          }
        }
        return { data: null, error: null };
      }
      if (q.op === "delete") {
        for (const [key, r] of [...db[table].entries()]) if (match(r)) db[table].delete(key);
        return { data: null, error: null };
      }
      if (q.op === "update") {
        for (const r of db[table].values()) if (match(r)) Object.assign(r, q.payload);
        return { data: null, error: null };
      }
      return { data: null, error: { message: "unknown op" } };
    };
    const chain = {
      select() { q.op = "select"; return chain; },
      upsert(rows) { q.op = "upsert"; q.payload = Array.isArray(rows) ? rows : [rows]; return chain; },
      delete() { q.op = "delete"; return chain; },
      update(values) { q.op = "update"; q.payload = values; return chain; },
      eq(col, val) { q.filters.push(["eq", col, val]); return chain; },
      in(col, val) { q.filters.push(["in", col, val]); return chain; },
      lte(col, val) { q.filters.push(["lte", col, val]); return chain; },
      abortSignal() { return chain; },
      then(resolve, reject) { try { resolve(run()); } catch (error) { reject(error); } }
    };
    return chain;
  };
  const client = { from: (table) => builder(table), auth: { getSession: async () => ({ data: { session: null } }) } };
  clientMod.setSupabaseClient(client);

  // The open file, on whichever device is current. Each device has its own
  // module state, so the outbox and cache are read again on a switch.
  let saves = 0;
  live.setReadingLogSaveHook(() => { saves += 1; });
  const switchTo = (name, deviceId) => {
    live.flushReadingLog();
    onDevice(name);
    current.set("recall_device_id", deviceId);
    live.reloadReadingLogDevice();
  };
  const openFile = (deckId, meta = {}, localDeckId = "loc-1") => {
    state.deckId = deckId;
    state.localDeckId = localDeckId;
    state.folderDeck = null;
    state.meta = meta;
  };
  const reading = (pos, over = {}) => ({ kind: "notes", partKey: "notes", pos, total: 9000, chapter: { chTotal: 4 }, ...over });
  const readFor = (chapter, minutes, startPos, mode = "hand") => {
    for (let i = 0; i < minutes * 6; i += 1) {
      now += 10000;
      live.creditOpenFile(reading(startPos + i * 5), chapter, { ms: 10000, units: 5, mode });
    }
  };
  const part = () => live.openFileLog()?.parts?.notes;
  const total = () => (part()?.records || []).reduce((sum, r) => sum + r.handMs + r.tpMs, 0);

  current.set("recall_device_id", "dev-phone");
  openFile("d1");

  await must("reading grows one stretch, shows at once, and never asks for the file to be saved", () => {
    saves = 0;
    readFor(keyed[1], 3, 1000);
    const outbox = live.readOutbox();
    return (total() === 3 * MIN && outbox.rows.length === 0 && saves === 0) || JSON.stringify({ total: total(), rows: outbox.rows.length, saves });
  });

  await must("the next chapter closes the stretch into a row; two quiet minutes close the next", () => {
    readFor(keyed[2], 1, 4000);
    const afterChapter = live.readOutbox().rows.length;
    now += 3 * MIN;
    live.settleOpenStretch();
    const afterQuiet = live.readOutbox().rows.length;
    return (afterChapter === 1 && afterQuiet === 2 && total() === 4 * MIN) || `${afterChapter} ${afterQuiet} ${total()}`;
  });

  await must("sent, then pulled: the minutes are counted once all the way through", async () => {
    const before = total();
    const outcome = await sync.syncReadingLogWithCloud(USER);
    const sent = live.readOutbox().rows.length;
    return (outcome.state === "synced" && sent === 0 && db.reading_sessions.size === 2 && total() === before) || JSON.stringify({ outcome, sent, size: db.reading_sessions.size, total: total(), before });
  });

  await must("sending the same rows again changes nothing in the project", async () => {
    const rows = [...db.reading_sessions.values()].map((r) => r.id);
    const doc = live.readOutbox();
    // As if the answer to the first send had been lost.
    doc.rows.push(...[...db.reading_sessions.values()].map((r) => ({ id: r.id, deckKey: "d1", partKey: "notes", kind: "notes", mode: r.mode, deviceId: r.device_id, startedAt: Date.parse(r.started_at), endedAt: Date.parse(r.ended_at), localDay: r.local_day, activeMs: r.active_ms, units: r.units, chapterKey: r.chapter_key, chapterTitle: r.chapter_title, chapterIndex: r.chapter_index })));
    await sync.syncReadingLogWithCloud(USER);
    const after = [...db.reading_sessions.values()].map((r) => r.id);
    return (after.length === rows.length && total() === 4 * MIN) || `${after.length} ${total()}`;
  });

  await must("another device's reading is added, nobody's replaced", async () => {
    switchTo("laptop", "dev-laptop");
    openFile("d1");
    readFor(keyed[1], 2, 1500);
    live.flushReadingLog();
    await sync.syncReadingLogWithCloud(USER);
    const laptop = total();
    switchTo("phone", "dev-phone");
    openFile("d1");
    await sync.syncReadingLogWithCloud(USER, { pull: ["d1"] });
    const devicesSeen = new Set([...db.reading_sessions.values()].map((r) => r.device_id));
    return (laptop === 6 * MIN && total() === 6 * MIN && devicesSeen.size === 2) || `${laptop} ${total()} ${[...devicesSeen]}`;
  });

  await must("a renamed heading's time follows it, and the move is written down for everyone", async () => {
    const renamed = L.keyedChapters([book[0], { ...book[1], title: "The Old Roads" }, book[2], book[3]], 9000);
    const records = part().records;
    const { aliases } = L.resolveChapterKeys(records, renamed);
    live.aliasOpenFileChapters("notes", aliases, "auto");
    await sync.syncReadingLogWithCloud(USER);
    const row = L.chapterRowsFromRecords(part().records, renamed).find((r) => r.key === "the old roads#1");
    const stored = db.reading_chapter_aliases.get(`${USER}|d1|notes|the roads#1`);
    return (row.ms === 5 * MIN && stored?.to_key === "the old roads#1" && totals().some((t) => t.chapter_key === "the old roads#1")) || JSON.stringify({ row, stored });
  });

  await must("a move made by hand is never undone by an automatic one, and chains stay one link long", async () => {
    live.aliasOpenFileChapters("notes", [{ from: "the old roads#1", to: "notes#1" }], "manual");
    await sync.syncReadingLogWithCloud(USER);
    live.aliasOpenFileChapters("notes", [{ from: "the old roads#1", to: "introduction#1" }], "auto");
    await sync.syncReadingLogWithCloud(USER);
    const first = db.reading_chapter_aliases.get(`${USER}|d1|notes|the roads#1`);
    const second = db.reading_chapter_aliases.get(`${USER}|d1|notes|the old roads#1`);
    return (first?.to_key === "notes#1" && second?.to_key === "notes#1" && second.source === "manual") || JSON.stringify({ first, second });
  });

  await must("Reset log… clears the part here and in the project, and reading after it counts", async () => {
    now += 5 * MIN;
    live.resetOpenFilePart("notes");
    const here = total();
    await sync.syncReadingLogWithCloud(USER);
    readFor(keyed[0], 1, 10);
    live.flushReadingLog();
    await sync.syncReadingLogWithCloud(USER);
    const left = [...db.reading_sessions.values()].length;
    return (here === 0 && left === 1 && total() === MIN && db.reading_log_resets.size === 1) || JSON.stringify({ here, left, total: total() });
  });

  await must("a late upload from before the reset does not count again", async () => {
    switchTo("laptop", "dev-laptop");
    openFile("d1");
    const late = { ...L.creditStretch(null, ctx({ deckKey: "d1", now: T0 })).open, endedAt: T0 + 1000, deviceId: "dev-laptop" };
    live.readOutbox().rows.push(late);
    await sync.syncReadingLogWithCloud(USER, { pull: ["d1"] });
    const t = total();
    switchTo("phone", "dev-phone");
    openFile("d1");
    return t === MIN || `${t}`;
  });

  await must("the old log in a file: shown at once, sent as rows, then taken out of the file once", async () => {
    const log = oldLog("dev-old", 8 * MIN, T0 - 60 * MIN);
    openFile("d2", { readingLog: log });
    saves = 0;
    const shown = total();
    await sync.syncReadingLogWithCloud(USER);
    const legacy = [...db.reading_sessions.values()].filter((r) => r.legacy && r.deck_id === "d2");
    const stillShown = total();
    return (shown === 8 * MIN && legacy.length === 1 && stillShown === 8 * MIN && !L.legacyLogHasEntries(state.meta.readingLog)
      && state.meta.readingLog.moved["notes|one#1|dev-old"] && saves === 1) || JSON.stringify({ shown, legacy: legacy.length, stillShown, saves, log: state.meta.readingLog });
  });

  await must("…another device moving the same old log writes the same rows, and an older copy cannot shrink them", async () => {
    const before = db.reading_sessions.size;
    switchTo("laptop", "dev-laptop");
    openFile("d2", { readingLog: oldLog("dev-old", 6 * MIN, T0 - 70 * MIN) });
    live.openFileLog();
    await sync.syncReadingLogWithCloud(USER);
    const row = [...db.reading_sessions.values()].find((r) => r.legacy && r.deck_id === "d2");
    switchTo("phone", "dev-phone");
    return (db.reading_sessions.size === before && row.active_ms === 8 * MIN) || `${db.reading_sessions.size} ${before} ${row?.active_ms}`;
  });

  await must("a file read before its first sync: its rows follow it to its cloud id", async () => {
    openFile(null, {}, "loc-9");
    readFor(keyed[0], 1, 10);
    live.flushReadingLog();
    const waiting = live.readOutbox().rows.filter((r) => r.deckKey === "local:loc-9").length;
    await sync.syncReadingLogWithCloud(USER);
    const held = live.readOutbox().rows.length;
    openFile("d9", {}, "loc-9");
    live.openFileLog();
    await sync.syncReadingLogWithCloud(USER);
    const up = [...db.reading_sessions.values()].filter((r) => r.deck_id === "d9").length;
    return (waiting === 1 && held === 1 && up === 1 && total() === MIN) || JSON.stringify({ waiting, held, up, total: total() });
  });

  await must("a restored file's log moves to its new id; a file erased for good takes its log with it", async () => {
    openFile("d10", { readingLogFrom: ["d9"] }, "loc-10");
    live.openFileLog();
    await sync.syncReadingLogWithCloud(USER);
    const moved = [...db.reading_sessions.values()].filter((r) => r.deck_id === "d10").length;
    live.forgetReadingLogOf("d10");
    await sync.syncReadingLogWithCloud(USER);
    const gone = [...db.reading_sessions.values()].filter((r) => r.deck_id === "d10").length;
    return (moved === 1 && gone === 0 && !("readingLogFrom" in state.meta)) || JSON.stringify({ moved, gone, meta: state.meta });
  });

  await must("a project without the tables says so, keeps everything on the device, and does not throw", async () => {
    openFile("d1");
    readFor(keyed[0], 1, 10);
    live.flushReadingLog();
    tablesMissing = true;
    try {
      const outcome = await sync.syncReadingLogWithCloud(USER);
      return (outcome.state === "unavailable" && live.readOutbox().rows.length === 1 && total() === 2 * MIN) || JSON.stringify({ outcome, rows: live.readOutbox().rows.length, total: total() });
    } finally {
      tablesMissing = false;
    }
  });

  await must("signed out or offline, nothing is sent", async () => {
    calls.length = 0;
    const signedOut = await sync.syncReadingLogWithCloud(null);
    navigator.onLine = false;
    const offline = await sync.syncReadingLogWithCloud(USER);
    navigator.onLine = true;
    return (signedOut.state === "signed-out" && offline.state === "offline" && calls.length === 0) || `${signedOut.state} ${offline.state} ${calls.join(",")}`;
  });

  await must("a client that throws is survived, not propagated into the sync", async () => {
    clientMod.setSupabaseClient({ from: () => { throw new Error("this stub refuses every query"); }, auth: client.auth });
    try {
      const outcome = await sync.syncReadingLogWithCloud(USER);
      return (outcome.state === "failed" && live.readOutbox().rows.length === 1) || outcome.state;
    } finally {
      clientMod.setSupabaseClient(client);
    }
  });

  Date.now = realNow;
  console.warn = realWarn;
  console.log("── reading log ──");
  for (const [ok, name, detail] of results) {
    console.log(`  ${ok ? "ok  " : "FAIL"}  ${name}${ok ? "" : " — " + detail}`);
  }
  const noted = warnings.length ? ` · ${warnings.length} expected warning(s)` : "";
  console.log(`\nCHECK: ${results.length} checks · ${failures} failed${noted}`);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
process.exit(failures ? 1 : 0);
