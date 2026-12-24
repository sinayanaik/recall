// ── Linking from the Map, written into the Notes ──────────────────────────
//
// A line drawn on the Map (src/notes/map-view.js) is a [[#…]] link in the
// Notes, so the Notes stay the one place the file's words and links live: the
// Map is made again from them, a link made here syncs, exports and undoes like
// any other edit, and a link typed by hand is a line on the Map.
//
// Where the link goes depends on where it starts:
//   a heading (or the file)   a line "→ label [[#Target]]" at the end of the
//                             heading's own text — after the "→" lines already
//                             there, before its first sub-heading
//   a list item               " → label [[#Target]]" at the end of the item's line
//   a term or a highlight     the same, at the end of the line holding it
//
// Pure: text in, text out. The view writes the answer through the Notes' own
// undo (pushNotesUndo, src/notes/notes-history.js).

import {
  MAP_ARROW_LINE_RE, MAP_KIND_HEADING, MAP_KIND_ITEM, MAP_KIND_MARK, MAP_KIND_ROOT, MAP_KIND_TERM, mapFragmentTarget,
  mapLinkTargetText
} from "./map-model.js?v=__BUILD__";

function mapCleanLabel(label) {
  return String(label || "").replace(/[[\]|\n]+/g, " ").replace(/\s+/g, " ").trim();
}

// What goes inside the [[ ]] for a link to `target`, or "" when no link can say
// that box and no other. Its words, when they name it: "#Heat". A heading whose
// words name an earlier one — the second "Example" of a note — is named by its
// id as well, "#Example|#toc-example-2", which the Notes and the Map both go by
// before the words; without it the link went to the first "Example". An item or
// a term has no id, so one with the same words as another box before it cannot
// be linked to.
export function mapLinkAddress(model, target) {
  const words = mapLinkTargetText(target);
  if (!words || !model?.nodes) return "";
  if (mapFragmentTarget(model.nodes, words) === target) return `#${words}`;
  if (target.kind === MAP_KIND_HEADING && target.tocId && mapFragmentTarget(model.nodes, target.tocId) === target) return `#${words}|#${target.tocId}`;
  return "";
}

// The link's own words: "→ label [[#Target]]" or "→ [[#Target]]".
export function mapLinkMarkup(address, label = "") {
  const words = mapCleanLabel(label);
  return `→ ${words ? `${words} ` : ""}[[${address}]]`;
}

function mapLineBounds(text, offset) {
  const start = text.lastIndexOf("\n", Math.max(0, offset - 1)) + 1;
  let end = text.indexOf("\n", offset);
  if (end === -1) end = text.length;
  return { start, end };
}

// Where the "→" line for a heading (or the file) goes, and with what around it.
function mapSectionInsert(text, node, mapNextHeadingStart) {
  // The heading's own text runs from the end of its heading line(s) to the next
  // heading; the file's from the top.
  const ownStart = node.kind === MAP_KIND_ROOT ? 0 : node.end;
  const ownEnd = mapNextHeadingStart == null ? text.length : mapNextHeadingStart;
  const own = text.slice(ownStart, ownEnd);
  // The end of the last line with words on it.
  const trimmed = own.replace(/\s+$/, "");
  if (!trimmed) {
    // Nothing of its own: the line goes straight under the heading.
    if (node.kind === MAP_KIND_ROOT) {
      return { at: 0, before: "", after: ownEnd > 0 ? "\n\n" : "\n" };
    }
    // Straight under the heading line: a heading needs no blank line after it.
    return { at: ownStart, before: "\n", after: "" };
  }
  const at = ownStart + trimmed.length;
  const lastLine = text.slice(mapLineBounds(text, at).start, at);
  return { at, before: MAP_ARROW_LINE_RE.test(lastLine) ? "\n" : "\n\n", after: "" };
}

// The start of the heading after `node` in the text (of any level), or null.
function mapNextHeadingStart(model, node) {
  const headings = model.nodes.filter((n) => n.kind === MAP_KIND_HEADING);
  if (node.kind === MAP_KIND_ROOT) return headings.length ? headings[0].start : null;
  const next = headings.find((n) => n.headingIndex === node.headingIndex + 1);
  return next ? next.start : null;
}

