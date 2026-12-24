// ── The Map's model: the Notes as boxes and lines ─────────────────────────
//
// The Map (src/notes/map-view.js) is the Notes drawn as boxes and lines,
// made again from the Markdown every time it is shown. Nothing of it is stored
// but where the reader dragged boxes and which branches are folded
// (meta.notesMap), so it can never disagree with the text.
//
// What becomes a box:
//   root      what the headings hang from, with whatever comes before the first
//             heading as its own text. Not the file's name — the Map is the
//             Notes, and a file's name is usually its top heading again. When
//             the Notes have ONE top heading and nothing before it, that
//             heading is the Map's centre (model.centerKey) and the root is
//             not drawn; otherwise the root is drawn as a small hub, with the
//             opening sentence before the first heading if there is one.
//   heading   every heading (ATX "## Title", or setext "Title" over === / ---),
//             nested under the nearest shallower heading before it
//   item      a top-level list item in a heading's own text. Titled with its
//             lead — "**Term:** …", "Term — …" — and the rest is its summary;
//             without one, with up to MAP_ITEM_TITLE_MAX of its words.
//   term      words set apart in a heading's own text: **bold**, coloured
//             (<span style="color: …">, kept as the box's `ink`) or underlined
//             (<u>). Inside a list item — its first line, its sub-items, its
//             lines after — a term is the ITEM's child; elsewhere the heading's.
//   mark      a highlight (<mark>…</mark>), nested the same way
// "Own text" is what lies between a heading and the next heading of any level.
// Words that are a heading's title, or the title of the item they are in, are
// not boxes again.
//
// What becomes a line:
//   tree      a box to the box it sits under
//   link      a [[#…]] link (or [[This file#…]]): from the item, term or
//             highlight on the line holding it, or from its section's heading,
//             to the heading — or failing that the item, term or highlight —
//             whose words it names. "→ causes [[#Inflation]]" labels it "causes".
//   mention   a heading's title found, word for word, in another section's own
//             text. Not between a section and its own ancestors or descendants,
//             not where a link already joins the two, at most MAP_MENTION_CAP_PER_SECTION
//             from one section, and not for a title so common that more than
//             MAP_MENTION_COMMON_SHARE of the sections use it.
//
// Pure: no DOM, no state. Offsets are into the string it is given, which is
// the reader-facing body (readerNotesBody, src/format/notes-fence.js) — a
// prefix of state.notes, so they mean the same in both. Its one import is the
// Notes' own rule for what is maths (src/render/math.js, pure as well).

import { mathSpanAt } from "../render/math.js?v=__BUILD__";

export const MAP_ROOT_KEY = "root";

export const MAP_KIND_ROOT = "root";
export const MAP_KIND_HEADING = "heading";
export const MAP_KIND_ITEM = "item";
export const MAP_KIND_TERM = "term";
export const MAP_KIND_MARK = "mark";
export const MAP_LEAF_KINDS = [MAP_KIND_ITEM, MAP_KIND_TERM, MAP_KIND_MARK];

export const MAP_EDGE_TREE = "tree";
export const MAP_EDGE_LINK = "link";
export const MAP_EDGE_MENTION = "mention";

// The most leaves one section shows; the rest are counted on the section
// (`moreLeaves`) rather than drawn — a glossary section of 80 bold words is
// not something a picture of the whole note can hold.
export const MAP_LEAVES_PER_SECTION = 12;
// ...and the most one list item holds: the bold, coloured, underlined and
// highlighted words written inside it and its sub-items.
export const MAP_LEAVES_PER_ITEM = 6;

export const MAP_TITLE_MAX = 80;
// An item's box is titled with at most this much of it; the rest is its summary.
export const MAP_ITEM_TITLE_MAX = 60;
export const MAP_SUMMARY_MAX = 140;
export const MAP_LABEL_MAX_WORDS = 5;
export const MAP_LABEL_MAX_CHARS = 40;

export const MAP_MENTION_CAP_PER_SECTION = 5;
export const MAP_MENTION_MIN_CHARS = 4;
export const MAP_MENTION_MAX_WORDS = 6;
export const MAP_MENTION_COMMON_SHARE = 0.4;
export const MAP_MENTION_TOTAL_CAP = 400;

// A Map of more boxes than this opens folded to the depth that fits it
// (mapDefaultFolds).
export const MAP_OPEN_MAX_BOXES = 120;

// Titles that every note has and that therefore say nothing when another
// section uses the word.
const MAP_MENTION_STOP_TITLES = new Set([
  "introduction", "intro", "summary", "overview", "conclusion", "conclusions", "notes", "note",
  "examples", "example", "definition", "definitions", "background", "references", "contents",
  "questions", "question", "answer", "answers", "exercises", "exercise", "practice", "review",
  "theory", "method", "methods", "results", "discussion", "appendix", "index", "glossary",
  "key points", "key terms", "keywords", "takeaways", "todo", "misc", "other", "general"
]);

