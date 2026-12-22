// The popup editor for a note attached to a highlight (Kindle-style
// "note over a highlight" — see format/highlight-notes.js for the storage
// side: the text is saved as plain markdown in a "Highlight Notes" section at
// the end of the note, so anything written here can equally be edited by hand
// in the raw editor). One singleton element, lazily built and repositioned/repopulated
// per open, the same idiom mark-menu.js uses for its own floating popup.
//
// Responsive without two code paths: the DOM is identical on phone and
// desktop, and styles/27-highlight-notes.css alone decides whether it renders
// as a floating window (positioned near the mark/row that opened it, and then
// wherever the reader puts it) or a full-width bottom sheet (a fixed CSS
// media-query rule that overrides the inline geometry the desktop branch sets).
//
// ── It saves as you type ──────────────────────────────────────────────────
//
// There was a Save button and a Cancel button. Nothing else in this app has
// one: the notes editor commits on input, a card face commits on blur, the
// deck autosaves on a timer. A note about a highlight is a sentence you jot
// while reading, and asking for a deliberate commit on it — with the popup
// closing on Escape and on a click outside, both of which threw the text away
// — meant the one surface in the app where you could lose what you had
// written. See flushNoteSave and the { rerender, undo } options it leans on.
//
// ── ...and it is a window, not a tooltip ──────────────────────────────────
//
// It used to be pinned under the mark that opened it, at a fixed size. Which is
// right for a glance and wrong for everything else: a note long enough to need
// two paragraphs was written through a 160px slot, and the popup covered the
// very sentence it was about, so there was no way to re-read the highlight
// while annotating it. It is now dragged by its header, resized from its
// corner, and remembers both — a reader who parks it on the right-hand margin
// gets it there for every highlight afterwards.

import { STYLE_ICON_SVG } from "../ui/style-icon.js?v=__BUILD__";
import { installModeKeys } from "../editor/markdown-keys.js?v=__BUILD__";
import { clearHighlightNoteAt, highlightRefAt, setHighlightNoteAt } from "../format/highlight-notes.js?v=__BUILD__";
import { createNoteEditorKit, noteEditorOverlayOpen } from "./note-editor-kit.js?v=__BUILD__";
import { renderNotesViewPinned } from "./notes-view.js?v=__BUILD__";
import { styleMobileMedia } from "../ui/style-tokens.js?v=__BUILD__";

let els = null;
// The key of the highlight being edited: a <mark>'s ordinal in state.notes for
// a note, a document highlight's own id for a PDF. null — never -1 — means "no
// editor open", so that a key of 0 (the first mark in a note) is not mistaken
// for "closed".
let openMarkIndex = null;

// ── Autosave ──────────────────────────────────────────────────────────────
//
// Long enough that a normal typing rhythm produces one save per phrase rather
// than one per word; short enough that the "Saved" line is reassurance rather
// than a question. Every way out of the popup flushes, so this only ever
// governs saves made WHILE typing — nothing depends on the timer having fired.
export const NOTE_AUTOSAVE_MS = 700;

let saveTimer = 0;
// The text last written to state.notes for the open mark. An unchanged value is
// not a save: without this, opening a note and closing it again would rewrite
// the section (and mark the deck dirty) for an edit nobody made.
let savedText = "";
// One undo snapshot per editing session, not one per pause — see the comment on
// rewriteFirstMarkNote's options.
let undoPushed = false;

// Set while the window has been placed around an editor that is still loading —
// the first note of a session. Live editing arrives taller than the empty box
// it was measured as, so it is placed once more when it does.
let placeWhenLoaded = null;
// Whether anything was actually written since the popup opened, so close() can
// repaint the note exactly once and only when there is something to repaint.
let dirtySinceOpen = false;

// ── The remembered window box ─────────────────────────────────────────────
// Same shape as FOCUS_MODE_KEY: a preference about how you like to work, not
// about one note, so it belongs to the device rather than to the deck.
export const NOTE_EDITOR_BOX_KEY = "recall:highlightNoteBox";

