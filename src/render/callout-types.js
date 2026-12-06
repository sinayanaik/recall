// Callouts in the Notes (and on Cards): Obsidian's `> [!type] Title` boxes.
//
//   > [!warning] Mind the gap
//   > Anything Markdown can say, quoted.
//
// `[!type]-` starts folded and `[!type]+` starts open; both can be folded. The
// types and their aliases are Obsidian's own, so Notes written there (or pasted
// from there) come out the same here. A type nobody knows is drawn as a note,
// titled with its own name — the way Obsidian treats one.
//
// Pure: no DOM. Shared by the rendered view (src/render/callouts.js), Notes as
// PDF (src/documents/md-pdf/layout.js), the Live editor and the / menu.
//
// Not to be confused with the Canvas's Callout shape (src/render/annot-shapes.js),
// a box with a pointer drawn on a page.

// colour is an RGB triple so CSS can mix it with any theme's background; the
// same triple reaches the PDF writer as a colour of its own.
export const CALLOUT_TYPES = {
  note: { label: "Note", icon: "✎", color: [8, 109, 221] },
  abstract: { label: "Abstract", icon: "☰", color: [0, 191, 188] },
  info: { label: "Info", icon: "ℹ", color: [8, 109, 221] },
  todo: { label: "Todo", icon: "☑", color: [8, 109, 221] },
  tip: { label: "Tip", icon: "✦", color: [0, 191, 188] },
  success: { label: "Success", icon: "✓", color: [8, 185, 78] },
  question: { label: "Question", icon: "?", color: [236, 117, 0] },
  warning: { label: "Warning", icon: "⚠", color: [236, 117, 0] },
  failure: { label: "Failure", icon: "✕", color: [233, 49, 71] },
  danger: { label: "Danger", icon: "ϟ", color: [233, 49, 71] },
  bug: { label: "Bug", icon: "✱", color: [233, 49, 71] },
  example: { label: "Example", icon: "≡", color: [120, 82, 238] },
  quote: { label: "Quote", icon: "❝", color: [158, 158, 158] }
};

// Every other name Obsidian accepts, and the type it is drawn as.
export const CALLOUT_ALIASES = {
  summary: "abstract", tldr: "abstract",
  hint: "tip", important: "tip",
  check: "success", done: "success",
  help: "question", faq: "question",
  caution: "warning", attention: "warning",
  fail: "failure", missing: "failure",
  error: "danger",
  cite: "quote"
};

// The order the / menu offers them in: the everyday ones first.
export const CALLOUT_MENU_ORDER = ["note", "info", "tip", "success", "question", "warning", "danger", "bug", "example", "quote", "abstract", "todo", "failure"];

// `[!type]`, then an optional + or -, then the title (which may be empty).
// Up to three spaces before it, as Markdown allows before any block text.
export const CALLOUT_MARKER_SOURCE = "^[ \\t]{0,3}\\[!([A-Za-z][\\w-]*)\\]([+-]?)(?:[ \\t]+(.*?))?[ \\t]*$";

// ── Custom callouts ───────────────────────────────────────────────────────
//
// Callouts the reader makes from the / menu (New callout…): a name, a logo (an
// emoji or symbol) and a colour, kept by src/notes/callout-store.js and synced
// by src/cloud/callout-sync.js. Here they are only a list every reader of a
// `[!type]` line consults, so the rendered Notes, Live editing, Cards, Notes as
// PDF, exports and the offline viewer all draw them alike.
//
//   { id: "recipe", label: "Recipe", icon: "🍳", color: [r, g, b],
//     updatedAt: 1733400000000, deleted?: true }
//
// A deleted one is kept as a tombstone, so the deletion reaches the other
// devices (mergeCalloutTypes); it is not drawn. A built-in name or alias always
// wins: a custom callout cannot redraw `[!warning]`.
//
// Without its definition (another app, or a share opened by someone else) a
// custom callout is what any unknown type is: a note, titled with its name.

// The longest a custom callout's name may be, and its id.
export const CUSTOM_CALLOUT_LABEL_MAX = 40;
const CUSTOM_CALLOUT_ID_MAX = 40;

let customCalloutRegistry = new Map();

export function isBuiltInCalloutName(name) {
  const key = String(name || "").toLowerCase();
  return Boolean(CALLOUT_TYPES[key] || CALLOUT_ALIASES[key]);
}

// "My Recipe!" → "my-recipe": the word that goes between `[!` and `]`. Letters
// first, then letters, digits and hyphens — what CALLOUT_MARKER_SOURCE reads.
// "" when nothing usable is left ("🍳", "123").
export function calloutIdFromLabel(label) {
  const id = String(label || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^[^a-z]+/, "")
    .replace(/-+$/, "")
    .slice(0, CUSTOM_CALLOUT_ID_MAX)
    .replace(/-+$/, "");
  return id;
}

