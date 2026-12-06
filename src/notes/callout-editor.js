// The form a custom callout is made and changed in: New callout… in the / menu
// opens it empty (or with the name typed after it — "/new callout Recipe"),
// and the ✎ on one of your callouts' rows opens it on that callout.
//
// Name, logo (an emoji or symbol, one character as you see it) and colour, with
// the callout drawn as it will look and the Markdown it writes. The list itself
// is src/notes/callout-store.js; what a custom callout is,
// src/render/callout-types.js.
//
// Built on first use and appended to the body, like ⋯ → Page margins…
// (src/documents/pdf-margins.js); listed in anyModalOpen (src/ui/overlays.js)
// by its id.

import { escapeHtml } from "../core/text.js?v=__BUILD__";
import { CALLOUT_TYPES, CUSTOM_CALLOUT_LABEL_MAX, calloutIdFromLabel, customCalloutType } from "../render/callout-types.js?v=__BUILD__";
import { lockPageScroll, unlockPageScroll } from "../ui/overlays.js?v=__BUILD__";
import { customCalloutNameProblem, deleteCustomCallout, saveCustomCallout } from "./callout-store.js?v=__BUILD__";

export const CALLOUT_EDITOR_ID = "calloutEditorModal";

// Logos to start from: a few emoji, then the built-in callouts' own symbols.
export const CALLOUT_LOGO_SUGGESTIONS = ["📌", "💡", "⭐", "🔥", "📚", "🧪", "🎯", "🧠", "🍳", "🔑", "🌱", "❤️", "✎", "✦", "⚠", "✓", "?", "☰", "✱", "≡", "❝"];

// The built-in callouts' colours, once each, and a few more.
export const CALLOUT_COLOUR_SUGGESTIONS = [
  { name: "Blue", rgb: CALLOUT_TYPES.note.color },
  { name: "Teal", rgb: CALLOUT_TYPES.tip.color },
  { name: "Green", rgb: CALLOUT_TYPES.success.color },
  { name: "Yellow", rgb: [202, 160, 0] },
  { name: "Orange", rgb: CALLOUT_TYPES.warning.color },
  { name: "Red", rgb: CALLOUT_TYPES.danger.color },
  { name: "Pink", rgb: [219, 39, 119] },
  { name: "Purple", rgb: CALLOUT_TYPES.example.color },
  { name: "Brown", rgb: [146, 94, 56] },
  { name: "Grey", rgb: CALLOUT_TYPES.quote.color }
];

const DEFAULT_LOGO = "📌";

