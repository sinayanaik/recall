// The / menu's commands, and everything about them that is not the DOM: when
// a "/" opens the menu, what was typed after it, which commands that finds, and
// the text each one writes. Pure, so tools/slash-commands-check.mjs can run it
// in Node. The popup is src/notes/slash-menu.js.
//
// ── What it does that Notion's does not ───────────────────────────────────
//
//   • It searches the way the [[ picker does (src/notes/link-fuzzy.js), on the
//     command's name AND its other names: /h2, /warn, /tbl, /todo all land.
//   • It takes arguments: /table 3x4, /code python, /callout tip Remember,
//     /h2 Introduction, /date +3.
//   • Typed after text, a block command turns that line into the block:
//     "Groceries /todo" becomes "- [ ] Groceries", and whatever heading, quote
//     or list marker the line had is replaced rather than stacked.
//   • Each row shows the Markdown it writes, so the menu teaches the syntax it
//     saves you typing.
//   • What you used last comes first.
//   • The caret lands where you type next, with a placeholder selected.
//
// ── The edit a command makes ──────────────────────────────────────────────
//
// runSlashCommand returns the whole new text and the selection to leave:
//   { value, selStart, selEnd }                  — a plain edit, or
//   { value, selStart, selEnd, action: "…" }     — an edit (the "/…" taken
//                                                  out) and then something the
//                                                  DOM side does: "image",
//                                                  "drawing", "callout-new",
//                                                  "mermaid-new".
// Inside the text a command writes, CARET marks where the caret goes, or
// SELECT_START…SELECT_END a placeholder to select.

import { CALLOUT_ALIASES, CALLOUT_MENU_ORDER, CALLOUT_TYPES, calloutIdFromLabel, calloutKind, customCalloutType } from "../render/callout-types.js?v=__BUILD__";
import { fuzzyMatch } from "./link-fuzzy.js?v=__BUILD__";

export const CARET = "\u0000";
export const SELECT_START = "\u0001";
export const SELECT_END = "\u0002";

// The longest a query may grow before a "/" is treated as just a slash.
export const SLASH_QUERY_MAX = 48;

// How many rows a typed query shows; with nothing typed, every command shows.
export const SLASH_RESULT_LIMIT = 12;

// How many recently used commands lead the list when nothing is typed.
export const SLASH_RECENT_LIMIT = 5;

export const SLASH_GROUPS = ["Recent", "Text", "Format", "Lists", "Callouts", "Insert", "Dates", "Style the line", "Line"];

