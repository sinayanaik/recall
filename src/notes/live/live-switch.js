// Which editor ✎ opens, and the switch between them.
//
// ✎ (and Ctrl+E, and a triple-click) always opens the Markdown text box first —
// src/notes/notes-view.js enterNotesEditing — and this then lays Live editing
// over it when Live editing is the reader's choice (the default). Live editing
// is a separate download the first time (CodeMirror, see live-editor.js), so:
//
//   • the text box is kept out of sight while it loads (.is-live-pending), so
//     the Markdown does not flash up for a moment and then vanish;
//   • if it cannot load — offline before the worker had it, a blocked file —
//     the text box is shown after all and a toast says why. Nothing is lost:
//     the text box was the editor all along.
//
// Leaving editing (resetNotesEditingUI) takes Live editing down first, so the
// text box is an ordinary text box again before it is hidden.
//
// ── One switch, several text boxes ────────────────────────────────────────
//
// All of that is createLiveSwitch, which is handed a text box. The Notes' is
// made at the foot of this file; a highlight's note makes one of its own
// (src/notes/note-editor-kit.js), so the two open, fail and flip the same way
// and share the reader's choice.
//
// Imported by notes-view.js, so it imports nothing that imports that back —
// live-editor.js is loaded on demand.

import { el } from "../../core/dom.js?v=__BUILD__";
import { showToast } from "../../ui/feedback.js?v=__BUILD__";
import { preferredNotesEditor, setPreferredNotesEditor } from "../notes-editor.js?v=__BUILD__";

let liveModule = null;
let liveModulePromise = null;
let liveCm = null;

const LIVE_SWITCH_ID = "notesEditorSwitch";

function loadLiveEditing() {
  if (liveModule && liveCm) return Promise.resolve();
  if (!liveModulePromise) {
    liveModulePromise = import("./live-editor.js?v=__BUILD__")
      .then((module) => module.loadLiveCodeMirror().then((cm) => {
        liveModule = module;
        liveCm = cm;
      }))
      .catch((error) => {
        liveModulePromise = null;
        throw error;
      });
  }
  return liveModulePromise;
}

// Warm the download while the reader is still reading, so the first ✎ opens
// Live editing at once. Harmless to call often.
export function preloadLiveEditing() {
  if (preferredNotesEditor() !== "live") return;
  loadLiveEditing().catch(() => {});
}

