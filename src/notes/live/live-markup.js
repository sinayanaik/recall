// What Enter and Tab do to a line of Markdown in Live editing, without a DOM:
// lists, to-dos, quotes and callouts carry on to the next line the way they do
// in any writing app, and an empty item ends them.
//
//   "- milk|"          Enter →  "- milk\n- |"
//   "3. third|"        Enter →  "3. third\n4. |"
//   "- [x] done|"      Enter →  "- [x] done\n- [ ] |"   (a new to-do is not done)
//   "> [!tip] Title|"  Enter →  "> [!tip] Title\n> |"
//   "- |"              Enter →  "|"                     (the list ends)
//   ">   |"            Enter →  "|"
//
// Each function takes the line's text and the caret's offset in it and answers
// with an edit relative to the line's start, or null for "do what Enter
// normally does".

// indent, quote marks, then one list marker (with its to-do box).
const LIVE_LINE_MARKUP_RE = /^([ \t]*)((?:>[ \t]?)*)([ \t]*)(?:([-*+])|(\d{1,9})([.)]))(?=[ \t]|$)([ \t]*)(\[[ xX]\][ \t]*)?/;
const LIVE_QUOTE_ONLY_RE = /^([ \t]*)((?:>[ \t]?)+)/;
export const LIVE_INDENT = "  ";

export function liveLineMarkup(text) {
  const found = text.match(LIVE_LINE_MARKUP_RE);
  if (found) {
    return {
      indent: found[1],
      quote: found[2],
      listIndent: found[3],
      bullet: found[4] || "",
      number: found[5] ? Number(found[5]) : null,
      delimiter: found[6] || "",
      gap: found[7] || " ",
      task: found[8] ? found[8].trimEnd() : "",
      length: found[0].length
    };
  }
  const quote = text.match(LIVE_QUOTE_ONLY_RE);
  if (quote) {
    return { indent: quote[1], quote: quote[2], listIndent: "", bullet: "", number: null, delimiter: "", gap: "", task: "", length: quote[0].length };
  }
  return null;
}

// Enter. `caret` is an offset into `text`.
//   → { from, to, insert, caret } relative to the line's start, or null.
export function liveContinueMarkup(text, caret) {
  const markup = liveLineMarkup(text);
  if (!markup || caret < markup.length) return null;
  const isList = Boolean(markup.bullet || markup.number != null);
  const rest = text.slice(markup.length);
  // An empty item: Enter takes the marker away instead of making another. In a
  // quote the quote stays (one level less of list); a bare quote line ends.
  if (!rest.trim() && caret === text.length) {
    if (isList && markup.quote) {
      const keep = markup.indent + markup.quote;
      return { from: 0, to: text.length, insert: keep, caret: keep.length };
    }
    return { from: 0, to: text.length, insert: "", caret: 0 };
  }
  const quote = markup.quote ? `${markup.quote.replace(/[ \t]*$/, "")} ` : "";
  let next = markup.indent + quote + markup.listIndent;
  if (markup.bullet) next += `${markup.bullet}${markup.gap || " "}`;
  else if (markup.number != null) next += `${markup.number + 1}${markup.delimiter}${markup.gap || " "}`;
  if (markup.task) next += "[ ] ";
  // Whatever followed the caret moves down with it.
  return { from: caret, to: caret, insert: `\n${next}`, caret: caret + 1 + next.length };
}

// Tab and Shift+Tab on a list item: one level in or out. null for any other
// line, so Tab keeps meaning what it means elsewhere.
//   → { from, to, insert } relative to the line's start.
export function liveIndentListItem(text, outdent = false) {
  const markup = liveLineMarkup(text);
  if (!markup || !(markup.bullet || markup.number != null)) return null;
  // Lists in a quote indent after the quote marks.
  const at = markup.indent.length + markup.quote.length;
  if (!outdent) return { from: at, to: at, insert: LIVE_INDENT };
  const lead = markup.quote ? markup.listIndent : markup.indent;
  if (!lead) return null;
  const remove = lead.startsWith("\t") ? 1 : Math.min(LIVE_INDENT.length, lead.length - lead.trimStart().length);
  if (!remove) return null;
  const from = markup.quote ? at : 0;
  return { from, to: from + remove, insert: "" };
}

// The edit that ticks or unticks the to-do whose box starts at `at` (the
// character inside the brackets).
export function liveToggleTask(doc, at) {
  const inside = doc.slice(at, at + 1);
  if (doc.slice(at - 1, at) !== "[" || doc.slice(at + 1, at + 2) !== "]") return null;
  return { from: at, to: at + 1, insert: inside === " " ? "x" : " " };
}

// The one change that turns `before` into `after`: the common head and tail
// are left alone, so marks, the caret and the scroll position survive.
export function liveMinimalChange(before, after) {
  if (before === after) return null;
  let head = 0;
  const max = Math.min(before.length, after.length);
  while (head < max && before.charCodeAt(head) === after.charCodeAt(head)) head += 1;
  let tail = 0;
  while (tail < before.length - head && tail < after.length - head
    && before.charCodeAt(before.length - 1 - tail) === after.charCodeAt(after.length - 1 - tail)) tail += 1;
  return { from: head, to: before.length - tail, insert: after.slice(head, after.length - tail) };
}
