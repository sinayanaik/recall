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
// nothing but the page's elements, so neither has to import the other.
//
// ── More than one at a time ───────────────────────────────────────────────
//
// A note written on a highlight (src/notes/note-editor-kit.js) is written in
// Live editing too, over a text box of its own, and it can be open while the
// Notes are being edited beside it. So what is registered is kept per text box,
// and the two questions the popups ask — where is the caret, where is the
// selection — name the text box they are asking about. Everything else here is
// about the Notes, as it always was.

import { el } from "../core/dom.js?v=__BUILD__";

const liveEditorHooks = new Map();

// live-editor.js registers each editor while it is open:
//   { caretRect(offset) → {left, top, bottom} | null,
//     selectionRect(from, to) → {left, top, right, bottom, width, height} | null,
//     surface   the element the reader sees and scrolls (#notesLive),
//     revealAt(offset)  scroll it to the middle of the screen,
//     undo(), redo()  when it keeps a history of its own, else null,
//     focus(), view }
export function setLiveNotesEditor(textarea, hooks) {
  if (!textarea) return;
  if (hooks) liveEditorHooks.set(textarea, hooks);
  else liveEditorHooks.delete(textarea);
}

// The Live editing open over this text box (the Notes' unless told otherwise).
export function liveNotesEditor(textarea = el.notesEdit) {
  return liveEditorHooks.get(textarea) || null;
}

export function isLiveNotesEditing() {
  return Boolean(liveNotesEditor());
}

function askLiveEditor(textarea, name, args, fallback = null) {
  const hooks = liveNotesEditor(textarea);
  if (typeof hooks?.[name] !== "function") return fallback;
  try {
    return hooks[name](...args) ?? fallback;
  } catch {
    return fallback;
  }
}

// The caret's place on screen in whichever editor is open, or null when the
// open one cannot say (the caller has its own fallback for Source).
export function liveCaretRect(offset, textarea = el.notesEdit) {
  return askLiveEditor(textarea, "caretRect", [offset]);
}

// Where a selection made in Live editing is on screen, for the floating
// formatting pill (src/notes/selection.js), which otherwise measures the text box.
export function liveSelectionRect(from, to, textarea = el.notesEdit) {
  return askLiveEditor(textarea, "selectionRect", [from, to]);
}

// The offset at Live editing's reading line (`gap` px below the top of what
// is on screen) — what a scroll position means as a place in the text, for the
// hand-offs that ask the text box (src/notes/caret.js textareaOffsetFromScroll).
export function liveReadingOffset(gap) {
  return askLiveEditor(el.notesEdit, "readingOffset", [gap]);
}

// Bring an offset to the middle of Live editing's screen, the caret where it
// is. Whether it did (false when Live editing is not open).
export function liveRevealAt(offset) {
  const hooks = liveNotesEditor();
  if (typeof hooks?.revealAt !== "function") return false;
  try {
    hooks.revealAt(offset);
    return true;
  } catch {
    return false;
  }
}

// The element standing in for a text box on screen while Live editing is open.
export function liveNotesSurface(textarea = el.notesEdit) {
  return liveNotesEditor(textarea)?.surface || null;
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
