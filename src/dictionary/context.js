// The sentence a word was met in.
//
// It is half of what makes a word stick — and the half no dictionary has — so
// it is taken down with the word, from whatever the word was selected in: a
// note, a card, a PDF's text, a Block being typed in.

const SENTENCE_MAX_CHARS = 260;
// How far either side to look. A page of a PDF is one box of text, and none of
// it past this can be in the same sentence.
const REACH_CHARS = 700;

const SENTENCE_BLOCKS = "p, li, td, th, dd, dt, blockquote, figcaption, pre, h1, h2, h3, h4, h5, h6, .pdf-text-layer, .pdf-block";

function sentenceSpans(text) {
  if (typeof Intl !== "undefined" && Intl.Segmenter) {
    return [...new Intl.Segmenter("en", { granularity: "sentence" }).segment(text)]
      .map((part) => [part.index, part.index + part.segment.length]);
  }
  const spans = [];
  for (const m of text.matchAll(/[^.!?]+(?:[.!?]+["'”’)\]]*\s*|$)/g)) spans.push([m.index, m.index + m[0].length]);
  return spans;
}

// { before, word, after }: the sentence `word` is in, in three pieces so that it
// can be marked — or null when there is nothing around it. Pure.
export function sentenceAround(before, word, after) {
  const tidy = (text) => String(text || "").replace(/(\p{L})[-\u2010\u00ad]\r?\n\s*(?=\p{Ll})/gu, "$1").replace(/\s+/g, " ");
  const lead = tidy(before).replace(/^ /, "");
  const mid = tidy(word).trim();
  const tail = tidy(after);
  if (!mid) return null;
  const text = lead + mid + tail;
  const [from, to] = sentenceSpans(text).find(([a, b]) => a <= lead.length && b > lead.length) || [0, text.length];
  let start = lead.slice(from).trimStart();
  let end = text.slice(lead.length + mid.length, Math.max(to, lead.length + mid.length)).trimEnd();
  if (!/[\p{L}\p{N}]/u.test(start + end)) return null;
  // A paragraph with no full stop in it, or a legal one: the words nearest.
  const room = Math.max(40, SENTENCE_MAX_CHARS - mid.length);
  if (start.length + end.length > room) {
    const half = Math.floor(room / 2);
    const startRoom = end.length < half ? room - end.length : half;
    const endRoom = start.length < half ? room - start.length : half;
    if (start.length > startRoom) start = `…${start.slice(-startRoom).replace(/^\S*\s/, "")}`;
    if (end.length > endRoom) end = `${end.slice(0, endRoom).replace(/\s\S*$/, "")}…`;
  }
  return { before: start, word: mid, after: end };
}

// A Range's words with its line breaks kept. Range.toString() runs a PDF's lines
// together — every line is a box of its own, with nothing between them.
function textIn(range) {
  const root = range.commonAncestorContainer;
  if (root.nodeType === Node.TEXT_NODE) return range.toString();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let text = "";
  let lastParent = null;
  let lastTop = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    const parent = node.parentElement;
    // KaTeX keeps a second, unseen copy of every formula.
    if (parent?.closest(".katex-mathml, button, .ref-mark-menu")) continue;
    const from = node === range.startContainer ? range.startOffset : 0;
    const to = node === range.endContainer ? range.endOffset : node.data.length;
    if (to <= from) continue;
    if (parent !== lastParent && parent?.closest(".pdf-text-layer")) {
      const top = parent.getBoundingClientRect().top;
      if (lastTop !== null && Math.abs(top - lastTop) > 3) text += "\n";
      lastTop = top;
    }
    lastParent = parent;
    text += node.data.slice(from, to);
  }
  return text;
}

// The sentence around a live Range.
export function sentenceAroundRange(range) {
  if (!range || range.collapsed) return null;
  const at = range.startContainer.nodeType === Node.TEXT_NODE ? range.startContainer.parentElement : range.startContainer;
  const block = at?.closest?.(SENTENCE_BLOCKS);
  if (!block) return null;
  const before = document.createRange();
  before.setStart(block, 0);
  before.setEnd(range.startContainer, range.startOffset);
  const after = document.createRange();
  after.setStart(range.endContainer, range.endOffset);
  after.setEnd(block, block.childNodes.length);
  return sentenceAround(textIn(before).slice(-REACH_CHARS), textIn(range), textIn(after).slice(0, REACH_CHARS));
}

// The same for a text box: its own line, which is where its paragraph ends.
export function sentenceAroundSelection(textarea) {
  const { value, selectionStart, selectionEnd } = textarea;
  const before = value.slice(Math.max(0, selectionStart - REACH_CHARS), selectionStart);
  const after = value.slice(selectionEnd, selectionEnd + REACH_CHARS);
  const plain = (text) => text.replace(/<[^>]*>|[*_`~]+/g, "");
  return sentenceAround(
    // What a line opens with (#, >, -, 1.) is not part of its first sentence.
    plain(before.slice(before.lastIndexOf("\n") + 1).replace(/^\s*(?:[#>-]+|\d+[.)])\s+/, "")),
    value.slice(selectionStart, selectionEnd),
    plain(after.split("\n")[0])
  );
}