export function readStoredNoteBox() {
  try {
    const raw = JSON.parse(localStorage.getItem(NOTE_EDITOR_BOX_KEY) || "null");
    if (!raw || typeof raw !== "object") return null;
    const box = ["top", "left", "width", "height"].every((k) => Number.isFinite(raw[k])) ? raw : null;
    return box;
  } catch (_) {
    return null; // private mode, or something else wrote the key
  }
}

export function writeStoredNoteBox(box) {
  try {
    localStorage.setItem(NOTE_EDITOR_BOX_KEY, JSON.stringify(box));
  } catch (_) {
    /* private mode — the window still moves, it just won't be remembered */
  }
}

function ensureHighlightNoteEditor() {
  if (els?.root?.isConnected) return els;

  const root = document.createElement("div");
  root.className = "highlight-note-editor";
  root.hidden = true;

  const header = document.createElement("div");
  header.className = "highlight-note-editor-head";
  const title = document.createElement("span");
  title.className = "highlight-note-editor-title";
  title.textContent = "Note";
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "highlight-note-editor-close";
  closeBtn.setAttribute("aria-label", "Close");
  closeBtn.textContent = "×";
  // ◐ This window's own style — its text sizes, width and corners
  // (src/ui/style-popover.js, section "noteEditor"). Opened by the one listener
  // in src/main.js that every [data-style-scope-btn] goes through; a button, so
  // the header's drag (below) stands down for it like it does for ×.
  const styleBtn = document.createElement("button");
  styleBtn.type = "button";
  styleBtn.className = "highlight-note-editor-close highlight-note-editor-style";
  styleBtn.dataset.styleScopeBtn = "noteEditor";
  styleBtn.setAttribute("aria-haspopup", "dialog");
  styleBtn.setAttribute("aria-expanded", "false");
  styleBtn.setAttribute("aria-label", "Style the note window");
  styleBtn.title = "Style the note window";
  styleBtn.innerHTML = STYLE_ICON_SVG;
  header.append(title, styleBtn, closeBtn);

  // ── The editor itself ───────────────────────────────────────────────────
  //
  // The Notes' own: Live editing with its Live | Source switch, the / menu and
  // the [[ picker, the full formatting strip, and the registration that makes
  // the floating selection pill work over a note — all of it is
  // src/notes/note-editor-kit.js, because the Highlights pane writes the same
  // note with the same tools and the two used to be one implementation and one
  // bare textarea.
  //
  // What is left here is what makes this a WINDOW: a header you drag it by, a
  // footer that says whether the text is safe, a grip you resize it from, and
  // the box it remembers.
  const kit = createNoteEditorKit({
    live: true,
    onEscape: () => closeHighlightNoteEditor(),
    // A [[link]] opens another file. This note's text goes into the file it is
    // in before that file is put away.
    onFollowLink: () => closeHighlightNoteEditor(),
    onInput: () => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(flushNoteSave, NOTE_AUTOSAVE_MS);
    },
    onModeChange: () => {
      if (!placeWhenLoaded || kit.isLoading()) return;
      const place = placeWhenLoaded;
      placeWhenLoaded = null;
      place();
    }
  });
  const { textarea } = kit;

  const footer = document.createElement("div");
  footer.className = "highlight-note-editor-foot";
  const deleteBtn = document.createElement("button");
  deleteBtn.type = "button";
  deleteBtn.className = "highlight-note-editor-delete";
  deleteBtn.textContent = "Delete note";
  const spacer = document.createElement("span");
  spacer.className = "highlight-note-editor-spacer";
  // Where Save and Cancel used to be. A status line, not a button: there is
  // nothing left to press, and the only question the two buttons were really
  // answering ("is my text safe?") is the one this answers directly.
  // aria-live so a screen reader hears the save land without being interrupted
  // mid-sentence — polite, because it is reassurance rather than news.
  const status = document.createElement("span");
  status.className = "highlight-note-editor-status";
  status.setAttribute("aria-live", "polite");
  footer.append(deleteBtn, spacer, status);

  // Bottom-right resize grip. Same idiom as the notes' own image handles
  // (src/images/surface-controls.js): a real element rather than CSS `resize`,
  // because `resize` needs `overflow: auto` on the box it is applied to and
  // this popup's scrolling belongs to the editor inside it.
  const grip = document.createElement("span");
  grip.className = "highlight-note-editor-grip";
  grip.setAttribute("aria-hidden", "true");

  root.append(header, kit.root, footer, grip);
  document.body.appendChild(root);

  // ── Saving ───────────────────────────────────────────────────────────────
  //
  // The one place a note is written, so the four ways out of the popup and the
  // debounce all agree about what "saved" means. Returns without touching
  // anything when the text has not moved since the last write — which is the
  // common case for open-and-close, and is what stops merely LOOKING at a note
  // rewriting the section and marking the deck dirty.
  const flushNoteSave = () => {
    clearTimeout(saveTimer);
    saveTimer = 0;
    if (openMarkIndex == null) return;
    const text = textarea.value;
    if (text === savedText) return;
    // { rerender: false } — the text being written lives in the "Highlight
    // Notes" section at the END of the document, not in the paragraph the
    // reader is looking at, so there is nothing on screen to repaint and
    // renderNotesViewPinned on a book between keystrokes is not a thing to do.
    // The one repaint happens on close, where it also picks up the badge on
    // the mark itself (src/notes/highlight-badges.js).
    //
    // { undo: !undoPushed } — one Ctrl+Z step for the whole editing session,
    // the same shape applyFormatToTextarea uses for a formatting run. A stack
    // with one entry per typing pause is not an undo stack.
    // false means the highlight could not be found (it was removed while the
    // note was open): the text stays in the box, unsaved, and says so — it is
    // never written onto a different highlight instead.
    if (noteHandlers.save(openMarkIndex, text, { rerender: false, undo: !undoPushed }) === false) {
      status.textContent = "Not saved — this highlight is gone";
      status.classList.add("is-visible");
      return;
    }
    undoPushed = true;
    savedText = text;
    dirtySinceOpen = true;
    // The delete button only makes sense once there is something to delete,
    // and autosave is what makes that change while the popup is open.
    deleteBtn.hidden = !text.trim();
    showSaved();
  };

  let savedFadeTimer = 0;
  function showSaved() {
    clearTimeout(savedFadeTimer);
    status.textContent = "Saved";
    status.classList.add("is-visible");
    // Fades rather than sticks. A permanent "Saved" is a label, and a label
    // that never changes stops being read; one that appears as you pause says
    // something.
    savedFadeTimer = setTimeout(() => status.classList.remove("is-visible"), 1800);
  }

  closeBtn.addEventListener("click", () => closeHighlightNoteEditor());
  deleteBtn.addEventListener("click", () => {
    if (openMarkIndex == null) return closeHighlightNoteEditor();
    // Cancel the pending autosave rather than letting it re-add what was just
    // deleted: the timer holds the old text, and it would fire after this.
    clearTimeout(saveTimer);
    saveTimer = 0;
    noteHandlers.remove(openMarkIndex, { undo: !undoPushed });
    savedText = "";
    // Deleted, then closed — the note IS gone from the section, and the mark
    // it was written on still wears its number until a repaint.
    dirtySinceOpen = true;
    closeHighlightNoteEditor();
  });
  // Escape still comes off `document`: it can be pressed with focus anywhere in
  // the popup, including on a button, and it is the same "close the topmost
  // thing" every overlay in the app answers to.
  //
  // Not one that something in front of the note has already answered: the
  // editor's search bar, or a form the / menu opened over this window.
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || root.hidden || event.defaultPrevented || noteEditorOverlayOpen()) return;
    closeHighlightNoteEditor();
  });
  // The formatting keys, on the TEXTAREA — see src/editor/markdown-keys.js for
  // why they cannot live on `document` and why they stop propagating. Ctrl+E is
  // the one that matters most: it means "show me the other mode" — Live and
  // Source here — and it used to flip the notes view behind this popup instead.
  // Ctrl+E and Ctrl+Enter on the WINDOW, not on the textarea: in Live editing
  // the textarea never has the focus, so a mode key bound to it could get you
  // into Live and not back out.
  installModeKeys(root, {
    toggleMode: kit.toggleMode,
    done: () => closeHighlightNoteEditor()
  });
  // The tab going away is the one exit that never reaches closeHighlightNote
  // Editor — a phone backgrounding the browser mid-sentence, or the tab being
  // closed outright. Nothing else in the app loses text this way and neither
  // should this.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && !root.hidden) flushNoteSave();
  });

  installNoteWindowGestures(root, header, grip);

  els = { root, kit, textarea, deleteBtn, status, flushNoteSave };
  return els;
}

