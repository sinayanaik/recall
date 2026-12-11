// The rail focus mode gives back.
//
// `body.chrome-collapsed` folds the appbar — the title bar — away
// (styles/12-notes.css:1255): file title, category, card score and sync
// countdown that nobody reading a paper is reading. It used to fold the whole
// view-mode row with it, and this rail was written as the way back to the table
// of contents, the tabs and the library, all of which lived in those two bars.
// The row stays on screen in focus mode now (styles/67-focus-fold.css), so the
// tabs and tools are where they always are; the rail keeps the way back to the
// library — which only the title bar had — and its quick copies of the rest.
//
// So this is what stays behind: a small ☰ on the right edge that expands into
// those controls, and puts itself away afterwards.
//
// It was a nine-pixel grip, on the argument that an icon at that size is a guess
// and a grip says "there is something here" without naming it. In use nobody
// found it — "I am not seeing anything in focus mode" — for reasons that are
// specific and are set out in styles/38-reading-rail.css: a 26%-alpha tint has
// no background it reliably contrasts with, right:0 lands it on the scrollbar,
// and top:50% is the one band the eye does not sweep. The grip is a real button
// now, it sits near the top, and refreshReadingRail lights it for a beat as the
// header folds so it is seen at the moment it is wanted.
//
// ── It is the way IN as well as the way out ────────────────────────────────
//
// It used to exist ONLY while the chrome was collapsed, on the argument that
// outside focus mode every one of these controls is already on screen in the row
// above, so a second permanently-visible copy is a second thing to keep in step
// and a second thing to explain.
//
// That argument holds for the CONTENTS of the tray and does not hold for the
// tray itself, because it leaves the rail unable to be the way in. On a phone
// the routes into focus mode were: scroll down (portrait only, back when
// folding was scroll-driven — since removed, see the note at the top of
// src/ui/chrome.js), Ctrl+. (no keyboard), or the ⤢ row inside the notes ⋯
// menu. So on a landscape phone, which is the shape where the app's own header
// costs the largest fraction of the screen, focus mode was three presses deep
// inside a menu and full screen was beside it. "There should be some dedicated
// reliable button for full / focus screen in even mobile screen landscape mode"
// is exactly that.
//
// So the rail is on screen whenever a deck is open — quiet while the chrome is
// up, full strength once it folds (styles/38-reading-rail.css) — and the two
// mode rows are pinned to the bottom of the tray so they never fall below a
// scroll on a short screen.
//
// ── Two rules it still follows ─────────────────────────────────────────────
//
//   • Its buttons are NEW nodes, not moved ones. The notes and document controls
//     are moved into the view-mode row precisely because they carry handlers
//     (see notes-head-overflow.js); these carry none — every one calls a
//     function that already exists — so there is nothing to lose by building
//     them, and building them is what lets both copies exist at once.
//   • It never becomes a second opinion about where the reader is. setViewMode
//     paints `is-active` onto the rail's buttons in the same pass it paints the
//     tabs, and refreshDocumentTab hides the Document icon on a deck with no PDF
//     in the same pass it hides the PDF tab.
//
// ── The right edge, deliberately ───────────────────────────────────────────
//
// The left edge belongs to the app's own back gesture (src/ui/back-gesture.js),
// and the text belongs to the touch-selection controller's handles. The right
// edge is where a scrollbar already trains the eye to reach and where neither of
// those two is listening.

