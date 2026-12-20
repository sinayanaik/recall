// The open file's reading log (src/stats/reading-log.js): what the progress
// row and the teleprompters credit, and what the Reading log sheet shows.
//
// It lives in the file's own meta — state.meta.readingLog — so it is saved
// and synced with the file, through the same deck save and the same merge
// (mergeDeckMeta, src/sync/document-sync.js) as everything else in there.
//
// Two things keep it from being lost or from costing a phone anything:
//
//   • A copy of this device's newest log is kept here as well, per file, and
//     merged back in on every read. A sync that adopts the cloud's copy of the
//     open file replaces state.meta wholesale, and the minutes credited since
//     the last save would otherwise go with it.
//   • The file is not saved on every heartbeat — a long note is a big write.
//     Only when the log's coarse signature moves (five more minutes of reading,
//     a chapter finished: readingLogSignature) is a lazy save asked for; the
//     save on leaving or hiding the app takes whatever is newer.

import { state } from "../core/state.js?v=__BUILD__";
import { deviceId, deviceLabel } from "../sync/device.js?v=__BUILD__";
import { labelDevice, mergeReadingLogs, normaliseReadingLog, readingLogSignature } from "./reading-log.js?v=__BUILD__";
import { statsFileKey } from "./reading-stats-store.js?v=__BUILD__";

const pendingByFile = new Map();
const PENDING_FILES_MAX = 8;

// Asks for a (lazy) save of the open file. Registered by src/main.js, so this
// module does not import the deck store and the store does not import it.
let saveHook = null;

export function setReadingLogSaveHook(fn) {
  saveHook = typeof fn === "function" ? fn : null;
}

const changeListeners = new Set();

export function onReadingLogChanged(fn) {
  if (typeof fn !== "function") return () => {};
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}

function openFileKey() {
  if (state.folderDeck) return "";
  return statsFileKey({ deckId: state.deckId || null, localDeckId: state.localDeckId || null }) || "";
}

let openLogMemo = { meta: undefined, pending: undefined, log: null };

// The open file's log: its meta's, with this device's newest folded in.
export function openFileLog() {
  const key = openFileKey();
  if (!key) return null;
  const meta = state.meta && typeof state.meta === "object" ? state.meta.readingLog : undefined;
  const pending = pendingByFile.get(key);
  if (openLogMemo.meta === meta && openLogMemo.pending === pending && openLogMemo.key === key) return openLogMemo.log;
  const log = pending ? mergeReadingLogs(meta, pending) : normaliseReadingLog(meta);
  openLogMemo = { key, meta, pending, log };
  return log;
}

// Changes the open file's log through `change(log, deviceId)`, which returns
// the new one.
export function updateOpenFileLog(change) {
  const key = openFileKey();
  if (!key) return null;
  const before = openFileLog();
  const id = deviceId();
  let next = change(before, id);
  if (!next || next === before) return before;
  next = labelDevice(next, id, deviceLabel());
  pendingByFile.set(key, next);
  if (pendingByFile.size > PENDING_FILES_MAX) pendingByFile.delete(pendingByFile.keys().next().value);
  const meta = state.meta && typeof state.meta === "object" ? state.meta : {};
  const signatureBefore = readingLogSignature(meta.readingLog);
  // A new meta object rather than a write into the old one: a copy of the file
  // last saved may hold the same object, and a change written into both would
  // read as no change at all.
  state.meta = { ...meta, readingLog: next };
  if (readingLogSignature(next) !== signatureBefore) saveHook?.();
  for (const listener of changeListeners) {
    try { listener(next); } catch (error) { console.warn("A reading-log listener failed", error); }
  }
  return next;
}