// ── Dragging and resizing the window ──────────────────────────────────────
//
// Both use setPointerCapture, the idiom src/images/surface-controls.js already
// uses for the in-note image handles: the element that took the press keeps
// receiving moves even when the pointer leaves it, so a fast drag cannot slip
// off the 12px grip and strand the gesture.
//
// Desktop only. On a phone the popup is a full-width bottom sheet whose
// geometry the CSS sets with !important (styles/27-highlight-notes.css), so
// there is nothing to drag it to and the inline styles below could not win
// anyway. `isFloating()` is asked per gesture rather than once, because a
// window resized across the breakpoint changes the answer.
export const NOTE_EDITOR_MIN_WIDTH = 300;

export const NOTE_EDITOR_MIN_HEIGHT = 220;

function isFloating() {
  return !styleMobileMedia?.matches;
}

// Kept on screen whatever the reader does with it, and whatever the window does
// afterwards: a box dragged to the right edge of a wide window must not be
// off-screen when the same box is restored in a narrow one.
function clampNoteBox(box) {
  const margin = 8;
  const width = Math.min(Math.max(box.width, NOTE_EDITOR_MIN_WIDTH), Math.max(NOTE_EDITOR_MIN_WIDTH, window.innerWidth - margin * 2));
  const height = Math.min(Math.max(box.height, NOTE_EDITOR_MIN_HEIGHT), Math.max(NOTE_EDITOR_MIN_HEIGHT, window.innerHeight - margin * 2));
  return {
    width,
    height,
    left: Math.min(Math.max(margin, box.left), Math.max(margin, window.innerWidth - width - margin)),
    top: Math.min(Math.max(margin, box.top), Math.max(margin, window.innerHeight - height - margin))
  };
}

