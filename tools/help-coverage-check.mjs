// Does the Help guide say what the app does now?
//
//   node tools/help-coverage-check.mjs
//
// Nothing checked it. Features landed with their own checks and their own
// commit messages, and the Help guide (☰ → Help & Guide, the #helpModal in
// index.html) — the only manual a person using the app ever reads — learnt of
// them or did not, by chance. A pass over the last thirty commits found seven
// it had never been told about (the middle mouse button that pans the page,
// copies pasted where the mouse is, the ＋ Page pill, page numbers, the widest
// a Block grows, bare numbers in the style boxes, the Canvas PDF's selectable
// words) and two things it still described that had gone (the ◢ corner of a
// Block, a Block growing "up to the page's right edge").
//
// So: one row per feature — the module that does it, and a phrase the guide
// must contain for it. A feature whose module is gone fails here too, so a row
// cannot outlive what it describes. And one row per RETIRED phrase: words that
// described something the app no longer does. NOMENCLATURE.md and README.md
// are held to the names they own the same way.
//
// When you add a feature a person has to be told about, add its row.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(path.join(ROOT, "index.html"), "utf8");
const nomenclature = readFileSync(path.join(ROOT, "NOMENCLATURE.md"), "utf8");
const readme = readFileSync(path.join(ROOT, "README.md"), "utf8");

