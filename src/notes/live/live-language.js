// What Live editing reads Markdown as: CommonMark and GFM from @lezer/markdown,
// plus the four things Recall writes that neither knows —
//
//   [[a note link]]   [[Title|label]]          NoteLink, with NoteLinkMark ends
//   {{a cloze}}                                Cloze, with ClozeMark ends
//   $inline maths$    $$inline display$$       InlineMath, with MathMark ends
//   \(inline maths\)  \[inline display\]       InlineMath, with MathMark ends
//   $$                                         MathBlock, with MathMark lines
//   a block of maths
//   $$
//   \[ … \]   $ … $ (each "$" alone on a line)   MathBlock, at the top level
//   \begin{align} … \end{align}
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
//   • \(…\) and \[…\]: protectMath — neither delimiter escaped, not right
//     after a "[" (link text's escaped brackets, "[\[1\]](#fn1)"), and a
//     \[…\] not followed by "(" (an escaped-bracket link). A citation "\[1\]"
//     is not maths either: normalizeCitations makes it "[1]" first.
//   • bare environments: src/render/math.js mathEnvironmentSpanAt — first on
//     its line, a name in MATH_ENVIRONMENTS, closed before a blank line with
//     nothing after the "\end{…}".

const LIVE_DOLLAR = 36;
const LIVE_OPEN_PAREN = 40;
const LIVE_CLOSE_PAREN = 41;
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

// The same list as src/render/math.js MATH_ENVIRONMENTS (the Node check
// compares them): copied rather than imported, so this file stays plain data.
export const LIVE_MATH_ENVIRONMENTS = [
  "equation", "equation*", "align", "align*", "alignat", "alignat*", "aligned", "alignedat",
  "gather", "gather*", "gathered", "split", "cases", "dcases", "rcases", "matrix",
  "pmatrix", "bmatrix", "Bmatrix", "vmatrix", "Vmatrix", "smallmatrix", "array", "darray", "CD"
];

// What normalizeCitations (src/render/inline.js CITE_INNER) turns from "\[1\]"
// into "[1]" before any maths is looked for.
const LIVE_CITATION_RE = /^\s*\d+[a-z]?(?:\s*[-\u2013\u2014,;]\s*\d+[a-z]?)*\s*$/i;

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