export function applyNoteBox(root, box) {
  const clamped = clampNoteBox(box);
  root.style.left = `${clamped.left}px`;
  root.style.top = `${clamped.top}px`;
  root.style.width = `${clamped.width}px`;
  root.style.height = `${clamped.height}px`;
  return clamped;
}

function installNoteWindowGestures(root, header, grip) {
  // One handler shape for both gestures: capture the pointer, remember where
  // the box and the pointer started, and write the difference on every move.
  // `read` turns a delta into a box; that is the only thing that differs.
  const startGesture = (element, event, read) => {
    if (!isFloating()) return;
    event.preventDefault();
    const rect = root.getBoundingClientRect();
    const from = { x: event.clientX, y: event.clientY, top: rect.top, left: rect.left, width: rect.width, height: rect.height };
    element.setPointerCapture(event.pointerId);
    root.classList.add("is-adjusting");
    let last = from;
    const move = (moveEvent) => {
      last = applyNoteBox(root, read(from, moveEvent.clientX - from.x, moveEvent.clientY - from.y));
    };
    const end = () => {
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerup", end);
      element.removeEventListener("pointercancel", end);
      root.classList.remove("is-adjusting");
      // Written once, at the end. Persisting on every move would be a
      // localStorage write per frame for a value only the final one matters to.
      writeStoredNoteBox({ top: last.top, left: last.left, width: last.width, height: last.height });
    };
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerup", end);
    element.addEventListener("pointercancel", end);
  };

  header.addEventListener("pointerdown", (event) => {
    // The × lives in the header and is a button, not a handle.
    if (event.target.closest("button")) return;
    startGesture(header, event, (from, dx, dy) => ({
      top: from.top + dy, left: from.left + dx, width: from.width, height: from.height
    }));
  });

  grip.addEventListener("pointerdown", (event) => {
    startGesture(grip, event, (from, dx, dy) => ({
      top: from.top, left: from.left, width: from.width + dx, height: from.height + dy
    }));
  });

  // A window resized smaller can leave the popup off-screen or taller than the
  // viewport. Re-clamped in place, and NOT persisted — the reader's chosen size
  // should come back when the window is big enough for it again.
  window.addEventListener("resize", () => {
    if (root.hidden || !isFloating()) return;
    const rect = root.getBoundingClientRect();
    applyNoteBox(root, { top: rect.top, left: rect.left, width: rect.width, height: rect.height });
  });
}

