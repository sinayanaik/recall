// The / menu: type "/" in the Notes editor and pick what to put there. The
// rules — when it opens, what a query finds, what each command writes — are
// src/notes/slash-commands.js; this is the popup and the keys.
//
// It works on a Markdown text box — the Notes' (#notesEdit) and a highlight's
// note's (src/notes/note-editor-kit.js), whichever is being typed in — in both
// editors: in Source
// that is the editor itself, and in Live editing the text box is kept as the
// editor's hidden twin (src/notes/notes-editor.js), so every keystroke there
// reaches the `input` listener below and every edit made here reaches the
// screen. Only the caret's on-screen place differs, and caretScreenRect
// (src/notes/link-picker.js) asks the right editor.
//
// Same idiom as the [[ picker, on purpose: a listbox on document.body placed at
// the caret, rows chosen with ↑ ↓ and Enter/Tab, Escape to leave the "/" as
// typed, a press commits on pointerdown (the text box keeps focus and caret)
// and a finger on pointerup only if it did not scroll the list.

import { el } from "../core/dom.js?v=__BUILD__";
import { escapeHtml } from "../core/text.js?v=__BUILD__";
import { toolbarFormatFn } from "../editor/toolbar-actions.js?v=__BUILD__";
import { MARK_HIGHLIGHT_COLORS } from "../format/highlight-colors.js?v=__BUILD__";
import { RENDER_TEXT_COLORS } from "../format/render-toolbar.js?v=__BUILD__";
import { openImagePicker } from "../images/paste.js?v=__BUILD__";
import { scanCodeRegions } from "../render/preprocess.js?v=__BUILD__";
import { customCalloutTypes } from "../render/callout-types.js?v=__BUILD__";
import { openCalloutEditor } from "./callout-editor.js?v=__BUILD__";
import { openMermaidBuilder } from "./mermaid-builder.js?v=__BUILD__";
import { onCustomCalloutsChanged } from "./callout-store.js?v=__BUILD__";
import { insertInkDrawing } from "./ink-sheet.js?v=__BUILD__";
import { NOTE_LINK_TAP_SLOP, isNoteLinkPickerOpen, markedTitle, positionCaretPopup, updateNoteLinkPicker } from "./link-picker.js?v=__BUILD__";
import { pushNotesUndo } from "./notes-history.js?v=__BUILD__";
import { buildSlashCatalog, describeSlashArgs, mermaidMarkdown, newCalloutSeed, parseMermaidArgs, rankSlashCommands, runSlashCommand, slashContext } from "./slash-commands.js?v=__BUILD__";

// The last few commands used, newest first. This device only.
export const SLASH_RECENT_KEY = "recall:slash-recent-v1";

let slashMenuEl = null;
let slashRows = [];
let slashIndex = 0;
let slashOpenContext = null;
let slashLastQuery = null;
let slashTap = null;
// Escape leaves the "/" as typed, and the menu stays shut for that "/" until
// the caret leaves it. Kept as the slash's offset in the text box.
let slashDismissedAt = -1;
let slashDismissedIn = null;

// ── Which text box it is open for ─────────────────────────────────────────
// One menu, so one at a time; null while it is shut, when what asks means the
// Notes. What each text box asked for when it was wired is in slashOptions:
//   beforeEdit(label)  take an undo step. The Notes' is pushNotesUndo; a
//                      surface with an undo of its own brings that.
//   exclude            ids of commands that have no meaning there.
let slashTextarea = null;
const slashOptions = new WeakMap();

function slashTarget() {
  return slashTextarea || el.notesEdit;
}

function beforeSlashEdit(textarea, label) {
  const own = slashOptions.get(textarea)?.beforeEdit;
  if (own) own(label);
  else pushNotesUndo(label);
}

let slashCatalogCache = null;
function slashCatalog() {
  if (!slashCatalogCache) {
    slashCatalogCache = buildSlashCatalog({ textColors: RENDER_TEXT_COLORS, highlightColors: MARK_HIGHLIGHT_COLORS, customCallouts: customCalloutTypes() });
  }
  return slashCatalogCache;
}
// Your own callouts are rows of the menu: one made, changed or deleted (here,
// in another tab, or on another device) is in the next menu opened.
onCustomCalloutsChanged(() => { slashCatalogCache = null; });

