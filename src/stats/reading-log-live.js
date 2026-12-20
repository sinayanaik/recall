// The reading log on this device (src/stats/reading-log.js): what the progress
// row and the teleprompters credit, and what the Reading log sheet shows.
//
// Reading is kept as rows in the reader's own project (supabase_setup.sql,
// section 4f), not in the file: reading a file never saves it. On the device
// there are three things:
//
//   • the open stretch — the row still growing: this chapter, this mode, now;
//   • the readingLogOutbox — rows closed and not yet sent, plus resets, chapter moves
//     and files forgotten, one localStorage key; src/stats/reading-log-sync.js
//     sends it. A row's id is made when it opens, so sending it twice is
//     sending it once;
//   • the readingLogCache — what the account's rows add up to, per chapter, for the
//     files read lately, pulled from the reading_chapter_totals view. With the
//     rows sent since that pull, and the readingLogOutbox, and the open stretch, it is
//     the whole log, offline as well as on.
//
// A file's old log (meta.readingLog, from before the tables) is shown from the
// file until its rows are up, then taken out of it — only once the rows are
// confirmed sent, so nothing is lost if the device never gets that far.

import { state } from "../core/state.js?v=__BUILD__";
import { deviceId, deviceLabel } from "../sync/device.js?v=__BUILD__";
import {
  aliasedKey, closeStretch, creditStretch, finishStretch, legacyLogHasEntries, legacyRowsFromLog, markLegacyMoved,
  mergeRecordLists, normaliseReadingLog, paceFromRecords, recordsFromRows, stretchExpired
} from "./reading-log.js?v=__BUILD__";
import { statsFileKey } from "./reading-stats-store.js?v=__BUILD__";

export const READING_LOG_OUTBOX_KEY = "recall:reading-log-readingLogOutbox-v1";
export const READING_LOG_CACHE_KEY = "recall:reading-log-readingLogCache-v1";

// The readingLogOutbox keeps at most this many rows (the oldest go first: a device that
// has been offline for months still keeps the most recent reading), and the
// readingLogCache this many files.
export const READING_LOG_OUTBOX_MAX_ROWS = 5000;
export const READING_LOG_CACHE_MAX_FILES = 40;
const READING_LOG_CONFIRMED_MAX = 5000;

// The open stretch is written to the device this often while it grows, and
// straight away when the app is hidden.
const READING_LOG_OPEN_SAVE_MS = 30 * 1000;

// ── Storage ────────────────────────────────────────────────────────────────

function readReadingLogJson(key, fallback) {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || "null");
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function writeReadingLogJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    console.warn("Could not keep the reading log on this device", error);
    return false;
  }
}

export function emptyOutbox() {
  return { v: 1, rows: [], aliases: [], resets: [], forget: [], moves: [], confirmed: {}, open: null };
}

let readingLogOutbox = null;

export function readOutbox() {
  if (readingLogOutbox) return readingLogOutbox;
  const stored = readReadingLogJson(READING_LOG_OUTBOX_KEY, null);
  readingLogOutbox = { ...emptyOutbox(), ...(stored || {}) };
  for (const key of ["rows", "aliases", "resets", "forget", "moves"]) if (!Array.isArray(readingLogOutbox[key])) readingLogOutbox[key] = [];
  if (!readingLogOutbox.confirmed || typeof readingLogOutbox.confirmed !== "object") readingLogOutbox.confirmed = {};
  // A stretch left open when the app last went away is over: it becomes a row.
  if (readingLogOutbox.open) {
    const row = closeStretch(readingLogOutbox.open);
    readingLogOutbox.open = null;
    if (row) readingLogOutbox.rows.push(row);
    writeOutboxNow();
  }
  return readingLogOutbox;
}

let readingLogOutboxTimer = 0;

export function writeOutboxNow() {
  if (readingLogOutboxTimer) clearTimeout(readingLogOutboxTimer);
  readingLogOutboxTimer = 0;
  const doc = readingLogOutbox || emptyOutbox();
  if (doc.rows.length > READING_LOG_OUTBOX_MAX_ROWS) {
    doc.rows.sort((a, b) => (a.endedAt || 0) - (b.endedAt || 0));
    doc.rows.splice(0, doc.rows.length - READING_LOG_OUTBOX_MAX_ROWS);
  }
  const confirmedKeys = Object.keys(doc.confirmed);
  if (confirmedKeys.length > READING_LOG_CONFIRMED_MAX) {
    for (const key of confirmedKeys.slice(0, confirmedKeys.length - READING_LOG_CONFIRMED_MAX)) delete doc.confirmed[key];
  }
  writeReadingLogJson(READING_LOG_OUTBOX_KEY, { ...doc, open: openReadingStretch });
}

