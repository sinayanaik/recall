// ── The Map: the Notes as boxes and lines ─────────────────────────────────
//
// A view of the Notes (◇ Map, beside the Notes' tab), drawn again from their
// words every time they change: the headings as a tree around the file's
// title, their items, bold terms and highlights as small boxes, and lines for
// the [[#…]] links between them and for a heading named in another section.
// See src/notes/map-model.js for what becomes what, src/notes/map-layout.js
// for where it goes, and src/notes/map-edit.js for a link drawn here becoming a
// link in the Notes.
//
// What the reader does on it:
//   press a box        the Notes go there (opened beside the Map if they are
//                      not on screen), and the box is picked
//   double-press       folds the box's branch, or opens it
//   drag a box         moves it and its branch; kept (meta.notesMap.off)
//   drag its → handle  onto another box: a link, written into the Notes
//   L, then a box      the same from the keyboard: a link from the picked box
//   press a line       a link: Label…, Show in the Notes, Delete link;
//                      a dashed one (a mention): Make it a link, Show in the Notes
//   drag the paper     pans; the wheel pans, Ctrl+wheel or a pinch zooms
//   F, +, −, 0         fit, zoom in, zoom out, reset the zoom
//   /, or Find         finds words on the Map; Enter and Shift+Enter step
//
// With the Notes beside it, the box of the section being read wears a ring and
// is kept in view (mapMarkHere).
//
// Kept for each file, in meta.notesMap: `off` (each dragged box's nudge), `side`
// (which side of the centre the branches it was in hang on) and `fold` (the
// folded branches). Kept on this device: which boxes are drawn
// (Leaves, Summaries, Mentions), recall:notes-map-v1.

import { el } from "../core/dom.js?v=__BUILD__";
import { notesAutoScrolling } from "../core/gesture.js?v=__BUILD__";
import { state } from "../core/state.js?v=__BUILD__";
import { readerNotesBody } from "../format/notes-fence.js?v=__BUILD__";
import { renderTargetConfig } from "../format/render-toolbar.js?v=__BUILD__";
import { scheduleDeckAutosave } from "../storage/deck-store.js?v=__BUILD__";
import { showToast } from "../ui/feedback.js?v=__BUILD__";
import { isPartShown } from "../ui/split-parts.js?v=__BUILD__";
import { openSplitPart, setViewMode } from "../ui/view-mode.js?v=__BUILD__";
import { notesAnchorPlainText } from "./anchor-text.js?v=__BUILD__";
import { textareaOffsetFromScroll } from "./caret.js?v=__BUILD__";
import { revealNotesCaretAt } from "./caret-line.js?v=__BUILD__";
import { isLiveNotesEditing, liveRevealAt, liveSelectionRect } from "./notes-editor.js?v=__BUILD__";
import { findRenderedNoteRange, resolveRawNoteIndex, revealNoteAnchor, revealRenderedNoteRange } from "./anchors.js?v=__BUILD__";
import { activeChapterIndex } from "./paged-view.js?v=__BUILD__";
import { NOTES_BLOCK_SELECTOR, notesBlockForRawOffset } from "./raw-offset.js?v=__BUILD__";
import { rawEditorValueFor } from "./notes-edit-split.js?v=__BUILD__";
import { pushNotesUndo, undoNotes } from "./notes-history.js?v=__BUILD__";
import { isNotesEditing } from "./notes-view.js?v=__BUILD__";
import { newerReadingPosition, resumePositionForOpen } from "./reading-position.js?v=__BUILD__";
import { currentDeckKey, currentReadingAnchor, currentReadingAnchorDeckKey, rawOffsetForCurrentNotesScroll } from "./scroll-anchor.js?v=__BUILD__";
import { ensureNotesHeadingIds, flashNotesHeading, scrollNotesHeadingIntoView } from "./toc.js?v=__BUILD__";
import { addMapLink, mapLinkAddress, relabelMapLink, removeMapLink } from "./map-edit.js?v=__BUILD__";
import { mapFindMatches, mapFoldsOver, mapSectionAt } from "./map-find.js?v=__BUILD__";
import { mapInlineHtml } from "./map-inline.js?v=__BUILD__";
import { layoutMap, routeCross, treePath } from "./map-layout.js?v=__BUILD__";
import {
  MAP_EDGE_LINK, MAP_EDGE_MENTION, MAP_EDGE_TREE, MAP_KIND_HEADING, MAP_KIND_ITEM,
  MAP_KIND_MARK, MAP_KIND_ROOT, MAP_KIND_TERM, MAP_LEAF_KINDS, MAP_ROOT_KEY, mapDefaultFolds, mapJumpNeedles, mapJumpWordEnd,
  mapSubtreeKeys, mapSummaryShown, notesMapModel
} from "./map-model.js?v=__BUILD__";

const MAP_PREFS_KEY = "recall:notes-map-v1";
const MAP_SVG_NS = "http://www.w3.org/2000/svg";
const MAP_MIN_SCALE = 0.12;
// Fit goes as far out as the whole Map needs, however long the note, and the
// zooms then reach as far (mapWholeScale). It used to stop at MAP_MIN_SCALE, and
// Fit left most of a long note off the screen.
const MAP_FIT_MIN_SCALE = 0.005;
const MAP_MAX_SCALE = 2.5;
const MAP_DRAG_SLOP = 4;
const MAP_WATCH_MS = 400;
const MAP_REPAINT_DEBOUNCE_MS = 220;

// ── This device's choices ─────────────────────────────────────────────────

function mapReadPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(MAP_PREFS_KEY) || "{}");
    return {
      leaves: raw.leaves !== false,
      summaries: raw.summaries !== false,
      mentions: raw.mentions !== false,
      // Read (👁) or arrange (✎). Never chosen on this device: a touch screen
      // starts reading — a thumb scrolling the Map should not move its boxes —
      // and a mouse starts arranging.
      read: typeof raw.read === "boolean" ? raw.read : mapTouchFirst()
    };
  } catch {
    return { leaves: true, summaries: true, mentions: true, read: mapTouchFirst() };
  }
}

function mapTouchFirst() {
  try { return Boolean(window.matchMedia?.("(pointer: coarse)").matches); } catch { return false; }
}

let mapPrefs = mapReadPrefs();

function mapWritePrefs() {
  try { localStorage.setItem(MAP_PREFS_KEY, JSON.stringify(mapPrefs)); } catch { /* private mode */ }
}

// ── This file's choices (meta.notesMap) ───────────────────────────────────

function mapMeta() {
  const raw = state.meta?.notesMap;
  return raw && typeof raw === "object" ? raw : null;
}

// What the file has, by the boxes' keys as they are now: { off, side, fold },
// `fold` null when no branch was ever folded by hand. A file saved before v 2
// has the keys boxes had then (a node's `oldKey`, src/notes/map-model.js), which
// differ only where a title is not in a–z; the next write puts them right.
const MAP_META_VERSION = 2;

function mapSaved(model) {
  const meta = mapMeta() || {};
  const table = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
  const saved = { off: table(meta.off), side: table(meta.side), fold: Array.isArray(meta.fold) ? meta.fold : null };
  if (Number(meta.v) >= MAP_META_VERSION || !model) return saved;
  const now = new Map(model.nodes.map((node) => [node.oldKey || node.key, node.key]));
  const renamed = (value) => Object.fromEntries(Object.entries(value).map(([key, v]) => [now.get(key) || key, v]));
  return { off: renamed(saved.off), side: renamed(saved.side), fold: saved.fold && saved.fold.map((key) => now.get(key) || key) };
}

// The folded branches: the file's own, or — a Map never folded by hand — what a
// big Map opens folded at.
function mapFolds(model) {
  return new Set(mapSaved(model).fold || mapDefaultFolds(model, { leaves: mapPrefs.leaves }));
}

// The branches Find has opened to show what it found: open on the screen only,
// and one match's at a time, so that looking for something changes nothing in
// the file and does not leave the whole Map open behind it.
let mapFindOpened = new Set();

// Written to the file, the keys the Notes no longer have dropped.
function mapWriteMapMeta(patch, model) {
  const saved = mapSaved(model);
  const known = new Set(model.nodes.map((node) => node.key));
  const next = { ...(mapMeta() || {}), ...saved, ...patch, v: MAP_META_VERSION };
  next.off = Object.fromEntries(Object.entries(next.off).filter(([key, value]) => known.has(key)
    && Array.isArray(value) && (Math.round(value[0]) || Math.round(value[1]))).map(([key, value]) => [key, [Math.round(value[0]), Math.round(value[1])]]));
  next.side = Object.fromEntries(Object.entries(next.side).filter(([key, value]) => known.has(key) && (value === 1 || value === -1)));
  if (!Object.keys(next.off).length) delete next.off;
  if (!Object.keys(next.side).length) delete next.side;
  if (next.fold) next.fold = next.fold.filter((key) => known.has(key));
  else delete next.fold;
  state.meta = { ...(state.meta || {}), notesMap: next };
  // The app's own autosave, not a timer of the Map's: that one is flushed
  // before a file is left, before a sync reads the library and on pagehide. A
  // private timer was none of those — a fold or a drag followed within its
  // delay by opening another file or closing the tab was lost, and the timer
  // then saved whichever file was open by then.
  scheduleDeckAutosave();
}

// ── What is on screen ─────────────────────────────────────────────────────

const mapUi = {
  built: false,
  stage: null,
  viewport: null,
  world: null,
  svg: null,
  svgOver: null,
  nodeLayer: null,
  empty: null,
  status: null,
  popover: null,
  find: null, // Find's own bar: { bar, input, count, back, next }
  head: null,
  more: null,
  toggles: {}
};

// fitMode: how the view was last set — "auto" (opened, readable), "whole"
// (Fit), or null once the reader has moved or zoomed it themselves. It decides
// what a change in the pane's size does (mapOnViewportResize).
const mapView = { scale: 1, tx: 0, ty: 0, deckKey: "", fitted: false, fitMode: null };

// `layoutKey`, `edgesKey`: what the layout and the lines on screen were made
// from, so that a paint does again only what has changed (mapPaintMap).
let mapCurrent = {
  source: null,
  model: null,
  layout: null,
  sizes: new Map(),
  elements: new Map(),
  visible: () => true,
  edges: [],
  folds: new Set(),
  layoutKey: "",
  edgesKey: ""
};

// The side every top-level branch is on, kept while the file is open so that an
// edit never throws one across the centre (layoutMap's `sides`). Let go when the
// Map is laid out afresh: on opening, Fold all, Open all, Reset layout.
let mapSides = {};

let mapPickedKey = null;
let mapLinkFromKey = null; // L pressed: the next box pressed is where the link goes
let mapWatchTimer = 0;
let mapRepaintTimer = 0;
let mapRepaintPending = false; // the Notes changed under a hand: drawn once it lets go
let mapWatchedNotes = null;
let mapWatchedTitle = null;
let mapWatchedChapter = 0;

function mapDeckKey() {
  return `${state.deckId || ""}|${state.localDeckId || ""}`;
}

function mapNotesBody() {
  return readerNotesBody(state.notes || "");
}

function mapSelfNames() {
  return [state.deckTitle, state.deckId, state.localDeckId].filter(Boolean);
}

function mapCurrentModel() {
  return notesMapModel(mapNotesBody(), { title: state.deckTitle || "Notes", selfNames: mapSelfNames() });
}

// ── Building the stage ────────────────────────────────────────────────────

function mapButton(label, title, action, { toggle = null, more = 0 } = {}) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "map-tool";
  b.textContent = label;
  b.title = title;
  b.dataset.mapAction = action;
  // Folded into ⋯ when the row is too narrow for it (mapFitHead): tier 1 as
  // soon as it is, tier 2 (Open all, Fit) only when even that is not enough —
  // a phone, which keeps Leaves to Fold all on the row and pinches to zoom —
  // and tier 3 (Fold all) on a phone narrower still, where Find stays.
  if (more) b.dataset.mapMore = String(more);
  if (toggle) {
    b.setAttribute("aria-pressed", mapPrefs[toggle] ? "true" : "false");
    mapUi.toggles[toggle] = b;
  }
  return b;
}