const MAP_ATX_RE = /^[ \t]{0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const MAP_FENCE_RE = /^[ \t]{0,3}(`{3,}|~{3,})/;
const MAP_SETEXT_H1_RE = /^[ \t]{0,3}=+[ \t]*$/;
const MAP_SETEXT_H2_RE = /^[ \t]{0,3}-+[ \t]*$/;
const MAP_LIST_RE = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/;
const MAP_TASK_RE = /^\[[ xX]\][ \t]+/;
export const MAP_ARROW_LINE_RE = /^[ \t]*(?:[-*+][ \t]+)?(?:→|->|⇒|=>)/;
const MAP_BOLD_RE = /(\*\*|__)(?=\S)([^\n]*?\S)\1/g;
const MAP_MARK_RE = /<mark\b[^>]*>([\s\S]*?)<\/mark>/gi;
const MAP_MARK_COLOR_RE = /data-color="([^"]*)"/i;
const MAP_UNDERLINE_RE = /<u>([\s\S]*?)<\/u>/gi;
// Coloured words: what the colour picker writes (applyInlineStyleProperty,
// src/editor/text-transforms.js) — <span style="color: …">. Not a span with only
// a background or a size.
const MAP_SPAN_RE = /<span\b[^>]*\bstyle\s*=\s*"([^"]*)"[^>]*>([\s\S]*?)<\/span>/gi;
const MAP_STYLE_COLOR_RE = /(?:^|;)\s*color\s*:\s*([^;"]+)/i;
// "**Term:** what it is", "**Term** — what it is": a bold lead, its words the
// box's title and the rest its summary.
const MAP_BOLD_LEAD_RE = /^(\*\*|__)(?=\S)(.+?\S)\1(.*)$/;
// "Term: what it is", "Term — what it is" in plain words.
const MAP_PLAIN_LEAD_RE = /^(.{2,60}?)(?::|\s[—–-])\s+(\S.*)$/;
export const MAP_LINK_RE = /\[\[([^[\]\n|]+?)(?:\|([^[\]\n]*?))?\]\]/g;
const MAP_ARROW_RE = /(→|->|⇒|=>)/g;

// ── Small text helpers ────────────────────────────────────────────────────

// What a reader sees of a line of Markdown: the words, without the marks.
// notesAnchorPlainText (src/notes/anchor-text.js) is the app's own; this one is
// the same rules plus [[links]] read as their label, kept here so the model
// does not pull in the Notes' anchors.
export function mapPlainText(src) {
  return String(src || "")
    .replace(/\[\[([^[\]\n|]+?)(?:\|[^[\]\n]*?)?\]\]/g, (m, title) => title.replace(/^#/, ""))
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\{\{(?:c\d+::)?|\}\}/g, "")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/\$([^$\n]+)\$/g, "$1")
    .replace(/[*_~]+/g, "")
    .replace(/^[ \t]*(?:#{1,6}|>)[ \t]*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function mapCut(text, max) {
  const value = String(text || "");
  if (value.length <= max) return value;
  const slice = value.slice(0, max - 1);
  const space = slice.lastIndexOf(" ");
  return `${(space > max * 0.6 ? slice.slice(0, space) : slice).trimEnd()}…`;
}

// ── Markdown kept as Markdown ─────────────────────────────────────────────
//
// A box's title and summary are drawn the way the Notes draw them — maths,
// bold, highlights, coloured words (src/notes/map-inline.js) — so they are kept
// as Markdown (`title`, `summaryMd`), beside the plain words (`plain`,
// `summary`) that are matched, searched and read out. Cutting or ending a
// sentence in Markdown must never land inside a formula, a code span, a link
// or a tag, and must not leave a ** or a <span> open behind it.

// Tags a box's words may hold, closed again after a cut.
const MAP_MD_PAIRED_TAGS = new Set(["mark", "span", "u", "sup", "sub", "s", "del", "ins", "em", "strong", "b", "i", "kbd", "small", "font", "code"]);
const MAP_MD_TAG_RE = /^<(\/?)([a-z][a-z0-9]*)\b[^<>\n]*?(\/?)>/i;

// The spans of `md` that are one thing and are never cut or looked into:
// [start, end, kind, visible length]. Maths by the same rules the Notes use
// (mathSpanAt, src/render/math.js).
function mapMdAtoms(md) {
  const atoms = [];
  let i = 0;
  while (i < md.length) {
    const c = md[i];
    if (c === "\\" && i + 1 < md.length && !md.startsWith("\\(", i) && !md.startsWith("\\[", i)) {
      atoms.push([i, i + 2, "escape", 1]);
      i += 2;
      continue;
    }
    if (c === "`") {
      let ticks = 0;
      while (md[i + ticks] === "`") ticks += 1;
      const fence = "`".repeat(ticks);
      let close = -1;
      for (let at = md.indexOf(fence, i + ticks); at !== -1; at = md.indexOf(fence, at + 1)) {
        if (md[at + ticks] === "`") { at += ticks; continue; }
        close = at;
        break;
      }
      if (close !== -1) {
        atoms.push([i, close + ticks, "code", close - i - ticks]);
        i = close + ticks;
        continue;
      }
      i += ticks;
      continue;
    }
    if (c === "$" || c === "\\") {
      const span = mathSpanAt(md, i);
      if (span) {
        atoms.push([span[0], span[1], "math", Math.max(1, Math.ceil((span[1] - span[0]) / 2))]);
        i = span[1];
        continue;
      }
    }
    if (c === "[" && md[i + 1] === "[") {
      const close = md.indexOf("]]", i + 2);
      if (close !== -1 && !md.slice(i + 2, close).includes("\n")) {
        const label = md.slice(i + 2, close).split("|")[0].replace(/^#/, "");
        atoms.push([i, close + 2, "wiki", label.length]);
        i = close + 2;
        continue;
      }
    }
    if (c === "[" || (c === "!" && md[i + 1] === "[")) {
      const link = /^!?\[([^\]\n]*)\]\([^)\n]*\)/.exec(md.slice(i, i + 600));
      if (link) {
        atoms.push([i, i + link[0].length, "link", c === "!" ? 0 : link[1].length]);
        i += link[0].length;
        continue;
      }
    }
    if (c === "{" && md[i + 1] === "{") {
      const close = md.indexOf("}}", i + 2);
      if (close !== -1) {
        atoms.push([i, close + 2, "cloze", md.slice(i + 2, close).replace(/^c\d+::/, "").length]);
        i = close + 2;
        continue;
      }
    }
    if (c === "<") {
      const tag = MAP_MD_TAG_RE.exec(md.slice(i, i + 400));
      if (tag) {
        atoms.push([i, i + tag[0].length, tag[1] ? "close" : tag[3] ? "void" : "open", 0, tag[2].toLowerCase()]);
        i += tag[0].length;
        continue;
      }
    }
    i += 1;
  }
  return atoms;
}

