// The Reading log: how long each chapter of the open Notes or PDF took, on
// every device — opened by pressing the progress row at the foot of the page,
// or from ⋯ → Reading log.
//
// What it shows is the file's own log (src/stats/reading-log.js), kept in the
// file and synced with it, so the same sheet on another device shows the same
// minutes. Built on first use, like the page-margins dialog.

import { state } from "../core/state.js?v=__BUILD__";
import { deckPdfById } from "../documents/pdf-multi.js?v=__BUILD__";
import { showConfirmModal, showToast } from "../ui/feedback.js?v=__BUILD__";
import { lockPageScroll, unlockPageScroll } from "../ui/overlays.js?v=__BUILD__";
import { formatDuration } from "./combine.js?v=__BUILD__";
import { chapterAt, chapterRows, filePace, FRONT_MATTER_KEY, resetReadingLog } from "./reading-log.js?v=__BUILD__";
import { onReadingLogChanged, openFileLog, updateOpenFileLog } from "./reading-log-live.js?v=__BUILD__";
import {
  currentReading, formatTimeLeft, keyedReadingChapters, readingTimeLeft, refreshReadingProgressRow, tickReadingProgress
} from "./reading-progress.js?v=__BUILD__";

// The sheet's figures are repainted this often while it is open, so its time
// left keeps step with the row's.
const SHEET_TICK_MS = 1000;

let logSheet = null;
let logSheetTimer = 0;
let stopListening = null;

function escapeText(text) {
  return String(text ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[ch]);
}

function buildReadingLogSheet() {
  const section = document.createElement("section");
  section.className = "confirm-modal reading-log-modal";
  section.id = "readingLogModal";
  section.hidden = true;
  section.setAttribute("role", "dialog");
  section.setAttribute("aria-modal", "true");
  section.setAttribute("aria-labelledby", "readingLogTitle");
  section.innerHTML = `
    <div class="confirm-modal-content reading-log-content">
      <div class="reading-log-head">
        <h3 class="prompt-modal-title" id="readingLogTitle">Reading log</h3>
        <span class="reading-log-part" data-reading-log="part"></span>
      </div>
      <dl class="reading-log-totals" data-reading-log="totals"></dl>
      <ol class="reading-log-rows" data-reading-log="rows"></ol>
      <p class="reading-log-foot">Kept in this file and synced to your devices.</p>
      <div class="sync-modal-actions">
        <button type="button" class="sync-modal-btn" data-reading-log-action="reset">Reset log…</button>
        <button type="button" class="sync-modal-btn is-primary" data-reading-log-action="close">Close</button>
      </div>
    </div>`;
  section.addEventListener("click", (event) => {
    const action = event.target.closest("[data-reading-log-action]")?.dataset.readingLogAction;
    // A press on the dim backdrop closes it, as the other small dialogs do.
    if (action === "close" || event.target === section) closeReadingLog();
    else if (action === "reset") askReset();
  });
  section.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    closeReadingLog();
  });
  document.body.appendChild(section);
  return section;
}

function logPartName(reading) {
  if (reading.kind === "notes") return "Notes";
  const pdfId = reading.partKey.startsWith("doc:") ? reading.partKey.slice(4) : "";
  const name = deckPdfById(state.meta, pdfId)?.name;
  return name ? `PDF · ${name}` : "PDF";
}

function unitsText(kind, units) {
  if (kind === "pdf") {
    const pages = Math.round(units * 10) / 10;
    return `${pages.toLocaleString()} ${pages === 1 ? "page" : "pages"}`;
  }
  const words = Math.round(units);
  return `${words.toLocaleString()} ${words === 1 ? "word" : "words"}`;
}

// "230 words a minute", "14 pages an hour".
function paceText(kind, units, ms) {
  if (!(units > 0) || !(ms > 0)) return "";
  if (kind === "pdf") {
    const perHour = (units / ms) * 3600000;
    return `${perHour >= 10 ? Math.round(perHour) : perHour.toFixed(1)} pages an hour`;
  }
  return `${Math.round((units / ms) * 60000)} words a minute`;
}