function scheduleReadingLogOutboxWrite(soon = false) {
  if (soon) { writeOutboxNow(); return; }
  if (readingLogOutboxTimer) return;
  readingLogOutboxTimer = setTimeout(writeOutboxNow, READING_LOG_OPEN_SAVE_MS);
}

let readingLogCache = null;

export function readCache() {
  if (readingLogCache) return readingLogCache;
  const stored = readReadingLogJson(READING_LOG_CACHE_KEY, null);
  readingLogCache = { v: 1, files: stored?.files && typeof stored.files === "object" ? stored.files : {} };
  return readingLogCache;
}

function writeReadingLogCacheNow() {
  const doc = readCache();
  const keys = Object.keys(doc.files);
  if (keys.length > READING_LOG_CACHE_MAX_FILES) {
    keys.sort((a, b) => (doc.files[a].at || 0) - (doc.files[b].at || 0));
    for (const key of keys.slice(0, keys.length - READING_LOG_CACHE_MAX_FILES)) delete doc.files[key];
  }
  writeReadingLogJson(READING_LOG_CACHE_KEY, doc);
}

function readingLogCacheEntry(deckKey, create = false) {
  const doc = readCache();
  let entry = doc.files[deckKey];
  if (!entry && create) entry = doc.files[deckKey] = { at: 0, pulledAt: 0, parts: {}, sent: [] };
  if (entry) {
    if (!entry.parts || typeof entry.parts !== "object") entry.parts = {};
    if (!Array.isArray(entry.sent)) entry.sent = [];
  }
  return entry || null;
}

// ── Change ─────────────────────────────────────────────────────────────────

let readingLogVersion = 0;
const readingLogChangeListeners = new Set();

export function onReadingLogChanged(fn) {
  if (typeof fn !== "function") return () => {};
  readingLogChangeListeners.add(fn);
  return () => readingLogChangeListeners.delete(fn);
}

function announceReadingLogChange() {
  readingLogVersion += 1;
  for (const listener of readingLogChangeListeners) {
    try { listener(); } catch (error) { console.warn("A reading-log listener failed", error); }
  }
}

// Asks for a (lazy) save of the open file — only ever when its old log has
// been moved out of it. Registered by src/main.js.
let readingLogSaveHook = null;

export function setReadingLogSaveHook(fn) {
  readingLogSaveHook = typeof fn === "function" ? fn : null;
}

// Asks src/stats/reading-log-sync.js to pull a file's log (registered there,
// so this module does not import the sync).
let readingLogPullHook = null;

export function setReadingLogPullHook(fn) {
  readingLogPullHook = typeof fn === "function" ? fn : null;
}

export function requestReadingLogPull(deckKey = openFileKey(), { force = false } = {}) {
  if (deckKey && !deckKey.startsWith("local:")) readingLogPullHook?.(deckKey, { force });
}

// ── The open file ──────────────────────────────────────────────────────────

export function openFileKey() {
  if (state.folderDeck) return "";
  return statsFileKey({ deckId: state.deckId || null, localDeckId: state.localDeckId || null }) || "";
}

let openReadingStretch = null;

// Rows filed under a file's local id before it had a cloud one, moved across.
export function rekeyLocalFile(localId, deckId) {
  if (!localId || !deckId) return false;
  const from = `local:${localId}`;
  const to = String(deckId);
  const doc = readOutbox();
  let moved = false;
  for (const list of [doc.rows, doc.aliases, doc.resets]) {
    for (const item of list) {
      if (item.deckKey === from) { item.deckKey = to; moved = true; }
    }
  }
  if (openReadingStretch?.deckKey === from) { openReadingStretch = { ...openReadingStretch, deckKey: to }; moved = true; }
  const files = readCache().files;
  if (files[from]) {
    const old = files[from];
    delete files[from];
    const entry = readingLogCacheEntry(to, true);
    entry.sent.push(...old.sent.map((row) => ({ ...row, deckKey: to })));
    writeReadingLogCacheNow();
    moved = true;
  }
  if (moved) {
    writeOutboxNow();
    announceReadingLogChange();
  }
  return moved;
}