// The Notes with a link from box `fromKey` to box `toKey` added, or null when
// it cannot be (no such boxes, the same box, or one no link can name —
// mapLinkAddress). Answers { text, at, end }:
// the new text and where the link's own words sit in it.
export function addMapLink(text, model, fromKey, toKey, label = "") {
  const source = String(text || "");
  const from = model?.byKey?.get(fromKey);
  const to = model?.byKey?.get(toKey);
  if (!from || !to || from.key === to.key || to.kind === MAP_KIND_ROOT) return null;
  const address = mapLinkAddress(model, to);
  if (!address) return null;
  const markup = mapLinkMarkup(address, label);
  let at;
  let before;
  let after = "";
  if (from.kind === MAP_KIND_HEADING || from.kind === MAP_KIND_ROOT) {
    ({ at, before, after } = mapSectionInsert(source, from, mapNextHeadingStart(model, from)));
  } else if (from.kind === MAP_KIND_ITEM || from.kind === MAP_KIND_TERM || from.kind === MAP_KIND_MARK) {
    const bounds = mapLineBounds(source, from.start);
    const line = source.slice(bounds.start, bounds.end);
    at = bounds.start + line.replace(/\s+$/, "").length;
    before = " ";
  } else {
    return null;
  }
  const next = source.slice(0, at) + before + markup + after + source.slice(at);
  const start = at + before.length;
  return { text: next, at: start, end: start + markup.length };
}

// The span of a link's words in `text` — where the model said, if that is
// still a link there, or else the same link searched for on its line.
function mapLinkSpan(text, edge) {
  if (!edge || typeof edge.at !== "number") return null;
  const raw = edge.raw || "";
  if (raw && text.slice(edge.at, edge.at + raw.length) === raw) return { at: edge.at, end: edge.at + raw.length };
  if (!raw) return null;
  const bounds = mapLineBounds(text, Math.min(edge.at, text.length));
  const found = text.slice(bounds.start, bounds.end).indexOf(raw);
  return found === -1 ? null : { at: bounds.start + found, end: bounds.start + found + raw.length };
}

// Where an arrow and its label begin before a link on its line, or -1.
function mapArrowStartBefore(line, column) {
  const before = line.slice(0, column);
  const re = /(→|->|⇒|=>)/g;
  let m;
  let last = -1;
  while ((m = re.exec(before))) last = m.index;
  if (last === -1) return -1;
  if (/\]\]/.test(before.slice(last))) return -1;
  return last;
}

// The Notes without the link `edge` (one the model found). Its arrow and label
// go with it; a line left with nothing on it goes too. Null when the link is
// not where the model said and cannot be found on its line.
export function removeMapLink(text, edge) {
  const source = String(text || "");
  const span = mapLinkSpan(source, edge);
  if (!span) return null;
  const bounds = mapLineBounds(source, span.at);
  const line = source.slice(bounds.start, bounds.end);
  const column = span.at - bounds.start;
  const arrow = mapArrowStartBefore(line, column);
  const cutFrom = arrow === -1 ? column : arrow;
  const head = line.slice(0, cutFrom).replace(/[ \t]+$/, "");
  const rest = line.slice(span.end - bounds.start).replace(/^[ \t]+/, "");
  const joiner = head && rest && !/^[.,;:!?)\]]/.test(rest) ? " " : "";
  const kept = (head + joiner + rest).replace(/[ \t]+$/, "");
  if (!kept.trim() || /^[ \t]*(?:[-*+]|\d{1,9}[.)])?[ \t]*$/.test(kept)) {
    // The whole line goes, with its line break; then no more than one blank
    // line is left where it was.
    let start = bounds.start;
    let end = bounds.end;
    if (end < source.length) end += 1;
    else if (start > 0) start -= 1;
    const next = source.slice(0, start) + source.slice(end);
    let a = Math.min(start, next.length);
    let b = a;
    while (a > 0 && next[a - 1] === "\n") a -= 1;
    while (b < next.length && next[b] === "\n") b += 1;
    if (a === 0) return next.slice(b);
    if (b - a > 2) return next.slice(0, a) + "\n\n" + next.slice(b);
    if (b === next.length && a < b) return next.slice(0, a) + "\n";
    return next;
  }
  return source.slice(0, bounds.start) + kept + source.slice(bounds.end);
}

// The Notes with `edge`'s label changed to `label` ("" takes it away). A link
// written with no arrow in front of it is given one.
export function relabelMapLink(text, edge, label) {
  const source = String(text || "");
  const span = mapLinkSpan(source, edge);
  if (!span) return null;
  const bounds = mapLineBounds(source, span.at);
  const line = source.slice(bounds.start, bounds.end);
  const column = span.at - bounds.start;
  const arrow = mapArrowStartBefore(line, column);
  const words = mapCleanLabel(label);
  if (arrow === -1) {
    const insert = `→ ${words ? `${words} ` : ""}`;
    return source.slice(0, span.at) + insert + source.slice(span.at);
  }
  const arrowText = /^(→|->|⇒|=>)/.exec(line.slice(arrow))[0];
  const head = line.slice(0, arrow) + arrowText + " " + (words ? `${words} ` : "");
  return source.slice(0, bounds.start) + head + line.slice(column) + source.slice(bounds.end);
}
