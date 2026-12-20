// The reading log between this device and the reader's own project
// (supabase_setup.sql, section 4f).
//
// Up: the outbox of src/stats/reading-log-live.js — rows of reading (upserted
// by their own id, so a retry is harmless), chapters moved, resets, files
// erased, a restored file's log moved to its new id. Down: what one file's
// rows add up to per chapter (the reading_chapter_totals view), its chapter
// aliases and its resets — for the file being read, when it opens, when the
// Reading log sheet opens, and on every sync.
//
// Never throws, and never fails a sync: a project that has not run section 4f
// has no tables, and the log then stays on the device and the sheet says so.

import { verifiedCloudUserId } from "../cloud/auth.js?v=__BUILD__";
import { isMissingRelationError } from "../cloud/deck-list.js?v=__BUILD__";
import { CLOUD_TIMEOUT_MS, abortable, isTransientCloudError, withTimeout } from "../cloud/net.js?v=__BUILD__";
import { isSignedIn, supabaseClient } from "../cloud/supabase-client.js?v=__BUILD__";
import { readLocalDeckIndex } from "../library/local-library.js?v=__BUILD__";
import {
  lastPulledAt, markAliasesSent, markForgetSent, markMovesSent, markResetsSent, markRowsSent, openFileKey, readOutbox,
  rekeyLocalFile, setReadingLogPullHook, storePulledLog
} from "./reading-log-live.js?v=__BUILD__";

export const READING_SESSIONS_TABLE = "reading_sessions";
export const READING_ALIASES_TABLE = "reading_chapter_aliases";
export const READING_RESETS_TABLE = "reading_log_resets";
export const READING_TOTALS_VIEW = "reading_chapter_totals";

// Rows per request; and how soon the same file is pulled again unless asked.
export const READING_LOG_BATCH = 200;
export const READING_LOG_PULL_EVERY_MS = 60 * 1000;

//   synced       the outbox is up and the open file's log is down
//   unavailable  the tables are missing or refused — run section 4f
//   offline      no connection, or it dropped mid-request
//   failed       anything else
//   signed-out   nobody to write the rows as
let readingLogSyncOutcome = { state: "idle", at: 0, detail: "" };
const readingLogOutcomeListeners = new Set();

export function readingLogSyncStatus() {
  return { ...readingLogSyncOutcome };
}

export function onReadingLogSyncStatus(fn) {
  if (typeof fn !== "function") return () => {};
  readingLogOutcomeListeners.add(fn);
  return () => readingLogOutcomeListeners.delete(fn);
}

function settleReadingLogSync(outcome, detail = "") {
  readingLogSyncOutcome = { state: outcome, at: Date.now(), detail };
  for (const listener of readingLogOutcomeListeners) {
    try { listener(readingLogSyncOutcome); } catch (error) { console.warn("A reading-log status listener failed", error); }
  }
  return readingLogSyncOutcome;
}

export function readingLogTablesUnusable(error) {
  if (isMissingRelationError(error)) return true;
  const code = String(error?.code || "");
  if (code === "PGRST205" || code === "42501" || code === "42P01") return true;
  return /schema cache|permission denied|does not exist/i.test(String(error?.message || ""));
}

function readingLogIso(at) {
  return at ? new Date(at).toISOString() : null;
}

function readingLogMs(value) {
  const parsed = Date.parse(value || "");
  return Number.isFinite(parsed) ? parsed : 0;
}