function legacyRowsOfOpenFile(deckKey) {
  const log = state.meta && typeof state.meta === "object" ? state.meta.readingLog : null;
  if (!legacyLogHasEntries(log)) return [];
  const confirmed = readOutbox().confirmed;
  return legacyRowsFromLog(log, deckKey).filter((row) => (confirmed[row.id] || 0) < row.legacyLast);
}

// The open file's old log, moved: rows not yet sent into the readingLogOutbox, rows
// confirmed sent taken out of the file. Once per copy of the file's log.
let legacyReadingLogSeen = { key: "", log: undefined };

function moveLegacyLog(deckKey) {
  const log = state.meta && typeof state.meta === "object" ? state.meta.readingLog : undefined;
  if (legacyReadingLogSeen.key === deckKey && legacyReadingLogSeen.log === log) return;
  legacyReadingLogSeen = { key: deckKey, log };
  if (!log || typeof log !== "object" || !deckKey || deckKey.startsWith("local:")) return;
  const doc = readOutbox();
  const clean = normaliseReadingLog(log);
  let outboxChanged = false;
  // A reset made under the old log still has to reach the table.
  for (const [partKey, at] of Object.entries(clean.resetAt)) {
    if (!doc.resets.some((reset) => reset.deckKey === deckKey && reset.partKey === partKey && reset.at >= at)) {
      doc.resets.push({ deckKey, partKey, at });
      outboxChanged = true;
    }
  }
  if (!legacyLogHasEntries(clean)) {
    if (outboxChanged) writeOutboxNow();
    return;
  }
  const moved = {};
  const byId = new Map(doc.rows.map((row, index) => [row.id, index]));
  for (const row of legacyRowsFromLog(clean, deckKey)) {
    if ((doc.confirmed[row.id] || 0) >= row.legacyLast) {
      moved[row.legacyKey] = Math.max(moved[row.legacyKey] || 0, row.legacyLast);
      continue;
    }
    const at = byId.get(row.id);
    if (at === undefined) {
      byId.set(row.id, doc.rows.length);
      doc.rows.push(row);
      outboxChanged = true;
    } else if ((doc.rows[at].legacyLast || 0) < row.legacyLast) {
      doc.rows[at] = row;
      outboxChanged = true;
    }
  }
  if (outboxChanged) writeOutboxNow();
  if (Object.keys(moved).length) takeMovedOutOfOpenFile(moved);
}

// Entries confirmed in the table, out of the open file's meta, and the file
// saved once so the copy that syncs no longer carries them.
function takeMovedOutOfOpenFile(moved) {
  const meta = state.meta && typeof state.meta === "object" ? state.meta : null;
  if (!meta?.readingLog) return;
  const next = markLegacyMoved(meta.readingLog, moved);
  state.meta = { ...meta, readingLog: next };
  legacyReadingLogSeen = { key: openFileKey(), log: next };
  readingLogSaveHook?.();
}

// The reading log of a restored file still filed under the id it had before
// it was deleted: moved across once it has an id of its own.
function moveRestoredLog(deckKey) {
  const from = state.meta?.readingLogFrom;
  if (!Array.isArray(from) || !from.length || !deckKey || deckKey.startsWith("local:")) return;
  const doc = readOutbox();
  let changed = false;
  for (const old of from) {
    if (!old || String(old) === deckKey) continue;
    if (!doc.moves.some((move) => move.from === String(old) && move.to === deckKey)) {
      doc.moves.push({ from: String(old), to: deckKey });
      changed = true;
    }
  }
  const meta = { ...state.meta };
  delete meta.readingLogFrom;
  state.meta = meta;
  if (changed) writeOutboxNow();
  readingLogSaveHook?.();
}

let openReadingLogMemo = { key: "", readingLogVersion: -1, meta: undefined, log: null };
let rekeyedReadingLogPair = "";
let pulledForKey = "";

// The open file's log:
//   { deckKey, parts: { [partKey]: { records, aliases, resetAt } } }
// Records are chapters added up (see recordsFromRows), keyed by the chapter
// each answers to through the aliases; resolveChapterKeys then finds them
// among the file's chapters of today.
export function openFileLog() {
  const deckKey = openFileKey();
  if (!deckKey) return null;
  if (state.deckId && state.localDeckId && rekeyedReadingLogPair !== `${state.localDeckId}|${state.deckId}`) {
    rekeyedReadingLogPair = `${state.localDeckId}|${state.deckId}`;
    rekeyLocalFile(state.localDeckId, state.deckId);
  }
  moveLegacyLog(deckKey);
  moveRestoredLog(deckKey);
  // A file just opened: the other devices' reading of it, in the background
  // (at most once a minute — src/stats/reading-log-sync.js).
  if (deckKey !== pulledForKey) {
    pulledForKey = deckKey;
    requestReadingLogPull(deckKey);
  }
  const meta = state.meta?.readingLog;
  if (openReadingLogMemo.key === deckKey && openReadingLogMemo.readingLogVersion === readingLogVersion && openReadingLogMemo.meta === meta && openReadingLogMemo.open === openReadingStretch) {
    return openReadingLogMemo.log;
  }
  const log = buildFileLog(deckKey);
  openReadingLogMemo = { key: deckKey, readingLogVersion, meta, open: openReadingStretch, log };
  return log;
}

