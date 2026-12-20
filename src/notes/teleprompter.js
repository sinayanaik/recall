// The teleprompter: Notes that scroll by themselves, at a speed the reader
// sets, under a band that marks the line to read.
//
// "Reading articles in the notes I have imported, it is very hard to scroll" —
// so the text comes to the reader instead. Touching it stops it at once — the
// teleprompter stays, band and all, and only the scrolling stops — and the text
// works exactly as in Notes: long-press to select, highlight, open a
// highlight's menu, make a card. ▶ Resume (or Space) carries on from wherever
// the text is by then; a setting can make it carry on by itself once the
// reader has been still for a few seconds.
//
// ── What a session changes, and gives back ─────────────────────────────────
//
//   • The type. Size, spacing, width and font are written INLINE on #notesView
//     as the same four --notes-* variables the Style panel writes on :root, so
//     a style change made while it runs cannot undo them and leaving takes
//     nothing but removing them. They stay while paused, by the reader's
//     choice: words that jump under a finger reaching for them cannot be
//     selected. So do the band and the dimming, which step back only while a
//     selection or a highlight's menu is up (the bar's `tucked`).
//   • Paging. A columned note has nowhere to scroll down to, so paged mode is
//     suspended (setNotesPagedSuspended) and comes back on leaving, turned to
//     the page holding the line the reader was on.
//   • Focus mode, if the setting asks and it was not on already.
//   • A lead-in and a run-out (::before and ::after, styles/83-teleprompter.css)
//     so the first line can start in the band and the last can reach it.
//
// Every one of those moves the text, and each is applied holding the reader's
// line where it is: a block and how far down it, measured before and put back
// after (keepLineAt).
//
// ── The loop ───────────────────────────────────────────────────────────────
//
// The shape of touch-selection's edge scroll (startEdgeScroll): one frame, one
// scrollTop write, each announced with markProgrammaticNotesScroll, and the
// main scroll listener on #notesView (src/main.js) leaves its per-frame
// measuring to this loop's watch while it runs. The position is a float kept
// here, because at 12px a second a frame moves a fifth of a pixel. Anything
// else that moves the scroller — scroll anchoring as blocks above lay out, a
// repaint, a rotation's hold — is followed rather than fought: a scrollTop that
// is not the one this wrote last is where the loop carries on from.
//
// ── Moving it a device pixel at a time ────────────────────────────────────
//
// "Severe shaking … the flow of texts are not smooth", on phones, tablets and
// desktops alike. The text is written where it should be to the DEVICE pixel,
// and only when that pixel changes (placeText). A real screen's scrollTop
// holds device pixels — Chrome on a 2.625× phone keeps 11.047, on a 1.5×
// laptop 11.333 — so on most screens that one write is the whole story, and
// the text moves one device pixel at a time, evenly.
//
// It used to be whole CSS pixels to scrollTop and the part of one as a
// transform, applied only when scrollTop read back exactly the whole number
// written. On a screen whose scrollTop holds device pixels it seldom does: the
// transform came and went from one frame to the next — the text stepping back
// and forth by up to a pixel, many times a second — and on a 2.625× phone the
// text stood still for two frames and jumped three device pixels on the
// third. Only an engine that rounds scrollTop to whole CSS pixels (the
// emulated screens the checks run on) still gets the transform, and only at a
// whole-number ratio where it lands on device pixels; WebKit, which scrolls an
// overflow box on another thread from the one that moves a layer, gets whole
// pixels rather than two moves that can reach the screen a frame apart.
//
// Speed is in words a minute, which is how reading speed is measured everywhere
// else in the app (src/stats/reading-speed.js), and the default IS the reader's
// measured speed once there is one. It is turned into ONE steady speed on the
// screen — so many lines a minute — from the words a PARAGRAPH of the note
// packs: a prior from the type alone, refined by the note's own paragraphs as
// they come on screen (see "The speed: the words a paragraph packs"). The same
// words a minute and the same type give the same speed wherever the reader
// starts, twice the words a minute twice the speed, and the words a minute set
// are the words a minute read in the note's prose.
//
// "The speed is not uniform … though I have saved the same speed, it goes slow
// sometimes and very fast sometimes": it used to follow the density AT THE
// BAND, so a list, a heading, a short line or a picture raced past and a dense
// paragraph crawled. Then it followed the density of everything on the screen
// it started on and everything that passed after, which a list or a heading
// at the start set two or three times too fast. Now lists, headings, code and
// pictures pass at the pace of the prose. A long frame on a slow phone moves
// the text by little more than an ordinary frame's worth — never a jump — and
// the word clock makes up the rest gently (src/notes/teleprompter-pace.js).
// The time left is read off how fast the reading has really gone
// (src/notes/teleprompter-eta.js).
//
// ── Interrupting it ────────────────────────────────────────────────────────
//
// A press, a touch or a wheel anywhere but its own controls stops it IN THE
// SAME TICK, from capture-phase listeners on the document. That is not a nicety.
// src/notes/touch-selection.js cancels a long-press if the content under the
// finger moves more than 10px while it waits 240ms to decide, so a teleprompter
// that eased to a stop over a quarter of a second would turn every first
// long-press into a scroll — "I have to press again and again".

import { el, isDisplayed } from "../core/dom.js?v=__BUILD__";
import { notesAutoScrolling, readerTouchDown, setNotesAutoScrolling, touchGestureHoldsSurface } from "../core/gesture.js?v=__BUILD__";
import {
  NOTES_CHUNK_CLASS, NOTES_CHUNK_PENDING_CLASS, buildNotesLazySpanAhead, notesLazyPlan, withChunkRendered
} from "../render/block-cache.js?v=__BUILD__";
import {
  creditTeleprompterReading, lastExactNotesReading, liveNotesWordsLeft, noteNotesScroll, readingRowShowsTimeLeft,
  readingTimeLeft, refreshReadingProgressRow, setTeleprompterTimeLeftProvider
} from "../stats/reading-progress.js?v=__BUILD__";
import { readSpeedModel, speedFor, speedMeasured } from "../stats/reading-speed.js?v=__BUILD__";
import { isAdjustHandlesOpen } from "../ui/adjust-handles.js?v=__BUILD__";
import { isFocusModeActive, setFocusMode } from "../ui/chrome.js?v=__BUILD__";
import { anyModalOpen } from "../ui/overlays.js?v=__BUILD__";
import {
  WHEEL_LINES, glideScrollTo, isNotchedWheel, lineMiddlesBetween, pendingGlidePx, stopGlide, wheelNotches
} from "./band-steps.js?v=__BUILD__";
import { isHighlightNoteEditorOpen } from "./highlight-note-editor.js?v=__BUILD__";
import { isMarkMenuOpen } from "./mark-menu.js?v=__BUILD__";
import { isNotesHeadMoreOpen } from "./notes-head-overflow.js?v=__BUILD__";
import { isNotesEditing, markProgrammaticNotesScroll, onDeckSwap } from "./notes-view.js?v=__BUILD__";
import {
  firstVisibleNotesBlock, isNotesPaged, notesSelectionHoldsText, revealInPagedNotes, setNotesPagedSuspended
} from "./paged-view.js?v=__BUILD__";
import { flushReadingPositionSave } from "./reading-position.js?v=__BUILD__";
import {
  captureCurrentReadingAnchor, currentDeckKey, currentReadingAnchor, currentReadingAnchorDeckKey, deferNotesResume,
  isReflowHolding, isResumeLanding, notesBlockAtReadingLineGeometric, notesReadingLineOffset, scheduleReadingAnchorCapture
} from "./scroll-anchor.js?v=__BUILD__";
import { isSelectionAdjusting, selectionGestureIsLive } from "./selection.js?v=__BUILD__";
import {
  TELEPROMPTER_FONTS, TELEPROMPTER_RANGES, TELEPROMPTER_RESUME_AFTER, TELEPROMPTER_SCROLLS,
  closeTeleprompterSheet, ensureTeleprompterPanel, isTeleprompterSheetOpen, paintTeleprompterPanel,
  placeTeleprompterBand, removeTeleprompterPanel, teleprompterPanelContains, toggleTeleprompterSheet, wakeTeleprompterBar
} from "./teleprompter-panel.js?v=__BUILD__";
import {
  FRAME_COUNT_MAX_S, easePace, frameMoveSeconds, measuredClockWpm, newFrameCadence, newWordClock, paceFactor,
  rebaseWordClock, wordsDone, wordsDueFor
} from "./teleprompter-pace.js?v=__BUILD__";
import {
  formatClock, newPaceHistory, newPaceSegment, paceFit, newShownTimeLeft, recordPace, resetPaceHistory, resetShownTimeLeft,
  stepShownTimeLeft, targetTimeLeftMs
} from "./teleprompter-eta.js?v=__BUILD__";
import { touchSelectionRange } from "./touch-selection.js?v=__BUILD__";
import { isNotesShown } from "../ui/split-parts.js?v=__BUILD__";

// ── Settings ────────────────────────────────────────────────────────────────
//
// Per device, like the progress row: a phone held at arm's length and a desktop
// monitor want different sizes and different speeds. In a library backup
// (src/backup/archive-format.js), never in a share.
export const TELEPROMPTER_SETTINGS_KEY = "recall:teleprompter-v1";

// wpm and fontSize 0 mean "not chosen yet": the speed is then the reader's
// measured one, and the size a quarter up on whatever Notes is set to — so both
// keep following those until the reader picks a number of their own.
const TELEPROMPTER_DEFAULTS = {
  wpm: 0,
  fontSize: 0,
  lineHeight: 1.7,
  width: 100,
  font: "notes",
  bandPos: 35,
  bandSize: 2,
  dim: 45,
  band: true,
  countdown: 3,
  autoResume: 0,
  resumeAfter: "touch",
  rewind: 0,
  speedStep: 10,
  sizeStep: 2,
  lineStep: 2,
  focus: true,
  wake: true,
  scroll: "auto"
};

const TELEPROMPTER_FALLBACK_WPM = 200;

const TELEPROMPTER_FONT_STACKS = {
  serif: 'Georgia, "Iowan Old Style", "Palatino Linotype", "Times New Roman", serif',
  sans: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  mono: 'ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace'
};

// The four variables the Style panel writes on :root, overridden on the note.
const TELEPROMPTER_TYPE_VARS = ["--notes-font-size", "--notes-line-height", "--notes-max-width", "--notes-font-family"];

// How long the text takes to come up to speed, and to stop when ❚❚ is pressed.
// A press on the text stops it at once instead — see the header.
const RAMP_IN_S = 0.5;
const RAMP_OUT_S = 0.25;

const DENSITY_MS = 750;
const WATCH_MS = 250;

let settingsCache = null;

// Any value inside the setting's floor and ceiling — not the slider's range,
// which is only the comfortable part of it (see TELEPROMPTER_RANGES). The PDF's
// teleprompter (src/documents/pdf-teleprompter.js) keeps its numbers the same way.
export function clampToRange(key, value) {
  const range = TELEPROMPTER_RANGES[key];
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  const scale = 10 ** range.decimals;
  return Math.round(Math.min(range.ceiling, Math.max(range.floor, number)) * scale) / scale;
}

function normaliseTeleprompterSettings(raw) {
  const input = raw && typeof raw === "object" ? raw : {};
  const out = { ...TELEPROMPTER_DEFAULTS };
  Object.keys(TELEPROMPTER_RANGES).forEach((key) => {
    if (!(key in input)) return;
    // The two that may be 0 for "follow the default".
    if ((key === "wpm" || key === "fontSize") && Number(input[key]) === 0) return;
    const value = clampToRange(key, input[key]);
    if (value !== null) out[key] = value;
  });
  if (TELEPROMPTER_FONTS.some(([value]) => value === input.font)) out.font = input.font;
  if (TELEPROMPTER_RESUME_AFTER.some(([value]) => value === input.resumeAfter)) out.resumeAfter = input.resumeAfter;
  if (TELEPROMPTER_SCROLLS.some(([value]) => value === input.scroll)) out.scroll = input.scroll;
  ["band", "focus", "wake"].forEach((key) => {
    if (typeof input[key] === "boolean") out[key] = input[key];
  });
  return out;
}

export function readTeleprompterSettings() {
  if (!settingsCache) {
    let raw = null;
    try { raw = JSON.parse(localStorage.getItem(TELEPROMPTER_SETTINGS_KEY) || "null"); } catch { raw = null; }
    settingsCache = normaliseTeleprompterSettings(raw);
  }
  return { ...settingsCache };
}

function writeTeleprompterSettings(next) {
  settingsCache = normaliseTeleprompterSettings(next);
  try { localStorage.setItem(TELEPROMPTER_SETTINGS_KEY, JSON.stringify(settingsCache)); } catch { /* this session only */ }
  return { ...settingsCache };
}

