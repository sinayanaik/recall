// The reading log: how long each chapter of a file's Notes or PDFs took, kept
// in the file itself (meta.readingLog) so it travels to every device with it.
//
// "For a specific book and note I want a detailed analysis stored of how much
// time a chapter took … and this should sync throughout — not a SQL table,
// just inside the note."
//
//   readingLog = {
//     v: 1,
//     resetAt: { [partKey]: ms },          ← "Reset log", as a tombstone
//     devices: { [deviceId]: label },
//     parts: {
//       [partKey]: {                       ← "notes", or "doc:<pdfId>"
//         chapters: {
//           [chKey]: {                     ← "introduction#1": title + which one
//             title, index, units,         ← where it is now and how long
//             dev: { [deviceId]: { ms, tpMs, units, tpUnits, first, last, done } }
//           }
//         }
//       }
//     }
//   }
//
// `ms` is time reading by hand and `tpMs` time with a teleprompter playing;
// `units` and `tpUnits` the words (Notes) or pages (a PDF) actually moved
// through in each. `done` is when the chapter was first finished on that
// device, or 0.
//
// A device only ever writes its OWN entry under `dev`. Two devices reading the
// same book therefore never touch the same value, and a merge is a union: for
// each part, chapter and device, the entry written last (its `last`) is the
// one kept. No clock skew can lose minutes — each entry only grows on the
// device that owns it.
//
// A chapter's key is its title and how many chapters before it share that
// title, not its number: a heading added near the top does not hand every
// chapter after it another chapter's history.
//
// Pure: no DOM, no storage, no imports. tools/reading-log-check.mjs drives it;
// src/stats/reading-log-live.js keeps the open file's.

export const READING_LOG_VERSION = 1;

// The minutes the coarse signature counts in: a deck is saved, and so synced,
// once per this much more reading, not on every heartbeat.
export const READING_LOG_SIGNATURE_MS = 5 * 60 * 1000;

// Before the first heading: the title page, a preface without one.
export const FRONT_MATTER_KEY = "_front#1";

const TITLE_KEY_MAX = 80;

export function emptyReadingLog() {
  return { v: READING_LOG_VERSION, resetAt: {}, devices: {}, parts: {} };
}

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function logNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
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
// made into one this module can trust.
export function normaliseReadingLog(raw) {
  const out = emptyReadingLog();
  if (!isObject(raw)) return out;
  if (isObject(raw.resetAt)) {
    for (const [part, at] of Object.entries(raw.resetAt)) if (logNumber(at)) out.resetAt[part] = logNumber(at);
  }
  if (isObject(raw.devices)) {
    for (const [id, label] of Object.entries(raw.devices)) if (typeof label === "string") out.devices[id] = label.slice(0, 60);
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
            if (clean.last > (out.resetAt[partKey] || 0)) dev[id] = clean;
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

function chapterStamp(chapter) {
  let last = 0;
  for (const entry of Object.values(chapter?.dev || {})) last = Math.max(last, entry.last || 0);
  return last;
}

// Keys of both, in one order whichever side is which: a merge either way
// round is the same log, byte for byte.
function sortedUnion(a, b) {
  return [...new Set([...Object.keys(a || {}), ...Object.keys(b || {})])].sort();
}

// The union of two logs: every device's entry, the later of two copies of the
// same one, nothing a reset on either side has wiped.
export function mergeReadingLogs(a, b) {
  const left = normaliseReadingLog(a);
  const right = normaliseReadingLog(b);
  const out = emptyReadingLog();
  for (const side of [left, right]) {
    for (const [part, at] of Object.entries(side.resetAt)) out.resetAt[part] = Math.max(out.resetAt[part] || 0, at);
    Object.assign(out.devices, side.devices);
  }
  out.devices = Object.fromEntries(Object.entries(out.devices).sort(([p], [q]) => (p < q ? -1 : p > q ? 1 : 0)));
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
        // A finish seen anywhere stays a finish: the earlier of the two.
        if (p && q && (p.done || q.done)) {
          picked = { ...picked, done: Math.min(...[p.done, q.done].filter(Boolean)) };
        }
        if (picked && picked.last > resetAt) dev[id] = { ...picked };
      }
      if (!Object.keys(dev).length) continue;
      // Where the chapter is now: the copy written last knows best.
      const newer = !x ? y : !y ? x : chapterStamp(y) >= chapterStamp(x) ? y : x;
      chapters[chKey] = { title: newer.title, index: newer.index, units: newer.units, dev };
    }
    if (Object.keys(chapters).length) out.parts[partKey] = { chapters };
  }
  return out;
}

