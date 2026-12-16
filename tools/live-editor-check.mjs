// Live editing's rules, in Node, against the vendored CodeMirror and lezer the
// app ships (resolved through index.html's import map — see
// tools/import-map-hook.mjs):
//
//   • what the Markdown grammar reads as a [[link]], a {{cloze}} and maths
//     (src/notes/live/live-language.js), matching the renderer's rules;
//   • what is hidden off the caret's line and shown on it, and what is drawn
//     as a checkbox, a callout icon or a block (src/notes/live/live-specs.js);
//   • what Enter and Tab do to lists, quotes and to-dos, and the smallest
//     change between two texts (src/notes/live/live-markup.js).
//
//   node tools/live-editor-check.mjs

import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { registerAppImportMap } from "./import-map-hook.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
registerAppImportMap();
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

const lezer = await import("@lezer/markdown");
const { Text } = await import("@codemirror/state");
const { liveMarkdownParser, LIVE_MATH_ENVIRONMENTS } = await load("src/notes/live/live-language.js");
const { MATH_ENVIRONMENTS } = await load("src/render/math.js");
const specsMod = await load("src/notes/live/live-specs.js");
const markup = await load("src/notes/live/live-markup.js");
const { liveSpecs, liveBlockSpecs, liveSafeStyle, liveCodeLanguage, liveCodeTokenSpecs } = specsMod;