// The reader's own measured speed, rounded to the slider's step — or null
// until this device has watched them read long enough to trust it. Words a
// minute are measured on notes only (a PDF's speed is kept in pages), so the
// PDF's teleprompter starts from this too.
export function measuredTeleprompterWpm() {
  const model = readSpeedModel();
  if (!speedMeasured(model, "notes")) return null;
  const msPerWord = speedFor(model, "notes");
  if (!(msPerWord > 0)) return null;
  return clampToRange("wpm", Math.round(60000 / msPerWord / 10) * 10);
}

// ── The session ─────────────────────────────────────────────────────────────

// null when there is none. Phases: "countdown" → "playing" ⇄ "paused", and
// "ended" at the foot of the note; or "manual" for as long as the reader has
// chosen to scroll by hand — the band, the dimming and the type, and no loop.
let teleprompterSession = null;

// The ⋯ row and the rail's copy of it are painted from here; the rail is told
// through a hook because it imports this module (src/main.js registers it).
let teleprompterChangedHook = null;

export function setTeleprompterChangedHook(fn) {
  teleprompterChangedHook = typeof fn === "function" ? fn : null;
}

export function teleprompterActive() {
  return Boolean(teleprompterSession);
}

// On screen as well as open. A session survives a trip to Cards or Home —
// paused, so the reader comes back to their line and ▶ — and Escape or Back
// pressed over Cards must not be spent leaving something nobody can see.
export function teleprompterOnScreen() {
  return Boolean(teleprompterSession) && isNotesShown() && isDisplayed(el.notesView);
}

// For tools/teleprompter-check.mjs, and for nothing that changes behaviour.
export function teleprompterSnapshot() {
  if (!teleprompterSession) return null;
  return {
    phase: teleprompterSession.phase,
    wpm: teleprompterSession.wpm,
    fontSize: teleprompterSession.fontSize,
    pauseReason: teleprompterSession.pauseReason,
    rewinding: Boolean(teleprompterSession.rewinding),
    pxPerSecond: teleprompterPxPerSecond(),
    wordsPerPx: teleprompterSession.wordsPerPx,
    proseWordsPerPx: proseWordsPerPx(),
    typeWordsPerPx: teleprompterSession.prose?.prior || 0,
    proseSampled: teleprompterSession.prose ? { words: teleprompterSession.prose.words, px: teleprompterSession.prose.px } : null,
    densityAtBand: teleprompterSession.densityTarget,
    playSeconds: teleprompterSession.playS,
    realPace: paceFit(teleprompterSession.paceHistory),
    modelLeftMs: teleprompterSession.wpm ? modelTimeLeftMs() : null,
    pace: paceFactor(teleprompterSession.clock, teleprompterSession.wpm),
    wordsDue: teleprompterSession.clock.due,
    wordsDone: teleprompterSession.clock.done,
    measuredWpm: measuredClockWpm(teleprompterSession.clock),
    subPixel: teleprompterSession.subPixel,
    subPixelDropped: teleprompterSession.subPixelDropped,
    fraction: teleprompterSession.fraction,
    wordsPerMarkdownWord: teleprompterSession.lambda,
    lambdaGuess: teleprompterSession.lambdaGuess,
    leftMs: teleprompterTimeLeftMs(),
    settings: { ...teleprompterSession.settings }
  };
}

// One MediaQueryList for the session's life rather than a new one per frame:
// `.matches` stays live on the object.
let reducedMotionQuery = null;

function reducedMotion() {
  if (!reducedMotionQuery && typeof matchMedia === "function") reducedMotionQuery = matchMedia("(prefers-reduced-motion: reduce)");
  return Boolean(reducedMotionQuery?.matches);
}

// ── Where the reader has got to, written down now ───────────────────────────
//
// Every frame of the teleprompter is the app's own scroll, so the scroll
// listener in main.js saves nothing while it plays. scheduleReadingAnchorCapture
// alone was not enough to make up for that: it waits 150ms and an idle
// callback, and by then a press on Home, My Files or another tab has hidden
// the note — the capture finds nothing on screen and gives up, and twenty
// minutes of reading reopen where the session began. So the place is taken
// synchronously, in the press that pauses, while the note is still displayed;
// `flush` also writes it straight to the store, for the moments the app may
// not get another chance (backgrounded, leaving).
const PLAY_CAPTURE_MS = 5000;

function saveTeleprompterPlace({ flush = false } = {}) {
  if (!teleprompterSession || !isNotesShown() || !isDisplayed(el.notesView)) return;
  if (currentDeckKey() !== teleprompterSession.deckKey) return;
  captureCurrentReadingAnchor(teleprompterSession.deckKey);
  teleprompterSession.capturedAt = performance.now();
  if (flush) flushReadingPositionSave();
}

// The every-few-seconds copy taken while it plays, which nothing is waiting
// on: a capture is a hit-test, a Range.toString and a snippet search (see
// READING_ANCHOR_IDLE_MS in src/notes/scroll-anchor.js), and taken inside the
// watch it was a dropped frame every five seconds. In the browser's idle time
// between frames instead. The captures that matter — the press that pauses,
// the app going away, the end — stay synchronous.
function savePlaceWhenIdle() {
  const owner = teleprompterSession;
  if (!owner || owner.idleSave) return;
  owner.capturedAt = performance.now();
  owner.idleSave = true;
  const run = () => {
    owner.idleSave = false;
    if (teleprompterSession === owner && owner.phase === "playing") saveTeleprompterPlace();
  };
  if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: 2000 });
  else setTimeout(run, 0);
}

// ── Geometry ────────────────────────────────────────────────────────────────

function teleprompterLineHeight(view) {
  const style = getComputedStyle(view);
  const line = parseFloat(style.lineHeight);
  return Number.isFinite(line) && line > 0 ? line : (parseFloat(style.fontSize) || 16) * 1.5;
}

// The band, in px inside the note's scrollport: as many lines tall as the reader
// chose (never taller than the scrollport), centred on the height they chose.
function bandGeometry(view) {
  const line = teleprompterLineHeight(view);
  const height = view.clientHeight;
  const bandHeight = Math.round(Math.min(height, line * teleprompterSession.settings.bandSize));
  const centre = height * (teleprompterSession.settings.bandPos / 100);
  const bandTop = Math.round(Math.max(0, Math.min(height - bandHeight, centre - bandHeight / 2)));
  return { line, height, bandTop, bandHeight, bandLine: bandTop + bandHeight / 2 };
}

function bandLineY(view) {
  return view.getBoundingClientRect().top + bandGeometry(view).bandLine;
}

function readingLineY(view) {
  return view.getBoundingClientRect().top + notesReadingLineOffset(view.clientHeight);
}

// Where a viewport line falls in the note: the block under it and how far down
// that block, which survives a re-wrap where a pixel offset does not.
function measureLineAnchor(view, y) {
  if (isNotesPaged()) {
    const block = firstVisibleNotesBlock();
    return block ? { block, fraction: 0 } : null;
  }
  const block = notesBlockAtReadingLineGeometric(y);
  if (!block) return null;
  const rect = withChunkRendered(block, view, () => block.getBoundingClientRect());
  return { block, fraction: rect.height ? Math.max(0, Math.min(1, (y - rect.top) / rect.height)) : 0 };
}

function anchorResidual(view, anchor, y) {
  if (!anchor?.block?.isConnected || !view.contains(anchor.block)) return null;
  const rect = withChunkRendered(anchor.block, view, () => anchor.block.getBoundingClientRect());
  return rect.top + anchor.fraction * rect.height - y;
}

// Puts the anchor back on the line `lineY()` names: now, and again on each of
// the next two frames, as the blocks around it finish laying out at the new
// type. `done` runs after the last.
function keepLineAt(view, anchor, lineY, done = null) {
  const aim = () => {
    const residual = anchor ? anchorResidual(view, anchor, lineY()) : null;
    if (residual != null && Math.abs(residual) > 0.5) {
      markProgrammaticNotesScroll();
      view.scrollTop = Math.max(0, view.scrollTop + residual);
    }
  };
  aim();
  requestAnimationFrame(() => {
    aim();
    requestAnimationFrame(() => {
      aim();
      done?.();
    });
  });
}

// A change that moves the text — the type, the band's height or size — made with the
// line on the band held where it is. The loop stands still meanwhile.
function holdBandPlace(change) {
  const view = el.notesView;
  if (!teleprompterSession || !view) return;
  const anchor = isDisplayed(view) ? measureLineAnchor(view, bandLineY(view)) : null;
  teleprompterSession.holding += 1;
  setNotesAutoScrolling(false);
  change();
  const owner = teleprompterSession;
  keepLineAt(view, anchor, () => bandLineY(view), () => {
    if (teleprompterSession !== owner) return;
    teleprompterSession.holding = Math.max(0, teleprompterSession.holding - 1);
    resyncPosition();
  });
}

function resyncPosition() {
  const view = el.notesView;
  if (!teleprompterSession || !view) return;
  // Where the loop last left it is where it is: a ▶ after a pause, with
  // nothing moved. Not a move — the time left goes on from its last reading
  // rather than starting over from a rougher count.
  const moved = Math.abs(view.scrollTop - teleprompterSession.lastWritten) > 0.5;
  teleprompterSession.pos = view.scrollTop;
  teleprompterSession.lastWritten = view.scrollTop;
  teleprompterSession.lastDevice = NaN;
  // Carrying on from wherever the view is: nothing before this is owed, and
  // the words counted since are not the words between here and there.
  rebaseWordClock(teleprompterSession.clock);
  if (moved) teleprompterSession.moves += 1;
}

// ── The type, the runway and the band ───────────────────────────────────────

function applyTeleprompterType(view) {
  const { settings } = teleprompterSession;
  forgetTimeLeftLearning();
  view.style.setProperty("--notes-font-size", `${teleprompterSession.fontSize}px`);
  view.style.setProperty("--notes-line-height", String(settings.lineHeight));
  view.style.setProperty("--notes-max-width", `${settings.width}%`);
  if (TELEPROMPTER_FONT_STACKS[settings.font]) view.style.setProperty("--notes-font-family", TELEPROMPTER_FONT_STACKS[settings.font]);
  else view.style.removeProperty("--notes-font-family");
  // Type of a different size packs words differently; measure it afresh.
  teleprompterSession.wordsPerPx = 0;
  teleprompterSession.densityTarget = 0;
  teleprompterSession.screenWordsPerPx = 0;
  teleprompterSession.prose = null;
  rebaseWordClock(teleprompterSession.clock, { measure: true });
}

function clearTeleprompterType(view) {
  TELEPROMPTER_TYPE_VARS.forEach((name) => view.style.removeProperty(name));
  view.style.removeProperty("--tp-lead");
  view.style.removeProperty("--tp-runout");
}

// The lead-in and run-out, sized so the note's first line can sit in the band
// with the scroller at the top, and its last line can be scrolled up to it.
// `compensate`: a resize changed the lead-in under a reader who is part-way
// down, so scrollTop takes the same change and the text does not move.
function sizeTeleprompterRunway(view, geometry, { compensate = false } = {}) {
  const style = getComputedStyle(view);
  const padTop = parseFloat(style.paddingTop) || 0;
  const padBottom = parseFloat(style.paddingBottom) || 0;
  const lead = Math.max(0, Math.round(geometry.bandTop - padTop));
  const runout = Math.max(0, Math.round(geometry.height - geometry.bandTop - geometry.bandHeight - padBottom));
  const delta = lead - (teleprompterSession.lead || 0);
  view.style.setProperty("--tp-lead", `${lead}px`);
  view.style.setProperty("--tp-runout", `${runout}px`);
  teleprompterSession.lead = lead;
  teleprompterSession.textTop = padTop + lead;
  if (compensate && delta && view.scrollTop > 0) {
    markProgrammaticNotesScroll();
    view.scrollTop += delta;
    resyncPosition();
  }
}

function placeBand(view, geometry = bandGeometry(view)) {
  const { settings } = teleprompterSession;
  placeTeleprompterBand({
    top: view.offsetTop,
    left: view.offsetLeft,
    width: view.clientWidth,
    height: view.clientHeight,
    bandTop: geometry.bandTop,
    bandHeight: geometry.bandHeight,
    dim: settings.dim,
    showBand: settings.band
  });
}

function relayoutTeleprompter({ compensate = false, runway = true } = {}) {
  const view = el.notesView;
  if (!teleprompterSession || !view || !view.clientHeight) return;
  const geometry = bandGeometry(view);
  if (runway) {
    sizeTeleprompterRunway(view, geometry, { compensate });
    teleprompterSession.runwayStale = false;
  } else {
    teleprompterSession.runwayStale = true;
  }
  placeBand(view, geometry);
  // How far below Notes' own reading line the band sits: the place a capture
  // reads off is that line, and the time left is counted from the band.
  teleprompterSession.readingLine = notesReadingLineOffset(geometry.height);
  teleprompterSession.lineGap = geometry.bandLine - teleprompterSession.readingLine;
}

