// The form "/mermaid" opens in the Notes editor: which kind of diagram, how
// many boxes (or participants, classes, states), and for a flowchart which way
// it runs. It draws the diagram as it will look, and Insert writes that many
// separate boxes with stand-in names A, B, C … — joined to nothing, for the
// reader to connect and rename. The text it writes is
// mermaidMarkdown in src/notes/slash-commands.js; "/mermaid seq 5" arrives
// here already filled in (parseMermaidArgs).
//
// Built on first use and appended to the body, like New callout…
// (src/notes/callout-editor.js); listed in anyModalOpen (src/ui/overlays.js)
// and the back gesture (src/ui/back-gesture.js) by its id.

import { escapeHtml } from "../core/text.js?v=__BUILD__";
import { renderDiagramNodes } from "../render/enhance.js?v=__BUILD__";
import { markdownToSafeHtml } from "../render/preprocess.js?v=__BUILD__";
import { lockPageScroll, unlockPageScroll } from "../ui/overlays.js?v=__BUILD__";
import {
  MERMAID_COUNT_MAX, MERMAID_COUNT_MIN, MERMAID_DEFAULT, MERMAID_DIRECTIONS, MERMAID_KINDS,
  clampMermaidCount, mermaidKind, mermaidMarkdown
} from "./slash-commands.js?v=__BUILD__";

export const MERMAID_BUILDER_ID = "mermaidBuilderModal";

let builderEl = null;
// { kind, count, direction, onInsert, onClose }
let builderSession = null;
let mermaidPreviewToken = 0;
let mermaidPreviewTimer = 0;

export function isMermaidBuilderOpen() {
  return Boolean(builderEl && !builderEl.hidden);
}

function buildMermaidBuilder() {
  const section = document.createElement("section");
  section.className = "confirm-modal mermaid-builder-modal";
  section.id = MERMAID_BUILDER_ID;
  section.hidden = true;
  section.setAttribute("role", "dialog");
  section.setAttribute("aria-modal", "true");
  section.setAttribute("aria-labelledby", "mermaidBuilderTitle");
  const kinds = MERMAID_KINDS.map((kind) => (
    `<button type="button" class="mermaid-builder-chip" data-mermaid-kind="${kind.id}" aria-pressed="false">${escapeHtml(kind.label)}</button>`
  )).join("");
  const directions = MERMAID_DIRECTIONS.map((direction) => (
    `<button type="button" class="mermaid-builder-chip" data-mermaid-direction="${direction.id}" aria-pressed="false">${escapeHtml(direction.label)}</button>`
  )).join("");
  section.innerHTML = `
    <div class="confirm-modal-content mermaid-builder-content">
      <h3 class="prompt-modal-title" id="mermaidBuilderTitle">Mermaid diagram</h3>
      <div class="mermaid-builder-field">
        <span class="frame-card-label" id="mermaidBuilderKindLabel">Kind</span>
        <div class="mermaid-builder-chips" role="group" aria-labelledby="mermaidBuilderKindLabel">${kinds}</div>
      </div>
      <div class="mermaid-builder-row">
        <label class="mermaid-builder-field">
          <span class="frame-card-label" data-mermaid-count-label>How many boxes</span>
          <input type="number" class="prompt-modal-input mermaid-builder-count" data-mermaid-field="count"
            min="${MERMAID_COUNT_MIN}" max="${MERMAID_COUNT_MAX}" step="1" inputmode="numeric">
        </label>
        <div class="mermaid-builder-field" data-mermaid-direction-field>
          <span class="frame-card-label" id="mermaidBuilderDirectionLabel">Arrows will run</span>
          <div class="mermaid-builder-chips" role="group" aria-labelledby="mermaidBuilderDirectionLabel">${directions}</div>
        </div>
      </div>
      <div class="rendered mermaid-builder-preview" data-mermaid-preview aria-hidden="true"></div>
      <pre class="mermaid-builder-markdown" data-mermaid-markdown></pre>
      <div class="sync-modal-actions">
        <button type="button" class="sync-modal-btn" data-mermaid-action="cancel">Cancel</button>
        <button type="button" class="sync-modal-btn is-primary" data-mermaid-action="insert">Insert</button>
      </div>
    </div>`;
  document.body.appendChild(section);

  section.addEventListener("click", (event) => {
    const kind = event.target.closest("[data-mermaid-kind]");
    if (kind) {
      builderSession.kind = kind.dataset.mermaidKind;
      paintMermaidBuilder();
      return;
    }
    const direction = event.target.closest("[data-mermaid-direction]");
    if (direction) {
      builderSession.direction = direction.dataset.mermaidDirection;
      paintMermaidBuilder();
      return;
    }
    const action = event.target.closest("[data-mermaid-action]")?.dataset.mermaidAction;
    // A press on the dim backdrop is a cancel, as the other small dialogs do.
    if (action === "cancel" || event.target === section) return closeMermaidBuilder();
    if (action === "insert") return insertFromForm();
  });
  section.addEventListener("input", (event) => {
    if (!event.target.matches("[data-mermaid-field=\"count\"]")) return;
    // An empty or half-typed number keeps the last good one for the drawing.
    if (event.target.value.trim() === "") return;
    builderSession.count = clampMermaidCount(event.target.value);
    paintMermaidBuilder({ keepCount: true });
  });
  section.addEventListener("change", (event) => {
    if (event.target.matches("[data-mermaid-field=\"count\"]")) paintMermaidBuilder();
  });
  section.addEventListener("keydown", (event) => {
    // Escape is this form's: the Notes editor under it stays open.
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeMermaidBuilder();
    } else if (event.key === "Enter" && !event.target.closest("[data-mermaid-action=\"cancel\"]")) {
      event.preventDefault();
      insertFromForm();
    }
  });
  return section;
}