function cleanRgb(value) {
  if (!Array.isArray(value) || value.length !== 3) return null;
  const rgb = value.map((c) => Math.round(Number(c)));
  return rgb.every((c) => Number.isFinite(c) && c >= 0 && c <= 255) ? rgb : null;
}

// One stored entry, cleaned; null when it cannot be a callout. Tombstones keep
// only what merging needs.
export function cleanCustomCallout(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id || "").toLowerCase();
  if (!/^[a-z][a-z0-9-]*$/.test(id) || id.length > CUSTOM_CALLOUT_ID_MAX || isBuiltInCalloutName(id)) return null;
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : 0;
  if (raw.deleted) return { id, deleted: true, updatedAt };
  const label = String(raw.label || "").replace(/\s+/g, " ").trim().slice(0, CUSTOM_CALLOUT_LABEL_MAX);
  const icon = String(raw.icon || "").trim().slice(0, 16);
  const color = cleanRgb(raw.color) || [...CALLOUT_TYPES.note.color];
  return { id, label: label || titleFromType(id), icon: icon || CALLOUT_TYPES.note.icon, color, updatedAt };
}

// Every stored entry, tombstones included; later entries for an id win.
export function setCustomCalloutTypes(list) {
  const next = new Map();
  for (const raw of Array.isArray(list) ? list : []) {
    const entry = cleanCustomCallout(raw);
    if (entry) next.set(entry.id, entry);
  }
  customCalloutRegistry = next;
}

// The ones that are drawn, in the order they were made (oldest first).
export function customCalloutTypes() {
  return [...customCalloutRegistry.values()].filter((entry) => !entry.deleted);
}

export function customCalloutType(id) {
  const entry = customCalloutRegistry.get(String(id || "").toLowerCase());
  return entry && !entry.deleted ? entry : null;
}

// Two lists of entries (this device's and the account's) → one. Per id, the
// newer updatedAt wins — a deletion included — and an id only one side has is
// kept, so two devices that each made a callout offline both keep theirs. Ties
// go to `local`. Pure; the order is local's, then what only `remote` had.
export function mergeCalloutTypes(local, remote) {
  const out = new Map();
  for (const raw of Array.isArray(local) ? local : []) {
    const entry = cleanCustomCallout(raw);
    if (entry) out.set(entry.id, entry);
  }
  for (const raw of Array.isArray(remote) ? remote : []) {
    const entry = cleanCustomCallout(raw);
    if (!entry) continue;
    const mine = out.get(entry.id);
    if (!mine || entry.updatedAt > mine.updatedAt) out.set(entry.id, entry);
  }
  return [...out.values()];
}

// Whether two lists say the same thing (for "is there anything to write?").
export function sameCalloutTypes(a, b) {
  const key = (list) => JSON.stringify(mergeCalloutTypes(list, []).sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0)));
  return key(a) === key(b);
}

// The spec a type is drawn with: a built-in's, or a custom one's.
function calloutSpec(type) {
  return CALLOUT_TYPES[type] || customCalloutType(type) || CALLOUT_TYPES.note;
}

// The canonical type a written one is drawn as: "WARN" is not a type, so it is a
// note; "Caution" is a warning; "Recipe" is the reader's own recipe callout.
export function calloutKind(type) {
  const key = String(type || "").toLowerCase();
  if (CALLOUT_TYPES[key]) return key;
  if (CALLOUT_ALIASES[key]) return CALLOUT_ALIASES[key];
  if (customCalloutType(key)) return key;
  return "note";
}

// "My-custom_type" → "My custom type": the title an unknown type gets.
function titleFromType(type) {
  const words = String(type || "").replace(/[-_]+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : "Note";
}

// The first line of a quote (without its `>`) → what it says about the callout,
// or null when it is an ordinary quote.
//
//   { type: "warning", written: "caution", fold: "" | "+" | "-",
//     title: "Mind the gap", titleGiven: true, icon, color }
//
// `title` is the default label when none was written; titleGiven says which.
export function parseCalloutMarker(line) {
  const match = new RegExp(CALLOUT_MARKER_SOURCE).exec(String(line ?? ""));
  if (!match) return null;
  const written = match[1];
  const type = calloutKind(written);
  const known = Boolean(isBuiltInCalloutName(written) || customCalloutType(written));
  const given = (match[3] || "").trim();
  const spec = calloutSpec(type);
  return {
    type,
    written,
    fold: match[2] || "",
    title: given || (known ? spec.label : titleFromType(written)),
    titleGiven: Boolean(given),
    icon: spec.icon,
    color: [...spec.color],
    custom: Boolean(customCalloutType(type))
  };
}

// The Markdown for a new callout, as the / menu writes it. `body` lines are
// quoted one by one; an empty body still gets one quoted line to type on.
export function calloutMarkdown(type, { title = "", fold = "", body = "" } = {}) {
  const head = `> [!${type}]${fold}${title ? ` ${title}` : ""}`;
  const lines = String(body).split("\n");
  return [head, ...lines.map((line) => (line ? `> ${line}` : ">"))].join("\n").replace(/\n>$/, "\n> ");
}
