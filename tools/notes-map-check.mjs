// The Map — the Notes drawn as boxes and lines. Pure Node, no browser; the
// app itself is tools/notes-map-browser-check.mjs.
//
//   node tools/notes-map-check.mjs
//
// What has to hold:
//
//   • every heading is a box under the nearest shallower heading before it (a
//     skipped level included), setext headings too, and nothing in a code fence;
//   • a section's summary is its opening: a paragraph's first sentence, a
//     list's first item or first items, a quote's or callout's words;
//   • top-level list items, bold terms and highlights are leaves of their
//     section — not nested items, not a bold word inside an item;
//   • a [[#…]] link is a line, found by the heading's id, its id without
//     "toc-", or its words, and by a leaf's words; from the item on its line or
//     else its section; labelled by the words after an arrow;
//   • a mention is a heading's title in another section's text, not between a
//     section and its ancestors, not where a link joins them already, capped;
//   • keys stay put when the words around a heading change;
//   • a link added from the Map is a [[#…]] link where the model finds it again,
//     and taking it away gives back the text it was added to;
//   • Find finds what a box shows, whatever its case and accents, and nothing it
//     does not show; and a place in the Notes is in the last heading before it;
//   • the layout overlaps no two boxes, keeps the sides even, and a nudge moves
//     a whole branch.

import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const model = await import(pathToFileURL(path.join(ROOT, "src/notes/map-model.js")).href);
const edit = await import(pathToFileURL(path.join(ROOT, "src/notes/map-edit.js")).href);
const layout = await import(pathToFileURL(path.join(ROOT, "src/notes/map-layout.js")).href);
const find = await import(pathToFileURL(path.join(ROOT, "src/notes/map-find.js")).href);