function mapBuildStage() {
  const stage = el.notesMapStage;
  if (!stage || mapUi.built) return Boolean(stage);
  mapUi.built = true;
  mapUi.stage = stage;
  stage.tabIndex = -1;

  // One row, never two: the toggles, the folds, then the view — and when the
  // pane is too narrow for all of it (a phone), the rarer tools and the counts
  // go into ⋯ (mapFitHead) rather than wrapping onto rows of their own.
  const head = document.createElement("div");
  head.className = "map-head";
  const tools = document.createElement("div");
  tools.className = "map-tools";
  tools.append(
    mapButton("Leaves", "Show each heading's items, bold terms and highlights", "toggle:leaves", { toggle: "leaves" }),
    mapButton("Summaries", "Show the first sentence of each section under its heading", "toggle:summaries", { toggle: "summaries" }),
    mapButton("Mentions", "Show dashed lines where a section names another heading", "toggle:mentions", { toggle: "mentions" })
  );
  const sep = () => {
    const line = document.createElement("span");
    line.className = "map-tools-sep";
    return line;
  };
  const tools2 = document.createElement("div");
  tools2.className = "map-tools";
  tools2.append(
    mapButton("Find", "Find words on the Map (/)", "find"),
    mapButton("Fold all", "Fold every branch to its headings' first level", "fold-all", { more: 3 }),
    mapButton("Open all", "Open every folded branch", "open-all", { more: 2 }),
    mapButton("Fit", "Fit the whole Map on screen (F)", "fit", { more: 2 }),
    mapButton("−", "Zoom out (−)", "zoom-out", { more: 1 }),
    mapButton("＋", "Zoom in (+)", "zoom-in", { more: 1 }),
    mapButton("Reset layout", "Put every box you dragged back where the Map puts it", "reset-layout", { more: 1 }),
    mapButton("To the Canvas", "Copy the Map onto a new Canvas page as Blocks and connectors you can draw on", "to-canvas", { more: 1 })
  );
  mapUi.status = document.createElement("span");
  mapUi.status.className = "map-status";
  mapUi.status.setAttribute("aria-live", "polite");
  mapUi.more = mapButton("⋯", "More: zoom, Reset layout, To the Canvas", "more");
  mapUi.more.classList.add("map-more-btn");
  head.append(tools, sep(), tools2, mapUi.status, mapUi.more);
  mapUi.head = head;
  // Next frame, not inside the observer: folding tools changes the row's own
  // height, which an observer reporting it would see as a loop.
  if (typeof ResizeObserver === "function") new ResizeObserver(() => mapScheduleFitHead()).observe(head);

  mapUi.viewport = document.createElement("div");
  mapUi.viewport.className = "map-viewport";
  if (typeof ResizeObserver === "function") new ResizeObserver(() => mapOnViewportResize()).observe(mapUi.viewport);
  mapUi.world = document.createElement("div");
  mapUi.world.className = "map-world";
  // Two layers of lines: the tree's under the boxes, and the links and
  // mentions — with their arrowheads and labels — OVER them, so a box never
  // hides one (routeCross takes them round the boxes in the first place).
  mapUi.svg = document.createElementNS(MAP_SVG_NS, "svg");
  mapUi.svg.setAttribute("class", "map-edges");
  mapUi.svgOver = document.createElementNS(MAP_SVG_NS, "svg");
  mapUi.svgOver.setAttribute("class", "map-edges map-edges-over");
  mapUi.svgOver.innerHTML = `<defs>
    <marker id="mapArrowHead" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" class="map-arrow-head"/></marker>
  </defs>`;
  mapUi.nodeLayer = document.createElement("div");
  mapUi.nodeLayer.className = "map-nodes";
  mapUi.world.append(mapUi.svg, mapUi.nodeLayer, mapUi.svgOver);
  mapUi.viewport.appendChild(mapUi.world);

  mapUi.empty = document.createElement("div");
  mapUi.empty.className = "map-empty";
  mapUi.empty.hidden = true;

  mapUi.popover = document.createElement("div");
  mapUi.popover.className = "map-popover";
  mapUi.popover.hidden = true;

  stage.append(head, mapBuildFindBar(), mapUi.viewport, mapUi.empty, mapUi.popover);

  head.addEventListener("click", mapOnToolClick);
  mapWireViewport();
  stage.addEventListener("keydown", mapOnKeyDown);
  mapWatchReading();
  return true;
}

// ── Titles ────────────────────────────────────────────────────────────────

// A box's words as HTML, the way the Notes draw them: mapInlineHtml
// (src/notes/map-inline.js). A highlight's own box is already its colour, so
// its words are not highlighted again inside it.
function mapBoxWordsHtml(markdown, highlightBox = false) {
  const words = highlightBox ? String(markdown || "").replace(/<\/?mark\b[^>]*>/gi, "") : markdown;
  return mapInlineHtml(words);
}

// ── Painting ──────────────────────────────────────────────────────────────

// What is drawn: a box under a folded branch is not, nor a leaf with Leaves off.
function mapVisibilityFor(model, folds) {
  const hidden = new Set();
  folds.forEach((key) => {
    if (!model.byKey.has(key)) return;
    mapSubtreeKeys(model, key).slice(1).forEach((k) => hidden.add(k));
  });
  return (key) => {
    if (hidden.has(key)) return false;
    // The root is not drawn when one heading is the Map's centre.
    if (key === MAP_ROOT_KEY && model.centerKey !== MAP_ROOT_KEY) return false;
    const node = model.byKey.get(key);
    if (!node) return false;
    if (!mapPrefs.leaves && MAP_LEAF_KINDS.includes(node.kind)) return false;
    return true;
  };
}

// The nearest box drawn at or above `key`.
function mapDrawnAncestor(model, visible, key) {
  let node = model.byKey.get(key);
  while (node && !visible(node.key)) node = model.byKey.get(node.parent);
  return node ? node.key : null;
}

function mapHiddenCount(model, visible, key) {
  const node = model.byKey.get(key);
  if (!node) return 0;
  return mapSubtreeKeys(model, key).slice(1).filter((k) => !visible(k)
    && (mapPrefs.leaves || !MAP_LEAF_KINDS.includes(model.byKey.get(k)?.kind))).length;
}

// What a box shows, in words: everything it is drawn from but its place. Two
// boxes with the same `key` are the same box, so one already drawn is kept.
function mapNodeFace(node, model, visible) {
  const root = node.kind === MAP_KIND_ROOT;
  const summary = mapPrefs.summaries && node.summary && (root || mapSummaryShown(node, model, visible)) ? node.summaryMd || node.summary : "";
  const folded = !root && mapCurrent.folds.has(node.key) ? mapHiddenCount(model, visible, node.key) : 0;
  const more = root ? 0 : (mapPrefs.leaves ? node.moreLeaves : 0) + folded;
  const face = {
    cls: `map-node kind-${node.kind}${node.kind === MAP_KIND_HEADING ? ` lvl-${Math.min(node.level, 6)}` : ""}${node.key === model.centerKey ? " is-center" : ""}`,
    title: node.title,
    summary,
    color: node.color,
    ink: node.ink,
    badge: more ? (folded ? `+${more}` : `+${more} more`) : "",
    badgeTitle: more ? (folded ? `${more} folded — double-press to open` : `${more} more in the Notes`) : ""
  };
  // Maths drawn before KaTeX was here is its source, and is drawn again after.
  face.key = JSON.stringify([...Object.values(face), Boolean(window.katex)]);
  return face;
}

function mapNodeElement(node, face) {
  const box = document.createElement("div");
  box.className = face.cls;
  box.dataset.key = node.key;
  if (face.color) box.dataset.color = face.color;
  // Coloured words: the box wears their colour.
  if (face.ink) {
    box.classList.add("has-ink");
    box.style.setProperty("--map-ink", face.ink);
  }
  if (node.kind === MAP_KIND_ROOT) {
    // The hub the top headings meet at: the Notes' opening sentence if they
    // have one, else a dot. Never the file's name (src/notes/map-model.js).
    box.classList.toggle("is-hub-dot", !face.summary);
    box.title = "The start of the Notes";
  } else {
    const title = document.createElement("div");
    title.className = "map-node-title";
    title.innerHTML = mapBoxWordsHtml(face.title, node.kind === MAP_KIND_MARK);
    box.appendChild(title);
  }
  if (face.summary) {
    const summary = document.createElement("div");
    summary.className = "map-node-summary";
    summary.innerHTML = mapBoxWordsHtml(face.summary);
    box.appendChild(summary);
  }
  if (face.badge) {
    const badge = document.createElement("span");
    badge.className = "map-node-more";
    badge.textContent = face.badge;
    badge.title = face.badgeTitle;
    box.appendChild(badge);
  }
  if (node.kind !== MAP_KIND_ROOT) {
    // Every box can be where a link starts.
    const handle = document.createElement("span");
    handle.className = "map-node-link";
    handle.title = "Drag onto another box to link them";
    handle.setAttribute("aria-hidden", "true");
    handle.textContent = "→";
    box.appendChild(handle);
  }
  return box;
}

// Each box on screen: what it was drawn from, the size it has, where it was put.
const mapDrawnBoxes = new WeakMap();

// The boxes to draw, in the layer: the ones already there that would come out
// the same are left alone — every edit used to throw all of them away, build
// them again and have the browser lay every one out — and only a new or changed
// one is made and measured. Answers whether any was, or any was taken away.
function mapPaintBoxes(model, visible) {
  const layer = mapUi.nodeLayer;
  const before = mapCurrent.elements;
  const elements = new Map();
  let changed = false;
  model.nodes.forEach((node) => {
    if (!visible(node.key)) return;
    const face = mapNodeFace(node, model, visible);
    let box = before.get(node.key);
    if (!box || mapDrawnBoxes.get(box)?.key !== face.key) {
      box = mapNodeElement(node, face);
      mapDrawnBoxes.set(box, { key: face.key, size: null, x: null, y: null });
      changed = true;
    }
    box.classList.toggle("is-picked", node.key === mapPickedKey);
    elements.set(node.key, box);
  });
  before.forEach((box, key) => {
    if (elements.get(key) === box) return;
    mapSizeWatcher?.unobserve(box);
    box.remove();
    changed = true;
  });
  // In the order they are written, moving none that is in its place already.
  let next = layer.firstChild;
  elements.forEach((box) => {
    if (box === next) next = next.nextSibling;
    else layer.insertBefore(box, next);
  });
  // Every new one is in the layer before the first is measured, so that they
  // are all laid out at once.
  const sizes = new Map();
  elements.forEach((box, key) => {
    const drawn = mapDrawnBoxes.get(box);
    if (!drawn.size) {
      // Nothing is a size while the Map is off the screen: measured when it is on.
      const size = { w: box.offsetWidth, h: box.offsetHeight };
      if (size.w && size.h) drawn.size = size;
      mapWatchSize(box);
    }
    sizes.set(key, drawn.size || { w: 120, h: 28 });
  });
  return { elements, sizes, changed };
}

// "32 headings · 54 items and terms · 3 links · 2 mentions".
function mapStatusText(model, links, mentions) {
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const others = model.nodes.filter((n) => MAP_LEAF_KINDS.includes(n.kind)).length;
  return [
    plural(model.headingCount, "heading", "headings"),
    others ? plural(others, "item or term", "items and terms") : "",
    plural(links, "link", "links"),
    mapPrefs.mentions ? plural(mentions, "mention", "mentions") : ""
  ].filter(Boolean).join(" · ");
}

