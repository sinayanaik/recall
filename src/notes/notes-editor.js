// Which surface the Notes are being written in, for the things that have to
// ask: Source (the Markdown text box, #notesEdit) or Live editing (the
// CodeMirror editor in src/notes/live/live-editor.js).
//
// ── Why the text box stays the model ──────────────────────────────────────
//
// Sixty-odd places read and write #notesEdit — the [[ picker, undo, uploads
// landing, a rename rewriting links, the formatting pill, the contents drawer.
// Live editing does not ask each of them to learn a second editor. While it is
// open the text box stays open too, out of sight, holding the same text and
// the same selection: every keystroke in Live editing is copied into it and
// announced with the `input` event the rest of the app already listens for, and
// anything written INTO it (an undo, an upload, the picker's insert) is carried
// back into Live editing. See installTextareaBridge in live-editor.js.
//
// What the text box cannot answer for Live editing is where the caret is on
// screen — it is not on screen — so that one question comes here.
//
// A leaf module: imported by the popups and by live-editor.js, importing
// nothing, so neither has to import the other.

let liveEditorHooks = null;

// live-editor.js registers itself while it is open:
//   { caretRect(offset) → {left, top, bottom} | null,
//     selectionRect(from, to) → {left, top, right, bottom, width, height} | null,
//     surface   the element the reader sees and scrolls (#notesLive),
//     revealAt(offset)  scroll it to the middle of the screen,
//     focus(), view }
export function setLiveNotesEditor(hooks) {
  liveEditorHooks = hooks || null;
}

export function liveNotesEditor() {
  return liveEditorHooks;
}

export function isLiveNotesEditing() {
  return Boolean(liveEditorHooks);
}

// The caret's place on screen in whichever editor is open, or null when the
// open one cannot say (the caller has its own fallback for Source).
export function liveCaretRect(offset) {
  if (!liveEditorHooks || typeof liveEditorHooks.caretRect !== "function") return null;
  try {
    return liveEditorHooks.caretRect(offset) || null;
  } catch {
    return null;
  }
}

// Where a selection made in Live editing is on screen, for the floating
// formatting pill (src/notes/selection.js), which otherwise measures the text box.
export function liveSelectionRect(from, to) {
  if (!liveEditorHooks || typeof liveEditorHooks.selectionRect !== "function") return null;
  try {
    return liveEditorHooks.selectionRect(from, to) || null;
  } catch {
    return null;
  }
}

// The offset at Live editing's reading line (`gap` px below the top of what
// is on screen) — what a scroll position means as a place in the text, for the
// hand-offs that ask the text box (src/notes/caret.js textareaOffsetFromScroll).
export function liveReadingOffset(gap) {
  if (!liveEditorHooks || typeof liveEditorHooks.readingOffset !== "function") return null;
  try {
    return liveEditorHooks.readingOffset(gap);
  } catch {
    return null;
  }
}

// Bring an offset to the middle of Live editing's screen, the caret where it
// is. Whether it did (false when Live editing is not open).
export function liveRevealAt(offset) {
  if (!liveEditorHooks || typeof liveEditorHooks.revealAt !== "function") return false;
  try {
    liveEditorHooks.revealAt(offset);
    return true;
  } catch {
    return false;
  }
}

// The element standing in for the text box on screen while Live editing is open.
export function liveNotesSurface() {
  return liveEditorHooks?.surface || null;
}

// ── Which editor ✎ opens ──────────────────────────────────────────────────
// This device only, like the other view preferences.
export const NOTES_EDITOR_PREF_KEY = "recall:notes-editor-v1";

export function preferredNotesEditor() {
  try {
    return localStorage.getItem(NOTES_EDITOR_PREF_KEY) === "source" ? "source" : "live";
  } catch {
    return "live";
  }
}

export function setPreferredNotesEditor(mode) {
  try {
    localStorage.setItem(NOTES_EDITOR_PREF_KEY, mode === "source" ? "source" : "live");
  } catch {
    // Private mode: the choice lasts until the page closes.
  }
}