function readSlashRecent() {
  try {
    const list = JSON.parse(localStorage.getItem(SLASH_RECENT_KEY) || "[]");
    return Array.isArray(list) ? list.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function rememberSlashRecent(id) {
  try {
    const next = [id, ...readSlashRecent().filter((x) => x !== id)].slice(0, 8);
    localStorage.setItem(SLASH_RECENT_KEY, JSON.stringify(next));
  } catch {
    // Private mode: nothing remembered, nothing broken.
  }
}

// Whether the "/" is inside code, where it is code. Asked only once a "/" has
// been found before the caret, which is rare, and remembered per text: a long
// note's scan is not free.
let slashCodeCache = { value: null, regions: [] };
function slashIsInCode(value, offset) {
  if (slashCodeCache.value !== value) slashCodeCache = { value, regions: scanCodeRegions(value) };
  return slashCodeCache.regions.some((r) => offset >= r.start && offset < r.end);
}

export function slashMenuIsFor(textarea) {
  return Boolean(textarea) && slashTextarea === textarea;
}

export function isSlashMenuOpen() {
  return Boolean(slashMenuEl && !slashMenuEl.hidden && slashOpenContext);
}

export function closeSlashMenu() {
  slashOpenContext = null;
  slashTextarea = null;
  slashRows = [];
  slashIndex = 0;
  slashLastQuery = null;
  slashTap = null;
  if (slashMenuEl) slashMenuEl.hidden = true;
}

function ensureSlashMenuEl() {
  if (slashMenuEl) return slashMenuEl;
  slashMenuEl = document.createElement("div");
  slashMenuEl.className = "note-link-picker slash-menu";
  slashMenuEl.id = "slashMenu";
  slashMenuEl.hidden = true;
  slashMenuEl.setAttribute("role", "listbox");
  slashMenuEl.setAttribute("aria-label", "Insert");
  slashMenuEl.addEventListener("pointerdown", (event) => {
    const hit = event.target.closest("[data-slash-index]");
    if (!hit) return;
    // The ✎ on one of your callouts changes it rather than writing it.
    const edit = Boolean(event.target.closest("[data-slash-edit]"));
    if (event.pointerType === "touch") {
      slashTap = { id: event.pointerId, x: event.clientX, y: event.clientY, hit, edit };
      return;
    }
    event.preventDefault();
    slashIndex = Number(hit.dataset.slashIndex);
    if (edit) editSlashCallout();
    else commitSlashMenu();
  });
  slashMenuEl.addEventListener("pointerup", (event) => {
    const held = slashTap;
    slashTap = null;
    if (!held || held.id !== event.pointerId) return;
    if (Math.hypot(event.clientX - held.x, event.clientY - held.y) > NOTE_LINK_TAP_SLOP) return;
    if (!event.target.closest("[data-slash-index]")) return;
    const textarea = slashTarget();
    if (textarea && document.activeElement !== textarea) {
      const at = textarea.selectionStart;
      textarea.focus();
      textarea.setSelectionRange(at, at);
    }
    slashIndex = Number(held.hit.dataset.slashIndex);
    if (held.edit) editSlashCallout();
    else commitSlashMenu();
  });
  slashMenuEl.addEventListener("pointercancel", () => { slashTap = null; });
  slashMenuEl.addEventListener("scroll", () => { slashTap = null; }, { passive: true });
  document.body.appendChild(slashMenuEl);
  return slashMenuEl;
}

function renderSlashRows(query) {
  const host = ensureSlashMenuEl();
  let html = "";
  let group = null;
  slashRows.forEach((row, i) => {
    // Group labels only when browsing: a typed query is one ranked list.
    if (!query && row.group !== group) {
      group = row.group;
      html += `<div class="slash-menu-group" role="presentation">${escapeHtml(group)}</div>`;
    }
    const command = row.command;
    const args = describeSlashArgs(command, row.rest);
    const swatch = command.swatch ? ` style="--slash-swatch:${escapeHtml(command.swatch)}"` : "";
    html += `<button type="button" class="note-link-picker-row slash-menu-row${i === slashIndex ? " is-active" : ""}${command.swatch ? " has-swatch" : ""}" role="option" aria-selected="${i === slashIndex}" data-slash-index="${i}"${swatch}${command.custom ? " data-slash-custom" : ""}>`
      + `<span class="slash-menu-icon" aria-hidden="true">${escapeHtml(command.icon || "")}</span>`
      + `<span class="slash-menu-text"><span class="note-link-picker-title">${markedTitle(command.title, row.ranges)}${args ? ` <span class="slash-menu-args">${escapeHtml(args)}</span>` : ""}</span></span>`
      + (command.hint ? `<code class="slash-menu-hint">${escapeHtml(command.hint)}</code>` : "")
      + (command.custom ? `<span class="slash-menu-edit" data-slash-edit title="Change this callout" aria-hidden="true">✎</span>` : "")
      + "</button>";
  });
  host.innerHTML = html;
  host.querySelector(".is-active")?.scrollIntoView({ block: "nearest" });
}

export function updateSlashMenu(textarea = slashTarget()) {
  if (!textarea || textarea.hidden) return closeSlashMenu();
  // One popup at a time: "[[note /x" is a link being typed, not a command.
  if (isNoteLinkPickerOpen()) return closeSlashMenu();
  const caret = textarea.selectionStart;
  if (caret !== textarea.selectionEnd) return closeSlashMenu();
  const value = textarea.value;
  const found = slashContext(value, caret, (offset) => slashIsInCode(value, offset));
  if (!found) {
    slashDismissedAt = -1;
    return closeSlashMenu();
  }
  if (found.start === slashDismissedAt && textarea === slashDismissedIn) return closeSlashMenu();
  slashDismissedAt = -1;
  const exclude = slashOptions.get(textarea)?.exclude;
  const catalog = exclude?.length ? slashCatalog().filter((command) => !exclude.includes(command.id)) : slashCatalog();
  const ranked = rankSlashCommands(catalog, found.query, readSlashRecent());
  if (!ranked.length) {
    // A space with nothing found: they were writing, not choosing.
    if (/\s$/.test(found.query)) { slashDismissedAt = found.start; slashDismissedIn = textarea; }
    return closeSlashMenu();
  }
  if (found.query !== slashLastQuery) {
    slashLastQuery = found.query;
    slashIndex = 0;
  }
  slashOpenContext = found;
  slashTextarea = textarea;
  slashRows = ranked;
  slashIndex = Math.min(slashIndex, slashRows.length - 1);
  renderSlashRows(found.query.trim());
  positionCaretPopup(ensureSlashMenuEl(), textarea, found.start);
}

export function moveSlashMenu(delta) {
  if (!slashRows.length) return;
  slashIndex = (slashIndex + delta + slashRows.length) % slashRows.length;
  renderSlashRows(slashLastQuery?.trim() || "");
}

// Escape: the "/" stays, as typed, and the menu stays shut for it.
export function dismissSlashMenu() {
  if (slashOpenContext) { slashDismissedAt = slashOpenContext.start; slashDismissedIn = slashTarget(); }
  closeSlashMenu();
}

// The text box is about to hold a different text (another highlight's note):
// a "/" dismissed in this one says nothing about that one.
export function forgetSlashMenu(textarea) {
  if (slashDismissedIn === textarea) { slashDismissedAt = -1; slashDismissedIn = null; }
  if (slashTextarea === textarea) closeSlashMenu();
}

export function commitSlashMenu() {
  const textarea = slashTarget();
  const row = slashRows[slashIndex];
  const found = slashOpenContext;
  if (!textarea || !row || !found) return closeSlashMenu();
  // The text may have moved on since the rows were drawn (a tap is slow).
  const live = slashContext(textarea.value, textarea.selectionStart, (offset) => slashIsInCode(textarea.value, offset));
  if (!live || live.start !== found.start) return closeSlashMenu();
  closeSlashMenu();
  const command = row.command;
  // New callout… is not remembered: the callout it makes is, once saved.
  if (command.action !== "callout-new") rememberSlashRecent(command.id);
  // A colour, highlight or clear is worked out here too, with the formatting
  // buttons' own transform, so the whole command is one edit and one undo.
  const result = runSlashCommand(command, textarea.value, live, row.rest, { now: new Date(), styleFormat: toolbarFormatFn });

  // One undo step for the whole command, "/Table" and all.
  beforeSlashEdit(textarea, `/${command.title}`);
  writeSlashEdit(textarea, result);

  if (result.action === "image") {
    openImagePicker(textarea, result.selStart);
  } else if (result.action === "drawing") {
    insertInkDrawing(textarea, result.selStart);
  } else if (result.action === "callout-new") {
    newSlashCallout(textarea, result, row.rest);
  } else if (result.action === "mermaid-new") {
    newSlashMermaid(textarea, result, row.rest);
  } else if (command.id === "note-link") {
    // "[[" is the [[ picker's own trigger: open it where it was written.
    updateNoteLinkPicker(textarea);
  }
}

// New callout…: the "/new callout" is already out of the text; the form opens,
// and Save puts the new callout on the line the "/" was on, exactly as its own
// row would have. Cancel leaves the line as it now is.
function newSlashCallout(textarea, result, rest) {
  const at = result.selStart;
  const lineStart = result.lineStart;
  const lineEnd = result.lineEnd;
  const before = textarea.value;
  openCalloutEditor({
    label: newCalloutSeed(rest).label,
    onSaved: (entry) => {
      // The text has not moved under the form (it covers the editor), but a
      // sync could have replaced it: then the callout is not written blind.
      if (textarea.value !== before) return;
      const command = slashCatalog().find((c) => c.id === `callout-custom-${entry.id}`);
      if (!command) return;
      rememberSlashRecent(command.id);
      const edit = runSlashCommand(command, textarea.value, { start: at, caret: at, query: "", lineStart, lineEnd }, "", { now: new Date() });
      beforeSlashEdit(textarea, `/${command.title}`);
      writeSlashEdit(textarea, edit);
    },
    onClose: ({ saved }) => {
      if (!saved) refocusSlashText(textarea, at);
    }
  });
}

// Mermaid diagram…: the "/mermaid" is already out of the text; the form asks
// which kind and how many, and Insert puts the diagram on the line the "/" was
// on, as a block of lines would be. Cancel leaves the line as it now is.
function newSlashMermaid(textarea, result, rest) {
  const at = result.selStart;
  const lineStart = result.lineStart;
  const lineEnd = result.lineEnd;
  const before = textarea.value;
  openMermaidBuilder({
    ...parseMermaidArgs(rest),
    onInsert: (options) => {
      // A sync could have replaced the text under the form: not written blind.
      if (textarea.value !== before) return;
      const command = { id: "mermaid", title: "Mermaid diagram", kind: "lines", body: () => mermaidMarkdown(options) };
      const edit = runSlashCommand(command, textarea.value, { start: at, caret: at, query: "", lineStart, lineEnd }, "", { now: new Date() });
      beforeSlashEdit(textarea, "/Mermaid diagram");
      writeSlashEdit(textarea, edit);
    },
    onClose: ({ inserted }) => {
      if (!inserted) refocusSlashText(textarea, at);
    }
  });
}

// The ✎ on one of your callouts' rows: the form, on that callout. The "/…"
// stays as typed, and the menu comes back when the form closes, with the
// callout as it now is (or without it, deleted).
function editSlashCallout() {
  const row = slashRows[slashIndex];
  const textarea = slashTarget();
  if (!row?.command.custom || !textarea) return;
  const caret = textarea.selectionStart;
  closeSlashMenu();
  openCalloutEditor({
    editId: row.command.callout,
    onClose: () => {
      refocusSlashText(textarea, caret);
      updateSlashMenu(textarea);
    }
  });
}

function refocusSlashText(textarea, caret) {
  textarea.focus();
  try { textarea.setSelectionRange(caret, caret); } catch { /* detached */ }
}

function writeSlashEdit(textarea, result) {
  textarea.value = result.value;
  try { textarea.setSelectionRange(result.selStart, result.selEnd); } catch { /* detached */ }
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
  textarea.focus();
}

// ── Wiring ────────────────────────────────────────────────────────────────
//
// On a text box, after the [[ picker's (installNoteLinkPicker). Its keydown listener
// is in the capture phase so the keys a popup owns never reach the text: Enter
// picks rather than breaking the line.
export function installSlashMenu(textarea = el.notesEdit, options = {}) {
  if (!textarea || textarea.dataset.slashMenu) return;
  slashOptions.set(textarea, options);
  textarea.dataset.slashMenu = "1";
  textarea.addEventListener("input", () => updateSlashMenu(textarea));
  textarea.addEventListener("keyup", (event) => {
    if (event.key.startsWith("Arrow") || event.key === "Home" || event.key === "End") updateSlashMenu(textarea);
  });
  textarea.addEventListener("click", () => updateSlashMenu(textarea));
  textarea.addEventListener("keydown", (event) => {
    if (!isSlashMenuOpen()) return;
    if (event.key === "ArrowDown") { event.preventDefault(); moveSlashMenu(1); return; }
    if (event.key === "ArrowUp") { event.preventDefault(); moveSlashMenu(-1); return; }
    if (event.key === "Enter" || event.key === "Tab") { event.preventDefault(); commitSlashMenu(); return; }
    // Ctrl/⌘ + E on one of your callouts: change it (the ✎ on its row).
    if ((event.ctrlKey || event.metaKey) && (event.key === "e" || event.key === "E") && slashRows[slashIndex]?.command.custom) {
      event.preventDefault();
      event.stopPropagation();
      editSlashCallout();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      // The overlay Escape at the document would otherwise close the editor too.
      event.stopPropagation();
      dismissSlashMenu();
    }
  }, true);
  textarea.addEventListener("blur", () => {
    setTimeout(() => {
      if (document.activeElement !== textarea && !slashMenuEl?.contains(document.activeElement)) closeSlashMenu();
    }, 150);
  });
}