function readingLogAliasMapFor(entry, doc, deckKey, partKey) {
  const aliases = { ...(entry?.parts?.[partKey]?.aliases || {}) };
  for (const alias of doc.aliases) {
    if (alias.deckKey !== deckKey || alias.partKey !== partKey) continue;
    const existing = aliases[alias.from];
    if (existing?.source === "manual" && alias.source !== "manual") continue;
    aliases[alias.from] = { to: alias.to, source: alias.source, at: alias.at };
  }
  return aliases;
}

function readingLogPendingAliases(doc, deckKey, partKey) {
  const aliases = {};
  for (const alias of doc.aliases) {
    if (alias.deckKey === deckKey && alias.partKey === partKey) aliases[alias.from] = { to: alias.to, source: alias.source, at: alias.at };
  }
  return aliases;
}

function readingLogResetAtFor(entry, doc, deckKey, partKey) {
  let at = Number(entry?.parts?.[partKey]?.resetAt) || 0;
  for (const reset of doc.resets) if (reset.deckKey === deckKey && reset.partKey === partKey) at = Math.max(at, reset.at || 0);
  return at;
}

export function buildFileLog(deckKey) {
  const doc = readOutbox();
  const entry = readingLogCacheEntry(deckKey);
  const local = [
    ...doc.rows.filter((row) => row.deckKey === deckKey),
    ...(entry?.sent || []),
    ...(openReadingStretch?.deckKey === deckKey ? [closeStretch(openReadingStretch)].filter(Boolean) : []),
    ...(deckKey === openFileKey() ? legacyRowsOfOpenFile(deckKey) : [])
  ];
  const partKeys = new Set([...Object.keys(entry?.parts || {}), ...local.map((row) => row.partKey)]);
  const parts = {};
  for (const partKey of partKeys) {
    const aliases = readingLogAliasMapFor(entry, doc, deckKey, partKey);
    const resetAt = readingLogResetAtFor(entry, doc, deckKey, partKey);
    // What was pulled is already filed under the aliases the project had; only
    // the ones made here since, and not yet sent, still apply to it.
    const pending = readingLogPendingAliases(doc, deckKey, partKey);
    const pulled = (entry?.parts?.[partKey]?.records || [])
      .filter((record) => (record.last || 0) > resetAt)
      .map((record) => ({ ...record, key: aliasedKey(record.key, pending, record.last || 0) }));
    const records = mergeRecordLists(pulled, recordsFromRows(local, { partKey, aliases, resetAt }));
    parts[partKey] = { records, aliases, resetAt };
  }
  return { deckKey, parts };
}

export function openFilePace(partKey, mode = "hand") {
  return paceFromRecords(openFileLog()?.parts?.[partKey]?.records, mode);
}

// ── Writing ────────────────────────────────────────────────────────────────

function queueClosedReadingRows(rows) {
  if (!rows?.length) return;
  readOutbox().rows.push(...rows);
  writeOutboxNow();
}

function readingStretchContext(reading, chapter, extra) {
  return {
    deckKey: openFileKey(),
    partKey: reading.partKey,
    kind: reading.kind,
    chapter,
    chapterCount: reading.chapter?.chTotal || 0,
    pos: reading.pos,
    total: reading.total,
    now: Date.now(),
    deviceId: deviceId(),
    deviceLabel: deviceLabel(),
    ...extra
  };
}

// `ms` of reading, and `units` read, on `chapter` of the part on screen.
export function creditOpenFile(reading, chapter, { ms = 0, units = 0, mode = "hand" } = {}) {
  if (!reading || !openFileKey()) return;
  readOutbox();
  const { open, closed } = creditStretch(openReadingStretch, readingStretchContext(reading, chapter, { ms, units, mode }));
  if (open === openReadingStretch && !closed.length) return;
  openReadingStretch = open;
  queueClosedReadingRows(closed);
  scheduleReadingLogOutboxWrite();
  announceReadingLogChange();
}