const calloutRgbToHex = (rgb) => `#${rgb.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
function calloutHexToRgb(hex) {
  const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || "").trim());
  return match ? [1, 2, 3].map((i) => parseInt(match[i], 16)) : null;
}

// The first character as a reader sees one: "👩🏽‍🍳" is one, not seven.
export function firstGrapheme(text) {
  const value = String(text || "").trim();
  if (!value) return "";
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(value)) return segment;
  }
  return Array.from(value)[0];
}

let calloutEditorEl = null;
// What the open form is for: { editId, onSaved, onClose }.
let calloutEditorSession = null;
let editorColour = CALLOUT_COLOUR_SUGGESTIONS[0].rgb;

export function isCalloutEditorOpen() {
  return Boolean(calloutEditorEl && !calloutEditorEl.hidden);
}

function buildCalloutEditor() {
  const section = document.createElement("section");
  section.className = "confirm-modal callout-editor-modal";
  section.id = CALLOUT_EDITOR_ID;
  section.hidden = true;
  section.setAttribute("role", "calloutEditorEl");
  section.setAttribute("aria-modal", "true");
  section.setAttribute("aria-labelledby", "calloutEditorTitle");
  const logos = CALLOUT_LOGO_SUGGESTIONS.map((suggested) => (
    `<button type="button" class="callout-editor-logo-chip" data-callout-logo="${escapeHtml(suggested)}" aria-label="Logo ${escapeHtml(suggested)}">${escapeHtml(suggested)}</button>`
  )).join("");
  const colours = CALLOUT_COLOUR_SUGGESTIONS.map((item) => (
    `<button type="button" class="callout-editor-swatch" data-callout-colour="${calloutRgbToHex(item.rgb)}" style="--swatch:${calloutRgbToHex(item.rgb)}" aria-label="${item.name}" title="${item.name}" aria-pressed="false"></button>`
  )).join("");
  section.innerHTML = `
    <div class="confirm-modal-content callout-editor-content">
      <h3 class="prompt-modal-title" id="calloutEditorTitle">New callout</h3>
      <label class="callout-editor-field">
        <span class="frame-card-label">Name</span>
        <input type="text" class="prompt-modal-input" data-callout-field="label" maxlength="${CUSTOM_CALLOUT_LABEL_MAX}" placeholder="Recipe" autocomplete="off" spellcheck="false">
      </label>
      <div class="callout-editor-field">
        <span class="frame-card-label" id="calloutEditorLogoLabel">Logo — an emoji or symbol</span>
        <div class="callout-editor-logo-row">
          <input type="text" class="prompt-modal-input callout-editor-logo-input" data-callout-field="icon" aria-labelledby="calloutEditorLogoLabel" autocomplete="off" spellcheck="false">
          <div class="callout-editor-chips" role="group" aria-label="Logos to pick from">${logos}</div>
        </div>
      </div>
      <div class="callout-editor-field">
        <span class="frame-card-label">Colour</span>
        <div class="callout-editor-chips" role="group" aria-label="Colour">
          ${colours}
          <label class="callout-editor-swatch callout-editor-swatch-custom" title="Any colour">
            <input type="color" data-callout-field="colour" aria-label="Any colour">
          </label>
        </div>
      </div>
      <div class="rendered callout-editor-preview" aria-hidden="true">
        <blockquote class="callout">
          <div class="callout-title"><span class="callout-icon"></span><span class="callout-title-text"></span></div>
          <div class="callout-content"><p>What you write in it goes here.</p></div>
        </blockquote>
      </div>
      <p class="callout-editor-markdown">Writes <code data-callout-markdown></code></p>
      <p class="callout-editor-problem" data-callout-problem role="alert" hidden></p>
      <div class="sync-modal-actions">
        <button type="button" class="sync-modal-btn callout-editor-delete" data-callout-action="delete" hidden>Delete</button>
        <button type="button" class="sync-modal-btn" data-callout-action="cancel">Cancel</button>
        <button type="button" class="sync-modal-btn is-primary" data-callout-action="save">Save and insert</button>
      </div>
    </div>`;
  document.body.appendChild(section);

  section.addEventListener("click", (event) => {
    const logoChip = event.target.closest("[data-callout-logo]");
    if (logoChip) {
      editorField("icon").value = logoChip.dataset.calloutLogo;
      paintCalloutEditor();
      return;
    }
    const swatch = event.target.closest("[data-callout-colour]");
    if (swatch) {
      editorColour = calloutHexToRgb(swatch.dataset.calloutColour) || editorColour;
      paintCalloutEditor();
      return;
    }
    const action = event.target.closest("[data-callout-action]")?.dataset.calloutAction;
    // A press on the dim backdrop is a cancel, as the other small dialogs do.
    if (action === "cancel" || event.target === section) return closeCalloutEditor();
    if (action === "save") return saveFromForm();
    if (action === "delete") return deleteFromForm();
  });
  section.addEventListener("input", (event) => {
    if (event.target.matches("[data-callout-field=\"colour\"]")) editorColour = calloutHexToRgb(event.target.value) || editorColour;
    if (event.target.matches("[data-callout-field=\"icon\"]")) {
      // One logo: what was typed or pasted last, as one character.
      const value = event.target.value;
      const graphemes = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
        ? [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(value.trim())].map((s) => s.segment)
        : Array.from(value.trim());
      if (graphemes.length > 1) event.target.value = graphemes[graphemes.length - 1];
    }
    paintCalloutEditor();
  });
  section.addEventListener("keydown", (event) => {
    // Escape is this form's: the Notes editor under it stays open.
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeCalloutEditor();
    } else if (event.key === "Enter" && event.target.matches("input[type=text]")) {
      event.preventDefault();
      saveFromForm();
    }
  });
  return section;
}

function editorField(name) {
  return calloutEditorEl.querySelector(`[data-callout-field="${name}"]`);
}

function calloutFormValues() {
  const label = editorField("label").value.replace(/\s+/g, " ").trim();
  const id = calloutEditorSession?.editId || calloutIdFromLabel(label);
  const icon = firstGrapheme(editorField("icon").value) || DEFAULT_LOGO;
  return { id, label, icon, color: [...editorColour] };
}

function paintCalloutEditor() {
  const { id, label, icon, color } = calloutFormValues();
  const quote = calloutEditorEl.querySelector(".callout-editor-preview blockquote");
  quote.style.setProperty("--callout-rgb", color.join(", "));
  quote.dataset.callout = id || "note";
  quote.querySelector(".callout-icon").textContent = icon;
  quote.querySelector(".callout-title-text").textContent = label || "Your callout";
  calloutEditorEl.querySelector("[data-callout-markdown]").textContent = `> [!${id || "…"}] Title`;
  const hex = calloutRgbToHex(color);
  calloutEditorEl.querySelectorAll("[data-callout-colour]").forEach((swatch) => {
    swatch.setAttribute("aria-pressed", String(swatch.dataset.calloutColour === hex));
  });
  const any = editorField("colour");
  if (any.value !== hex) any.value = hex;
  const custom = !CALLOUT_COLOUR_SUGGESTIONS.some((item) => calloutRgbToHex(item.rgb) === hex);
  any.closest(".callout-editor-swatch-custom").setAttribute("aria-pressed", String(custom));
  any.closest(".callout-editor-swatch-custom").style.setProperty("--swatch", hex);
  showCalloutProblem("");
}

function showCalloutProblem(message) {
  const line = calloutEditorEl.querySelector("[data-callout-problem]");
  line.textContent = message;
  line.hidden = !message;
}

function saveFromForm() {
  const values = calloutFormValues();
  const problem = customCalloutNameProblem(values.label, values.id, calloutEditorSession?.editId || "");
  if (problem) {
    showCalloutProblem(problem);
    editorField("label").focus();
    return;
  }
  const saved = saveCustomCallout(values);
  const onSaved = calloutEditorSession?.onSaved;
  closeCalloutEditor({ saved: true });
  if (saved) onSaved?.(saved);
}

function deleteFromForm() {
  const id = calloutEditorSession?.editId;
  if (!id) return;
  deleteCustomCallout(id);
  closeCalloutEditor();
}

export function closeCalloutEditor({ saved = false } = {}) {
  if (!isCalloutEditorOpen()) return;
  calloutEditorEl.hidden = true;
  unlockPageScroll();
  const onClose = calloutEditorSession?.onClose;
  calloutEditorSession = null;
  onClose?.({ saved });
}

// options:
//   editId   change this callout (its id stays; Delete is offered)
//   label    a name to start a new one from
//   onSaved  (entry) → after Save, with what was saved
//   onClose  ({ saved }) → however it closed
export function openCalloutEditor({ editId = "", label = "", onSaved = null, onClose = null } = {}) {
  if (!calloutEditorEl) calloutEditorEl = buildCalloutEditor();
  const editing = editId ? customCalloutType(editId) : null;
  calloutEditorSession = { editId: editing ? editing.id : "", onSaved, onClose };
  calloutEditorEl.querySelector("#calloutEditorTitle").textContent = editing ? `Change the ${editing.label} callout` : "New callout";
  calloutEditorEl.querySelector("[data-callout-action=\"save\"]").textContent = editing ? "Save" : "Save and insert";
  calloutEditorEl.querySelector("[data-callout-action=\"delete\"]").hidden = !editing;
  editorField("label").value = editing ? editing.label : label;
  editorField("icon").value = editing ? editing.icon : DEFAULT_LOGO;
  editorColour = editing ? [...editing.color] : [...CALLOUT_COLOUR_SUGGESTIONS[0].rgb];
  paintCalloutEditor();
  calloutEditorEl.hidden = false;
  lockPageScroll();
  requestAnimationFrame(() => {
    const name = editorField("label");
    name.focus();
    name.select();
  });
}