import { el } from "../core/dom.js?v=__BUILD__";
import { toggleDocumentToc } from "../documents/pdf-outline.js?v=__BUILD__";
import { state } from "../core/state.js?v=__BUILD__";
import { openMyDecksPanel } from "./deck-header.js?v=__BUILD__";
import { openHome } from "./home.js?v=__BUILD__";
import { shutDownApp } from "./shutdown.js?v=__BUILD__";
import { isFocusModeActive, setFocusMode, toggleImmersiveMode } from "./chrome.js?v=__BUILD__";
import { toggleLandscape } from "./orientation.js?v=__BUILD__";
import { currentViewStyleScope, setViewMode, toggleSplitPartsMenu } from "./view-mode.js?v=__BUILD__";
import { toggleNotesToc } from "../notes/toc.js?v=__BUILD__";
import { goToBookmark } from "../notes/bookmark.js?v=__BUILD__";
import { toggleTeleprompter } from "../notes/teleprompter.js?v=__BUILD__";
import { togglePdfTeleprompter } from "../documents/pdf-teleprompter.js?v=__BUILD__";
import { openStylePanel } from "../cloud/style-sync.js?v=__BUILD__";
import { openSectionStyle } from "./style-popover.js?v=__BUILD__";
import { reconcileAllDecks } from "../sync/reconcile.js?v=__BUILD__";
import { fitDocumentToWidth } from "../documents/pdf-view.js?v=__BUILD__";
import { openPaperMenu } from "../documents/paper-menu.js?v=__BUILD__";
import { chooseInkTool, toggleBlockButton, toggleInkRail } from "./ink-rail.js?v=__BUILD__";
import { toggleRegionSelect } from "../documents/pdf-region.js?v=__BUILD__";
import { inkTool } from "../documents/pdf-ink.js?v=__BUILD__";
import { deckHasPdf, onDocumentSurface } from "../documents/doc-slot.js?v=__BUILD__";

export function isReadingRailExpanded() {
  return el.readingRail?.dataset.expanded === "true";
}

export function setReadingRailExpanded(open) {
  const rail = el.readingRail;
  if (!rail) return;
  rail.dataset.expanded = open ? "true" : "false";
  el.readingRailGrip?.setAttribute("aria-expanded", open ? "true" : "false");
}

// ── Why there is no idle timer here any more ───────────────────────────────
//
// There was one: RAIL_IDLE_MS, 3200ms, armed on every touch-open, on the
// argument that a finger has no pointerleave so something has to end it. What
// actually ends it is already covered three ways — pressing a row, pressing
// anywhere else on the page (the capture-phase pointerdown below), and now the ✕
// in the tray's own head. The timer only ever added a fourth way that fires
// while the reader is still looking at the tray, deciding: sixteen labelled rows
// is more than 3.2 seconds of reading, so the common outcome was the menu
// closing itself mid-decision and having to be opened again. That is the
// "not seamlessly changing the modes" half of the report.
function expandRail() {
  setReadingRailExpanded(true);
  // Which rows apply, and which way each mode is set — read at the moment the
  // tray is opened rather than when one of its own rows is pressed, since dark
  // page and region select can equally have been flipped from the document
  // controls before focus mode folded them away.
  refreshReadingRailRows();
}

// How long the grip stays lit after focus mode is entered. Long enough to be
// noticed at the moment the header vanishes — which is when the reader is
// actually asking where the tabs went — and short enough that it is a flicker
// on the edge rather than a second piece of furniture.
export const RAIL_HINT_MS = 1500;

let hintTimer = 0;

// WHETHER the rail is on screen is decided in CSS, from one fact the app already
// publishes: whether #viewModeToggle is hidden (updateCardControls hides it when
// no deck is loaded, and a rail of view tabs and "contents" means nothing
// without one). It is reached with :has() from <body>, the same way
// styles/33-reading-chrome.css reaches the appbar from the quiz panel — so there
// is no second opinion here that could go stale, and no import edge from the
// module that owns that fact.
//
// body.chrome-collapsed no longer decides whether the rail EXISTS, only how loud
// it is. See the note at the top of this file.
//
// One thing is left for JavaScript: say the rail is there. The grip is
// deliberately quiet, and a quiet control on a screen edge is findable only by
// someone who already knows about it — which was the whole of the report that
// produced the ☰ redesign. So entering focus mode brightens it for
// RAIL_HINT_MS. applyChromeCollapse calls this in the same breath as it toggles
// the class, so the hint lands on exactly the frame the header folds away on and
// never on any other.
//
// ── It no longer closes the tray ──────────────────────────────────────────
//
// It used to, whenever the chrome came back: a tray left expanded was a column
// of icons that would reappear already open the next time focus mode was
// entered. That was true while the rail vanished with the chrome, and it is the
// wrong behaviour now — because the tray is where focus mode is turned OFF, and
// this ran as a consequence of turning it off. Press Focus mode, watch the thing
// you pressed it in disappear, and the switch you were looking at is gone before
// it has finished moving. For the two rows this redesign is about that is the
// difference between a switch and a trapdoor.
//
// The tray still closes three ways, all of them the reader's: the ✕ in its head,
// a press anywhere else on the page, and pressing a row that goes somewhere.
export function refreshReadingRail() {
  const rail = el.readingRail;
  if (!rail) return;
  clearTimeout(hintTimer);
  hintTimer = 0;
  if (!document.body.classList.contains("chrome-collapsed")) {
    rail.classList.remove("is-hinting");
    return;
  }
  rail.classList.add("is-hinting");
  hintTimer = setTimeout(() => rail.classList.remove("is-hinting"), RAIL_HINT_MS);
}