// ── Words a minute into pixels a second ─────────────────────────────────────

const TELEPROMPTER_TEXT_BLOCKS = "p, ul, ol, dl, blockquote, h1, h2, h3, h4, h5, h6";

// Each block's words, counted once: the measure below runs every 750ms over
// the same blocks, and counting meant a regex over each one's text every time.
const blockWordCounts = new WeakMap();

// Text that is in the block and not read: KaTeX's MathML copy of a formula
// (textContent has every formula twice), a fold's twisty, anything hidden.
const UNREAD_TEXT = ".katex-mathml, [aria-hidden='true'], [hidden]";

function readTextOf(block) {
  if (!block.querySelector(UNREAD_TEXT)) return block.textContent;
  let text = "";
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
      return node.matches(UNREAD_TEXT) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
    }
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) text += node.data;
  return text;
}

function blockWords(block) {
  let words = blockWordCounts.get(block);
  if (words === undefined) {
    words = (readTextOf(block).match(/\S+/g) || []).length;
    blockWordCounts.set(block, words);
  }
  return words;
}

// The block after this one in reading order, across a chunk's edge.
function nextReadingBlock(node, view) {
  if (node.nextElementSibling) return node.nextElementSibling;
  const parent = node.parentElement;
  if (!parent || parent === view || !parent.classList.contains(NOTES_CHUNK_CLASS)) return null;
  let chunk = parent.nextElementSibling;
  while (chunk && !chunk.firstElementChild) chunk = chunk.nextElementSibling;
  return chunk?.firstElementChild || null;
}

// The stretch the density is measured over, in the teleprompter's own lines:
// the line just read, and more of what is coming to the band. Not more behind
// it: at a slow speed on a wide screen three lines take ten seconds to pass,
// and a heading read that long ago went on making the prose after it race.
// Fifteen ahead (or to the foot of the screen, if that is nearer) so a list or
// a heading changes the speed over a few lines rather than at once; with
// fewer, the words counted ran ahead through a list and behind after it, by
// enough to move the time left a tenth.
const DENSITY_LINES_BEFORE = 1;
const DENSITY_LINES_AFTER = 15;

// Words per pixel of the text at the band, with each block's share of the gap
// to the next counted as its own, as the progress row's measure does
// (visibleWordsPerPx in src/stats/reading-progress.js). A block only partly in
// the window counts for the part that is, words and height alike.
//
// A picture, a table or a code block has height and no words to read at a
// pace, and passes at the pace of the text around it: its pixels are counted
// at the density of the text on the screen. Left out of the window instead,
// it took the pace of whatever little text shared the window with it — a
// list of links just before a table, say — and raced.
//
// The screen's own density is kept too, for that and for the time left while
// it has nothing better to go by (see rawTimeLeftMs): a guess at the note's
// words a pixel that must hold steady for the length of a screen, which the
// band's does not.
function measureTeleprompterDensity(view) {
  const box = view.getBoundingClientRect();
  const geometry = bandGeometry(view);
  const line = geometry.line;
  const bandY = box.top + geometry.bandLine;
  const bottom = box.top + view.clientHeight;
  // Never past the scrollport: a block out of sight may be one
  // `content-visibility` has not laid out, with a height that is a guess.
  const from = Math.max(box.top + 1, bandY - DENSITY_LINES_BEFORE * line);
  const to = Math.min(bottom, bandY + DENSITY_LINES_AFTER * line);
  let block = notesBlockAtReadingLineGeometric(box.top + 1);
  let words = 0;
  let height = 0;
  let wordless = 0;
  let screenWords = 0;
  let screenHeight = 0;
  let width = 0;
  let allWords = 0;
  let allPx = 0;
  const paragraphs = [];
  for (let i = 0; block && i < 60; i += 1) {
    const rect = block.getBoundingClientRect();
    if (rect.top > bottom) break;
    const next = nextReadingBlock(block, view);
    if (rect.height > 0) {
      const slotBottom = next ? Math.max(rect.bottom, next.getBoundingClientRect().top) : rect.bottom;
      const slot = slotBottom - rect.top;
      const inside = Math.max(0, Math.min(slotBottom, to) - Math.max(rect.top, from));
      const insideScreen = Math.max(0, Math.min(slotBottom, bottom) - Math.max(rect.top, box.top));
      if (insideScreen > 0 && slot > 0) {
        allWords += (blockWords(block) * insideScreen) / slot;
        allPx += insideScreen;
      }
      const text = block.matches(TELEPROMPTER_TEXT_BLOCKS);
      if (block.tagName === "P") paragraphs.push([block, rect]);
      if (!text) {
        wordless += inside;
      } else if (slot > 0) {
        screenWords += blockWords(block);
        screenHeight += slot;
        if (inside > 0) {
          words += (blockWords(block) * inside) / slot;
          height += inside;
          width = width || block.clientWidth;
        }
      }
    }
    block = next;
  }
  // The words a paragraph packs (see "The speed" below): from the type afresh
  // when it is new or the text is wrapped to a new width (a rotation, a window
  // made wider), then from each paragraph that comes on screen.
  const wrapWidth = view.clientWidth;
  let fresh = false;
  if (!teleprompterSession.prose || teleprompterSession.prose.width !== wrapWidth) {
    const sample = paragraphs[0]?.[0] || null;
    teleprompterSession.prose = {
      width: wrapWidth,
      line,
      gap: paragraphGap(getComputedStyle(sample || view)),
      prior: typeProseWordsPerPx(view, sample, line),
      words: 0,
      px: 0,
      seen: new WeakSet()
    };
    fresh = true;
  }
  paragraphs.forEach(([paragraph, rect]) => sampleProse(paragraph, rect, box.top, bottom, line));
  // What the type predicts, roughly: a word is about six characters with its
  // space, a character about half an em; plus some paragraph spacing. Only a
  // guard on the density at the band and the screen's, and a fallback for a
  // screen with too little text to measure.
  const style = getComputedStyle(view);
  const fontPx = parseFloat(style.fontSize) || 16;
  const wordsPerLine = Math.max(3, (width || view.clientWidth) / (fontPx * 0.5 * 6));
  const predicted = wordsPerLine / (line * 1.15);
  const session = teleprompterSession;
  const screen = screenWords && screenHeight > line * 2
    ? Math.min(predicted * 2, Math.max(predicted * 0.5, screenWords / screenHeight))
    : (session.screenWordsPerPx || predicted);
  session.screenWordsPerPx = session.screenWordsPerPx ? session.screenWordsPerPx + 0.5 * (screen - session.screenWordsPerPx) : screen;
  words += wordless * session.screenWordsPerPx;
  height += wordless;
  const measured = words && height >= line * 2 ? words / height : 0;
  const sample = measured ? Math.min(predicted * 3, Math.max(predicted / 5, measured)) : (session.densityTarget || predicted);
  // The density at the band, for tools/teleprompter-check.mjs to show how much
  // the text varies under a speed that does not.
  session.densityTarget = session.densityTarget ? session.densityTarget + 0.5 * (sample - session.densityTarget) : sample;
  // The speed: the prose this was measuring for, set when the type is new.
  if (fresh || !session.wordsPerPx) session.wordsPerPx = proseWordsPerPx();
  // The time left's first guess at the clock's words to the note's (see
  // screenLambda), followed over the screens that pass.
  if (allWords > 0 && allPx >= line * 4) {
    const guess = Math.min(LAMBDA_GUESS_MAX, Math.max(LAMBDA_GUESS_MIN, (allPx * proseWordsPerPx()) / allWords));
    session.lambdaGuess = session.lambdaGuess ? session.lambdaGuess + 0.2 * (guess - session.lambdaGuess) : guess;
  }
}

// ── The speed: the words a paragraph packs ─────────────────────────────────
//
// "The scrolling speed is utterly unreliable … for the same wpm scrolling is
// too fast and sometimes too slow and changing wpm doesn't seem to matter
// much." The speed used to come from the density of everything on the screen
// it started on, counted as three screens read, and then of everything that
// passed the band, followed at up to a percent a second. A heading and a list
// pack a third of the words a paragraph does in the same height: started on
// one, the prose after it ran two or three times too fast for a minute or
// more, and every list and every paragraph moved it on, slowly, the whole
// way down — by more, within seconds, than a step of the speed did.
//
// Now it is the words a PARAGRAPH packs, and nothing else. A prior from the
// type alone — the width of an average word of plain prose in the note's
// font, so many to a line of the note's width, a line height and a
// paragraph's spacing — refined by the note's own paragraphs of two lines or
// more as they come on screen, each counted once, and never more than a
// little way from the prior. Lists, headings, quotations, code and pictures
// say nothing about it: they pass at the same pace on the screen, so many
// lines a minute, and the words a minute set are the words a minute read in
// the note's prose. The same words a minute and the same type give the same
// speed wherever the reader starts, and twice the words a minute twice the
// speed. It is taken up when the type is new and at each ▶, never while the
// text is moving.

// Plain prose, for the width of an average word with its space.
const REFERENCE_PROSE = "When we read a page of plain prose our eyes move along each line in short "
  + "jumps and come to rest on most of the longer words, while the small ones between them are taken "
  + "in at a glance. A reader who has done this for many years can hold a steady pace through a long "
  + "chapter, slowing down only where the argument turns or a new idea needs a moment of thought before "
  + "the next sentence begins and the story carries on to the end of the paragraph.";
const REFERENCE_WORDS = REFERENCE_PROSE.split(" ").length;

// A paragraph of the prior is this many words: so many full lines, half a line
// more for the short last one, and its spacing after. In lines instead, the
// short last line was left out, and on a wide screen — where a paragraph is
// two or three lines and the last one is a good part of it — the prior packed
// a quarter more words than the note's paragraphs did.
const PROSE_PARAGRAPH_WORDS = 60;
// The prior counts as this many lines of the note's paragraphs already read:
// one paragraph's worth, so the note's own outweigh it as soon as a few are on
// screen. Taken alone it was a tenth off on a wide screen of short paragraphs.
const PROSE_PRIOR_LINES = 4;
// The note's own paragraphs move it no further than this from the prior: a
// note of long identifiers or a language with long words reads slower than
// plain English, but not so differently that a measure past this is right.
const PROSE_MIN = 0.7;
const PROSE_MAX = 1.4;

const wordWidthCache = new Map();
let measureContext = null;

function averageWordPx(style) {
  const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  let px = wordWidthCache.get(font);
  if (px === undefined) {
    px = 0;
    try {
      measureContext = measureContext || document.createElement("canvas").getContext("2d");
      if (measureContext) {
        measureContext.font = font;
        px = measureContext.measureText(`${REFERENCE_PROSE} `).width / REFERENCE_WORDS;
      }
    } catch { px = 0; }
    // No canvas: a word is about six characters with its space, half an em each.
    if (!(px > 0)) px = (parseFloat(style.fontSize) || 16) * 3;
    wordWidthCache.set(font, px);
  }
  return px;
}

// A paragraph's spacing: the larger of its margins, which collapse together.
function paragraphGap(style) {
  return Math.max(parseFloat(style.marginTop) || 0, parseFloat(style.marginBottom) || 0);
}

// The words a pixel of the note's paragraphs packs, from the type alone.
function typeProseWordsPerPx(view, paragraph, line) {
  const style = getComputedStyle(paragraph || view);
  let width = paragraph?.clientWidth || 0;
  if (!width) {
    const own = getComputedStyle(view);
    width = view.clientWidth - (parseFloat(own.paddingLeft) || 0) - (parseFloat(own.paddingRight) || 0);
  }
  // A line ends, on average, half a word short of its width.
  const perLine = Math.max(1, width / averageWordPx(style) - 0.5);
  return PROSE_PARAGRAPH_WORDS / ((PROSE_PARAGRAPH_WORDS / perLine + 0.5) * line + paragraphGap(style));
}

// A paragraph fully on screen, of two lines or more, not counted yet: into the
// measure, with its own spacing (not whatever a heading after it adds).
function sampleProse(block, rect, top, bottom, line) {
  const prose = teleprompterSession?.prose;
  if (!prose || block.tagName !== "P" || prose.seen.has(block)) return;
  if (rect.top < top || rect.bottom > bottom || rect.height < line * 1.5) return;
  const words = blockWords(block);
  if (!words) return;
  prose.seen.add(block);
  prose.words += words;
  prose.px += rect.height + prose.gap;
}