// `refit`: laid out afresh and fitted. `keepAt`: a box to keep where it is on the
// screen — the one whose branch was just folded or opened, so that what was
// pressed does not move from under the press.
function mapPaintMap({ refit = false, keepAt = null } = {}) {
  if (!mapBuildStage()) return;
  mapRepaintPending = false;
  const heldAt = keepAt && mapCurrent.layout?.pos.get(keepAt);
  const source = mapNotesBody();
  const model = mapCurrentModel();
  if (mapView.deckKey !== mapDeckKey()) {
    mapView.deckKey = mapDeckKey();
    mapView.fitted = false;
    mapPickedKey = null;
    mapLinkFromKey = null;
    mapSides = {};
    mapHereKey = null;
    mapCloseFind({ forget: true });
  }
  const folds = mapFolds(model);
  mapFindOpened.forEach((key) => folds.delete(key));
  mapCurrent.folds = folds;
  const visible = mapVisibilityFor(model, folds);
  if (refit) mapSides = {};
  mapClosePopover();

  // The boxes and their sizes; where they go; the lines. Each only as far as
  // what it is made from has changed since the last paint: writing in the Notes
  // paints the Map at every pause, and most of what is written changes nothing
  // on it. The model is always the new one, for a link's place in the Notes
  // moves with every letter written above it.
  const { elements, sizes, changed } = mapPaintBoxes(model, visible);
  const saved = mapSaved(model);
  const layoutKey = JSON.stringify([model.centerKey, saved.off, saved.side, [...sizes].map(([key, { w, h }]) => [key, model.byKey.get(key).parent, w, h])]);
  const sameLayout = !changed && !refit && layoutKey === mapCurrent.layoutKey;
  const layout = sameLayout ? mapCurrent.layout
    : layoutMap(model, sizes, { visible, offsets: saved.off, sides: { ...mapSides, ...saved.side }, rootKey: model.centerKey });
  mapSides = { ...mapSides, ...layout.sides };
  const { edges, edgesKey } = mapEdgesToDraw(model, visible);
  const sameEdges = sameLayout && edgesKey === mapCurrent.edgesKey;
  mapCurrent = { source, model, layout, sizes, visible, folds, edges, elements, layoutKey, edgesKey, lines: mapCurrent.lines };
  const heldNow = heldAt && layout.pos.get(keepAt);
  if (heldNow) {
    mapView.tx += (heldAt.x + heldAt.w / 2 - heldNow.x - heldNow.w / 2) * mapView.scale;
    mapView.ty += (heldAt.y + heldAt.h / 2 - heldNow.y - heldNow.h / 2) * mapView.scale;
  }
  if (!sameLayout) mapPositionNodes();
  if (!sameEdges) mapPaintEdges();
  mapLightNode(elements.has(mapLitKey) ? mapLitKey : null);
  mapShowHere();
  mapScheduleHere();
  if (mapFind.open) {
    mapLookUp();
    mapShowFound();
  }

  const empty = model.nodes.length <= 1;
  mapUi.empty.hidden = !empty;
  if (empty) {
    mapUi.empty.innerHTML = source.trim()
      ? "<p>Nothing to draw yet.</p><p>Give the Notes a few <strong># headings</strong> — each becomes a box — and link one to another with <strong>[[#Heading]]</strong>.</p>"
      : "<p>The Notes are empty.</p><p>Write in the Notes and the Map draws itself from your headings, lists and bold words.</p>";
  }
  const links = mapCurrent.edges.filter((edge) => edge.kind === MAP_EDGE_LINK).length;
  const mentions = mapCurrent.edges.filter((edge) => edge.kind === MAP_EDGE_MENTION).length;
  mapUi.status.textContent = mapStatusText(model, links, mentions);

  if (refit || !mapView.fitted) mapFitView();
  else mapApplyView();
}

// The boxes put where the layout has them; one already there is not touched.
// Answers how far each one moved, for the lines to follow (mapDragLines).
function mapPositionNodes() {
  const { layout, elements } = mapCurrent;
  const moved = new Map();
  elements.forEach((box, key) => {
    const p = layout.pos.get(key);
    const drawn = mapDrawnBoxes.get(box);
    if (box.hidden !== !p) box.hidden = !p;
    if (!p || (drawn.x === p.x && drawn.y === p.y)) return;
    moved.set(key, [p.x - drawn.x, p.y - drawn.y]);
    drawn.x = p.x;
    drawn.y = p.y;
    box.style.left = `${p.x}px`;
    box.style.top = `${p.y}px`;
  });
  return moved;
}

// The boxes' sizes, watched: a box is laid out at the size it had when it was
// drawn, and its maths may still be in a stand-in font then — once KaTeX's own
// arrives the box is taller, and lay on the one under it. The same for a change
// of the app's font or type size.
let mapSizeWatcher = null;

function mapWatchSize(box) {
  if (typeof ResizeObserver !== "function") return;
  mapSizeWatcher ||= new ResizeObserver((entries) => {
    let grown = false;
    entries.forEach(({ target }) => {
      const drawn = mapDrawnBoxes.get(target);
      if (!drawn?.size || !target.offsetWidth || (target.offsetWidth === drawn.size.w && target.offsetHeight === drawn.size.h)) return;
      drawn.size = null;
      grown = true;
    });
    if (grown) mapScheduleRepaint(0);
  });
  // The whole box, borders and all: that is the size it is laid out at.
  mapSizeWatcher.observe(box, { box: "border-box" });
}

const MAP_ARC_ROOM = 220;

function mapSvgEl(name, attrs) {
  const node = document.createElementNS(MAP_SVG_NS, name);
  Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, String(v)));
  return node;
}

// A label's size before it is drawn, for routeCross to find it a clear place:
// measured in the label's own type (.map-edge-label, 11px, 600).
let mapMeasureCtx = null;
const MAP_LABEL_H = 16;

function mapLabelSize(words) {
  const w = mapMeasureCtx ? mapMeasureCtx.measureText(words).width : words.length * 6.5;
  return { w: Math.ceil(w) + 8, h: MAP_LABEL_H };
}

function mapReadyLabelType() {
  mapMeasureCtx ||= document.createElement("canvas").getContext("2d");
  if (mapMeasureCtx) mapMeasureCtx.font = `600 11px ${getComputedStyle(mapUi.stage).fontFamily || "sans-serif"}`;
}

// The links and mentions that are drawn, and between which boxes: an end that is
// folded away goes to the box it is folded into, once for each such pair.
// `edgesKey` is everything the lines are drawn from but where the boxes are.
function mapEdgesToDraw(model, visible) {
  const edges = [];
  const seen = new Set();
  let edgesKey = "";
  model.edges.forEach((edge) => {
    if (edge.kind === MAP_EDGE_TREE) {
      if (visible(edge.to) && visible(edge.from)) edgesKey += `${edge.from}\u0000${edge.to}\n`;
      return;
    }
    if (edge.kind === MAP_EDGE_MENTION && !mapPrefs.mentions) return;
    const from = mapDrawnAncestor(model, visible, edge.from);
    const to = mapDrawnAncestor(model, visible, edge.to);
    if (!from || !to || from === to) return;
    const via = from !== edge.from || to !== edge.to;
    const pairKey = `${edge.kind}\u0000${from}\u0000${to}`;
    if (via && seen.has(pairKey)) return;
    seen.add(pairKey);
    edges.push({ ...edge, drawnFrom: from, drawnTo: to, via });
    edgesKey += `${pairKey}\u0000${edge.label || ""}\u0000${via}\n`;
  });
  return { edges, edgesKey };
}

// Every box drawn, for the lines to go round and the labels to keep off.
function mapDrawnRects() {
  const boxes = [];
  mapCurrent.layout.pos.forEach((p, key) => { if (mapCurrent.visible(key)) boxes.push(p); });
  return boxes;
}

const mapPairOf = (edge) => (edge.drawnFrom < edge.drawnTo ? `${edge.drawnFrom}\u0000${edge.drawnTo}` : `${edge.drawnTo}\u0000${edge.drawnFrom}`);

// One link or mention, put along `routed`, its label where that found room.
function mapPlaceLine(line, routed) {
  line.cubic = routed.cubic;
  line.shift = [0, 0];
  [line.group, line.text, line.back].forEach((part) => part?.removeAttribute("transform"));
  line.group.querySelectorAll("path").forEach((path) => path.setAttribute("d", routed.d));
  if (!line.text) return;
  const [x, y] = routed.label || routed.mid;
  line.text.setAttribute("x", String(x));
  line.text.setAttribute("y", String(y));
  line.back.setAttribute("x", String(x - line.size.w / 2));
  line.back.setAttribute("y", String(y - line.size.h / 2));
}

function mapPaintEdges() {
  const { model, layout, visible, edges } = mapCurrent;
  const { minX, minY, maxX, maxY } = layout.bounds;
  const x0 = minX - MAP_ARC_ROOM;
  const y0 = minY - MAP_ARC_ROOM;
  const w = maxX - minX + MAP_ARC_ROOM * 2;
  const h = maxY - minY + MAP_ARC_ROOM * 2;
  [mapUi.svg, mapUi.svgOver].forEach((svg) => {
    svg.setAttribute("viewBox", `${x0} ${y0} ${w} ${h}`);
    svg.style.left = `${x0}px`;
    svg.style.top = `${y0}px`;
    svg.setAttribute("width", String(w));
    svg.setAttribute("height", String(h));
    [...svg.querySelectorAll(":scope > g")].forEach((g) => g.remove());
  });
  const tree = mapSvgEl("g", { class: "map-tree" });
  const cross = mapSvgEl("g", { class: "map-cross" });
  const labels = mapSvgEl("g", { class: "map-labels" });
  const branches = [];
  model.edges.forEach((edge) => {
    if (edge.kind !== MAP_EDGE_TREE || !visible(edge.to) || !visible(edge.from)) return;
    const a = layout.pos.get(edge.from);
    const b = layout.pos.get(edge.to);
    if (!a || !b) return;
    const path = mapSvgEl("path", {
      d: treePath(a, b),
      class: `map-edge-tree${MAP_LEAF_KINDS.includes(model.byKey.get(edge.to)?.kind) ? " is-leaf" : ""}`,
      "data-from": edge.from,
      "data-to": edge.to
    });
    tree.appendChild(path);
    branches.push({ from: edge.from, to: edge.to, path });
  });
  mapReadyLabelType();
  const lines = edges.map((edge, index) => {
    const group = mapSvgEl("g", { class: `map-cross-edge map-edge-${edge.kind}${edge.via ? " is-via" : ""}`, "data-edge": index, "data-from": edge.drawnFrom, "data-to": edge.drawnTo });
    group.append(
      mapSvgEl("path", { class: "map-edge-hit" }),
      mapSvgEl("path", { class: "map-edge-line", ...(edge.kind === MAP_EDGE_LINK ? { "marker-end": "url(#mapArrowHead)" } : {}) })
    );
    cross.appendChild(group);
    const line = { edge, group, size: null, text: null, back: null, rect: null, cubic: null, shift: [0, 0] };
    if (edge.kind === MAP_EDGE_LINK && edge.label) {
      // A label's backing: a box behind its words, so the line under it does not
      // strike them through — the size its place was found for.
      line.size = mapLabelSize(edge.label);
      line.back = mapSvgEl("rect", { width: line.size.w, height: line.size.h, rx: 4, class: "map-edge-label-bg", "data-edge": index });
      line.text = mapSvgEl("text", { class: "map-edge-label", "data-edge": index, "text-anchor": "middle", "dominant-baseline": "central" });
      line.text.textContent = edge.label;
      labels.append(line.back, line.text);
    }
    return line;
  });
  mapCurrent.lines = { branches, lines };
  mapRouteLines(lines);
  mapUi.svg.append(tree);
  mapUi.svgOver.append(cross, labels);
}

// Finds a way for each of `wanted`, round the boxes as they are now, clear of
// the labels of the lines that are not being routed and of any other line
// between the same two boxes. `quick` while they are being dragged.
function mapRouteLines(wanted, { quick = false } = {}) {
  const { layout, lines: { lines } } = mapCurrent;
  const again = new Set(wanted);
  const boxes = mapDrawnRects();
  const labels = [];
  const byPair = new Map();
  const keep = (line) => {
    const pair = mapPairOf(line.edge);
    byPair.set(pair, [...(byPair.get(pair) || []), line.cubic]);
  };
  lines.forEach((line) => {
    if (again.has(line)) return;
    if (line.rect) labels.push(line.rect);
    keep(line);
  });
  wanted.forEach((line) => {
    const a = layout.pos.get(line.edge.drawnFrom);
    const b = layout.pos.get(line.edge.drawnTo);
    if (!a || !b) return;
    const routed = routeCross(a, b, { boxes, labels, labelSize: line.size, avoid: byPair.get(mapPairOf(line.edge)) || [], quick });
    line.rect = line.size ? labels[labels.length - 1] : null;
    mapPlaceLine(line, routed);
    keep(line);
  });
}

