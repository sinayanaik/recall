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

// The canonical type a written one is drawn as: "WARN" is not a type, so it is a
// note; "Caution" is a warning.
export function calloutKind(type) {
  const key = String(type || "").toLowerCase();
  if (CALLOUT_TYPES[key]) return key;
  if (CALLOUT_ALIASES[key]) return CALLOUT_ALIASES[key];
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
  const known = Boolean(CALLOUT_TYPES[written.toLowerCase()] || CALLOUT_ALIASES[written.toLowerCase()]);
  const given = (match[3] || "").trim();
  const spec = CALLOUT_TYPES[type];
  return {
    type,
    written,
    fold: match[2] || "",
    title: given || (known ? spec.label : titleFromType(written)),
    titleGiven: Boolean(given),
    icon: spec.icon,
    color: spec.color
  };
}

// The Markdown for a new callout, as the / menu writes it. `body` lines are
// quoted one by one; an empty body still gets one quoted line to type on.
export function calloutMarkdown(type, { title = "", fold = "", body = "" } = {}) {
  const head = `> [!${type}]${fold}${title ? ` ${title}` : ""}`;
  const lines = String(body).split("\n");
  return [head, ...lines.map((line) => (line ? `> ${line}` : ">"))].join("\n").replace(/\n>$/, "\n> ");
}
