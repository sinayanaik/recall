// What Live editing draws, decided without a DOM: the syntax tree and the
// selection go in, a list of plain specs comes out, and live-decorations.js
// turns each spec into a CodeMirror decoration. Kept pure so the rules can be
// checked in Node (tools/live-editor-check.mjs) — "is the ## hidden off the
// caret's line and shown on it" is a question about these specs, not pixels.
//
// ── The one rule ──────────────────────────────────────────────────────────
//
// Markdown's own marks (#, **, `, [[ ]], > [!tip], - [ ], <mark …>) are hidden
// on every line the selection does not touch and shown on the lines it does —
// so the text you are writing is always the text that will be saved, and the
// rest of the page reads as it will in reading. Blocks that only make sense
// drawn whole (a table, a diagram, a $$ block, an HTML block, a picture on its
// own line) are drawn by the reading renderer itself until the selection
// touches any line of them; see liveBlockSpecs.
//
// ── Specs ─────────────────────────────────────────────────────────────────
//
//   { kind: "hide",   from, to }                       the text is not drawn
//   { kind: "mark",   from, to, cls, attrs? }          the text is styled
//   { kind: "line",   at, cls, attrs? }                its whole line is styled
//   { kind: "widget", from, to, widget }               drawn as something else
//   { kind: "block",  from, to, source, block }        (liveBlockSpecs only)
//   { kind: "code",   from, to, lang }                 a fence's code, to colour
//
// `widget` is { type, … } and says what to draw: bullet, checkbox, notelink,
// math, image, callout-icon, hr, heading-number. A widget whose `from` and
// `to` are the same is put in at that point rather than over any text.
// Nothing here builds HTML.

import { parseCalloutMarker } from "../../render/callout-types.js?v=__BUILD__";
import { inferCodeLanguage, normalizeCodeLanguage } from "../../render/code-language.js?v=__BUILD__";

// Every node type whose text a block widget draws. The walk does not go inside
// them for inline marks: when the widget is up they are not drawn, and when the
// caret is in them they are shown as the Markdown they are.
const LIVE_BLOCK_NODES = new Set(["Table", "MathBlock", "HTMLBlock"]);
const LIVE_DIAGRAM_INFO_RE = /\b(?:mermaid|nomnoml)\b/i;
// A ```math fence is display maths (src/render/preprocess.js isMathFenceInfo,
// written out here because that module cannot load outside a page).
const LIVE_MATH_FENCE_INFO_RE = /^\s*math(?:\s|$)/i;
const LIVE_CALLOUT_MARKER_RE = /^[ \t]{0,3}\[![A-Za-z][\w-]*\][+-]?[ \t]*/;