// ── When "/" opens the menu ───────────────────────────────────────────────
//
// At the start of a line (after any indent) or after a space, and only while
// the caret is still in what was typed after it: "and/or", "1/2" and
// "https://" never open it. A query may hold spaces, for arguments, but not two
// in a row, and not one straight after the "/" — "/ " is just a slash.
// `isInCode(offset)` says whether an offset is inside code, where "/" is code.
//
// Returns { start, caret, query, lineStart, lineEnd } or null. `start` is
// where the "/" is.
export function slashContext(value, caret, isInCode = null) {
  const text = String(value ?? "");
  if (!Number.isFinite(caret) || caret < 1 || caret > text.length) return null;
  const lineStart = text.lastIndexOf("\n", caret - 1) + 1;
  const before = text.slice(lineStart, caret);
  // The nearest "/" that could open the menu: one at the start of the line or
  // after a space. Others on the way ("/url https://…") are the query's own.
  let slash = before.length;
  for (;;) {
    slash = before.lastIndexOf("/", slash - 1);
    if (slash === -1 || before.length - slash - 1 > SLASH_QUERY_MAX) return null;
    if (slash === 0 || /\s/.test(before[slash - 1])) break;
  }
  const query = before.slice(slash + 1);
  if (/^\s/.test(query) || /\s\s/.test(query)) return null;
  const ahead = before.slice(0, slash);
  // Inside `inline code` on this line: an odd count of backticks before it.
  if (((ahead.match(/`/g) || []).length % 2) === 1) return null;
  const start = lineStart + slash;
  if (typeof isInCode === "function" && isInCode(start)) return null;
  let lineEnd = text.indexOf("\n", caret);
  if (lineEnd === -1) lineEnd = text.length;
  return { start, caret, query, lineStart, lineEnd };
}

// "table 3x4" → { head: "table", rest: "3x4" }.
export function parseSlashArgs(query) {
  const text = String(query || "").replace(/^\s+/, "");
  const space = text.search(/\s/);
  if (space === -1) return { head: text, rest: "" };
  return { head: text.slice(0, space), rest: text.slice(space + 1).trim() };
}

// ── Lines ─────────────────────────────────────────────────────────────────

// What a line's block prefix is: indent, then any of heading, quote(s),
// list marker, task box. Returned as [prefix, content].
export const SLASH_LINE_PREFIX_RE = /^([ \t]*)((?:>[ \t]?)*)((?:#{1,6}[ \t]+)|(?:(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?))?/;

export function splitLinePrefix(line) {
  const match = SLASH_LINE_PREFIX_RE.exec(String(line ?? ""));
  const prefix = match ? match[0] : "";
  return { indent: match?.[1] || "", quote: match?.[2] || "", marker: match?.[3] || "", content: String(line ?? "").slice(prefix.length) };
}

// The line with its block prefix swapped for `prefix` — the indent is kept, so
// turning an indented bullet into a to-do keeps it where it sits in the list.
export function setLinePrefix(line, prefix) {
  const { indent, content } = splitLinePrefix(line);
  return `${indent}${prefix}${content}`;
}

function slashLineBounds(text, offset) {
  const start = offset > 0 ? text.lastIndexOf("\n", offset - 1) + 1 : 0;
  let end = text.indexOf("\n", offset);
  if (end === -1) end = text.length;
  return { start, end };
}

// The line the caret is on moved up or down one. Returns { value, caret } or
// null at the edge (the first line cannot go up).
export function moveLine(value, caret, direction) {
  const text = String(value ?? "");
  const { start, end } = slashLineBounds(text, caret);
  const line = text.slice(start, end);
  const column = caret - start;
  if (direction < 0) {
    if (start === 0) return null;
    const prevStart = text.lastIndexOf("\n", start - 2) + 1;
    const prev = text.slice(prevStart, start - 1);
    const next = `${text.slice(0, prevStart)}${line}\n${prev}${text.slice(end)}`;
    return { value: next, caret: prevStart + column };
  }
  if (end >= text.length) return null;
  let nextEnd = text.indexOf("\n", end + 1);
  if (nextEnd === -1) nextEnd = text.length;
  const following = text.slice(end + 1, nextEnd);
  const next = `${text.slice(0, start)}${following}\n${line}${text.slice(nextEnd)}`;
  return { value: next, caret: start + following.length + 1 + column };
}

export function duplicateLine(value, caret) {
  const text = String(value ?? "");
  const { start, end } = slashLineBounds(text, caret);
  const line = text.slice(start, end);
  return { value: `${text.slice(0, end)}\n${line}${text.slice(end)}`, caret: caret + line.length + 1 };
}

export function deleteLine(value, caret) {
  const text = String(value ?? "");
  const { start, end } = slashLineBounds(text, caret);
  if (end < text.length) return { value: text.slice(0, start) + text.slice(end + 1), caret: start };
  const from = start > 0 ? start - 1 : start;
  return { value: text.slice(0, from) + text.slice(end), caret: from === start ? start : text.lastIndexOf("\n", from - 1) + 1 };
}

// ── What commands write ───────────────────────────────────────────────────

// rows × columns of body, under a header row. "3x4" = 3 rows, 4 columns.
export const TABLE_DEFAULT = { rows: 2, cols: 3 };
export const TABLE_MAX = 30;

export function parseTableSize(text) {
  const match = /^(\d{1,2})\s*[x×*,]\s*(\d{1,2})$/i.exec(String(text || "").trim());
  if (!match) return null;
  const rows = Math.min(TABLE_MAX, Math.max(1, Number(match[1])));
  const cols = Math.min(TABLE_MAX, Math.max(1, Number(match[2])));
  return { rows, cols };
}

export function tableMarkdown(rows = TABLE_DEFAULT.rows, cols = TABLE_DEFAULT.cols) {
  const row = (cells) => `| ${cells.join(" | ")} |`;
  const head = Array.from({ length: cols }, (_, i) => (i === 0 ? `${SELECT_START}Column 1${SELECT_END}` : `Column ${i + 1}`));
  const rule = Array.from({ length: cols }, () => "---");
  const empty = `|${"  |".repeat(cols)}`;
  return [row(head), row(rule), ...Array.from({ length: rows }, () => empty)].join("\n");
}

// ── A Mermaid diagram, built from a kind and a count ──────────────────────
//
// "/mermaid" opens a small form (src/notes/mermaid-builder.js) that asks which
// kind of diagram and how many boxes, then writes that many separate boxes
// with stand-in names A, B, C … — not connected, for the reader to join. "/mermaid seq 5" or "/mermaid
// flow lr 4" fill the form in. Everything here is text in, text out.
export const MERMAID_KINDS = [
  { id: "flowchart", label: "Flowchart", one: "box", many: "boxes", aliases: ["flowchart", "flow", "graph", "chart", "fc"] },
  { id: "sequence", label: "Sequence", one: "participant", many: "participants", aliases: ["sequence", "seq", "sequencediagram"] },
  { id: "class", label: "Class", one: "class", many: "classes", aliases: ["class", "classes", "classdiagram", "uml"] },
  { id: "state", label: "State", one: "state", many: "states", aliases: ["state", "states", "statediagram"] }
];
export const MERMAID_DIRECTIONS = [
  { id: "TD", label: "Top to bottom", aliases: ["td", "tb", "down", "vertical"] },
  { id: "LR", label: "Left to right", aliases: ["lr", "right", "horizontal"] }
];
export const MERMAID_COUNT_MIN = 1;
export const MERMAID_COUNT_MAX = 26;
export const MERMAID_DEFAULT = { kind: "flowchart", count: 3, direction: "TD" };

export function clampMermaidCount(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return MERMAID_DEFAULT.count;
  return Math.min(MERMAID_COUNT_MAX, Math.max(MERMAID_COUNT_MIN, n));
}

// A, B, … Z, then AA, AB, … — the stand-in names.
export function mermaidIds(count) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    let n = i;
    let id = "";
    do {
      id = String.fromCharCode(65 + (n % 26)) + id;
      n = Math.floor(n / 26) - 1;
    } while (n >= 0);
    out.push(id);
  }
  return out;
}

export function mermaidKind(id) {
  return MERMAID_KINDS.find((kind) => kind.id === id) || MERMAID_KINDS[0];
}

// "seq 5", "flow lr 4", "5 class" → whichever of the three were given.
export function parseMermaidArgs(rest) {
  const found = { kind: null, count: null, direction: null };
  for (const word of String(rest || "").toLowerCase().split(/[\s,]+/).filter(Boolean)) {
    if (/^\d{1,3}$/.test(word)) { found.count = clampMermaidCount(word); continue; }
    const kind = MERMAID_KINDS.find((k) => k.aliases.includes(word));
    if (kind) { found.kind = kind.id; continue; }
    const direction = MERMAID_DIRECTIONS.find((d) => d.aliases.includes(word));
    if (direction) found.direction = direction.id;
  }
  return found;
}

export function describeMermaidArgs(rest) {
  const found = parseMermaidArgs(rest);
  if (!found.kind && !found.count && !found.direction) return "";
  const kind = mermaidKind(found.kind || MERMAID_DEFAULT.kind);
  const count = found.count || MERMAID_DEFAULT.count;
  return `${kind.label} · ${count} ${count === 1 ? kind.one : kind.many}`;
}

// The diagram's lines, inside the fence: one box per stand-in name, each on a
// line of its own and joined to nothing — the reader draws the connections.
// `marks` puts the caret at the end of the last box, where Enter starts the
// first connection; off for the form's preview, which draws it.
export function mermaidBody({ kind = MERMAID_DEFAULT.kind, count = MERMAID_DEFAULT.count, direction = MERMAID_DEFAULT.direction } = {}, { marks = true } = {}) {
  const ids = mermaidIds(clampMermaidCount(count));
  let header;
  let box;
  switch (mermaidKind(kind).id) {
    case "sequence":
      header = "sequenceDiagram";
      box = (id) => `participant ${id}`;
      break;
    case "class":
      header = "classDiagram";
      box = (id) => `class ${id}`;
      break;
    case "state":
      header = "stateDiagram-v2";
      box = (id) => id;
      break;
    default:
      header = `flowchart ${MERMAID_DIRECTIONS.some((d) => d.id === direction) ? direction : MERMAID_DEFAULT.direction}`;
      box = (id) => `${id}[${id}]`;
  }
  return [header, ...ids.map((id) => `  ${box(id)}`)].join("\n") + (marks ? CARET : "");
}

export function mermaidMarkdown(options = {}, flags = {}) {
  return `\`\`\`mermaid\n${mermaidBody(options, flags)}\n\`\`\``;
}

const padTwoDigits = (n) => String(n).padStart(2, "0");
export function isoDate(date) {
  return `${date.getFullYear()}-${padTwoDigits(date.getMonth() + 1)}-${padTwoDigits(date.getDate())}`;
}
export function clockTime(date) {
  return `${padTwoDigits(date.getHours())}:${padTwoDigits(date.getMinutes())}`;
}

// "+3", "-2", "3", "" → days from today; null when it is not a number of days.
export function parseDayOffset(text) {
  const t = String(text || "").trim().replace(/\s*d(ays?)?$/i, "");
  if (!t) return 0;
  const match = /^([+-]?)(\d{1,4})$/.exec(t);
  if (!match) return null;
  return (match[1] === "-" ? -1 : 1) * Number(match[2]);
}

export function addDays(date, days) {
  const next = new Date(date.getTime());
  next.setDate(next.getDate() + days);
  return next;
}

// Code fences the / menu knows a name for; anything else typed is used as is.
export const CODE_LANGUAGE_NAMES = {
  js: "javascript", ts: "typescript", py: "python", sh: "bash", shell: "bash", rb: "ruby", "c++": "cpp", cs: "csharp", yml: "yaml", md: "markdown", tex: "latex", kt: "kotlin", rs: "rust"
};

// ── The catalog ───────────────────────────────────────────────────────────
//
// kind:
//   "block"   — turns the line into a block (heading, quote, list…). With
//               nothing else on the line, `rest` becomes its text.
//   "lines"   — puts a multi-line block on lines of its own (table, fence).
//   "inline"  — writes text where the "/" was.
//   "line"    — acts on the whole line (move, duplicate, delete).
//   "style"   — colours, highlights or clears: the line's text, the words
//               typed after it, or (on an empty line) an empty pair to type
//               into. The transform is the formatting buttons' own, handed in
//               as env.styleFormat (see runSlashCommand).
//   "action"  — the DOM side takes over (image, drawing, a form).
function slashBlockPrefix(prefix) {
  return { kind: "block", prefix: () => prefix };
}

function slashHeadingCommands() {
  return [1, 2, 3, 4, 5, 6].map((level) => ({
    id: `h${level}`,
    group: "Text",
    title: `Heading ${level}`,
    aliases: [`h${level}`, "#".repeat(level), level === 1 ? "title" : `heading${level}`, "heading"],
    hint: `${"#".repeat(level)} `,
    icon: `H${level}`,
    takesArgs: true,
    ...slashBlockPrefix(`${"#".repeat(level)} `)
  }));
}

function slashCalloutCommands() {
  const aliasesOf = (type) => Object.entries(CALLOUT_ALIASES).filter(([, to]) => to === type).map(([from]) => from);
  return CALLOUT_MENU_ORDER.map((type) => ({
    id: `callout-${type}`,
    group: "Callouts",
    title: `${CALLOUT_TYPES[type].label} callout`,
    aliases: [type, ...aliasesOf(type)],
    hint: `> [!${type}]`,
    icon: CALLOUT_TYPES[type].icon,
    takesArgs: true,
    kind: "callout",
    callout: type
  }));
}

// The reader's own callouts (src/render/callout-types.js, customCalloutTypes),
// after the built-in ones, then the row that makes another. `custom: true` is
// what gives a row its ✎ (src/notes/slash-menu.js).
const rgbCss = (rgb) => `rgb(${rgb.join(", ")})`;

function slashCustomCalloutCommands(customCallouts) {
  return customCallouts.map((entry) => ({
    id: `callout-custom-${entry.id}`,
    group: "Callouts",
    title: `${entry.label} callout`,
    aliases: [entry.id, entry.label.toLowerCase(), "custom", "my callout"],
    hint: `> [!${entry.id}]`,
    icon: entry.icon,
    swatch: rgbCss(entry.color),
    takesArgs: true,
    kind: "callout",
    callout: entry.id,
    custom: true
  }));
}

// Format: the empty pair of markers with the caret between them — "/bold"
// writes "****" and you type inside it. Words after it are wrapped instead:
// "/bold Hello" writes "**Hello**" and the caret goes after it.
function slashWrapCommand(id, title, open, close, aliases, icon) {
  return {
    id, group: "Format", title, aliases, hint: `${open}${close}`, icon, takesArgs: true, kind: "inline",
    text: (rest) => (rest ? `${open}${rest}${close}${CARET}` : `${open}${CARET}${close}`)
  };
}

function slashFormatCommands() {
  return [
    slashWrapCommand("bold", "Bold", "**", "**", ["b", "strong", "bold"], "B"),
    slashWrapCommand("italic", "Italic", "*", "*", ["i", "em", "emphasis", "italics"], "I"),
    slashWrapCommand("underline", "Underline", "<u>", "</u>", ["u", "underline"], "U̲"),
    slashWrapCommand("strike", "Strikethrough", "~~", "~~", ["s", "strike", "cross out", "strikeout"], "S̶"),
    slashWrapCommand("inline-code", "Inline code", "`", "`", ["mono", "backtick", "`"], "`"),
    slashWrapCommand("mark", "Highlight", "<mark>", "</mark>", ["hl", "mark", "marker"], "▌"),
    slashWrapCommand("sup", "Superscript", "<sup>", "</sup>", ["sup", "superscript", "power", "^"], "x²"),
    slashWrapCommand("sub", "Subscript", "<sub>", "</sub>", ["sub", "subscript", "index", "_"], "x₂"),
    // The line's text, as the "Clear formatting" button would leave it.
    { id: "clear-format", group: "Format", title: "Clear formatting", aliases: ["clear", "plain text", "unformat", "remove formatting"],
      hint: "the line", icon: "⌫", kind: "style", style: { action: "clear-all" } }
  ];
}

export const NEW_CALLOUT_COMMAND_ID = "callout-new";

function slashNewCalloutCommand() {
  return {
    id: NEW_CALLOUT_COMMAND_ID,
    group: "Callouts",
    title: "New callout…",
    aliases: ["new callout", "custom callout", "make callout", "create callout", "my callout", "custom"],
    hint: "your own",
    icon: "＋",
    takesArgs: true,
    kind: "action",
    action: "callout-new",
    describe: (rest) => { const { label } = newCalloutSeed(rest); return label ? `“${label}”` : ""; }
  };
}

// "/red Hello": the words that will be coloured.
function describeStyleArgs(rest) {
  return rest ? `“${rest}”` : "";
}

export function buildSlashCatalog({ textColors = [], highlightColors = [], customCallouts = [] } = {}) {
  const commands = [
    { id: "text", group: "Text", title: "Text", aliases: ["paragraph", "plain", "normal", "p"], hint: "plain", icon: "¶", takesArgs: true, ...slashBlockPrefix("") },
    ...slashHeadingCommands(),
    { id: "quote", group: "Text", title: "Quote", aliases: ["blockquote", ">"], hint: "> ", icon: "❝", takesArgs: true, ...slashBlockPrefix("> ") },
    { id: "divider", group: "Text", title: "Divider", aliases: ["hr", "rule", "line", "separator", "---"], hint: "---", icon: "—", kind: "lines", body: () => "---" },

    ...slashFormatCommands(),

    { id: "bullet", group: "Lists", title: "Bulleted list", aliases: ["bullet", "ul", "list", "-"], hint: "- ", icon: "•", takesArgs: true, ...slashBlockPrefix("- ") },
    { id: "numbered", group: "Lists", title: "Numbered list", aliases: ["numbered", "ol", "number", "1."], hint: "1. ", icon: "1.", takesArgs: true, ...slashBlockPrefix("1. ") },
    { id: "todo", group: "Lists", title: "To-do", aliases: ["task", "checkbox", "check", "todo", "[]"], hint: "- [ ] ", icon: "☐", takesArgs: true, ...slashBlockPrefix("- [ ] ") },

    { id: "callout", group: "Callouts", title: "Callout", aliases: ["admonition", "ad", "box", "aside"], hint: "> [!note]", icon: "✎", takesArgs: true, kind: "callout", callout: "" },
    { id: "callout-fold", group: "Callouts", title: "Foldable callout", aliases: ["fold", "collapse", "toggle", "details", "spoiler"], hint: "> [!note]-", icon: "▸", takesArgs: true, kind: "callout", callout: "", fold: "-" },
    ...slashCustomCalloutCommands(customCallouts),
    ...slashCalloutCommands(),
    slashNewCalloutCommand(),

    { id: "table", group: "Insert", title: "Table", aliases: ["grid", "tbl"], hint: "| a | b |", icon: "▦", takesArgs: true, kind: "lines",
      body: (rest) => { const size = parseTableSize(rest) || TABLE_DEFAULT; return tableMarkdown(size.rows, size.cols); },
      describe: (rest) => { const size = parseTableSize(rest); return size ? `${size.rows} row${size.rows === 1 ? "" : "s"} × ${size.cols} column${size.cols === 1 ? "" : "s"}` : ""; } },
    { id: "image", group: "Insert", title: "Image", aliases: ["picture", "photo", "img"], hint: "![](…)", icon: "🖼", kind: "action", action: "image" },
    { id: "drawing", group: "Insert", title: "Drawing", aliases: ["sketch", "ink", "draw", "pen"], hint: "draw", icon: "✎", kind: "action", action: "drawing" },
    { id: "note-link", group: "Insert", title: "Link to a file", aliases: ["link", "[[", "wiki", "note", "file"], hint: "[[ ]]", icon: "⇢", kind: "inline", text: () => "[[" },
    { id: "web-link", group: "Insert", title: "Web link", aliases: ["url", "href", "hyperlink"], hint: "[text](url)", icon: "🔗", kind: "inline", takesArgs: true,
      text: (rest) => (/^https?:\/\//i.test(rest) ? `[${SELECT_START}link text${SELECT_END}](${rest})` : `[${rest || `${SELECT_START}link text${SELECT_END}`}](${rest ? CARET : ""}https://)`) },
    { id: "code", group: "Insert", title: "Code block", aliases: ["code", "fence", "snippet", "```", "pre"], hint: "```", icon: "{}", takesArgs: true, kind: "lines",
      body: (rest) => { const lang = String(rest || "").trim().split(/\s+/)[0].toLowerCase(); return `\`\`\`${CODE_LANGUAGE_NAMES[lang] || lang}\n${CARET}\n\`\`\``; },
      describe: (rest) => (rest ? String(rest).trim().split(/\s+/)[0] : "") },
    { id: "math-block", group: "Insert", title: "Maths block", aliases: ["math", "equation", "latex", "tex", "$$", "formula"], hint: "$$", icon: "∑", kind: "lines", body: () => `$$\n${CARET}\n$$` },
    { id: "math-inline", group: "Insert", title: "Inline maths", aliases: ["math", "inline math", "$"], hint: "$x$", icon: "𝑥", kind: "inline", text: () => `$${SELECT_START}x${SELECT_END}$` },
    { id: "mermaid", group: "Insert", title: "Mermaid diagram…", aliases: ["diagram", "flowchart", "chart", "graph", "sequence", "class diagram", "state diagram"], hint: "```mermaid", icon: "⇄",
      takesArgs: true, kind: "action", action: "mermaid-new", describe: describeMermaidArgs },
    { id: "nomnoml", group: "Insert", title: "nomnoml diagram", aliases: ["diagram", "uml", "boxes"], hint: "```nomnoml", icon: "▭", kind: "lines",
      body: () => `\`\`\`nomnoml\n${SELECT_START}[Start] -> [End]${SELECT_END}\n\`\`\`` },
    { id: "cloze", group: "Insert", title: "Cloze", aliases: ["blank", "hide", "{{", "fill"], hint: "{{ }}", icon: "▢", kind: "inline", takesArgs: true,
      text: (rest) => (rest ? `{{${rest}}}${CARET}` : `{{${SELECT_START}answer${SELECT_END}}}`) },
    { id: "kbd", group: "Insert", title: "Keyboard key", aliases: ["key", "shortcut", "kbd"], hint: "<kbd>", icon: "⌨", kind: "inline", takesArgs: true,
      text: (rest) => (rest ? `<kbd>${rest}</kbd>${CARET}` : `<kbd>${SELECT_START}Ctrl${SELECT_END}</kbd>`) },

    { id: "today", group: "Dates", title: "Today", aliases: ["date", "now date", "day"], hint: "YYYY-MM-DD", icon: "📅", kind: "inline", takesArgs: true,
      text: (rest, ctx) => { const days = parseDayOffset(rest); return isoDate(addDays(ctx.now, days ?? 0)); },
      describe: (rest) => { const days = parseDayOffset(rest); return days ? `${days > 0 ? "+" : ""}${days} day${Math.abs(days) === 1 ? "" : "s"}` : ""; } },
    { id: "now", group: "Dates", title: "Now", aliases: ["time", "clock"], hint: "HH:MM", icon: "🕒", kind: "inline", text: (rest, ctx) => clockTime(ctx.now) },
    { id: "datetime", group: "Dates", title: "Date and time", aliases: ["timestamp", "datetime", "stamp"], hint: "date time", icon: "🗓", kind: "inline", text: (rest, ctx) => `${isoDate(ctx.now)} ${clockTime(ctx.now)}` },
    { id: "tomorrow", group: "Dates", title: "Tomorrow", aliases: ["next day"], hint: "+1 day", icon: "→", kind: "inline", text: (rest, ctx) => isoDate(addDays(ctx.now, 1)) },
    { id: "yesterday", group: "Dates", title: "Yesterday", aliases: ["previous day"], hint: "-1 day", icon: "←", kind: "inline", text: (rest, ctx) => isoDate(addDays(ctx.now, -1)) },

    ...textColors.map((colour) => ({
      id: `colour-${colour.name.toLowerCase()}`, group: "Style the line", title: `Colour: ${colour.name}`,
      aliases: [colour.name.toLowerCase(), "colour", "color", "text colour"], hint: "colour", icon: "A", swatch: colour.value,
      takesArgs: true, kind: "style", style: { color: colour.value }, describe: describeStyleArgs
    })),
    ...highlightColors.map((colour) => ({
      id: `highlight-${colour.value}`, group: "Style the line", title: `Highlight: ${colour.name}`,
      aliases: [colour.value, "highlight", "mark", "highlighter"], hint: "<mark>", icon: "▌", swatch: colour.swatch,
      takesArgs: true, kind: "style", style: { highlight: colour.value }, describe: describeStyleArgs
    })),

    { id: "line-duplicate", group: "Line", title: "Duplicate line", aliases: ["duplicate", "copy line", "dup"], hint: "", icon: "⧉", kind: "line", run: duplicateLine },
    { id: "line-up", group: "Line", title: "Move line up", aliases: ["up", "move up"], hint: "", icon: "↑", kind: "line", run: (v, c) => moveLine(v, c, -1) },
    { id: "line-down", group: "Line", title: "Move line down", aliases: ["down", "move down"], hint: "", icon: "↓", kind: "line", run: (v, c) => moveLine(v, c, 1) },
    { id: "line-delete", group: "Line", title: "Delete line", aliases: ["delete", "remove line", "del"], hint: "", icon: "⌫", kind: "line", run: deleteLine }
  ];
  return commands;
}

// ── Finding commands ──────────────────────────────────────────────────────
//
// Matched on the first word typed (the rest is the command's arguments), but
// only commands that take arguments are offered once there is more than one
// word. Each command scores its best match over its title and other names; a
// hit at the start of the title or a name is worth more than one in the middle.
// Ties keep the catalog's order, which is the order the menu is drawn in.
export function rankSlashCommands(catalog, query, recentIds = []) {
  const { head, rest } = parseSlashArgs(query);
  const hasArgs = Boolean(rest) || /\s$/.test(String(query || ""));
  if (!head) {
    const recent = recentIds.map((id) => catalog.find((c) => c.id === id)).filter(Boolean).slice(0, SLASH_RECENT_LIMIT);
    return [
      ...recent.map((command) => ({ command, group: "Recent", ranges: [], rest: "" })),
      ...catalog.map((command) => ({ command, group: command.group, ranges: [], rest: "" }))
    ];
  }
  const scored = [];
  catalog.forEach((command, order) => {
    if (hasArgs && !command.takesArgs) return;
    let best = null;
    const titleHit = fuzzyMatch(head, command.title);
    // The command's own name, typed in full, beats another command's other
    // name: "/quote" is the Quote, not the Quote callout.
    if (titleHit) best = { score: titleHit.score + 5 + (command.title.toLowerCase() === head.toLowerCase() ? 450 : 0), ranges: titleHit.ranges };
    for (const alias of command.aliases || []) {
      const hit = fuzzyMatch(head, alias);
      if (!hit) continue;
      // An exact other name ("h2", "todo") is as good as it gets.
      const score = hit.score + (alias.toLowerCase() === head.toLowerCase() ? 400 : 0);
      if (!best || score > best.score) best = { score, ranges: [] };
    }
    if (!best) return;
    const recentBonus = recentIds.includes(command.id) ? 30 : 0;
    scored.push({ command, group: command.group, ranges: best.ranges, rest, score: best.score + recentBonus, order });
  });
  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  return scored.slice(0, SLASH_RESULT_LIMIT);
}

// A short note on what the arguments will do, for the row: "3 rows × 4 columns".
export function describeSlashArgs(command, rest) {
  if (!rest) return "";
  if (typeof command.describe === "function") return command.describe(rest) || "";
  if (command.kind === "callout") {
    const { type, title } = calloutArgs(command, rest);
    return [type !== command.callout && type ? calloutLabel(type) : "", title ? `“${title}”` : ""].filter(Boolean).join(" ");
  }
  if (command.kind === "block") return `“${rest}”`;
  return "";
}

function calloutLabel(type) {
  return CALLOUT_TYPES[type]?.label || customCalloutType(type)?.label || type;
}

// "/callout tip Remember this" → tip, "Remember this". A per-type command
// ("/warning Mind the gap") takes all of `rest` as the title. The reader's own
// callouts are found by name too: "/callout recipe Pasta".
export function calloutArgs(command, rest) {
  if (command.callout) return { type: command.callout, title: rest };
  const { head, rest: title } = parseSlashArgs(rest);
  const key = head.toLowerCase();
  if (key && (CALLOUT_TYPES[key] || CALLOUT_ALIASES[key] || customCalloutType(key))) return { type: calloutKind(key), title };
  return { type: "note", title: rest };
}

// What "New callout…" was given after it: "/new Recipe" or "/new callout
// Recipe" (only the first word picks the row, so "callout" arrives as an
// argument) → a name for the form to start from, and the id it would write.
export function newCalloutSeed(rest) {
  const label = String(rest || "").replace(/\s+/g, " ").trim().replace(/^callout(?:\s+|$)/i, "");
  return { label, id: calloutIdFromLabel(label) };
}

// ── Running one ───────────────────────────────────────────────────────────

// Text with CARET / SELECT markers → plain text and where the selection goes,
// relative to the text's start. No marker: the caret goes at the end.
export function placeMarkers(text) {
  let out = "";
  let selStart = -1;
  let selEnd = -1;
  for (const ch of text) {
    if (ch === CARET) { selStart = out.length; selEnd = out.length; continue; }
    if (ch === SELECT_START) { selStart = out.length; continue; }
    if (ch === SELECT_END) { selEnd = out.length; continue; }
    out += ch;
  }
  if (selStart === -1) selStart = out.length;
  if (selEnd === -1) selEnd = selStart;
  return { text: out, selStart, selEnd };
}

// Is the line before / after a given line blank (or the document's edge)?
function slashBlankAround(text, lineStart, lineEnd) {
  const prevEnd = lineStart - 1;
  const prevStart = prevEnd > 0 ? text.lastIndexOf("\n", prevEnd - 1) + 1 : 0;
  const before = lineStart === 0 || !text.slice(prevStart, prevEnd).trim();
  const nextStart = lineEnd + 1;
  let nextEnd = text.indexOf("\n", nextStart);
  if (nextEnd === -1) nextEnd = text.length;
  const after = lineEnd >= text.length || !text.slice(nextStart, nextEnd).trim();
  return { before, after };
}

// Replace text[from, to) with `insert` (which may hold markers) → the edit.
function slashSplice(text, from, to, insert, extra = {}) {
  const placed = placeMarkers(insert);
  return {
    value: text.slice(0, from) + placed.text + text.slice(to),
    selStart: from + placed.selStart,
    selEnd: from + placed.selEnd,
    ...extra
  };
}

// The edit `command` makes, typed as `query` at `ctx` (from slashContext).
// `env.now` is the clock (a Date), so dates can be checked.
// `env.styleFormat(style)` is the transform a style command applies — the
// formatting buttons' own (toolbarFormatFn), so a colour picked here comes out
// exactly as the swatch would write it. Without it a style command changes
// nothing but taking the "/…" out.
export function runSlashCommand(command, value, ctx, rest = "", env = {}) {
  const now = env.now instanceof Date ? env.now : new Date();
  const source = String(value ?? "");
  // The "/query" comes out first; everything below is measured in what is
  // left. A command that acts on the whole line takes the space typed before
  // the "/" with it: "Line /dup" duplicates "Line", not "Line ". A style keeps
  // it: "- /red" is an empty bullet, and "Say /red Hello" a space before Hello.
  let from = ctx.start;
  if (command.kind === "line" || command.kind === "action" || command.kind === "lines") {
    while (from > ctx.lineStart && /[ \t]/.test(source[from - 1])) from -= 1;
  }
  const text = source.slice(0, from) + source.slice(ctx.caret);
  const at = from;
  const lineStart = ctx.lineStart;
  const lineEnd = ctx.lineEnd - (ctx.caret - from);
  const line = text.slice(lineStart, lineEnd);
  const lineHasText = Boolean(line.trim());

  switch (command.kind) {
    case "block": {
      const prefix = command.prefix();
      const parts = splitLinePrefix(line);
      // On an empty line the arguments are the block's text: "/h2 Introduction".
      const content = lineHasText ? parts.content.replace(/\s+$/, "") : rest;
      // A quote stays a quote ("> Groceries /todo" is a to-do in the quote),
      // except where the block IS a quote or plain text.
      const keepQuote = command.id !== "text" && !prefix.startsWith(">");
      const next = `${parts.indent}${keepQuote ? parts.quote : ""}${prefix}${content}`;
      // The caret goes where it was in the line's text, or at its end.
      const contentAt = lineHasText ? Math.min(content.length, Math.max(0, at - lineStart - (line.length - parts.content.length))) : content.length;
      const caret = lineStart + next.length - content.length + contentAt;
      return { value: text.slice(0, lineStart) + next + text.slice(lineEnd), selStart: caret, selEnd: caret };
    }
    case "callout": {
      const { type, title } = calloutArgs(command, lineHasText ? "" : rest);
      const fold = command.fold || "";
      const head = `> [!${type || "note"}]${fold}${title ? ` ${title}` : ""}`;
      const parts = splitLinePrefix(line);
      const body = lineHasText ? `> ${parts.content.replace(/\s+$/, "")}${CARET}` : `> ${CARET}`;
      // The line's text, if it had any, becomes the callout's first line.
      return slashSpliceLines(text, lineStart, lineEnd, `${head}\n${body}`, true);
    }
    case "lines": {
      const block = command.body(rest, { now });
      if (!lineHasText) return slashSpliceLines(text, lineStart, lineEnd, block, true);
      // After the line, which keeps its text.
      return slashSpliceLines(text, lineEnd, lineEnd, block, false, true);
    }
    case "inline":
      return slashSplice(text, at, at, command.text(rest, { now }));
    case "line": {
      const moved = command.run(text, at);
      if (!moved) return { value: text, selStart: at, selEnd: at };
      return { value: moved.value, selStart: moved.caret, selEnd: moved.caret };
    }
    case "style":
      return slashStyle(command, text, at, lineStart, lineEnd, rest, env);
    case "action":
      return { value: text, selStart: at, selEnd: at, action: command.action, lineStart, lineEnd };
    default:
      return { value: text, selStart: at, selEnd: at };
  }
}

// What a formatting transform returns — the new text for [s, e), or
// { text, rangeStart, rangeEnd } when it reached past the selection to take
// markers next to it — made into the edit. Returns the new value and where the
// written text sits in it, or null when the transform declined.
export function applyFormatResult(value, s, e, formatFn) {
  const result = formatFn(value, s, e);
  if (result == null) return null;
  const isRange = typeof result === "object";
  const text = isRange ? result.text : String(result);
  const rangeStart = isRange ? result.rangeStart : s;
  const rangeEnd = isRange ? result.rangeEnd : e;
  return { value: value.slice(0, rangeStart) + text + value.slice(rangeEnd), start: rangeStart, end: rangeStart + text.length };
}

// Inside the colour or highlight a format wrote: just before its closing tag,
// so what is typed next carries on in it.
function insideClosingTag(value, end) {
  const close = /<\/(?:span|mark)\s*>$/i.exec(value.slice(Math.max(0, end - 12), end));
  return close ? end - close[0].length : end;
}

// A placeholder for an empty line: the transform wraps it, then it comes out
// and the caret goes where it was.
const STYLE_HOLE = "\u0003";

function slashStyle(command, text, at, lineStart, lineEnd, rest, env) {
  const unchanged = { value: text, selStart: at, selEnd: at };
  const formatFn = typeof env.styleFormat === "function" ? env.styleFormat(command.style || {}) : null;
  if (!formatFn) return unchanged;
  const clearing = command.style?.action === "clear-all";

  // "/red Hello": the words, written where the "/" was, and coloured.
  if (rest && !clearing) {
    const withWords = text.slice(0, at) + rest + text.slice(at);
    const done = applyFormatResult(withWords, at, at + rest.length, formatFn);
    if (!done) return unchanged;
    return { value: done.value, selStart: done.end, selEnd: done.end };
  }

  const line = text.slice(lineStart, lineEnd);
  const parts = splitLinePrefix(line);
  const contentStart = lineStart + line.length - parts.content.length;
  // The line's text, not its "## " or "- ", and not the spaces at its end.
  const contentEnd = lineStart + line.replace(/\s+$/, "").length;

  if (contentEnd > contentStart) {
    // The space that was typed before the "/" goes, as it would for a block.
    const trimmed = text.slice(0, contentEnd) + text.slice(lineEnd);
    const done = applyFormatResult(trimmed, contentStart, contentEnd, formatFn);
    if (!done) return unchanged;
    // Nothing left selected: the next key would type over the whole line.
    const caret = clearing ? done.end : insideClosingTag(done.value, done.end);
    return { value: done.value, selStart: caret, selEnd: caret };
  }

  // An empty line: an empty pair, the caret between, as /bold writes "****".
  if (clearing) return unchanged;
  const holed = text.slice(0, at) + STYLE_HOLE + text.slice(at);
  const done = applyFormatResult(holed, at, at + 1, formatFn);
  const hole = done ? done.value.indexOf(STYLE_HOLE) : -1;
  if (hole === -1) return unchanged;
  return { value: done.value.slice(0, hole) + done.value.slice(hole + 1), selStart: hole, selEnd: hole };
}

// Put a multi-line block where [from, to) is, with blank lines around it where
// Markdown needs them: "---" under a paragraph would make it a heading, and a
// table or fence run into the text above reads as part of it.
function slashSpliceLines(text, from, to, block, replacingLine, afterLine = false) {
  const lineStart = afterLine ? text.lastIndexOf("\n", from - 1) + 1 : from;
  const lineEnd = afterLine ? from : to;
  const { before, after } = slashBlankAround(text, lineStart, lineEnd);
  let lead = "";
  let tail = "";
  if (afterLine) {
    lead = "\n\n";
    tail = after ? "" : "\n";
  } else if (replacingLine) {
    lead = before ? "" : "\n";
    tail = after ? "" : "\n";
  }
  return slashSplice(text, from, to, `${lead}${block}${tail}`);
}