let ran = 0;
let failed = 0;
function must(label, ok, detail = "") {
  ran += 1;
  if (!ok) failed += 1;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${label}${ok || !detail ? "" : `  ${detail}`}`);
}
const show = (value) => JSON.stringify(value);

const parser = liveMarkdownParser(lezer);
function nodes(text) {
  const out = [];
  parser.parse(text).iterate({ enter(n) { out.push({ name: n.name, text: text.slice(n.from, n.to) }); } });
  return out;
}
const has = (text, name, slice) => nodes(text).some((n) => n.name === name && (slice == null || n.text === slice));

// Specs for `text` with the caret at `caret` (-1: no selection anywhere).
function specs(text, caret = -1) {
  const doc = Text.of(text.split("\n"));
  const tree = parser.parse(text);
  const ranges = caret >= 0 ? [{ from: caret, to: caret }] : [];
  return {
    inline: liveSpecs({ doc, tree, ranges }),
    blocks: liveBlockSpecs({ doc, tree, ranges }),
    text
  };
}
const hidden = (s, slice) => s.inline.some((x) => x.kind === "hide" && s.text.slice(x.from, x.to) === slice);
const dimmed = (s, slice) => s.inline.some((x) => x.kind === "mark" && x.cls === "cm-live-syntax" && s.text.slice(x.from, x.to) === slice);
const widget = (s, type) => s.inline.find((x) => x.kind === "widget" && x.widget.type === type);
const lineCls = (s, cls) => s.inline.filter((x) => x.kind === "line" && x.cls.split(" ").includes(cls));
const mark = (s, cls) => s.inline.find((x) => x.kind === "mark" && x.cls === cls);

// ── The grammar ──────────────────────────────────────────────────────────
must("[[Note]] is a note link", has("see [[Note]] here", "NoteLink", "[[Note]]"));
must("[[Label|id]] is one, with its pipe", has("[[Label|abc]]", "NoteLink") && has("[[Label|abc]]", "NoteLinkPipe"));
must("[[]] and [[a\\nb]] are not", !has("[[]]", "NoteLink") && !has("[[a\nb]]", "NoteLink"));
must("[[x]] is not read as a link inside brackets", !has("[[x]]", "Link"));
must("{{answer}} is a cloze", has("The {{answer}}.", "Cloze", "{{answer}}"));
must("{{}} is not", !has("{{}}", "Cloze"));
must("$x^2$ is inline maths", has("so $x^2$ holds", "InlineMath", "$x^2$"));
must("money is not maths: $5 and $10", !has("It cost $5 for one and $10 for two.", "InlineMath"));
must("no space just inside the $", !has("a $ x$ b", "InlineMath") && !has("a $x $ b", "InlineMath"));
must("an escaped \\$ opens nothing", !has("a \\$x$ b", "InlineMath"));
must("$$x$$ inside a line is display maths", has("so $$x$$ is", "InlineMath", "$$x$$"));
must("a $$ block", has("$$\na+b\n$$", "MathBlock", "$$\na+b\n$$"));
must("a one-line $$ block", has("$$ a+b $$", "MathBlock", "$$ a+b $$"));
must("a $$ line ends the paragraph above it", has("Text\n$$\nx\n$$", "MathBlock", "$$\nx\n$$"));
must("an unclosed $$ runs to the end", has("$$\nx\ny", "MathBlock", "$$\nx\ny"));
must("\\(x^2\\) is inline maths", has("so \\(x^2\\) holds", "InlineMath", "\\(x^2\\)"));
must("...and so it is in a heading", has("## A vertical \\(x\\text{-}z\\) plane", "InlineMath", "\\(x\\text{-}z\\)"));
must("\\[x\\] inside a line is maths", has("so \\[x = 1\\] is", "InlineMath", "\\[x = 1\\]"));
must("an escaped \\\\(x\\) opens nothing", !has("a \\\\(x\\) b", "InlineMath"));
must("an unclosed \\( stays text", !has("a \\(x b", "InlineMath"));
must("link text's escaped brackets are not maths", !has("see [\\[1\\]](#fn1)", "InlineMath"));
must("an escaped-bracket link is not maths", !has("\\[text\\](https://x.org)", "InlineMath"));
must("a citation \\[1\\] is not maths", !has("as shown \\[1\\] and \\[2, 3\\].", "InlineMath"));
must("a \\[ block", has("Text\n\n\\[\na+b\n\\]\n\nmore", "MathBlock", "\\[\na+b\n\\]"));
must("a \\[ line ends the paragraph above it", has("Text\n\\[\nx\n\\]", "MathBlock", "\\[\nx\n\\]"));
must("an unclosed \\[ line is not a block", !has("\\[\nx\n\nmore", "MathBlock"));
must("a block between lone $ lines", has("$\na+b\n$\n\nmore", "MathBlock", "$\na+b\n$"));
must("a lone $ line with no partner is not one", !has("$\nprice list\n\nmore", "MathBlock"));
must("a bare \\begin{align} block", has("Text\n\\begin{align}\na &= b \\\\\nc &= d\n\\end{align}\nafter", "MathBlock", "\\begin{align}\na &= b \\\\\nc &= d\n\\end{align}"));
must("...nested environments close on their own \\end", has("\\begin{cases}\n\\begin{cases} a \\end{cases}\n\\end{cases}", "MathBlock", "\\begin{cases}\n\\begin{cases} a \\end{cases}\n\\end{cases}"));
must("an unknown environment is not maths", !has("\\begin{figure}\nx\n\\end{figure}", "MathBlock"));
must("an environment with words after its \\end is not a block", !has("\\begin{align} x \\end{align} and so", "MathBlock"));
must("an unclosed environment is not a block", !has("\\begin{align}\nx\n\nmore \\end{align}", "MathBlock"));
must("GFM is on: tables, to-dos, ~~strike~~", has("| a |\n|---|\n| 1 |", "Table") && has("- [ ] x", "TaskMarker") && has("~~x~~", "Strikethrough"));

// ── Off the caret's line, and on it ───────────────────────────────────────
let s = specs("## Title\nnext", 12);
must("a heading line is styled at its level", lineCls(s, "cm-live-h2").length === 1);
must("off the caret's line ## is hidden with its space", hidden(s, "## "), show(s.inline));
s = specs("## Title\nnext", 3);
must("on the caret's line it is shown, dimmed", dimmed(s, "## ") && !hidden(s, "## "));
s = specs("# Title #\nx", 11);
must("a closing # run is hidden too", hidden(s, " #"));
s = specs("Some **bold** text\n\nx", 20);
must("**bold** is bold without its stars", mark(s, "cm-live-strong") && hidden(s, "**"));
s = specs("Some **bold** text", 3);
must("...and shows them on the caret's line", dimmed(s, "**"));
s = specs("`code` here\n\nx", 14);
must("`code` hides its backticks", mark(s, "cm-live-code") && hidden(s, "`"));
s = specs("a [text](https://x.y) b\n\nx", 24);
must("a link shows its text only", hidden(s, "[") && hidden(s, "](https://x.y)") && mark(s, "cm-live-link")?.attrs["data-href"] === "https://x.y");
s = specs("a [text](https://x.y) b", 0);
must("...and its address on the caret's line", mark(s, "cm-live-url") && !hidden(s, "["));
s = specs("go [[Note|abc]] now\n\nx", 22);
let w = widget(s, "notelink");
must("[[Label|id]] is drawn as its label, keeping the id", w?.widget.title === "Note" && w.widget.target === "abc", show(w));
s = specs("go [[Note]] now", 5);
must("...and as [[ ]] text on the caret's line", !widget(s, "notelink") && mark(s, "cm-live-notelink-src"));
s = specs("The {{answer}}.\n\nx", 18);
must("a cloze keeps its look and hides its braces", mark(s, "cm-live-cloze") && hidden(s, "{{") && hidden(s, "}}"));
s = specs("so $x^2$ ok\n\nx", 14);
w = widget(s, "math");
must("$x^2$ off the line is drawn as maths", w?.widget.tex === "x^2" && w.widget.display === false, show(w));
s = specs("so $x^2$ ok", 1);
must("...and is its source on the line", !widget(s, "math") && mark(s, "cm-live-math-src"));
s = specs("## A vertical \\(x\\text{-}z\\) plane\n\nx", 40);
w = widget(s, "math");
must("\\(…\\) in a heading is drawn as inline maths", w?.widget.tex === "x\\text{-}z" && w.widget.display === false, show(w));
s = specs("so \\[x\\] ok\n\nx", 14);
w = widget(s, "math");
must("\\[…\\] in a line is drawn as display maths", w?.widget.tex === "x" && w.widget.display === true, show(w));
s = specs("so $$x$$ ok\n\nx", 14);
must("$$…$$ in a line is still display maths", widget(s, "math")?.widget.display === true);

// ── Section numbers (◐ Notes → Number headings) ───────────────────────────
// The map live-decorations.js builds from the contents drawer's scan, written
// out by hand: line start → { number, typedNumber }.
{
  const { headingNumbersForLevels, typedHeadingNumbers } = await load("src/notes/heading-numbers.js");
  const numbered = (text, caret, rows) => {
    const doc = Text.of(text.split("\n"));
    const tree = parser.parse(text);
    const numbers = headingNumbersForLevels(rows.map((r) => r.level));
    const typed = typedHeadingNumbers(rows.map((r) => r.title));
    const headings = new Map(rows.map((r, i) => [r.at, { number: numbers[i], typedNumber: typed[i] }]));
    const ranges = caret >= 0 ? [{ from: caret, to: caret }] : [];
    return { inline: liveSpecs({ doc, tree, ranges, headings }), text };
  };
  const numberWidgets = (x) => x.inline.filter((y) => y.kind === "widget" && y.widget.type === "heading-number");
  const text = "# A\n## B\n## C\nx";
  let n = numberWidgets(numbered(text, text.length, [{ level: 1, at: 0, title: "A" }, { level: 2, at: 4, title: "B" }, { level: 2, at: 9, title: "C" }]));
  must("each heading gets its number, in order", n.map((y) => y.widget.number).join(" ") === "1 1.1 1.2", show(n));
  must("...put in at its #s, over no text", n.every((y) => y.from === y.to && text[y.from] === "#"), show(n));
  n = numberWidgets(numbered("Title\n===\n\nx", 12, [{ level: 1, at: 0, title: "Title" }]));
  must("a setext heading is numbered too", n.length === 1 && n[0].from === 0 && n[0].widget.number === "1", show(n));
  const typedText = "## 3.1 Methods\n## 3.2 Results\nx";
  const rows = [{ level: 2, at: 0, title: "3.1 Methods" }, { level: 2, at: 15, title: "3.2 Results" }];
  let t = numbered(typedText, typedText.length, rows);
  must("off the caret's line a typed number is marked to hide", t.inline.some((y) => y.kind === "mark" && y.cls === "heading-typed-number" && typedText.slice(y.from, y.to) === "3.1 "), show(t.inline));
  t = numbered(typedText, 4, rows);
  must("...and on the caret's line it is left as typed", !t.inline.some((y) => y.kind === "mark" && y.cls === "heading-typed-number" && y.from < 15));
  must("no numbers when none are given", !widget(specs("# A\n## B\nx", 9), "heading-number"));
}

// ── Lists, to-dos, quotes, callouts, rules ────────────────────────────────
s = specs("- [ ] milk\n- [x] eggs\n- bread\n1. one\n\nx", 40);
const boxes = s.inline.filter((x) => x.kind === "widget" && x.widget.type === "checkbox");
must("each to-do is a checkbox", boxes.length === 2 && boxes[0].widget.checked === false && boxes[1].widget.checked === true, show(boxes));
must("...that knows where its box is", s.text[boxes[0].widget.at] === " " && s.text[boxes[1].widget.at] === "x");
must("...with the - hidden", hidden(s, "- "));
must("a done to-do is struck through", mark(s, "cm-live-task-done"));
must("a bullet is a dot, a number stays a number", widget(s, "bullet") && mark(s, "cm-live-list-mark") && s.text.slice(mark(s, "cm-live-list-mark").from, mark(s, "cm-live-list-mark").to) === "1.");
s = specs("- [ ] milk", 3);
must("on the caret's line a to-do is its Markdown", !widget(s, "checkbox") && dimmed(s, "[ ]"));
s = specs("> quoted\n> more\n\nx", 18);
must("a quote's lines are styled, its > hidden", lineCls(s, "cm-live-quote").length === 2 && hidden(s, "> "));
s = specs("> [!warning]- Mind\n> body\n\nx", 26);
w = widget(s, "callout-icon");
must("a callout's marker is its icon", w && s.text.slice(w.from, w.to) === "[!warning]- " && w.widget.icon, show(w));
must("...its lines carry its colour", lineCls(s, "cm-live-callout").length === 2 && lineCls(s, "cm-live-callout")[0].attrs.style.startsWith("--callout-rgb:"));
must("...its written title stays as text", w?.widget.label === "" && mark(s, "cm-live-callout-title"));
s = specs("> [!tip]\n> body\n\nx", 16);
must("an untitled callout shows its default title", widget(s, "callout-icon")?.widget.label === "Tip");
must("a callout's [!tip] is not drawn as a link", !mark(s, "cm-live-link"));
s = specs("> [!tip] T\n> body", 2);
must("on the caret's line the marker shows", !widget(s, "callout-icon") && dimmed(s, "[!tip] "));
s = specs("a\n\n---\n\nb", 0);
must("a rule is drawn as a line", lineCls(s, "cm-live-hr").length === 1 && hidden(s, "---"));
s = specs("```js\nlet a = 1;\n```\n\nx", 22);
must("a code block's lines are styled, its fences dimmed", lineCls(s, "cm-live-codeblock").length === 3 && dimmed(s, "```"));
must("...and its code is handed over to colour, with its language", show(s.inline.filter((x) => x.kind === "code").map((x) => [s.text.slice(x.from, x.to), x.lang])) === show([["let a = 1;", "javascript"]]));
s = specs("```py\nSPEED = 1.5  # rad/s\n```\n\nx", 32);
must("```py is Python", s.inline.find((x) => x.kind === "code")?.lang === "python");
must("a code block off the caret is drawn whole", s.blocks.length === 1 && s.blocks[0].block === "code" && s.blocks[0].source === "```py\nSPEED = 1.5  # rad/s\n```", show(s.blocks));
s = specs("```py\nSPEED = 1.5  # rad/s\n```\n\nx", 8);
must("the caret in it shows its Markdown", s.blocks.length === 0 && lineCls(s, "cm-live-codeblock").length === 3);
s = specs("```\nplain\n```\n\nx", 6);
must("a bare fence has no language (it is guessed when drawn)", s.inline.find((x) => x.kind === "code")?.lang === "");
s = specs("```mermaid\nflowchart LR\nA-->B\n```", 12);
must("a diagram's fence is not code to colour", !s.inline.some((x) => x.kind === "code"));
must("language names read as Prism spells them", liveCodeLanguage("py") === "python" && liveCodeLanguage("TS title=x") === "typescript" && liveCodeLanguage("") === "" && liveCodeLanguage("rust{1,3}") === "rust");
{
  // Prism's shape: strings and tokens, tokens nesting other tokens.
  const tok = (type, content, alias) => ({ type, content, alias });
  const stream = ["x = ", tok("string", [tok("punctuation", '"'), "hi", tok("punctuation", '"')]), " ", tok("comment", "# c", "note")];
  const marks = liveCodeTokenSpecs(stream, 100);
  const code = 'x = "hi" # c';
  must("Prism's tokens become marks at their offsets", show(marks.map((m) => [code.slice(m.from - 100, m.to - 100), m.cls])) === show([
    ['"', "token string punctuation"], ["hi", "token string"], ['"', "token string punctuation"], ["# c", "token comment note"]
  ]), show(marks));
}

// ── Inline HTML Recall writes ─────────────────────────────────────────────
s = specs('a <mark data-color="green">hi</mark> b\n\nx', 40);
let m = mark(s, "cm-live-mark");
must("<mark data-color> tints its text and hides its tags", m?.attrs["data-color"] === "green" && hidden(s, '<mark data-color="green">') && hidden(s, "</mark>"), show(m));
s = specs('a <mark data-color="nope">hi</mark>', 40);
must("an unknown colour is yellow", mark(s, "cm-live-mark")?.attrs["data-color"] === "yellow");
s = specs('a <span style="color: red; position: fixed">hi</span>\n\nx', 55);
must("a span keeps its colour and nothing else", mark(s, "cm-live-html")?.attrs.style === "color: red", show(mark(s, "cm-live-html")));
must("no url() gets through a style", liveSafeStyle("background: url(http://x)") === "" && liveSafeStyle("font-family: Georgia, serif") === "font-family: Georgia, serif");
s = specs("a <blink>hi</blink>\n\nx", 22);
must("a tag Recall does not write stays as written", !hidden(s, "<blink>"));
s = specs("a <u>hi</u>", 1);
must("on the caret's line the tags show", dimmed(s, "<u>") && dimmed(s, "</u>"));

// ── Blocks the reading renderer draws ─────────────────────────────────────
s = specs("x\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\ny", 0);
must("a table off the caret is a block, whole lines", s.blocks.length === 1 && s.blocks[0].block === "table" && s.blocks[0].source === "| a | b |\n|---|---|\n| 1 | 2 |", show(s.blocks));
s = specs("x\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\ny", 5);
must("the caret in it shows its Markdown", s.blocks.length === 0 && lineCls(s, "cm-live-table-src").length === 3);
s = specs("x\n\n| a |\n|---|\n| 1 |", 18);
must("the caret at its very end counts as in it", s.blocks.length === 0);
s = specs("```mermaid\nflowchart LR\nA-->B\n```\n\n```js\nx\n```\n\nz", 40);
must("a mermaid fence is a diagram; a js fence with the caret in it is not drawn", s.blocks.length === 1 && s.blocks[0].block === "diagram", show(s.blocks));
s = specs("```mermaid\nflowchart LR\nA-->B\n```\n\n```js\nx\n```\n\nz", 50);
must("...and off the caret the js fence is drawn as code", s.blocks.map((b) => b.block).join() === "diagram,code", show(s.blocks));
s = specs("$$\nx^2\n$$\n\n<div>hi</div>\n\nz", 28);
must("$$ maths and HTML blocks are blocks", s.blocks.map((b) => b.block).join() === "math,html", show(s.blocks));
s = specs("\\[\nx^2\n\\]\n\n$\ny\n$\n\n\\begin{align}\na &= b\n\\end{align}\n\n```math\nE = mc^2\n```\n\nz", 80);
must("\\[ blocks, lone-$ blocks, environments and ```math fences are maths blocks", s.blocks.map((b) => b.block).join() === "math,math,math,math", show(s.blocks));
must("the Live grammar's environments are reading's", LIVE_MATH_ENVIRONMENTS.join() === MATH_ENVIRONMENTS.join());
s = specs("![a](recall-img:1)\n\ntext ![b](u.png) more\n\nz", 50);
must("a picture on its own line is a block", s.blocks.length === 1 && s.blocks[0].block === "image");
must("...and not also an inline picture", s.inline.filter((x) => x.kind === "widget" && x.widget.type === "image").length === 1);
must("a picture in a sentence is drawn inline", widget(s, "image")?.widget.src === "u.png");
s = specs("> | a |\n> |---|\n> | 1 |\n\nz", 22);
must("a table in a quote stays Markdown (no block)", s.blocks.length === 0);

// ── Enter and Tab ─────────────────────────────────────────────────────────
const enter = (text, caret = text.length) => {
  const edit = markup.liveContinueMarkup(text, caret);
  if (!edit) return null;
  return { text: text.slice(0, edit.from) + edit.insert + text.slice(edit.to), caret: edit.caret };
};
must("- a → - ", enter("- a")?.text === "- a\n- ");
must("3. c → 4. ", enter("3. c")?.text === "3. c\n4. ");
must("1) c → 2) ", enter("1) c")?.text === "1) c\n2) ");
must("a done to-do continues as an open one", enter("- [x] done")?.text === "- [x] done\n- [ ] ");
must("an indented item keeps its indent", enter("  * a")?.text === "  * a\n  * ");
must("a quote carries on", enter("> said")?.text === "> said\n> ");
must("a list in a quote carries on in it", enter("> - a")?.text === "> - a\n> - ");
must("a callout's head carries its quote on", enter("> [!tip] Title")?.text === "> [!tip] Title\n> ");
must("Enter mid-item moves the rest down", enter("- milk", 4)?.text === "- mi\n- lk");
must("an empty item ends the list", enter("- ")?.text === "" && enter("- [ ] ")?.text === "");
must("an empty item in a quote leaves the quote", enter("> - ")?.text === "> ");
must("an empty quote line ends the quote", enter("> ")?.text === "");
must("plain text is Enter's own", enter("hello") === null && enter("- a", 1) === null);
must("the caret lands after the new marker", enter("- a")?.caret === 6);
const tab = (text, out) => {
  const edit = markup.liveIndentListItem(text, out);
  return edit ? text.slice(0, edit.from) + edit.insert + text.slice(edit.to) : null;
};
must("Tab indents a list item", tab("- a") === "  - a");
must("Shift+Tab takes it back out", tab("  - a", true) === "- a" && tab("- a", true) === null);
must("Tab in a quote indents after the >", tab("> - a") === ">   - a");
must("Tab on plain text is not a list's", tab("plain") === null);
must("a to-do ticks and unticks", show(markup.liveToggleTask("- [ ] x", 3)) === show({ from: 3, to: 4, insert: "x" }) && markup.liveToggleTask("- [x] x", 3).insert === " ");

// ── The smallest change ───────────────────────────────────────────────────
const change = markup.liveMinimalChange("Hello world", "Hello, brave world");
must("only the middle changes", show(change) === show({ from: 5, to: 5, insert: ", brave" }), show(change));
must("nothing to change is null", markup.liveMinimalChange("same", "same") === null);
must("a deletion at the end", show(markup.liveMinimalChange("abc", "ab")) === show({ from: 2, to: 3, insert: "" }));
must("repeated letters do not overlap", show(markup.liveMinimalChange("aaa", "aaaa")) === show({ from: 3, to: 3, insert: "a" }));

// ── No margins on the editor's lines and blocks ──────────────────────────
// CodeMirror measures each line and block with getBoundingClientRect(), which
// leaves margins out; a vertical margin on one puts every click below it that
// much off (styles/b2-notes-live.css says why). Rules for what is INSIDE a
// drawn block, or inside a line's own spans, are not lines and may have them.
{
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(path.join(ROOT, "styles/b2-notes-live.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const LINE_LEVEL = /\.cm-(?:line|live-heading|live-h[1-6]|live-block|live-quote|live-callout|live-callout-head|live-codeblock(?:-first|-last)?|live-hr|live-collapsed)(?![\w-])/;
  const offenders = [];
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const margin = body.match(/(?:^|;|\s)margin(?:-top|-bottom|-block(?:-start|-end)?)?\s*:\s*([^;]+)/);
    if (!margin) continue;
    const value = margin[1].trim();
    for (const selector of selectors.split(",").map((s) => s.trim()).filter(Boolean)) {
      // The last compound part is what the rule styles.
      const last = selector.split(/\s+|>|\+|~/).filter(Boolean).pop() || "";
      if (!LINE_LEVEL.test(last)) continue;
      // `margin: 0 auto`-style shorthands with no vertical part are fine.
      const vertical = margin[0].includes("margin:") ? value.split(/\s+/).filter((_, i, all) => i === 0 || (all.length >= 3 && i === 2)) : [value];
      if (vertical.some((v) => !/^0(?:px|em|rem)?$/.test(v))) offenders.push(`${selector} { ${margin[0].trim()} }`);
    }
  }
  must("Live editing's lines and drawn blocks have no vertical margins", offenders.length === 0, offenders.join(" · "));
  // ◐ Notes → Headings, H1–H6 size reaches the editor, not only reading.
  const unsized = [1, 2, 3, 4, 5, 6].filter((level) =>
    !new RegExp(`\\.notes-live \\.cm-live-h${level}\\s*\\{[^}]*font-size:\\s*calc\\(1em \\* var\\(--heading-h${level}-scale`).test(css));
  must("each Live heading level is sized by its H size setting", unsized.length === 0, `unsized: h${unsized.join(", h")}`);
}

console.log(`\nlive-editor-check: ${ran} checks · ${failed} failed`);
process.exit(failed ? 1 : 0);