// ── Chapters ───────────────────────────────────────────────────────────────

function titleKey(title) {
  const clean = String(title || "").toLowerCase().replace(/\s+/g, " ").trim().slice(0, TITLE_KEY_MAX);
  return clean || "untitled";
}

// The progress row's chapters ([{ start, title }], in order) with a key each,
// and where each ends: `total` is the part's length.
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
      units: Math.max(0, end - chapter.start)
    };
  });
}

// The keyed chapter `pos` is in, or the front matter before the first.
export function chapterAt(keyed, pos, total) {
  if (!keyed?.length) return { key: FRONT_MATTER_KEY, title: "", index: -1, start: 0, end: total, units: total };
  let found = null;
  for (const chapter of keyed) {
    if (chapter.start <= pos + 1e-9) found = chapter;
    else break;
  }
  return found || { key: FRONT_MATTER_KEY, title: "", index: -1, start: 0, end: keyed[0].start, units: keyed[0].start };
}

// ── Writing to it ──────────────────────────────────────────────────────────
//
// Each returns a NEW log, leaving the one given alone: the open file's meta
// is compared with the copy last saved to decide whether anything changed.

function withEntry(log, deviceId, partKey, chapter, now, change) {
  const out = normaliseReadingLog(log);
  if (!deviceId || !partKey || !chapter?.key) return out;
  const part = out.parts[partKey] || (out.parts[partKey] = { chapters: {} });
  const existing = part.chapters[chapter.key];
  const record = existing
    ? { ...existing, dev: { ...existing.dev } }
    : { title: "", index: -1, units: 0, dev: {} };
  record.title = String(chapter.title || "").slice(0, 200);
  record.index = Number.isFinite(chapter.index) ? chapter.index : -1;
  record.units = logNumber(chapter.units);
  const entry = cleanEntry(record.dev[deviceId]);
  if (entry.last <= (out.resetAt[partKey] || 0)) Object.assign(entry, cleanEntry(null));
  if (!entry.first) entry.first = now;
  change(entry);
  entry.last = Math.max(entry.last, now);
  record.dev[deviceId] = entry;
  part.chapters[chapter.key] = record;
  return out;
}

// `ms` of reading on `chapter`, and the `units` moved through in it. `mode`:
// "hand" or "teleprompter".
export function creditChapter(log, deviceId, partKey, chapter, { ms = 0, units = 0, mode = "hand", now = Date.now() } = {}) {
  const time = logNumber(ms);
  const moved = logNumber(units);
  if (!time && !moved) return normaliseReadingLog(log);
  return withEntry(log, deviceId, partKey, chapter, now, (entry) => {
    if (mode === "teleprompter") {
      entry.tpMs += time;
      entry.tpUnits += moved;
    } else {
      entry.ms += time;
      entry.units += moved;
    }
  });
}

// The first time this device saw the reader past the chapter's end.
export function markChapterDone(log, deviceId, partKey, chapter, now = Date.now()) {
  const current = normaliseReadingLog(log).parts[partKey]?.chapters?.[chapter?.key]?.dev?.[deviceId];
  if (current?.done) return normaliseReadingLog(log);
  return withEntry(log, deviceId, partKey, chapter, now, (entry) => {
    if (!entry.done) entry.done = now;
  });
}

export function labelDevice(log, deviceId, label) {
  const out = normaliseReadingLog(log);
  if (deviceId && label && out.devices[deviceId] !== label) out.devices[deviceId] = String(label).slice(0, 60);
  return out;
}