function formOptions() {
  const { kind, count, direction } = builderSession;
  return { kind, count, direction };
}

function paintMermaidBuilder({ keepCount = false } = {}) {
  const session = builderSession;
  const kind = mermaidKind(session.kind);
  builderEl.querySelectorAll("[data-mermaid-kind]").forEach((chip) => {
    chip.setAttribute("aria-pressed", String(chip.dataset.mermaidKind === kind.id));
  });
  builderEl.querySelectorAll("[data-mermaid-direction]").forEach((chip) => {
    chip.setAttribute("aria-pressed", String(chip.dataset.mermaidDirection === session.direction));
  });
  builderEl.querySelector("[data-mermaid-direction-field]").hidden = kind.id !== "flowchart";
  builderEl.querySelector("[data-mermaid-count-label]").textContent = `How many ${kind.many}`;
  const count = builderEl.querySelector("[data-mermaid-field=\"count\"]");
  if (!keepCount) count.value = String(session.count);
  const markdown = mermaidMarkdown(formOptions(), { marks: false });
  builderEl.querySelector("[data-mermaid-markdown]").textContent = markdown;
  scheduleMermaidPreview(markdown);
}

// Drawn a moment after the last change, so typing "12" draws once; a drawing
// that finishes after a newer one was asked for is thrown away.
function scheduleMermaidPreview(markdown) {
  clearTimeout(mermaidPreviewTimer);
  const token = ++mermaidPreviewToken;
  mermaidPreviewTimer = setTimeout(async () => {
    const holder = builderEl?.querySelector("[data-mermaid-preview]");
    if (!holder) return;
    const scratch = document.createElement("div");
    scratch.innerHTML = markdownToSafeHtml(markdown);
    // Drawn in place (hidden) so mermaid can measure its text, then swapped in.
    scratch.className = "mermaid-builder-scratch";
    holder.appendChild(scratch);
    try {
      await renderDiagramNodes(Array.from(scratch.querySelectorAll(".mermaid")));
    } catch { /* the text stays as the preview */ }
    if (token !== mermaidPreviewToken || !builderEl || builderEl.hidden) {
      scratch.remove();
      return;
    }
    scratch.className = "";
    const drawn = Boolean(scratch.querySelector(".mermaid svg"));
    // No drawing (offline, and mermaid not fetched yet): the Markdown under
    // it says what Insert will write, so the box is not shown empty.
    holder.replaceChildren(...(drawn ? [scratch] : []));
    holder.hidden = !drawn;
  }, 120);
}

function insertFromForm() {
  const options = formOptions();
  const onInsert = builderSession?.onInsert;
  closeMermaidBuilder({ inserted: true });
  onInsert?.(options);
}

export function closeMermaidBuilder({ inserted = false } = {}) {
  if (!isMermaidBuilderOpen()) return;
  builderEl.hidden = true;
  clearTimeout(mermaidPreviewTimer);
  mermaidPreviewToken += 1;
  unlockPageScroll();
  const onClose = builderSession?.onClose;
  builderSession = null;
  onClose?.({ inserted });
}

// options:
//   kind, count, direction   what to start from (any may be missing)
//   onInsert  ({ kind, count, direction }) → after Insert
//   onClose   ({ inserted }) → however it closed
export function openMermaidBuilder({ kind = null, count = null, direction = null, onInsert = null, onClose = null } = {}) {
  if (!builderEl) builderEl = buildMermaidBuilder();
  builderSession = {
    kind: mermaidKind(kind || MERMAID_DEFAULT.kind).id,
    count: clampMermaidCount(count ?? MERMAID_DEFAULT.count),
    direction: direction || MERMAID_DEFAULT.direction,
    onInsert,
    onClose
  };
  const preview = builderEl.querySelector("[data-mermaid-preview]");
  preview.replaceChildren();
  preview.hidden = false;
  paintMermaidBuilder();
  builderEl.hidden = false;
  lockPageScroll();
  requestAnimationFrame(() => {
    const field = builderEl.querySelector("[data-mermaid-field=\"count\"]");
    field.focus();
    field.select();
  });
}