function dateText(ms) {
  if (!ms) return "";
  const date = new Date(ms);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(undefined, sameYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" });
}

const BASIS_TEXT = {
  teleprompter: "at the teleprompter's speed",
  file: "at your pace on this file",
  device: "at your reading speed on this device"
};

function paintTotals(reading, log) {
  const hand = filePace(log, reading.partKey, "hand");
  const tp = filePace(log, reading.partKey, "teleprompter");
  const time = readingTimeLeft(reading);
  const done = reading.pct >= 0.995;
  const items = [
    ["Read so far", formatDuration((hand?.ms || 0) + (tp?.ms || 0), { short: true })],
    ["By hand", hand ? `${formatDuration(hand.ms, { short: true })} · ${paceText(reading.kind, hand.units, hand.ms)}` : "—"],
    ["Teleprompter", tp ? `${formatDuration(tp.ms, { short: true })} · ${paceText(reading.kind, tp.units, tp.ms)}` : "—"],
    ["Time left", done ? "Finished" : time ? `${formatTimeLeft(time.leftMs, time.basis)} · ${BASIS_TEXT[time.basis] || ""}` : "—"]
  ];
  const html = items.map(([name, value]) => `<div><dt>${name}</dt><dd>${escapeText(value)}</dd></div>`).join("");
  const totals = logSheet.querySelector("[data-reading-log=\"totals\"]");
  if (totals.innerHTML !== html) totals.innerHTML = html;
}

function rowTitle(row) {
  if (row.key === FRONT_MATTER_KEY) return "Before the first chapter";
  const title = row.title || "Untitled";
  return row.current && row.index >= 0 ? `${row.index + 1}. ${title}` : title;
}

function rowHtml(kind, row, hereKey) {
  const spent = row.ms + row.tpMs;
  const read = row.units + row.tpUnits;
  const facts = [];
  if (spent > 0) {
    facts.push(formatDuration(spent, { short: true }));
    if (row.tpMs > 0 && row.ms > 0) facts.push(`${formatDuration(row.ms, { short: true })} by hand, ${formatDuration(row.tpMs, { short: true })} teleprompter`);
    else if (row.tpMs > 0) facts.push("teleprompter");
    // Read twice, or past its end a little: the whole of it, not "286 of 241".
    if (read > 0) facts.push(read >= row.length * 0.98 ? `all ${unitsText(kind, row.length)}` : `${unitsText(kind, read)} of ${unitsText(kind, row.length)}`);
    const pace = paceText(kind, read, spent);
    if (pace) facts.push(pace);
  } else {
    facts.push(row.length > 0 ? `${unitsText(kind, row.length)} · not read yet` : "not read yet");
  }
  const dates = [];
  if (row.first) dates.push(`Started ${dateText(row.first)}`);
  if (row.done) dates.push(`finished ${dateText(row.done)}`);
  const here = row.key === hereKey;
  const classes = ["reading-log-row", here ? "is-here" : "", row.done ? "is-done" : "", spent > 0 ? "" : "is-unread"].filter(Boolean).join(" ");
  return `<li class="${classes}" data-chapter-key="${escapeText(row.key)}"${here ? " aria-current=\"true\"" : ""}>
      <span class="reading-log-row-title">${escapeText(rowTitle(row))}${row.done ? "<span class=\"reading-log-done\" aria-label=\"finished\"> ✓</span>" : ""}${here ? "<span class=\"reading-log-here\">You're here</span>" : ""}</span>
      <span class="reading-log-row-facts">${escapeText(facts.join(" · "))}</span>
      ${dates.length ? `<span class="reading-log-row-dates">${escapeText(dates.join(", "))}</span>` : ""}
    </li>`;
}

function paintLogRows(reading, log) {
  const keyed = keyedReadingChapters(reading);
  const rows = chapterRows(log, reading.partKey, keyed);
  const here = chapterAt(keyed, reading.pos, reading.total)?.key;
  const current = rows.filter((row) => row.current);
  const earlier = rows.filter((row) => !row.current);
  let html = current.map((row) => rowHtml(reading.kind, row, here)).join("");
  if (!current.length) html = `<li class="reading-log-empty">${reading.kind === "pdf" ? "This PDF has no chapters in its outline" : "This note has no headings"} — its time is logged as one.</li>`;
  if (earlier.length) {
    html += "<li class=\"reading-log-group\">Earlier headings</li>";
    html += earlier.map((row) => rowHtml(reading.kind, row, null)).join("");
  }
  const list = logSheet.querySelector("[data-reading-log=\"rows\"]");
  if (list.dataset.html !== html) {
    list.dataset.html = html;
    list.innerHTML = html;
  }
}

function paintSheet() {
  if (!isReadingLogOpen()) return;
  const reading = currentReading();
  if (!reading) {
    closeReadingLog();
    return;
  }
  const log = openFileLog();
  logSheet.querySelector("[data-reading-log=\"part\"]").textContent = logPartName(reading);
  paintTotals(reading, log);
  paintLogRows(reading, log);
}

function askReset() {
  const reading = currentReading();
  if (!reading) return;
  const partKey = reading.partKey;
  const what = reading.kind === "pdf" ? "this PDF" : "these Notes";
  // The confirm is the app's one shared dialog: this sheet steps aside for it
  // and comes back after.
  closeReadingLog();
  showConfirmModal(
    `Clear the reading log of ${what}, on all your devices? Your place and the time left start again from what you read next.`,
    () => {
      updateOpenFileLog((log) => resetReadingLog(log, partKey));
      refreshReadingProgressRow();
      openReadingLog();
    },
    { confirmLabel: "Reset log", danger: true, onCancel: () => openReadingLog() }
  );
}

export function isReadingLogOpen() {
  return Boolean(logSheet && !logSheet.hidden);
}

export function closeReadingLog() {
  if (!isReadingLogOpen()) return;
  logSheet.hidden = true;
  clearInterval(logSheetTimer);
  logSheetTimer = 0;
  stopListening?.();
  stopListening = null;
  unlockPageScroll();
}

export function openReadingLog() {
  // Measured now, so it opens on the place on screen even before the first
  // heartbeat has run.
  tickReadingProgress(0);
  if (!currentReading()) {
    showToast("Open Notes or a PDF to see its reading log", "error");
    return;
  }
  if (!logSheet) logSheet = buildReadingLogSheet();
  if (!isReadingLogOpen()) {
    logSheet.hidden = false;
    lockPageScroll();
    stopListening = onReadingLogChanged(paintSheet);
    logSheetTimer = setInterval(paintSheet, SHEET_TICK_MS);
  }
  paintSheet();
  const here = logSheet.querySelector(".reading-log-row.is-here");
  here?.scrollIntoView({ block: "center" });
  requestAnimationFrame(() => logSheet.querySelector("[data-reading-log-action=\"close\"]")?.focus());
}