function proseWordsPerPx() {
  const prose = teleprompterSession?.prose;
  if (!prose?.prior) return 0;
  const priorPx = PROSE_PRIOR_LINES * prose.line;
  const blended = (prose.prior * priorPx + prose.words) / (priorPx + prose.px);
  return Math.min(prose.prior * PROSE_MAX, Math.max(prose.prior * PROSE_MIN, blended));
}

// The speed the loop moves at now: the words a minute set, through the words
// a paragraph packs, nudged by the word clock only to make up long frames.
function teleprompterPxPerSecond() {
  const session = teleprompterSession;
  if (!session?.wordsPerPx) return 0;
  return (session.wpm / 60 / session.wordsPerPx) * paceFactor(session.clock, session.wpm);
}

// ── Where the text is drawn ────────────────────────────────────────────────
//
// See "Moving it a device pixel at a time" in the header. `fraction` says how
// this screen draws the part of a CSS pixel, decided the first time the text
// is written somewhere between two whole pixels:
//
//   "native"     scrollTop held the device pixel written; nothing else needed.
//   "transform"  scrollTop rounds to whole CSS pixels, the ratio is a whole
//                number, and the engine moves a layer and a scroll together:
//                the device pixels past the whole ones are a translate.
//   "whole"      neither: whole CSS pixels, which on a 1× screen IS a device
//                pixel, and elsewhere a coarser step that is still on time.
//
// null until then (a 1× screen never needs to decide: every device pixel is a
// whole one).

function devicePixelRatioNow() {
  return typeof devicePixelRatio === "number" && devicePixelRatio > 0 ? devicePixelRatio : 1;
}

// WebKit (Safari, and every browser on an iPhone or an iPad) scrolls an
// overflow box on another thread from the one that moves a layer, so a scroll
// and a translate written together can reach the screen a frame apart — the
// text stepping a pixel back and forth.
function asyncOverflowScrolling() {
  if (typeof GestureEvent !== "undefined") return true;
  return typeof navigator !== "undefined" && /Apple/.test(navigator.vendor || "");
}

function transformCanDrawFraction(ratio) {
  return ratio >= 2 && Math.abs(ratio - Math.round(ratio)) < 0.01 && !asyncOverflowScrolling() && !reducedMotion();
}

// The text, `pos` CSS pixels down, drawn on the nearest device pixel — and
// nothing written when that is the pixel it is on already.
function placeText(view, pos) {
  const session = teleprompterSession;
  const ratio = devicePixelRatioNow();
  if (ratio !== session.fractionRatio) {
    // Another screen, or the page zoomed: decide again.
    clearSubPixel(view);
    session.fraction = null;
    session.fractionRatio = ratio;
    session.lastDevice = NaN;
  }
  const device = Math.round(pos * ratio);
  if (device === session.lastDevice) return;
  session.lastDevice = device;
  const exact = device / ratio;
  if (session.fraction === null || session.fraction === "native") {
    markProgrammaticNotesScroll();
    view.scrollTop = exact;
    const back = view.scrollTop;
    session.lastWritten = back;
    if (session.fraction === "native") return;
    // Undecided until a write between two whole pixels says which this is.
    if (Math.abs(exact - Math.round(exact)) < 0.05 || back >= view.scrollHeight - view.clientHeight - 1) return;
    if (Math.abs(back - exact) < 0.5 / ratio) {
      session.fraction = "native";
      return;
    }
    session.fraction = transformCanDrawFraction(ratio) && !session.subPixelDropped ? "transform" : "whole";
  }
  // Whole CSS pixels to scrollTop, and on a "transform" screen the device
  // pixels past them as a translate.
  const whole = Math.floor(exact + 1e-6);
  if (view.scrollTop !== whole) {
    markProgrammaticNotesScroll();
    view.scrollTop = whole;
  }
  session.lastWritten = view.scrollTop;
  if (session.fraction === "transform") {
    placeSubPixel(view, view.scrollTop === whole ? (device - Math.round(whole * ratio)) / ratio : 0);
  }
}

// `fraction` of a pixel further down than scrollTop says, as a `translate` on
// the scroller — on a "transform" screen only, where it is a whole number of
// device pixels, and only when that changes. Every new value restyles the
// scroller and makes the browser re-place each of the note's
// `content-visibility` blocks, a cost that grows with the note: written on
// every frame, as it first was, it more than doubled the main thread's share
// of a phone's frame (5.5ms against 2.5ms on a long note at 4× CPU throttle).
//
// Not an inline style: the note's own stylesheet has `[style*=…]` selectors
// with descendants after them (the contents drawer's depth ladder, in the
// frozen styles/12-notes.css), and with those any change to an element's style
// attribute re-checks its whole subtree. A paused animation's time is not an
// attribute, so moving it restyles the scroller alone. `will-change` is set
// once, so the compositor moves the text it already has.
function placeSubPixel(view, fraction) {
  const session = teleprompterSession;
  const shown = Math.max(0, fraction);
  if (!session.subPixelOn && !shown) return;
  if (session.subPixelOn && Math.abs(shown - session.subPixel) < 0.001) return;
  if (!session.subPixelOn) {
    session.subPixelOn = true;
    view.style.willChange = "translate";
    if (typeof view.animate === "function") {
      session.subPixelMotion = view.animate([{ translate: "0 0" }, { translate: "0 -1px" }], { duration: 1000, fill: "both" });
      session.subPixelMotion.pause();
    }
  }
  session.subPixel = shown;
  if (session.subPixelMotion) session.subPixelMotion.currentTime = shown * 1000;
  else view.style.translate = `0 ${-shown}px`;
}

// ...and only on a screen with the time for it. The transform has a cost a
// whole-pixel scroll does not, and on a slow phone with a long note it is the
// difference between every frame and most of them: a dropped frame is a hitch
// every time, where a whole pixel on time is only a coarser step. So the
// frames are watched while it is on, and if too many of them come late it is
// given up for the rest of the session.
const SUBPIXEL_WINDOW_FRAMES = 90;
const SUBPIXEL_LATE_SHARE = 0.12;

function judgeSubPixel(view, elapsed) {
  const session = teleprompterSession;
  if (session.subPixelDropped || session.fraction !== "transform" || !session.subPixelOn || session.ease < 1 || !(elapsed > 0)) return;
  const times = session.frameTimes;
  times.push(elapsed);
  if (times.length < SUBPIXEL_WINDOW_FRAMES) return;
  // The screen's own interval: most frames are on time even on a phone that
  // drops a third of them, and a 60Hz and a 120Hz screen are judged alike.
  const interval = [...times].sort((a, b) => a - b)[times.length >> 2];
  const late = times.filter((ms) => ms > interval * 1.5).length;
  times.length = 0;
  if (late <= SUBPIXEL_WINDOW_FRAMES * SUBPIXEL_LATE_SHARE) return;
  session.subPixelDropped = true;
  session.fraction = "whole";
  clearSubPixel(view);
}

// Gone, with the text put on the nearer whole pixel: a paused note is plain,
// for selecting and every menu that measures it.
function clearSubPixel(view) {
  if (!teleprompterSession?.subPixelOn || !view) return;
  const session = teleprompterSession;
  const fraction = session.subPixel;
  session.subPixelOn = false;
  session.subPixel = 0;
  session.frameTimes.length = 0;
  if (session.subPixelMotion) session.subPixelMotion.cancel();
  else view.style.translate = "";
  session.subPixelMotion = null;
  view.style.willChange = "";
  if (fraction >= 0.5 && view.scrollTop + 1 <= view.scrollHeight - view.clientHeight) {
    markProgrammaticNotesScroll();
    view.scrollTop += 1;
  }
  session.pos = view.scrollTop;
  session.lastWritten = view.scrollTop;
  session.lastDevice = NaN;
}

// ── The frame ───────────────────────────────────────────────────────────────

function scheduleTeleprompterFrame() {
  if (!teleprompterSession || teleprompterSession.frame) return;
  teleprompterSession.frame = requestAnimationFrame(teleprompterFrame);
}

function stopTeleprompterFrames() {
  if (teleprompterSession?.frame) cancelAnimationFrame(teleprompterSession.frame);
  if (teleprompterSession) {
    teleprompterSession.frame = 0;
    teleprompterSession.lastFrameAt = 0;
    clearSubPixel(el.notesView);
  }
  setNotesAutoScrolling(false);
}

// A long note is built as it is read (renderNotesLazily in
// src/render/block-cache.js), and its last span may still be a placeholder when
// the scroller reaches the bottom of what exists. Not notesLazyPending: a span
// left unbuilt ABOVE a reader who started mid-book would keep that true for the
// rest of the session.
function lastSpanPending(view) {
  const chunks = view.querySelectorAll(`:scope > .${NOTES_CHUNK_CLASS}`);
  return Boolean(chunks.length && chunks[chunks.length - 1].classList.contains(NOTES_CHUNK_PENDING_CLASS));
}

function surfaceStillHere() {
  return isNotesShown() && !isNotesEditing() && isDisplayed(el.notesView)
    && !document.hidden && currentDeckKey() === teleprompterSession.deckKey;
}

// Nothing in here measures the note but the first frame's density: the
// measure is a layout read across dozens of blocks, and it runs from the
// watch (watchTeleprompter), between frames, where it cannot make one late.
function teleprompterFrame(now) {
  const view = el.notesView;
  if (!teleprompterSession || !view) return;
  const session = teleprompterSession;
  session.frame = 0;
  if (!surfaceStillHere()) {
    clearSubPixel(view);
    setNotesAutoScrolling(false);
    watchTeleprompter();
    return;
  }
  // The time the word clock counts, and the time the text moves by — no more
  // than a little over an ordinary frame's, so a long frame is never a jump.
  const elapsedMs = session.lastFrameAt ? now - session.lastFrameAt : 0;
  const elapsed = elapsedMs / 1000;
  const dt = frameMoveSeconds(session.cadence, elapsedMs);
  session.lastFrameAt = now;
  const target = session.phase === "playing" ? 1 : 0;
  if (reducedMotion()) session.ease = target;
  else if (target > session.ease) session.ease = Math.min(target, session.ease + dt / RAMP_IN_S);
  else session.ease = Math.max(target, session.ease - dt / RAMP_OUT_S);
  if (!target && session.ease <= 0) {
    stopTeleprompterFrames();
    return;
  }
  // A hold is putting the reader back on their line (a rotation, a resume, a
  // change of type): stand still until it has, and carry on from where it left
  // the text.
  if (session.holding || isReflowHolding() || isResumeLanding()) {
    clearSubPixel(view);
    setNotesAutoScrolling(false);
    resyncPosition();
    scheduleTeleprompterFrame();
    return;
  }
  if (!session.wordsPerPx) {
    measureTeleprompterDensity(view);
    session.measuredAt = now;
  }
  // Moved by something else — the reader's step, scroll anchoring: carried on
  // from, and not a lag to make up. lastWritten is what scrollTop read back
  // after the last write, so anything past a rounding is a move; left alone,
  // a pixel of scroll anchoring was taken back at the next write — a step
  // backwards.
  if (Math.abs(view.scrollTop - session.lastWritten) > 0.5) {
    clearSubPixel(view);
    session.pos = view.scrollTop;
    session.lastWritten = view.scrollTop;
    session.lastDevice = NaN;
    rebaseWordClock(session.clock);
    session.moves += 1;
  }
  const max = Math.max(0, view.scrollHeight - view.clientHeight);
  if (session.phase === "playing") easePace(session.clock, session.wpm, Math.min(FRAME_COUNT_MAX_S, elapsed));
  const step = Math.max(0, Math.min(max - session.pos, teleprompterPxPerSecond() * session.ease * dt));
  session.pos = Math.min(max, session.pos + step);
  if (session.phase === "playing") {
    const { clock } = session;
    const counted = Math.min(FRAME_COUNT_MAX_S, elapsed);
    wordsDueFor(clock, session.wpm, session.ease, counted);
    // Counted at the density the speed is set by, so the clock owes only the
    // time a long frame did not move — never the words a list or a heading
    // has fewer of, which it used to make up by speeding the text.
    wordsDone(clock, step * session.wordsPerPx, session.ease >= 1);
    if (session.ease >= 1) session.playS += counted;
  }
  setNotesAutoScrolling(true);
  placeText(view, session.pos);
  judgeSubPixel(view, elapsedMs);
  if (session.phase === "playing" && session.pos >= max - 0.5 && !lastSpanPending(view)) {
    finishTeleprompter();
    return;
  }
  scheduleTeleprompterFrame();
}

// ── The screen, kept on ─────────────────────────────────────────────────────
//
// A phone dims after thirty seconds without a touch, and a teleprompter is
// thirty seconds without a touch by design. Scrolling by hand is a touch every
// so often, but a slow reader at arm's length can still go thirty seconds.
const SCREEN_ON_PHASES = new Set(["playing", "manual"]);

