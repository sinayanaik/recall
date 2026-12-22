// Live editing: the Notes written in a CodeMirror editor that shows the page as
// it will read — headings at their size, **bold** bold, a table as a table —
// and the Markdown only on the line the caret is on. ✎ opens it unless the
// reader has chosen Source (the Markdown text box) instead; see live-switch.js.
//
// ── The bridge ────────────────────────────────────────────────────────────
//
// The rest of the app knows one Notes editor, the text box #notesEdit, and
// talks to it in two ways: it READS .value and .selectionStart, and it WRITES
// .value, .selectionStart/.selectionEnd or setSelectionRange() and then sends
// an `input` event. Undo, the [[ picker, the / menu, pictures landing after an
// upload, the formatting pill, another window's edit and the contents drawer
// all do it that way (see src/notes/notes-editor.js).
//
// So while Live editing is open the text box stays open as its twin: out of
// sight (.is-live-twin on its wrapper), but not [hidden], so isNotesEditing()
// still says yes. Both directions are kept in step here:
//
//   Live editing → text box   every change is copied into the text box with
//                             the prototype's own setters (so it does not
//                             come back), its selection too, and an `input`
//                             event is sent — which is how the Notes are
//                             saved, undo is recorded and the popups update.
//   text box → Live editing   the text box's own value, selection and focus
//                             are overridden on the element while it is a
//                             twin: a write goes into the text box as before
//                             and is then applied to the editor as the
//                             smallest change that turns one into the other,
//                             so the caret and the scroll stay where they are.
//
// Over the Notes CodeMirror keeps no history of its own: Ctrl+Z is the Notes
// undo (main.js), the same one Source uses, so the two editors share one
// history.
//
// ── ...and over a highlight's note ────────────────────────────────────────
//
// The note window and the cards of the Highlights pane write a note in this
// same editor, over a text box of their own (src/notes/note-editor-kit.js), and
// one can be open while the Notes are being edited beside it. So every open
// editor is a session kept by its text box, and what differs is asked for in
// openLiveEditor's options, whose defaults are the Notes'.

import { liveMarkdownParser } from "./live-language.js?v=__BUILD__";
import { createLiveDecorations } from "./live-decorations.js?v=__BUILD__";
import { liveContinueMarkup, liveIndentListItem, liveMinimalChange } from "./live-markup.js?v=__BUILD__";
import { setLiveNotesEditor } from "../notes-editor.js?v=__BUILD__";
import { pushNotesUndo } from "../notes-history.js?v=__BUILD__";
import { followNoteLink } from "../note-links.js?v=__BUILD__";
import { closeNoteLinkPicker, isNoteLinkPickerOpen, noteLinkPickerIsFor, updateNoteLinkPicker } from "../link-picker.js?v=__BUILD__";
import { closeSlashMenu, isSlashMenuOpen, slashMenuIsFor, updateSlashMenu } from "../slash-menu.js?v=__BUILD__";
import { enhanceRenderedMarkdown } from "../../render/enhance.js?v=__BUILD__";
import { hydrateLocalImages } from "../../images/outbox.js?v=__BUILD__";
import { resolveStorageImages } from "../../cloud/storage-urls.js?v=__BUILD__";
import { markBrokenImages } from "../../images/broken.js?v=__BUILD__";
import { enhanceSurfaceDiagramControls, enhanceSurfaceImageControls } from "../../images/surface-controls.js?v=__BUILD__";
import { applyFormatToTextarea } from "../../format/selection-tools.js?v=__BUILD__";
import { toolbarFormatFn } from "../../editor/toolbar-actions.js?v=__BUILD__";