// The reader went past the end of `chapter`.
export function finishOpenFileChapter(reading, chapter) {
  if (!reading || !openFileKey()) return;
  readOutbox();
  const { open, closed } = finishStretch(openReadingStretch, readingStretchContext(reading, chapter, {}));
  if (open === openReadingStretch && !closed.length) return;
  openReadingStretch = open;
  queueClosedReadingRows(closed);
  scheduleReadingLogOutboxWrite(true);
  announceReadingLogChange();
}

// The heartbeat, leaving a part, the app going away: a stretch that has gone
// quiet — or any, with `force` — becomes a row.
export function settleOpenStretch({ force = false, now = Date.now() } = {}) {
  if (!openReadingStretch) return false;
  if (!force && !stretchExpired(openReadingStretch, now)) return false;
  readOutbox();
  const row = closeStretch(openReadingStretch);
  openReadingStretch = null;
  if (row) readOutbox().rows.push(row);
  writeOutboxNow();
  announceReadingLogChange();
  return true;
}

// Hidden or leaving: whatever is open is a row, on the device now.
export function flushReadingLog() {
  settleOpenStretch({ force: true });
  writeOutboxNow();
}

// Reset log…: the part's reading so far stops counting, here and — as the
// reset travels — everywhere.
export function resetOpenFilePart(partKey, now = Date.now()) {
  const deckKey = openFileKey();
  if (!deckKey || !partKey) return;
  const doc = readOutbox();
  if (openReadingStretch?.deckKey === deckKey && openReadingStretch.partKey === partKey) openReadingStretch = null;
  doc.rows = doc.rows.filter((row) => !(row.deckKey === deckKey && row.partKey === partKey && (row.endedAt || 0) <= now));
  doc.resets = doc.resets.filter((reset) => !(reset.deckKey === deckKey && reset.partKey === partKey));
  doc.resets.push({ deckKey, partKey, at: now });
  const entry = readingLogCacheEntry(deckKey);
  if (entry) {
    entry.sent = entry.sent.filter((row) => row.partKey !== partKey);
    if (entry.parts[partKey]) entry.parts[partKey] = { ...entry.parts[partKey], records: [], resetAt: now };
    writeReadingLogCacheNow();
  }
  // The old log in the file goes too: its reset stamp travels with the file.
  const meta = state.meta && typeof state.meta === "object" ? state.meta : null;
  if (meta?.readingLog && legacyLogHasEntries(meta.readingLog)) {
    const log = normaliseReadingLog(meta.readingLog);
    log.resetAt[partKey] = Math.max(log.resetAt[partKey] || 0, now);
    state.meta = { ...meta, readingLog: normaliseReadingLog(log) };
    readingLogSaveHook?.();
  }
  writeOutboxNow();
  announceReadingLogChange();
}

// "The chapter logged as `from` is now `to`." Anything that answered to `from`
// answers to `to` from now on, so a chain never grows past one link.
export function aliasOpenFileChapters(partKey, links, source = "auto") {
  const deckKey = openFileKey();
  if (!deckKey || !partKey || !links?.length) return false;
  const log = openFileLog();
  const current = log?.parts?.[partKey]?.aliases || {};
  const doc = readOutbox();
  let changed = false;
  for (const { from, to } of links) {
    if (!from || !to || from === to) continue;
    const existing = current[from];
    if (existing && existing.to === to && (existing.source === source || source === "auto")) continue;
    if (existing?.source === "manual" && source === "auto") continue;
    // A link keeps the time it was made: it speaks for reading up to then.
    const add = (fromKey, toKey, kind, at) => {
      doc.aliases = doc.aliases.filter((alias) => !(alias.deckKey === deckKey && alias.partKey === partKey && alias.from === fromKey));
      doc.aliases.push({ deckKey, partKey, from: fromKey, to: toKey, source: kind, at });
      current[fromKey] = { to: toKey, source: kind, at };
    };
    add(from, to, source, Date.now());
    for (const [other, alias] of Object.entries(current)) {
      if (other !== from && alias.to === from) add(other, to, alias.source, Number(alias.at) || Date.now());
    }
    changed = true;
  }
  if (changed) {
    writeOutboxNow();
    announceReadingLogChange();
  }
  return changed;
}