// \(…\) and \[…\] inside a paragraph or a heading. Ahead of Escape, which
// would otherwise read "\(" as an escaped "(" and keep the TeX as text.
const liveBracketMathParser = {
  name: "BracketMath",
  before: "Escape",
  parse(cx, next, pos) {
    if (next !== LIVE_BACKSLASH || liveEscaped(cx, pos)) return -1;
    const opener = cx.char(pos + 1);
    if (opener !== LIVE_OPEN_PAREN && opener !== LIVE_OPEN_BRACKET) return -1;
    if (cx.char(pos - 1) === LIVE_OPEN_BRACKET && !liveEscaped(cx, pos - 1)) return -1;
    const display = opener === LIVE_OPEN_BRACKET;
    const closer = display ? LIVE_CLOSE_BRACKET : LIVE_CLOSE_PAREN;
    const limit = Math.min(cx.end, pos + LIVE_INLINE_MATH_MAX);
    for (let at = pos + 2; at < limit - 1; at += 1) {
      if (cx.char(at) !== LIVE_BACKSLASH || cx.char(at + 1) !== closer || liveEscaped(cx, at)) continue;
      if (at === pos + 2) return -1;
      if (display && (cx.char(at + 2) === LIVE_OPEN_PAREN || LIVE_CITATION_RE.test(cx.slice(pos + 2, at)))) return -1;
      return cx.addElement(cx.elt("InlineMath", pos, at + 2, [
        cx.elt("MathMark", pos, pos + 2),
        cx.elt("MathMark", at, at + 2)
      ]));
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

// ── Blocks the renderer only takes when they are closed ──────────────────
//
// "\[" on a line, "$" alone on a line and "\begin{align}" first on a line are
// display maths in reading only when their closer is there, so here the
// closer is looked for before anything is taken: an unclosed one stays text,
// as it does in reading. The look ahead stops at a blank line — the renderer's
// own bound for an environment, and the end of the paragraph these lines
// would otherwise be, so an edit that adds a closer always re-parses the
// opener. Top level only: inside a quote or a list the lines carry markup the
// renderer reads first, and Live editing draws no block there anyway.
const LIVE_BLOCK_LOOKAHEAD = 20000;

function liveTextAhead(cx) {
  const from = cx.lineStart;
  const text = cx.input.read(from, Math.min(cx.to, from + LIVE_BLOCK_LOOKAHEAD));
  const blank = /\n[^\S\n]*(?:\n|$)/.exec(text);
  return blank ? text.slice(0, blank.index) : text;
}

function liveEscapedIn(text, index) {
  let count = 0;
  for (let at = index - 1; at >= 0 && text[at] === "\\"; at -= 1) count += 1;
  return count % 2 === 1;
}

function liveFindUnescaped(text, token, start) {
  for (let at = text.indexOf(token, start); at !== -1; at = text.indexOf(token, at + token.length)) {
    if (!liveEscapedIn(text, at)) return at;
  }
  return -1;
}

// Where the line holding `index` ends in `text`, if nothing but spaces follows
// `index` on it; -1 otherwise.
function liveRestOfLineBlank(text, index) {
  const end = text.indexOf("\n", index);
  const lineEnd = end === -1 ? text.length : end;
  return text.slice(index, lineEnd).trim() ? -1 : lineEnd;
}

// The absolute end of the block of maths whose first line is cx's current
// line, or -1 when the line opens none.
function liveClosedMathBlockEnd(cx, line) {
  if (cx.stack.length !== 1) return -1;
  const rest = line.text.slice(line.pos);
  const lone = rest.trim() === "$";
  const bracket = rest.startsWith("\\[");
  const environment = rest.startsWith("\\begin{") ? rest.match(/^\\begin\{([^}\n]{1,13})\}/) : null;
  if (!lone && !bracket && !(environment && LIVE_MATH_ENVIRONMENTS.includes(environment[1]))) return -1;

  const text = liveTextAhead(cx);
  const start = line.pos;
  let lineEnd = -1;
  if (lone) {
    for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) {
      const next = text.indexOf("\n", at + 1);
      const end = next === -1 ? text.length : next;
      if (text.slice(at + 1, end).trim() === "$") {
        lineEnd = end;
        break;
      }
    }
  } else if (bracket) {
    const close = liveFindUnescaped(text, "\\]", start + 2);
    if (close === -1 || LIVE_CITATION_RE.test(text.slice(start + 2, close))) return -1;
    lineEnd = liveRestOfLineBlank(text, close + 2);
  } else {
    const open = `\\begin{${environment[1]}}`;
    const closeToken = `\\end{${environment[1]}}`;
    let depth = 1;
    let at = start + open.length;
    while (depth > 0) {
      const close = liveFindUnescaped(text, closeToken, at);
      if (close === -1) return -1;
      const nested = liveFindUnescaped(text, open, at);
      if (nested !== -1 && nested < close) {
        depth += 1;
        at = nested + open.length;
        continue;
      }
      depth -= 1;
      at = close + closeToken.length;
    }
    lineEnd = liveRestOfLineBlank(text, at);
  }
  return lineEnd === -1 ? -1 : cx.lineStart + lineEnd;
}

const liveClosedMathBlockParser = {
  name: "ClosedMathBlock",
  before: "FencedCode",
  parse(cx, line) {
    const end = liveClosedMathBlockEnd(cx, line);
    if (end < 0) return false;
    const from = cx.lineStart + line.pos;
    while (cx.lineStart + line.text.length < end && cx.nextLine()) { /* to the closing line */ }
    cx.nextLine();
    cx.addElement(cx.elt("MathBlock", from, end));
    return true;
  },
  // It ends the paragraph above it, as it does in reading.
  endLeaf(cx, line) {
    return liveClosedMathBlockEnd(cx, line) >= 0;
  }
};

export const LIVE_MARKDOWN_EXTENSION = {
  defineNodes: [
    "NoteLink", "NoteLinkMark", "NoteLinkPipe",
    "Cloze", "ClozeMark",
    "InlineMath", "MathMark",
    { name: "MathBlock", block: true }
  ],
  parseInline: [liveNoteLinkParser, liveClozeParser, liveInlineMathParser, liveBracketMathParser],
  parseBlock: [liveMathBlockParser, liveClosedMathBlockParser]
};

// The parser Live editing uses, from @lezer/markdown's module object.
export function liveMarkdownParser(lezerMarkdown) {
  return lezerMarkdown.parser.configure([lezerMarkdown.GFM, LIVE_MARKDOWN_EXTENSION]);
}