export function isHighlightNoteEditorOpen() {
  return Boolean(els?.root && !els.root.hidden);
}

export function closeHighlightNoteEditor() {
  if (!els?.root || els.root.hidden) return;
  // Every exit lands here — the ×, Escape, the mark menu opening another note,
  // a view change — so this is the one place that has to make the text safe.
  els.flushNoteSave();
  els.root.hidden = true;
  // Only if the other surface that lifts the pill is not also up — see the same
  // guard in src/documents/pdf-block-editor.js.
  if (!document.querySelector("#pdfBlockEditor:not([hidden])")) {
    document.body.classList.remove("text-sheet-open");
  }
  // A registration outliving its textarea would leave the pill formatting
  // against a note nobody has open.
  placeWhenLoaded = null;
  els.kit.detach();
  openMarkIndex = null;
  // The single repaint the autosave deferred. It is what puts the edited note
  // back in front of the reader when the inline mode is on, and what refreshes
  // the mark's own "has a note" underline when the first note on a highlight
  // was just written — so it is skipped only when nothing was written at all.
  if (dirtySinceOpen) noteHandlers.repaint();
  dirtySinceOpen = false;
  noteHandlers = NOTES_NOTE_HANDLERS;
}

// `anchorRect` is whatever the trigger button/mark reports from
// getBoundingClientRect() — used only on desktop-width screens; the mobile
// bottom-sheet layout ignores it entirely (see the CSS media query).
// Where a note is written to, as a pair of verbs.
//
// The editor itself — the draggable window, the Live | Source switch, the
// autosave debounce, the one-undo-step-per-session bookkeeping — is identical
// whether the highlight it belongs to is a <mark> in the markdown or a record
// in meta.pdfHighlights. Only the destination differs, so only the destination
// is passed in. Defaulting to the notes pair keeps every existing caller
// unchanged.
export const NOTES_NOTE_HANDLERS = {
  save: (key, text, options) => setHighlightNoteAt(key, text, options),
  remove: (key, options) => clearHighlightNoteAt(key, options),
  // Called on close. The notes editor repaints the note so the mark's own
  // "has a note" underline and the inline copy both catch up; a document
  // highlight has its own repaint and passes a different one.
  repaint: () => renderNotesViewPinned()
};

let noteHandlers = NOTES_NOTE_HANDLERS;