// Where a line is code or maths, [start, end) each: marks and [[links]] in there
// are characters, not marks and links.
function mapLiteralSpans(text) {
  if (!/[`$\\]/.test(text)) return [];
  return mapMdAtoms(text).filter(([, , kind]) => kind === "code" || kind === "math");
}

function mapInSpans(spans, at) {
  return spans.some(([start, end]) => at >= start && at < end);
}

// `md` with every atom's characters put out of the way — "x" for words, a
// private character for a closing tag — at the same length, so that a regex
// for a sentence or a lead finds only the writer's own punctuation.
function mapMaskMd(md, atoms = mapMdAtoms(md)) {
  if (!atoms.length) return md;
  let out = "";
  let last = 0;
  atoms.forEach(([start, end, kind]) => {
    out += md.slice(last, start) + (kind === "close" ? "" : "x").repeat(end - start);
    last = end;
  });
  return out + md.slice(last);
}

// What is left open at the end of `md`: the closers that end it, innermost
// first — **, ~~, a single * and any paired tag.
function mapMdClosers(md, atoms = mapMdAtoms(md)) {
  const masked = mapMaskMd(md, atoms);
  const stack = [];
  atoms.forEach(([, , kind, , name]) => {
    if (!MAP_MD_PAIRED_TAGS.has(name)) return;
    if (kind === "open") stack.push(name);
    else if (kind === "close") {
      const at = stack.lastIndexOf(name);
      if (at !== -1) stack.splice(at, 1);
    }
  });
  let closers = "";
  const doubles = (masked.match(/\*\*/g) || []).length;
  const singles = (masked.replace(/\*\*/g, "").match(/\*/g) || []).length;
  const strikes = (masked.match(/~~/g) || []).length;
  if (singles % 2) closers += "*";
  if (doubles % 2) closers += "**";
  if (strikes % 2) closers += "~~";
  for (let k = stack.length - 1; k >= 0; k -= 1) closers += `</${stack[k]}>`;
  return closers;
}

// How long `md` reads: atoms by their visible length, emphasis marks as nothing.
function mapMdVisibleLength(md, atoms = mapMdAtoms(md)) {
  let n = 0;
  let last = 0;
  atoms.forEach(([start, end, , visible]) => {
    n += md.slice(last, start).replace(/[*~]/g, "").length + visible;
    last = end;
  });
  return n + md.slice(last).replace(/[*~]/g, "").length;
}

// `md` cut to about `max` visible characters, at a space between atoms, with
// "…" and whatever it left open closed again. Uncut, it is only tidied.
export function mapCutMd(md, max) {
  const value = String(md || "").trim();
  const atoms = mapMdAtoms(value);
  if (mapMdVisibleLength(value, atoms) <= max) return value + mapMdClosers(value, atoms);
  let visible = 0;
  let cut = 0;
  let lastSpace = -1;
  let spaceVisible = 0;
  let a = 0;
  for (let i = 0; i < value.length;) {
    const atom = atoms[a] && atoms[a][0] === i ? atoms[a] : null;
    const width = atom ? atom[3] : (/[*~]/.test(value[i]) ? 0 : 1);
    if (visible + width > max - 1) break;
    if (!atom && /\s/.test(value[i])) { lastSpace = i; spaceVisible = visible; }
    visible += width;
    i = atom ? atom[1] : i + 1;
    if (atom) a += 1;
    cut = i;
  }
  const end = lastSpace > 0 && spaceVisible > max * 0.6 ? lastSpace : cut;
  const head = value.slice(0, end).trimEnd();
  return `${head}…${mapMdClosers(head)}`;
}

// The first sentence of `md` — found where its maths, code and links cannot
// end one — cut to MAP_SUMMARY_MAX. The Markdown twin of mapFirstSentence.
export function mapFirstSentenceMd(md) {
  const value = String(md || "").replace(/\s+/g, " ").trim();
  const masked = mapMaskMd(value);
  const sentence = /^(.{20,}?[.!?][*_~]*)(?:\s|$)/.exec(masked);
  return mapCutMd(sentence ? value.slice(0, sentence[1].length) : value, MAP_SUMMARY_MAX);
}

// A box's words as its key: letters and digits of every script. It used to keep
// a–z only, so in a note written in Bengali or Greek every heading was
// "section", "section-2", … — and one added above another took its folds and
// its nudge.
export function mapSlug(text) {
  return String(text || "").toLowerCase().replace(/[^\p{L}\p{M}\p{N}_\s-]/gu, "").trim().replace(/\s+/g, "-") || "section";
}

// The key the same words had before that: what a file folded or arranged back
// then has in meta.notesMap. Kept on the node as `oldKey` where it differs.
function mapOldSlug(text) {
  return String(text || "").toLowerCase().replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-") || "section";
}

function mapUniqueKey(base, used) {
  let key = base;
  let n = 2;
  while (used.has(key)) { key = `${base}-${n}`; n += 1; }
  used.add(key);
  return key;
}

// The id the rendered heading is given (slugifyHeading, src/notes/toc.js),
// which is one of the three forms a [[#…]] fragment is matched against.
function mapTocIdFor(text, used) {
  const base = String(text || "")
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-") || "section";
  let slug = `toc-${base}`;
  let n = 2;
  while (used.has(slug)) slug = `toc-${base}-${n++}`;
  used.add(slug);
  return slug;
}

// Words for matching a mention: lower case, letters and digits only.
function mapMentionWords(text) {
  return String(text || "").toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
}

// ── Lines ─────────────────────────────────────────────────────────────────

// Where a block that is not the note's own words ends, when one opens at `at`
// (the first character of a line that is not a space): maths written as a block
// — $$…$$, \[…\], a bare environment — or an HTML comment. -1 when none does, or
// it is never closed. By the Notes' own rule for maths (mathSpanAt), so a "# b"
// or a "- a" inside a formula is no more a heading here than it is there.
function mapHiddenBlockEnd(text, at) {
  if (text.startsWith("<!--", at)) {
    const close = text.indexOf("-->", at + 4);
    return close === -1 ? -1 : close + 3;
  }
  if (!text.startsWith("$$", at) && !text.startsWith("\\[", at) && !text.startsWith("\\begin{", at)) return -1;
  const span = mathSpanAt(text, at);
  return span ? span[1] : -1;
}

// Every line with where it starts and ends, and whether it is inside a code
// fence, a block of maths or a comment (where nothing is a heading, an item, a
// term or a link). A formula or comment all on one line is left to be read as a
// line, but for a comment, which is no words of the note.
function mapScanLines(text) {
  const lines = [];
  let start = 0;
  let fence = null;
  let hiddenTo = -1;
  while (start <= text.length) {
    let end = text.indexOf("\n", start);
    if (end === -1) end = text.length;
    const raw = text.slice(start, end).replace(/\r$/, "");
    if (!fence && start >= hiddenTo) {
      const at = start + raw.length - raw.trimStart().length;
      const to = at < end ? mapHiddenBlockEnd(text, at) : -1;
      if (to > end || (to !== -1 && text[at] === "<")) hiddenTo = to;
    }
    if (!fence && start < hiddenTo) {
      lines.push({ start, end, text: raw, fence: true });
      if (end === text.length) break;
      start = end + 1;
      continue;
    }
    const open = MAP_FENCE_RE.exec(raw);
    let inFence = Boolean(fence);
    if (fence) {
      if (open && open[1][0] === fence[0] && open[1].length >= fence.length && !raw.slice(open[0].length).trim()) fence = null;
    } else if (open) {
      fence = open[1];
      inFence = true;
    }
    lines.push({ start, end, text: raw, fence: inFence });
    if (end === text.length) break;
    start = end + 1;
  }
  return lines;
}

function mapIsBlank(line) {
  return !line || !line.text.trim();
}

// A line that can be the words of a setext heading: ordinary paragraph text.
function mapSetextCandidate(line, prev) {
  if (!line || line.fence || mapIsBlank(line)) return false;
  if (prev && !mapIsBlank(prev) && !prev.fence && !MAP_ATX_RE.test(prev.text)) return false;
  const t = line.text;
  return !/^[ \t]{4}/.test(t) && !MAP_LIST_RE.test(t) && !/^[ \t]*(>|\||<|#|\$\$|!\[)/.test(t) && !MAP_ARROW_LINE_RE.test(t)
    && !MAP_SETEXT_H2_RE.test(t) && !MAP_SETEXT_H1_RE.test(t);
}

// The headings, in order: { level, raw (the Markdown of the title), lineIndex,
// start (offset of the heading's first line), end (offset after its last) }.
function mapScanHeadings(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.fence) continue;
    const atx = MAP_ATX_RE.exec(line.text);
    if (atx && /^[ \t]{0,3}#/.test(line.text)) {
      const raw = (atx[2] || "").trim();
      if (raw) out.push({ level: atx[1].length, raw, lineIndex: i, lastLine: i, start: line.start, end: line.end });
      continue;
    }
    const next = lines[i + 1];
    if (next && !next.fence && (MAP_SETEXT_H1_RE.test(next.text) || (MAP_SETEXT_H2_RE.test(next.text) && next.text.trim().length >= 2))
      && mapSetextCandidate(line, lines[i - 1])) {
      out.push({ level: MAP_SETEXT_H1_RE.test(next.text) ? 1 : 2, raw: line.text.trim(), lineIndex: i, lastLine: i + 1, start: line.start, end: next.end });
      i += 1;
    }
  }
  return out;
}

// ── Links ─────────────────────────────────────────────────────────────────

// The fragment a [[…]] link names in THIS note, or null when it points
// somewhere else (another note, a quick note, a whole note with no heading).
// `selfNames`: this file's title and ids, lower case, for [[This file#Part]].
export function sameNoteFragment(title, target, selfNames = []) {
  const names = new Set((selfNames || []).map((name) => String(name || "").trim().toLowerCase()).filter(Boolean));
  const t = String(title || "").trim();
  const g = target == null ? "" : String(target).trim();
  if (g) {
    if (g.startsWith("#")) return g.slice(1).trim() || null;
    const hash = g.indexOf("#");
    if (hash > 0 && names.has(g.slice(0, hash).trim().toLowerCase())) return g.slice(hash + 1).trim() || null;
    if (hash === -1 && t.startsWith("#") && names.has(g.toLowerCase())) return t.slice(1).trim() || null;
    return null;
  }
  const hash = t.indexOf("#");
  if (hash === -1) return null;
  const before = t.slice(0, hash).trim();
  if (before && !names.has(before.toLowerCase())) return null;
  return t.slice(hash + 1).trim() || null;
}

// The box a [[#fragment]] goes to: the first heading it names, as the Notes go
// to the first that answers (revealNoteHeading, src/notes/note-links.js), else
// the first item, term or highlight with those words. A heading is named in any
// of the three forms a link is written in (matchesHeadingFragment, same file):
// its rendered id, that id without "toc-", or its words. Looked up in an index
// made once for a model's boxes, not by going through them for every link.
const mapFragmentIndexes = new WeakMap();

export function mapFragmentTarget(nodes, fragment) {
  let index = mapFragmentIndexes.get(nodes);
  if (!index) {
    index = { ids: new Map(), headings: new Map(), leaves: new Map() };
    const first = (map, key, node) => { if (key && !map.has(key)) map.set(key, node); };
    nodes.forEach((node) => {
      if (node.kind === MAP_KIND_HEADING) {
        first(index.ids, node.tocId, node);
        first(index.headings, node.plain.toLowerCase(), node);
      } else if (MAP_LEAF_KINDS.includes(node.kind)) {
        first(index.leaves, node.plain.toLowerCase(), node);
      }
    });
    mapFragmentIndexes.set(nodes, index);
  }
  const f = String(fragment || "").trim();
  if (!f) return null;
  const words = f.toLowerCase();
  const headings = [index.ids.get(f), index.ids.get(`toc-${f}`), index.headings.get(words)].filter(Boolean);
  if (headings.length) return headings.reduce((a, b) => (b.headingIndex < a.headingIndex ? b : a));
  return index.leaves.get(words) || null;
}

// The label of a link: the words between an arrow and the link on its line,
// or "" when no arrow comes before it.
export function linkLabelBefore(lineText, column) {
  const before = String(lineText || "").slice(0, column);
  let lastArrow = -1;
  let arrowLength = 0;
  MAP_ARROW_RE.lastIndex = 0;
  let m;
  while ((m = MAP_ARROW_RE.exec(before))) { lastArrow = m.index; arrowLength = m[0].length; }
  if (lastArrow === -1) return "";
  const between = before.slice(lastArrow + arrowLength);
  if (/\]\]/.test(between)) return "";
  const words = mapPlainText(between).split(" ").filter(Boolean);
  if (!words.length || words.length > MAP_LABEL_MAX_WORDS) return words.length ? mapCut(words.slice(0, MAP_LABEL_MAX_WORDS).join(" "), MAP_LABEL_MAX_CHARS) : "";
  return mapCut(words.join(" "), MAP_LABEL_MAX_CHARS);
}

// ── The model ─────────────────────────────────────────────────────────────

let mapCachedSource = null;
let mapCachedOptionsKey = "";
let mapCachedModel = null;

// The Map of `source`. Cached on the string and the options, as
// headingSectionsFor is: a repaint asks for the same text many times.
//
// options:
//   title       the file's title, the root box's words
//   selfNames   names this file goes by, for [[This file#Part]] links
export function notesMapModel(source, { title = "", selfNames = [] } = {}) {
  const text = String(source || "");
  const optionsKey = JSON.stringify([title, selfNames]);
  if (text === mapCachedSource && optionsKey === mapCachedOptionsKey && mapCachedModel) return mapCachedModel;
  mapCachedModel = buildMapModel(text, { title, selfNames });
  mapCachedSource = text;
  mapCachedOptionsKey = optionsKey;
  return mapCachedModel;
}

export function buildMapModel(text, { title = "", selfNames = [] } = {}) {
  const lines = mapScanLines(text);
  const headings = mapScanHeadings(lines);
  const usedKeys = new Set([MAP_ROOT_KEY]);
  const usedOldKeys = new Set([MAP_ROOT_KEY]);
  const usedToc = new Set();
  const nodes = [];
  const byKey = new Map();

  const add = (node) => {
    nodes.push(node);
    byKey.set(node.key, node);
    return node;
  };
  const oldKeyOf = (node) => node.oldKey || node.key;

  // The file's name: only to know [[This file#X]] for a link to this note.
  const rootTitle = String(title || "").trim() || "Notes";
  const root = add({
    key: MAP_ROOT_KEY, kind: MAP_KIND_ROOT, level: 0, parent: null, children: [],
    title: "", plain: "", summary: "", summaryMd: "", moreLeaves: 0,
    start: 0, end: 0, ownFrom: 0, ownTo: headings.length ? headings[0].lineIndex : lines.length,
    offset: 0, line: 0, headingIndex: -1, tocId: "", color: "", ink: ""
  });

  // Headings, nested by level: the parent is the nearest heading before with a
  // shallower level, or the root.
  const stack = [];
  headings.forEach((h, index) => {
    while (stack.length && stack[stack.length - 1].level >= h.level) stack.pop();
    const parent = stack.length ? stack[stack.length - 1] : root;
    const plain = mapPlainText(h.raw);
    const key = mapUniqueKey(mapSlug(plain), usedKeys);
    const oldKey = mapUniqueKey(mapOldSlug(plain), usedOldKeys);
    const node = add({
      key,
      oldKey: oldKey === key ? "" : oldKey,
      kind: MAP_KIND_HEADING,
      level: h.level,
      parent: parent.key,
      children: [],
      title: mapCutMd(h.raw, MAP_TITLE_MAX * 2),
      plain,
      summary: "",
      summaryMd: "",
      moreLeaves: 0,
      start: h.start,
      end: h.end,
      ownFrom: h.lastLine + 1,
      ownTo: index + 1 < headings.length ? headings[index + 1].lineIndex : lines.length,
      offset: h.start,
      line: h.lineIndex,
      headingIndex: index,
      tocId: mapTocIdFor(plain, usedToc),
      color: "",
      ink: ""
    });
    parent.children.push(node.key);
    stack.push(node);
  });

  const sections = nodes.slice();
  const headingPlains = new Set(sections.map((node) => node.plain.toLowerCase()).filter(Boolean));

  // Each section's own text: its summary and its leaves.
  const leafOfLine = new Map(); // line index → [leaf nodes on it], for link sources
  const sectionOfLine = new Array(lines.length).fill(MAP_ROOT_KEY);
  sections.forEach((section) => {
    for (let i = section.ownFrom; i < section.ownTo; i += 1) sectionOfLine[i] = section.key;
    if (section.kind === MAP_KIND_HEADING) {
      for (let i = section.line; i < section.ownFrom; i += 1) sectionOfLine[i] = section.key;
    }
    const how = {};
    section.summary = mapSummaryOf(lines, section.ownFrom, section.ownTo, how);
    section.summaryMd = section.summary ? how.md || section.summary : "";
    section.summaryFromList = Boolean(how.fromList);
    const leaves = mapLeavesOf(lines, section, headingPlains);
    const kept = leaves.slice(0, MAP_LEAVES_PER_SECTION);
    section.moreLeaves = leaves.length - kept.length;
    const addLeaf = (leaf, parent) => {
      const key = mapUniqueKey(`${parent.key}/${leaf.kind}:${mapSlug(leaf.plain).slice(0, 40)}`, usedKeys);
      const oldKey = mapUniqueKey(`${oldKeyOf(parent)}/${leaf.kind}:${mapOldSlug(leaf.plain).slice(0, 40)}`, usedOldKeys);
      const node = add({
        key,
        oldKey: oldKey === key ? "" : oldKey,
        kind: leaf.kind,
        level: parent.level + 1,
        parent: parent.key,
        children: [],
        title: leaf.title,
        plain: leaf.plain,
        summary: leaf.summary || "",
        summaryMd: leaf.summary ? leaf.summaryMd || leaf.summary : "",
        moreLeaves: 0,
        start: leaf.start,
        end: leaf.end,
        ownFrom: leaf.line,
        ownTo: leaf.line + 1,
        offset: leaf.start,
        line: leaf.line,
        headingIndex: -1,
        tocId: "",
        color: leaf.color || "",
        ink: leaf.ink || ""
      });
      const onLine = leafOfLine.get(leaf.line) || [];
      onLine.push(node);
      leafOfLine.set(leaf.line, onLine);
      const inner = leaf.children || [];
      const innerKept = inner.slice(0, MAP_LEAVES_PER_ITEM);
      node.moreLeaves = inner.length - innerKept.length;
      node.children = innerKept.map((child) => addLeaf(child, node));
      return node.key;
    };
    const leafKeys = kept.map((leaf) => addLeaf(leaf, section));
    // Leaves first: in the text they come before the section's sub-headings.
    section.children = [...leafKeys, ...section.children];
  });

  const edges = [];
  nodes.forEach((node) => {
    if (node.parent) edges.push({ kind: MAP_EDGE_TREE, from: node.parent, to: node.key });
  });

  // ── Links ──
  const names = [rootTitle, ...(selfNames || [])];
  const linked = new Set();
  lines.forEach((line, lineIndex) => {
    if (line.fence || !line.text.includes("[[")) return;
    // A link shown as code (`[[#X]]`) is words about links, not a link.
    const literal = mapLiteralSpans(line.text);
    MAP_LINK_RE.lastIndex = 0;
    let m;
    while ((m = MAP_LINK_RE.exec(line.text))) {
      if (mapInSpans(literal, m.index)) continue;
      const fragment = sameNoteFragment(m[1], m[2], names);
      if (!fragment) continue;
      const target = mapFragmentTarget(nodes, fragment);
      if (!target) continue;
      const arrowLine = MAP_ARROW_LINE_RE.test(line.text);
      const leaves = arrowLine ? [] : (leafOfLine.get(lineIndex) || []);
      // The item on the line, or the first term or highlight on it before the
      // link, or the section.
      const item = leaves.find((leaf) => leaf.kind === MAP_KIND_ITEM);
      const before = leaves.filter((leaf) => leaf.kind !== MAP_KIND_ITEM && leaf.start < line.start + m.index);
      const source = item || before[0] || byKey.get(sectionOfLine[lineIndex]) || root;
      if (!source || source.key === target.key) continue;
      const pair = `${source.key}\u0000${target.key}`;
      const at = line.start + m.index;
      const edge = {
        kind: MAP_EDGE_LINK,
        from: source.key,
        to: target.key,
        label: linkLabelBefore(line.text, m.index),
        at,
        end: at + m[0].length,
        raw: m[0]
      };
      if (linked.has(pair)) {
        const first = edges.find((e) => e.kind === MAP_EDGE_LINK && e.from === source.key && e.to === target.key);
        if (first) (first.more = first.more || []).push({ at: edge.at, end: edge.end, raw: edge.raw });
        continue;
      }
      linked.add(pair);
      edges.push(edge);
    }
  });

  // ── Mentions ──
  edges.push(...mapMentionEdges({ lines, sections, byKey, edges, sectionOfLine }));

  // The centre: the one top heading, when there is one and nothing before it.
  const topHeadings = root.children.filter((key) => byKey.get(key)?.kind === MAP_KIND_HEADING);
  const centerKey = topHeadings.length === 1 && topHeadings.length === root.children.length && !root.summary
    ? topHeadings[0]
    : MAP_ROOT_KEY;

  const model = { nodes, edges, byKey, centerKey, headingCount: headings.length };
  return model;
}

// A section's summary: its opening, whatever it is written as.
//   a paragraph        its first sentence
//   a list             its first item, when that is a sentence (40 characters
//                      or more); else its first items, " · " between them
//   a quote / callout  its words, the callout's [!type] marker off
// Lines that are links (→ … [[#X]]), tables, pictures, maths, rules and code
// are passed over to what comes after them.
function mapSummaryOf(lines, from, to, how = {}) {
  const isRule = (t) => /^[ \t]*([*_-][ \t]*){3,}$/.test(t);
  const blockEnd = (i) => {
    while (i + 1 < to && !mapIsBlank(lines[i + 1]) && !lines[i + 1].fence) i += 1;
    return i;
  };
  for (let i = from; i < to; i += 1) {
    const line = lines[i];
    if (line.fence || mapIsBlank(line)) continue;
    const t = line.text;
    if (isRule(t) || MAP_ARROW_LINE_RE.test(t) || /^[ \t]*(\||<|\$\$|!\[|\[\^)/.test(t) || /^[ \t]{4}/.test(t)
      || MAP_SETEXT_H1_RE.test(t) || MAP_SETEXT_H2_RE.test(t)) {
      i = blockEnd(i);
      continue;
    }
    if (MAP_LIST_RE.test(t)) {
      const summary = mapListSummary(lines, i, to, how);
      how.fromList = Boolean(summary);
      if (summary) return summary;
      i = blockEnd(i);
      continue;
    }
    if (/^[ \t]*>/.test(t)) {
      const summary = mapQuoteSummary(lines, i, to, how);
      if (summary) return summary;
      i = blockEnd(i);
      continue;
    }
    const parts = [];
    for (let j = i; j < to && !mapIsBlank(lines[j]) && !lines[j].fence && (j === i || !MAP_LIST_RE.test(lines[j].text)); j += 1) parts.push(lines[j].text);
    const plain = mapPlainText(parts.join(" "));
    if (!plain) continue;
    how.md = mapFirstSentenceMd(parts.join(" "));
    return mapFirstSentence(plain);
  }
  return "";
}

// A summary's length: its first sentence, cut to MAP_SUMMARY_MAX.
function mapFirstSentence(plain) {
  const sentence = /^(.{20,}?[.!?])(?:\s|$)/.exec(plain);
  return mapCut(sentence ? sentence[1] : plain, MAP_SUMMARY_MAX);
}

// The summary of a list starting on line `from`: its first item when that is a
// sentence, or its first items joined. Items at the list's own depth only; a
// blank line between items does not end the list, anything else does.
function mapListSummary(lines, from, to, how = {}) {
  const items = [];
  let base = null;
  for (let j = from; j < to; j += 1) {
    const line = lines[j];
    if (line.fence) break;
    if (mapIsBlank(line)) {
      let k = j + 1;
      while (k < to && mapIsBlank(lines[k])) k += 1;
      if (k >= to || lines[k].fence || !MAP_LIST_RE.test(lines[k].text)) break;
      continue;
    }
    const list = MAP_LIST_RE.exec(line.text);
    if (!list) {
      // A continuation line of the item above, at an indent or lazily.
      if (items.length && base != null) items[items.length - 1] += ` ${line.text.trim()}`;
      continue;
    }
    const indent = list[1].replace(/\t/g, "    ").length;
    if (base == null) base = indent;
    if (indent > base) continue;
    if (indent < base) break;
    if (MAP_ARROW_LINE_RE.test(line.text)) continue;
    items.push(list[3].replace(MAP_TASK_RE, "").replace(/\s*(?:→|->|⇒|=>)[^\n]*\[\[[^\n]*$/, ""));
  }
  const kept = items.map((item) => ({ md: item.trim(), plain: mapPlainText(item) })).filter((item) => item.plain);
  const plains = kept.map((item) => item.plain);
  if (!plains.length) return "";
  if (plains[0].length >= 40 || plains.length === 1) {
    how.md = mapFirstSentenceMd(kept[0].md);
    return mapFirstSentence(plains[0]);
  }
  let joined = plains[0];
  let joinedMd = mapCutMd(kept[0].md, MAP_SUMMARY_MAX);
  for (let k = 1; k < plains.length && joined.length < MAP_SUMMARY_MAX; k += 1) {
    joined += ` · ${plains[k]}`;
    joinedMd += ` · ${mapCutMd(kept[k].md, MAP_SUMMARY_MAX)}`;
  }
  how.md = mapCutMd(joinedMd, MAP_SUMMARY_MAX);
  return mapCut(joined, MAP_SUMMARY_MAX);
}

// The summary of a quote or a callout starting on line `from`: its words, the
// > marks and a callout's [!type] off. A callout's title is its summary when
// it has one.
function mapQuoteSummary(lines, from, to, how = {}) {
  const parts = [];
  for (let j = from; j < to && !mapIsBlank(lines[j]) && !lines[j].fence && /^[ \t]*>/.test(lines[j].text); j += 1) {
    parts.push(lines[j].text.replace(/^([ \t]*>)+[ \t]?/, ""));
  }
  if (!parts.length) return "";
  const callout = /^\[!([^\]\s]+)\][-+]?[ \t]*(.*)$/.exec(parts[0].trim());
  if (callout) {
    const title = mapPlainText(callout[2]);
    if (title) {
      how.md = mapFirstSentenceMd(callout[2]);
      return mapFirstSentence(title);
    }
    parts.shift();
  }
  const plain = mapPlainText(parts.join(" "));
  if (plain) how.md = mapFirstSentenceMd(parts.join(" "));
  return plain ? mapFirstSentence(plain) : "";
}

// The words set apart on one line of Markdown, in order: highlights, bold,
// coloured and underlined words. `from` skips a lead already used as a title.
// The same words set apart twice (bold AND coloured) are one, with both.
function mapEmphasisOn(text, from = 0) {
  const found = [];
  const literal = mapLiteralSpans(text);
  const take = (kind, at, raw, extra = {}) => {
    if (at < from || mapInSpans(literal, at)) return;
    // "**Work:**" is the term Work.
    const words = raw.trim().replace(/[:：]$/, "").trim();
    const plain = mapPlainText(words);
    if (!plain || plain.length < 2 || plain.length > 60) return;
    found.push({ kind, at, title: mapCutMd(words, MAP_TITLE_MAX * 2), plain: mapCut(plain, MAP_TITLE_MAX), color: "", ink: "", ...extra });
  };
  let m;
  MAP_MARK_RE.lastIndex = 0;
  while ((m = MAP_MARK_RE.exec(text))) take(MAP_KIND_MARK, m.index, m[1], { color: MAP_MARK_COLOR_RE.exec(m[0])?.[1] || "" });
  MAP_BOLD_RE.lastIndex = 0;
  while ((m = MAP_BOLD_RE.exec(text))) take(MAP_KIND_TERM, m.index, m[2]);
  MAP_SPAN_RE.lastIndex = 0;
  while ((m = MAP_SPAN_RE.exec(text))) {
    const ink = MAP_STYLE_COLOR_RE.exec(m[1])?.[1]?.trim() || "";
    if (ink) take(MAP_KIND_TERM, m.index, m[2], { ink });
  }
  MAP_UNDERLINE_RE.lastIndex = 0;
  while ((m = MAP_UNDERLINE_RE.exec(text))) take(MAP_KIND_TERM, m.index, m[1]);
  found.sort((x, y) => x.at - y.at);
  const out = [];
  found.forEach((leaf) => {
    const twin = out.find((o) => o.plain.toLowerCase() === leaf.plain.toLowerCase());
    if (!twin) { out.push(leaf); return; }
    if (leaf.kind === MAP_KIND_MARK && twin.kind !== MAP_KIND_MARK) { twin.kind = MAP_KIND_MARK; twin.color = leaf.color; twin.title = leaf.title; }
    if (leaf.ink && !twin.ink) twin.ink = leaf.ink;
  });
  return out;
}

// A list item's words as a box: its lead as the title and the rest as the
// summary, or as much of it as a title holds. Answers { title, plain, summary,
// leadEnd } — leadEnd is where the words after a bold lead start, so that the
// lead is not a term of its own as well.
function mapItemFace(words) {
  const bold = MAP_BOLD_LEAD_RE.exec(words);
  if (bold) {
    const lead = mapPlainText(bold[2]).replace(/[:：]\s*$/, "").trim();
    const after = bold[3];
    const sep = /^[ \t]*(?:[:：]|[—–-](?=\s)|)/.exec(after)[0];
    const colonInside = /[:：]\s*$/.test(bold[2]);
    const rest = mapPlainText(after.slice(sep.length));
    if (lead && lead.length <= MAP_ITEM_TITLE_MAX && (!rest || sep.trim() || colonInside)) {
      return {
        title: mapCutMd(bold[2].replace(/[:：]\s*$/, "").trim(), MAP_TITLE_MAX * 2),
        plain: mapCut(lead, MAP_TITLE_MAX),
        summary: rest ? mapFirstSentence(rest) : "",
        summaryMd: rest ? mapFirstSentenceMd(after.slice(sep.length)) : "",
        leadEnd: bold[0].length - after.length
      };
    }
  }
  const plain = mapPlainText(words);
  // Short enough to be a title whole: "Step 1: Joint torque" is all title.
  if (plain.length <= MAP_ITEM_TITLE_MAX) return { title: mapCutMd(words, MAP_TITLE_MAX * 2), plain, summary: "", summaryMd: "", leadEnd: 0 };
  // Too long: "Heat: energy moving…" — a lead of a few words, then what it is.
  // Found again in the Markdown (where maths and links cannot hold the colon)
  // so the box keeps what the lead and the rest are written with.
  const lead = MAP_PLAIN_LEAD_RE.exec(plain);
  if (lead && lead[1].trim().split(/\s+/).length <= 5) {
    const leadPlain = lead[1].trim();
    const mdLead = MAP_PLAIN_LEAD_RE.exec(mapMaskMd(words.trim()));
    const md = words.trim();
    const titleMd = mdLead ? md.slice(0, mdLead[1].length).trim() : "";
    const sameLead = titleMd && mapPlainText(titleMd) === leadPlain;
    return {
      title: sameLead ? mapCutMd(titleMd, MAP_TITLE_MAX * 2) : leadPlain,
      plain: leadPlain,
      summary: mapFirstSentence(lead[2]),
      summaryMd: sameLead ? mapFirstSentenceMd(md.slice(mdLead[0].length - mdLead[2].length)) : "",
      leadEnd: 0
    };
  }
  const cut = mapCut(plain, MAP_ITEM_TITLE_MAX);
  return { title: mapCutMd(words, MAP_ITEM_TITLE_MAX), plain: cut, summary: mapFirstSentence(plain), summaryMd: mapFirstSentenceMd(words), leadEnd: 0 };
}

// The leaves of a section, in the order they are written: its top-level list
// items — each holding the words set apart inside it, its sub-items and the
// lines that carry it on — and, on its other lines, the words set apart there.
function mapLeavesOf(lines, section, headingPlains) {
  const out = [];
  const seen = new Set();
  let baseIndent = null;
  let item = null; // the item later lines belong to, while they do
  let blankSince = false;
  // `shift`: where the words the leaf was found in start on its line — after a
  // bullet's "- " and its "[ ] ", for the words of an item's own line.
  const keep = (leaf, into, line, skip, shift = 0) => {
    const words = leaf.plain.toLowerCase();
    if (headingPlains.has(words) || skip.has(words)) return;
    const dedupe = `${leaf.kind === MAP_KIND_MARK ? "mark" : "term"}:${words}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    into.push({ kind: leaf.kind, title: leaf.title, plain: leaf.plain, summary: "", color: leaf.color, ink: leaf.ink, start: line.start + shift + leaf.at, end: line.end, line: line.index });
  };
  for (let i = section.ownFrom; i < section.ownTo; i += 1) {
    const line = { ...lines[i], index: i };
    if (line.fence) { item = null; baseIndent = null; continue; }
    if (mapIsBlank(line)) { blankSince = true; continue; }
    const list = MAP_LIST_RE.exec(line.text);
    const indent = list ? list[1].replace(/\t/g, "    ").length : 0;
    if (list && (baseIndent == null || indent <= baseIndent)) {
      baseIndent = indent;
      blankSince = false;
      item = null;
      if (MAP_ARROW_LINE_RE.test(line.text)) continue;
      // The item's words without a trailing "→ … [[#X]]": that is a line, not words.
      const words = list[3].replace(MAP_TASK_RE, "").replace(/\s*(?:→|->|⇒|=>)[^\n]*\[\[[^\n]*$/, "");
      const face = mapItemFace(words);
      if (!face.plain) continue;
      // The same item twice is one box; two items that only share a lead
      // ("**Example:** …") are two.
      const dedupe = `item:${mapPlainText(words).toLowerCase()}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      item = { kind: MAP_KIND_ITEM, title: face.title, plain: face.plain, summary: face.summary, summaryMd: face.summaryMd, color: "", ink: "", start: line.start, end: line.end, line: i, children: [] };
      out.push(item);
      const skip = new Set([face.plain.toLowerCase()]);
      const wordsAt = line.text.length - list[3].length + (list[3].length - list[3].replace(MAP_TASK_RE, "").length);
      mapEmphasisOn(words, face.leadEnd).forEach((leaf) => keep(leaf, item.children, line, skip, wordsAt));
      continue;
    }
    // Inside the item above: a sub-item, a line indented under it, or a line
    // straight after it with no blank between (a lazy continuation).
    const inItem = item && (list || /^[ \t]+\S/.test(line.text) || !blankSince);
    blankSince = false;
    if (MAP_ARROW_LINE_RE.test(line.text)) continue;
    if (inItem) {
      const skip = new Set([item.plain.toLowerCase()]);
      mapEmphasisOn(line.text).forEach((leaf) => keep(leaf, item.children, line, skip));
      continue;
    }
    item = null;
    baseIndent = null;
    // "**Work:** force times distance", "**Work** — …": a separator after the
    // bold words, or a colon inside them. "**Kinetic** and **potential** …"
    // is no lead.
    const leadMatch = MAP_BOLD_LEAD_RE.exec(line.text.trim());
    const lead = leadMatch && (/[:：]\s*$/.test(leadMatch[2]) || /^[ \t]*(?:[:：]|[—–-](?=\s))/.test(leadMatch[3])) ? leadMatch : null;
    mapEmphasisOn(line.text).forEach((leaf) => {
      const before = out.length;
      keep(leaf, out, line, new Set());
      // A paragraph that opens "**Term:** what it is": the term's summary.
      if (lead && out.length > before && leaf.at === line.text.indexOf(lead[1])) {
        const restMd = lead[3].replace(/^[ \t]*(?:[:：]|[—–-](?=\s))/, "");
        const rest = mapPlainText(restMd);
        if (rest) {
          out[out.length - 1].summary = mapFirstSentence(rest);
          out[out.length - 1].summaryMd = mapFirstSentenceMd(restMd);
        }
      }
    });
  }
  return out;
}

// ── Mentions ──────────────────────────────────────────────────────────────

function mapMentionEdges({ lines, sections, byKey, edges, sectionOfLine }) {
  const headings = sections.filter((node) => node.kind === "heading");
  if (headings.length < 2) return [];
  // The titles that can be mentioned, by their words joined with one space.
  const titles = new Map();
  headings.forEach((node) => {
    const words = mapMentionWords(node.plain);
    const joined = words.join(" ");
    if (!words.length || words.length > MAP_MENTION_MAX_WORDS || joined.length < MAP_MENTION_MIN_CHARS) return;
    if (MAP_MENTION_STOP_TITLES.has(joined) || /^\d+$/.test(joined)) return;
    if (!titles.has(joined)) titles.set(joined, []);
    titles.get(joined).push(node);
  });
  if (!titles.size) return [];
  const ancestors = (key) => {
    const out = new Set();
    let node = byKey.get(key);
    while (node && node.parent) { out.add(node.parent); node = byKey.get(node.parent); }
    return out;
  };
  const sectionOfNode = (key) => {
    let node = byKey.get(key);
    while (node && node.kind !== "heading" && node.kind !== "root") node = byKey.get(node.parent);
    return node ? node.key : null;
  };
  // Pairs a link already joins, as sections, either way round.
  const joined = new Set();
  edges.forEach((edge) => {
    if (edge.kind !== MAP_EDGE_LINK) return;
    const a = sectionOfNode(edge.from);
    const b = sectionOfNode(edge.to);
    if (a && b) { joined.add(`${a}\u0000${b}`); joined.add(`${b}\u0000${a}`); }
  });
  // Each section's mentions: target key → { at, end } of the first.
  const found = new Map();
  const users = new Map(); // title → sections using it
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.fence || mapIsBlank(line)) continue;
    const from = sectionOfLine[i];
    const section = byKey.get(from);
    if (!section || (section.kind === "heading" && i < section.ownFrom)) continue;
    // The words of the line, with where each is, links taken out.
    const textOnly = line.text.replace(MAP_LINK_RE, (m) => " ".repeat(m.length));
    const re = /[\p{L}\p{N}]+/gu;
    const tokens = [];
    let m;
    while ((m = re.exec(textOnly))) tokens.push({ w: m[0].toLowerCase(), at: m.index, end: m.index + m[0].length });
    for (let a = 0; a < tokens.length; a += 1) {
      let joinedWords = "";
      for (let n = 1; n <= MAP_MENTION_MAX_WORDS && a + n - 1 < tokens.length; n += 1) {
        joinedWords = n === 1 ? tokens[a].w : `${joinedWords} ${tokens[a + n - 1].w}`;
        const targets = titles.get(joinedWords);
        if (!targets) continue;
        if (!users.has(joinedWords)) users.set(joinedWords, new Set());
        users.get(joinedWords).add(from);
        targets.forEach((target) => {
          if (!found.has(from)) found.set(from, new Map());
          const mine = found.get(from);
          if (!mine.has(target.key)) mine.set(target.key, { at: line.start + tokens[a].at, end: line.start + tokens[a + n - 1].end, words: joinedWords });
        });
      }
    }
  }
  const sectionCount = sections.length;
  const out = [];
  for (const [from, targets] of found) {
    const fromAncestors = ancestors(from);
    const candidates = [];
    for (const [to, where] of targets) {
      if (to === from || fromAncestors.has(to) || ancestors(to).has(from)) continue;
      if (joined.has(`${from}\u0000${to}`)) continue;
      const share = (users.get(where.words)?.size || 0) / sectionCount;
      if (sectionCount >= 5 && share > MAP_MENTION_COMMON_SHARE) continue;
      candidates.push({ kind: MAP_EDGE_MENTION, from, to, label: "", at: where.at, end: where.end, words: where.words });
    }
    // Longer titles say more: those first.
    candidates.sort((x, y) => y.words.length - x.words.length || x.at - y.at);
    out.push(...candidates.slice(0, MAP_MENTION_CAP_PER_SECTION));
  }
  // A mention both ways is one line.
  const seenPairs = new Set();
  return out.filter((edge) => {
    const key = [edge.from, edge.to].sort().join("\u0000");
    if (seenPairs.has(key)) return false;
    seenPairs.add(key);
    return true;
  }).slice(0, MAP_MENTION_TOTAL_CAP);
}

// ── Asking the model ──────────────────────────────────────────────────────

// Keys of `key` and everything under it.
export function mapSubtreeKeys(model, key) {
  const out = [];
  const walk = (k) => {
    const node = model.byKey.get(k);
    if (!node) return;
    out.push(k);
    node.children.forEach(walk);
  };
  walk(key);
  return out;
}

// The branches a Map opens folded at when its reader has folded none by hand: a
// Map of up to MAP_OPEN_MAX_BOXES boxes none; a bigger one every branch at the
// deepest level — counted from the centre, not by the headings' own #s — that
// leaves no more than that many on screen, and always at least the first level.
// `leaves`: whether items, terms and highlights are drawn at all.
export function mapDefaultFolds(model, { leaves = true } = {}) {
  const depths = new Map();
  const perDepth = [];
  const walk = (key, depth) => {
    const node = model.byKey.get(key);
    if (!node || (!leaves && MAP_LEAF_KINDS.includes(node.kind))) return;
    depths.set(key, depth);
    perDepth[depth] = (perDepth[depth] || 0) + 1;
    node.children.forEach((child) => walk(child, depth + 1));
  };
  walk(model.centerKey, 0);
  if (depths.size <= MAP_OPEN_MAX_BOXES) return [];
  let open = 1;
  let shown = perDepth[0] + (perDepth[1] || 0);
  while (perDepth[open + 1] && shown + perDepth[open + 1] <= MAP_OPEN_MAX_BOXES) {
    open += 1;
    shown += perDepth[open];
  }
  return [...depths].filter(([key, depth]) => depth === open && model.byKey.get(key).children.some((child) => depths.has(child))).map(([key]) => key);
}

// Whether a box's summary is drawn. A summary that is the section's opening
// list says again what its item boxes beside it already say, so it is left off
// while they are drawn; with the leaves hidden it is the section's words.
export function mapSummaryShown(node, model, visible) {
  if (!node?.summary) return false;
  if (!node.summaryFromList) return true;
  return !(node.children || []).some((key) => model.byKey.get(key)?.kind === MAP_KIND_ITEM && visible(key));
}

// The text a [[#…]] link to `node` is written with: the heading's words, or the
// leaf's. sanitizeNoteLinkLabel's rule (src/notes/link-picker.js): no brackets,
// no pipes, no line breaks.
export function mapLinkTargetText(node) {
  return String(node?.plain || "").replace(/[[\]|\n]+/g, " ").replace(/\s+/g, " ").trim();
}

// ── Finding a box again in the rendered Notes ─────────────────────────────
//
// A press on a box takes the Notes to it by searching what the Notes SHOW for
// its words (findRenderedNoteRange, src/notes/anchors.js). Searching for the
// markdown's own words failed for every box but a heading: a bullet's "- " or
// "1. " or "[ ] " is drawn as a marker, never as text; a coloured or underlined
// word kept half its tag; a [[#link]] and $maths$ are drawn as something else.
// So the search is given the line as a reader sees it, from where the box
// starts, and then shorter and surer forms of it, last of all the box's own
// words. The first one the Notes hold wins.

// What starts a line without being drawn as words: quote and callout >,
// a heading's #, a list marker and a task box.
const MAP_JUMP_LEAD_RE = /^[ \t]*(?:>[ \t]?)*[ \t]*(?:#{1,6}[ \t]+)?(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?(?:\[[ xX]\][ \t]+)?/;
// Where the drawn words stop being the written ones: maths, code, links to
// other notes, footnotes, cloze, pictures.
const MAP_JUMP_RISKY_RE = /\$|`|\[\[|\[\^|\{\{|!\[|<img\b/i;
export const MAP_JUMP_NEEDLE_MAX = 80;
export const MAP_JUMP_PREFIX_MAX = 40;

export function mapJumpNeedles(source, node) {
  const text = String(source || "");
  const at = Math.max(0, Math.min(Number(node?.start) || 0, text.length));
  let end = text.indexOf("\n", at);
  if (end === -1) end = text.length;
  const line = text.slice(at, end).replace(/\r$/, "").replace(MAP_JUMP_LEAD_RE, "");
  const out = [];
  const add = (value, max = MAP_JUMP_NEEDLE_MAX) => {
    const words = String(value || "").replace(/…$/, "").replace(/\s+/g, " ").trim().slice(0, max).trim();
    if (words.length >= 2 && !out.includes(words)) out.push(words);
  };
  const whole = mapPlainText(line);
  add(whole);
  const risky = MAP_JUMP_RISKY_RE.exec(line);
  if (risky) {
    const safe = mapPlainText(line.slice(0, risky.index));
    if (safe.length >= 4) add(safe);
  }
  add(whole, MAP_JUMP_PREFIX_MAX);
  add(node?.plain);
  add(mapPlainText(node?.title));
  return out;
}

// Where the words set apart at `at` end in the markdown — after their closing
// ** or __ or </mark>, </span>, </u> — so that a jump into the editor can light
// just them. -1 when nothing set apart starts there.
const MAP_JUMP_WORD_RE = /^(?:(\*\*|__)(?=\S)[^\n]*?\S\1|<(mark|span|u)\b[^>]*>[^\n]*?<\/\2>)/i;

export function mapJumpWordEnd(source, at) {
  const m = MAP_JUMP_WORD_RE.exec(String(source || "").slice(at, at + 400));
  return m ? at + m[0].length : -1;
}