// The lines, under a drag: `moved` is how far each box went since they were last
// drawn. A line with neither end moved is left alone; one with both ends moved
// alike goes along as it is; only one that is stretched is routed again. Letting
// go routes them all once, round where everything came to rest (mapDropBox).
function mapDragLines(moved) {
  const { layout, lines: { branches, lines } } = mapCurrent;
  branches.forEach(({ from, to, path }) => {
    if (moved.has(from) || moved.has(to)) path.setAttribute("d", treePath(layout.pos.get(from), layout.pos.get(to)));
  });
  const stretched = [];
  lines.forEach((line) => {
    const a = moved.get(line.edge.drawnFrom);
    const b = moved.get(line.edge.drawnTo);
    if (!a && !b) return;
    if (!a || !b || Math.abs(a[0] - b[0]) > 0.5 || Math.abs(a[1] - b[1]) > 0.5) { stretched.push(line); return; }
    line.shift = [line.shift[0] + a[0], line.shift[1] + a[1]];
    [line.group, line.text, line.back].forEach((part) => part?.setAttribute("transform", `translate(${line.shift[0]} ${line.shift[1]})`));
  });
  if (stretched.length) mapRouteLines(stretched, { quick: true });
}

// ── Pan and zoom ──────────────────────────────────────────────────────────

function mapApplyView() {
  mapUi.world.style.transform = `translate(${mapView.tx}px, ${mapView.ty}px) scale(${mapView.scale})`;
  mapUi.stage?.style.setProperty("--map-scale", String(mapView.scale));
}

// The smallest zoom the Map opens at by itself: below it the words are too
// small to read, so a Map too big for its pane opens at this zoom on its
// centre instead, to be moved round. Fit (F) still shows the whole of it.
const MAP_READABLE_SCALE = 0.8;

// The zoom the whole Map fits its pane at.
const MAP_FIT_PAD = 32;