async function holdScreenAwake() {
  if (!teleprompterSession || !teleprompterSession.settings.wake || teleprompterSession.wakeLock || teleprompterSession.wakeRequested) return;
  if (typeof navigator === "undefined" || !navigator.wakeLock?.request) return;
  const owner = teleprompterSession;
  owner.wakeRequested = true;
  try {
    const lock = await navigator.wakeLock.request("screen");
    owner.wakeRequested = false;
    if (teleprompterSession !== owner || !SCREEN_ON_PHASES.has(owner.phase) || !owner.settings.wake) {
      lock.release?.().catch?.(() => {});
      return;
    }
    owner.wakeLock = lock;
    lock.addEventListener?.("release", () => {
      if (owner.wakeLock === lock) owner.wakeLock = null;
    });
  } catch {
    owner.wakeRequested = false;
  }
}

function letScreenSleep() {
  const lock = teleprompterSession?.wakeLock;
  if (teleprompterSession) teleprompterSession.wakeLock = null;
  try { lock?.release?.()?.catch?.(() => {}); } catch { /* already released */ }
}

// ── Painting ────────────────────────────────────────────────────────────────

const STATUS_TEXT = {
  countdown: "Starting",
  paused: "Paused",
  ended: "End of the notes",
  manual: "Scrolling by hand"
};

// ── The time left ───────────────────────────────────────────────────────────
//
// Two estimates, blended (src/notes/teleprompter-eta.js): the real pace — how
// fast the note's words left have really been going down, over the last two
// minutes of playing — and, until there is enough of that, the model below.
// What is shown counts down a second a second while it plays, as m:ss.
//
// The model: how long the loop will take to bring the last line to the band, counted in
// WORDS: the loop moves the words at the band at the words a minute set (the
// word clock, src/notes/teleprompter-pace.js, holds it there), so the time is
// the words still to pass over the speed, as the clock counts them.
//
// The words left are the reading-progress line's (src/stats/reading-progress.js):
// the note's markdown, list dashes and table bars and link targets and all,
// counted from Notes' reading line. Not the words the band counts — a table's
// bars are not, a picture's height is counted at the text's pace, and a code
// block's tokens are something between. So the session learns, from the exact
// readings (a captured anchor, never the estimate between two), how many of
// the band's words go to one of those markdown words (lambda): anything in the
// one and not the other is then in both sides of the sum and cancels. Lambda
// barely moves from prose to lists to tables, as both sides count the same
// stretch of text.
//
// It used to be done in pixels — the markdown words a pixel held, over the
// pixels a second the loop had averaged so far. But the speed in pixels now
// follows the text at the band, faster through a list than through prose, and
// the average of the part read was a poor guide to the part to come: halfway
// down a note of prose, links, tables and code it was out by 15–20%.
//
// Left in words = (markdown words left at the last reading) × lambda − the
// words between Notes' reading line and the band − the words the clock has
// counted since. Between two readings it only goes down.

// Lambda starts at the screen's guess (screenLambda) as though this many words
// had been read at it, and only leaves it as the words actually read outweigh
// them: the first readings span a heading and a paragraph or two, and taken
// alone they tipped it by a tenth.
const LAMBDA_PRIOR_WORDS = 300;

// The guess, from what is on screen: its height at the words a paragraph packs
// (the words the clock counts) over the words in it, code and tables too. In
// prose that is 1. It used to be 1 always, which held while the speed came
// from the density of everything on the screen; since the speed is the
// paragraphs', a note of lists, tables and code counts more clock words than
// it has, and from 1 the time left said a fifth too little.
const LAMBDA_GUESS_MIN = 0.6;
const LAMBDA_GUESS_MAX = 2.5;

function screenLambda() {
  return teleprompterSession?.lambdaGuess || 1;
}

function lambdaNow() {
  return teleprompterSession?.lambda || screenLambda();
}

// How much of the difference between a new reading and what the last one
// said is kept: see foldExactReading.
const READING_TRUST_KEEP = 0.5;

// The model's learning, forgotten when the text is laid out afresh. Not the
// real pace: that is in the note's own words a second, which a new size or
// width does not change at a steady words a minute.
function forgetTimeLeftLearning() {
  if (!teleprompterSession) return;
  teleprompterSession.lambda = 0;
  teleprompterSession.lambdaGuess = 0;
  teleprompterSession.lambdaBase = null;
  teleprompterSession.leftFix = null;
  teleprompterSession.typeAt = performance.now();
}

// The speed was changed: the pace read so far is not the pace from here, and
// the new estimate is shown at once rather than eased into.
function forgetPaceHistory() {
  if (!teleprompterSession) return;
  resetPaceHistory(teleprompterSession.paceHistory);
  resetShownTimeLeft(teleprompterSession.shownLeft);
}

// What a reading may say was read since the last, against what the speed set
// would have read: see recordTeleprompterPace.
const PACE_DROP_MIN = 0.3;
const PACE_DROP_MAX = 3;
const PACE_DROP_SLACK = 40;
const PACE_STRAYS_RESTART = 3;

// Once a watch tick while it plays at full speed: a new exact reading of the
// note's words still to come, for the real pace. Exact readings only — a
// captured anchor, taken every few seconds while it plays — never the
// progress row's estimate between two, which on a note of tables and code
// can wander a few hundred words off and back. A move by anything but the
// loop starts a segment.
function recordTeleprompterPace() {
  const session = teleprompterSession;
  if (!session || session.phase !== "playing" || session.ease < 1 || session.holding) return;
  const now = performance.now();
  if (session.paceMoves !== session.moves) {
    session.paceMoves = session.moves;
    session.paceSegmentAt = now;
    newPaceSegment(session.paceHistory);
  }
  session.paceScrollTop = el.notesView?.scrollTop ?? 0;
  const exact = lastExactNotesReading();
  if (!exact || exact.at <= session.paceExactAt || exact.at < session.paceSegmentAt) return;
  session.paceExactAt = exact.at;
  // Taken with Notes' reading line still in the lead-in: nothing passed yet.
  if (exact.scrollTop + (session.readingLine || 0) < (session.textTop || 0)) return;
  const at = session.playS - Math.max(0, now - exact.at) / 1000;
  // An anchor can find the same words somewhere else in the note — a table or
  // a line of code that comes again — and say hundreds of words more or fewer
  // are left than a moment ago. A reading that goes back, or on by more than
  // three times what the speed set could have read since, is passed over; a
  // few in a row mean the one before them was the stray, and start afresh.
  const last = session.paceLast;
  if (last && last.segment === session.paceHistory.segment && at > last.at) {
    const expected = ((session.wpm / 60) / lambdaNow()) * (at - last.at);
    const drop = last.wordsLeft - exact.wordsLeft;
    if (drop < expected * PACE_DROP_MIN - PACE_DROP_SLACK || drop > expected * PACE_DROP_MAX + PACE_DROP_SLACK) {
      session.paceStrays += 1;
      if (session.paceStrays < PACE_STRAYS_RESTART) return;
      newPaceSegment(session.paceHistory);
    }
  }
  session.paceStrays = 0;
  recordPace(session.paceHistory, at, exact.wordsLeft);
  session.paceLast = { at, wordsLeft: exact.wordsLeft, segment: session.paceHistory.segment };
}

// Moved since `scrollTop` was taken: by the loop's own resync (a step, a
// resume, a hold), or — stopped, when nothing resyncs — by the reader's scroll.
function movedSince(moves, scrollTop) {
  const session = teleprompterSession;
  if (moves !== session.moves) return true;
  return session.phase !== "playing" && Math.abs((el.notesView?.scrollTop ?? 0) - scrollTop) > 2;
}

// The clock's words at the moment a reading was taken: it is folded in up to a
// watch tick later, and the text has moved on since.
function clockWordsAt(at) {
  const session = teleprompterSession;
  const since = session.phase === "playing" && session.ease >= 1 ? Math.max(0, performance.now() - at) / 1000 : 0;
  return session.clock.done - (session.wpm / 60) * since;
}

// True when a reading was taken in.
function foldExactReading() {
  const session = teleprompterSession;
  const exact = lastExactNotesReading();
  if (!exact || exact.at <= session.exactAt || exact.at < session.typeAt) return false;
  session.exactAt = exact.at;
  // Taken with Notes' reading line still in the lead-in above the first line:
  // all the words are still to come at a scroll that has passed none of them.
  if (exact.scrollTop + (session.readingLine || 0) < (session.textTop || 0)) return false;
  const reading = { wordsLeft: exact.wordsLeft, scrollTop: exact.scrollTop, done: clockWordsAt(exact.at), moves: session.moves, trim: 0 };
  const base = session.lambdaBase;
  const fix = session.leftFix;
  // Further down with more words still to go cannot be: an anchor that found
  // the same words earlier in the note. Not learned from, not shown.
  if (fix && reading.scrollTop >= fix.scrollTop && reading.wordsLeft > fix.wordsLeft) return false;
  // What the last reading says is left now, before this one is taken in.
  const expected = fix && fix.moves === session.moves ? wordsLeftFrom(fix) : null;
  // Back up the note, or moved by anything but the loop since (a step, a
  // resume, a pause), is a new start: the clock did not count those words.
  if (!base || base.moves !== reading.moves || reading.scrollTop < base.scrollTop) {
    session.lambdaBase = reading;
  } else {
    const words = base.wordsLeft - reading.wordsLeft;
    const done = reading.done - base.done;
    if (words > 0 && done > 0) session.lambda = (done + LAMBDA_PRIOR_WORDS * screenLambda()) / (words + LAMBDA_PRIOR_WORDS);
  }
  // An anchor lands a few dozen words either side of where the band really
  // is, and taken at its word the estimate jumped by that much at every one.
  // Met halfway instead, the misses average out over the readings that
  // follow, and a real difference is still made up within two or three.
  if (expected != null) reading.trim = (expected - wordsLeftFrom(reading)) * READING_TRUST_KEEP;
  session.leftFix = reading;
  return true;
}

// The band's words still to pass, from a reading: its markdown words, at
// lambda, less those between Notes' reading line and the band, less what the
// clock has counted since.
function wordsLeftFrom(fix) {
  const session = teleprompterSession;
  return fix.wordsLeft * lambdaNow() + fix.trim
    - (session.lineGap || 0) * (session.wordsPerPx || 0) - (session.clock.done - fix.done);
}

// A move the reader makes that changes the time left by more than this (and
// a tenth) is shown at once rather than eased into.
const SHOWN_SNAP_MS = 20000;

// The model's estimate: the words left over the speed set.
function modelTimeLeftMs() {
  const session = teleprompterSession;
  if (!session.wpm) return null;
  foldExactReading();
  const ms = rawTimeLeftMs();
  return ms == null ? null : Math.max(0, ms);
}

// What is shown: the blend of the model and the real pace, counted down a
// second for each second played and eased toward each new estimate. Any
// caller may ask, as often as it likes — each asks for the time played since
// the last.
function teleprompterTimeLeftMs() {
  const session = teleprompterSession;
  if (!session || session.phase === "ended") return null;
  // By hand: the reader's own speed, as the progress row reckons it.
  if (session.phase === "manual") return readingTimeLeft()?.leftMs ?? null;
  const shown = session.shownLeft;
  // Words between the progress row's reading line and the band, in the
  // note's own words: the band has passed them already.
  const gapWords = ((session.lineGap || 0) * (session.wordsPerPx || 0)) / lambdaNow();
  // Moved since the pace was last read (a step, a scroll while paused): the
  // pace still holds, but the words left are the new place's.
  const moved = movedSince(session.paceMoves, session.paceScrollTop);
  const target = targetTimeLeftMs(session.paceHistory, modelTimeLeftMs(), {
    gapWords, nowS: session.playS, liveWords: liveNotesWordsLeft(), moved
  });
  // A move that changes the time left by much — back up the note, down past
  // a chapter — is shown at once; a small one, eased into like any estimate.
  if (movedSince(session.shownMoves, session.shownScrollTop) && shown.ms != null && target != null
    && Math.abs(target - shown.ms) > Math.max(SHOWN_SNAP_MS, shown.ms * 0.1)) {
    resetShownTimeLeft(shown);
  }
  // Nothing to go by until now (the progress row still finding its place):
  // the first estimate is shown as it is, not eased up to from the last.
  if (target != null && session.shownTargetMissing) resetShownTimeLeft(shown);
  session.shownTargetMissing = target == null;
  session.shownMoves = session.moves;
  session.shownScrollTop = el.notesView?.scrollTop ?? 0;
  // Eased over time played, not time passed: paused, it holds still, even as
  // a reading taken by the pause refines what the sums say.
  const played = Math.max(0, session.playS - session.shownPlayS);
  session.shownPlayS = session.playS;
  return stepShownTimeLeft(shown, target, played, played);
}

