// Callouts (src/render/callout-types.js), pure, in Node: what a `[!type]` line
// says, the Markdown the / menu writes for one, and how Notes as PDF takes one
// apart (calloutFromQuoteBlocks in src/documents/md-pdf/layout.js). The DOM
// half (src/render/callouts.js) is driven in a real page by
// tools/live-editor-browser-check.mjs.
//
//   node tools/callouts-check.mjs

import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const marked = require("../vendor/marked-14.1.2/marked.min.js");
const types = await import(pathToFileURL(path.join(ROOT, "src/render/callout-types.js")).href);
const layout = await import(pathToFileURL(path.join(ROOT, "src/documents/md-pdf/layout.js")).href);

let ran = 0;
let failed = 0;
function must(label, ok, detail = "") {
  ran += 1;
  if (!ok) failed += 1;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${label}${ok || !detail ? "" : `  ${detail}`}`);
}
const show = (value) => JSON.stringify(value);

const plain = types.parseCalloutMarker("[!warning]");
must("a bare [!warning] is a warning titled Warning", plain?.type === "warning" && plain.title === "Warning" && !plain.titleGiven && plain.fold === "", show(plain));
const titled = types.parseCalloutMarker("[!tip] Remember this");
must("a written title is kept", titled?.type === "tip" && titled.title === "Remember this" && titled.titleGiven, show(titled));
must("an alias is drawn as its type", types.parseCalloutMarker("[!Caution]")?.type === "warning" && types.parseCalloutMarker("[!faq]")?.type === "question" && types.parseCalloutMarker("[!TLDR]")?.type === "abstract");
must("an alias keeps its type's label", types.parseCalloutMarker("[!done]")?.title === "Success");
const folded = types.parseCalloutMarker("[!note]- Hidden");
must("[!note]- starts folded", folded?.fold === "-" && folded.title === "Hidden", show(folded));
must("[!note]+ starts open", types.parseCalloutMarker("[!note]+")?.fold === "+");
const unknown = types.parseCalloutMarker("[!my-custom_type]");
must("an unknown type is a note titled with its own name", unknown?.type === "note" && unknown.title === "My custom type", show(unknown));
must("up to three spaces may come first", Boolean(types.parseCalloutMarker("   [!info]")) && !types.parseCalloutMarker("    [!info]"));
must("anything before the marker makes it a quote", !types.parseCalloutMarker("see [!info]"));
must("a marker needs a letter first", !types.parseCalloutMarker("[!1]") && !types.parseCalloutMarker("[!]"));
must("no space between [! and the type", !types.parseCalloutMarker("[! note]"));
must("a title must be set off by a space", !types.parseCalloutMarker("[!note]Title"));
must("every type in the menu exists", types.CALLOUT_MENU_ORDER.every((type) => types.CALLOUT_TYPES[type]) && types.CALLOUT_MENU_ORDER.length === Object.keys(types.CALLOUT_TYPES).length);
must("every alias names a type", Object.values(types.CALLOUT_ALIASES).every((type) => types.CALLOUT_TYPES[type]));

must("a new callout has a line to type on", types.calloutMarkdown("note") === "> [!note]\n> ", show(types.calloutMarkdown("note")));
must("a new callout keeps its title and fold", types.calloutMarkdown("tip", { title: "Hi", fold: "-" }) === "> [!tip]- Hi\n> ");
must("a body is quoted line by line", types.calloutMarkdown("info", { body: "one\n\ntwo" }) === "> [!info]\n> one\n>\n> two", show(types.calloutMarkdown("info", { body: "one\n\ntwo" })));
const written = types.calloutMarkdown("danger", { title: "Careful" });
must("what the menu writes reads back", types.parseCalloutMarker(written.split("\n")[0].replace(/^> /, ""))?.type === "danger");

// ── Your own callouts ─────────────────────────────────────────────────────
types.setCustomCalloutTypes([
  { id: "recipe", label: "Recipe", icon: "🍳", color: [236, 117, 0], updatedAt: 5 },
  { id: "warning", label: "Mine", icon: "!", color: [1, 2, 3], updatedAt: 5 },
  { id: "gone", deleted: true, updatedAt: 9 }
]);
const mine = types.parseCalloutMarker("[!recipe]");
must("your callout is drawn with its name, logo and colour", mine?.type === "recipe" && mine.title === "Recipe" && mine.icon === "🍳" && show(mine.color) === "[236,117,0]" && mine.custom, show(mine));
must("your callout keeps a written title", types.parseCalloutMarker("[!Recipe]- Pasta")?.title === "Pasta" && types.parseCalloutMarker("[!Recipe]- Pasta")?.type === "recipe");
must("a built-in name cannot be taken over", types.parseCalloutMarker("[!warning]")?.icon === "⚠" && types.customCalloutTypes().every((t) => t.id !== "warning"));
must("a deleted callout is drawn as any unknown type", types.parseCalloutMarker("[!gone]")?.type === "note" && types.parseCalloutMarker("[!gone]")?.title === "Gone");
must("the built-in types are untouched", types.calloutKind("caution") === "warning" && types.calloutKind("nope") === "note" && types.calloutKind("recipe") === "recipe");
must("Notes as PDF: your callout in its colour", await (async () => {
  // layout.js reads the registry it imports, ?v=__BUILD__ and all.
  const asLayoutSees = await import(`${pathToFileURL(path.join(ROOT, "src/render/callout-types.js")).href}?v=__BUILD__`);
  asLayoutSees.setCustomCalloutTypes(types.customCalloutTypes());
  marked.setOptions({ breaks: true, gfm: true });
  const block = layout.blocksFromTokens(marked.lexer("> [!recipe] Pasta\n> boil"))[0];
  return block.callout?.type === "recipe" && block.callout.colour === "#ec7500";
})());
must("a name becomes an id", types.calloutIdFromLabel("My Recipe!") === "my-recipe" && types.calloutIdFromLabel("Café notes") === "cafe-notes" && types.calloutIdFromLabel("2 Do") === "do" && types.calloutIdFromLabel("🍳") === "");
must("what an id is becomes a marker again", types.parseCalloutMarker(`[!${types.calloutIdFromLabel("Book club")}]`) !== null);
must("built-in names are known as such", types.isBuiltInCalloutName("Warning") && types.isBuiltInCalloutName("faq") && !types.isBuiltInCalloutName("recipe"));
const merged = types.mergeCalloutTypes(
  [{ id: "a", label: "A", icon: "1", color: [0, 0, 0], updatedAt: 10 }, { id: "b", label: "B", icon: "2", color: [0, 0, 0], updatedAt: 10 }],
  [{ id: "a", label: "A2", icon: "1", color: [0, 0, 0], updatedAt: 20 }, { id: "b", deleted: true, updatedAt: 5 }, { id: "c", label: "C", icon: "3", color: [0, 0, 0], updatedAt: 1 }]
);
must("merge: the newer change wins", merged.find((t) => t.id === "a")?.label === "A2", show(merged));
must("merge: an older deletion loses", merged.find((t) => t.id === "b")?.label === "B", show(merged));
must("merge: what only one side made is kept", merged.some((t) => t.id === "c"), show(merged));
const deleted = types.mergeCalloutTypes([{ id: "a", label: "A", icon: "1", color: [0, 0, 0], updatedAt: 10 }], [{ id: "a", deleted: true, updatedAt: 11 }]);
must("merge: a newer deletion wins", deleted.length === 1 && deleted[0].deleted, show(deleted));
must("merge: junk is dropped", types.mergeCalloutTypes([{ id: "1x" }, null, { id: "note", label: "N" }], "nope").length === 0);
must("same lists compare equal whatever the order", types.sameCalloutTypes([{ id: "a", label: "A", updatedAt: 1 }, { id: "b", label: "B", updatedAt: 1 }], [{ id: "b", label: "B", updatedAt: 1 }, { id: "a", label: "A", updatedAt: 1 }]));
types.setCustomCalloutTypes([]);
must("with none made, an unknown type is a note again", types.parseCalloutMarker("[!recipe]")?.type === "note");

// marked as the app runs it (breaks:true), and as an export may (false).
for (const breaks of [true, false]) {
  marked.setOptions({ breaks, gfm: true });
  const blocks = layout.blocksFromTokens(marked.lexer("> [!warning]- Mind **the** gap\n> body line\n\nplain"));
  const quote = blocks[0];
  must(`Notes as PDF: a callout is a coloured quote (breaks:${breaks})`, quote.type === "quote" && quote.callout?.type === "warning" && quote.callout.colour === "#ec7500", show(quote.callout));
  const title = quote.blocks[0]?.inline || [];
  must(`Notes as PDF: the title is bold, without its marker (breaks:${breaks})`, title.map((p) => p.text).join("") === "Mind the gap" && title.every((p) => p.s?.b), show(title));
  const body = quote.blocks[1]?.inline || [];
  must(`Notes as PDF: the body follows the title (breaks:${breaks})`, body.map((p) => p.text || "").join("").trim() === "body line", show(body));
}
marked.setOptions({ breaks: true });
const bare = layout.blocksFromTokens(marked.lexer("> [!bug]\n>\n> It crashes"))[0];
must("Notes as PDF: a bare type gets its label as the title", bare.callout?.type === "bug" && bare.blocks[0].inline.map((p) => p.text).join("") === "Bug" && bare.blocks.length === 2, show(bare.blocks));
const quote = layout.blocksFromTokens(marked.lexer("> Just a quote\n> [!note] later"))[0];
must("Notes as PDF: an ordinary quote stays a quote", quote.type === "quote" && !quote.callout);

const html = marked.parse("> [!note] Title\n> body");
must("marked keeps the marker as text for the DOM pass to find", /<blockquote>\s*<p>\[!note\] Title<br>body<\/p>/.test(html), html);

console.log(`\ncallouts-check: ${ran} checks · ${failed} failed`);
process.exit(failed ? 1 : 0);