function mapWholeScale(rect) {
  const { minX, minY, maxX, maxY } = mapCurrent.layout?.bounds || { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return Math.max(MAP_FIT_MIN_SCALE, Math.min(1.1, (rect.width - MAP_FIT_PAD * 2) / Math.max(1, maxX - minX), (rect.height - MAP_FIT_PAD * 2) / Math.max(1, maxY - minY)));
}

function mapFitView({ whole = false } = {}) {
  const rect = mapUi.viewport.getBoundingClientRect();
  const { minX, minY, maxX, maxY } = mapCurrent.layout?.bounds || { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  const bw = Math.max(1, maxX - minX);
  const bh = Math.max(1, maxY - minY);
  if (!rect.width || !rect.height) { mapApplyView(); return; }
  const scale = mapWholeScale(rect);
  const centerKey = mapCurrent.model?.centerKey;
  const at = centerKey && mapCurrent.layout?.pos.get(centerKey);
  if (!whole && scale < MAP_READABLE_SCALE && at) {
    mapView.scale = MAP_READABLE_SCALE;
    mapView.tx = rect.width / 2 - (at.x + at.w / 2) * MAP_READABLE_SCALE;
    mapView.ty = rect.height / 2 - (at.y + at.h / 2) * MAP_READABLE_SCALE;
  } else {
    mapView.scale = scale;
    mapView.tx = rect.width / 2 - (minX + bw / 2) * scale;
    mapView.ty = rect.height / 2 - (minY + bh / 2) * scale;
  }
  mapView.fitted = true;
  mapView.fitMode = whole ? "whole" : "auto";
  mapApplyView();
}

// The pane changed size — side by side opened or closed, the divider dragged,
// the Canvas brought up beside by To the Canvas, or a pane that was 0 rows
// tall given its height. A Map never fitted (it was first drawn into a pane
// with no height) is fitted now; a view that was fitted is fitted again, the
// same way; one the reader moved keeps its middle in the middle — unless that
// leaves no box in the pane, and then it is fitted too. Before this the Map
// kept its old offsets and its boxes slid out of a pane that had changed
// under them, and the Map looked empty.
let mapViewportSize = null;

function mapOnViewportResize() {
  const rect = mapUi.viewport?.getBoundingClientRect();
  if (!rect || !rect.width || !rect.height) return; // hidden: fitted when next shown
  const was = mapViewportSize;
  mapViewportSize = { w: rect.width, h: rect.height };
  if (!mapCurrent.model) return;
  if (!mapView.fitted) {
    mapFitView();
    return;
  }
  if (was && Math.abs(was.w - rect.width) < 1 && Math.abs(was.h - rect.height) < 1) return;
  if (mapView.fitMode) {
    mapFitView({ whole: mapView.fitMode === "whole" });
    mapFollowHere();
    return;
  }
  if (was) {
    mapView.tx += (rect.width - was.w) / 2;
    mapView.ty += (rect.height - was.h) / 2;
    mapApplyView();
  }
  if (!mapAnythingInView(rect)) mapFitView();
}

// Whether any of the Map's drawing is inside the pane, by its laid-out bounds.
function mapAnythingInView(rect) {
  const b = mapCurrent.layout?.bounds;
  if (!b) return true;
  const { tx, ty, scale } = mapView;
  return tx + b.maxX * scale > 0 && tx + b.minX * scale < rect.width
    && ty + b.maxY * scale > 0 && ty + b.minY * scale < rect.height;
}

function mapZoomAt(factor, clientX = null, clientY = null) {
  const rect = mapUi.viewport.getBoundingClientRect();
  const px = clientX == null ? rect.width / 2 : clientX - rect.left;
  const py = clientY == null ? rect.height / 2 : clientY - rect.top;
  const next = Math.max(Math.min(MAP_MIN_SCALE, mapWholeScale(rect)), Math.min(MAP_MAX_SCALE, mapView.scale * factor));
  const k = next / mapView.scale;
  mapView.tx = px - (px - mapView.tx) * k;
  mapView.ty = py - (py - mapView.ty) * k;
  mapView.scale = next;
  mapView.fitted = true;
  mapView.fitMode = null;
  mapApplyView();
}

// A point on the screen in Map units.
function mapToWorld(clientX, clientY) {
  const rect = mapUi.viewport.getBoundingClientRect();
  return [(clientX - rect.left - mapView.tx) / mapView.scale, (clientY - rect.top - mapView.ty) / mapView.scale];
}

// ── Pointers ──────────────────────────────────────────────────────────────

let mapGesture = null;
const mapPointers = new Map();
let mapLastPress = null;
let mapJumpWait = 0;
const MAP_DOUBLE_PRESS_MS = 380;

function mapNodeKeyAt(clientX, clientY) {
  const hit = document.elementFromPoint(clientX, clientY);
  return hit?.closest?.(".map-node")?.dataset.key || null;
}

function mapWireViewport() {
  const vp = mapUi.viewport;
  vp.addEventListener("pointerdown", mapOnPointerDown);
  vp.addEventListener("pointermove", mapOnPointerMove);
  vp.addEventListener("pointerup", mapOnPointerUp);
  vp.addEventListener("pointercancel", mapOnPointerCancel);
  vp.addEventListener("wheel", mapOnWheel, { passive: false });
  vp.addEventListener("pointerover", (event) => {
    // Not while finding: the Map moves under a pointer that is standing still,
    // and what it came to rest on would light instead of what was found.
    const box = !mapFind.open && event.target.closest?.(".map-node");
    if (box) mapLightNode(box.dataset.key);
  });
  vp.addEventListener("pointerout", (event) => {
    const box = event.target.closest?.(".map-node");
    if (box && !box.contains(event.relatedTarget)) mapLightNode(null);
  });
  // The middle mapButton's own paste and autoscroll (Linux) stay out of it.
  vp.addEventListener("auxclick", (event) => { if (event.button === 1) event.preventDefault(); });
  vp.addEventListener("mousedown", (event) => { if (event.button === 1) event.preventDefault(); });
}

function mapOnPointerDown(event) {
  if (event.button !== 0 && event.button !== 1) return;
  clearTimeout(mapJumpWait);
  mapClosePopover();
  mapPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (mapPointers.size === 2) {
    // A pinch: whatever the first finger started stands down.
    const [a, b] = [...mapPointers.values()];
    mapGesture = { kind: "pinch", dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, scale: mapView.scale, mid: [(a.x + b.x) / 2, (a.y + b.y) / 2] };
    mapRemoveLinkGhost();
    return;
  }
  const handle = event.target.closest?.(".map-node-link");
  const box = event.target.closest?.(".map-node");
  const edge = event.target.closest?.(".map-cross-edge, .map-edge-label, .map-edge-label-bg");
  mapUi.viewport.setPointerCapture?.(event.pointerId);
  if (mapPrefs.read && event.button === 0) {
    // Reading (👁): every drag pans — on a box, a line or bare paper alike —
    // and nothing on the Map can be moved, linked or deleted. A press that
    // does not move is still a tap on what it landed on (mapOnPointerUp).
    mapGesture = { kind: "pan", x: event.clientX, y: event.clientY, tx: mapView.tx, ty: mapView.ty, moved: false, box: box?.dataset.key || null, edge: edge ? Number(edge.dataset.edge) : null };
    return;
  }
  if (handle && box && event.button === 0) {
    mapGesture = { kind: "link", from: box.dataset.key, x: event.clientX, y: event.clientY, moved: false };
    event.preventDefault();
    return;
  }
  if (box && event.button === 0) {
    mapGesture = { kind: "box", key: box.dataset.key, x: event.clientX, y: event.clientY, moved: false, start: [...(mapSaved(mapCurrent.model).off[box.dataset.key] || [0, 0])] };
    return;
  }
  if (edge && event.button === 0) {
    mapGesture = { kind: "edge", index: Number(edge.dataset.edge), x: event.clientX, y: event.clientY, moved: false, tx: mapView.tx, ty: mapView.ty };
    return;
  }
  mapGesture = { kind: "pan", x: event.clientX, y: event.clientY, tx: mapView.tx, ty: mapView.ty, moved: false };
}

function mapOnPointerMove(event) {
  if (mapPointers.has(event.pointerId)) mapPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (!mapGesture) return;
  if (mapGesture.kind === "pinch") {
    if (mapPointers.size < 2) return;
    const [a, b] = [...mapPointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    const mid = [(a.x + b.x) / 2, (a.y + b.y) / 2];
    mapZoomAt((mapGesture.scale * dist / mapGesture.dist) / mapView.scale, mid[0], mid[1]);
    mapView.tx += mid[0] - mapGesture.mid[0];
    mapView.ty += mid[1] - mapGesture.mid[1];
    mapGesture.mid = mid;
    mapApplyView();
    return;
  }
  const dx = event.clientX - mapGesture.x;
  const dy = event.clientY - mapGesture.y;
  if (!mapGesture.moved && Math.hypot(dx, dy) < MAP_DRAG_SLOP) return;
  mapGesture.moved = true;
  if (mapGesture.kind === "pan" || mapGesture.kind === "edge") {
    mapView.tx = mapGesture.tx + dx;
    mapView.ty = mapGesture.ty + dy;
    mapView.fitted = true;
    mapView.fitMode = null;
    mapApplyView();
    mapUi.viewport.classList.add("is-panning");
  } else if (mapGesture.kind === "box") {
    mapGesture.by = [dx / mapView.scale, dy / mapView.scale];
    mapUi.viewport.classList.add("is-dragging");
    mapDragFrame ||= requestAnimationFrame(() => mapDragBox());
  } else if (mapGesture.kind === "link") {
    mapDrawLinkGhost(mapGesture.from, event.clientX, event.clientY);
  }
}

// A dragged box and all it takes with it, put where the hand is — once a frame,
// however many moves the pointer reports in it (a gaming mouse sends a dozen).
let mapDragFrame = 0;

function mapDragBox() {
  cancelAnimationFrame(mapDragFrame);
  mapDragFrame = 0;
  const g = mapGesture;
  if (g?.kind !== "box" || !g.by) return;
  const { model, sizes, visible } = mapCurrent;
  g.offsets = { ...mapSaved(model).off, [g.key]: [g.start[0] + g.by[0], g.start[1] + g.by[1]] };
  mapCurrent.layout = layoutMap(model, sizes, { visible, offsets: g.offsets, sides: mapSides, rootKey: model.centerKey });
  mapCurrent.layoutKey = "";
  mapDragLines(mapPositionNodes());
}

function mapOnPointerUp(event) {
  // The last move, if its frame has not come yet.
  if (mapDragFrame) mapDragBox();
  mapFinishGesture(event);
  mapPaintIfPending();
}

// A box let go. Its nudge is kept, and the side its top-level branch is on with
// it, for a nudge is only right on the side it was made. A top-level branch let
// go on the far side of the centre changes sides: before, it hung there still
// growing the old way, back over the centre. Its nudge is then what holds it
// where it was let go, and those of the boxes in it are turned round.
function mapDropBox(key, offsets) {
  const { model, layout, sizes, visible } = mapCurrent;
  let top = model.byKey.get(key);
  while (top && top.parent !== model.centerKey) top = model.byKey.get(top.parent);
  const at = layout.pos.get(key);
  const centre = layout.pos.get(model.centerKey);
  const side = { ...mapSaved(model).side };
  let off = offsets;
  if (top && at && centre) {
    const now = top.key === key ? (at.x + at.w / 2 >= centre.x + centre.w / 2 ? 1 : -1) : at.side;
    side[top.key] = now;
    if (now !== at.side) {
      mapSides = { ...mapSides, [key]: now };
      off = { ...offsets, [key]: [0, 0] };
      mapSubtreeKeys(model, key).slice(1).forEach((k) => { if (off[k]) off[k] = [-off[k][0], off[k][1]]; });
      const bare = layoutMap(model, sizes, { visible, offsets: off, sides: mapSides, rootKey: model.centerKey }).pos.get(key);
      off[key] = [at.x - bare.x, at.y - bare.y];
    }
  }
  mapWriteMapMeta({ off, side }, model);
  mapPaintMap();
}

function mapFinishGesture(event) {
  mapPointers.delete(event.pointerId);
  const g = mapGesture;
  if (!g) return;
  if (g.kind === "pinch") {
    if (mapPointers.size < 2) mapGesture = null;
    return;
  }
  mapGesture = null;
  mapUi.viewport.classList.remove("is-panning", "is-dragging");
  if (g.kind === "box") {
    if (g.moved) {
      mapDropBox(g.key, g.offsets);
      return;
    }
    // A second press on the same box soon after is a double-press: it folds.
    // Counted here, not left to dblclick, which a captured pointer does not
    // always deliver to the box.
    const now = performance.now();
    if (mapLastPress && mapLastPress.key === g.key && now - mapLastPress.at < MAP_DOUBLE_PRESS_MS) {
      mapLastPress = null;
      mapToggleFold(g.key);
      return;
    }
    mapLastPress = { key: g.key, at: now };
    mapPressNode(g.key);
    return;
  }
  if (g.kind === "link") {
    mapRemoveLinkGhost();
    const to = g.moved ? mapNodeKeyAt(event.clientX, event.clientY) : null;
    if (!g.moved) {
      // A press on the handle alone: the same as L with this box picked.
      mapPick(g.from);
      mapStartLinkFrom(g.from);
      return;
    }
    if (to && to !== g.from) mapAskLabelThenLink(g.from, to, event.clientX, event.clientY);
    return;
  }
  if (g.kind === "edge" && !g.moved) {
    mapOpenEdgeMenu(g.index, event.clientX, event.clientY);
    return;
  }
  if (g.kind === "pan" && !g.moved && g.box) {
    // Reading: a tap on a box. A second tap on it soon after folds, as ever.
    const now = performance.now();
    if (mapLastPress && mapLastPress.key === g.box && now - mapLastPress.at < MAP_DOUBLE_PRESS_MS) {
      mapLastPress = null;
      mapClosePopover();
      mapToggleFold(g.box);
      return;
    }
    mapLastPress = { key: g.box, at: now };
    mapReadTapNode(g.box, event.clientX, event.clientY);
    return;
  }
  if (g.kind === "pan" && !g.moved && g.edge != null) {
    // Reading: a tap on a line lights it and what it joins, and that is all.
    mapLightEdge(g.edge);
    return;
  }
  if (g.kind === "pan" && !g.moved) {
    // A press on bare paper puts down what was picked and ends an L.
    if (mapLinkFromKey) mapCancelLinkMode();
    mapPick(null);
  }
}

function mapOnPointerCancel(event) {
  mapPointers.delete(event.pointerId);
  const moved = mapGesture?.kind === "box" && mapGesture.moved;
  cancelAnimationFrame(mapDragFrame);
  mapDragFrame = 0;
  mapGesture = null;
  mapRemoveLinkGhost();
  mapUi.viewport.classList.remove("is-panning", "is-dragging");
  // A drag taken away half done was never kept: the box goes back.
  if (moved) mapRepaintPending = true;
  mapPaintIfPending();
}

function mapOnWheel(event) {
  event.preventDefault();
  mapClosePopover();
  if (event.ctrlKey || event.metaKey) {
    mapZoomAt(Math.exp(-event.deltaY * 0.0022), event.clientX, event.clientY);
    return;
  }
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? mapUi.viewport.clientHeight : 1;
  mapView.tx -= (event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX) * unit;
  mapView.ty -= (event.shiftKey && !event.deltaX ? 0 : event.deltaY) * unit;
  mapView.fitted = true;
  mapView.fitMode = null;
  mapApplyView();
}

function mapOnKeyDown(event) {
  if (event.target.matches?.("input, textarea")) return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const key = event.key;
  // A tool with the keyboard on it is pressed by these, whatever box is picked.
  if ((key === "Enter" || key === " ") && event.target.closest?.("button")) return;
  if (key === "Escape") {
    if (!mapUi.popover.hidden) mapClosePopover();
    else if (mapLinkFromKey) mapCancelLinkMode();
    else if (mapFind.open) mapCloseFind();
    else mapPick(null);
    event.preventDefault();
    event.stopPropagation();
  } else if (key === "f" || key === "F") {
    mapFitView({ whole: true });
    event.preventDefault();
  } else if (key === "/") {
    mapOpenFind();
    event.preventDefault();
  } else if (key === "+" || key === "=") {
    mapZoomAt(1.2);
    event.preventDefault();
  } else if (key === "-" || key === "_") {
    mapZoomAt(1 / 1.2);
    event.preventDefault();
  } else if (key === "0") {
    mapZoomAt(1 / mapView.scale);
    event.preventDefault();
  } else if ((key === "l" || key === "L") && mapPickedKey && !mapPrefs.read) {
    mapStartLinkFrom(mapPickedKey);
    event.preventDefault();
  } else if (key === "Enter" && mapPickedKey) {
    mapRevealInNotes(mapPickedKey);
    event.preventDefault();
  } else if (key === " " && mapPickedKey) {
    mapToggleFold(mapPickedKey);
    event.preventDefault();
  }
}

// ── Lighting what a box is tied to ────────────────────────────────────────

// The box that is lit, to light again when the Map is drawn anew under it. Its
// element is a new one then, no pointer ever leaves the old one, and the whole
// Map stayed dimmed round a box that was gone.
let mapLitKey = null;

function mapLightNode(key) {
  const world = mapUi.world;
  if (!world) return;
  mapLitKey = key;
  world.classList.toggle("has-lit", Boolean(key));
  world.querySelectorAll(".is-lit").forEach((node) => node.classList.remove("is-lit"));
  if (!key) return;
  const tied = new Set([key]);
  world.querySelectorAll(".map-cross-edge").forEach((g) => {
    if (g.dataset.from === key || g.dataset.to === key) {
      g.classList.add("is-lit");
      tied.add(g.dataset.from);
      tied.add(g.dataset.to);
    }
  });
  world.querySelectorAll(".map-edge-tree").forEach((path) => {
    if (path.dataset.from === key || path.dataset.to === key) path.classList.add("is-lit");
  });
  tied.forEach((k) => mapCurrent.elements?.get(k)?.classList.add("is-lit"));
}

// One line, and the two boxes it joins.
function mapLightEdge(index) {
  mapLightNode(null);
  const edge = mapCurrent.edges[index];
  if (!edge) return;
  mapUi.world.classList.add("has-lit");
  mapUi.world.querySelector(`.map-cross-edge[data-edge="${index}"]`)?.classList.add("is-lit");
  [edge.drawnFrom, edge.drawnTo].forEach((k) => mapCurrent.elements?.get(k)?.classList.add("is-lit"));
}

// ── Where you are ─────────────────────────────────────────────────────────
//
// The box of the section being read (or, writing, the one at the top of the
// editor) wears a ring, so that the Map says where in the whole the reader is;
// folded away, the box it is folded into does. It follows the Notes as they
// scroll, and the Map moves to keep it in view — by no more than it must, and
// only while the reader's last touch was outside the Map: one who has just
// moved the Map, or pressed a box on it, is looking at what they chose. With
// the Map alone it is the place the Notes would reopen at.

// Finding the place costs a hit test and a search of the text round it
// (rawOffsetForCurrentNotesScroll), so ten times a second and not every frame —
// and once a second while the teleprompter moves the Notes, where a late frame
// is a hitch in the moving text.
const MAP_HERE_MS = 100;
const MAP_HERE_TELEPROMPTER_MS = 1000;
const MAP_IN_VIEW_PAD = 24;
let mapHereKey = null;
let mapHereTimer = 0;
let mapHandHere = false;

function mapWatchReading() {
  el.notesView?.addEventListener("scroll", mapScheduleHere, { passive: true });
  // Live editing passes its own scrolling on to the text box behind it.
  el.notesEdit?.addEventListener("scroll", mapScheduleHere, { passive: true });
  ["pointerdown", "wheel", "keydown"].forEach((kind) => document.addEventListener(kind, (event) => {
    mapHandHere = mapUi.stage.contains(event.target);
  }, { capture: true, passive: true }));
}

function mapScheduleHere() {
  if (mapHereTimer || !isPartShown("map")) return;
  mapHereTimer = setTimeout(() => {
    mapHereTimer = 0;
    mapMarkHere();
  }, notesAutoScrolling() ? MAP_HERE_TELEPROMPTER_MS : MAP_HERE_MS);
}

function mapReadingOffset() {
  if (isPartShown("notes")) return isNotesEditing() && el.notesEdit ? textareaOffsetFromScroll(el.notesEdit) : rawOffsetForCurrentNotesScroll();
  const key = currentDeckKey();
  const place = newerReadingPosition(currentReadingAnchorDeckKey === key ? currentReadingAnchor : null, resumePositionForOpen(state.meta, key));
  return place ? resolveRawNoteIndex(place) ?? place.offset : null;
}

function mapMarkHere() {
  if (!isPartShown("map") || !mapCurrent.model) return;
  const offset = mapReadingOffset();
  if (offset == null) return;
  const key = mapSectionAt(mapCurrent.model, offset);
  if (key === mapHereKey) return;
  mapHereKey = key;
  mapShowHere();
  mapFollowHere();
}

function mapHereBox() {
  const { model, visible } = mapCurrent;
  return mapHereKey && model?.byKey.has(mapHereKey) ? mapDrawnAncestor(model, visible, mapHereKey) : null;
}

function mapShowHere() {
  const here = mapHereBox();
  mapCurrent.elements?.forEach((box, key) => {
    if (box.classList.contains("is-here") === (key === here)) return;
    box.classList.toggle("is-here", key === here);
    if (key === here) box.setAttribute("aria-current", "location");
    else box.removeAttribute("aria-current");
  });
}

function mapFollowHere() {
  const at = mapCurrent.layout?.pos.get(mapHereBox());
  const rect = mapUi.viewport.getBoundingClientRect();
  if (!at || !rect.width || !rect.height || mapHandHere || mapHandBusy() || mapFind.open) return;
  const { scale } = mapView;
  // How far one axis has to move for the box to be inside it; a box too big for
  // the pane shows its start.
  const intoView = (from, size, room) => {
    if (from >= 0 && from + size <= room) return 0;
    const pad = Math.max(0, Math.min(MAP_IN_VIEW_PAD, (room - size) / 2));
    return from < 0 || size > room ? pad - from : room - pad - size - from;
  };
  const dx = intoView(mapView.tx + at.x * scale, at.w * scale, rect.width);
  const dy = intoView(mapView.ty + at.y * scale, at.h * scale, rect.height);
  if (!dx && !dy) return;
  mapView.tx += dx;
  mapView.ty += dy;
  mapApplyView();
}

// ── Find ──────────────────────────────────────────────────────────────────
//
// A bar over the Map's corner: what is typed lights the boxes that hold it, the
// rest step back, and the one it is on — "3 of 12" — is brought to the middle.
// Enter and Shift+Enter go on and back. A match in a folded branch opens that
// branch while it is the one shown (mapFindOpened), never in the file. Closing
// leaves the box it was on picked, for Enter to take the Notes to it.

const MAP_FIND_WAIT_MS = 120;
const mapFind = { open: false, matches: [], at: -1 };
let mapFindTimer = 0;

function mapBuildFindBar() {
  const bar = document.createElement("div");
  bar.className = "map-find";
  bar.setAttribute("role", "search");
  bar.hidden = true;
  const input = document.createElement("input");
  input.type = "text";
  input.placeholder = "Find on the Map";
  input.setAttribute("aria-label", "Find on the Map");
  input.autocomplete = "off";
  input.spellcheck = false;
  input.enterKeyHint = "search";
  const count = document.createElement("span");
  count.className = "map-find-count";
  count.setAttribute("aria-live", "polite");
  const key = (sign, title, run) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "map-tool";
    b.textContent = sign;
    b.title = title;
    b.setAttribute("aria-label", title);
    b.addEventListener("click", run);
    return b;
  };
  const back = key("↑", "Previous match (Shift+Enter)", () => mapStepFind(-1));
  const next = key("↓", "Next match (Enter)", () => mapStepFind(1));
  input.addEventListener("input", () => {
    clearTimeout(mapFindTimer);
    mapFindTimer = setTimeout(mapRunFind, MAP_FIND_WAIT_MS);
  });
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      // Enter before the wait is over is for the words as they are now.
      if (mapFindTimer) mapRunFind();
      else mapStepFind(event.shiftKey ? -1 : 1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      mapCloseFind();
    }
  });
  bar.append(input, count, back, next, key("×", "Close Find (Esc)", () => mapCloseFind()));
  mapUi.find = { bar, input, count, back, next };
  // Of no height itself, so that the Map does not move when the bar comes up.
  const dock = document.createElement("div");
  dock.className = "map-find-dock";
  dock.appendChild(bar);
  return dock;
}