// ── Which rows belong to the view being read ──────────────────────────────
//
// Some of the rail's rows belong to one surface: dark page and select a region
// mean nothing over a markdown note, and a row that does nothing when pressed is
// worse than no row.
//
// "Go to bookmark" used to be in that list, scoped to the notes. It is not any
// more: a bookmark is a spot on either reading surface now (src/notes/bookmark.js),
// and on a paper this row is the ONLY way back to it — the button it stands in
// for lives in .notes-head, which the Document view never shows. What it is
// still scoped by is whether there is a bookmark at all, and whether the reader
// is on a reading surface rather than studying cards; both are settled below
// rather than by data-rail-scope, because neither is a view name.
//
// Painted when the tray OPENS rather than from setViewMode, for two reasons:
// the tray is display:none until then, so there is no moment where a wrong
// answer is on screen; and reaching back into this file from view-mode.js would
// close the very import cycle the note at the top of this file exists to avoid
// — reading-rail reaches setViewMode, the bookmarks, the style panel and sync,
// and none of those may be pulled in ahead of view-mode's own evaluation.
export function refreshReadingRailRows() {
  const tray = el.readingRailTray;
  if (!tray) return;
  // The Document view is now reachable on a deck with no PDF, where it shows the
  // offer of one — so "the Document view is on screen" stopped being the same
  // question as "there is a document". Fit to width, dark page and select a
  // region all act on pages that do not exist there.
  //
  // "document" as a SCOPE means the document surface, and the Write tab is that
  // surface showing the deck's other paper — fit to width, dark page and select
  // a region all mean exactly what they mean there. So the scope matches both
  // tabs, and "is there something to act on" asks about whichever document the
  // tab in front of the reader is showing.
  const documentSurfaceUp = onDocumentSurface();
  const hasDocument = Boolean(state.viewMode === "handwriting"
    ? (state.meta?.notebook || state.meta?.pdf?.notebook)
    : deckHasPdf(state.meta));
  // One of the document's rows means nothing on a notebook, and the rail must
  // not be the back door to a control the view itself has taken away: there is
  // nothing to teleprompt. The paper row stays — a Canvas has a tone of its own
  // to pick — and so does ▣, which boxes a diagram drawn there to make a card
  // of it.
  const onNotebook = state.viewMode === "handwriting";
  const NOT_ON_NOTEBOOK = new Set(["pdf-teleprompter"]);
  tray.querySelectorAll("[data-rail-scope]").forEach((node) => {
    const scope = node.dataset.railScope;
    const inScope = scope === "document" ? documentSurfaceUp : scope === state.viewMode;
    node.hidden = !inScope
      || (scope === "document" && !hasDocument)
      || (onNotebook && NOT_ON_NOTEBOOK.has(node.dataset.railAction));
  });
  // Contents belongs to both reading surfaces, so it carries no scope — but on
  // the Document view with nothing attached it would open the PDF outline drawer
  // to "No contents in this PDF", which is a true sentence about a file that is
  // not there.
  const contentsRow = tray.querySelector('[data-rail-action="contents"]');
  if (contentsRow) contentsRow.hidden = documentSurfaceUp && !hasDocument;
  // "Go to bookmark" only once there is one to go to, exactly as
  // refreshBookmarkButtonUI hides the button this row stands in for — and only
  // on a reading surface, because jumping to a spot in a book from the middle of
  // a card review is not what the press means.
  //
  // Assigned outright rather than only when the row is already showing. That
  // guard belonged to the days when the data-rail-scope pass above owned this
  // row's `hidden`; with the scope gone, a row hidden once for want of a
  // bookmark would never have come back.
  const goRow = tray.querySelector('[data-rail-action="bookmark-go"]');
  if (goRow) goRow.hidden = Boolean(el.bookmarkGoBtn?.hidden) || state.viewMode === "cards";
  // Says where the reader is, at the top of the tray. The tray is a list of
  // places to go and things to do TO SOMETHING, and naming the something is what
  // makes "Contents" and "Bookmark here" unambiguous when three of the four
  // views could plausibly own them.
  if (el.readingRailViewName) el.readingRailViewName.textContent = VIEW_NAMES[state.viewMode] || "Reading";
  refreshRailGroupHeadings();
  refreshReadingRailModes();
}