// The guide alone: from #helpModal to the end of its section.
const start = html.indexOf('id="helpModal"');
const end = html.indexOf('id="appInfoModal"');
const help = start >= 0 && end > start
  ? html.slice(start, end)
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&#43;/g, "+").replace(/&#9633;/g, "□").replace(/&#8943;/g, "⋯").replace(/&hellip;/g, "…")
    .replace(/&[a-z]+;|&#\d+;/g, " ")
    .replace(/\s+/g, " ")
  : "";

// [what, module that does it, phrases the guide must hold (all of them)]
const FEATURES = [
  ["Deleting a quick note", "src/quick-notes/store.js", ["deletes one note, with Undo"]],
  ["Looking a word up", "src/dictionary/popup.js", ["one to three words", "open book", "Save word", "every meaning it has", "tap it to put it first", "press Enter to look it up"]],
  ["A word's Hindi, and how it is said", "src/dictionary/hindi.js", ["Hindi and English", "Everyday", "AI was written by a computer", "in Hindi letters and in plain English", "chooses what it shows"]],
  ["Saved words, underlined and in several files", "src/dictionary/saved-marks.js", ["thin dotted line", "Add to this file", "Take out of this file"]],
  ["A file's own words", "src/panels/drawer-words.js", ["only the words saved from this file", "↪ Go to it"]],
  ["A word at a time, by swiping", "src/quick-notes/word-view.js", ["Swipe left for the next word", "never changes anything", "one line for each word"]],
  ["Words exported", "src/quick-notes/words-export.js", ["for Excel (CSV), as Markdown, or for Anki"]],
  ["The dictionary offline, and what is asked online", "src/dictionary/download.js", ["Download the dictionary", "downloads by itself", "set to save data", "the card says what", "only that word is sent", "dictionaryapi.dev"]],
  ["Words, and practising them", "src/quick-notes/practise.js", ["▶ Practise", "Still learning or Mastered", "Mastered words are not asked again"]],
  ["Sign Out syncs first", "src/ui/sign-out.js", ["Signing out keeps them", "syncs everything first"]],
  ["Live editing in the Notes", "src/notes/live/live-editor.js", ["Live editing", "Only the line the caret is on shows its Markdown"]],
  ["The Live | Source switch", "src/notes/live/live-switch.js", ["Live | Source", "cannot load"]],
  ["The / menu", "src/notes/slash-menu.js", ["The / menu", "/table 3x4", "Groceries /todo", "/bold writes ****", "/bold Hello writes **Hello**"]],
  ["The Mermaid diagram form", "src/notes/mermaid-builder.js", ["Mermaid diagram", "/mermaid seq 5", "stand-in names A, B, C"]],
  ["Code blocks and picture grips in Live editing", "src/notes/live/live-decorations.js", ["a code block keeps its colours", "corner grip to resize it"]],
  ["Callouts", "src/render/callouts.js", ["Callouts", "[!tip]-", "Callout shape"]],
  ["Your own callouts", "src/notes/callout-editor.js", ["Your own callouts", "New callout…", "/recipe Pasta", "logo"]],
  ["Section lines in Notes", "src/notes/section-lines.js", ["Section lines"]],
  ["One colour for every heading", "styles/b6-heading-ink.css", ["Heading colour", "Headings → Colour", "By level"]],
  ["The Map of the Notes", "src/notes/map-view.js", ["◇ Map", "beside the Notes", "Reset layout", "Leaves", "Summaries", "Mentions", "coloured, underlined or highlighted", "go round the boxes", "Just reading?", "Show in the Notes", "its place lights up for a moment"]],
  ["Find on the Map, and where you are", "src/notes/map-find.js", ["Where am I?", "green ring", "looks for words in the boxes", "A long note opens folded"]],
  ["Links drawn on the Map", "src/notes/map-edit.js", ["[[#Heading]]", "→ handle", "Make it a link", "Delete link"]],
  ["The Map to the Canvas", "src/notes/map-to-canvas.js", ["The Map, to draw on", "To the Canvas", "a page that grows to hold it", "square-cornered"]],
  ["The × that closes side by side", "src/ui/view-mode.js", ["closes the one you are not working in"]],
  ["Tab icons when their words don't fit", "src/ui/view-mode.js", ["show just their icons"]],
  ["The middle mouse button pans a page", "src/documents/middle-pan.js", ["middle mouse button", "drag"]],
  ["Copied Blocks, shapes and ink paste at the mouse", "src/documents/canvas-selection.js", ["where the mouse is", "lassoed ink"]],
  ["Insert → Paste blocks", "src/documents/block-place.js", ["Paste blocks"]],
  ["＋ Page between Canvas pages", "src/documents/pdf-view.js", ["＋ Page"]],
  ["Canvas page numbers and their switch", "src/documents/notebook.js", ["page number", "Page numbers"]],
  ["Page setup", "src/documents/canvas-setup-dialog.js", ["Page setup"]],
  ["The widest a Block grows", "src/documents/block-measure.js", ["Widest a Block grows", "62%"]],
  ["Balanced Block width", "src/documents/block-measure.js", ["Block width", "balanced", "Longest line"]],
  ["To the Canvas: highlights and cards as Blocks", "src/documents/canvas-feed.js", ["Highlights to the Canvas", "To the Canvas", "on the Canvas", "Fill with each highlight's colour", "last Block"]],
  ["Dragging onto the Canvas from beside", "src/documents/canvas-drop.js", ["Drag it across", "grip", "a small chip naming what you picked up"]],
  ["Any part of a web page onto the Canvas", "src/documents/web-clip-drop.js", ["Recall Drag to Canvas", "hold Shift as you let go"]],
  ["Connectors pinned to a Block's edge", "src/documents/pdf-connectors.js", ["Let go on the edge"]],
  ["Dragging onto another page", "src/documents/page-handoff.js", ["over another page"]],
  ["View only", "src/documents/view-only.js", ["View only"]],
  ["Search prefix", "src/ui/web-search.js", ["Search the web for what you selected", "Search prefix", "meaning of entropy"]],
  ["Bare numbers in the style boxes", "src/ui/style-settings.js", ["a bare number is enough"]],
  ["The Canvas PDF's words are words", "src/documents/pdf-export.js", ["select, copy and search"]],
  ["Canvas pages that grow as needed", "src/documents/canvas-extent.js", ["Grows as needed", "shrinks back", "Pages grow as needed"]],
  ["A page growing while something is dragged past its edge", "src/documents/page-grow-preview.js", ["Page grows", "Where the pointer is decides the page"]],
  ["Boundless Canvas pages", "src/documents/canvas-extent.js", ["Boundless", "cut to exactly what is on it"]],
  ["The Canvas as one web page", "src/export/canvas-html.js", ["Web page (.html)", "moving pictures (GIFs) play"]],
  ["Back up one file, a folder, ticked files or the library", "src/backup/share-dialog.js", ["whole library", "one file", "one folder", "Back up this folder"]],
  ["The offline viewer in every backup", "src/backup/viewer-pack.js", ["index.html", "offline viewer", "read-only"]],
  [".zip or .recall", "src/backup/backup.js", ["Save as .zip"]],
  ["Web pictures downloaded into a backup", "src/backup/backup.js", ["Download pictures from other websites too", "wsrv.nl"]],
  ["Web pictures saved into a file", "src/images/keep-web-images.js", ["Save web pictures into this file"]],
  ["Recently deleted and Undo", "src/library/trash.js", ["Recently deleted", "Undo", "30 days", "Delete forever"]],
  ["One choice when a folder is deleted", "src/library/folder-tree.js", ["Delete folder…", "keep its files"]],
  ["One location for every view of My Files", "src/library/folder-tree.js", ["location bar", "Folders here", "press a folder's name in Tree to go there", "same view, folder and scroll position"]],
  ["Just made comes first, even empty", "src/library/folders.js", ["you just made comes first, even empty"]]
];

// Words that described something the app no longer does.
const RETIRED = [
  ["◢ corner", "a Block's resize corner is no longer painted (9084466)"],
  ["up to the page's right edge, then taller", "a Canvas Block grows to the reading width, not the page's edge (d81b270)"],
  ["Export → Share (.recall — everything)", "the menu item is Back up or share now"],
  ["category editor", "the per-row folder <select> is gone — Move to folder… in ⋯ (my-files polish)"],
  ["bulk Load", "Load is Open everywhere in My Files"],
  ["In folder", "Grid's folder filter is gone — Grid shows the location (my-files round 2)"]
];

// [file text, file name, phrases it must hold]
const OWNED = [
  [nomenclature, "NOMENCLATURE.md", ["Offline viewer", "Web pictures", "middle-pan.js", "viewer-pack.js", "keep-web-images.js", "Paste blocks", "Boundless", "Grows as needed", "Recently deleted", "trash.js", "canvas-extent.js", "canvas-html.js", "page-grow-preview.js", "The pointer decides the page", "Save word", "qn:words", "words-tab.js", "recall-dictionary-en-2", "The Map", "meta.notesMap", "map-model.js", "Location", "recall:myFilesScroll-v1"]],
  [readme, "README.md", ["index.html", "viewer/files/0001.js", "wsrv.nl", "keep-web-images.js", "backup-viewer", "help-coverage", "build-dictionary.mjs", "build-hindi.mjs", "dictionary/LICENSE.txt", "dictionary/GPL-3.txt", "api.dictionaryapi.dev"]]
];

let ran = 0;
let failed = 0;
function check(label, ok, detail = "") {
  ran += 1;
  if (!ok) failed += 1;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${label}${!ok && detail ? `  — ${detail}` : ""}`);
}

check("the Help guide is found in index.html", help.length > 20000, `${help.length} characters`);
for (const [what, module, phrases] of FEATURES) {
  const gone = phrases.filter((phrase) => !help.includes(phrase));
  check(`Help tells of: ${what}`, existsSync(path.join(ROOT, module)) && !gone.length,
    !existsSync(path.join(ROOT, module)) ? `${module} no longer exists — retire or update this row` : `missing ${gone.map((p) => `“${p}”`).join(", ")}`);
}
for (const [phrase, why] of RETIRED) {
  check(`Help no longer says “${phrase}”`, !help.includes(phrase), why);
}
for (const [text, name, phrases] of OWNED) {
  const gone = phrases.filter((phrase) => !text.includes(phrase));
  check(`${name} names what it owns`, !gone.length, `missing ${gone.map((p) => `“${p}”`).join(", ")}`);
}

console.log(`\n  ${ran} checks · ${failed} failed`);
process.exit(failed ? 1 : 0);
