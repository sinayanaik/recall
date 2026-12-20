// The reading log: how long each chapter of a file's Notes or PDFs took, on
// every device, by hand and with the teleprompter.
//
// It is kept as ROWS in the reader's own project (supabase_setup.sql, section
// 4f): one row a stretch of reading on one chapter, in one mode, on one device.
// That is what makes it cheap — reading never re-saves the file — and what
// lets SQL answer questions across files and across days. This module is the
// pure half: how a stretch of reading becomes a row, how rows add up to a
// chapter, and how a chapter logged under an old heading is found again.
//
//   row = {
//     id,                                ← made here, so a retry never counts twice
//     deckKey, partKey, kind, mode,      ← file, "notes" | "doc:<pdfId>", notes|pdf, hand|teleprompter
//     deviceId, deviceLabel,
//     startedAt, endedAt, localDay, tzOffsetMin,
//     activeMs, units,                   ← time, and words or pages read
//     posFrom, posTo, partTotal,         ← WHERE it was read, in words or pages
//     chapterKey, chapterTitle, chapterIndex, chapterCount,
//     chapterStart, chapterUnits, chapterSig,   ← what the chapter was then
//     finishedAt, legacy
//   }
//
// ── Chapters that change ──────────────────────────────────────────────────
//
// Headings are edited. A chapter's key is its title and how many chapters
// before it share that title ("the roads#1"), so adding a chapter above leaves
// every key alone — but renaming one, or inserting a second chapter of the
// same title above it, would hand its history to "Earlier headings" or to the
// wrong chapter. So every row also says where the chapter started and carries
// a fingerprint of its first words (chapterSig, independent of the heading's
// text), and resolveChapterKeys() finds each logged chapter among today's:
//
//   1. the same key, still there;
//   2. in a PDF, the chapter that now holds the page the old one started on —
//      pages never move, whatever the outline says;
//   3. the same first words under a new heading (renamed);
//   4. the same title, the nearest of that name (a duplicate was inserted);
//   5. the one chapter that is now where it was — between the two chapters
//      either side of it, which were found (renamed AND its opening rewritten).
//
// A match that was not exact is written back as an alias (src/stats/
// reading-log-sync.js → reading_chapter_aliases), so every device and the SQL
// views agree from then on. What is still not found is listed under "Earlier
// headings", where the reader can move it by hand — and a move by hand is
// never undone by a match.
//
// ── The log that used to live in the file ──────────────────────────────────
//
// Before the tables, the log was meta.readingLog inside the file: per part,
// chapter and device, running totals. legacyRowsFromLog() turns each of those
// into rows whose ids are worked out from what they are, so two devices moving
// the same file's log, or one moving it twice, write the same rows. Once the
// rows are safely up, the entries are taken out of the file, and a note of
// which ones were moved (`moved`) stays, so a copy of the file that still has
// them — another device, an older build — does not bring them back.
//
// Pure: no DOM, no storage, no imports. tools/reading-log-check.mjs drives it;
// src/stats/reading-log-live.js keeps the open file's.

export const READING_LOG_VERSION = 2;

// Before the first heading: the title page, a preface without one.
export const FRONT_MATTER_KEY = "_front#1";

// A stretch of reading is closed — and becomes a row — when the chapter, the
// mode or the part changes, after this long without reading, or once it holds
// this much time: rows small enough to say when in the day the reading was.
export const SESSION_GAP_MS = 2 * 60 * 1000;
export const SESSION_MAX_MS = 10 * 60 * 1000;

// How many words open a chapter's fingerprint.
export const CHAPTER_SIG_WORDS = 30;
const CHAPTER_SIG_MIN_WORDS = 4;

