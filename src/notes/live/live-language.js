// What Live editing reads Markdown as: CommonMark and GFM from @lezer/markdown,
// plus the four things Recall writes that neither knows —
//
//   [[a note link]]   [[Title|label]]          NoteLink, with NoteLinkMark ends
//   {{a cloze}}                                Cloze, with ClozeMark ends
//   $inline maths$    $$inline display$$       InlineMath, with MathMark ends
//   $$                                         MathBlock, with MathMark lines
//   a block of maths
//   $$
//
// Plain data for MarkdownParser.configure: no imports, so the Node check
// (tools/live-editor-check.mjs) and the editor build the same parser from it.
// The rules follow the renderer's, so a span the editor draws as maths is one
// reading draws as maths too:
//
//   • links: src/render/note-links.js NOTE_LINK_PATTERN — one line, no [ or ]
//     inside, the label before an optional "|".
//   • inline maths: src/render/math.js canOpenInlineDollar and
//     findInlineDollarClose — no space just inside either "$", not escaped,
//     never past a blank line (here: the end of the paragraph, which is the
//     same thing), and no further than INLINE_MATH_MAX_SPAN.

const LIVE_DOLLAR = 36;
const LIVE_OPEN_BRACKET = 91;
const LIVE_CLOSE_BRACKET = 93;
const LIVE_OPEN_BRACE = 123;
const LIVE_CLOSE_BRACE = 125;
const LIVE_BACKSLASH = 92;
const LIVE_NEWLINE = 10;

// The same bound as src/render/math.js INLINE_MATH_MAX_SPAN, for the same
// reason: prose that mentions money must not cost a scan to the paragraph's end
// for every "$".
const LIVE_INLINE_MATH_MAX = 1000;

function liveIsSpace(code) {
  return code === 32 || code === 9 || code === 10 || code === 13;
}

function liveEscaped(cx, pos) {
  let count = 0;
  for (let at = pos - 1; at >= cx.offset && cx.char(at) === LIVE_BACKSLASH; at -= 1) count += 1;
  return count % 2 === 1;
}

const liveNoteLinkParser = {
  name: "NoteLink",
  // Ahead of Link, or "[[x]]" would be read as a "[" and then a link "[x]".
  before: "Link",
  parse(cx, next, pos) {
    if (next !== LIVE_OPEN_BRACKET || cx.char(pos + 1) !== LIVE_OPEN_BRACKET) return -1;
    let sawText = false;
    let pipe = -1;
    for (let at = pos + 2; at < cx.end; at += 1) {
      const code = cx.char(at);
      if (code === LIVE_NEWLINE || code === LIVE_OPEN_BRACKET) return -1;
      if (code === 124 && pipe < 0) {
        if (!sawText) return -1;
        pipe = at;
        continue;
      }
      if (code === LIVE_CLOSE_BRACKET) {
        if (cx.char(at + 1) !== LIVE_CLOSE_BRACKET || !sawText) return -1;
        const children = [cx.elt("NoteLinkMark", pos, pos + 2)];
        if (pipe >= 0) children.push(cx.elt("NoteLinkPipe", pipe, pipe + 1));
        children.push(cx.elt("NoteLinkMark", at, at + 2));
        return cx.addElement(cx.elt("NoteLink", pos, at + 2, children));
      }
      if (pipe < 0 && !liveIsSpace(code)) sawText = true;
    }
    return -1;
  }
};

const liveClozeParser = {
  name: "Cloze",
  before: "Emphasis",
  parse(cx, next, pos) {
    if (next !== LIVE_OPEN_BRACE || cx.char(pos + 1) !== LIVE_OPEN_BRACE) return -1;
    for (let at = pos + 2; at < cx.end - 1; at += 1) {
      const code = cx.char(at);
      if (code === LIVE_NEWLINE) return -1;
      if (code === LIVE_CLOSE_BRACE && cx.char(at + 1) === LIVE_CLOSE_BRACE) {
        if (at === pos + 2) return -1;
        return cx.addElement(cx.elt("Cloze", pos, at + 2, [
          cx.elt("ClozeMark", pos, pos + 2),
          cx.elt("ClozeMark", at, at + 2)
        ]));
      }
    }
    return -1;
  }
};