function rawTimeLeftMs() {
  const session = teleprompterSession;
  const rate = session.wpm / 60;
  // Until it is learned, a markdown word is a word: so it is, in prose.
  const lambda = lambdaNow();
  const fix = session.leftFix;
  if (fix && fix.moves === session.moves) return (Math.max(0, wordsLeftFrom(fix)) / rate) * 1000;
  // Moved since the last reading: the progress row's own estimate, until the
  // next one.
  const words = liveNotesWordsLeft();
  return words > 0 ? ((words * lambda) / rate) * 1000 : null;
}

// The one time left (src/stats/reading-progress.js): while this plays or is
// paused, the progress row shows this figure; by hand, the row's own.
setTeleprompterTimeLeftProvider("notes", () => {
  const session = teleprompterSession;
  if (!session || session.phase === "manual" || session.phase === "ended") return null;
  return teleprompterTimeLeftMs();
});

// Time played goes into the file's reading log, for the chapter at the
// reading line, every LOG_EVERY_S of it and whenever play stops.
const LOG_EVERY_S = 5;

function logPlayTime({ flush = false } = {}) {
  const session = teleprompterSession;
  if (!session) return;
  const played = session.playS - (session.loggedPlayS || 0);
  if (!(played > 0) || (!flush && played < LOG_EVERY_S)) return;
  session.loggedPlayS = session.playS;
  creditTeleprompterReading("notes", played * 1000);
}

function timeLeftText() {
  // The progress row says it, once: the bar leaves its slot empty.
  if (readingRowShowsTimeLeft("notes")) {
    refreshReadingProgressRow();
    return "";
  }
  const ms = teleprompterTimeLeftMs();
  if (!(ms > 0)) return "";
  return `${formatClock(ms)} left`;
}

function paintTeleprompter() {
  if (!teleprompterSession) return;
  paintTeleprompterPanel({
    phase: teleprompterSession.phase,
    wpm: teleprompterSession.wpm,
    fontSize: teleprompterSession.fontSize,
    leftText: teleprompterSession.phase === "ended" ? "" : timeLeftText(),
    countdown: teleprompterSession.countdownLeft,
    tucked: teleprompterSession.tucked,
    resumeProgress: teleprompterSession.resumeProgress,
    settings: teleprompterSession.settings,
    measuredWpm: measuredTeleprompterWpm(),
    statusText: teleprompterSession.phase === "playing" ? `Playing, ${teleprompterSession.wpm} words a minute` : STATUS_TEXT[teleprompterSession.phase] || ""
  });
}

export function paintTeleprompterToggles() {
  const on = Boolean(teleprompterSession);
  const button = el.teleprompterBtn;
  if (button) {
    button.setAttribute("aria-pressed", on ? "true" : "false");
    button.title = on
      ? "Leave the teleprompter — back to the normal Notes text"
      : "Teleprompter — the text scrolls by itself at the speed you set; touch it to pause";
  }
  teleprompterChangedHook?.();
}

// ── Starting and leaving ────────────────────────────────────────────────────

const panelHandlers = {
  action: (name) => onTeleprompterAction(name),
  setting: (key, value, options) => onTeleprompterSetting(key, value, options),
  // The PDF's teleprompter is taking the panel: this one is behind Cards or a
  // PDF by then, so nothing is landed on a note nobody is looking at.
  evict: () => exitTeleprompter({ land: false })
};

export function startTeleprompter() {
  const view = el.notesView;
  const stage = el.notesStage;
  if (teleprompterSession || !view || !stage) return false;
  if (!isNotesShown() || isNotesEditing() || !isDisplayed(view)) return false;
  const settings = readTeleprompterSettings();
  const notesFontPx = parseFloat(getComputedStyle(view).fontSize) || 16;
  // Where the reader is, before anything moves: the line they are reading, or
  // the very top, which the lead-in then puts in the band.
  const pagedBefore = isNotesPaged();
  const atTop = !pagedBefore && view.scrollTop <= 1;
  const anchor = atTop ? null : measureLineAnchor(view, readingLineY(view));
  teleprompterSession = {
    phase: "paused",
    deckKey: currentDeckKey(),
    settings,
    wpm: settings.wpm || measuredTeleprompterWpm() || TELEPROMPTER_FALLBACK_WPM,
    fontSize: settings.fontSize || clampToRange("fontSize", Math.round(notesFontPx * 1.25)),
    pagedBefore,
    focusSetByUs: false,
    pos: 0,
    lastWritten: 0,
    ease: 0,
    frame: 0,
    lastFrameAt: 0,
    wordsPerPx: 0,
    densityTarget: 0,
    screenWordsPerPx: 0,
    clock: newWordClock({ steady: true }),
    measuredAt: 0,
    subPixel: 0,
    subPixelOn: false,
    subPixelMotion: null,
    subPixelDropped: false,
    frameTimes: [],
    fraction: null,
    fractionRatio: devicePixelRatioNow(),
    lastDevice: NaN,
    cadence: newFrameCadence(),
    aheadIndex: -1,
    lambda: 0,
    lambdaGuess: 0,
    lambdaBase: null,
    moves: 0,
    leftFix: null,
    prose: null,
    playS: 0,
    paceHistory: newPaceHistory(),
    paceMoves: -1,
    paceScrollTop: 0,
    paceSegmentAt: 0,
    paceExactAt: 0,
    paceLast: null,
    paceStrays: 0,
    shownLeft: newShownTimeLeft(),
    shownMoves: 0,
    shownScrollTop: 0,
    shownTargetMissing: true,
    shownPlayS: 0,
    exactAt: 0,
    typeAt: 0,
    lineGap: 0,
    readingLine: 0,
    textTop: 0,
    idleSave: false,
    wasAway: false,
    holding: 1,
    lead: 0,
    pauseReason: null,
    lastInputAt: performance.now(),
    countdownLeft: 0,
    countdownTimer: 0,
    rewinding: false,
    watchTimer: 0,
    resumeProgress: null,
    tucked: false,
    wakeLock: null,
    wakeRequested: false,
    resizeObserver: null,
    runwayStale: false,
    handScrollAt: 0,
    capturedAt: 0
  };
  if (pagedBefore) setNotesPagedSuspended(true);
  view.classList.add("is-teleprompter");
  applyTeleprompterType(view);
  ensureTeleprompterPanel(stage, panelHandlers);
  relayoutTeleprompter();
  if (settings.focus && !isFocusModeActive()) {
    setFocusMode(true);
    teleprompterSession.focusSetByUs = true;
  }
  const owner = teleprompterSession;
  const landed = () => {
    if (teleprompterSession !== owner) return;
    teleprompterSession.holding = Math.max(0, teleprompterSession.holding - 1);
    resyncPosition();
  };
  if (atTop) {
    markProgrammaticNotesScroll();
    view.scrollTop = 0;
    requestAnimationFrame(landed);
  } else {
    keepLineAt(view, anchor, () => bandLineY(view), landed);
  }
  if (typeof ResizeObserver === "function") {
    teleprompterSession.resizeObserver = new ResizeObserver(() => {
      // Under the reader's own scroll — a finger down, or the fling it left —
      // only the band moves. On a phone the URL bar comes and goes as the note
      // is scrolled by hand, each time a resize, and resizing the lead-in then
      // (with the scrollTop write that keeps the text still through it) moved
      // the text under the finger and stopped the fling dead. The runway is
      // put right once the scroll has stopped (settleTeleprompterRunway).
      relayoutTeleprompter({ compensate: true, runway: !readerScrollingTeleprompter() });
      // A new width re-wraps the text: the words a pixel holds are new too.
      forgetTimeLeftLearning();
    });
    teleprompterSession.resizeObserver.observe(view);
  }
  teleprompterSession.watchTimer = setInterval(watchTeleprompter, WATCH_MS);
  view.addEventListener("wheel", onTeleprompterWheel, { passive: false });
  view.addEventListener("scroll", onTeleprompterScroll, { passive: true });
  paintTeleprompterToggles();
  if (settings.scroll === "manual") enterManualTeleprompter();
  else beginTeleprompterCountdown();
  return true;
}

// `land`: put the line the reader was on back where Notes keeps its reading
// line. Not when the note on screen is no longer the one that was read.
export function exitTeleprompter({ land = true } = {}) {
  if (!teleprompterSession) return;
  logPlayTime({ flush: true });
  const view = el.notesView;
  const ending = teleprompterSession;
  clearInterval(ending.watchTimer);
  clearInterval(ending.countdownTimer);
  stopTeleprompterFrames();
  letScreenSleep();
  ending.resizeObserver?.disconnect();
  view?.removeEventListener("wheel", onTeleprompterWheel);
  view?.removeEventListener("scroll", onTeleprompterScroll);
  if (view) stopGlide(view);
  const canLand = land && view && isDisplayed(view) && !isNotesEditing();
  const anchor = canLand ? measureLineAnchor(view, bandLineY(view)) : null;
  // Ended while the note is out of sight (the PDF's teleprompter taking the
  // panel from behind another tab). Taking the larger type off a hidden note
  // leaves its scrollTop measured on text that is no longer that size, so the
  // reader would come back somewhere else. Hand the place the session last
  // saved to the resume that runs when Notes is next shown — for this same
  // file only: on a file switch the new file's own resume owns that slot.
  const hiddenHere = !canLand && view && !isDisplayed(view)
    && currentDeckKey() === ending.deckKey
    && currentReadingAnchorDeckKey === ending.deckKey && currentReadingAnchor;
  if (hiddenHere) deferNotesResume(ending.deckKey, currentReadingAnchor);
  else if (canLand) saveTeleprompterPlace({ flush: true });
  teleprompterSession = null;
  closeTeleprompterSheet();
  removeTeleprompterPanel();
  if (view) {
    view.classList.remove("is-teleprompter");
    clearTeleprompterType(view);
  }
  if (ending.pagedBefore) {
    setNotesPagedSuspended(false);
    if (anchor?.block?.isConnected) revealInPagedNotes(anchor.block);
  } else if (anchor && view) {
    keepLineAt(view, anchor, () => readingLineY(view));
  }
  if (ending.focusSetByUs && isFocusModeActive()) setFocusMode(false);
  scheduleReadingAnchorCapture();
  paintTeleprompterToggles();
}

export function toggleTeleprompter() {
  if (teleprompterSession) exitTeleprompter();
  else startTeleprompter();
}

// ── Playing, pausing, the countdown and the end ─────────────────────────────

// Which pauses may carry on by themselves. A touch on the text always may;
// ❚❚ and Space ("button") may when the reader has asked for it. Another tab,
// the background ("away", "hidden"), and a pause nobody pressed for — leaving
// By hand, scrolling back up from the end ("still") — never do.
export function pauseCarriesOn(reason, resumeAfter) {
  return reason === "reader" || (reason === "button" && resumeAfter === "any");
}

function beginTeleprompterCountdown() {
  if (!teleprompterSession) return;
  clearInterval(teleprompterSession.countdownTimer);
  const seconds = teleprompterSession.settings.countdown;
  if (!seconds) {
    playTeleprompter();
    return;
  }
  teleprompterSession.phase = "countdown";
  teleprompterSession.countdownLeft = seconds;
  teleprompterSession.resumeProgress = null;
  teleprompterSession.countdownTimer = setInterval(() => {
    if (!teleprompterSession) return;
    teleprompterSession.countdownLeft -= 1;
    if (teleprompterSession.countdownLeft <= 0) playTeleprompter();
    else paintTeleprompter();
  }, 1000);
  paintTeleprompter();
}

function playTeleprompter() {
  if (!teleprompterSession) return;
  clearInterval(teleprompterSession.countdownTimer);
  teleprompterSession.countdownTimer = 0;
  teleprompterSession.phase = "playing";
  teleprompterSession.pauseReason = null;
  teleprompterSession.resumeProgress = null;
  teleprompterSession.tucked = false;
  teleprompterSession.lastFrameAt = 0;
  resyncPosition();
  rebaseWordClock(teleprompterSession.clock, { measure: true });
  // The paragraphs seen since the speed was set, taken up now rather than
  // while the text moves.
  if (teleprompterSession.wordsPerPx && teleprompterSession.prose) teleprompterSession.wordsPerPx = proseWordsPerPx();
  holdScreenAwake();
  scheduleTeleprompterFrame();
  paintTeleprompter();
}