const VIEW_NAMES = {
  cards: "Cards",
  notes: "Notes",
  // The key is the view mode and the value is what the reader calls it. They
  // stopped matching when the tab was renamed to PDF, and that is deliberate:
  // "document" is the name of #documentStage, which a deck's notebook shares.
  document: "PDFs",
  handwriting: "Canvas"
};

// A heading with nothing under it is worse than no heading — "This page" over an
// empty gap is a row that failed to render as far as the reader is concerned.
// Every heading knows its own group name, so this is a walk of the headings
// rather than of the rows.
function refreshRailGroupHeadings() {
  const tray = el.readingRailTray;
  if (!tray) return;
  tray.querySelectorAll(".rr-group").forEach((heading) => {
    const name = heading.dataset.railGroup || "";
    const rows = tray.querySelectorAll(`.reading-rail-btn[data-rail-group="${CSS.escape(name)}"]`);
    heading.hidden = ![...rows].some((row) => !row.hidden);
  });
}

// The rail's modes and one of its labels, read back off the controls that own
// them.
//
// Dark page, region select, full screen and focus mode each
// already publish their state as aria-pressed on their own button
// (togglePdfInvert, toggleRegionSelect, paintInlineNotesButton,
// paintImmersiveButton, applyChromeCollapse). All of those buttons are in the
// row focus mode folds away, so the rail's copies have to be told. Copying the
// answer is right and deriving it again would not be: two readings of one mode
// is exactly the "second opinion" this file exists to avoid.
export function refreshReadingRailModes() {
  const tray = el.readingRailTray;
  if (!tray) return;
  const row = (action) => tray.querySelector(`[data-rail-action="${action}"]`);
  const mirrorMode = (action, source) => {
    const node = row(action);
    if (!node) return;
    node.setAttribute("aria-pressed", source?.getAttribute("aria-pressed") === "true" ? "true" : "false");
  };
  mirrorMode("dark-page", el.documentDarkBtn);
  // refreshInkRail already writes aria-pressed on that button on every change,
  // so this row needs nothing of its own to stay in step.
  mirrorMode("ink", el.documentInkBtn);
  mirrorMode("view-only", el.documentEditBtn);
  mirrorMode("region", el.documentRegionBtn);
  mirrorMode("typewriter", el.documentInsertBtn);
  // Not mirrorMode: the tool is not a button's aria-pressed anywhere, it is the
  // engine's own state, and refreshInkRail paints the rail's four tool buttons
  // FROM it. Reading it directly is the same discipline — one statement of what
  // is armed — and it works with the pen's rail shut, which mirroring a button
  // inside a hidden panel would not.
  const penTextRow = row("pen-text");
  if (penTextRow) penTextRow.setAttribute("aria-pressed", inkTool() === "text" ? "true" : "false");
  mirrorMode("immersive", el.immersiveModeBtn);
  mirrorMode("focus", el.focusModeBtn);
  // Painted by paintTeleprompterToggles, which calls this through the hook
  // src/main.js registers — the session can start and end by Escape, Back, the
  // bar's ✕ or a change of file, none of them a press on this row.
  mirrorMode("teleprompter", el.teleprompterBtn);
  mirrorMode("pdf-teleprompter", el.documentTeleprompterBtn);
  // Landscape is offered only where the screen can actually be locked
  // (src/ui/orientation.js unhides the original), so the copy follows the
  // original's hidden as well as its pressed state.
  mirrorMode("rotate", el.rotateScreenBtn);
  const rotateRow = row("rotate");
  if (rotateRow) rotateRow.hidden = !el.rotateScreenBtn || el.rotateScreenBtn.hidden;
  // The edit pill says which way it is set with a CLASS, not aria-pressed
  // (enterNotesEditing/resetNotesEditingUI toggle `is-editing` on it), so this
  // one cannot go through mirrorMode. Same principle though: the answer is read
  // off the control that owns it, never derived a second time. Its label follows
  // too — the pill's title is already the sentence for whichever way it is set.
  const editRow = row("edit-notes");
  if (editRow) {
    const editing = Boolean(el.editNotesBtn?.classList.contains("is-editing"));
    editRow.setAttribute("aria-pressed", editing ? "true" : "false");
    const editLabel = editRow.querySelector(".rr-label");
    // While the Map is in focus the pill is the Map's (paintMapEditPill,
    // src/notes/map-view.js) and its aria-label already says which way.
    const mapPill = Boolean(el.editNotesBtn && "mapPill" in el.editNotesBtn.dataset);
    if (editLabel) editLabel.textContent = mapPill ? el.editNotesBtn.getAttribute("aria-label") : editing ? "Back to preview" : "Edit notes";
    const editIcon = editRow.querySelector(".rr-ico");
    if (editIcon) editIcon.textContent = editing ? "\u{1F441}" : "✎";
    if (el.editNotesBtn?.title) editRow.title = el.editNotesBtn.title;
  }
  // (The bookmark's SET row used to be mirrored here too, for its "Bookmark
  // here" / "Move bookmark here" label. There is no set row any more — the sync
  // saves the spot — and the row that is left says one thing whatever the state,
  // so it needs no mirroring at all. Whether it is SHOWN is the only question
  // left about it, and refreshReadingRailRows answers that.)
}

