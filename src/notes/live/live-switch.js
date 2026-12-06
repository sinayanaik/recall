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
// Imported by notes-view.js, so it imports nothing that imports that back —
// live-editor.js is loaded on demand.

import { el } from "../../core/dom.js?v=__BUILD__";
import { showToast } from "../../ui/feedback.js?v=__BUILD__";
import { preferredNotesEditor, setPreferredNotesEditor } from "../notes-editor.js?v=__BUILD__";

let liveModule = null;
let liveModulePromise = null;
let liveCm = null;
// Bumped by every open and close, so a load that finishes after the reader
// has already left (or switched) does not open an editor nobody asked for.
let liveOpenTicket = 0;

const LIVE_SWITCH_ID = "notesEditorSwitch";

function liveWrapper() {
  return el.notesEdit?.closest(".highlight-textarea-wrapper") || null;
}

function liveHost() {
  let host = document.getElementById("notesLive");
  if (host) return host;
  const wrapper = liveWrapper();
  if (!wrapper) return null;
  host = document.createElement("div");
  host.id = "notesLive";
  host.className = "notes-live";
  host.hidden = true;
  wrapper.after(host);
  return host;
}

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

function notesEditorOpen() {
  return Boolean(el.notesEdit && !el.notesEdit.hidden);
}

function openLiveNow(pos) {
  const host = liveHost();
  if (!host || !liveModule || !liveCm) return false;
  try {
    liveModule.openLiveEditor({ textarea: el.notesEdit, host, pos, cm: liveCm });
    return true;
  } catch (error) {
    console.warn("Live editing could not open", error);
    try { liveModule.closeLiveEditor(); } catch { /* nothing open */ }
    showToast("Live editing could not open — showing the Markdown source instead", "error");
    return false;
  }
}

// Called by enterNotesEditing once the text box is open, with the caret's
// offset. Opens Live editing over it when that is the reader's choice.
export function openPreferredNotesEditor(pos) {
  syncNotesEditorSwitch();
  if (preferredNotesEditor() !== "live") return;
  openLiveEditing(pos);
}

function openLiveEditing(pos) {
  const ticket = ++liveOpenTicket;
  if (liveModule && liveCm) {
    openLiveNow(pos);
    syncNotesEditorSwitch();
    return;
  }
  const wrapper = liveWrapper();
  wrapper?.classList.add("is-live-pending");
  loadLiveEditing().then(() => {
    wrapper?.classList.remove("is-live-pending");
    if (ticket !== liveOpenTicket || !notesEditorOpen()) return;
    // Wherever the caret got to while the editor loaded.
    openLiveNow(el.notesEdit.selectionStart ?? pos);
    syncNotesEditorSwitch();
  }).catch((error) => {
    wrapper?.classList.remove("is-live-pending");
    console.warn("Live editing could not load", error);
    if (ticket !== liveOpenTicket || !notesEditorOpen()) return;
    showToast("Live editing could not load — showing the Markdown source instead", "error");
    el.notesEdit.focus();
    syncNotesEditorSwitch();
  });
}

// Called by resetNotesEditingUI before the text box is hidden.
export function closeLiveNotesEditing() {
  liveOpenTicket += 1;
  liveWrapper()?.classList.remove("is-live-pending");
  if (!liveModule?.isLiveEditorOpen()) return null;
  return liveModule.closeLiveEditor();
}

export function isLiveNotesEditorOpen() {
  return Boolean(liveModule?.isLiveEditorOpen());
}

// Live ⇄ Source while editing: the same text, the caret where it was, and the
// choice remembered for the next ✎.
export function toggleNotesEditorKind() {
  if (!notesEditorOpen()) return;
  if (isLiveNotesEditorOpen()) {
    setPreferredNotesEditor("source");
    const kept = closeLiveNotesEditing();
    el.notesEdit.focus();
    if (kept) {
      try { el.notesEdit.setSelectionRange(kept.from, kept.to); } catch { /* detached */ }
    }
  } else {
    setPreferredNotesEditor("live");
    openLiveEditing(el.notesEdit.selectionStart ?? 0);
  }
  syncNotesEditorSwitch();
}

// The Live | Source switch in the editing toolbar. Built here rather than in
// the toolbar markup because that markup is shared with the card faces, which
// have no Live editing.
export function syncNotesEditorSwitch() {
  const toolbar = el.notesEditToolbar;
  if (!toolbar) return;
  let button = document.getElementById(LIVE_SWITCH_ID);
  if (!button) {
    button = document.createElement("button");
    button.type = "button";
    button.id = LIVE_SWITCH_ID;
    button.className = "notes-editor-switch";
    button.innerHTML = '<span class="notes-editor-switch-seg" data-kind="live">Live</span><span class="notes-editor-switch-seg" data-kind="source">Source</span>';
    // Its own click, not the toolbar's: the toolbar's delegation reads every
    // button in it as a formatting action.
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      toggleNotesEditorKind();
    });
    // Keep the editor's focus and selection through the press.
    button.addEventListener("mousedown", (event) => event.preventDefault());
    toolbar.prepend(button);
  }
  const live = isLiveNotesEditorOpen() || (preferredNotesEditor() === "live" && Boolean(liveWrapper()?.classList.contains("is-live-pending")));
  button.dataset.kind = live ? "live" : "source";
  button.setAttribute("aria-pressed", live ? "true" : "false");
  button.title = live
    ? "Live editing — the page as it reads, with the Markdown shown on the caret's line. Press for the Markdown source."
    : "Source — the Markdown as written. Press for Live editing.";
  button.setAttribute("aria-label", live ? "Live editing is on. Switch to the Markdown source" : "Showing the Markdown source. Switch to Live editing");
}
