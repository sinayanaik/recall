// The / menu's rules (src/notes/slash-commands.js), pure, in Node: when a "/"
// opens it, what a query finds, and the text each kind of command writes —
// turning a line into a block, putting a table or fence on lines of its own,
// arguments, dates, and the line actions at the document's edges.
//
//   node tools/slash-commands-check.mjs

import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const m = await import(pathToFileURL(path.join(ROOT, "src/notes/slash-commands.js")).href);

let ran = 0;
let failed = 0;
function must(label, ok, detail = "") {
  ran += 1;
  if (!ok) failed += 1;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${label}${ok || !detail ? "" : `  ${detail}`}`);
}
const show = (value) => JSON.stringify(value);

const catalog = m.buildSlashCatalog({
  textColors: [{ name: "Red", value: "#ef4444" }, { name: "Blue", value: "#3b82f6" }],
  highlightColors: [{ name: "Yellow", value: "yellow", swatch: "#e0b400" }]
});
const NOW = new Date(2026, 11, 6, 9, 5);

// Type `value` with the caret at its end (or at `caret`), take the top row.
function top(value, caret = value.length, recent = []) {
  const ctx = m.slashContext(value, caret);
  if (!ctx) return null;
  const rows = m.rankSlashCommands(catalog, ctx.query, recent);
  return rows.length ? { ctx, row: rows[0], rows } : { ctx, row: null, rows };
}
// A stand-in for the formatting buttons' transform (toolbarFormatFn): a colour
// wraps in <span>…</span>, a highlight in <mark>…</mark>, and clear takes either off.
function fakeStyleFormat(style) {
  if (style.action === "clear-all") return (val, s, e) => val.slice(s, e).replace(/<\/?(?:span|mark)>/g, "");
  const tag = style.highlight ? "mark" : style.color ? "span" : null;
  if (!tag) return null;
  return (val, s, e) => `<${tag}>${val.slice(s, e)}</${tag}>`;
}
function run(value, caret = value.length, env = { styleFormat: fakeStyleFormat }) {
  const found = top(value, caret);
  if (!found?.row) return null;
  const result = m.runSlashCommand(found.row.command, value, found.ctx, found.row.rest, { now: NOW, ...env });
  return { id: found.row.command.id, ...result, selected: result.value.slice(result.selStart, result.selEnd) };
}

// ── When it opens ────────────────────────────────────────────────────────
must("at the start of a line", Boolean(m.slashContext("/", 1)));
must("after a space", Boolean(m.slashContext("Groceries /to", 13)));
must("after an indent", m.slashContext("  /h", 4)?.query === "h");
must("on a later line", m.slashContext("one\n/two", 8)?.lineStart === 4);
must("not in and/or", !m.slashContext("and/or", 6));
must("not in a fraction", !m.slashContext("1/2", 3));
must("not in a web address", !m.slashContext("see https://x", 13));
must("not straight after a space: \"/ \" is a slash", !m.slashContext("/ x", 3));
must("not across two spaces", !m.slashContext("/table  3", 9));
must("arguments may follow one space", m.slashContext("/table 3x4", 10)?.query === "table 3x4");
must("not inside `inline code`", !m.slashContext("`a /b", 5) && Boolean(m.slashContext("`a` /b", 6)));
must("not where the caller says is code", !m.slashContext("/x", 2, () => true));
must("not once the caret has left it", !m.slashContext("/x\nmore", 7));
must("not past the longest query", !m.slashContext(`/${"a".repeat(m.SLASH_QUERY_MAX + 1)}`, m.SLASH_QUERY_MAX + 2));

// ── What it finds ────────────────────────────────────────────────────────
must("/h2 is Heading 2", top("/h2")?.row.command.id === "h2");
must("/warn is the Warning callout", top("/warn")?.row.command.id === "callout-warning");
must("/quote is the Quote, not the Quote callout", top("/quote")?.row.command.id === "quote");
must("/tbl is a Table", top("/tbl")?.row.command.id === "table");
must("/todo is a To-do", top("/todo")?.row.command.id === "todo");
must("/caution (an alias) is the Warning callout", top("/caution")?.row.command.id === "callout-warning");
must("with arguments, only commands that take them", top("/divider x")?.rows.every((r) => r.command.takesArgs));
must("nothing typed lists every command", top("/")?.rows.length === catalog.length);
const withRecent = top("/", 1, ["table", "nope", "h3"]);
must("nothing typed puts what was used last first", withRecent.rows[0].group === "Recent" && withRecent.rows[0].command.id === "table" && withRecent.rows[1].command.id === "h3" && withRecent.rows.length === catalog.length + 2, show(withRecent.rows.slice(0, 3).map((r) => r.command.id)));
must("a typed query shows a few rows", top("/e").rows.length <= m.SLASH_RESULT_LIMIT);
must("nonsense finds nothing", top("/zzqqxx").rows.length === 0);
must("the colours come from the palette given", top("/red")?.row.command.id === "colour-red" && top("/yellow")?.row.command.id === "highlight-yellow");
must("every command has a group the menu draws", catalog.every((c) => m.SLASH_GROUPS.includes(c.group)));
must("every command has its own id", new Set(catalog.map((c) => c.id)).size === catalog.length);

// ── Format: the empty pair, the caret between ───────────────────────────
{
  const at = (res) => res && res.selStart === res.selEnd ? res.selStart : -1;
  let f = run("/bold");
  must("/bold writes **** with the caret in the middle", f?.id === "bold" && f.value === "****" && at(f) === 2, show(f));
  f = run("Some /bold");
  must("after text, /bold writes **** where the / was", f?.value === "Some ****" && at(f) === 7, show(f));
  f = run("/bold Hello");
  must("/bold Hello wraps the words, caret after", f?.value === "**Hello**" && at(f) === 9, show(f));
  const pairs = [["/b", "bold", "**", "**"], ["/i", "italic", "*", "*"], ["/italic", "italic", "*", "*"], ["/u", "underline", "<u>", "</u>"],
    ["/s", "strike", "~~", "~~"], ["/strike", "strike", "~~", "~~"], ["/inline", "inline-code", "`", "`"], ["/mono", "inline-code", "`", "`"], ["/highlight", "mark", "<mark>", "</mark>"],
    ["/sup", "sup", "<sup>", "</sup>"], ["/sub", "sub", "<sub>", "</sub>"]];
  for (const [typed, id, open, close] of pairs) {
    f = run(typed);
    must(`${typed} writes ${open}${close}, caret inside`, f?.id === id && f.value === open + close && at(f) === open.length, show(f));
  }
  must("/code is still the code block", top("/code")?.row.command.id === "code");
  must("/del is still Delete line", top("/del")?.row.command.id === "line-delete");
  must("/mark is the Highlight row", top("/mark")?.row.command.id === "mark", show(top("/mark")?.row.command.id));
  f = run("<span>Groceries</span> /clear");
  must("Clear formatting takes it off the line, caret at its end, nothing selected", f?.id === "clear-format" && f.value === "Groceries" && f.selStart === 9 && f.selEnd === 9, show(f));
  f = run("/clear");
  must("Clear formatting on an empty line changes nothing", f?.id === "clear-format" && f.value === "" && f.selStart === 0, show(f));
}

// ── Turning a line into a block ──────────────────────────────────────────
let r = run("Groceries /todo");
must("text then /todo is a to-do", r?.value === "- [ ] Groceries" && r.selStart === r.value.length, show(r));
r = run("## Old heading /h3");
must("a heading becomes another heading, not two", r?.value === "### Old heading", show(r));
r = run("- item /numbered");
must("a bullet becomes a numbered item", r?.value === "1. item", show(r));
r = run("  - [ ] nested /bullet");
must("the indent stays, the box goes", r?.value === "  - nested", show(r));
r = run("> quoted /todo");
must("a to-do in a quote stays in the quote", r?.value === "> - [ ] quoted", show(r));
r = run("> quoted /text");
must("Text takes the quote off too", r?.value === "quoted", show(r));
r = run("/h2 Introduction");
must("on an empty line the arguments are the text", r?.value === "## Introduction" && r.selStart === r.value.length, show(r));
r = run("before\n/quote\nafter", 13);
must("only the caret's line changes", r?.value === "before\n> \nafter" && r.selStart === 9, show(r));

// ── Callouts ─────────────────────────────────────────────────────────────
r = run("/warning Mind the gap");
must("/warning Title writes a titled callout, caret in its body", r?.value === "> [!warning] Mind the gap\n> " && r.selStart === r.value.length, show(r));
r = run("/callout tip Remember");
must("/callout takes a type and a title", r?.value === "> [!tip] Remember\n> ", show(r));
r = run("/callout Just a title");
must("/callout with no known type is a note", r?.value === "> [!note] Just a title\n> ", show(r));
r = run("/fold");
must("a foldable callout starts folded", r?.value === "> [!note]-\n> ", show(r));
r = run("Watch out /danger");
must("a line's text becomes the callout's body", r?.value === "> [!danger]\n> Watch out" && r.selStart === r.value.length, show(r));
r = run("para\n/info");
must("a callout under a paragraph is set off by a blank line", r?.value === "para\n\n> [!info]\n> ", show(r));

// ── Lines of their own ───────────────────────────────────────────────────
r = run("/table");
must("a table by default: 2 rows, 3 columns, the first header selected", r?.value.split("\n").length === 4 && r.value.startsWith("| Column 1 | Column 2 | Column 3 |") && r.selected === "Column 1", show(r));
r = run("/table 3x4");
must("/table 3x4 is 3 rows of 4 columns", r?.value.split("\n").length === 5 && r.value.split("\n")[0].split("|").length === 6, show(r?.value));
must("tables are capped", m.parseTableSize("99x99").rows === m.TABLE_MAX && !m.parseTableSize("3"));
r = run("para\n/table");
must("a table under a paragraph is set off by a blank line", r?.value.startsWith("para\n\n| Column 1"), show(r?.value));
r = run("Some text /divider");
must("a divider after text goes below it, apart", r?.value === "Some text\n\n---", show(r));
r = run("/code py");
must("/code py is a Python fence, caret inside", r?.value === "```python\n\n```" && r.selStart === 10, show(r));
r = run("/code");
must("/code alone has no language", r?.value === "```\n\n```", show(r));
r = run("/math");
must("/math is a maths block", r?.id === "math-block" && r.value === "$$\n\n$$" && r.selStart === 3, show(r));
r = run("/mermaid");
must("/mermaid opens the diagram form, the /mermaid taken out", r?.action === "mermaid-new" && r.value === "", show(r));
r = run("/mermaid seq 5");
must("...and takes a kind and a count", r?.action === "mermaid-new" && top("/mermaid seq 5").row.rest === "seq 5");
must("the row says what it will make", m.describeMermaidArgs("seq 5") === "Sequence · 5 participants" && m.describeMermaidArgs("") === "");
must("arguments in any order", show(m.parseMermaidArgs("4 flow lr")) === show({ kind: "flowchart", count: 4, direction: "LR" }) && show(m.parseMermaidArgs("class")) === show({ kind: "class", count: null, direction: null }));
must("a count is kept in range", m.parseMermaidArgs("seq 99").count === m.MERMAID_COUNT_MAX && m.clampMermaidCount(0) === 1 && m.clampMermaidCount("x") === 3);
must("stand-in names run A…Z, then AA", m.mermaidIds(28).slice(24).join() === "Y,Z,AA,AB" && m.mermaidIds(3).join() === "A,B,C");
{
  const place = (kind, count, direction) => m.placeMarkers(m.mermaidMarkdown({ kind, count, direction }));
  const atEnd = (placed) => placed.selStart === placed.selEnd && placed.selStart === placed.text.length - "\n```".length;
  const flow = place("flowchart", 3, "LR");
  must("a flowchart: its direction and three separate boxes, the caret after the last",
    flow.text === "```mermaid\nflowchart LR\n  A[A]\n  B[B]\n  C[C]\n```" && atEnd(flow), show(flow));
  const seq = place("sequence", 3);
  must("a sequence: a participant each, no messages", seq.text === "```mermaid\nsequenceDiagram\n  participant A\n  participant B\n  participant C\n```" && atEnd(seq), show(seq));
  const cls = place("class", 2);
  must("a class diagram: each class, no links", cls.text === "```mermaid\nclassDiagram\n  class A\n  class B\n```" && atEnd(cls), show(cls));
  const state = place("state", 2);
  must("a state diagram: each state, no transitions", state.text === "```mermaid\nstateDiagram-v2\n  A\n  B\n```" && atEnd(state), show(state));
  const all = m.MERMAID_KINDS.flatMap((kind) => [1, 6].map((count) => place(kind.id, count).text));
  must("nothing is joined to anything, whatever the kind", all.every((text) => !/-->|->>|\[\*\]|--|\.\./.test(text.replace(/^```.*$/gm, ""))), show(all));
  const one = ["flowchart", "sequence", "class", "state"].map((kind) => place(kind, 1).text);
  must("one box is still a diagram", one.every((text) => text.includes(" A") && !text.includes("B")), show(one));
  const previews = m.MERMAID_KINDS.flatMap((kind) => [1, 4].map((count) => m.mermaidMarkdown({ kind: kind.id, count }, { marks: false })));
  must("the preview's copy has no markers, whatever the kind", previews.every((text) => !/[\u0000-\u0002]/.test(text)), show(previews.filter((text) => /[\u0000-\u0002]/.test(text))));
  const written = m.runSlashCommand({ kind: "lines", body: () => m.mermaidMarkdown({ kind: "sequence", count: 2 }) }, "a\n\nb", { start: 2, caret: 2, query: "", lineStart: 2, lineEnd: 2 }, "");
  must("Insert writes it on the line the / was on", written.value.startsWith("a\n\n```mermaid\nsequenceDiagram") && written.value.endsWith("```\n\nb"), show(written));
}
r = run("x\n/code\ny", 7);
must("a fence between two lines is set off from both", r?.value === "x\n\n```\n\n```\n\ny", show(r?.value));

// ── Inline ───────────────────────────────────────────────────────────────
r = run("The answer is /cloze");
must("a cloze with its placeholder selected", r?.value === "The answer is {{answer}}" && r.selected === "answer", show(r));
r = run("Press /key Ctrl+S");
must("a key with arguments", r?.value === "Press <kbd>Ctrl+S</kbd>", show(r));
r = run("Due /today");
must("/today is today's date", r?.value === "Due 2026-12-06", show(r));
r = run("Due /date +3");
must("/date +3 is three days on", r?.value === "Due 2026-12-09", show(r));
r = run("Was /date -7");
must("/date -7 is a week back", r?.value === "Was 2026-11-29", show(r));
must("/now is the time", run("At /now")?.value === "At 09:05");
must("/tomorrow and /yesterday", run("/tomorrow")?.value === "2026-12-07" && run("/yesterday")?.value === "2026-12-05");
r = run("See /link");
must("Link to a file writes [[ for the picker", r?.value === "See [[" && r.selStart === 6, show(r));
r = run("/url https://example.com");
must("a web link with an address selects its text", r?.value === "[link text](https://example.com)" && r.selected === "link text", show(r));

// ── The line ─────────────────────────────────────────────────────────────
r = run("one\ntwo /dup\nthree", 12);
must("Duplicate line copies the line, without the space before /", r?.value === "one\ntwo\ntwo\nthree", show(r));
r = run("one\ntwo /up");
must("Move line up", r?.value === "two\none", show(r));
r = run("one /down\ntwo", 9);
must("Move line down", r?.value === "two\none", show(r));
r = run("one /up");
must("the first line cannot go up", r?.value === "one", show(r));
r = run("one\ntwo /down");
must("the last line cannot go down", r?.value === "one\ntwo", show(r));
r = run("one\ntwo /delete\nthree", 15);
must("Delete line", r?.value === "one\nthree", show(r));
r = run("one\ntwo /delete");
must("Delete the last line", r?.value === "one", show(r));
r = run("only /delete");
must("Delete the only line", r?.value === "", show(r));

must("Move a line with moveLine directly", m.moveLine("a\nb\nc", 2, -1)?.value === "b\na\nc" && m.moveLine("a\nb\nc", 2, 1)?.value === "a\nc\nb");

// ── Actions ──────────────────────────────────────────────────────────────
// ── Style the line: colour and highlight ─────────────────────────────────
r = run("Make me red /red");
must("a colour colours the line, the caret inside it, nothing selected", r?.id === "colour-red" && r.value === "<span>Make me red</span>" && r.selStart === 17 && r.selEnd === 17 && !r.action, show(r));
r = run("/red");
must("on an empty line a colour writes the empty pair, the caret between", r?.value === "<span></span>" && r.selStart === 6 && r.selEnd === 6, show(r));
r = run("## Title /red");
must("a heading's ## stays outside the colour", r?.value === "## <span>Title</span>" && r.selStart === 14, show(r));
r = run("- [ ] milk /yellow");
must("a to-do's box stays outside a highlight", r?.id === "highlight-yellow" && r.value === "- [ ] <mark>milk</mark>" && r.selStart === 16, show(r));
r = run("- /blue");
must("an empty bullet gets the empty pair after its marker", r?.value === "- <span></span>" && r.selStart === 8, show(r));
r = run("/red Hello");
must("/red Hello writes Hello in red, the caret after it", r?.id === "colour-red" && r.value === "<span>Hello</span>" && r.selStart === 18 && r.selEnd === 18, show(r));
r = run("Say /red Hello");
must("...after text too, and the space before the / stays", r?.value === "Say <span>Hello</span>", show(r));
must("/red Hello says what it will colour", m.describeSlashArgs(top("/red Hello").row.command, "Hello") === "“Hello”");
{
  const hl = catalog.find((c) => c.id === "highlight-yellow");
  const ctx = m.slashContext("Words /", 7);
  const res = m.runSlashCommand(hl, "Words /", ctx, "", { styleFormat: fakeStyleFormat });
  must("a highlight row highlights the line", res.value === "<mark>Words</mark>" && res.selStart === 11, show(res));
  const bare = m.runSlashCommand(hl, "Words /", ctx, "", {});
  must("without a transform a style takes the / out and nothing else", bare.value === "Words " && bare.selStart === 6 && !bare.action, show(bare));
}
must("applyFormatResult takes a range answer", show(m.applyFormatResult("a**b**c", 3, 4, () => ({ text: "b", rangeStart: 1, rangeEnd: 6 }))) === show({ value: "abc", start: 1, end: 2 }));
r = run("x /image");
must("Image hands over to the picture picker", r?.action === "image" && r.value === "x", show(r));

// ── Your own callouts (New callout…) ─────────────────────────────────────
// The registry the / menu's own module reads: imported as it imports it.
const types = await import(`${pathToFileURL(path.join(ROOT, "src/render/callout-types.js")).href}?v=__BUILD__`);
types.setCustomCalloutTypes([{ id: "recipe", label: "Recipe", icon: "🍳", color: [236, 117, 0], updatedAt: 1 }]);
const withMine = m.buildSlashCatalog({ customCallouts: types.customCalloutTypes() });
const mineTop = (value) => {
  const ctx = m.slashContext(value, value.length);
  const rows = m.rankSlashCommands(withMine, ctx.query, []);
  return { ctx, row: rows[0], rows };
};
const mineRow = withMine.find((c) => c.id === "callout-custom-recipe");
must("your callout is a row of the Callouts group", mineRow?.group === "Callouts" && mineRow.custom && mineRow.icon === "🍳" && mineRow.title === "Recipe callout" && mineRow.swatch === "rgb(236, 117, 0)", show(mineRow));
const order = withMine.filter((c) => c.group === "Callouts").map((c) => c.id);
must("your callouts come before the built-in ones, New callout… last", order.indexOf("callout-custom-recipe") < order.indexOf("callout-note") && order[order.length - 1] === "callout-new", show(order));
must("New callout… is there with none made yet", catalog.some((c) => c.id === "callout-new" && c.action === "callout-new"));
let mine = mineTop("/recipe Pasta");
must("/recipe finds your callout", mine.row?.command.id === "callout-custom-recipe", show(mine.row?.command.id));
r = m.runSlashCommand(mine.row.command, "/recipe Pasta", mine.ctx, mine.row.rest, { now: NOW });
must("/recipe Pasta writes it, titled", r.value === "> [!recipe] Pasta\n> ", show(r));
mine = mineTop("/callout recipe Soup");
r = m.runSlashCommand(mine.row.command, "/callout recipe Soup", mine.ctx, mine.row.rest, { now: NOW });
must("/callout recipe Soup knows your callout by name", r.value === "> [!recipe] Soup\n> ", show(r));
must("/callout recipe Soup says so on the row", m.describeSlashArgs(mine.row.command, mine.row.rest) === "Recipe “Soup”", m.describeSlashArgs(mine.row.command, mine.row.rest));
mine = mineTop("/new callout Book club");
must("/new callout finds New callout…", mine.row?.command.id === "callout-new", show(mine.row?.command.id));
must("New callout… shows the name it will start from", m.describeSlashArgs(mine.row.command, mine.row.rest) === "“Book club”");
must("New callout… makes an id of the name", show(m.newCalloutSeed(mine.row.rest)) === show({ label: "Book club", id: "book-club" }), show(m.newCalloutSeed(mine.row.rest)));
r = m.runSlashCommand(mine.row.command, "Groceries /new callout Book club", m.slashContext("Groceries /new callout Book club", 32), mine.row.rest, { now: NOW });
must("New callout… takes the \"/…\" out and hands over", r.action === "callout-new" && r.value === "Groceries" && r.selStart === 9 && r.lineStart === 0 && r.lineEnd === 9, show(r));
// What the form's Save does with the line: the callout's own edit, at the caret.
const placed = m.runSlashCommand(mineRow, r.value, { start: r.selStart, caret: r.selStart, query: "", lineStart: r.lineStart, lineEnd: r.lineEnd }, "", { now: NOW });
must("Save puts your callout on that line, its text the body", placed.value === "> [!recipe]\n> Groceries", show(placed));
types.setCustomCalloutTypes([]);

console.log(`\nslash-commands-check: ${ran} checks · ${failed} failed`);
process.exit(failed ? 1 : 0);