// The contents of whatever is being read. One button, because "contents" means
// one thing to a reader and the fact that a markdown TOC and a PDF outline are
// built by different modules is not their problem.
function toggleContents() {
  // Each surface's own opener, and neither is a `hidden` flip: both drawers are
  // revealed by an `.is-open` class (styles/12-notes.css:801). This row used to
  // flip `hidden` on the document drawer itself and got a fully transparent
  // panel parked off the left edge for its trouble — see openDocumentToc.
  if (onDocumentSurface()) return toggleDocumentToc();
  toggleNotesToc();
}

// One heading per run of rows carrying the same data-rail-group, inserted
// before the first of them. Exactly the shape moveButtonsIntoMenu uses for the
// notes ⋯ menu's data-nhm-group: the markup names the group and nothing in here
// holds a list that has to be edited when a row is added.
//
// The heading carries the group name back on its own dataset so
// refreshRailGroupHeadings can hide it when every row under it is hidden.
function buildRailGroupHeadings(tray) {
  let group = null;
  [...tray.querySelectorAll(".reading-rail-btn[data-rail-group]")].forEach((node) => {
    const name = node.dataset.railGroup || "";
    if (!name || name === group) {
      group = name;
      return;
    }
    group = name;
    const heading = document.createElement("div");
    heading.className = "rr-group";
    heading.dataset.railGroup = name;
    heading.setAttribute("role", "presentation");
    heading.textContent = name;
    node.parentNode.insertBefore(heading, node);
  });
}