function readingLogNum(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

// A row as the table has it.
export function sessionRecordFor(row, userId) {
  return {
    id: row.id,
    user_id: userId,
    deck_id: row.deckKey,
    part_key: row.partKey,
    part_kind: row.kind === "pdf" ? "pdf" : "notes",
    mode: row.mode === "teleprompter" ? "teleprompter" : "hand",
    device_id: row.deviceId || "unknown",
    device_label: row.deviceLabel || null,
    started_at: readingLogIso(Math.min(row.startedAt || row.endedAt, row.endedAt)),
    ended_at: readingLogIso(row.endedAt),
    local_day: row.localDay,
    tz_offset_min: Math.round(readingLogNum(row.tzOffsetMin)),
    active_ms: Math.max(0, Math.round(readingLogNum(row.activeMs))),
    units: Math.max(0, readingLogNum(row.units)),
    pos_from: row.posFrom == null ? null : readingLogNum(row.posFrom),
    pos_to: row.posTo == null ? null : readingLogNum(row.posTo),
    part_total: row.partTotal ? readingLogNum(row.partTotal) : null,
    chapter_key: row.chapterKey,
    chapter_title: row.chapterTitle || "",
    chapter_index: Math.round(readingLogNum(row.chapterIndex, -1)),
    chapter_count: Math.round(readingLogNum(row.chapterCount)),
    chapter_start: readingLogNum(row.chapterStart, 0),
    chapter_units: Math.max(0, readingLogNum(row.chapterUnits)),
    chapter_sig: row.chapterSig || "",
    finished_at: readingLogIso(row.finishedAt),
    legacy: Boolean(row.legacy)
  };
}

// A reading_chapter_totals row as a record (src/stats/reading-log.js).
export function recordFromTotals(row) {
  return {
    key: row.chapter_key,
    title: row.chapter_title || "",
    index: readingLogNum(row.chapter_index, -1),
    start: readingLogNum(row.chapter_start, -1),
    units: Math.max(0, readingLogNum(row.chapter_units)),
    sig: row.chapter_sig || "",
    handMs: Math.max(0, readingLogNum(row.hand_ms)),
    tpMs: Math.max(0, readingLogNum(row.tp_ms)),
    handUnits: Math.max(0, readingLogNum(row.hand_units)),
    tpUnits: Math.max(0, readingLogNum(row.tp_units)),
    first: readingLogMs(row.first_at),
    last: readingLogMs(row.last_at),
    finishedAt: readingLogMs(row.finished_at)
  };
}

function readingLogQuery(build, label) {
  return withTimeout(abortable((signal) => build().abortSignal(signal)), CLOUD_TIMEOUT_MS, label);
}

async function readingLogData(promise) {
  const { data, error } = await promise;
  if (error) throw error;
  return data;
}

// Files that were given a cloud id while the app was closed.
function rekeyLocalReadingRows() {
  const doc = readOutbox();
  const locals = new Set(doc.rows.map((row) => row.deckKey).filter((key) => String(key).startsWith("local:")));
  if (!locals.size) return;
  let index = [];
  try { index = readLocalDeckIndex() || []; } catch { index = []; }
  for (const entry of index) {
    if (entry?.id && entry.deckId && locals.has(`local:${entry.id}`)) rekeyLocalFile(entry.id, entry.deckId);
  }
}

async function pushReadingLogOutbox(userId) {
  rekeyLocalReadingRows();
  const doc = readOutbox();

  // Files erased for good, first: nothing below should re-create them.
  if (doc.forget.length) {
    const ids = [...doc.forget];
    for (const table of [READING_SESSIONS_TABLE, READING_ALIASES_TABLE, READING_RESETS_TABLE]) {
      await readingLogData(readingLogQuery(() => supabaseClient.from(table).delete().in("deck_id", ids), "forget a file's reading log"));
    }
    markForgetSent(ids);
  }

  // A restored file's log, moved from the id it had before it was deleted.
  if (doc.moves.length) {
    const moves = [...doc.moves];
    for (const move of moves) {
      for (const table of [READING_SESSIONS_TABLE, READING_RESETS_TABLE, READING_ALIASES_TABLE]) {
        const { error } = await readingLogQuery(() => supabaseClient.from(table).update({ deck_id: move.to }).eq("deck_id", move.from), "move a restored file's reading log");
        // A reset or alias the new id already has wins; the rows are what matter.
        if (error && table === READING_SESSIONS_TABLE) throw error;
      }
    }
    markMovesSent(moves);
  }

  // Resets before rows: a row read after the reset readingLogData not be deleted by it.
  const resets = doc.resets.filter((reset) => !String(reset.deckKey).startsWith("local:"));
  if (resets.length) {
    for (const reset of resets) {
      await readingLogData(readingLogQuery(() => supabaseClient.from(READING_RESETS_TABLE).upsert({
        user_id: userId, deck_id: reset.deckKey, part_key: reset.partKey, reset_at: readingLogIso(reset.at)
      }, { onConflict: "user_id,deck_id,part_key" }), "save a reading log reset"));
      // The rows it wiped are not needed any more: the view would not count them.
      await readingLogData(readingLogQuery(() => supabaseClient.from(READING_SESSIONS_TABLE).delete()
        .eq("deck_id", reset.deckKey).eq("part_key", reset.partKey).lte("ended_at", readingLogIso(reset.at)), "clear a reset reading log"));
    }
    markResetsSent(resets);
  }

  const rows = doc.rows.filter((row) => row?.id && !String(row.deckKey).startsWith("local:"));
  for (let i = 0; i < rows.length; i += READING_LOG_BATCH) {
    const batch = rows.slice(i, i + READING_LOG_BATCH);
    await readingLogData(readingLogQuery(() => supabaseClient.from(READING_SESSIONS_TABLE)
      .upsert(batch.map((row) => sessionRecordFor(row, userId)), { onConflict: "id" }), "save reading sessions"));
    markRowsSent(batch.map((row) => row.id));
  }

  const aliases = doc.aliases.filter((alias) => !String(alias.deckKey).startsWith("local:"));
  if (aliases.length) {
    await readingLogData(readingLogQuery(() => supabaseClient.from(READING_ALIASES_TABLE).upsert(aliases.map((alias) => ({
      user_id: userId,
      deck_id: alias.deckKey,
      part_key: alias.partKey,
      from_key: alias.from,
      to_key: alias.to,
      source: alias.source === "manual" ? "manual" : "auto",
      updated_at: readingLogIso(alias.at || Date.now())
    })), { onConflict: "user_id,deck_id,part_key,from_key" }), "save chapter moves"));
    markAliasesSent(aliases);
  }
}

async function pullReadingLogFile(deckKey) {
  const startedAt = Date.now();
  const [totals, aliases, resets] = await Promise.all([
    readingLogData(readingLogQuery(() => supabaseClient.from(READING_TOTALS_VIEW)
      .select("part_key, chapter_key, chapter_title, chapter_index, chapter_start, chapter_units, chapter_sig, hand_ms, tp_ms, hand_units, tp_units, first_at, last_at, finished_at")
      .eq("deck_id", deckKey), "read the reading log")),
    readingLogData(readingLogQuery(() => supabaseClient.from(READING_ALIASES_TABLE).select("part_key, from_key, to_key, source, updated_at").eq("deck_id", deckKey), "read chapter moves")),
    readingLogData(readingLogQuery(() => supabaseClient.from(READING_RESETS_TABLE).select("part_key, reset_at").eq("deck_id", deckKey), "read reading log resets"))
  ]);
  const parts = {};
  const part = (key) => parts[key] || (parts[key] = { records: [], aliases: {}, resetAt: 0 });
  for (const row of totals || []) part(row.part_key).records.push(recordFromTotals(row));
  for (const row of aliases || []) {
    part(row.part_key).aliases[row.from_key] = { to: row.to_key, source: row.source === "manual" ? "manual" : "auto", at: readingLogMs(row.updated_at) };
  }
  for (const row of resets || []) part(row.part_key).resetAt = Math.max(part(row.part_key).resetAt, readingLogMs(row.reset_at));
  storePulledLog(deckKey, parts, startedAt);
}

let readingLogSyncInFlight = null;
let readingLogSyncQueued = null;

// Everything up, then the files in `pull` (and the open one) down.
export function syncReadingLogWithCloud(userId, { pull = [] } = {}) {
  if (readingLogSyncInFlight) {
    // One more pass after this one, for what was asked meanwhile.
    readingLogSyncQueued = { userId, pull: [...new Set([...(readingLogSyncQueued?.pull || []), ...pull])] };
    return readingLogSyncInFlight;
  }
  readingLogSyncInFlight = runReadingLogSync(userId, pull).finally(() => {
    readingLogSyncInFlight = null;
    if (readingLogSyncQueued) {
      const next = readingLogSyncQueued;
      readingLogSyncQueued = null;
      syncReadingLogWithCloud(next.userId, { pull: next.pull }).catch(() => {});
    }
  });
  return readingLogSyncInFlight;
}

async function runReadingLogSync(userId, pull) {
  if (!userId || !supabaseClient) return settleReadingLogSync("signed-out");
  if (typeof navigator !== "undefined" && navigator.onLine === false) return settleReadingLogSync("offline");
  try {
    await pushReadingLogOutbox(userId);
    const open = openFileKey();
    const files = new Set(pull.filter((key) => key && !String(key).startsWith("local:")));
    if (open && !open.startsWith("local:")) files.add(open);
    for (const deckKey of files) await pullReadingLogFile(deckKey);
    return settleReadingLogSync("synced");
  } catch (error) {
    if (readingLogTablesUnusable(error)) return settleReadingLogSync("unavailable", String(error?.message || ""));
    if (isTransientCloudError(error)) return settleReadingLogSync("offline", String(error?.message || ""));
    console.warn("Could not sync the reading log", error);
    return settleReadingLogSync("failed", String(error?.message || ""));
  }
}

// Asked by the open file (src/stats/reading-log-live.js): a file opened, or
// the Reading log sheet. At most once a minute per file unless forced.
function pullReadingLogSoon(deckKey, { force = false } = {}) {
  if (!supabaseClient || !isSignedIn) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  if (!force && Date.now() - lastPulledAt(deckKey) < READING_LOG_PULL_EVERY_MS) return;
  verifiedCloudUserId()
    .then((userId) => (userId ? syncReadingLogWithCloud(userId, { pull: [deckKey] }) : null))
    .catch((error) => console.warn("Could not read the reading log", error));
}

// The app going to the background: one best-effort push, at most every two
// minutes, so a phone put down mid-chapter has its minutes on the desk's
// screen before the next timed sync. What does not finish stays in the outbox.
export const READING_LOG_BACKGROUND_PUSH_MS = 2 * 60 * 1000;
let lastReadingLogBackgroundPushAt = 0;

export function pushReadingLogInBackground() {
  if (!supabaseClient || !isSignedIn) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  const doc = readOutbox();
  if (!doc.rows.length && !doc.aliases.length && !doc.resets.length && !doc.forget.length && !doc.moves.length) return;
  const now = Date.now();
  if (now - lastReadingLogBackgroundPushAt < READING_LOG_BACKGROUND_PUSH_MS) return;
  lastReadingLogBackgroundPushAt = now;
  verifiedCloudUserId()
    .then((userId) => (userId ? syncReadingLogWithCloud(userId) : null))
    .catch((error) => console.warn("Could not send the reading log", error));
}

export function initReadingLogSync() {
  setReadingLogPullHook(pullReadingLogSoon);
}