// ── A picture's controls, on a drawing in the editor ─────────────────────
//
// Reading view's grip, delete and edit buttons (src/images/surface-controls.js)
// act on a "surface": something with a source to read and write. Here that is
// the one slice of the note the drawing was made from — a picture on its own
// line, a picture in a sentence, a diagram's fence — found again at the moment
// a control is used, from where the drawing sits in the editor now, so text
// typed above it since it was drawn moves it rather than breaking it.
function liveDrawnSurface(drawn, view, source, discreteEdit) {
  const range = () => {
    if (!drawn.isConnected) return null;
    let from;
    try { from = view.posAtDOM(drawn); } catch { return null; }
    const to = from + source.length;
    return view.state.doc.sliceString(from, to) === source ? { from, to } : null;
  };
  return {
    name: "notes",
    view: drawn,
    getSource: () => {
      const at = range();
      return at ? view.state.doc.sliceString(at.from, at.to) : "";
    },
    setSource: (next) => {
      const at = range();
      if (!at) return;
      const change = liveMinimalChange(source, next);
      if (!change) return;
      discreteEdit("Picture");
      view.dispatch({ changes: { from: at.from + change.from, to: at.from + change.to, insert: change.insert } });
    },
    // The new text redraws the drawing on its own.
    rerender: () => {}
  };
}

function bindLiveDrawnControls(drawn, view, source, discreteEdit) {
  if (!drawn.querySelector(".diagram-shell")) return;
  const surface = liveDrawnSurface(drawn, view, source, discreteEdit);
  try {
    enhanceSurfaceImageControls(surface);
    enhanceSurfaceDiagramControls(surface);
  } catch (error) {
    console.warn("Live editing could not add a picture's controls", error);
  }
}

// ── Loading CodeMirror ────────────────────────────────────────────────────
// By package name, through index.html's import map, the first time Live
// editing opens — not at boot. A failure is not remembered, so a later ✎ can
// try again (a flaky connection on a first visit, before the worker had the
// files).
let liveCmPromise = null;

export function loadLiveCodeMirror() {
  if (!liveCmPromise) {
    liveCmPromise = Promise.all([
      import("@codemirror/state"),
      import("@codemirror/view"),
      import("@codemirror/commands"),
      import("@codemirror/language"),
      import("@codemirror/search"),
      import("@lezer/markdown")
    ]).then(([state, view, commands, language, search, markdown]) => ({ state, view, commands, language, search, markdown }));
    liveCmPromise.catch(() => { liveCmPromise = null; });
  }
  return liveCmPromise;
}

// ── The open editors, by text box ─────────────────────────────────────────
const liveSessions = new Map();

export function isLiveEditorOpen(textarea) {
  return liveSessions.has(textarea);
}

const LIVE_TEXTAREA_PROTO = typeof HTMLTextAreaElement === "function" ? HTMLTextAreaElement.prototype : null;
const liveValueProp = LIVE_TEXTAREA_PROTO && Object.getOwnPropertyDescriptor(LIVE_TEXTAREA_PROTO, "value");
const liveStartProp = LIVE_TEXTAREA_PROTO && Object.getOwnPropertyDescriptor(LIVE_TEXTAREA_PROTO, "selectionStart");
const liveEndProp = LIVE_TEXTAREA_PROTO && Object.getOwnPropertyDescriptor(LIVE_TEXTAREA_PROTO, "selectionEnd");
const LIVE_TWIN_KEYS = ["value", "selectionStart", "selectionEnd", "setSelectionRange", "focus"];