function mapOpenFind() {
  mapClosePopover();
  if (mapLinkFromKey) mapCancelLinkMode();
  mapFind.open = true;
  mapUi.find.bar.hidden = false;
  mapUi.stage.querySelector('[data-map-action="find"]')?.setAttribute("aria-pressed", "true");
  mapLightNode(null);
  mapUi.find.input.focus({ preventScroll: true });
  mapUi.find.input.select();
  mapRunFind();
}

// `forget`: another file is open, and the words were for the last one.
function mapCloseFind({ forget = false } = {}) {
  clearTimeout(mapFindTimer);
  mapFindTimer = 0;
  if (forget) {
    mapFindOpened = new Set();
    if (mapUi.find) mapUi.find.input.value = "";
  }
  if (!mapFind.open) return;
  const on = mapFind.matches[mapFind.at];
  Object.assign(mapFind, { open: false, matches: [], at: -1 });
  mapUi.find.bar.hidden = true;
  mapUi.stage.querySelector('[data-map-action="find"]')?.setAttribute("aria-pressed", "false");
  mapShowFound();
  if (forget) return;
  if (on) mapPick(on);
  mapUi.stage.focus({ preventScroll: true });
}

// The matches there are now, staying on the one it was on if it is still one.
function mapLookUp() {
  const on = mapFind.matches[mapFind.at];
  mapFind.matches = mapFindMatches(mapCurrent.model, mapUi.find.input.value, mapPrefs);
  mapFind.at = Math.max(mapFind.matches.indexOf(on), mapFind.matches.length ? 0 : -1);
}

function mapRunFind() {
  clearTimeout(mapFindTimer);
  mapFindTimer = 0;
  mapLookUp();
  mapGoToFound();
}

function mapStepFind(by) {
  const { matches } = mapFind;
  if (!matches.length) return;
  mapFind.at = (mapFind.at + by + matches.length) % matches.length;
  mapGoToFound();
}

function mapGoToFound() {
  const key = mapFind.matches[mapFind.at];
  if (!key) { mapShowFound(); return; }
  const { model } = mapCurrent;
  const over = new Set(mapFoldsOver(model, mapFolds(model), key));
  if (over.size !== mapFindOpened.size || [...over].some((k) => !mapFindOpened.has(k))) {
    mapFindOpened = over;
    mapPaintMap(); // shows what is found as well
  } else {
    mapShowFound();
  }
  mapCentreOn(key);
}

function mapCentreOn(key) {
  const at = mapCurrent.layout?.pos.get(key);
  const rect = mapUi.viewport.getBoundingClientRect();
  if (!at || !rect.width || !rect.height) return;
  mapView.scale = Math.max(mapView.scale, MAP_READABLE_SCALE);
  mapView.tx = rect.width / 2 - (at.x + at.w / 2) * mapView.scale;
  mapView.ty = rect.height / 2 - (at.y + at.h / 2) * mapView.scale;
  mapView.fitted = true;
  mapView.fitMode = null;
  mapApplyView();
}

function mapShowFound() {
  const { matches, at, open } = mapFind;
  const { model, visible, elements } = mapCurrent;
  const found = new Set(matches);
  // A match folded away lights the box it is folded into, more faintly.
  const holds = new Set(matches.filter((key) => !visible(key)).map((key) => mapDrawnAncestor(model, visible, key)));
  mapUi.world.classList.toggle("has-found", matches.length > 0);
  elements.forEach((box, key) => {
    box.classList.toggle("is-found", found.has(key));
    box.classList.toggle("is-found-in", !found.has(key) && holds.has(key));
    box.classList.toggle("is-found-now", key === matches[at]);
  });
  const { input, count, back, next } = mapUi.find;
  count.textContent = !open || !input.value.trim() ? "" : matches.length ? `${at + 1} of ${matches.length}` : "Not on the Map";
  back.disabled = next.disabled = !matches.length;
}

// ── Picking, folding, going to the Notes ──────────────────────────────────

function mapPick(key) {
  mapPickedKey = key;
  mapCurrent.elements?.forEach((box, k) => box.classList.toggle("is-picked", k === key));
}

function mapPressNode(key) {
  if (mapLinkFromKey) {
    const from = mapLinkFromKey;
    mapCancelLinkMode();
    if (key !== from) {
      const box = mapCurrent.elements?.get(key)?.getBoundingClientRect();
      mapAskLabelThenLink(from, key, box ? box.left + box.width / 2 : null, box ? box.top : null);
    }
    return;
  }
  mapPick(key);
  clearTimeout(mapJumpWait);
  // With the Notes off the screen, going to them opens them beside the Map —
  // which moves every box, so the second press of a double-press landed on
  // nothing and the branch never folded. A box that can fold waits to see
  // whether a second press is coming.
  if (!isPartShown("notes") && mapCurrent.model?.byKey.get(key)?.children.length) {
    mapJumpWait = setTimeout(() => { if (isPartShown("map")) mapRevealInNotes(key); }, MAP_DOUBLE_PRESS_MS);
    return;
  }
  mapRevealInNotes(key);
}

// A tap on a box while reading. With the Notes on screen beside, it goes to
// the box in them, as a press always has — that disturbs nothing. With the Map
// alone (a phone, where the Notes would take the screen) it stays on the Map:
// the box and what it is tied to light up, and a small menu offers the Notes.
function mapReadTapNode(key, clientX, clientY) {
  if (isPartShown("notes")) {
    mapPressNode(key);
    return;
  }
  const node = mapCurrent.model?.byKey.get(key);
  if (!node) return;
  mapPick(key);
  mapLightNode(key);
  mapClosePopover();
  const menu = document.createElement("div");
  menu.className = "map-edge-menu map-read-menu";
  const caption = document.createElement("div");
  caption.className = "map-popover-title";
  caption.textContent = node.plain || "The start of the Notes";
  menu.appendChild(caption);
  menu.appendChild(mapMenuButton("Show in the Notes", () => mapPressNode(key)));
  if (node.children.length) {
    const folded = mapCurrent.folds.has(key);
    menu.appendChild(mapMenuButton(folded ? "Open this branch" : "Fold this branch", () => mapToggleFold(key)));
  }
  mapUi.popover.replaceChildren(menu);
  mapPlacePopover(clientX, clientY);
}

// ⋯: what the row had no room for — the zooms, Reset layout (arranging only),
// To the Canvas — under the Map's counts.
function mapOpenMoreMenu() {
  mapClosePopover();
  const menu = document.createElement("div");
  menu.className = "map-edge-menu map-more-menu";
  const caption = document.createElement("div");
  caption.className = "map-popover-title";
  caption.textContent = mapUi.status?.textContent || "";
  menu.appendChild(caption);
  if (mapUi.head?.classList.contains("is-tiny")) menu.appendChild(mapMenuButton("Fold all", () => mapFoldAll(true)));
  if (mapUi.head?.classList.contains("is-narrowest")) {
    menu.append(
      mapMenuButton("Open all", () => mapFoldAll(false)),
      mapMenuButton("Fit", () => mapFitView({ whole: true }))
    );
  }
  menu.append(
    mapMenuButton("Zoom in", () => mapZoomAt(1.2)),
    mapMenuButton("Zoom out", () => mapZoomAt(1 / 1.2))
  );
  if (!mapPrefs.read) {
    menu.appendChild(mapMenuButton("Reset layout", () => mapResetLayout()));
  }
  menu.appendChild(mapMenuButton("To the Canvas", () => mapCopyToCanvas()));
  mapUi.popover.replaceChildren(menu);
  const r = mapUi.more.getBoundingClientRect();
  mapPlacePopover(r.left + r.width / 2, r.bottom - 6);
}

// The row on one line: everything in it when it fits, else the counts and then
// the rarer tools are folded into ⋯. Measured, not guessed from a width — the
// same way the tabs give up their words (fitViewTabLabels, src/ui/view-mode.js).
let mapFitHeadFrame = 0;
function mapScheduleFitHead() {
  if (mapFitHeadFrame) return;
  mapFitHeadFrame = requestAnimationFrame(() => {
    mapFitHeadFrame = 0;
    mapFitHead();
  });
}

function mapFitHead() {
  const head = mapUi.head;
  if (!head || !head.clientWidth) return;
  const over = () => head.scrollWidth > head.clientWidth + 1;
  head.classList.remove("is-tight", "is-compact", "is-narrowest", "is-tiny");
  if (!over()) return;
  head.classList.add("is-tight");
  if (!over()) return;
  head.classList.add("is-compact");
  if (!over()) return;
  head.classList.add("is-narrowest");
  if (over()) head.classList.add("is-tiny");
}

// ── Read (👁) or arrange (✎) ──────────────────────────────────────────────
//
// On the ✎ | 👁 pill the Notes already wear in the top bar (#editNotesBtn):
// while the Map is the part in focus, the pill is the Map's — 👁 reads it
// (drag pans, a tap shows, nothing moves), ✎ arranges it (boxes drag, links
// are drawn). Kept on this device; a touch screen starts reading.

export function mapOwnsEditPill() {
  return state.viewMode === "map";
}

export function toggleMapReadMode() {
  mapPrefs.read = !mapPrefs.read;
  mapWritePrefs();
  mapClosePopover();
  if (mapLinkFromKey) mapCancelLinkMode();
  mapApplyReadMode();
  paintMapEditPill();
}