// `reason`: "button" (❚❚, Space) eases to a stop; "reader" (a press on the
// text), "away" (another tab, Home) and "hidden" (the app in the background)
// stop dead. Only "reader" may carry on by itself.
export function pauseTeleprompter(reason = "button") {
  if (!teleprompterSession || (teleprompterSession.phase !== "playing" && teleprompterSession.phase !== "countdown")) return;
  logPlayTime({ flush: true });
  clearInterval(teleprompterSession.countdownTimer);
  teleprompterSession.countdownTimer = 0;
  teleprompterSession.phase = "paused";
  teleprompterSession.pauseReason = reason;
  teleprompterSession.lastInputAt = performance.now();
  teleprompterSession.resumeProgress = null;
  if (reason !== "button" || reducedMotion()) {
    stopTeleprompterFrames();
    teleprompterSession.ease = 0;
  }
  letScreenSleep();
  // The loop announces each of its frames as the app's own scroll, so nothing
  // was saving where the reader had got to; this is where they are now —
  // taken now, before the press that paused can hide the note (see
  // saveTeleprompterPlace). An eased stop ("button") is still moving, so the
  // capture after it settles stays as well.
  saveTeleprompterPlace({ flush: reason === "hidden" || reason === "away" });
  scheduleReadingAnchorCapture();
  paintTeleprompter();
}

function teleprompterAtEnd(view) {
  return view.scrollTop >= view.scrollHeight - view.clientHeight - teleprompterLineHeight(view);
}

export function resumeTeleprompter() {
  if (!teleprompterSession || teleprompterSession.phase === "manual") return;
  // From the end, Space starts again from the top — unless the reader has
  // since scrolled back up to something, which is where they meant.
  if (teleprompterSession.phase === "ended") {
    if (el.notesView && !teleprompterAtEnd(el.notesView)) playTeleprompter();
    else restartTeleprompter();
    return;
  }
  if (teleprompterSession.phase === "playing") return;
  if (teleprompterSession.phase === "paused") playFromPause();
  else playTeleprompter();
}

// From a pause, back up the lines the reader asked for first — a short glide,
// then the text moves on from there. A scroll of the reader's own during the
// glide ends it (band-steps drops `done`), and the text stays paused.
function playFromPause() {
  const session = teleprompterSession;
  const view = el.notesView;
  if (!session || session.rewinding) return;
  const lines = session.settings.rewind;
  if (!(lines > 0) || !view) {
    playTeleprompter();
    return;
  }
  session.rewinding = true;
  session.resumeProgress = null;
  glideScrollTo(view, teleprompterStepTarget(view, -lines), {
    done: () => {
      if (teleprompterSession !== session) return;
      session.rewinding = false;
      if (session.phase === "paused") playTeleprompter();
    }
  });
}

function restartTeleprompter() {
  const view = el.notesView;
  if (!teleprompterSession || !view) return;
  markProgrammaticNotesScroll();
  view.scrollTop = 0;
  resyncPosition();
  beginTeleprompterCountdown();
}

function finishTeleprompter() {
  if (!teleprompterSession) return;
  logPlayTime({ flush: true });
  teleprompterSession.phase = "ended";
  teleprompterSession.pauseReason = null;
  // Whatever comes next — ↺ from the top, a scroll back up — starts the
  // count afresh rather than up from the 0:00 it reached.
  resetShownTimeLeft(teleprompterSession.shownLeft);
  stopTeleprompterFrames();
  letScreenSleep();
  saveTeleprompterPlace({ flush: true });
  paintTeleprompter();
}

function togglePlayTeleprompter() {
  if (!teleprompterSession || teleprompterSession.phase === "manual") return;
  if (teleprompterSession.phase === "playing") pauseTeleprompter("button");
  else resumeTeleprompter();
}

// Scrolling by hand: the loop stops where it is, and nothing will start it
// again until the reader chooses "By itself".
function enterManualTeleprompter() {
  const session = teleprompterSession;
  if (!session) return;
  clearInterval(session.countdownTimer);
  session.countdownTimer = 0;
  stopTeleprompterFrames();
  session.ease = 0;
  session.phase = "manual";
  session.pauseReason = null;
  session.resumeProgress = null;
  holdScreenAwake();
  paintTeleprompter();
}

// Back to "By itself", paused: ▶ is there to press, and nothing moves before
// the reader does.
function leaveManualTeleprompter() {
  const session = teleprompterSession;
  if (!session || session.phase !== "manual") return;
  session.phase = "paused";
  session.pauseReason = "still";
  session.lastInputAt = performance.now();
  letScreenSleep();
  saveTeleprompterPlace();
  paintTeleprompter();
}

function applyTeleprompterScrollMode() {
  if (!teleprompterSession) return;
  if (teleprompterSession.settings.scroll === "manual") {
    if (teleprompterSession.phase !== "manual") enterManualTeleprompter();
  } else {
    leaveManualTeleprompter();
  }
}

// ── While it is open ────────────────────────────────────────────────────────

// Something the reader is in the middle of: a finger down, a selection being
// made or held, a highlight's menu, a dialog. The bar gets out of the way of
// all of these while paused, and none of them is a moment to carry on.
function teleprompterReaderBusy() {
  return readerTouchDown()
    || touchGestureHoldsSurface()
    || selectionGestureIsLive()
    || isSelectionAdjusting()
    || Boolean(el.selectionFloat && !el.selectionFloat.hidden)
    || notesSelectionHoldsText()
    || Boolean(touchSelectionRange())
    || isMarkMenuOpen()
    || isAdjustHandlesOpen()
    || isHighlightNoteEditorOpen()
    || anyModalOpen()
    || isNotesHeadMoreOpen();
}

// The reader moving the note themselves: a finger on it, or a scroll that is
// not the loop's within the last moment (a fling still coasting, the wheel, a
// glide from the keys).
const HAND_SCROLL_QUIET_MS = 200;

function onTeleprompterScroll() {
  if (teleprompterSession && !notesAutoScrolling()) teleprompterSession.handScrollAt = performance.now();
}

function readerScrollingTeleprompter() {
  return readerTouchDown() || performance.now() - (teleprompterSession?.handScrollAt || 0) < HAND_SCROLL_QUIET_MS;
}

// ── Between frames, while it plays ──────────────────────────────────────────
//
// Everything that measures the note runs here, from the watch, and never in
// the frame that moves the text: the density at the band, the progress row
// (whose own scroll listener stands aside while the loop runs — src/main.js),
// and the next span of a long note, built a few screens before the band gets
// there.
const AHEAD_SCREENS = 3;

function measureBetweenFrames() {
  const session = teleprompterSession;
  const view = el.notesView;
  if (!session || !view) return;
  const now = performance.now();
  if (session.wordsPerPx && now - session.measuredAt >= DENSITY_MS) {
    measureTeleprompterDensity(view);
    session.measuredAt = now;
  }
  noteNotesScroll();
  buildAheadOfBand(view);
}

function buildAheadOfBand(view) {
  const session = teleprompterSession;
  const plan = notesLazyPlan(view);
  if (!plan?.chunks?.length || session.aheadIndex >= 0) return;
  const bottom = view.getBoundingClientRect().top + view.clientHeight;
  const reach = bottom + view.clientHeight * AHEAD_SCREENS;
  const { chunks, built } = plan;
  // The first chunk that ends below the foot of the screen.
  let lo = 0;
  let hi = chunks.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (chunks[mid].getBoundingClientRect().bottom > bottom) hi = mid;
    else lo = mid + 1;
  }
  for (let i = lo; i < chunks.length; i += 1) {
    if (built[i]) continue;
    const top = chunks[i].getBoundingClientRect().top;
    // On screen already, the observer's to build; or not near yet.
    if (top <= bottom || top > reach) return;
    session.aheadIndex = i;
    const owner = session;
    const run = () => {
      owner.aheadIndex = -1;
      if (teleprompterSession !== owner || owner.phase !== "playing" || notesLazyPlan(view) !== plan) return;
      buildNotesLazySpanAhead(view, i);
    };
    if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: 1000 });
    else setTimeout(run, 0);
    return;
  }
}

function settleTeleprompterRunway() {
  if (teleprompterSession?.runwayStale && !readerScrollingTeleprompter()) relayoutTeleprompter({ compensate: true });
}

function watchTeleprompter() {
  if (!teleprompterSession) return;
  // A different note, or the raw editor: the place this session was keeping
  // is not on screen any more, and neither is anything to keep it for.
  if (currentDeckKey() !== teleprompterSession.deckKey || isNotesEditing()) {
    exitTeleprompter({ land: false });
    return;
  }
  if (!isNotesShown() || !isDisplayed(el.notesView) || document.hidden) {
    if (teleprompterSession.phase === "manual") {
      if (!teleprompterSession.wasAway) letScreenSleep();
      teleprompterSession.wasAway = true;
    } else {
      pauseTeleprompter(document.hidden && isDisplayed(el.notesView) && isNotesShown() ? "hidden" : "away");
    }
    return;
  }
  settleTeleprompterRunway();
  if (teleprompterSession.phase === "manual") {
    // Back from another tab or the background: the browser let go of the
    // screen lock there, so it is asked for again — once, not every tick.
    if (teleprompterSession.wasAway) {
      teleprompterSession.wasAway = false;
      holdScreenAwake();
    }
    teleprompterSession.tucked = teleprompterReaderBusy();
    paintTeleprompter();
    return;
  }
  // Scrolled back up from the end: the bar offers ▶ again rather than only
  // "From the top".
  if (teleprompterSession.phase === "ended" && !teleprompterAtEnd(el.notesView)) {
    teleprompterSession.phase = "paused";
    teleprompterSession.pauseReason = "still";
  }
  if (teleprompterSession.phase !== "paused") {
    if (teleprompterSession.phase === "playing") {
      measureBetweenFrames();
      recordTeleprompterPace();
      logPlayTime();
      if (performance.now() - teleprompterSession.capturedAt >= PLAY_CAPTURE_MS) savePlaceWhenIdle();
      paintTeleprompter();
    }
    return;
  }
  const busy = teleprompterReaderBusy();
  teleprompterSession.tucked = busy;
  const wait = teleprompterSession.settings.autoResume * 1000;
  // A backing-up glide another move ended (a key's own glide, the reader's
  // scroll): nothing will call its `done`, so the flag is let go here.
  if (teleprompterSession.rewinding && pendingGlidePx(el.notesView) === 0) teleprompterSession.rewinding = false;
  if (teleprompterSession.rewinding) {
    teleprompterSession.resumeProgress = null;
  } else if (pauseCarriesOn(teleprompterSession.pauseReason, teleprompterSession.settings.resumeAfter) && wait > 0 && !isTeleprompterSheetOpen()) {
    const now = performance.now();
    if (busy) teleprompterSession.lastInputAt = now;
    teleprompterSession.resumeProgress = Math.min(1, (now - teleprompterSession.lastInputAt) / wait);
    if (teleprompterSession.resumeProgress >= 1) {
      playFromPause();
      return;
    }
  } else {
    teleprompterSession.resumeProgress = null;
  }
  paintTeleprompter();
}

// ── The bar and the sheet ───────────────────────────────────────────────────

function changeTeleprompterSpeed(delta) {
  if (!teleprompterSession) return;
  setTeleprompterSetting("wpm", teleprompterSession.wpm + delta, { commit: true });
}

function changeTeleprompterSize(delta) {
  if (!teleprompterSession) return;
  setTeleprompterSetting("fontSize", teleprompterSession.fontSize + delta, { commit: true });
}

// ── Steps by the line ───────────────────────────────────────────────────────
//
// ↑ ↓ ← →, the page keys and a mouse wheel's clicks (src/notes/band-steps.js):
// so many of the note's own lines, ending with one on the band. A line is on
// the band when its middle is where the band's first whole line has its
// middle — the band's top, plus half of whatever it has over its whole lines,
// plus half a line.

function bandSlotMiddle(view) {
  const geometry = bandGeometry(view);
  const whole = Math.max(1, Math.floor(teleprompterSession.settings.bandSize));
  return {
    line: geometry.line,
    mid: view.getBoundingClientRect().top + geometry.bandTop
      + Math.max(0, (geometry.bandHeight - whole * geometry.line) / 2) + geometry.line / 2
  };
}

// Down the left edge of the text under the band, where every line starts —
// a short last line of a paragraph does not reach the middle.
function lineProbeX(view, y) {
  const block = notesBlockAtReadingLineGeometric(y);
  const box = (block && view.contains(block) ? block : view).getBoundingClientRect();
  return box.left + Math.min(6, Math.max(1, box.width / 4));
}