// surface: {
//   textarea()        the text box, or null
//   host()            the element Live editing is drawn in, or null
//   toolbar()         where the Live | Source switch goes, or null
//   isOpen()          whether the text box is still being edited
//   switchId          an id for the switch, when there is only ever one
//   options()         more for openLiveEditor (its own comment lists them)
//   onKindChange(kind)  "live" or "source" is now what is on screen
// }
export function createLiveSwitch(surface) {
  // Bumped by every open and close, so a load that finishes after the reader
  // has already left (or switched) does not open an editor nobody asked for.
  let ticket = 0;
  let button = null;

  const wrapper = () => surface.textarea()?.closest(".highlight-textarea-wrapper") || null;
  const isLive = () => Boolean(liveModule?.isLiveEditorOpen(surface.textarea()));
  const isPending = () => Boolean(wrapper()?.classList.contains("is-live-pending"));
  const kind = () => (isLive() || isPending() ? "live" : "source");

  function changed() {
    sync();
    surface.onKindChange?.(kind());
  }

  function openNow(pos, extra) {
    const host = surface.host();
    const textarea = surface.textarea();
    if (!host || !textarea || !liveModule || !liveCm) return false;
    try {
      liveModule.openLiveEditor({ ...(surface.options?.() || {}), ...extra, textarea, host, pos, cm: liveCm });
      return true;
    } catch (error) {
      console.warn("Live editing could not open", error);
      try { liveModule.closeLiveEditor(textarea); } catch { /* nothing open */ }
      showToast("Live editing could not open — showing the Markdown source instead", "error");
      return false;
    }
  }

  function openLive(pos, extra = {}) {
    const mine = ++ticket;
    if (liveModule && liveCm) {
      openNow(pos, extra);
      changed();
      return;
    }
    const box = wrapper();
    box?.classList.add("is-live-pending");
    changed();
    loadLiveEditing().then(() => {
      if (mine !== ticket || !surface.isOpen()) return;
      box?.classList.remove("is-live-pending");
      // Wherever the caret got to while the editor loaded.
      openNow(surface.textarea().selectionStart ?? pos, extra);
      changed();
    }).catch((error) => {
      console.warn("Live editing could not load", error);
      if (mine !== ticket || !surface.isOpen()) return;
      box?.classList.remove("is-live-pending");
      showToast("Live editing could not load — showing the Markdown source instead", "error");
      if (extra.focus !== false) surface.textarea().focus();
      changed();
    });
  }

  // Called once the text box is open, with the caret's offset. Opens Live
  // editing over it when that is the reader's choice.
  function openPreferred(pos, extra) {
    if (preferredNotesEditor() !== "live") return changed();
    openLive(pos, extra);
  }

  // Called before the text box is hidden: it is an ordinary text box again.
  function close() {
    ticket += 1;
    wrapper()?.classList.remove("is-live-pending");
    if (!isLive()) return null;
    return liveModule.closeLiveEditor(surface.textarea());
  }

  // Live ⇄ Source while editing: the same text, the caret where it was, and
  // the choice remembered for the next one opened.
  function toggle() {
    const textarea = surface.textarea();
    if (!textarea || !surface.isOpen()) return;
    if (kind() === "live") {
      setPreferredNotesEditor("source");
      const kept = close();
      textarea.focus();
      if (kept) {
        try { textarea.setSelectionRange(kept.from, kept.to); } catch { /* detached */ }
      }
      changed();
    } else {
      setPreferredNotesEditor("live");
      openLive(textarea.selectionStart ?? 0);
    }
  }

  // The Live | Source switch in the editing toolbar. Built here rather than in
  // the toolbar markup because that markup is shared with the card faces, which
  // have no Live editing.
  function sync() {
    const toolbar = surface.toolbar();
    if (!toolbar) return;
    if (!button?.isConnected && surface.switchId) button = document.getElementById(surface.switchId);
    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      if (surface.switchId) button.id = surface.switchId;
      button.className = "notes-editor-switch";
      button.innerHTML = '<span class="notes-editor-switch-seg" data-kind="live">Live</span><span class="notes-editor-switch-seg" data-kind="source">Source</span>';
      // Its own click, not the toolbar's: the toolbar's delegation reads every
      // button in it as a formatting action.
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        toggle();
      });
      // Keep the editor's focus and selection through the press.
      button.addEventListener("mousedown", (event) => event.preventDefault());
      toolbar.prepend(button);
    }
    const live = kind() === "live";
    button.dataset.kind = live ? "live" : "source";
    button.setAttribute("aria-pressed", live ? "true" : "false");
    button.title = live
      ? "Live editing — the page as it reads, with the Markdown shown on the caret's line. Press for the Markdown source."
      : "Source — the Markdown as written. Press for Live editing.";
    button.setAttribute("aria-label", live ? "Live editing is on. Switch to the Markdown source" : "Showing the Markdown source. Switch to Live editing");
  }

  return { openPreferred, close, toggle, sync, kind, isLive, isPending };
}

// ── The Notes' ────────────────────────────────────────────────────────────

function notesLiveHost() {
  let host = document.getElementById("notesLive");
  if (host) return host;
  const wrapper = el.notesEdit?.closest(".highlight-textarea-wrapper");
  if (!wrapper) return null;
  host = document.createElement("div");
  host.id = "notesLive";
  host.className = "notes-live";
  host.hidden = true;
  wrapper.after(host);
  return host;
}

const notesSwitch = createLiveSwitch({
  textarea: () => el.notesEdit,
  host: notesLiveHost,
  toolbar: () => el.notesEditToolbar,
  isOpen: () => Boolean(el.notesEdit && !el.notesEdit.hidden),
  switchId: LIVE_SWITCH_ID
});

// Called by enterNotesEditing once the text box is open.
export function openPreferredNotesEditor(pos) {
  notesSwitch.openPreferred(pos);
}

// Called by resetNotesEditingUI before the text box is hidden.
export function closeLiveNotesEditing() {
  return notesSwitch.close();
}

export function isLiveNotesEditorOpen() {
  return notesSwitch.isLive();
}

export function toggleNotesEditorKind() {
  notesSwitch.toggle();
}

export function syncNotesEditorSwitch() {
  notesSwitch.sync();
}