export function openHighlightNoteEditor(markIndex, anchorRect, existingNoteMarkdown, destination = NOTES_NOTE_HANDLERS) {
  // ── Finish the note that is already open before opening another ──────────
  //
  // closeHighlightNoteEditor's own comment claims "the mark menu opening
  // another note" lands there. It did not: nothing on this path called it, and
  // the popup is a singleton, so opening a second note simply overwrote
  // openMarkIndex and savedText while the 700ms autosave timer from the first
  // was still armed. When that timer fired it read the textarea — which by then
  // held the NEW note — compared it to savedText, found them equal and returned.
  // The last thing typed into the previous highlight's note was gone, with a
  // "Saved" line having been shown for it.
  //
  // Done here rather than at the three call sites (the mark menu, the
  // Highlights panel, a page-note badge) so no fourth one can forget. It is a
  // no-op when nothing is open, and flushing an unchanged note writes nothing.
  closeHighlightNoteEditor();
  const { root, kit, textarea, deleteBtn, status } = ensureHighlightNoteEditor();
  noteHandlers = destination || NOTES_NOTE_HANDLERS;
  // A note's highlight is held by REF, not by ordinal: the reader can go on
  // highlighting above this one while the sheet is open, and every highlight
  // made or removed above it changes its ordinal. See highlightRefAt.
  openMarkIndex = noteHandlers === NOTES_NOTE_HANDLERS && Number.isInteger(markIndex)
    ? highlightRefAt(markIndex) || markIndex
    : markIndex;
  // setValue, not a bare `.value =`: a programmatic write fires no "input"
  // event, which is what the syntax-highlight backdrop syncs itself from —
  // without it the backdrop shows whatever the PREVIOUS note left behind while
  // the actual textarea text (invisible — see enableSyntaxHighlighting) shows
  // the real value underneath.
  kit.setValue(existingNoteMarkdown || "");
  // The session's bookkeeping, reset per open. `savedText` starts as what is
  // already stored, so opening a note and closing it without typing writes
  // nothing; `undoPushed` starts false, so the first real edit takes one
  // snapshot and the rest of the session rides on it.
  savedText = textarea.value;
  undoPushed = false;
  dirtySinceOpen = false;
  // Emptied per open: stepping back out of THIS note into the last one you
  // looked at would be a worse answer than not stepping back at all.
  els.kit.clearHistory();
  status.textContent = "";
  status.classList.remove("is-visible");
  deleteBtn.hidden = !existingNoteMarkdown;
  root.hidden = false;
  // ...and it has to be able to REACH it. This popup is z-index 260 and the pill
  // is 90, so the one formatting surface the app has was raised behind the note
  // it was raised for. Same class, same rule (styles/12-notes.css) as the block
  // editor on a page of handwriting, which had the identical bug at 620.
  document.body.classList.add("text-sheet-open");
  // The pill acts on this editor from here until it closes — see the header of
  // src/notes/note-editor-kit.js. After `root.hidden = false`, because
  // `isActive()` on the registered target reads whether the editor is really on
  // screen.
  kit.attach();
  // An existing note opens to be read — drawn whole, no caret in it and no
  // keyboard over half of a phone — and a press anywhere in it writes there. A
  // blank note opens ready to type: there is nothing yet to read.
  kit.open({ focus: !existingNoteMarkdown });

  placeNoteWindow(root, anchorRect);
  if (kit.isLoading()) placeWhenLoaded = () => placeNoteWindow(root, anchorRect);
}

function placeNoteWindow(root, anchorRect) {
  if (styleMobileMedia?.matches) return; // full-width sheet, positioned by CSS alone

  // Where the reader last put it wins over where the mark happens to be. That
  // is the whole point of making it draggable: someone who parks it in the
  // right-hand margin wants it there for the next highlight too, not jumping
  // back under whatever they just tapped. clampNoteBox keeps a box saved on a
  // wide window on screen in a narrow one.
  const stored = readStoredNoteBox();
  if (stored) {
    applyNoteBox(root, stored);
    return;
  }

  // First open on this device: under the mark, above it if there is no room
  // below — the original behaviour, and still the right guess when there is
  // nothing better to go on.
  const box = root.getBoundingClientRect();
  const margin = 8;
  // ...unless there is no mark to be under. A caller can legitimately have
  // nothing to point at — "Highlight & annotate" on a paper opens the note for
  // a highlight whose page may still be laying out, and whose selection was
  // dropped so the colour could be seen. Centre it there rather than reading
  // .bottom off null: a window in the middle of the screen is a guess, and a
  // crash is not.
  if (!anchorRect) {
    root.style.top = `${Math.max(margin, (window.innerHeight - box.height) / 2)}px`;
    root.style.left = `${Math.max(margin, (window.innerWidth - box.width) / 2)}px`;
    return;
  }
  let top = anchorRect.bottom + margin;
  if (top + box.height > window.innerHeight - margin) top = Math.max(margin, anchorRect.top - box.height - margin);
  const left = Math.min(
    Math.max(margin, anchorRect.left),
    Math.max(margin, window.innerWidth - box.width - margin)
  );
  root.style.top = `${top}px`;
  root.style.left = `${left}px`;
}