// The scrollTop that puts the `lines`-th line after (or, negative, before)
// the one on the band onto the band — counted from where a glide under way is
// going. 0 lines is the nearest line. A step past what is on screen is taken
// at the line height, and set right when it lands (alignTeleprompterToBand).
function teleprompterStepTarget(view, lines) {
  const { line, mid } = bandSlotMiddle(view);
  const pending = pendingGlidePx(view);
  const at = mid + pending;
  const box = view.getBoundingClientRect();
  const x = lineProbeX(view, mid);
  let delta = pending + lines * line;
  if (lines > 0) {
    const middles = lineMiddlesBetween(x, at + 2, box.top + view.clientHeight - 2, line);
    if (middles.length >= lines) delta = middles[lines - 1] - mid;
  } else if (lines < 0) {
    // From the top of the screen: a gap between paragraphs can be taller than
    // the lines it is counted in.
    const middles = lineMiddlesBetween(x, box.top + 1, at - 2, line);
    if (middles.length >= -lines) delta = middles[middles.length + lines] - mid;
  } else {
    const middles = lineMiddlesBetween(x, mid - line * 0.75, mid + line * 0.75, line);
    if (!middles.length) return view.scrollTop;
    delta = middles.reduce((best, middle) => (Math.abs(middle - mid) < Math.abs(best - mid) ? middle : best)) - mid;
  }
  return Math.max(0, Math.min(view.scrollHeight - view.clientHeight, view.scrollTop + delta));
}

function alignTeleprompterToBand() {
  const view = el.notesView;
  if (!teleprompterSession || !view || teleprompterSession.phase === "playing") return;
  const target = teleprompterStepTarget(view, 0);
  if (Math.abs(target - view.scrollTop) >= 1) glideScrollTo(view, target);
}

// Playing, the step is made at once and the loop carries on from it, as it
// follows any other move; otherwise it glides.
function stepTeleprompterLines(lines) {
  const view = el.notesView;
  if (!teleprompterSession || !view) return;
  const target = teleprompterStepTarget(view, lines);
  if (teleprompterSession.phase === "playing" || teleprompterSession.phase === "countdown") {
    stopGlide(view);
    markProgrammaticNotesScroll();
    view.scrollTop = target;
    resyncPosition();
  } else {
    glideScrollTo(view, target);
  }
  if (teleprompterSession.phase === "ended" && lines < 0) {
    teleprompterSession.phase = "paused";
    teleprompterSession.pauseReason = "still";
    paintTeleprompter();
  }
}

// A screen, less two lines so the eye has somewhere to pick up from: the last
// line on screen comes to the band going down. Going up, the lines it lands on
// are not drawn yet to count, so it is a screen's height, set onto the band
// once it is there.
function pageTeleprompter(direction) {
  const view = el.notesView;
  if (!teleprompterSession || !view) return;
  if (teleprompterSession.phase === "playing" || teleprompterSession.phase === "countdown") pauseTeleprompter("reader");
  const { line, mid } = bandSlotMiddle(view);
  const box = view.getBoundingClientRect();
  if (direction > 0) {
    const at = mid + pendingGlidePx(view);
    const middles = lineMiddlesBetween(lineProbeX(view, mid), at + 2, box.top + view.clientHeight - line, line);
    if (middles.length) {
      glideScrollTo(view, view.scrollTop + middles[middles.length - 1] - mid);
      return;
    }
  }
  const jump = Math.max(line, view.clientHeight - 2 * line);
  glideScrollTo(view, view.scrollTop + pendingGlidePx(view) + direction * jump, { done: alignTeleprompterToBand });
}

function jumpTeleprompterTo(end) {
  const view = el.notesView;
  if (!teleprompterSession || !view) return;
  if (teleprompterSession.phase === "playing" || teleprompterSession.phase === "countdown") pauseTeleprompter("reader");
  stopGlide(view);
  view.scrollTop = end ? view.scrollHeight - view.clientHeight : 0;
}

// A click of a mouse wheel over the note: whole lines onto the band. Only
// while a session is open (added and taken off with it), so the note's
// ordinary scrolling keeps its passive listeners. A trackpad, and anything
// else the wheel test is not sure of, scrolls as the browser does.
function onTeleprompterWheel(event) {
  if (!teleprompterSession || !isNotchedWheel(event) || teleprompterPanelContains(event.target)) return;
  event.preventDefault();
  // A press of the wheel while it plays has already paused it (onReaderWheel,
  // in the capture phase), so this glides.
  stepTeleprompterLines(wheelNotches(event) * WHEEL_LINES);
}

function onTeleprompterAction(name) {
  if (!teleprompterSession) return;
  if (name === "play") togglePlayTeleprompter();
  else if (name === "again") restartTeleprompter();
  else if (name === "exit") exitTeleprompter();
  else if (name === "slower") changeTeleprompterSpeed(-teleprompterSession.settings.speedStep);
  else if (name === "faster") changeTeleprompterSpeed(teleprompterSession.settings.speedStep);
  else if (name === "smaller") changeTeleprompterSize(-teleprompterSession.settings.sizeStep);
  else if (name === "bigger") changeTeleprompterSize(teleprompterSession.settings.sizeStep);
  else if (name === "settings") toggleTeleprompterSheet();
  else if (name === "sheet-close") closeTeleprompterSheet();
  else if (name === "use-my-speed") {
    const mine = measuredTeleprompterWpm();
    if (mine) setTeleprompterSetting("wpm", mine, { commit: true });
  } else if (name === "reset") resetTeleprompterSettings();
  paintTeleprompter();
}

function onTeleprompterSetting(key, value, { commit = true } = {}) {
  setTeleprompterSetting(key, value, { commit });
}

const TYPE_KEYS = new Set(["fontSize", "lineHeight", "width", "font"]);

// One setting, applied to the open session at once and kept when `commit` (a
// slider is previewed on every `input` and kept on `change`).
function setTeleprompterSetting(key, value, { commit = true } = {}) {
  if (!teleprompterSession) return;
  const view = el.notesView;
  let next = value;
  if (TELEPROMPTER_RANGES[key]) {
    next = clampToRange(key, value);
    if (next === null) return;
  }
  if (key === "wpm") {
    if (next !== teleprompterSession.wpm) {
      rebaseWordClock(teleprompterSession.clock, { measure: true });
      forgetPaceHistory();
    }
    teleprompterSession.wpm = next;
  } else if (key === "fontSize") {
    if (next !== teleprompterSession.fontSize) {
      holdBandPlace(() => {
        teleprompterSession.fontSize = next;
        applyTeleprompterType(view);
        relayoutTeleprompter();
      });
    }
  } else if (TYPE_KEYS.has(key) || key === "bandPos" || key === "bandSize") {
    if (teleprompterSession.settings[key] !== next) {
      holdBandPlace(() => {
        teleprompterSession.settings = { ...teleprompterSession.settings, [key]: next };
        applyTeleprompterType(view);
        relayoutTeleprompter();
      });
    }
  } else {
    teleprompterSession.settings = { ...teleprompterSession.settings, [key]: next };
    if (key === "dim" || key === "band") relayoutTeleprompter();
    if (key === "scroll") applyTeleprompterScrollMode();
    if (key === "focus") {
      if (next && !isFocusModeActive()) {
        setFocusMode(true);
        teleprompterSession.focusSetByUs = true;
      } else if (!next && teleprompterSession.focusSetByUs && isFocusModeActive()) {
        setFocusMode(false);
        teleprompterSession.focusSetByUs = false;
      }
    }
    if (key === "wake") {
      if (!next) letScreenSleep();
      else if (teleprompterSession.phase === "playing") holdScreenAwake();
    }
  }
  if (commit) {
    const stored = { ...teleprompterSession.settings };
    if (key === "wpm") stored.wpm = teleprompterSession.wpm;
    if (key === "fontSize") stored.fontSize = next;
    teleprompterSession.settings = writeTeleprompterSettings({ ...readTeleprompterSettings(), ...stored });
  }
  paintTeleprompter();
}

function resetTeleprompterSettings() {
  if (!teleprompterSession) return;
  const view = el.notesView;
  const defaults = writeTeleprompterSettings({});
  holdBandPlace(() => {
    teleprompterSession.settings = defaults;
    teleprompterSession.wpm = measuredTeleprompterWpm() || TELEPROMPTER_FALLBACK_WPM;
    // A quarter up on what Notes itself is set to, read off the root because
    // the note's own value is the teleprompter's.
    const rootSize = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--notes-font-size")) || 16;
    teleprompterSession.fontSize = clampToRange("fontSize", Math.round(rootSize * 1.25));
    applyTeleprompterType(view);
    relayoutTeleprompter();
  });
  applyTeleprompterScrollMode();
}

// ── Input ───────────────────────────────────────────────────────────────────

function onReaderPress(event) {
  if (!teleprompterSession) return;
  teleprompterSession.lastInputAt = performance.now();
  if (teleprompterPanelContains(event.target)) {
    wakeTeleprompterBar();
    return;
  }
  if (teleprompterSession.phase === "playing" || teleprompterSession.phase === "countdown") pauseTeleprompter("reader");
  // Backing up before it carries on: a touch stops that too, and it stays
  // paused — the reader's hand is on the text.
  else if (teleprompterSession.rewinding) {
    if (el.notesView) stopGlide(el.notesView);
    teleprompterSession.rewinding = false;
  }
}

function onReaderWheel(event) {
  if (!teleprompterSession) return;
  teleprompterSession.lastInputAt = performance.now();
  if (teleprompterPanelContains(event.target)) return;
  if (el.notesStage?.contains(event.target)) onReaderPress(event);
}

// Keys only while the teleprompter is on screen, never in a field, never with
// a modifier (Ctrl+. and Ctrl+Q belong to src/main.js), never over a dialog.
// Escape is not here: it goes through closeTopmostOverlay like every other
// layer (src/ui/back-gesture.js), except out of the sheet's own sliders, where
// main.js's handler never sees it.
function onTeleprompterKey(event) {
  if (!teleprompterSession || !teleprompterOnScreen()) return;
  const target = event.target;
  if (event.key === "Escape") {
    if (isTeleprompterSheetOpen() && teleprompterPanelContains(target)) {
      event.preventDefault();
      event.stopPropagation();
      closeTeleprompterSheet();
    }
    return;
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (target?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable='false'])")) return;
  if (anyModalOpen()) return;
  teleprompterSession.lastInputAt = performance.now();
  const act = (fn) => {
    event.preventDefault();
    fn();
  };
  const manual = teleprompterSession.phase === "manual";
  // The keys move the note, whatever has the focus: they used to be left to
  // the browser, which scrolls only the element the keyboard is on — after a
  // press on the bar, that button, and nothing moved.
  switch (event.key) {
    case " ":
    case "Spacebar":
      // A focused button, link or cloze takes its own Space.
      if (target?.closest?.("button, a, .cloze, [role='button']")) return;
      if (manual) act(() => pageTeleprompter(event.shiftKey ? -1 : 1));
      else act(togglePlayTeleprompter);
      return;
    // ↑ ↓ a line; with Shift, the speed.
    case "ArrowUp":
      if (!event.shiftKey) act(() => stepTeleprompterLines(-1));
      else if (!manual) act(() => changeTeleprompterSpeed(teleprompterSession.settings.speedStep));
      return;
    case "ArrowDown":
      if (!event.shiftKey) act(() => stepTeleprompterLines(1));
      else if (!manual) act(() => changeTeleprompterSpeed(-teleprompterSession.settings.speedStep));
      return;
    case "ArrowLeft": act(() => stepTeleprompterLines(-teleprompterSession.settings.lineStep)); return;
    case "ArrowRight": act(() => stepTeleprompterLines(teleprompterSession.settings.lineStep)); return;
    case "+":
    case "=": act(() => changeTeleprompterSize(teleprompterSession.settings.sizeStep)); return;
    case "-":
    case "_": act(() => changeTeleprompterSize(-teleprompterSession.settings.sizeStep)); return;
    case "PageUp": act(() => pageTeleprompter(-1)); return;
    case "PageDown": act(() => pageTeleprompter(1)); return;
    case "Home": act(() => jumpTeleprompterTo(false)); return;
    case "End": act(() => jumpTeleprompterTo(true)); return;
    default:
  }
}

export function initTeleprompter() {
  // Another file opening ends the session now, before its note is rendered —
  // see onDeckSwap.
  onDeckSwap(() => exitTeleprompter({ land: false }));
  // Capture phase, so the stop lands before any surface's own handler — above
  // all touch-selection's press timer (see the header).
  document.addEventListener("pointerdown", onReaderPress, { capture: true, passive: true });
  document.addEventListener("touchstart", onReaderPress, { capture: true, passive: true });
  document.addEventListener("wheel", onReaderWheel, { capture: true, passive: true });
  document.addEventListener("keydown", onTeleprompterKey, { capture: true });
  // Dragging a selection's handles moves no pointer the listeners above see
  // after the first touch, but it changes the selection: still the reader at
  // work, so the wait before carrying on starts again.
  document.addEventListener("selectionchange", () => {
    if (teleprompterSession) teleprompterSession.lastInputAt = performance.now();
  });
  document.addEventListener("visibilitychange", () => {
    if (teleprompterSession && document.hidden) pauseTeleprompter("hidden");
  });
  el.teleprompterBtn?.addEventListener("click", () => toggleTeleprompter());
  paintTeleprompterToggles();
}