function mapApplyReadMode() {
  mapUi.stage?.classList.toggle("is-reading", Boolean(mapPrefs.read));
}

// The pill as the part in focus has it: the Map's mode while the Map is in
// focus, else the Notes' own (enterNotesEditing / resetNotesEditingUI set it
// the same way, src/notes/notes-view.js).
export function paintMapEditPill() {
  const pill = el.editNotesBtn;
  if (!pill) return;
  if (mapOwnsEditPill()) {
    const arranging = !mapPrefs.read;
    pill.classList.toggle("is-editing", arranging);
    pill.title = arranging
      ? "Arranging the Map — drag boxes, draw links. Press for 👁, to just read it"
      : "Reading the Map — nothing on it can be moved. Press for ✎, to arrange it";
    pill.setAttribute("aria-label", arranging ? "Arranging the Map" : "Reading the Map");
    pill.dataset.mapPill = "";
    return;
  }
  if (!("mapPill" in pill.dataset)) return;
  delete pill.dataset.mapPill;
  const editing = isNotesEditing();
  pill.classList.toggle("is-editing", editing);
  pill.title = editing ? "Back to preview" : "Edit notes";
  pill.setAttribute("aria-label", "Edit notes");
}

function mapToggleFold(key) {
  const node = mapCurrent.model?.byKey.get(key);
  if (!node || !node.children.length) return;
  const folds = mapFolds(mapCurrent.model); // the file's, not what Find has open
  if (mapCurrent.folds.has(key)) folds.delete(key);
  else folds.add(key);
  mapFindOpened.delete(key);
  mapWriteMapMeta({ fold: [...folds] }, mapCurrent.model);
  mapPaintMap({ keepAt: key });
}

// Every box back where the Map puts it. Arranging a Map by hand is work, so
// what this takes away is one press from coming back — and what was moved since
// the reset stays as it is.
function mapResetLayout() {
  const model = mapCurrent.model;
  if (!model) return;
  const { off, side } = mapSaved(model);
  const deckKey = mapDeckKey();
  const moved = Object.keys(off).length;
  mapWriteMapMeta({ off: {}, side: {} }, model);
  mapPaintMap({ refit: true });
  if (!moved && !Object.keys(side).length) {
    showToast("Every box is where the Map puts it", "info");
    return;
  }
  showToast(`Layout reset — ${moved === 1 ? "1 box" : `${moved} boxes`} put back`, "success", {
    action: {
      label: "Undo",
      onClick: () => {
        if (mapDeckKey() !== deckKey) { showToast("That was another file's Map", "info"); return; }
        const now = mapSaved(mapCurrentModel());
        mapWriteMapMeta({ off: { ...off, ...now.off }, side: { ...side, ...now.side } }, mapCurrentModel());
        mapPaintMap({ refit: true });
      }
    }
  });
}

function mapFoldAll(fold) {
  const model = mapCurrent.model;
  if (!model) return;
  const keys = fold
    // Not the centre itself: folding that would leave one box and nothing else.
    ? model.nodes.filter((node) => node.kind === MAP_KIND_HEADING && node.children.length && node.key !== model.centerKey).map((node) => node.key)
    : [];
  mapFindOpened.clear();
  mapWriteMapMeta({ fold: keys }, model);
  mapPaintMap({ refit: true });
}

const mapNextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));

// The Notes, on screen: beside the Map if there is room, else in its place.
async function mapBringNotesUp() {
  if (isPartShown("notes")) return true;
  if (!openSplitPart("notes")) setViewMode("notes");
  await mapNextFrame();
  await mapNextFrame();
  return isPartShown("notes");
}

// A press on a box: the Notes brought up and taken to it, the spot lit for a
// moment — and NOT selected (a selection is the reader's, and brings its strip
// and toolbar up over the very words they asked to see).
//
// Every kind of box, not only headings. A heading is found by its id, as the
// contents list finds it. Anything else — a bullet, the words set apart in one,
// a line under a heading — is found by searching what the Notes show for the
// words mapJumpNeedles gives (src/notes/map-model.js), nearest to where the box
// is written, so the same bullet under two headings lands on the right one.
// The Notes may only just have been brought up and still be drawing, so the
// search is kept up for a while before it falls back to the block at that
// place, and says so if even that is missing — it never quietly does nothing.
const MAP_JUMP_WAIT_MS = 1500;
const MAP_JUMP_RETRY_MS = 80;
const MAP_JUMP_FLASH_MS = 1600;
const MAP_JUMP_WORD_SELECTOR = "strong, b, em, i, u, mark, span[style], a";
const mapJumpTimers = new WeakMap();
let mapJumpSeq = 0;

async function mapRevealInNotes(key, { offset = null } = {}) {
  const model = mapCurrent.model;
  const node = model?.byKey.get(key);
  if (!node) return;
  const seq = ++mapJumpSeq;
  if (!(await mapBringNotesUp())) return;
  if (seq !== mapJumpSeq) return;
  const source = mapNotesBody();
  const editing = isNotesEditing() && el.notesEdit;
  if (node.kind === MAP_KIND_HEADING && offset == null && !editing) {
    const headings = ensureNotesHeadingIds();
    const sameWords = headings.filter((h) => String(h.text || "").trim().toLowerCase() === node.plain.toLowerCase());
    const heading = headings.find((h) => h.id === node.tocId) || sameWords[0] || null;
    if (heading) {
      mapClearNotesSelection();
      const landed = await scrollNotesHeadingIntoView(heading);
      flashNotesHeading(landed || heading);
      return;
    }
  }
  if (node.kind === MAP_KIND_ROOT && offset == null) {
    revealNoteAnchor({ offset: 0, source: source.slice(0, 60), text: notesAnchorPlainText(source.slice(0, 120)).slice(0, 60) }, { flash: false });
    return;
  }
  // A link's own place (offset): the line it is written on.
  const at = offset != null ? source.lastIndexOf("\n", Math.max(0, offset - 1)) + 1 : node.start;
  let lineEnd = source.indexOf("\n", at);
  if (lineEnd === -1) lineEnd = source.length;
  if (editing) {
    const wordEnd = offset == null && node.kind !== MAP_KIND_ITEM ? mapJumpWordEnd(source, at) : -1;
    mapJumpInEditor(at, wordEnd > at ? wordEnd : lineEnd);
    return;
  }
  const target = offset != null ? { start: at, plain: "", title: "", kind: "line" } : node;
  const range = await mapFindInNotes(target, at, seq);
  if (seq !== mapJumpSeq) return;
  if (!range) {
    showToast("Couldn't find that in the Notes");
    return;
  }
  mapClearNotesSelection();
  revealRenderedNoteRange(range, { flash: false });
  mapFlashTarget(mapJumpTargetFor(range, target));
}

async function mapFindInNotes(node, at, seq) {
  const needles = mapJumpNeedles(mapNotesBody(), node);
  const until = performance.now() + MAP_JUMP_WAIT_MS;
  for (;;) {
    if (seq !== mapJumpSeq) return null;
    const view = el.notesView;
    if (view && !view.hidden) {
      for (const text of needles) {
        const range = findRenderedNoteRange({ text }, at);
        if (range && view.contains(range.startContainer)) return range;
      }
    }
    if (performance.now() >= until) break;
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, MAP_JUMP_RETRY_MS)));
  }
  // Not found as words: the block written at that place, as the Notes drew it.
  const view = el.notesView;
  const block = view && !view.hidden ? notesBlockForRawOffset(view, state.notes || "", at) : null;
  if (!block?.isConnected || !view.contains(block)) return null;
  const range = document.createRange();
  range.selectNodeContents(block);
  return range;
}

// What lights up: the words set apart for a word's box, the bullet for a
// bullet's, else the paragraph (or cell, or quote) the words are in.
function mapJumpTargetFor(range, node) {
  const view = el.notesView;
  const from = range.startContainer.nodeType === Node.TEXT_NODE ? range.startContainer.parentElement : range.startContainer;
  if (!view || !from || !view.contains(from)) return null;
  const inside = (found) => (found && found !== view && view.contains(found) ? found : null);
  const block = inside(from.closest(NOTES_BLOCK_SELECTOR));
  if (node.kind === MAP_KIND_TERM || node.kind === MAP_KIND_MARK) {
    const word = inside(from.closest(MAP_JUMP_WORD_SELECTOR));
    if (word && (!block || block.contains(word))) return word;
  }
  if (node.kind === MAP_KIND_ITEM) {
    const item = inside(from.closest("li"));
    if (item) return item;
  }
  return block || inside(from);
}

function mapFlashTarget(target) {
  if (!target) return;
  target.classList.remove("map-jump-target");
  // A second press on the same box starts the flash again.
  void target.offsetWidth;
  target.classList.add("map-jump-target");
  clearTimeout(mapJumpTimers.get(target));
  mapJumpTimers.set(target, setTimeout(() => target.classList.remove("map-jump-target"), MAP_JUMP_FLASH_MS));
}

// A selection left in the Notes would put its strip over the spot.
function mapClearNotesSelection() {
  const sel = window.getSelection?.();
  if (!sel || !sel.rangeCount) return;
  const view = el.notesView;
  if (view && sel.anchorNode && view.contains(sel.anchorNode)) sel.removeAllRanges();
}

// A jump into the editor (Source or Live editing): the caret at the start of
// the line, the line brought up and flashed — and NOT selected. A selection
// is what the reader makes to act on text, and it brings the selection's
// strip and toolbar up with it, over the very line they asked to see.
function mapJumpInEditor(at, lineEnd) {
  const edit = el.notesEdit;
  const pos = Math.max(0, Math.min(at, edit.value.length));
  edit.setSelectionRange(pos, pos);
  edit.focus();
  if (isLiveNotesEditing()) {
    liveRevealAt(pos);
    // After the scroll has drawn, so the band lands on the line where it is.
    requestAnimationFrame(() => requestAnimationFrame(() => mapFlashLiveLine(pos, Math.max(pos, Math.min(lineEnd, edit.value.length)))));
  } else {
    revealNotesCaretAt(pos, { flash: true });
  }
}

// The brief band over a line (or the words of a word's box) in Live editing,
// as the Source editor's caret line flashes on a jump.
function mapFlashLiveLine(from, to) {
  const rect = liveSelectionRect(from, to);
  if (!rect || !rect.height) return;
  const band = document.createElement("div");
  band.className = "map-jump-flash";
  band.setAttribute("aria-hidden", "true");
  Object.assign(band.style, {
    left: `${rect.left - 6}px`,
    top: `${rect.top - 2}px`,
    width: `${Math.max(rect.width, 40) + 12}px`,
    height: `${rect.height + 4}px`
  });
  document.body.appendChild(band);
  setTimeout(() => band.remove(), 1300);
}

// ── Links ─────────────────────────────────────────────────────────────────

function mapStartLinkFrom(key) {
  mapLinkFromKey = key;
  mapUi.stage.classList.add("is-linking");
  const node = mapCurrent.model?.byKey.get(key);
  mapUi.status.textContent = `Link from “${node?.plain || ""}” — press the box it goes to (Esc to stop)`;
  mapUi.stage.focus({ preventScroll: true });
}

function mapCancelLinkMode() {
  mapLinkFromKey = null;
  mapUi.stage?.classList.remove("is-linking");
  mapPaintStatusOnly();
}

function mapPaintStatusOnly() {
  if (!mapCurrent.model) return;
  const links = mapCurrent.edges.filter((edge) => edge.kind === MAP_EDGE_LINK).length;
  const mentions = mapCurrent.edges.filter((edge) => edge.kind === MAP_EDGE_MENTION).length;
  mapUi.status.textContent = mapStatusText(mapCurrent.model, links, mentions);
}

let mapGhost = null;