// options:
//   textarea, host, cm
//   pos            where the caret starts
//   label          what a screen reader calls the editor
//   placeholder    shown while there is no text
//   focus          whether opening takes the focus (true)
//   revealOnlyFocused  the caret's line shows its Markdown only while the
//                  editor has the focus, so a note opened to be read reads
//   ownHistory     Ctrl+Z is this editor's own, typing and buttons alike, and
//                  nothing done here is a step of the Notes' undo
//   contained      no key pressed here reaches the page behind but Ctrl+E and
//                  Ctrl+Enter, which belong to the window around the editor
//   onEscape()     Escape in the text, when no menu and no search bar took it
//   beforeFollow() a [[link]] is about to open another file
export function openLiveEditor({
  textarea,
  host,
  pos = 0,
  cm,
  label = "Notes — Live editing",
  placeholder = "",
  focus = true,
  revealOnlyFocused = false,
  ownHistory = false,
  contained = false,
  onEscape = null,
  beforeFollow = null
}) {
  const already = liveSessions.get(textarea);
  if (already) return already.view;
  const { EditorView, keymap } = cm.view;
  const { EditorState, EditorSelection, Annotation, Prec } = cm.state;
  const { Language, LanguageSupport, defineLanguageFacet, syntaxTree } = cm.language;

  const fromTwin = Annotation.define();
  const discreteEdit = ownHistory ? () => {} : (what) => pushNotesUndo(what);
  const session = { textarea, host, view: null, echo: false, wrapper: textarea.closest(".highlight-textarea-wrapper") };

  const language = new Language(defineLanguageFacet(), liveMarkdownParser(cm.markdown), [], "markdown");

  // Inside code the Markdown keys mean nothing: Enter is a newline, Tab is Tab.
  const inCode = (state, pos) => {
    for (let node = syntaxTree(state).resolveInner(pos, -1); node; node = node.parent) {
      if (node.name === "FencedCode" || node.name === "CodeBlock" || node.name === "MathBlock") return true;
    }
    return false;
  };

  const continueMarkup = (view) => {
    const { state } = view;
    const range = state.selection.main;
    if (!range.empty || inCode(state, range.head)) return false;
    const line = state.doc.lineAt(range.head);
    const edit = liveContinueMarkup(line.text, range.head - line.from);
    if (!edit) return false;
    view.dispatch({
      changes: { from: line.from + edit.from, to: line.from + edit.to, insert: edit.insert },
      selection: { anchor: line.from + edit.caret },
      scrollIntoView: true,
      userEvent: "input"
    });
    return true;
  };

  const indentItem = (outdent) => (view) => {
    const { state } = view;
    const range = state.selection.main;
    if (inCode(state, range.head)) return false;
    const lines = [];
    for (let at = state.doc.lineAt(range.from).number; at <= state.doc.lineAt(range.to).number; at += 1) lines.push(state.doc.line(at));
    const changes = [];
    for (const line of lines) {
      const edit = liveIndentListItem(line.text, outdent);
      if (edit) changes.push({ from: line.from + edit.from, to: line.from + edit.to, insert: edit.insert });
    }
    if (!changes.length) return false;
    view.dispatch({ changes, userEvent: "input.indent" });
    return true;
  };

  // The formatting keys the other Notes surfaces have (src/editor/markdown-keys.js),
  // through the same toolbar actions, applied to the twin's selection — which
  // is this editor's.
  const format = (action) => () => applyFormatToTextarea(textarea, toolbarFormatFn({ action }));

  const liveKeys = [
    { key: "Enter", run: continueMarkup },
    { key: "Tab", run: indentItem(false) },
    { key: "Shift-Tab", run: indentItem(true) },
    { key: "Mod-b", run: format("bold"), preventDefault: true },
    { key: "Mod-i", run: format("italic"), preventDefault: true },
    { key: "Mod-u", run: format("underline"), preventDefault: true },
    { key: "Mod-k", run: format("code"), preventDefault: true }
  ];

  // An editor in a window of its own (a highlight's note).
  const ownKeys = [
    // The search bar first, if it is open; then the window.
    ...(onEscape ? [{ key: "Escape", run: (view) => cm.search.closeSearchPanel(view) || (onEscape(), true) }] : []),
    // The window's Done, which it hears for itself — not a blank line first.
    ...(contained ? [{ key: "Mod-Enter", run: () => true }] : []),
    // Not the history keymap's Ctrl+U: that is Underline here.
    ...(ownHistory ? cm.commands.historyKeymap.filter((binding) => binding.key !== "Mod-u") : [])
  ];

  // While the [[ picker or the / menu is open, the keys that drive it go to
  // it: they are sent to the twin, where both listen, and if one of them took
  // the key the editor does not also act on it.
  const popupKeys = EditorView.domEventHandlers({
    keydown(event) {
      if (!isNoteLinkPickerOpen() && !isSlashMenuOpen()) return false;
      const copy = new KeyboardEvent("keydown", {
        key: event.key,
        code: event.code,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        repeat: event.repeat,
        bubbles: false,
        cancelable: true
      });
      textarea.dispatchEvent(copy);
      if (!copy.defaultPrevented) return false;
      event.preventDefault();
      event.stopPropagation();
      return true;
    }
  });

  const keyHandlers = EditorView.domEventHandlers({
    // A key typed here is text, as it is in the text box. The app's own
    // shortcuts on `document` skip a key typed into a text box; this editor
    // is not one, so a key without Ctrl or ⌘ goes no further than it — and
    // the chords (Ctrl+E, Ctrl+Z, Ctrl+.) still reach the app.
    keydown(event) {
      if (!event.ctrlKey && !event.metaKey) event.stopPropagation();
      return false;
    },
    // Pasting and dropping go through the app's own handlers, which know
    // pictures, web pages and the handwriting sheet: the same event is sent
    // to the twin, and if one of them took it the editor does not paste too.
    paste(event) {
      if (!event.clipboardData) return false;
      let copy;
      try {
        copy = new ClipboardEvent("paste", { clipboardData: event.clipboardData, bubbles: true, cancelable: true });
      } catch {
        return false;
      }
      textarea.dispatchEvent(copy);
      if (!copy.defaultPrevented) return false;
      event.preventDefault();
      event.stopPropagation();
      return true;
    },
    dragover(event) {
      if (!Array.from(event.dataTransfer?.items || []).some((item) => item.kind === "file")) return false;
      event.preventDefault();
      return true;
    },
    drop(event, view) {
      if (!Array.from(event.dataTransfer?.items || []).some((item) => item.kind === "file")) return false;
      const at = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (at != null) view.dispatch({ selection: { anchor: at } });
      let copy;
      try {
        copy = new DragEvent("drop", { dataTransfer: event.dataTransfer, bubbles: true, cancelable: true, clientX: event.clientX, clientY: event.clientY });
      } catch {
        return false;
      }
      textarea.dispatchEvent(copy);
      event.preventDefault();
      event.stopPropagation();
      return true;
    },
    // Whatever listens for the text box scrolling (the selection pill puts
    // itself away) hears this editor scroll instead.
    scroll() {
      textarea.dispatchEvent(new Event("scroll"));
      return false;
    },
    blur(_event, view) {
      setTimeout(() => {
        if (view.hasFocus) return;
        if (document.activeElement?.closest?.(".slash-menu, .note-link-picker")) return;
        // Another text box's, if one opened since: not this editor's to close.
        if (slashMenuIsFor(textarea)) closeSlashMenu();
        if (noteLinkPickerIsFor(textarea)) closeNoteLinkPicker();
      }, 150);
      return false;
    }
  });

  // Live editing → the twin.
  const toTwin = EditorView.updateListener.of((update) => {
    if (!update.docChanged && !update.selectionSet) return;
    if (update.transactions.some((tr) => tr.annotation(fromTwin))) return;
    session.echo = true;
    try {
      if (update.docChanged) liveValueProp.set.call(textarea, update.state.doc.toString());
      const main = update.state.selection.main;
      LIVE_TEXTAREA_PROTO.setSelectionRange.call(textarea, main.from, main.to, main.head < main.anchor ? "backward" : "forward");
    } finally {
      session.echo = false;
    }
    if (update.docChanged) {
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    } else {
      // A caret moved by the arrows or a press: the popups' keyup and click
      // listeners are on the twin, which saw neither.
      updateNoteLinkPicker(textarea);
      updateSlashMenu(textarea);
    }
  });

  const decorations = createLiveDecorations(cm, {
    discreteEdit,
    revealOnlyFocused,
    followNoteLink: (anchor) => {
      beforeFollow?.();
      followNoteLink(anchor);
    },
    enhance: async (container) => {
      await enhanceRenderedMarkdown(container, [container]);
      await hydrateLocalImages([container]);
      await resolveStorageImages([container]);
      await markBrokenImages([container]);
    },
    controls: (drawn, view, source) => bindLiveDrawnControls(drawn, view, source, discreteEdit)
  });

  const doc = liveValueProp.get.call(textarea);
  const anchor = Math.max(0, Math.min(pos ?? 0, doc.length));
  const state = EditorState.create({
    doc,
    selection: EditorSelection.cursor(anchor),
    extensions: [
      new LanguageSupport(language),
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({
        "aria-label": label,
        spellcheck: "true",
        autocapitalize: "sentences",
        autocorrect: "on"
      }),
      EditorView.editorAttributes.of({ class: "notes-live-editor" }),
      ...(placeholder ? [cm.view.placeholder(placeholder)] : []),
      ...(ownHistory ? [cm.commands.history()] : []),
      cm.search.search({ top: true }),
      Prec.highest(popupKeys),
      Prec.high(keymap.of([...liveKeys, ...ownKeys])),
      keymap.of([...cm.search.searchKeymap, ...cm.commands.defaultKeymap]),
      keyHandlers,
      decorations,
      toTwin
    ]
  });

  host.hidden = false;
  const view = new EditorView({ state, parent: host });
  session.view = view;
  session.redrawEffect = decorations.redrawEffect;

  // On the host, so it covers the search bar as well as the text, and hears a
  // key the keymap has already used: Ctrl+Backspace here is a word of the note,
  // not the Block picked up on the page behind.
  if (contained) {
    const contain = (event) => {
      const chord = event.ctrlKey || event.metaKey;
      if (chord && (event.key === "Enter" || event.key === "e" || event.key === "E")) return;
      event.stopPropagation();
    };
    host.addEventListener("keydown", contain);
    session.release = () => host.removeEventListener("keydown", contain);
  }

  // The twin → Live editing.
  const pushValue = () => {
    if (session.echo || !session.view) return;
    const change = liveMinimalChange(view.state.doc.toString(), liveValueProp.get.call(textarea));
    if (!change) return;
    // A button's or a menu's edit, whole: one step of an editor's own undo,
    // not run together with the typing either side of it.
    const annotations = [fromTwin.of(true)];
    if (ownHistory) annotations.push(cm.commands.isolateHistory.of("full"));
    view.dispatch({ changes: change, annotations });
    // The twin's own caret went to the end on that write; give it the
    // editor's, until the writer sets one.
    const main = view.state.selection.main;
    LIVE_TEXTAREA_PROTO.setSelectionRange.call(textarea, main.from, main.to);
  };
  const pushSelection = () => {
    if (session.echo || !session.view) return;
    const length = view.state.doc.length;
    const start = Math.max(0, Math.min(liveStartProp.get.call(textarea), length));
    const end = Math.max(start, Math.min(liveEndProp.get.call(textarea), length));
    const backward = textarea.selectionDirection === "backward";
    view.dispatch({
      selection: backward ? { anchor: end, head: start } : { anchor: start, head: end },
      scrollIntoView: true,
      annotations: fromTwin.of(true)
    });
  };
  Object.defineProperty(textarea, "value", {
    configurable: true,
    get() { return liveValueProp.get.call(this); },
    set(next) { liveValueProp.set.call(this, next); pushValue(); }
  });
  Object.defineProperty(textarea, "selectionStart", {
    configurable: true,
    get() { return liveStartProp.get.call(this); },
    set(next) { liveStartProp.set.call(this, next); pushSelection(); }
  });
  Object.defineProperty(textarea, "selectionEnd", {
    configurable: true,
    get() { return liveEndProp.get.call(this); },
    set(next) { liveEndProp.set.call(this, next); pushSelection(); }
  });
  Object.defineProperty(textarea, "setSelectionRange", {
    configurable: true,
    writable: true,
    value(start, end, direction) {
      LIVE_TEXTAREA_PROTO.setSelectionRange.call(this, start, end, direction);
      pushSelection();
    }
  });
  Object.defineProperty(textarea, "focus", {
    configurable: true,
    writable: true,
    value() { session.view?.focus(); }
  });
  session.wrapper?.classList.add("is-live-twin");
  LIVE_TEXTAREA_PROTO.setSelectionRange.call(textarea, anchor, anchor);

  setLiveNotesEditor(textarea, {
    view,
    undo: ownHistory ? () => cm.commands.undo(view) : null,
    redo: ownHistory ? () => cm.commands.redo(view) : null,
    surface: host,
    focus: () => view.focus(),
    readingOffset: (gap) => {
      const top = view.scrollDOM.getBoundingClientRect().top + gap;
      return view.lineBlockAtHeight(top - view.documentTop).from;
    },
    selectionRect: (from, to) => {
      const length = view.state.doc.length;
      const a = view.coordsAtPos(Math.max(0, Math.min(from, length)), 1);
      const b = view.coordsAtPos(Math.max(0, Math.min(to, length)), -1);
      if (!a || !b) return null;
      const top = Math.min(a.top, b.top);
      const bottom = Math.max(a.bottom, b.bottom);
      // Across more than one line the selection spans the text's width.
      const oneLine = Math.abs(a.top - b.top) < 2;
      const content = view.contentDOM.getBoundingClientRect();
      const left = oneLine ? Math.min(a.left, b.left) : content.left;
      const right = oneLine ? Math.max(a.right, b.right) : content.right;
      return { top, bottom, left, right, width: right - left, height: bottom - top };
    },
    revealAt: (offset) => {
      const at = Math.max(0, Math.min(offset, view.state.doc.length));
      view.dispatch({ effects: EditorView.scrollIntoView(at, { y: "center" }) });
    },
    caretRect: (offset) => {
      const at = Math.max(0, Math.min(offset, view.state.doc.length));
      const rect = view.coordsAtPos(at) || view.coordsAtPos(at, -1);
      return rect ? { left: rect.left, top: rect.top, bottom: rect.bottom } : null;
    }
  });
  liveSessions.set(textarea, session);
  view.dispatch({ effects: EditorView.scrollIntoView(anchor, { y: "center" }) });
  if (focus) view.focus();
  return view;
}

// Draw everything again, the text unchanged: a custom callout was made, changed
// or deleted (src/notes/callout-store.js), so a `[!recipe]` already on screen
// takes its new logo and colour.
export function refreshLiveDecorations() {
  for (const session of liveSessions.values()) {
    if (session.view && session.redrawEffect) session.view.dispatch({ effects: session.redrawEffect.of(null) });
  }
}

// Back to the twin alone: the overrides come off, so the text box is an
// ordinary text box again, holding the same text and selection.
export function closeLiveEditor(textarea) {
  const session = liveSessions.get(textarea);
  if (!session) return null;
  liveSessions.delete(textarea);
  setLiveNotesEditor(textarea, null);
  const { view, host } = session;
  const main = view.state.selection.main;
  for (const key of LIVE_TWIN_KEYS) delete textarea[key];
  session.view = null;
  session.release?.();
  view.destroy();
  host.hidden = true;
  host.textContent = "";
  session.wrapper?.classList.remove("is-live-twin");
  try { textarea.setSelectionRange(main.from, main.to); } catch { /* detached */ }
  return { from: main.from, to: main.to };
}