// Wipes one part's log here and, as the stamp travels, everywhere.
export function resetReadingLog(log, partKey, now = Date.now()) {
  const out = normaliseReadingLog(log);
  out.resetAt[partKey] = Math.max(out.resetAt[partKey] || 0, now);
  delete out.parts[partKey];
  return out;
}

// ── Reading from it ────────────────────────────────────────────────────────

// The pace this file has been read at, on every device: by hand ("hand") or
// with a teleprompter ("teleprompter"). Null until something was moved through.
export function filePace(log, partKey, mode = "hand") {
  const part = normaliseReadingLog(log).parts[partKey];
  if (!part) return null;
  let ms = 0;
  let units = 0;
  for (const chapter of Object.values(part.chapters)) {
    for (const entry of Object.values(chapter.dev)) {
      ms += mode === "teleprompter" ? entry.tpMs : entry.ms;
      units += mode === "teleprompter" ? entry.tpUnits : entry.units;
    }
  }
  return units > 0 && ms > 0 ? { ms, units, msPerUnit: ms / units } : null;
}

function summarise(record) {
  const row = { ms: 0, tpMs: 0, units: 0, tpUnits: 0, first: 0, last: 0, done: 0, devices: [] };
  for (const [id, entry] of Object.entries(record?.dev || {})) {
    row.ms += entry.ms;
    row.tpMs += entry.tpMs;
    row.units += entry.units;
    row.tpUnits += entry.tpUnits;
    row.first = row.first ? Math.min(row.first, entry.first || row.first) : entry.first;
    row.last = Math.max(row.last, entry.last);
    if (entry.done) row.done = row.done ? Math.min(row.done, entry.done) : entry.done;
    row.devices.push(id);
  }
  return row;
}

// One row a chapter, in the file's order, every device's time added up — and
// after them, anything logged under a heading the file no longer has.
export function chapterRows(log, partKey, keyed) {
  const part = normaliseReadingLog(log).parts[partKey];
  const chapters = part?.chapters || {};
  const used = new Set();
  const rows = [];
  const front = chapters[FRONT_MATTER_KEY];
  if (front && keyed?.length && keyed[0].start > 0) {
    used.add(FRONT_MATTER_KEY);
    rows.push({ key: FRONT_MATTER_KEY, index: -1, title: "", length: keyed[0].start, current: true, ...summarise(front) });
  }
  for (const chapter of keyed || []) {
    used.add(chapter.key);
    rows.push({ key: chapter.key, index: chapter.index, title: chapter.title, length: chapter.units, current: true, ...summarise(chapters[chapter.key]) });
  }
  const earlier = Object.entries(chapters)
    .filter(([key]) => !used.has(key))
    .map(([key, record]) => ({ key, index: record.index, title: record.title, length: record.units, current: false, ...summarise(record) }))
    .sort((x, y) => x.index - y.index);
  return rows.concat(earlier);
}

// What deckContentMatches compares: every chapter's finish, and its minutes in
// steps of READING_LOG_SIGNATURE_MS — so a file being read is saved, and
// synced, every few minutes rather than on every heartbeat.
export function readingLogSignature(log) {
  if (!isObject(log)) return "";
  const clean = normaliseReadingLog(log);
  const parts = [];
  for (const partKey of Object.keys(clean.parts).sort()) {
    for (const chKey of Object.keys(clean.parts[partKey].chapters).sort()) {
      const dev = clean.parts[partKey].chapters[chKey].dev;
      for (const id of Object.keys(dev).sort()) {
        const entry = dev[id];
        parts.push(`${partKey}|${chKey}|${id}|${entry.done ? 1 : 0}|${Math.floor((entry.ms + entry.tpMs) / READING_LOG_SIGNATURE_MS)}`);
      }
    }
  }
  const resets = Object.keys(clean.resetAt).sort().map((part) => `${part}@${clean.resetAt[part]}`);
  return parts.concat(resets).join(";");
}