const TITLE_KEY_MAX = 80;

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function logNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function finiteOr(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

// ── Hashing ────────────────────────────────────────────────────────────────

function fnv1a(text, seed = 0x811c9dc5) {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

// A UUID-shaped id worked out from `parts`: the same parts, the same id, on
// every device. Four 32-bit hashes with different seeds; version nibble 8
// ("custom"), variant 10.
export function hashId(parts) {
  const text = (Array.isArray(parts) ? parts : [parts]).map((part) => String(part ?? "")).join("\u241f");
  const hex = [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b]
    .map((seed) => fnv1a(text, seed).toString(16).padStart(8, "0"))
    .join("");
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function randomSessionId() {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  } catch { /* fall through */ }
  const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${(8 + Math.floor(Math.random() * 4)).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// A chapter's fingerprint: its first words, whatever its heading says. Markdown
// marks and punctuation do not count, so re-formatting the opening does not
// change it. Empty when there are too few words to say anything.
export function chapterSignature(text) {
  const words = String(text || "")
    .toLowerCase()
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, CHAPTER_SIG_WORDS);
  if (words.length < CHAPTER_SIG_MIN_WORDS) return "";
  return fnv1a(words.join(" ")).toString(36);
}

// ── Days ───────────────────────────────────────────────────────────────────

export function localDayOf(at) {
  const date = new Date(at);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

// Minutes east of UTC on that day.
export function tzOffsetOf(at) {
  return -new Date(at).getTimezoneOffset();
}

// ── Chapters ───────────────────────────────────────────────────────────────

function titleKey(title) {
  const clean = String(title || "").toLowerCase().replace(/\s+/g, " ").trim().slice(0, TITLE_KEY_MAX);
  return clean || "untitled";
}

function keyBase(key) {
  const at = String(key || "").lastIndexOf("#");
  return at > 0 ? key.slice(0, at) : String(key || "");
}

// The progress row's chapters ([{ start, title, sig? }], in order) with a key
// each, and where each ends: `total` is the part's length.
export function keyedChapters(chapters, total) {
  const seen = new Map();
  const list = chapters || [];
  return list.map((chapter, index) => {
    const base = titleKey(chapter.title);
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    const end = index + 1 < list.length ? list[index + 1].start : total;
    return {
      key: `${base}#${n}`,
      title: String(chapter.title || ""),
      index,
      start: chapter.start,
      end,
      units: Math.max(0, end - chapter.start),
      sig: String(chapter.sig || "")
    };
  });
}

// The keyed chapter `pos` is in, or the front matter before the first.
export function chapterAt(keyed, pos, total) {
  if (!keyed?.length) return { key: FRONT_MATTER_KEY, title: "", index: -1, start: 0, end: total, units: total, sig: "" };
  let found = null;
  for (const chapter of keyed) {
    if (chapter.start <= pos + 1e-9) found = chapter;
    else break;
  }
  return found || { key: FRONT_MATTER_KEY, title: "", index: -1, start: 0, end: keyed[0].start, units: keyed[0].start, sig: "" };
}

// ── Stretches of reading ───────────────────────────────────────────────────
//
// The open stretch is a row still growing. Each takes it and what just
// happened, and returns the stretch now open and any rows that closed.

function sameStretch(open, ctx) {
  return Boolean(open)
    && open.deckKey === ctx.deckKey
    && open.partKey === ctx.partKey
    && open.chapterKey === ctx.chapter.key
    && open.mode === (ctx.mode === "teleprompter" ? "teleprompter" : "hand")
    && ctx.now - open.endedAt <= SESSION_GAP_MS
    && open.activeMs < SESSION_MAX_MS;
}

function newStretch(ctx) {
  const chapter = ctx.chapter;
  const now = ctx.now;
  const pos = finiteOr(ctx.pos, 0);
  return {
    id: ctx.id || randomSessionId(),
    deckKey: ctx.deckKey,
    partKey: ctx.partKey,
    kind: ctx.kind === "pdf" ? "pdf" : "notes",
    mode: ctx.mode === "teleprompter" ? "teleprompter" : "hand",
    deviceId: String(ctx.deviceId || ""),
    deviceLabel: String(ctx.deviceLabel || "").slice(0, 60),
    startedAt: now,
    endedAt: now,
    localDay: localDayOf(now),
    tzOffsetMin: tzOffsetOf(now),
    activeMs: 0,
    units: 0,
    posFrom: pos,
    posTo: pos,
    partTotal: logNumber(ctx.total),
    chapterKey: chapter.key,
    chapterTitle: String(chapter.title || "").slice(0, 200),
    chapterIndex: Number.isFinite(chapter.index) ? chapter.index : -1,
    chapterCount: Math.max(0, Math.round(finiteOr(ctx.chapterCount, 0))),
    chapterStart: finiteOr(chapter.start, 0),
    chapterUnits: logNumber(chapter.units),
    chapterSig: String(chapter.sig || ""),
    finishedAt: 0,
    legacy: false
  };
}

// A stretch closed: the row to keep, or null when nothing happened in it.
export function closeStretch(open) {
  if (!open) return null;
  if (!(open.activeMs > 0) && !(open.units > 0) && !open.finishedAt) return null;
  return { ...open };
}

// `ms` of reading and `units` moved through on `ctx.chapter`, at `ctx.pos`.
// ctx: { deckKey, partKey, kind, mode, chapter, chapterCount, ms, units, pos,
// total, now, deviceId, deviceLabel, id? }.
export function creditStretch(open, ctx) {
  const ms = logNumber(ctx?.ms);
  const units = logNumber(ctx?.units);
  if (!ctx?.deckKey || !ctx.partKey || !ctx.chapter?.key || (!ms && !units)) return { open, closed: [] };
  const closed = [];
  let current = open;
  if (!sameStretch(current, ctx)) {
    const done = closeStretch(current);
    if (done) closed.push(done);
    current = newStretch(ctx);
  }
  const pos = finiteOr(ctx.pos, current.posTo);
  current = {
    ...current,
    activeMs: current.activeMs + ms,
    units: current.units + units,
    endedAt: Math.max(current.endedAt, ctx.now),
    posFrom: Math.min(current.posFrom, pos),
    posTo: Math.max(current.posTo, pos),
    partTotal: logNumber(ctx.total) || current.partTotal,
    chapterTitle: String(ctx.chapter.title || "").slice(0, 200),
    chapterIndex: Number.isFinite(ctx.chapter.index) ? ctx.chapter.index : current.chapterIndex,
    chapterUnits: logNumber(ctx.chapter.units) || current.chapterUnits,
    chapterSig: String(ctx.chapter.sig || current.chapterSig || "")
  };
  return { open: current, closed };
}

// The reader went past the end of `ctx.chapter`. On the open stretch if it is
// that chapter's, otherwise a row of its own with no time in it.
export function finishStretch(open, ctx) {
  if (!ctx?.deckKey || !ctx.partKey || !ctx.chapter?.key) return { open, closed: [] };
  if (open && open.deckKey === ctx.deckKey && open.partKey === ctx.partKey && open.chapterKey === ctx.chapter.key) {
    return { open: open.finishedAt ? open : { ...open, finishedAt: ctx.now, endedAt: Math.max(open.endedAt, ctx.now) }, closed: [] };
  }
  const row = { ...newStretch({ ...ctx, mode: "hand" }), finishedAt: ctx.now };
  return { open, closed: [row] };
}

// The stretch is still open but has gone quiet, or belongs to another file:
// close it.
export function stretchExpired(open, now) {
  return Boolean(open) && (now - open.endedAt > SESSION_GAP_MS || open.activeMs >= SESSION_MAX_MS);
}

// ── Adding rows up ─────────────────────────────────────────────────────────
//
// A record is one chapter's rows added up:
//   { key, title, index, start, units, sig, handMs, tpMs, handUnits, tpUnits,
//     first, last, finishedAt }
// The title, place and fingerprint are the ones read most recently.

function emptyRecord(key) {
  return { key, title: "", index: -1, start: -1, units: 0, sig: "", handMs: 0, tpMs: 0, handUnits: 0, tpUnits: 0, first: 0, last: 0, finishedAt: 0, legacy: false };
}

function foldRecord(into, from) {
  const newer = from.last >= into.last;
  into.handMs += from.handMs;
  into.tpMs += from.tpMs;
  into.handUnits += from.handUnits;
  into.tpUnits += from.tpUnits;
  into.first = into.first && from.first ? Math.min(into.first, from.first) : (into.first || from.first);
  into.finishedAt = into.finishedAt && from.finishedAt ? Math.min(into.finishedAt, from.finishedAt) : (into.finishedAt || from.finishedAt);
  if (newer || !into.title) {
    into.title = from.title || into.title;
    into.index = from.index;
    if (from.start >= 0) into.start = from.start;
    into.units = from.units || into.units;
    into.sig = from.sig || into.sig;
  } else if (!into.sig && from.sig) {
    into.sig = from.sig;
  }
  into.legacy = into.legacy || Boolean(from.legacy);
  into.last = Math.max(into.last, from.last);
  return into;
}

// The key a logged chapter answers to now: through `aliases`
// ({ from: { to, at } }), following a chain to its end. An alias speaks only
// for reading that ended by the time it was written (`endedAt` <= its `at`):
// once headings have moved, a key can name a different chapter than it did —
// "notes#1" is the new chapter of that title inserted above — and what is
// read under it since is already filed under the right key.
export function aliasedKey(key, aliases, endedAt = 0) {
  let current = key;
  const seen = new Set();
  while (aliases && Object.prototype.hasOwnProperty.call(aliases, current) && !seen.has(current)) {
    seen.add(current);
    const alias = aliases[current];
    const to = typeof alias === "string" ? alias : alias?.to;
    const at = typeof alias === "object" && Number(alias?.at) > 0 ? Number(alias.at) : Infinity;
    if (!to || endedAt > at) break;
    current = to;
  }
  return current;
}

export function recordFromRow(row) {
  const record = emptyRecord(row.chapterKey);
  const tp = row.mode === "teleprompter";
  record.title = row.chapterTitle || "";
  record.index = finiteOr(row.chapterIndex, -1);
  record.start = row.legacy ? -1 : finiteOr(row.chapterStart, -1);
  record.units = logNumber(row.chapterUnits);
  record.sig = row.chapterSig || "";
  record[tp ? "tpMs" : "handMs"] = logNumber(row.activeMs);
  record[tp ? "tpUnits" : "handUnits"] = logNumber(row.units);
  record.first = logNumber(row.startedAt);
  record.last = logNumber(row.endedAt);
  record.finishedAt = logNumber(row.finishedAt);
  record.legacy = Boolean(row.legacy);
  return record;
}

// Rows of one part, as records by the key each answers to now: only the rows
// that ended after the part's last reset, each counted once (by id).
export function recordsFromRows(rows, { partKey, aliases = {}, resetAt = 0 } = {}) {
  const byKey = new Map();
  const seen = new Set();
  for (const row of rows || []) {
    if (!row || (partKey && row.partKey !== partKey)) continue;
    if (row.id && seen.has(row.id)) continue;
    if (row.id) seen.add(row.id);
    if (logNumber(row.endedAt) <= resetAt) continue;
    const record = recordFromRow(row);
    record.key = aliasedKey(row.chapterKey, aliases, logNumber(row.endedAt));
    const into = byKey.get(record.key);
    byKey.set(record.key, into ? foldRecord(into, record) : record);
  }
  return [...byKey.values()];
}

// Lists of records — the account's, pulled down, and this device's not yet
// sent — as one, a chapter a record.
export function mergeRecordLists(...lists) {
  const byKey = new Map();
  for (const list of lists) {
    for (const record of list || []) {
      if (!record?.key) continue;
      const into = byKey.get(record.key);
      byKey.set(record.key, into ? foldRecord(into, { ...record }) : { ...emptyRecord(record.key), ...record });
    }
  }
  return [...byKey.values()];
}

export function paceFromRecords(records, mode = "hand") {
  let ms = 0;
  let units = 0;
  for (const record of records || []) {
    ms += mode === "teleprompter" ? record.tpMs : record.handMs;
    units += mode === "teleprompter" ? record.tpUnits : record.handUnits;
  }
  return units > 0 && ms > 0 ? { ms, units, msPerUnit: ms / units } : null;
}

// ── Finding a chapter again ────────────────────────────────────────────────

function nearestByIndex(candidates, index) {
  let best = null;
  for (const candidate of candidates) {
    if (!best || Math.abs(candidate.index - index) < Math.abs(best.index - index)) best = candidate;
  }
  return best;
}

// Where each logged chapter is among today's `keyed` chapters.
// Returns { map: Map(recordKey → current key, or null), aliases: [{ from, to }] }
// — the aliases being the matches worth writing down (not exact ones).
export function resolveChapterKeys(records, keyed, kind = "notes") {
  const map = new Map();
  const aliases = [];
  const list = keyed || [];
  const byKey = new Map(list.map((chapter) => [chapter.key, chapter]));
  const claimed = new Set();
  const pending = [];
  const firstStart = list.length ? list[0].start : Infinity;

  // A key that is still there is taken as it is — unless its first words are
  // now under ANOTHER chapter and not under this one: a chapter of the same
  // title was inserted above, and "notes#1" names the newcomer now.
  const sigs = new Set(list.map((chapter) => chapter.sig).filter(Boolean));
  for (const record of records || []) {
    const same = byKey.get(record.key);
    const moved = same && record.sig && same.sig && same.sig !== record.sig && sigs.has(record.sig);
    if (record.key === FRONT_MATTER_KEY || (same && !moved)) {
      map.set(record.key, record.key);
      claimed.add(record.key);
    } else {
      pending.push(record);
    }
  }

  const settle = (record, chapterKey) => {
    map.set(record.key, chapterKey);
    claimed.add(chapterKey);
    if (chapterKey !== record.key) aliases.push({ from: record.key, to: chapterKey });
  };

  let unresolved = [];
  for (const record of pending) {
    // A PDF's pages never move: the chapter that now holds the page this one
    // started on is the same reading, whatever the outline calls it.
    if (kind === "pdf" && record.start >= 0 && list.length) {
      if (record.start + 1e-6 < firstStart) { settle(record, FRONT_MATTER_KEY); continue; }
      const home = chapterAt(list, record.start + 1e-6, Infinity);
      if (home?.key && byKey.has(home.key)) { settle(record, home.key); continue; }
    }
    // The same first words under another heading: renamed, or moved along.
    if (record.sig) {
      const same = list.filter((chapter) => chapter.sig && chapter.sig === record.sig);
      const pick = nearestByIndex(same, record.index);
      if (pick) { settle(record, pick.key); continue; }
    }
    // The same title, another of that name: a chapter of the same title was
    // added before it, or one was taken away.
    const base = keyBase(record.key);
    const namesakes = list.filter((chapter) => keyBase(chapter.key) === base);
    const namesake = nearestByIndex(namesakes.filter((chapter) => !claimed.has(chapter.key)), record.index);
    if (namesake) { settle(record, namesake.key); continue; }
    unresolved.push(record);
  }

  // The one chapter now standing where it stood: between the chapters found
  // either side of it there is exactly one, nothing else was found for it, and
  // nothing else logged is waiting for the same gap.
  if (unresolved.length && list.length) {
    const placed = (records || [])
      .filter((record) => map.get(record.key) && map.get(record.key) !== FRONT_MATTER_KEY && record.index >= 0)
      .map((record) => ({ index: record.index, at: byKey.get(map.get(record.key))?.index ?? -1 }))
      .filter((entry) => entry.at >= 0);
    const gapOf = (record) => {
      let before = -1;
      let after = list.length;
      for (const entry of placed) {
        if (entry.index < record.index) before = Math.max(before, entry.at);
        else if (entry.index > record.index) after = Math.min(after, entry.at);
      }
      return { before, after, id: `${before}|${after}` };
    };
    const gaps = new Map(unresolved.filter((record) => record.index >= 0).map((record) => [record, gapOf(record)]));
    const waiting = new Map();
    for (const gap of gaps.values()) waiting.set(gap.id, (waiting.get(gap.id) || 0) + 1);
    unresolved = unresolved.filter((record) => {
      const gap = gaps.get(record);
      if (!gap || waiting.get(gap.id) !== 1) return true;
      const between = list.filter((chapter) => chapter.index > gap.before && chapter.index < gap.after);
      if (between.length !== 1 || claimed.has(between[0].key)) return true;
      settle(record, between[0].key);
      return false;
    });
  }

  for (const record of unresolved) map.set(record.key, null);
  return { map, aliases };
}

// One row a chapter, in the file's order, every device's time added up — and
// after them, anything logged under a heading that could not be found.
//   { key, index, title, length, current, ms, tpMs, units, tpUnits, first,
//     last, done }
export function chapterRowsFromRecords(records, keyed, mapping = null) {
  const resolved = mapping || resolveChapterKeys(records, keyed).map;
  const totals = new Map();
  const earlier = [];
  for (const record of records || []) {
    const to = resolved.get(record.key);
    if (to == null) { earlier.push(record); continue; }
    const into = totals.get(to);
    totals.set(to, into ? foldRecord(into, { ...record }) : { ...emptyRecord(to), ...record, key: to });
  }
  const row = (record) => ({
    ms: record?.handMs || 0,
    tpMs: record?.tpMs || 0,
    units: record?.handUnits || 0,
    tpUnits: record?.tpUnits || 0,
    first: record?.first || 0,
    last: record?.last || 0,
    done: record?.finishedAt || 0
  });
  const rows = [];
  const front = totals.get(FRONT_MATTER_KEY);
  if (front && keyed?.length && keyed[0].start > 0) {
    rows.push({ key: FRONT_MATTER_KEY, index: -1, title: "", length: keyed[0].start, current: true, ...row(front) });
  }
  for (const chapter of keyed || []) {
    rows.push({ key: chapter.key, index: chapter.index, title: chapter.title, length: chapter.units, current: true, ...row(totals.get(chapter.key)) });
  }
  // Front matter in a part that has no chapters now, or none before the
  // first: still reading, so it is listed with the rest rather than lost.
  if (front && !(keyed?.length && keyed[0].start > 0)) earlier.push({ ...front, key: FRONT_MATTER_KEY });
  return rows.concat(earlier
    .sort((x, y) => x.index - y.index)
    .map((record) => ({ key: record.key, index: record.index, title: record.title, length: record.units, current: false, ...row(record) })));
}

// ── The log that used to live in the file (meta.readingLog) ───────────────
//
//   readingLog = {
//     v,
//     resetAt: { [partKey]: ms },
//     devices: { [deviceId]: label },
//     moved:   { ["part|chapter|device"]: last },   ← taken out, up to that `last`
//     parts:   { [partKey]: { chapters: { [chKey]: { title, index, units,
//                dev: { [deviceId]: { ms, tpMs, units, tpUnits, first, last, done } } } } } }
//   }

export function emptyReadingLog() {
  return { v: READING_LOG_VERSION, resetAt: {}, devices: {}, moved: {}, parts: {} };
}

export function legacyEntryKey(partKey, chapterKey, deviceId) {
  return `${partKey}|${chapterKey}|${deviceId}`;
}

function cleanEntry(entry) {
  return {
    ms: logNumber(entry?.ms),
    tpMs: logNumber(entry?.tpMs),
    units: logNumber(entry?.units),
    tpUnits: logNumber(entry?.tpUnits),
    first: logNumber(entry?.first),
    last: logNumber(entry?.last),
    done: logNumber(entry?.done)
  };
}

// A log as it may arrive from anywhere — an older build, a hand-edited backup —
// made into one this module can trust. Entries already moved out are dropped.
export function normaliseReadingLog(raw) {
  const out = emptyReadingLog();
  if (!isObject(raw)) return out;
  if (isObject(raw.resetAt)) {
    for (const [part, at] of Object.entries(raw.resetAt)) if (logNumber(at)) out.resetAt[part] = logNumber(at);
  }
  if (isObject(raw.devices)) {
    for (const [id, label] of Object.entries(raw.devices)) if (typeof label === "string") out.devices[id] = label.slice(0, 60);
  }
  if (isObject(raw.moved)) {
    for (const [key, last] of Object.entries(raw.moved)) if (logNumber(last)) out.moved[key] = logNumber(last);
  }
  if (isObject(raw.parts)) {
    for (const [partKey, part] of Object.entries(raw.parts)) {
      if (!isObject(part?.chapters)) continue;
      const chapters = {};
      for (const [chKey, chapter] of Object.entries(part.chapters)) {
        if (!isObject(chapter)) continue;
        const dev = {};
        if (isObject(chapter.dev)) {
          for (const [id, entry] of Object.entries(chapter.dev)) {
            const clean = cleanEntry(entry);
            if (clean.last <= (out.resetAt[partKey] || 0)) continue;
            if ((out.moved[legacyEntryKey(partKey, chKey, id)] || 0) >= clean.last) continue;
            dev[id] = clean;
          }
        }
        if (!Object.keys(dev).length) continue;
        chapters[chKey] = {
          title: String(chapter.title || "").slice(0, 200),
          index: Number.isFinite(Number(chapter.index)) ? Number(chapter.index) : -1,
          units: logNumber(chapter.units),
          dev
        };
      }
      if (Object.keys(chapters).length) out.parts[partKey] = { chapters };
    }
  }
  return out;
}

function sortedUnion(a, b) {
  return [...new Set([...Object.keys(a || {}), ...Object.keys(b || {})])].sort();
}

function sortedObject(object) {
  return Object.fromEntries(Object.entries(object).sort(([p], [q]) => (p < q ? -1 : p > q ? 1 : 0)));
}

// The union of two copies of a file's log: every device's entry, the later of
// two copies of the same one, nothing a reset or a move on either side took
// out. The same log whichever side is which.
export function mergeReadingLogs(a, b) {
  const left = normaliseReadingLog(a);
  const right = normaliseReadingLog(b);
  const out = emptyReadingLog();
  for (const side of [left, right]) {
    for (const [part, at] of Object.entries(side.resetAt)) out.resetAt[part] = Math.max(out.resetAt[part] || 0, at);
    for (const [key, last] of Object.entries(side.moved)) out.moved[key] = Math.max(out.moved[key] || 0, last);
    Object.assign(out.devices, side.devices);
  }
  out.devices = sortedObject(out.devices);
  out.moved = sortedObject(out.moved);
  out.resetAt = sortedObject(out.resetAt);
  for (const partKey of sortedUnion(left.parts, right.parts)) {
    const resetAt = out.resetAt[partKey] || 0;
    const chapters = {};
    const leftChapters = left.parts[partKey]?.chapters || {};
    const rightChapters = right.parts[partKey]?.chapters || {};
    for (const chKey of sortedUnion(leftChapters, rightChapters)) {
      const x = leftChapters[chKey];
      const y = rightChapters[chKey];
      const dev = {};
      for (const id of sortedUnion(x?.dev, y?.dev)) {
        const p = x?.dev?.[id];
        const q = y?.dev?.[id];
        let picked = p && q ? (q.last > p.last || (q.last === p.last && q.ms + q.tpMs > p.ms + p.tpMs) ? q : p) : (p || q);
        if (p && q && (p.done || q.done)) picked = { ...picked, done: Math.min(...[p.done, q.done].filter(Boolean)) };
        if (!picked || picked.last <= resetAt) continue;
        if ((out.moved[legacyEntryKey(partKey, chKey, id)] || 0) >= picked.last) continue;
        dev[id] = { ...picked };
      }
      if (!Object.keys(dev).length) continue;
      const stamp = (chapter) => Math.max(0, ...Object.values(chapter?.dev || {}).map((entry) => entry.last || 0));
      const newer = !x ? y : !y ? x : stamp(y) >= stamp(x) ? y : x;
      chapters[chKey] = { title: newer.title, index: newer.index, units: newer.units, dev };
    }
    if (Object.keys(chapters).length) out.parts[partKey] = { chapters };
  }
  return out;
}

// Whether there is anything in it still to move.
export function legacyLogHasEntries(log) {
  if (!isObject(log?.parts)) return false;
  return Object.keys(normaliseReadingLog(log).parts).length > 0;
}

function legacyRowId(deckKey, partKey, chapterKey, deviceId, mode) {
  return hashId(["reading-log-v1", deckKey, partKey, chapterKey, deviceId, mode]);
}

// The rows a file's old log becomes: per part, chapter and device, one by
// hand and one with the teleprompter (where there was any). Each carries
// `legacyKey` and `legacyLast`, for marking it moved once it is up.
export function legacyRowsFromLog(log, deckKey) {
  const clean = normaliseReadingLog(log);
  const rows = [];
  if (!deckKey) return rows;
  for (const [partKey, part] of Object.entries(clean.parts)) {
    const kind = partKey.startsWith("doc:") ? "pdf" : "notes";
    for (const [chKey, chapter] of Object.entries(part.chapters)) {
      for (const [deviceId, entry] of Object.entries(chapter.dev)) {
        const hand = entry.ms > 0 || entry.units > 0;
        const tp = entry.tpMs > 0 || entry.tpUnits > 0;
        const modes = [];
        if (hand || (!tp && entry.done)) modes.push("hand");
        if (tp) modes.push("teleprompter");
        modes.forEach((mode, n) => {
          const last = entry.last;
          const first = Math.min(entry.first || last, last);
          rows.push({
            id: legacyRowId(deckKey, partKey, chKey, deviceId, mode),
            deckKey,
            partKey,
            kind,
            mode,
            deviceId,
            deviceLabel: clean.devices[deviceId] || "",
            startedAt: first,
            endedAt: last,
            localDay: localDayOf(last),
            tzOffsetMin: tzOffsetOf(last),
            activeMs: mode === "teleprompter" ? entry.tpMs : entry.ms,
            units: mode === "teleprompter" ? entry.tpUnits : entry.units,
            posFrom: null,
            posTo: null,
            partTotal: 0,
            chapterKey: chKey,
            chapterTitle: chapter.title,
            chapterIndex: chapter.index,
            chapterCount: 0,
            chapterStart: -1,
            chapterUnits: chapter.units,
            chapterSig: "",
            // A finish belongs to the chapter, not to a mode: on the first row.
            finishedAt: n === 0 ? entry.done : 0,
            legacy: true,
            legacyKey: legacyEntryKey(partKey, chKey, deviceId),
            legacyLast: last
          });
        });
      }
    }
  }
  return rows;
}

// The log with the entries in `moved` ({ entryKey: last }) taken out and noted.
export function markLegacyMoved(log, moved) {
  const out = normaliseReadingLog(log);
  for (const [key, last] of Object.entries(moved || {})) {
    if (logNumber(last)) out.moved[key] = Math.max(out.moved[key] || 0, logNumber(last));
  }
  out.moved = sortedObject(out.moved);
  return normaliseReadingLog(out);
}

// What deckContentMatches compares: changes when entries are taken out of the
// file (or turn up in it), never while reading — reading is rows now.
export function readingLogSignature(log) {
  if (!isObject(log)) return "";
  const clean = normaliseReadingLog(log);
  let entries = 0;
  for (const part of Object.values(clean.parts)) {
    for (const chapter of Object.values(part.chapters)) entries += Object.keys(chapter.dev).length;
  }
  const resets = Object.keys(clean.resetAt).sort().map((part) => `${part}@${clean.resetAt[part]}`).join(",");
  return `${entries}|${Object.keys(clean.moved).length}|${resets}`;
}