const liveInlineMathParser = {
  name: "InlineMath",
  before: "Emphasis",
  parse(cx, next, pos) {
    if (next !== LIVE_DOLLAR || liveEscaped(cx, pos)) return -1;
    const limit = Math.min(cx.end, pos + LIVE_INLINE_MATH_MAX);
    // $$…$$ inside a line: display maths written inline.
    if (cx.char(pos + 1) === LIVE_DOLLAR) {
      for (let at = pos + 2; at < limit - 1; at += 1) {
        if (cx.char(at) === LIVE_DOLLAR && cx.char(at + 1) === LIVE_DOLLAR && !liveEscaped(cx, at)) {
          if (at === pos + 2) return -1;
          return cx.addElement(cx.elt("InlineMath", pos, at + 2, [
            cx.elt("MathMark", pos, pos + 2),
            cx.elt("MathMark", at, at + 2)
          ]));
        }
      }
      return -1;
    }
    const first = cx.char(pos + 1);
    if (first < 0 || liveIsSpace(first)) return -1;
    for (let at = pos + 1; at < limit; at += 1) {
      if (cx.char(at) !== LIVE_DOLLAR) continue;
      const before = cx.char(at - 1);
      if (cx.char(at + 1) !== LIVE_DOLLAR && !liveIsSpace(before) && !liveEscaped(cx, at)) {
        return cx.addElement(cx.elt("InlineMath", pos, at + 1, [
          cx.elt("MathMark", pos, pos + 1),
          cx.elt("MathMark", at, at + 1)
        ]));
      }
    }
    return -1;
  }
};

// "$$" opening a line (after any quote or list markup), to the next line that
// has a "$$" — or to the end of its container, like an unclosed fence.
function liveMathBlockStart(line) {
  return line.next === LIVE_DOLLAR && line.text.charCodeAt(line.pos + 1) === LIVE_DOLLAR;
}

const liveMathBlockParser = {
  name: "MathBlock",
  before: "FencedCode",
  parse(cx, line) {
    if (!liveMathBlockStart(line)) return false;
    const from = cx.lineStart + line.pos;
    const marks = [cx.elt("MathMark", from, from + 2)];
    const restOpen = line.text.slice(line.pos + 2);
    const closeHere = restOpen.lastIndexOf("$$");
    // "$$ x^2 $$" on one line.
    if (closeHere >= 0 && restOpen.slice(closeHere + 2).trim() === "" && restOpen.slice(0, closeHere).trim() !== "") {
      const at = cx.lineStart + line.pos + 2 + closeHere;
      marks.push(cx.elt("MathMark", at, at + 2));
      const to = cx.lineStart + line.text.length;
      cx.nextLine();
      cx.addElement(cx.elt("MathBlock", from, to, marks));
      return true;
    }
    let to = cx.lineStart + line.text.length;
    while (cx.nextLine() && line.depth >= cx.stack.length) {
      for (const marker of line.markers) marks.push(marker);
      to = cx.lineStart + line.text.length;
      const close = line.text.indexOf("$$", line.pos);
      if (close >= 0) {
        marks.push(cx.elt("MathMark", cx.lineStart + close, cx.lineStart + close + 2));
        cx.nextLine();
        break;
      }
    }
    cx.addElement(cx.elt("MathBlock", from, to, marks));
    return true;
  },
  // A "$$" line ends the paragraph above it, as it does in reading.
  endLeaf(cx, line) {
    return liveMathBlockStart(line);
  }
};

export const LIVE_MARKDOWN_EXTENSION = {
  defineNodes: [
    "NoteLink", "NoteLinkMark", "NoteLinkPipe",
    "Cloze", "ClozeMark",
    "InlineMath", "MathMark",
    { name: "MathBlock", block: true }
  ],
  parseInline: [liveNoteLinkParser, liveClozeParser, liveInlineMathParser],
  parseBlock: [liveMathBlockParser]
};

// The parser Live editing uses, from @lezer/markdown's module object.
export function liveMarkdownParser(lezerMarkdown) {
  return lezerMarkdown.parser.configure([lezerMarkdown.GFM, LIVE_MARKDOWN_EXTENSION]);
}