function mapDrawLinkGhost(fromKey, clientX, clientY) {
  const p = mapCurrent.layout?.pos.get(fromKey);
  if (!p) return;
  if (!mapGhost) {
    mapGhost = mapSvgEl("path", { class: "map-link-ghost", "marker-end": "url(#mapArrowHead)" });
    mapUi.svgOver.appendChild(mapGhost);
  }
  const [x, y] = mapToWorld(clientX, clientY);
  const [sx, sy] = [p.x + p.w, p.y + p.h / 2];
  mapGhost.setAttribute("d", `M${sx} ${sy} L${x} ${y}`);
  const over = mapNodeKeyAt(clientX, clientY);
  mapCurrent.elements?.forEach((box, k) => box.classList.toggle("is-link-target", k === over && k !== fromKey));
}

function mapRemoveLinkGhost() {
  mapGhost?.remove();
  mapGhost = null;
  mapCurrent.elements?.forEach((box) => box.classList.remove("is-link-target"));
}

// Writes `next` (the Notes' body) as the Notes, one undo step.
function mapWriteNotesBody(next, label) {
  const body = mapNotesBody();
  const full = state.notes || "";
  if (next == null || next === body) return false;
  if (!full.startsWith(body)) {
    showToast("The Notes changed under the Map — try again", "error");
    return false;
  }
  const whole = next + full.slice(body.length);
  if (isNotesEditing() && el.notesEdit) {
    // The editor is open (Source or Live editing): it is where the Notes are,
    // so the change goes into it, and Live editing follows the text box.
    pushNotesUndo(label);
    state.notes = whole;
    el.notesEdit.value = rawEditorValueFor(whole);
    el.notesEdit.dispatchEvent(new Event("input", { bubbles: true }));
  } else {
    const config = renderTargetConfig("notes");
    pushNotesUndo(label);
    config.setSource(whole);
    if (isPartShown("notes")) config.rerender();
  }
  scheduleDeckAutosave();
  mapWatchedNotes = state.notes;
  mapPaintMap();
  return true;
}

function mapLinkToast(message) {
  showToast(message, "success", { action: { label: "Undo", onClick: () => { undoNotes().then(() => mapPaintMap()); } } });
}

function mapMakeLink(fromKey, toKey, label) {
  const model = mapCurrentModel();
  const added = addMapLink(mapNotesBody(), model, fromKey, toKey, label);
  if (!added) {
    showToast("Those two cannot be linked", "info");
    return;
  }
  if (mapWriteNotesBody(added.text, "Link")) {
    const to = model.byKey.get(toKey);
    mapLinkToast(`Linked to “${to?.plain || ""}” in the Notes`);
  }
}

// ── The small popover: a label to type, or a line's menu ─────────────────

function mapPlacePopover(clientX, clientY) {
  const stage = mapUi.stage.getBoundingClientRect();
  mapUi.popover.hidden = false;
  const w = mapUi.popover.offsetWidth;
  const h = mapUi.popover.offsetHeight;
  const x = Math.max(8, Math.min(stage.width - w - 8, (clientX ?? stage.left + stage.width / 2) - stage.left - w / 2));
  const y = Math.max(8, Math.min(stage.height - h - 8, (clientY ?? stage.top + stage.height / 2) - stage.top + 12));
  mapUi.popover.style.left = `${x}px`;
  mapUi.popover.style.top = `${y}px`;
}

function mapClosePopover() {
  if (!mapUi.popover || mapUi.popover.hidden) return;
  mapUi.popover.hidden = true;
  mapUi.popover.replaceChildren();
  // After whatever closed it has done its work with the boxes as they are.
  if (mapRepaintPending) setTimeout(mapPaintIfPending, 0);
}

function mapLabelForm({ title, value = "", submit, clientX, clientY }) {
  mapClosePopover();
  const form = document.createElement("form");
  form.className = "map-label-form";
  const caption = document.createElement("div");
  caption.className = "map-popover-title";
  caption.textContent = title;
  const input = document.createElement("input");
  input.type = "text";
  input.value = value;
  input.placeholder = "Label (optional): causes, needs, part of…";
  input.maxLength = 60;
  const row = document.createElement("div");
  row.className = "map-popover-row";
  const ok = document.createElement("button");
  ok.type = "submit";
  ok.className = "map-tool is-primary";
  ok.textContent = "Link";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "map-tool";
  cancel.textContent = "Cancel";
  cancel.addEventListener("click", () => mapClosePopover());
  row.append(ok, cancel);
  form.append(caption, input, row);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const words = input.value.trim();
    mapClosePopover();
    submit(words);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); mapClosePopover(); mapUi.stage.focus({ preventScroll: true }); }
  });
  mapUi.popover.appendChild(form);
  mapPlacePopover(clientX, clientY);
  input.focus({ preventScroll: true });
  input.select();
}

function mapAskLabelThenLink(fromKey, toKey, clientX, clientY) {
  const model = mapCurrent.model;
  const from = model?.byKey.get(fromKey);
  const to = model?.byKey.get(toKey);
  if (!from || !to) return;
  if (to.kind === MAP_KIND_ROOT) {
    showToast("A link goes to a heading, an item, a term or a highlight", "info");
    return;
  }
  if (!mapLinkAddress(model, to)) {
    showToast(`Another box says “${to.plain}” too, and the link would go to that one — link to the heading over it, or change its words`, "info");
    return;
  }
  mapLabelForm({
    title: `“${from.plain}” → “${to.plain}”`,
    submit: (label) => mapMakeLink(fromKey, toKey, label),
    clientX,
    clientY
  });
}

function mapMenuButton(label, run) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "md-menu-item";
  b.textContent = label;
  b.addEventListener("click", () => { mapClosePopover(); run(); });
  return b;
}

function mapOpenEdgeMenu(index, clientX, clientY) {
  const edge = mapCurrent.edges[index];
  if (!edge) return;
  const model = mapCurrent.model;
  const from = model.byKey.get(edge.from);
  const to = model.byKey.get(edge.to);
  mapClosePopover();
  const menu = document.createElement("div");
  menu.className = "map-edge-menu";
  const caption = document.createElement("div");
  caption.className = "map-popover-title";
  caption.textContent = edge.kind === MAP_EDGE_LINK
    ? `“${from?.plain || ""}” → ${edge.label ? `${edge.label} → ` : ""}“${to?.plain || ""}”`
    : `“${from?.plain || ""}” names “${to?.plain || ""}”`;
  menu.appendChild(caption);
  if (edge.kind === MAP_EDGE_LINK) {
    menu.append(
      mapMenuButton("Label…", () => mapLabelForm({
        title: "The link's label",
        value: edge.label || "",
        submit: (label) => {
          const next = relabelMapLink(mapNotesBody(), edge, label);
          if (next == null) showToast("That link is no longer in the Notes", "info");
          else mapWriteNotesBody(next, "Label");
        },
        clientX,
        clientY
      })),
      mapMenuButton("Show in the Notes", () => mapRevealInNotes(edge.from, { offset: edge.at })),
      mapMenuButton("Delete link", () => {
        const next = removeMapLink(mapNotesBody(), edge);
        if (next == null) { showToast("That link is no longer in the Notes", "info"); return; }
        if (mapWriteNotesBody(next, "Delete link")) mapLinkToast("Link taken out of the Notes");
      })
    );
  } else {
    menu.append(
      mapMenuButton("Make it a link", () => mapAskLabelThenLink(edge.from, edge.to, clientX, clientY)),
      mapMenuButton("Show in the Notes", () => mapRevealInNotes(edge.from, { offset: edge.at }))
    );
  }
  mapUi.popover.appendChild(menu);
  mapPlacePopover(clientX, clientY);
}

// ── The tools ─────────────────────────────────────────────────────────────

function mapOnToolClick(event) {
  const target = event.target.closest?.("[data-map-action]");
  if (!target) return;
  const action = target.dataset.mapAction;
  if (action.startsWith("toggle:")) {
    const name = action.slice(7);
    mapPrefs[name] = !mapPrefs[name];
    mapWritePrefs();
    mapUi.toggles[name]?.setAttribute("aria-pressed", mapPrefs[name] ? "true" : "false");
    mapPaintMap({ refit: name === "leaves" });
    return;
  }
  if (action === "more") { mapOpenMoreMenu(); return; }
  if (action === "find") { if (mapFind.open) mapCloseFind(); else mapOpenFind(); return; }
  if (action === "fold-all") mapFoldAll(true);
  else if (action === "open-all") mapFoldAll(false);
  else if (action === "fit") mapFitView({ whole: true });
  else if (action === "zoom-in") mapZoomAt(1.2);
  else if (action === "zoom-out") mapZoomAt(1 / 1.2);
  else if (action === "reset-layout") mapResetLayout();
  else if (action === "to-canvas") mapCopyToCanvas();
}

async function mapCopyToCanvas() {
  if (!mapCurrent.model || mapCurrent.model.nodes.length <= 1) {
    showToast("Nothing on the Map to copy yet", "info");
    return;
  }
  const { copyMapToCanvas, mapTooBigForCanvas, mapTooBigMessage } = await import("./map-to-canvas.js?v=__BUILD__");
  if (mapTooBigForCanvas(mapCurrent.layout?.bounds)) {
    showToast(mapTooBigMessage(), "info");
    return;
  }
  await copyMapToCanvas({
    model: mapCurrent.model,
    visible: mapCurrent.visible,
    offsets: mapSaved(mapCurrent.model).off,
    sides: mapCurrent.layout?.sides || {},
    showMentions: mapPrefs.mentions,
    showSummaries: mapPrefs.summaries
  });
}

// ── Keeping up with the Notes ─────────────────────────────────────────────

// Not under a hand that is dragging or drawing a line, nor under a label being
// typed: a repaint would take the box or the words away. It waits, and is drawn
// when that is done — it used to be dropped, and the Map then showed the old
// Notes until they changed again.
function mapHandBusy() {
  return Boolean(mapGesture || (mapUi.popover && !mapUi.popover.hidden && mapUi.popover.querySelector(".map-label-form")));
}

function mapScheduleRepaint(ms = MAP_REPAINT_DEBOUNCE_MS) {
  clearTimeout(mapRepaintTimer);
  mapRepaintTimer = setTimeout(() => {
    mapRepaintPending = true;
    mapPaintIfPending();
  }, ms);
}

function mapPaintIfPending() {
  if (mapRepaintPending && !mapHandBusy() && isPartShown("map")) mapPaintMap();
}

function mapWatchNotes() {
  clearInterval(mapWatchTimer);
  mapWatchTimer = setInterval(() => {
    if (!isPartShown("map") || document.visibilityState === "hidden") {
      if (!isPartShown("map")) clearInterval(mapWatchTimer);
      return;
    }
    // Turned into another chapter of one page: nothing scrolled to say so.
    if (activeChapterIndex !== mapWatchedChapter) mapScheduleHere();
    mapWatchedChapter = activeChapterIndex;
    if (state.notes === mapWatchedNotes && state.deckTitle === mapWatchedTitle && mapView.deckKey === mapDeckKey()) return;
    mapWatchedNotes = state.notes;
    mapWatchedTitle = state.deckTitle;
    mapScheduleRepaint();
  }, MAP_WATCH_MS);
}

// The Map's tab pressed, or the Map opened beside another part.
export function showNotesMap() {
  if (!mapBuildStage()) return;
  mapApplyReadMode();
  mapScheduleFitHead();
  mapWatchedNotes = state.notes;
  mapWatchedTitle = state.deckTitle;
  mapPaintMap();
  mapWatchNotes();
  // A size it was drawn at while hidden is no size: fit once it has one.
  if (!mapView.fitted) requestAnimationFrame(() => mapFitView());
}

// For tools/notes-map-browser-check.mjs: what is drawn, in Map units.
export function notesMapSnapshot() {
  if (!mapCurrent.model) return null;
  return {
    nodes: [...(mapCurrent.elements?.keys() || [])],
    edges: mapCurrent.edges.map((edge) => ({ kind: edge.kind, from: edge.from, to: edge.to, label: edge.label || "" })),
    view: { ...mapView },
    here: mapHereKey,
    found: [...mapFind.matches]
  };
}

export const notesMapForCheck = { mapMakeLink, removeLink: (edge) => mapWriteNotesBody(removeMapLink(mapNotesBody(), edge), "Delete link"), mapPaintMap, mapRevealInNotes, mapToggleFold };