export function initReadingRail() {
  const rail = el.readingRail;
  if (!rail) return;

  if (el.readingRailTray) buildRailGroupHeadings(el.readingRailTray);

  el.readingRailGrip?.addEventListener("click", () => {
    if (isReadingRailExpanded()) setReadingRailExpanded(false);
    else expandRail();
  });

  // ── The tray is a press, and only a press ─────────────────────────────────
  //
  // It used to open on `pointerenter` and close on `pointerleave` as well, on
  // the argument that hover makes the grip cost one gesture rather than two.
  // What that actually bought was a column of sixteen rows unfolding over the
  // page whenever the pointer crossed the right edge — which is where a
  // scrollbar is, where a reader's hand rests, and where a selection drag goes
  // to reach the end of a line. The hover guard for that last case
  // (hasStudyTextSelection) tells you the shape of the problem: a control that
  // needs to be told when not to appear is appearing when nobody asked.
  //
  // So the grip's own click handler above is the only way in, and the three ways
  // out are all the reader's: the ✕ in the tray's head, a row that goes
  // somewhere, and the capture-phase pointerdown below.
  rail.addEventListener("click", (event) => {
    // The tray's own ✕, checked before anything else so it can never be read as
    // a row. Its whole job is to be the way out that a finger can find — the
    // idle timer this replaced was the way out that found the reader instead.
    if (event.target.closest("#readingRailCloseBtn")) {
      setReadingRailExpanded(false);
      return;
    }
    const view = event.target.closest("[data-view-mode]");
    if (view) {
      setViewMode(view.dataset.viewMode, { deferRender: true });
      setReadingRailExpanded(false);
      return;
    }
    const button = event.target.closest("[data-rail-action]");
    if (!button) return;
    const action = button.dataset.railAction;
    // The ⫿ menu beside the tabs, which stay on screen in focus mode: one list
    // of parts to put side by side, opened from either place.
    if (action === "side-by-side") {
      setReadingRailExpanded(false);
      toggleSplitPartsMenu(true);
      return;
    }
    if (action === "home") openHome();
    else if (action === "decks") openMyDecksPanel();
    else if (action === "contents") toggleContents();
    else if (action === "bookmark-go") goToBookmark();
    else if (action === "teleprompter") toggleTeleprompter();
    else if (action === "pdf-teleprompter") togglePdfTeleprompter();
    else if (action === "style") openStylePanel();
    // This view's own section, the same one the ◐ in the tab row opens — which
    // focus mode folds away with the row. No anchor: the tray shuts as the
    // popover opens, so it is centred (or a sheet, on a phone).
    else if (action === "view-style") openSectionStyle(currentViewStyleScope(), null);
    else if (action === "sync") reconcileAllDecks({ explicit: true });
    else if (action === "shutdown") shutDownApp();
    else if (action === "immersive") toggleImmersiveMode();
    else if (action === "rotate") toggleLandscape();
    else if (action === "fit-width") fitDocumentToWidth();
    // The paper menu, anchored to the tab row's own paper button when it is on
    // screen and centred when focus mode has folded the row away.
    else if (action === "dark-page") openPaperMenu(el.documentDarkBtn?.getClientRects().length ? el.documentDarkBtn : null);
    else if (action === "ink") toggleInkRail();
    else if (action === "region") toggleRegionSelect();
    // Back to the pen rather than to whatever was armed before it: the two
    // tools this switches between are the two a reader means by "draw" and
    // "select", and coming back to the eraser because that is where they had
    // been an hour ago is a surprise nobody asked for.
    else if (action === "pen-text") chooseInkTool(inkTool() === "text" ? "pen" : "text");
    // A Block, as the top row's own Block button does it: tap where it goes.
    else if (action === "typewriter") toggleBlockButton();
    // The pill's own click, not a copy of what it does. Everything else in this
    // tray calls an exported function; the edit toggle's behaviour lives in an
    // anonymous listener in src/main.js and has no name to import, and giving it
    // one here would mean two readings of "is the editor open" that could drift.
    // A programmatic click reaches the button even though the row it sits in is
    // pointer-events:none while the chrome is folded — click() dispatches at the
    // element, it does not hit-test.
    else if (action === "edit-notes") el.editNotesBtn?.click();
    // ✎ | 👁 on the page, by the same route: the pill's own click.
    else if (action === "view-only") el.documentEditBtn?.click();
    // A toggle, not the one-way "Leave focus" this replaced — and now genuinely
    // two-way, because the rail is on screen whether or not focus mode is on. It
    // says which way it is set, which is the whole reason it changed: a control
    // that only ever offers to undo itself never tells you what state you are in.
    else if (action === "focus") setFocusMode(!isFocusModeActive());
    // ── The mode rows leave the tray open; everything else closes it ────────
    //
    // Every row here used to close the tray, which is right for the ones that GO
    // somewhere (a view, My Decks, the contents) and wrong for a toggle: pressing
    // Focus mode made the thing you pressed it in disappear, so you could not see
    // the switch move and could not press it again without re-opening the tray.
    // For the two rows this whole redesign is about — "some dedicated reliable
    // button for full / focus screen" — that is the difference between a switch
    // and a trapdoor.
    if (action !== "focus" && action !== "immersive" && action !== "rotate" && action !== "view-only") setReadingRailExpanded(false);
    // The modes among these say which way they are set, and the functions that
    // own that state paint their ORIGINAL buttons — which are in the row's ⋯
    // menu, not here. So the rail reads the answer back off them.
    refreshReadingRailModes();
  });

  // A press anywhere else folds it back up — the rail overlays the page, and one
  // left open is a column of icons sitting on top of what is being read.
  document.addEventListener("pointerdown", (event) => {
    if (!isReadingRailExpanded()) return;
    if (event.target.closest("#readingRail")) return;
    setReadingRailExpanded(false);
  }, true);

  refreshReadingRail();
}