// A file erased for good: its reading log goes with it, here and in the table.
export function forgetReadingLogOf(deckId) {
  if (!deckId) return;
  const key = String(deckId);
  const doc = readOutbox();
  doc.rows = doc.rows.filter((row) => row.deckKey !== key);
  doc.aliases = doc.aliases.filter((alias) => alias.deckKey !== key);
  doc.resets = doc.resets.filter((reset) => reset.deckKey !== key);
  if (!key.startsWith("local:") && !doc.forget.includes(key)) doc.forget.push(key);
  if (openReadingStretch?.deckKey === key) openReadingStretch = null;
  const files = readCache().files;
  if (files[key]) {
    delete files[key];
    writeReadingLogCacheNow();
  }
  writeOutboxNow();
  announceReadingLogChange();
}

// ── For the sync ───────────────────────────────────────────────────────────

// The rows `ids` were sent: out of the readingLogOutbox, and on top of the readingLogCache until
// the next pull. Old-log rows are noted as confirmed, and taken out of the
// open file if they are its.
export function markRowsSent(ids, now = Date.now()) {
  const doc = readOutbox();
  const sent = new Set(ids);
  const moved = {};
  const kept = [];
  for (const row of doc.rows) {
    if (!sent.has(row.id)) { kept.push(row); continue; }
    if (row.legacy && row.legacyLast) {
      doc.confirmed[row.id] = Math.max(doc.confirmed[row.id] || 0, row.legacyLast);
      if (row.deckKey === openFileKey()) moved[row.legacyKey] = Math.max(moved[row.legacyKey] || 0, row.legacyLast);
    }
    const entry = readingLogCacheEntry(row.deckKey, true);
    entry.sent = entry.sent.filter((other) => other.id !== row.id);
    entry.sent.push({ ...row, sentAt: now });
    entry.at = Math.max(entry.at || 0, now);
  }
  doc.rows = kept;
  writeReadingLogCacheNow();
  writeOutboxNow();
  if (Object.keys(moved).length) takeMovedOutOfOpenFile(moved);
  announceReadingLogChange();
}

export function markAliasesSent(sent) {
  const doc = readOutbox();
  doc.aliases = doc.aliases.filter((alias) => !sent.includes(alias));
  for (const alias of sent) {
    const entry = readingLogCacheEntry(alias.deckKey, true);
    const part = entry.parts[alias.partKey] || (entry.parts[alias.partKey] = { records: [], aliases: {}, resetAt: 0 });
    part.aliases = { ...(part.aliases || {}), [alias.from]: { to: alias.to, source: alias.source, at: alias.at } };
  }
  writeReadingLogCacheNow();
  writeOutboxNow();
}

export function markResetsSent(sent) {
  const doc = readOutbox();
  doc.resets = doc.resets.filter((reset) => !sent.includes(reset));
  for (const reset of sent) {
    const entry = readingLogCacheEntry(reset.deckKey, true);
    const part = entry.parts[reset.partKey] || (entry.parts[reset.partKey] = { records: [], aliases: {}, resetAt: 0 });
    part.resetAt = Math.max(part.resetAt || 0, reset.at);
  }
  writeReadingLogCacheNow();
  writeOutboxNow();
}

export function markForgetSent(deckIds) {
  const doc = readOutbox();
  doc.forget = doc.forget.filter((id) => !deckIds.includes(id));
  writeOutboxNow();
}

export function markMovesSent(moves) {
  const doc = readOutbox();
  doc.moves = doc.moves.filter((move) => !moves.includes(move));
  writeOutboxNow();
}

// What a pull brought down for `deckKey`: { [partKey]: { records, aliases,
// resetAt } }. Rows sent before the pull began are in it now.
export function storePulledLog(deckKey, parts, startedAt) {
  const entry = readingLogCacheEntry(deckKey, true);
  entry.parts = parts || {};
  entry.sent = entry.sent.filter((row) => (row.sentAt || 0) > startedAt);
  entry.at = Date.now();
  entry.pulledAt = startedAt;
  writeReadingLogCacheNow();
  announceReadingLogChange();
}

export function lastPulledAt(deckKey) {
  return readingLogCacheEntry(deckKey)?.pulledAt || 0;
}

// Read the outbox and cache again from storage, next time they are asked for
// — what another tab, or a check standing in for another device, wrote.
export function reloadReadingLogDevice() {
  readingLogOutbox = null;
  readingLogCache = null;
  openReadingStretch = null;
  openReadingLogMemo = { key: "", readingLogVersion: -1, meta: undefined, log: null };
  legacyReadingLogSeen = { key: "", log: undefined };
  rekeyedReadingLogPair = "";
  pulledForKey = "";
  announceReadingLogChange();
}