// Inline HTML Recall writes, and what each pair means once its tags are hidden.
// Anything not listed keeps its tags on screen: an unknown tag is not ours to
// interpret, and hiding it would make text disappear for no visible reason.
const LIVE_HTML_PAIRS = {
  mark: "cm-live-mark",
  u: "cm-live-underline",
  ins: "cm-live-underline",
  kbd: "cm-live-kbd",
  del: "cm-live-strike",
  s: "cm-live-strike",
  strike: "cm-live-strike",
  b: "cm-live-strong",
  strong: "cm-live-strong",
  i: "cm-live-em",
  em: "cm-live-em",
  sub: "cm-live-sub",
  sup: "cm-live-sup",
  small: "cm-live-small",
  span: "",
  font: ""
};
const LIVE_HTML_TAG_RE = /^<(\/?)([a-zA-Z][\w-]*)((?:\s[^<>]*?)?)\s*(\/?)>$/;
// Only these style properties reach the editor, and only with plain values —
// the same short list the formatting tools write (colour, highlight, font).
const LIVE_STYLE_KEEP = new Set(["color", "background-color", "background", "font-family"]);
const LIVE_STYLE_VALUE_RE = /^[#\w\s,.'"%()-]{1,80}$/;
const LIVE_HIGHLIGHT_COLOURS = new Set(["yellow", "green", "blue", "pink", "orange", "purple"]);

// Does any selection range touch [from, to]? Inclusive at both ends, so a
// caret at the very end of a line counts as on it.
export function liveTouches(ranges, from, to) {
  for (const range of ranges) {
    if (range.from <= to && range.to >= from) return true;
  }
  return false;
}

function liveAttr(source, name) {
  const found = source.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i"));
  return found ? (found[1] ?? found[2] ?? found[3] ?? "") : null;
}

// style="…" filtered down to what the editor will draw.
export function liveSafeStyle(style) {
  if (!style) return "";
  const kept = [];
  for (const part of String(style).split(";")) {
    const colon = part.indexOf(":");
    if (colon < 0) continue;
    const name = part.slice(0, colon).trim().toLowerCase();
    const value = part.slice(colon + 1).trim();
    if (!LIVE_STYLE_KEEP.has(name) || !LIVE_STYLE_VALUE_RE.test(value) || /url\s*\(|expression/i.test(value)) continue;
    kept.push(`${name}: ${value}`);
  }
  return kept.join("; ");
}

// What an opening tag means: a class and attributes for the text between, or
// null when it is not a tag the editor draws.
export function liveHtmlTagStyle(name, attrs) {
  const tag = name.toLowerCase();
  if (!(tag in LIVE_HTML_PAIRS)) return null;
  const out = { cls: LIVE_HTML_PAIRS[tag], attrs: {} };
  if (tag === "mark") {
    const colour = (liveAttr(attrs, "data-color") || "yellow").toLowerCase();
    out.attrs["data-color"] = LIVE_HIGHLIGHT_COLOURS.has(colour) ? colour : "yellow";
  }
  const style = [];
  const inline = liveSafeStyle(liveAttr(attrs, "style"));
  if (inline) style.push(inline);
  if (tag === "font") {
    const colour = liveAttr(attrs, "color");
    if (colour && LIVE_STYLE_VALUE_RE.test(colour)) style.push(`color: ${colour}`);
    const face = liveAttr(attrs, "face");
    if (face && LIVE_STYLE_VALUE_RE.test(face)) style.push(`font-family: ${face}`);
  }
  if (style.length) out.attrs.style = style.join("; ");
  // A bare <span> or <font> that changes nothing is still a pair to hide.
  if (!out.cls) out.cls = "cm-live-html";
  return out;
}

export function parseLiveHtmlTag(text) {
  const found = String(text).match(LIVE_HTML_TAG_RE);
  if (!found) return null;
  return { closing: found[1] === "/", name: found[2].toLowerCase(), attrs: found[3] || "", selfClosing: found[4] === "/" };
}

// A callout's head line: what the marker is and where its text sits. `offset`
// is where the line's text starts after the quote marks.
export function liveCalloutHead(lineText, offset) {
  const rest = lineText.slice(offset);
  const callout = parseCalloutMarker(rest);
  if (!callout) return null;
  const marker = rest.match(LIVE_CALLOUT_MARKER_RE);
  return { callout, markerFrom: offset, markerTo: offset + (marker ? marker[0].length : 0) };
}

function liveChildren(node) {
  const out = [];
  for (let child = node.firstChild; child; child = child.nextSibling) out.push(child);
  return out;
}

// The first position at or after `pos` that is not a space or tab.
function liveSkipSpaces(doc, pos, limit) {
  let at = pos;
  while (at < limit) {
    const ch = doc.sliceString(at, at + 1);
    if (ch !== " " && ch !== "\t") break;
    at += 1;
  }
  return at;
}

// ── Inline and line specs, for the visible part of the document ───────────
//
//   doc     { length, lineAt(pos) → {from, to, number, text}, sliceString }
//           — a CodeMirror Text, or anything with the same four members
//   tree    the @lezer/markdown tree (live-language.js)
//   ranges  the selection, [{from, to}]
//   from/to the span to decorate (CodeMirror's visible ranges)
//   headings  optional Map(line start → { number, typedNumber }) for the whole
//           note, worked out the way the contents drawer works it out (see
//           liveHeadingNumbers in live-decorations.js). Each heading in it gets
//           its section number drawn in front of it — an empty widget the
//           stylesheet draws only while ◐ Notes → Number headings is on — and,
//           off the caret's line, a number typed into it is marked
//           `heading-typed-number`, which the same setting hides.
export function liveSpecs({ doc, tree, ranges, from = 0, to = doc.length, headings = null }) {
  const specs = [];
  const lineActive = new Map();
  const active = (pos) => {
    const line = doc.lineAt(pos);
    let hit = lineActive.get(line.from);
    if (hit === undefined) {
      hit = liveTouches(ranges, line.from, line.to);
      lineActive.set(line.from, hit);
    }
    return hit;
  };
  const spanActive = (a, b) => {
    const first = doc.lineAt(a);
    const last = doc.lineAt(Math.max(a, b));
    return liveTouches(ranges, first.from, last.to);
  };
  const dim = (a, b) => { if (b > a) specs.push({ kind: "mark", from: a, to: b, cls: "cm-live-syntax" }); };
  const hideOrDim = (a, b, isActive) => {
    if (b <= a) return;
    if (isActive) dim(a, b);
    else specs.push({ kind: "hide", from: a, to: b });
  };
  // The drawn number at `at` (where the heading's own text, or its #s, begin)
  // and the typed one after `textFrom`, for the heading whose first line is
  // `line`.
  const headingNumber = (line, at, textFrom, isActive) => {
    const entry = headings?.get(line.from);
    if (!entry?.number) return;
    specs.push({ kind: "widget", from: at, to: at, widget: { type: "heading-number", number: entry.number } });
    const typed = entry.typedNumber || "";
    if (!typed || isActive) return;
    if (doc.sliceString(textFrom, Math.min(line.to, textFrom + typed.length)) !== typed) return;
    specs.push({ kind: "mark", from: textFrom, to: textFrom + typed.length, cls: "heading-typed-number" });
  };
  const eachLine = (a, b, fn) => {
    let pos = a;
    for (;;) {
      const line = doc.lineAt(pos);
      fn(line);
      if (line.to >= b || line.to >= doc.length) break;
      pos = line.to + 1;
    }
  };

  tree.iterate({
    from,
    to,
    enter(ref) {
      const name = ref.name;
      const node = ref.node;

      if (LIVE_BLOCK_NODES.has(name)) {
        eachLine(ref.from, ref.to, (line) => specs.push({ kind: "line", at: line.from, cls: name === "Table" ? "cm-live-table-src" : "cm-live-math-src-block" }));
        return false;
      }

      if (/^ATXHeading[1-6]$/.test(name)) {
        const level = Number(name.slice(-1));
        const line = doc.lineAt(ref.from);
        specs.push({ kind: "line", at: line.from, cls: `cm-live-heading cm-live-h${level}` });
        const isActive = active(ref.from);
        const headerMarks = liveChildren(node).filter((c) => c.name === "HeaderMark");
        if (headerMarks[0]) headingNumber(line, headerMarks[0].from, liveSkipSpaces(doc, headerMarks[0].to, ref.to), isActive);
        headerMarks.forEach((child, index) => {
          // The opening #s take the space after them; a closing run takes the
          // space before it.
          if (index === 0) {
            hideOrDim(child.from, liveSkipSpaces(doc, child.to, ref.to), isActive);
          } else {
            let start = child.from;
            while (start > ref.from && doc.sliceString(start - 1, start) === " ") start -= 1;
            hideOrDim(start, child.to, isActive);
          }
        });
        liveHtmlPairs(node, doc, specs, spanActive);
        return true;
      }

      if (name === "SetextHeading1" || name === "SetextHeading2") {
        const level = name.endsWith("1") ? 1 : 2;
        const marks = liveChildren(node).filter((c) => c.name === "HeaderMark");
        const underline = marks[marks.length - 1];
        const textFrom = liveSkipSpaces(doc, ref.from, ref.to);
        headingNumber(doc.lineAt(ref.from), textFrom, textFrom, spanActive(ref.from, ref.to));
        eachLine(ref.from, underline ? underline.from - 1 : ref.to, (line) => {
          specs.push({ kind: "line", at: line.from, cls: `cm-live-heading cm-live-h${level}` });
        });
        if (underline) {
          const line = doc.lineAt(underline.from);
          if (!liveTouches(ranges, line.from, line.to) && !spanActive(ref.from, ref.to)) {
            specs.push({ kind: "hide", from: line.from, to: line.to });
            specs.push({ kind: "line", at: line.from, cls: "cm-live-collapsed" });
          } else dim(underline.from, underline.to);
        }
        liveHtmlPairs(node, doc, specs, spanActive);
        return true;
      }

      if (name === "Emphasis" || name === "StrongEmphasis" || name === "Strikethrough") {
        const cls = name === "Emphasis" ? "cm-live-em" : name === "StrongEmphasis" ? "cm-live-strong" : "cm-live-strike";
        specs.push({ kind: "mark", from: ref.from, to: ref.to, cls });
        const isActive = spanActive(ref.from, ref.to);
        for (const child of liveChildren(node)) {
          if (child.name === "EmphasisMark" || child.name === "StrikethroughMark") hideOrDim(child.from, child.to, isActive);
        }
        return true;
      }

      if (name === "InlineCode") {
        specs.push({ kind: "mark", from: ref.from, to: ref.to, cls: "cm-live-code" });
        const isActive = spanActive(ref.from, ref.to);
        for (const child of liveChildren(node)) {
          if (child.name === "CodeMark") hideOrDim(child.from, child.to, isActive);
        }
        return false;
      }

      if (name === "Link" || name === "Image") {
        const kids = liveChildren(node);
        const url = kids.find((c) => c.name === "URL");
        const marks = kids.filter((c) => c.name === "LinkMark");
        // [text] alone, or [text][ref]: nothing to follow from here, and a
        // callout's "[!tip]" is one of these. Left as written.
        if (!url || marks.length < 2) return name === "Link";
        const isActive = spanActive(ref.from, ref.to);
        const href = doc.sliceString(url.from, url.to);
        if (name === "Image") {
          // A picture on a line of its own is a block (liveBlockSpecs).
          const para = node.parent;
          if (para?.name === "Paragraph" && para.parent?.name === "Document" && liveImageOnly(para, doc)) return false;
          if (isActive) {
            dim(ref.from, ref.to);
            return false;
          }
          const textFrom = marks[0].to;
          const textTo = marks[1].from;
          specs.push({ kind: "widget", from: ref.from, to: ref.to, widget: { type: "image", source: doc.sliceString(ref.from, ref.to), alt: doc.sliceString(textFrom, textTo), src: href } });
          return false;
        }
        const textFrom = marks[0].to;
        const textTo = marks[1].from;
        specs.push({ kind: "mark", from: textFrom, to: textTo, cls: "cm-live-link", attrs: { "data-href": href } });
        if (isActive) {
          dim(ref.from, textFrom);
          dim(textTo, ref.to);
          specs.push({ kind: "mark", from: url.from, to: url.to, cls: "cm-live-url" });
        } else {
          specs.push({ kind: "hide", from: ref.from, to: textFrom });
          specs.push({ kind: "hide", from: textTo, to: ref.to });
        }
        return true;
      }

      if (name === "Autolink" || name === "URL") {
        const inner = name === "Autolink" ? liveChildren(node).find((c) => c.name === "URL") : node;
        const href = inner ? doc.sliceString(inner.from, inner.to) : "";
        specs.push({ kind: "mark", from: ref.from, to: ref.to, cls: "cm-live-link", attrs: { "data-href": href } });
        return false;
      }

      if (name === "NoteLink") {
        const kids = liveChildren(node);
        const pipe = kids.find((c) => c.name === "NoteLinkPipe");
        const innerFrom = ref.from + 2;
        const innerTo = ref.to - 2;
        const title = doc.sliceString(innerFrom, pipe ? pipe.from : innerTo).trim();
        const target = pipe ? doc.sliceString(pipe.to, innerTo).trim() : "";
        if (spanActive(ref.from, ref.to)) {
          specs.push({ kind: "mark", from: ref.from, to: ref.to, cls: "cm-live-notelink-src" });
          dim(ref.from, innerFrom);
          if (pipe) dim(pipe.from, innerTo);
          dim(innerTo, ref.to);
        } else {
          specs.push({ kind: "widget", from: ref.from, to: ref.to, widget: { type: "notelink", title, target } });
        }
        return false;
      }

      if (name === "Cloze") {
        specs.push({ kind: "mark", from: ref.from, to: ref.to, cls: "cm-live-cloze" });
        const isActive = spanActive(ref.from, ref.to);
        hideOrDim(ref.from, ref.from + 2, isActive);
        hideOrDim(ref.to - 2, ref.to, isActive);
        return true;
      }

      if (name === "InlineMath") {
        const marks = liveChildren(node).filter((c) => c.name === "MathMark");
        const open = marks[0];
        const close = marks[marks.length - 1];
        if (!open || !close || open === close) return false;
        if (spanActive(ref.from, ref.to)) {
          specs.push({ kind: "mark", from: ref.from, to: ref.to, cls: "cm-live-math-src" });
          dim(open.from, open.to);
          dim(close.from, close.to);
        } else {
          specs.push({ kind: "widget", from: ref.from, to: ref.to, widget: { type: "math", tex: doc.sliceString(open.to, close.from), display: /^(?:\$\$|\\\[)$/.test(doc.sliceString(open.from, open.to)) } });
        }
        return false;
      }

      if (name === "ListItem") {
        const kids = liveChildren(node);
        const mark = kids.find((c) => c.name === "ListMark");
        if (!mark) return true;
        const bullet = node.parent?.name === "BulletList";
        const task = kids.find((c) => c.name === "Task");
        const marker = task ? liveChildren(task).find((c) => c.name === "TaskMarker") : null;
        const isActive = active(mark.from);
        if (marker) {
          const checked = /x/i.test(doc.sliceString(marker.from, marker.to));
          if (checked) specs.push({ kind: "mark", from: liveSkipSpaces(doc, marker.to, task.to), to: task.to, cls: "cm-live-task-done" });
          if (isActive) {
            specs.push({ kind: "mark", from: mark.from, to: mark.to, cls: "cm-live-list-mark" });
            dim(marker.from, marker.to);
          } else {
            // "- [ ] " becomes one checkbox. An ordered to-do keeps its number.
            if (bullet) specs.push({ kind: "hide", from: mark.from, to: marker.from });
            specs.push({ kind: "widget", from: marker.from, to: marker.to, widget: { type: "checkbox", checked, at: marker.from + 1 } });
          }
          return true;
        }
        if (bullet && !isActive) {
          specs.push({ kind: "widget", from: mark.from, to: mark.to, widget: { type: "bullet" } });
        } else {
          specs.push({ kind: "mark", from: mark.from, to: mark.to, cls: "cm-live-list-mark" });
        }
        return true;
      }

      if (name === "Blockquote") {
        // A nested quote is handled by its outermost one.
        if (node.parent?.name === "Blockquote") return true;
        const first = doc.lineAt(ref.from);
        // The quote marks on the first line, then what follows them.
        let offset = ref.from - first.from;
        const prefix = first.text.slice(offset).match(/^(?:>[ \t]?)+/);
        if (prefix) offset += prefix[0].length;
        const head = liveCalloutHead(first.text, offset);
        const rgb = head ? head.callout.color.join(", ") : "";
        let lineIndex = 0;
        eachLine(ref.from, ref.to, (line) => {
          const depth = (line.text.match(/^[ \t]{0,3}((?:>[ \t]?)+)/)?.[1].match(/>/g) || []).length || 1;
          const attrs = { "data-quote-depth": String(Math.min(depth, 6)) };
          if (head) {
            attrs.style = `--callout-rgb: ${rgb}`;
            attrs["data-callout"] = head.callout.type;
          }
          let cls = head ? "cm-live-quote cm-live-callout" : "cm-live-quote";
          if (head && lineIndex === 0) cls += " cm-live-callout-head";
          specs.push({ kind: "line", at: line.from, cls, attrs });
          lineIndex += 1;
        });
        if (head) {
          const isActive = active(first.from);
          const markerFrom = first.from + head.markerFrom;
          const markerTo = first.from + head.markerTo;
          if (isActive) {
            dim(markerFrom, markerTo);
          } else {
            specs.push({ kind: "widget", from: markerFrom, to: markerTo, widget: { type: "callout-icon", icon: head.callout.icon, label: head.callout.titleGiven ? "" : head.callout.title, callout: head.callout.type } });
          }
          if (markerTo < first.to) specs.push({ kind: "mark", from: markerTo, to: first.to, cls: "cm-live-callout-title" });
        }
        return true;
      }

      if (name === "QuoteMark") {
        const line = doc.lineAt(ref.from);
        let end = ref.to;
        if (doc.sliceString(end, end + 1) === " ") end += 1;
        hideOrDim(ref.from, end, active(line.from));
        return false;
      }

      if (name === "HorizontalRule") {
        const line = doc.lineAt(ref.from);
        if (active(line.from)) dim(ref.from, ref.to);
        else {
          specs.push({ kind: "line", at: line.from, cls: "cm-live-hr" });
          specs.push({ kind: "hide", from: ref.from, to: ref.to });
        }
        return false;
      }

      if (name === "FencedCode" || name === "CodeBlock") {
        const lines = [];
        eachLine(ref.from, ref.to, (line) => lines.push(line));
        lines.forEach((line, index) => {
          let cls = "cm-live-codeblock";
          if (index === 0) cls += " cm-live-codeblock-first";
          if (index === lines.length - 1) cls += " cm-live-codeblock-last";
          specs.push({ kind: "line", at: line.from, cls });
        });
        const children = liveChildren(node);
        for (const child of children) {
          if (child.name === "CodeMark" || child.name === "CodeInfo") dim(child.from, child.to);
        }
        // The code itself, for the DOM side to colour with Prism (see
        // liveCodeTokenSpecs). A diagram's fence is not code to colour.
        const info = children.find((c) => c.name === "CodeInfo");
        const infoText = info ? doc.sliceString(info.from, info.to) : "";
        const body = children.find((c) => c.name === "CodeText");
        if (body && body.to > body.from && !LIVE_DIAGRAM_INFO_RE.test(infoText)) {
          specs.push({ kind: "code", from: body.from, to: body.to, lang: liveCodeLanguage(infoText) });
        }
        return false;
      }

      if (name === "Paragraph" || name === "Task") {
        liveHtmlPairs(node, doc, specs, spanActive);
        return true;
      }

      return true;
    }
  });
  return specs;
}

// <mark data-color="green">…</mark> and the rest, inside one paragraph: each
// opening tag paired with its closing one, both hidden off the caret's lines,
// and the text between them drawn the way the pair says.
function liveHtmlPairs(container, doc, specs, spanActive) {
  const tags = [];
  container.cursor().iterate((ref) => {
    if (ref.name === "HTMLTag") {
      tags.push({ from: ref.from, to: ref.to });
      return false;
    }
    return true;
  });
  if (!tags.length) return;
  const stack = [];
  for (const tag of tags) {
    const parsed = parseLiveHtmlTag(doc.sliceString(tag.from, tag.to));
    if (!parsed || parsed.selfClosing) continue;
    if (!parsed.closing) {
      const style = liveHtmlTagStyle(parsed.name, parsed.attrs);
      if (style) stack.push({ name: parsed.name, open: tag, style });
      continue;
    }
    // The nearest open tag of the same name; anything opened after it and
    // never closed is left as written.
    let index = stack.length - 1;
    while (index >= 0 && stack[index].name !== parsed.name) index -= 1;
    if (index < 0) continue;
    const opened = stack[index];
    stack.length = index;
    const spec = { kind: "mark", from: opened.open.to, to: tag.from, cls: opened.style.cls };
    if (Object.keys(opened.style.attrs).length) spec.attrs = opened.style.attrs;
    if (spec.to > spec.from) specs.push(spec);
    const isActive = spanActive(opened.open.from, tag.to);
    if (isActive) {
      specs.push({ kind: "mark", from: opened.open.from, to: opened.open.to, cls: "cm-live-syntax" });
      specs.push({ kind: "mark", from: tag.from, to: tag.to, cls: "cm-live-syntax" });
    } else {
      specs.push({ kind: "hide", from: opened.open.from, to: opened.open.to });
      specs.push({ kind: "hide", from: tag.from, to: tag.to });
    }
  }
}

// ── Blocks the reading renderer draws ────────────────────────────────────
//
// Whole document, because CodeMirror takes block decorations from the editor
// state rather than from the visible part. Only blocks that start a line of
// their own at the top level: one inside a quote or a list carries the quote's
// "> " on every line, which the renderer would read as something else — those
// stay as Markdown (styled) rather than be drawn wrong.
//
//   block: "table" | "math" | "html" | "diagram" | "code" | "image"
export function liveBlockSpecs({ doc, tree, ranges }) {
  const blocks = [];
  const top = tree.topNode;
  for (let node = top.firstChild; node; node = node.nextSibling) {
    let block = null;
    if (node.name === "Table") block = "table";
    else if (node.name === "MathBlock") block = "math";
    else if (node.name === "HTMLBlock") block = "html";
    else if (node.name === "FencedCode") {
      const info = liveChildren(node).find((c) => c.name === "CodeInfo");
      // A diagram or a ```math formula is drawn; any other fence is drawn as reading draws code —
      // coloured, with its language and Copy — until the caret goes in.
      const infoText = info ? doc.sliceString(info.from, info.to) : "";
      block = LIVE_DIAGRAM_INFO_RE.test(infoText) ? "diagram" : LIVE_MATH_FENCE_INFO_RE.test(infoText) ? "math" : "code";
    } else if (node.name === "Paragraph" && liveImageOnly(node, doc)) block = "image";
    if (!block) continue;
    const first = doc.lineAt(node.from);
    const last = doc.lineAt(node.to);
    // From the start of its first line to the end of its last: CodeMirror
    // will only replace whole lines with a block.
    if (liveTouches(ranges, first.from, last.to)) continue;
    blocks.push({ kind: "block", from: first.from, to: last.to, block, source: doc.sliceString(first.from, last.to) });
  }
  return blocks;
}

// A paragraph that is nothing but pictures (and the spaces or line breaks
// between them): reading draws it as a picture, so Live editing does too.
function liveImageOnly(paragraph, doc) {
  let images = 0;
  let pos = paragraph.from;
  for (let child = paragraph.firstChild; child; child = child.nextSibling) {
    if (doc.sliceString(pos, child.from).trim()) return false;
    if (child.name === "Image") images += 1;
    else if (child.name === "HTMLTag" && /^<br\s*\/?>$/i.test(doc.sliceString(child.from, child.to))) { /* a break between pictures */ }
    else return false;
    pos = child.to;
  }
  return images > 0 && !doc.sliceString(pos, paragraph.to).trim();
}

// ── Code, coloured while it is being written ──────────────────────────────
//
// Off the caret a fence is drawn by the reading renderer (liveBlockSpecs);
// on it the Markdown is shown, and its code is coloured with the same Prism
// grammar reading uses, as marks over the text rather than a drawing of it.

// The language a fence's info string names, in Prism's spelling ("py" →
// "python"); "" when it names none — the DOM side then guesses from the code,
// as reading does (liveGuessCodeLanguage).
export function liveCodeLanguage(info) {
  const word = String(info || "").trim().split(/[\s{]/)[0] || "";
  return normalizeCodeLanguage(word.replace(/^\./, ""));
}

export function liveGuessCodeLanguage(code) {
  return normalizeCodeLanguage(inferCodeLanguage(code));
}

// Prism's token stream for `code` (which starts at `from` in the document),
// as mark specs: one per run of text that has a token type, classed the way
// Prism classes its spans ("token keyword", "token string" …), so the same
// colours apply. Nested tokens are flattened to their innermost run, carrying
// every type on the way down — a `string` inside an `f-string` is both.
export function liveCodeTokenSpecs(stream, from) {
  const specs = [];
  let pos = from;
  const walk = (tokens, classes) => {
    for (const token of tokens) {
      if (typeof token === "string") {
        if (classes.length && token.length) specs.push({ kind: "mark", from: pos, to: pos + token.length, cls: `token ${classes.join(" ")}` });
        pos += token.length;
        continue;
      }
      const own = [token.type, ...(Array.isArray(token.alias) ? token.alias : token.alias ? [token.alias] : [])];
      const next = classes.concat(own.filter((c) => c && !classes.includes(c)));
      walk(Array.isArray(token.content) ? token.content : [token.content], next);
    }
  };
  walk(stream || [], []);
  return specs;
}