let failures = 0;
let ran = 0;
function must(label, fn) {
  ran += 1;
  let result;
  try { result = fn(); } catch (error) { result = String(error?.stack || error); }
  const ok = result === true;
  if (!ok) failures += 1;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${label}${ok ? "" : `  ${typeof result === "string" ? result : JSON.stringify(result)}`}`);
}

const { buildMapModel, MAP_ROOT_KEY } = model;
const build = (text, title = "Physics") => buildMapModel(text, { title });
// "(root)" names the box the headings hang from, which has no words of its own.
const keyOf = (m, plain) => (plain === "(root)" ? MAP_ROOT_KEY : m.nodes.find((n) => n.plain === plain)?.key);
const node = (m, plain) => m.nodes.find((n) => n.plain === plain);
const edgesOf = (m, kind) => m.edges.filter((e) => e.kind === kind);
const pairs = (m, kind) => edgesOf(m, kind).map((e) => `${m.byKey.get(e.from).plain}>${m.byKey.get(e.to).plain}`);

const NOTE = `Intro words before any heading.

# Heat

Heat is energy in transit. It flows from hot to cold.

- Conduction
- Convection
  - nested, not a leaf
- Radiation → see [[#Entropy]]

## Entropy

**Entropy** measures disorder. Also <mark data-color="yellow">second law</mark> here.

→ causes [[#Work]]

#### Deep

Skipped a level.

# Work

Work is force times distance. Heat engines turn Heat into Work.

\`\`\`
# not a heading
[[#Heat]]
\`\`\`

Setext Title
------------

Under the setext one.
`;

must("headings nest under the nearest shallower one, a skipped level too", () => {
  const m = build(NOTE);
  const heat = node(m, "Heat");
  const entropy = node(m, "Entropy");
  const deep = node(m, "Deep");
  const work = node(m, "Work");
  return heat.parent === MAP_ROOT_KEY && entropy.parent === heat.key && deep.parent === entropy.key && work.parent === MAP_ROOT_KEY
    || JSON.stringify([heat.parent, entropy.parent, deep.parent, work.parent]);
});

must("a setext heading is a heading; a # in a code fence is not", () => {
  const m = build(NOTE);
  const headings = m.nodes.filter((n) => n.kind === "heading").map((n) => n.plain);
  return JSON.stringify(headings) === JSON.stringify(["Heat", "Entropy", "Deep", "Work", "Setext Title"]) || JSON.stringify(headings);
});

must("the file's name is not a box: the root has no words, and its summary is the opening", () => {
  const m = build(NOTE);
  const root = m.byKey.get(MAP_ROOT_KEY);
  return (root.plain === "" && root.title === "" && root.summary === "Intro words before any heading." && m.centerKey === MAP_ROOT_KEY) || JSON.stringify([root.plain, root.summary, m.centerKey]);
});

must("one top heading and nothing before it is the Map's centre", () => {
  const one = build("# Configuring environment\n\n## Underlay\n\nx\n\n## Overlay\n\ny\n");
  const two = build("# A\n\n# B\n");
  const opened = build("Opening words.\n\n# A\n\n## B\n");
  const got = [one.byKey.get(one.centerKey)?.plain, two.centerKey, opened.centerKey];
  return JSON.stringify(got) === JSON.stringify(["Configuring environment", MAP_ROOT_KEY, MAP_ROOT_KEY]) || JSON.stringify(got);
});

must("a summary is the first sentence of the first paragraph", () => {
  const m = build(NOTE);
  return node(m, "Heat").summary === "Heat is energy in transit." && node(m, "Work").summary === "Work is force times distance."
    || JSON.stringify([node(m, "Heat").summary, node(m, "Work").summary]);
});

must("a section that opens with a list takes its first item, when it is a sentence", () => {
  const m = build("# Layers\n\n- \"Workspace\" is a ROS term for where you develop with ROS 2. More here.\n- UNDERLAY: the core install\n\nIn ROS 2, underlay and overlay describe layers.\n");
  return node(m, "Layers").summary === "\"Workspace\" is a ROS term for where you develop with ROS 2." || node(m, "Layers").summary;
});

must("short items are joined with · ; numbers and nested items too, only the top level", () => {
  const m = build("# Forms\n\n1. Kinetic energy\n   - moving\n2. Potential energy\n\n3. Thermal energy\n\nAfter.\n");
  return node(m, "Forms").summary === "Kinetic energy · Potential energy · Thermal energy" || node(m, "Forms").summary;
});

must("a callout's title, or its words; a quote's words", () => {
  const a = build("# A\n\n> [!tip] Source it last\n> body words here\n");
  const b = build("# B\n\n> [!note]\n> The overlay wins over the underlay. Always.\n");
  const c = build("# C\n\n> A quote that says something long enough.\n");
  const got = [node(a, "A").summary, node(b, "B").summary, node(c, "C").summary];
  return JSON.stringify(got) === JSON.stringify(["Source it last", "The overlay wins over the underlay.", "A quote that says something long enough."]) || JSON.stringify(got);
});

must("link lines, tables and rules are passed over to the words after them", () => {
  const m = build("# Heat\n\n→ explains [[#Work]]\n\n---\n\n| a | b |\n|---|---|\n\n- → causes [[#Work]]\n\nHeat flows from hot to cold.\n\n# Work\n\nForce.\n");
  return node(m, "Heat").summary === "Heat flows from hot to cold." || node(m, "Heat").summary;
});

must("top-level items are leaves; a nested item is not; a trailing link is not the item's words", () => {
  const m = build(NOTE);
  const heat = node(m, "Heat");
  const items = heat.children.map((k) => m.byKey.get(k)).filter((n) => n.kind === "item").map((n) => n.plain);
  return JSON.stringify(items) === JSON.stringify(["Conduction", "Convection", "Radiation"]) || JSON.stringify(items);
});

must("bold terms and highlights are leaves of their section, in order", () => {
  const m = build(NOTE);
  const entropy = node(m, "Entropy");
  const leaves = entropy.children.map((k) => m.byKey.get(k)).filter((n) => n.kind !== "heading").map((n) => `${n.kind}:${n.plain}`);
  // "**Entropy**" is the section's own title: not a box again.
  return JSON.stringify(leaves) === JSON.stringify(["mark:second law"]) || JSON.stringify(leaves);
});

const RICH = `# Energy

- **Kinetic energy:** the energy of motion, ½mv².
- **Potential energy** — stored by position, as in a <span style="color: #e11d48;">raised weight</span>.
  - held in a <u>spring</u> too
  - and <mark data-color="green">chemical bonds</mark>
- A plain item that runs on for a long while, far past what a title can hold before it is cut short
- Heat: energy moving because of a <span style="background-color: yellow;">difference</span> in temperature, from the hotter body to the colder one
- Step 1: Joint torque unit sphere

Paragraph with <span style="color: blue">coloured words</span> and **bold words** and <u>underlined words</u>.

**Work:** force times distance.

# Kinetic energy again

Words.
`;

must("bold, coloured, underlined and highlighted words inside an item are the item's children", () => {
  const m = build(RICH);
  const pot = node(m, "Potential energy");
  const kids = (pot?.children || []).map((k) => m.byKey.get(k)).map((n) => `${n.kind}:${n.plain}${n.ink ? `@${n.ink}` : ""}`);
  return JSON.stringify(kids) === JSON.stringify(["term:raised weight@#e11d48", "term:spring", "mark:chemical bonds"]) || JSON.stringify(kids);
});

must("a bold lead is the item's title, and the rest its summary", () => {
  const m = build(RICH);
  const kin = node(m, "Kinetic energy");
  const pot = node(m, "Potential energy");
  return kin?.kind === "item" && /^the energy of motion/.test(kin.summary) && kin.children.length === 0
    && pot?.kind === "item" && /^stored by position/.test(pot.summary) || JSON.stringify([kin, pot].map((n) => n && [n.kind, n.title, n.summary]));
});

must("a long item's plain lead (\"Heat: …\") is its title; a short one is all title; a long one with none is cut", () => {
  const m = build(RICH);
  if (!node(m, "Step 1: Joint torque unit sphere")) return "the short item was split";
  const heat = node(m, "Heat");
  const long = m.nodes.find((n) => n.kind === "item" && n.plain.startsWith("A plain item"));
  return heat?.kind === "item" && /^energy moving/.test(heat.summary) && long && long.plain.length <= model.MAP_ITEM_TITLE_MAX && long.summary.startsWith("A plain item")
    || JSON.stringify([heat?.summary, long?.plain, long?.summary]);
});

must("a background colour alone is not a coloured word", () => {
  const m = build(RICH);
  return !m.nodes.some((n) => n.plain === "difference") || "difference is a box";
});

must("on a line of its own text, coloured, bold and underlined words are the heading's", () => {
  const m = build(RICH);
  const energy = node(m, "Energy");
  const leaves = energy.children.map((k) => m.byKey.get(k)).filter((n) => n.kind !== "item" && n.kind !== "heading").map((n) => `${n.plain}${n.ink ? `@${n.ink}` : ""}`);
  return JSON.stringify(leaves) === JSON.stringify(["coloured words@blue", "bold words", "underlined words", "Work"]) || JSON.stringify(leaves);
});

must("bold words that run on into the sentence are no lead", () => {
  const m = build("# E\n\n**Kinetic** and **potential** trade places.\n");
  const k = node(m, "Kinetic");
  return k && !k.summary || JSON.stringify(k);
});

must("a section's list summary is left off while its items are drawn beside it", () => {
  const m = build(RICH);
  const energy = node(m, "Energy");
  return energy.summaryFromList && !model.mapSummaryShown(energy, m, () => true) && model.mapSummaryShown(energy, m, (k) => m.byKey.get(k)?.kind !== "item")
    || JSON.stringify([energy.summary, energy.summaryFromList]);
});

must("a paragraph that opens with a bold lead gives the term its summary", () => {
  const m = build(RICH);
  const work = node(m, "Work");
  return work?.kind === "term" && work.summary === "force times distance." || JSON.stringify(work && [work.kind, work.summary]);
});

must("a highlight keeps its colour", () => {
  const m = build(NOTE);
  return m.nodes.find((n) => n.kind === "mark").color === "yellow" || m.nodes.find((n) => n.kind === "mark").color;
});

must("a link from an item's line starts at the item", () => {
  const m = build(NOTE);
  return pairs(m, "link").includes("Radiation>Entropy") || JSON.stringify(pairs(m, "link"));
});

must("a → line's link starts at its section, labelled by the words after the arrow", () => {
  const m = build(NOTE);
  const e = edgesOf(m, "link").find((x) => m.byKey.get(x.from).plain === "Entropy" && m.byKey.get(x.to).plain === "Work");
  return Boolean(e) && e.label === "causes" && m.byKey.get(e.from).kind === "heading" || JSON.stringify(edgesOf(m, "link"));
});

must("a link in a code fence is no line", () => {
  const m = build(NOTE);
  return !pairs(m, "link").some((p) => p.endsWith(">Heat")) || JSON.stringify(pairs(m, "link"));
});

must("a link finds its heading by id, by id without toc-, and by words (any case)", () => {
  const text = "# Alpha Beta\n\n[[#toc-gamma]] [[#gamma]] [[#GAMMA]]\n\n# Gamma\n\nx\n";
  const m = build(text);
  const links = edgesOf(m, "link");
  return links.length === 1 && (links[0].more || []).length === 2 && m.byKey.get(links[0].to).plain === "Gamma" || JSON.stringify(links);
});

must("[[This file#Part]] is this note; [[Other#Part]] is not", () => {
  const text = "# One\n\n[[Physics#Two]] and [[Chemistry#Two]]\n\n# Two\n";
  const m = build(text);
  return edgesOf(m, "link").length === 1 || JSON.stringify(edgesOf(m, "link"));
});

must("a link to a leaf's words reaches the leaf", () => {
  const text = "# One\n\n**Entropy** is here.\n\n# Two\n\n→ uses [[#Entropy]]\n";
  const m = build(text);
  const e = edgesOf(m, "link")[0];
  return e && m.byKey.get(e.to).kind === "term" && e.label === "uses" || JSON.stringify(edgesOf(m, "link"));
});

must("a mention is a title in another section's words", () => {
  const m = build(NOTE);
  return pairs(m, "mention").some((p) => p === "Work>Heat") || JSON.stringify(pairs(m, "mention"));
});

must("no mention between a section and its ancestor, nor where a link joins them", () => {
  const text = "# Energy\n\n## Kinetic\n\nKinetic energy is a kind of Energy.\n\n## Potential\n\nNot like Kinetic. → vs [[#Kinetic]]\n";
  const m = build(text);
  const p = pairs(m, "mention");
  return !p.includes("Kinetic>Energy") && !p.some((x) => x.includes("Potential") && x.includes("Kinetic")) || JSON.stringify(p);
});

must("a title every note has is never a mention", () => {
  const text = "# Summary\n\n# Heat\n\nSee the summary.\n";
  return edgesOf(build(text), "mention").length === 0 || JSON.stringify(edgesOf(build(text), "mention"));
});

must("mentions from one section are capped", () => {
  const titles = Array.from({ length: 12 }, (_, i) => `Topic${String.fromCharCode(65 + i)}`);
  const text = `# Hub\n\n${titles.join(" and ")}.\n\n${titles.map((t) => `# ${t}\n\nx\n`).join("\n")}`;
  const m = build(text);
  const fromHub = edgesOf(m, "mention").filter((e) => m.byKey.get(e.from).plain === "Hub");
  return fromHub.length === model.MAP_MENTION_CAP_PER_SECTION || fromHub.length;
});

must("keys stay put when the words around a heading change", () => {
  const a = build(NOTE);
  const b = build(NOTE.replace("Heat is energy in transit.", "Heat is energy moving, always."));
  return keyOf(a, "Entropy") === keyOf(b, "Entropy") && keyOf(a, "Radiation") === keyOf(b, "Radiation") || "keys moved";
});

must("a note with no headings is the root and its leaves", () => {
  const m = build("- one\n- two\n\nSome **bold** words.\n");
  const kinds = m.nodes.map((n) => n.kind).join(",");
  return kinds === "root,item,item,term" || kinds;
});

must("leaves past the per-section cap are counted, not drawn", () => {
  const items = Array.from({ length: 20 }, (_, i) => `- item ${i}`).join("\n");
  const m = build(`# A\n\n${items}\n`);
  const a = node(m, "A");
  return a.children.length === model.MAP_LEAVES_PER_SECTION && a.moreLeaves === 8 || JSON.stringify([a.children.length, a.moreLeaves]);
});

// ── Linking from the Map ──

const roundTrip = (text, from, to, label) => {
  const m = build(text);
  const added = edit.addMapLink(text, m, keyOf(m, from), keyOf(m, to), label);
  if (!added) return "addMapLink refused";
  const m2 = build(added.text);
  const e = edgesOf(m2, "link").find((x) => x.from === keyOf(m2, from) && x.to === keyOf(m2, to));
  if (!e) return `no link found again in ${JSON.stringify(added.text)}`;
  if ((e.label || "") !== (label || "")) return `label ${JSON.stringify(e.label)}`;
  const removed = edit.removeMapLink(added.text, e);
  if (removed !== text) return `not given back: ${JSON.stringify(removed)} vs ${JSON.stringify(text)}`;
  return true;
};

const SIMPLE = "# Heat\n\nHeat flows.\n\n- Conduction\n- Convection\n\n## Entropy\n\nSome **Order** here.\n\n# Work\n\nForce.\n";

must("a heading's link is a → line at the end of its own text, and goes away again", () => roundTrip(SIMPLE, "Work", "Heat", "drives"));
must("a link from a heading with sub-headings sits before the first of them", () => {
  const m = build(SIMPLE);
  const added = edit.addMapLink(SIMPLE, m, keyOf(m, "Heat"), keyOf(m, "Work"), "");
  return added.text.indexOf("→ [[#Work]]") < added.text.indexOf("## Entropy") && added.text.includes("- Convection\n\n→ [[#Work]]\n\n## Entropy") || JSON.stringify(added.text);
});
must("a second link from a heading goes on the line under the first", () => {
  const m = build(SIMPLE);
  const one = edit.addMapLink(SIMPLE, m, keyOf(m, "Work"), keyOf(m, "Heat"), "a");
  const m2 = build(one.text);
  const two = edit.addMapLink(one.text, m2, keyOf(m2, "Work"), keyOf(m2, "Entropy"), "b");
  return two.text.endsWith("Force.\n\n→ a [[#Heat]]\n→ b [[#Entropy]]\n") || JSON.stringify(two.text);
});
must("an item's link goes at the end of the item, and goes away again", () => roundTrip(SIMPLE, "Conduction", "Entropy", "via"));
must("a term's link goes at the end of its line, and goes away again", () => roundTrip(SIMPLE, "Order", "Work", ""));
must("a link from a heading with nothing under it", () => roundTrip("# A\n## B\n\nx\n", "A", "B", "has"));
must("a link from the file itself, with no words before the first heading", () => roundTrip("# A\n\nx\n\n# B\n", "(root)", "B", ""));
must("a link from the file itself, under its opening words", () => roundTrip("Opening.\n\n# A\n\nx\n", "(root)", "A", "starts"));
must("a link to a leaf", () => roundTrip(SIMPLE, "Work", "Order", "needs"));
must("a link to the file itself is refused", () => {
  const m = build(SIMPLE);
  return edit.addMapLink(SIMPLE, m, keyOf(m, "Work"), MAP_ROOT_KEY) === null;
});
must("a label with brackets or pipes is cleaned", () => {
  const m = build(SIMPLE);
  const added = edit.addMapLink(SIMPLE, m, keyOf(m, "Work"), keyOf(m, "Heat"), "a [b] | c");
  return added.text.includes("→ a b c [[#Heat]]") || JSON.stringify(added.text);
});
must("relabelling changes only the words between the arrow and the link", () => {
  const m = build(SIMPLE);
  const added = edit.addMapLink(SIMPLE, m, keyOf(m, "Work"), keyOf(m, "Heat"), "drives");
  const m2 = build(added.text);
  const e = edgesOf(m2, "link")[0];
  const next = edit.relabelMapLink(added.text, e, "powers");
  return next.includes("→ powers [[#Heat]]") && !next.includes("drives") || JSON.stringify(next);
});
must("removing a link in prose keeps the prose", () => {
  const text = "# A\n\nSee [[#B]] for more.\n\n# B\n";
  const m = build(text);
  const e = edgesOf(m, "link")[0];
  return edit.removeMapLink(text, e) === "# A\n\nSee for more.\n\n# B\n" || JSON.stringify(edit.removeMapLink(text, e));
});

const REPEATED = "# A\n\n## Example\n\nfirst\n\n# B\n\n## Example\n\nsecond\n\n# C\n\nwords\n";

must("a link to the second of two headings with the same words goes to the second", () => {
  const m = build(REPEATED);
  const second = m.nodes.filter((n) => n.plain === "Example")[1];
  const added = edit.addMapLink(REPEATED, m, keyOf(m, "C"), second.key, "see");
  if (!added || !added.text.includes("→ see [[#Example|#toc-example-2]]")) return JSON.stringify(added);
  const e = edgesOf(build(added.text), "link")[0];
  return e.to === second.key && e.label === "see" && edit.removeMapLink(added.text, e) === REPEATED || JSON.stringify(e);
});
must("...and one to the first is written by its words alone", () => {
  const m = build(REPEATED);
  return edit.addMapLink(REPEATED, m, keyOf(m, "C"), m.nodes.find((n) => n.plain === "Example").key).text.includes("→ [[#Example]]");
});
must("a link to an item another box's words name first is refused, not sent to that box", () => {
  const text = "# A\n\n- Same\n\n# B\n\n- Same\n\n# C\n\nx\n";
  const m = build(text);
  const items = m.nodes.filter((n) => n.plain === "Same");
  return items.length === 2 && edit.addMapLink(text, m, keyOf(m, "C"), items[0].key) !== null && edit.addMapLink(text, m, keyOf(m, "C"), items[1].key) === null;
});

// ── What is not the note's own words ──

must("a link or bold words shown as code are not a line or a box", () => {
  const m = build("# A\n\nWrite `[[#B]]` to link and `**bold**` for bold; [[#C]] is one.\n\n# B\n\nx\n\n# C\n");
  return pairs(m, "link").join() === "A>C" && !m.nodes.some((n) => n.plain === "bold") || JSON.stringify(m.nodes.map((n) => n.plain));
});
must("a # or a - inside block maths or a comment is no heading and no item", () => {
  const m = build("# A\n\n$$\n- a\n# b\n$$\n\n<!--\n# hidden\n\n- gone\n-->\n\nReal words.\n\n\\[\n# c\n\\]\n\n## Real\n\n- d\n");
  return m.nodes.map((n) => n.plain).join() === ",A,Real,d" && node(m, "A").summary === "Real words." || JSON.stringify(m.nodes.map((n) => [n.plain, n.summary]));
});
must("maths or a comment never closed hides nothing", () => {
  const m = build("# A\n\n$$\n\n## B\n\n<!-- never closed\n\n## C\n");
  return m.nodes.map((n) => n.plain).join() === ",A,B,C" || JSON.stringify(m.nodes.map((n) => n.plain));
});

// ── Keys in every script ──

const BENGALI = "# তাপ\n\n## শক্তি\n\n- এক\n\n## কাজ\n";
must("a heading in another script keeps its key when one is added above it", () => {
  const before = keyOf(build(BENGALI), "কাজ");
  const after = keyOf(build(BENGALI.replace("## শক্তি", "## নতুন\n\n## শক্তি")), "কাজ");
  return before === after && before !== "section-3" || JSON.stringify([before, after]);
});
must("...and says the key it had before, for what a file saved under it", () => {
  const m = build(BENGALI);
  return node(m, "তাপ").oldKey === "section" && node(m, "শক্তি").oldKey === "section-2" && node(m, "এক").oldKey === "section-2/item:section" && node(m, "কাজ").oldKey === "section-3" || JSON.stringify(m.nodes.map((n) => [n.key, n.oldKey]));
});
must("a title in a–z has the key it always had", () => build(NOTE).nodes.every((n) => n.oldKey === undefined || n.oldKey === ""));

// ── What a big Map opens at ──

const bigNote = (chapters, sections, items) => Array.from({ length: chapters }, (_, c) => `# Ch ${c}\n\n${Array.from({ length: sections }, (_u, s) => `## S ${c}.${s}\n\n${Array.from({ length: items }, (_v, i) => `- i ${c}.${s}.${i}\n`).join("")}`).join("\n")}`).join("\n");
const openCount = (m, folds, leaves = true) => {
  const hidden = new Set(folds.flatMap((k) => model.mapSubtreeKeys(m, k).slice(1)));
  return m.nodes.filter((n) => !hidden.has(n.key) && n.key !== MAP_ROOT_KEY && (leaves || n.kind === "heading")).length;
};
must("a short note opens with nothing folded", () => model.mapDefaultFolds(build(NOTE)).length === 0);
must("a long note opens at the deepest level that shows no more than fits", () => {
  const m = build(bigNote(10, 8, 6)); // 10 chapters, 80 sections, 480 items
  const n = openCount(m, model.mapDefaultFolds(m));
  return n === 90 || n;
});
must("...with Leaves off, by its headings alone", () => {
  const m = build(bigNote(10, 8, 6));
  return model.mapDefaultFolds(m, { leaves: false }).length === 0;
});
must("...and always its first level, however wide", () => {
  const m = build(bigNote(200, 1, 1));
  return openCount(m, model.mapDefaultFolds(m)) === 200;
});

// ── Layout ──

const sizesFor = (m, w = 100, h = 30) => new Map(m.nodes.map((n) => [n.key, { w, h }]));
const overlaps = (pos) => {
  const list = [...pos.entries()];
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const a = list[i][1];
      const b = list[j][1];
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) return `${list[i][0]} overlaps ${list[j][0]}`;
    }
  }
  return null;
};

const BIG = Array.from({ length: 6 }, (_, i) => `# Part ${i}\n\n${Array.from({ length: i + 1 }, (_, j) => `## Sub ${i}.${j}\n\n- a${i}${j}\n- b${i}${j}\n`).join("\n")}`).join("\n");

must("no two boxes overlap", () => {
  const m = build(BIG);
  const { pos } = layout.layoutMap(m, sizesFor(m));
  return pos.size === m.nodes.length && !overlaps(pos) || overlaps(pos) || pos.size;
});

must("boxes of different sizes do not overlap either", () => {
  const m = build(BIG + NOTE);
  const sizes = new Map(m.nodes.map((n, i) => [n.key, { w: 60 + (i * 37) % 140, h: 20 + (i * 13) % 50 }]));
  return !overlaps(layout.layoutMap(m, sizes).pos) || overlaps(layout.layoutMap(m, sizes).pos);
});

must("branches go both sides, the root in the middle", () => {
  const m = build(BIG);
  const { pos } = layout.layoutMap(m, sizesFor(m));
  const sides = new Set(m.byKey.get(MAP_ROOT_KEY).children.map((k) => pos.get(k).side));
  const root = pos.get(MAP_ROOT_KEY);
  return sides.has(1) && sides.has(-1) && root.x === -50 && root.y === -15 || JSON.stringify([...sides, root]);
});

must("children sit outward of their parent", () => {
  const m = build(BIG);
  const { pos } = layout.layoutMap(m, sizesFor(m));
  return m.nodes.every((n) => {
    if (!n.parent || n.parent === MAP_ROOT_KEY) return true;
    const p = pos.get(n.parent);
    const c = pos.get(n.key);
    return c.side === 1 ? c.x > p.x + p.w : c.x + c.w < p.x;
  }) || "a child on the wrong side";
});

must("a nudge moves the box and its branch, and nothing else", () => {
  const m = build(BIG);
  const plain = layout.layoutMap(m, sizesFor(m)).pos;
  const key = keyOf(m, "Part 2");
  const moved = layout.layoutMap(m, sizesFor(m), { offsets: { [key]: [40, 0] } }).pos;
  const branch = new Set(model.mapSubtreeKeys(m, key));
  return [...plain.keys()].every((k) => {
    const a = plain.get(k);
    const b = moved.get(k);
    return branch.has(k) ? b.x === a.x + 40 && b.y === a.y : b.x === a.x && b.y === a.y;
  }) || "the nudge moved the wrong boxes";
});

must("a branch keeps its side whatever is written, when the sides are handed back", () => {
  let seed = 11;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const noteOf = (counts) => `# Top\n\n${counts.map((k, i) => `## Section ${i}\n\n${Array.from({ length: k }, (_, j) => `- item ${i} ${j}\n`).join("")}`).join("\n")}`;
  const sizeUp = (m) => new Map(m.nodes.map((n) => [n.key, n.kind === "heading" ? { w: 160, h: 46 } : { w: 100, h: 27 }]));
  for (let t = 0; t < 200; t += 1) {
    const counts = Array.from({ length: 5 + rnd(6) }, () => 1 + rnd(6));
    const a = build(noteOf(counts));
    const first = layout.layoutMap(a, sizeUp(a), { rootKey: a.centerKey });
    counts[rnd(counts.length)] += 1 + rnd(4);
    const b = build(noteOf(counts));
    const { sides } = layout.layoutMap(b, sizeUp(b), { rootKey: b.centerKey, sides: first.sides });
    if (Object.keys(first.sides).some((k) => sides[k] !== first.sides[k])) return `trial ${t} threw a branch across`;
  }
  return true;
});

must("...a new branch goes to the shorter side", () => {
  const m = build("# Top\n\n## A\n\n- 1\n- 2\n- 3\n\n## B\n\n- 4\n\n## New\n");
  const { sides, pos } = layout.layoutMap(m, sizesFor(m), { rootKey: m.centerKey, sides: { a: 1, b: -1 } });
  return sides.new === -1 && pos.get("new").x < pos.get("top").x || JSON.stringify(sides);
});

const overlapIn = (pos) => {
  const list = [...pos.entries()];
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const [ka, a] = list[i];
      const [kb, b] = list[j];
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) return [ka, kb];
    }
  }
  return null;
};

must("a nudge that drops a box on another is settled: nothing overlaps", () => {
  const m = build(BIG);
  const plain = layout.layoutMap(m, sizesFor(m)).pos;
  const keys = [...plain.keys()].filter((k) => k !== "root");
  const [k1, k2] = [keys[3], keys[9]];
  const a = plain.get(k1);
  const b = plain.get(k2);
  const moved = layout.layoutMap(m, sizesFor(m), { offsets: { [k2]: [a.x - b.x + 10, a.y - b.y + 5] } }).pos;
  return overlapIn(moved) === null || JSON.stringify(overlapIn(moved));
});

must("boxes bigger than they were laid out at are settled too", () => {
  const m = build(BIG);
  const { pos } = layout.layoutMap(m, sizesFor(m));
  pos.forEach((p) => { p.h += 30; });
  layout.settleOverlaps(pos);
  return overlapIn(pos) === null || JSON.stringify(overlapIn(pos));
});

must("siblings tuck in by their outlines: a lopsided tree is no taller than its tallest column needs", () => {
  // One branch with a deep, tall arm; a sibling of one box. Stacked by bands
  // the sibling sat under the whole of the first; by outlines, beside its arm.
  const deep = "# Top\n\n## Mid\n\n### A\n\n#### A1\n\n##### A1a\n\n##### A1b\n\n##### A1c\n\n##### A1d\n\n##### A1e\n\n##### A1f\n\n### B\n";
  const m = build(deep);
  const { pos } = layout.layoutMap(m, sizesFor(m), { rootKey: m.centerKey });
  const a = pos.get(keyOf(m, "A"));
  const b = pos.get(keyOf(m, "B"));
  const a1f = pos.get(keyOf(m, "A1f"));
  // B, A's sibling, goes right under A — beside A1's column, not under A1f.
  return a.side === b.side && b.y > a.y && b.y < a1f.y || JSON.stringify([a, b, a1f]);
});

must("a line goes round a box between its ends, and its label sits on no box", () => {
  const a = { x: 0, y: 0, w: 100, h: 40 };
  const b = { x: 400, y: 0, w: 100, h: 40 };
  const wall = { x: 180, y: -60, w: 140, h: 160 };
  const r = layout.routeCross(a, b, { boxes: [a, b, wall], labelSize: { w: 50, h: 14 } });
  const [lx, ly] = r.label;
  const label = { x: lx - 25, y: ly - 7, w: 50, h: 14 };
  const onBox = [a, b, wall].some((q) => label.x < q.x + q.w && q.x < label.x + label.w && label.y < q.y + q.h && q.y < label.y + label.h);
  return r.hits === 0 && !onBox || JSON.stringify(r);
});

// The Map of a short note, as boxes: the one link that has to leave by one side and
// arrive by another, over everything between. No arc from middle to middle is clear.
must("a line with no clear arc leaves by another side, and a dragged one does not look for it", () => {
  const boxes = [[-15, -17, 31, 34], [80, -73, 66, 52], [210, -153, 73, 52], [210, -93, 80, 52], [354, -105, 136, 34], [354, -63, 122, 34], [210, -33, 73, 34], [210, 15, 115, 34],
    [389, 15, 108, 34], [80, 89, 66, 52], [210, 77, 80, 34], [210, 119, 129, 34], [-159, -72, 80, 52], [-194, 8, 115, 52], [-331, -4, 73, 34], [-345, 38, 87, 34]].map(([x, y, w, h]) => ({ x, y, w, h }));
  const full = layout.routeCross(boxes[8], boxes[12], { boxes });
  const quick = layout.routeCross(boxes[8], boxes[12], { boxes, quick: true });
  return full.hits === 0 && quick.hits > 0 || JSON.stringify([full, quick]);
});

// A box is as wide as its words in whatever font the device has, and a link that was
// clear in Inter went through a box in another. So: the same note at many letter widths.
must("no link of a short note crosses a box, nor its label sits on one, however wide the letters", () => {
  const m = build(`# Forces\n\n- **Gravity:** pulls masses together → causes [[#Orbits]]\n- **Friction** — resists sliding\n- Tension\n\n## Newton's laws\n\n**Every action** has an equal and opposite reaction. → explains [[#Momentum]]\n\n# Orbits\n\nAn orbit is a fall that keeps missing.\n\n- Ellipses\n- Escape velocity → needs [[#Energy budget]]\n\n# Momentum\n\nMass times velocity.\n\n# Energy budget\n\n**Kinetic** and **potential** trade places. → see also [[#Forces]]\n`);
  const bad = [];
  for (let letter = 5.5; letter <= 8.5; letter += 0.1) {
    const sizes = new Map(m.nodes.map((n) => {
      const width = 24 + (n.plain || "x").length * letter;
      return [n.key, { w: Math.round(Math.min(250, width)), h: 16 + 18 * Math.ceil(width / 250) + (n.summary ? 18 : 0) }];
    }));
    const { pos } = layout.layoutMap(m, sizes);
    const boxes = [...pos.values()];
    const labels = [];
    const links = edgesOf(m, model.MAP_EDGE_LINK);
    if (links.length !== 4) return `${links.length} links`;
    links.forEach((e) => {
      const size = { w: 10 + e.label.length * letter, h: 14 };
      const r = layout.routeCross(pos.get(e.from), pos.get(e.to), { boxes, labels, labelSize: size });
      const [x, y] = r.label;
      const onBox = boxes.some((q) => x - size.w / 2 < q.x + q.w && q.x < x + size.w / 2 && y - size.h / 2 < q.y + q.h && q.y < y + size.h / 2);
      if (r.hits || onBox) bad.push(`${letter.toFixed(1)} ${e.label}${onBox ? " (label)" : ""}`);
    });
  }
  return bad.length === 0 || bad.join(", ");
});

must("a line that is clear at once is not sent round", () => {
  const a = { x: 0, y: 0, w: 100, h: 40 };
  const b = { x: 400, y: 30, w: 100, h: 40 };
  const far = { x: 180, y: 400, w: 140, h: 60 };
  return layout.routeCross(a, b, { boxes: [a, b, far] }).d === layout.routeCross(a, b, { boxes: [a, b, far], quick: true }).d;
});

must("two lines between the same two boxes are drawn apart", () => {
  const a = { x: 0, y: 0, w: 100, h: 40 };
  const b = { x: 400, y: 100, w: 100, h: 40 };
  const one = layout.routeCross(a, b, { boxes: [a, b] });
  const two = layout.routeCross(b, a, { boxes: [a, b], avoid: [one.cubic] });
  return Math.hypot(one.mid[0] - two.mid[0], one.mid[1] - two.mid[1]) > 18 || JSON.stringify([one.mid, two.mid]);
});

must("a folded branch takes no room", () => {
  const m = build(BIG);
  const folded = new Set(model.mapSubtreeKeys(m, keyOf(m, "Part 5")).slice(1));
  const { pos } = layout.layoutMap(m, sizesFor(m), { visible: (k) => !folded.has(k) });
  return pos.size === m.nodes.length - folded.size && !overlaps(pos) || pos.size;
});

must("the same input lays out the same", () => {
  const m = build(BIG);
  const a = JSON.stringify([...layout.layoutMap(m, sizesFor(m)).pos]);
  const b = JSON.stringify([...layout.layoutMap(m, sizesFor(m)).pos]);
  return a === b;
});

must("a cross line leaves and reaches the boxes' edges", () => {
  const a = { x: 0, y: 0, w: 100, h: 40 };
  const b = { x: 300, y: 200, w: 80, h: 30 };
  const { d, mid } = layout.crossPath(a, b);
  const nums = d.match(/-?\d+(\.\d+)?/g).map(Number);
  const [x1, y1] = nums;
  const [x2, y2] = nums.slice(-2);
  const onEdge = (box, x, y) => (Math.abs(x - box.x) < 0.2 || Math.abs(x - box.x - box.w) < 0.2 || Math.abs(y - box.y) < 0.2 || Math.abs(y - box.y - box.h) < 0.2);
  return onEdge(a, x1, y1) && onEdge(b, x2, y2) && Array.isArray(mid) || d;
});


// ── What a press on a box searches the Notes for ──
// The words as a reader sees them: never a bullet's "- ", "1. " or "[ ] ", a
// quote's ">", half a colour or underline tag, or a [[#link]]'s brackets.
const JUMP = `- **Gravity:** pulls masses together → causes [[#Orbits]]
- **Friction** — resists, turning <span style="color: #2563eb;">motion into heat</span>
  - stronger on <u>rough surfaces</u>
1. Step one with $x^2$ in it
- [ ] Revise the third law
> - Quoted bullet about drag
`;
const jumpLine = (n) => JUMP.split("\n").slice(0, n).join("\n").length + (n ? 1 : 0);
const needles = (n, extra = {}) => model.mapJumpNeedles(JUMP, { start: jumpLine(n), plain: "", title: "", ...extra });
must("a bullet is searched for without its marker, a [[#link]] as its words", () => {
  const got = needles(0);
  return got[0] === "Gravity: pulls masses together → causes Orbits" && got.includes("Gravity: pulls masses together → causes") || got;
});
must("a coloured word is searched for without its tag", () => {
  const at = JUMP.indexOf("<span");
  const got = model.mapJumpNeedles(JUMP, { start: at, plain: "motion into heat" });
  return got[0] === "motion into heat" || got;
});
must("a sub-bullet's underlined words, a numbered, a ticked and a quoted bullet", () => {
  const got = [needles(2)[0], needles(3), needles(4)[0], needles(5)[0]];
  return got[0] === "stronger on rough surfaces" && got[1].includes("Step one with") && got[2] === "Revise the third law" && got[3] === "Quoted bullet about drag" || got;
});
must("...and last of all the box's own words", () => {
  const got = needles(0, { plain: "Gravity", title: "**Gravity**" });
  return got[got.length - 1] === "Gravity" || got;
});
must("a word set apart on a bullet's own line starts where it is written, after the marker", () => {
  const text = "# Forces\n\n- **Friction** — turning <span style=\"color: #2563eb;\">motion into heat</span>\n- [ ] Task with **bold word** in it\n";
  const m = build(text);
  const at = (plain) => text.slice(node(m, plain).start, node(m, plain).start + 6);
  return at("motion into heat") === "<span " && at("bold word") === "**bold" || [at("motion into heat"), at("bold word")];
});
must("the words set apart at a place end after their closing mark", () => {
  const at = JUMP.indexOf("<span");
  const bold = JUMP.indexOf("**Gravity");
  return JUMP.slice(at, model.mapJumpWordEnd(JUMP, at)).endsWith("heat</span>") && JUMP.slice(bold, model.mapJumpWordEnd(JUMP, bold)) === "**Gravity:**" && model.mapJumpWordEnd(JUMP, 0) === -1;
});

// ── Boxes keep their words as Markdown, so the Map can draw them ──
// A box's title and summary (summaryMd) are drawn the way the Notes draw them
// (src/notes/map-inline.js); plain and summary stay the plain words.
const MATHS = `# Spacecraft Model

Pose defined in world frame $^W X^B$ parametrized by position $(x,y)$ and orientation $\\theta$ of the body.

- Pose defined in world frame $^W X^B$ parametrized by position $(x,y)$ and orientation $\\theta$
- If we take the input $F_{i,Wx}$, then the dynamics are affine in the input plus a constant term.
- **Translation:** the acceleration \\(\\ddot{z}\\) depends on the inputs.

## Notation

> $^A p^C$ is the position vector of C measured from A, written in frame A.

### Ratio

<mark data-color="green">$\\frac{a}{b}$ ratio</mark> and <span style="color: #2563eb;">coloured $x_1$ words</span>.
`;

must("a long item's title and summary keep their maths whole", () => {
  const m = build(MATHS);
  const pose = m.nodes.find((n) => n.kind === "item" && n.plain.startsWith("Pose defined"));
  return pose && /\$\^W X\^B\$/.test(pose.title) && (pose.title.match(/\$/g) || []).length % 2 === 0
    && /\$\\theta\$/.test(pose.summaryMd) && /\$\(x,y\)\$/.test(pose.summaryMd)
    && !pose.summary.includes("$") || JSON.stringify(pose && [pose.title, pose.summaryMd, pose.summary]);
});
must("subscripts survive in the summary's Markdown; the plain words stay plain", () => {
  const m = build(MATHS);
  const input = m.nodes.find((n) => n.kind === "item" && n.plain.startsWith("If we take"));
  return input && input.summaryMd.includes("$F_{i,Wx}$") && input.summary.startsWith("If we take the input")
    || JSON.stringify(input && [input.title, input.summaryMd, input.summary]);
});
must("a bold lead's rest keeps \\(…\\) maths", () => {
  const m = build(MATHS);
  const t = node(m, "Translation");
  return t && t.summaryMd.includes("\\(\\ddot{z}\\)") || JSON.stringify(t && [t.title, t.summaryMd]);
});
must("a paragraph's and a quote's summary keep their maths", () => {
  const m = build(MATHS);
  const sec = node(m, "Spacecraft Model");
  const notation = node(m, "Notation");
  return sec.summaryMd.startsWith("Pose defined in world frame $^W X^B$") && notation.summaryMd.startsWith("$^A p^C$ is the position")
    || JSON.stringify([sec.summaryMd, notation.summaryMd]);
});
must("a highlight's and a coloured term's title keep their maths", () => {
  const m = build(MATHS);
  const mark = m.nodes.find((n) => n.kind === "mark");
  const ink = m.nodes.find((n) => n.ink);
  return mark?.title.includes("$\\frac{a}{b}$") && ink?.title.includes("$x_1$") || JSON.stringify([mark?.title, ink?.title]);
});
must("a cut never lands in a formula and closes what it left open", () => {
  const long = `**${"word ".repeat(20)}$a+b$** <span style="color: red">${"more ".repeat(10)}</span>`;
  const cut = model.mapCutMd(long, 30);
  const maths = model.mapCutMd(`${"x".repeat(25)} $\\alpha + \\beta + \\gamma$ tail words`, 30);
  return cut.endsWith("…**") && (maths.includes("$\\alpha + \\beta + \\gamma$") || !maths.includes("$"))
    && model.mapCutMd(`<span style="color: red">${"red ".repeat(20)}</span>`, 20).endsWith("…</span>")
    || JSON.stringify([cut, maths]);
});
must("a sentence does not end at a full stop inside maths", () => {
  const s = model.mapFirstSentenceMd("The value $x = 1.5$ is the start of it all. Then more.");
  return s === "The value $x = 1.5$ is the start of it all." || s;
});

// ── Find, and where a place is ──
const FIND = `Opening words about entropy.

# Résumé of Heat

Warmth goes from hot to cold.

- Conduction: through solids
- **Convection** in air

## Chain rule

- first bullet
- second bullet

# Cold

Nothing but heat missing.
`;
const found = (m, query, options) => find.mapFindMatches(m, query, options).map((key) => m.byKey.get(key).plain || "(root)");
must("Find matches titles and summaries, whatever the case and accents, in the Map's order", () => {
  const m = build(FIND);
  const got = [found(m, "resume"), found(m, "HEAT"), found(m, "hot to")];
  return JSON.stringify(got) === JSON.stringify([["Résumé of Heat"], ["Résumé of Heat", "Cold"], ["Résumé of Heat"]]) || JSON.stringify(got);
});
must("Find wants every word typed, in any order, and nothing for no words", () => {
  const m = build(FIND);
  const got = [found(m, "rule chain"), found(m, "rule bullet"), found(m, "  "), found(m, "zebra")];
  return JSON.stringify(got) === JSON.stringify([["Chain rule"], [], [], []]) || JSON.stringify(got);
});
must("Find leaves a summary that repeats its items to the items, and finds it with Leaves off", () => {
  const m = build(FIND);
  const got = [found(m, "second bullet"), found(m, "first bullet", { leaves: false })];
  return got[0].join() === "second bullet" && got[1].join() === "Chain rule" || JSON.stringify(got);
});
must("Find finds no summary with Summaries off, and the words the Notes open with at the centre", () => {
  const m = build(FIND);
  const got = [found(m, "warmth"), found(m, "warmth", { summaries: false }), found(m, "entropy")];
  return JSON.stringify(got) === JSON.stringify([["Résumé of Heat"], [], ["(root)"]]) || JSON.stringify(got);
});
must("a match folded away is under the folds that have to be opened for it", () => {
  const m = build(FIND);
  const folds = new Set([keyOf(m, "Résumé of Heat"), keyOf(m, "Chain rule"), keyOf(m, "Cold")]);
  const over = find.mapFoldsOver(m, folds, keyOf(m, "second bullet"));
  return over.join() === [keyOf(m, "Chain rule"), keyOf(m, "Résumé of Heat")].join() && !find.mapFoldsOver(m, folds, keyOf(m, "Cold")).length || JSON.stringify(over);
});
must("a place in the Notes is in the last heading at or before it, else at the centre", () => {
  const m = build(FIND);
  const at = (words, by = 0) => m.byKey.get(find.mapSectionAt(m, FIND.indexOf(words) + by))?.plain;
  const got = [at("Opening"), at("# Résumé"), at("# Résumé", -1), at("Conduction"), at("second"), at("# Cold"), at("missing")];
  return JSON.stringify(got) === JSON.stringify(["", "Résumé of Heat", "", "Résumé of Heat", "Chain rule", "Cold", "Cold"]) || JSON.stringify(got);
});

console.log(`CHECK: ${ran} checks · ${failures} failed`);
process.exit(failures ? 1 : 0);
