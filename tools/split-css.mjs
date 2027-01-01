// Cut styles.css into ordered files, without changing the cascade.
//
//   node tools/split-css.mjs          # split, then verify
//   node tools/split-css.mjs --check  # verify only
//   node tools/split-css.mjs --force  # ...and re-cut a slice somebody has edited,
//                                     #    losing whatever they wrote in it
//
// styles.css is 13,784 lines with three section comments in it, which makes
// finding anything a scroll. Splitting it is worth doing, but a stylesheet is
// not a set of independent parts: later rules beat earlier ones at equal
// specificity, so ANY reordering is a behaviour change that shows up as a
// subtly wrong colour or a broken layout at one viewport width.
//
// So the cut is strictly contiguous. Each file is a slice of the original in
// its original order, loaded by ordered <link> tags, and the verification is
// exact: concatenating the parts must reproduce styles.css byte for byte.
//
// Deliberately NOT done: moving each feature's @media rules next to its base
// rules. There are 34 of them scattered through the file and gathering them
// would read far better — but it reorders the cascade, which is the one thing
// this cannot do while claiming to change nothing.

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { baselineFile } from "./baseline.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = path.join(ROOT, "styles.css");
const OUT_DIR = path.join(ROOT, "styles");
const CHECK_ONLY = process.argv.includes("--check");

// [start line (1-based, inclusive), file name, what it holds].
// Every start line is the first line of a TOP-LEVEL rule, found with
// tools/css-rules (see the boundaries in the commit that introduced this).
const SECTIONS = [
  [1,     "01-tokens.css",      "Custom properties and the ten themes"],
  [417,   "02-shell.css",       "App shell, layout, and the boot screens"],
  [845,   "03-toolbar.css",     "Top bar, toolbar and the mobile drawer"],
  [1141,  "04-import.css",      "The import panel and its staging preview"],
  [1966,  "05-study.css",       "The quiz panel and the card itself"],
  [2304,  "06-rendered.css",    "Rendered markdown: headings, tables, code, math, diagrams"],
  [3619,  "07-library.css",     "My Decks: rows, tiles, folders, drag and drop"],
  [4400,  "08-panels.css",      "Style panel, cloze panel, restore preview, EPUB preview"],
  [6192,  "09-all-cards.css",   "The All Cards panel and the Cornell layouts"],
  [8541,  "10-editor.css",      "Raw editor, its mirror, and the formatting toolbars"],
  [10230, "11-chrome.css",      "Empty states, Help, App Info, storage"],
  [11612, "12-notes.css",       "Highlights, note links, table of contents, backlinks"],
  [12988, "13-quick-notes.css", "The Quick Notes board"],
];

// Stylesheets in styles/ that are NOT slices of the original, added after the
// split and excluded from the reassembly compare.
//
// The check above answers exactly one question — "did cutting styles.css up
// change any of it?" — and that question stays worth asking forever. But the
// app has to keep being fixed, and a CSS fix written into a slice would fail
// this check with no way to say "yes, on purpose", the way ACCEPTED does for
// tools/split-parity.mjs.
//
// So new CSS goes in a new file, listed here with the reason. The 13 slices
// stay byte-for-byte comparable to what they came from, and a fix is a whole
// file anyone can read on its own rather than eight lines buried in 1,800.
// Anything appearing in styles/ that is neither a slice nor listed here is
// still a failure.
const POST_SPLIT = {
  "b9-words.css":
    "The dictionary and Words: the card a word opens (src/dictionary/popup.js), " +
    "the board's Notes | Words tabs, the list of words, there and in the drawer, " +
    "Practise and Export (src/quick-notes/words-tab.js, practise.js, " +
    "words-export-dialog.js, src/panels/drawer-words.js), and the colour of a " +
    "looked-up word and the line under a saved one.",
  "b8-web-search.css":
    "The Search prefix box in the ☰ menu (src/ui/web-search.js): as wide as its " +
    "label leaves it, where the Auto-sync picker beside it is as wide as its " +
    "longest option.",
  "c0-phone-fit.css":
    "Small phones: the Cards panel's column kept to the panel's own width, so " +
    "nothing on it is cut off at 360px, and 16px text in every field on an " +
    "iPhone, where Safari zooms the page in on anything smaller.",
  "b7-my-files.css":
    "My Files (src/library/my-decks-*.js, folder-tree.js, deck-rows.js): the " +
    "list's column widths, the name and folder cells, selection, quieter folder " +
    "rows, the ⋯ menu's groups, the New menu, the bulk bar, the choice dialog " +
    "and Recently deleted (src/library/trash-dialog.js).",
  "b6-heading-ink.css":
    "◐ Cards / Notes / Canvas → Headings → Colour: one colour for all six " +
    "heading levels, words, underline and fold arrow alike, worked out on the " +
    "heading so it reads on a page's paper — or the old colour-by-level ladder.",
  "b5-notes-map.css":
    "The Map (src/notes/map-view.js): the Notes as boxes and lines — its " +
    "stage, its tools, the boxes, the lines and the label a link is given.",
  "b4-mermaid-builder.css":
    "Mermaid diagram… (src/notes/mermaid-builder.js): the form /mermaid opens " +
    "— the kind of diagram, how many boxes, which way it runs — with the " +
    "diagram drawn as it will look.",
  "b3-callout-editor.css":
    "New callout… (src/notes/callout-editor.js): the form a callout of your own " +
    "is made and changed in — name, logo, colour — with the callout drawn as " +
    "it will look.",
  "b2-notes-live.css":
    "Live editing in the Notes (src/notes/live/): the CodeMirror editor styled " +
    "like the reading view, the Markdown dimmed on the caret's line, and the " +
    "Live | Source switch.",
  "b1-slash-menu.css":
    "The / menu in the Notes editor (src/notes/slash-menu.js): the [[ picker's " +
    "box with an icon, a name and the Markdown each row writes, grouped while " +
    "nothing is typed.",
  "b0-callouts.css":
    "Callouts in the Notes and on Cards (src/render/callouts.js): `> [!type]` " +
    "quotes drawn as coloured boxes with a title, foldable with [!type]- or +.",
  "a9-canvas-pages-panel.css":
    "The Canvas's Pages panel (src/documents/canvas-pages-panel.js): every page " +
    "as a picture down the left of the Canvas, to go to, pick, drag into another " +
    "order and export, and ▤ in the pager that opens it.",
  "a8-canvas-feed.css":
    "To the Canvas (src/documents/canvas-feed.js): the picker that puts the " +
    "Notes' or a PDF's highlights or the Cards on the Canvas as Blocks, the " +
    "outline on a Canvas page while something is dragged onto it from beside, " +
    "and the grip a card is dragged by.",
  "a7-code-lines.css":
    "Notes' and Cards' Code line spacing reaches the code: Prism's theme pinned " +
    "every code block's <code> at line-height 1.5 and tab-size 4, so the " +
    "setting on its <pre> never showed.",
  "a6-list-lead.css":
    "A line that leads into a bullet list sits as close to it as the bullets " +
    "sit to each other, in Notes, on cards and in Blocks, instead of a full " +
    "paragraph's gap.",
  "a5-section-lines.css":
    "Section lines in Notes: each heading's section indented one small step " +
    "with a thin line down it, drawn as each block's own border-image so the " +
    "per-block containment never clips it (src/notes/section-lines.js).",
  "a4-block-scale.css":
    "A Block looks the same on every screen: everything inside it (a code " +
    "panel's badge and padding, a quote's bar, a table's cells) is points × the " +
    "page's zoom like its words, no scrollbar takes room in it, its resize " +
    "corner is not painted, and a finger's handles never cover a small one.",
  "a3-canvas-type.css":
    "What is written on a page looks like the page it is on: code panels that " +
    "follow the paper, and the Canvas's type — ◐ Canvas → Blocks, Headings, " +
    "Code and Labels (src/ui/style-schema.js) — for Blocks, Shapes text, " +
    "connector words and tables.",
  "a2-canvas-setup.css":
    "⋯ → Canvas pages → Page setup… (src/documents/canvas-setup-dialog.js): a " +
    "Canvas page's size, paper and lines, this page or every page, with a live " +
    "picture of the page beside the settings.",
  "a1-view-only.css":
    "View only on the PDFs and the Canvas (src/documents/view-only.js): the tab " +
    "row's ✎ | 👁 pill, the tools it takes away while a part is only read, and " +
    "Blocks and typed words a finger scrolls the page over instead of dragging.",
  "a0-canvas-tools.css":
    "What goes on a page, beside the pen rather than inside it: the top row's " +
    "Shapes and Insert buttons and their menus (src/ui/ink-rail.js), and the " +
    "Canvas pager's add-a-page button (src/handwriting/board.js).",
  "99-split-parts.css":
    "Side by side parts (src/ui/split-parts.js, src/ui/view-mode.js): two parts " +
    "of one file — Cards, Notes, PDFs, Canvas — in the panel's grid at once, the " +
    "focused one outlined, and the ⫿ button and menu that open it.",
  "98-block-inline.css":
    "A block written in where it is (src/documents/pdf-block-inline.js): its words " +
    "typed into the block at its own size, face and colour, the height following " +
    "the lines, and the Block button armed to tap where one goes " +
    "(src/documents/block-place.js).",
  "97-diagram.css":
    "Diagrams on a page: a block's outline when it is a diamond, a pill or a " +
    "cylinder, its edge and where its words sit (src/documents/pdf-blocks.js), " +
    "the connectors and the arrows that make them (src/documents/pdf-connectors.js), " +
    "several things picked up at once (src/documents/canvas-selection.js) and the " +
    "guides a drag snaps to (src/documents/pdf-guides.js).",
  "96-md-pdf.css":
    "Markdown → PDF (src/documents/md-pdf/dialog.js): the sheet with the markdown, " +
    "its options and the live preview with its page breaks, the PDF ⋯ rows' hidden " +
    "state, the empty PDFs tab's second button and the selection bar's PDF button.",
  "95-library-search.css":
    "Library search results (src/library/my-decks-render.js): the \"Searching " +
    "all folders\" note, the highlighted letters a search matched, and the " +
    "files / folders group headings.",
  "94-paper-tones.css":
    "The paper menu (White, Sepia, Dim, Black, Match theme — src/format/paper-" +
    "tones.js), and the page's own tokens: what a block, its border and " +
    "its ink take their colours from, so they follow the paper, not the theme.",
  "93-pdf-margins.css":
    "⋯ → Page margins…: the preset and paper chips and the four mm fields " +
    "(src/documents/pdf-margins.js), on the .confirm-modal chrome.",
  "92-extensions.css":
    "☰ → Extensions: one card per browser extension with its Download .zip " +
    "button, and the install steps (src/extensions/extension-store.js).",
  "13a-section-style.css":
    "The values in the 13 slices that a section's ◐ style controls now set " +
    "(src/ui/style-schema.js), taken over by the same selectors right after the " +
    "slices, so the slices stay byte-for-byte what styles.css was.",
  "91-ink-rail-inline.css":
    "The pen's bar in the tab row on a wide screen with a mouse, rather than a " +
    "second row over the page (src/ui/ink-rail.js, placeInkRail).",
  "90-library-kinds.css":
    "My Files: folders and files told apart at a glance — an accent bar, tint " +
    "and filled folder for a folder, a page icon and plain surface for a file, " +
    "in the list, the tree and the grid (src/library/deck-rows.js).",
  "89-style-popover.css":
    "A section's own style controls in a popover on that section's ◐ button " +
    "(src/ui/style-popover.js), and the ◐ buttons themselves.",
  "88-annotations.css":
    "Annotations on a PDF or a Canvas page: text marks drawn as an underline, " +
    "strike, squiggle or box in any colour (src/format/mark-styles.js), the " +
    "style rows in the selection bar and mark menu, and the Shapes tool's " +
    "layer, handles, text editor and sticky notes (src/documents/pdf-shapes.js).",
  "87-web-import.css":
    "The review step's \"Keep everything\" switch for a web page whose ads and " +
    "menus were removed (webPageToggleHtml in src/import/staging.js).",
  "86-heading-numbers.css":
    "LaTeX-style section numbers drawn before each heading in Notes, the " +
    "contents drawer and the highlights lists, and the section picker that " +
    "narrows the highlights to chosen sections (src/notes/heading-numbers.js, " +
    "src/panels/highlight-sections.js).",
  "85-resume.css":
    "A file's Notes kept out of sight while they reopen where the reader left " +
    "off, so a big book does not show its contents page and then jump " +
    "(scheduleNoteJump in src/notes/anchors.js).",
  "84-toasts.css":
    "Notifications moved to the bottom, clear of the app bar, with a close " +
    "button, an optional action and swipe-to-dismiss (showToast and " +
    "enableSwipeDismiss in src/ui/feedback.js, shared by the update banner).",
  "83-teleprompter.css":
    "The teleprompter (src/notes/teleprompter.js, teleprompter-panel.js): the " +
    "reading band and the dimming over the note, the lead-in and run-out that " +
    "let the first and last lines reach the band, the bar at the foot of Notes " +
    "and its settings sheet.",
  "82-export-themes.css":
    "The three looks an export can be given — Plain, Minimal and Fancy " +
    "(src/export/themes.js) — on the exported PDF and HTML document, and the " +
    "picker that asks for one (src/export/theme-dialog.js).",
  "81-pdf-contents-edit.css":
    "The reader's own PDF contents (src/documents/pdf-bookmarks.js, " +
    "pdf-outline-drag.js): the page and row menu, bookmark rows, and the " +
    "drag-to-rearrange states in the contents drawer.",
  "80-reading-progress.css":
    "Reading progress and the time log (src/stats/, src/ui/home-stats.js): the " +
    "percent / chapter / time-left line at the foot of Notes and PDFs, and " +
    "Home's Keep reading and Your time sections.",
  "79-tab-text.css":
    "Per-tab text settings (src/ui/style-schema.js): each surface re-points the " +
    "shared code/raw-editor size variables at its own Text tab, plus the " +
    "simplified Style panel layout (Global / Text / Spacing & controls).",
  "78-sync-safety.css":
    "Sync safety (src/sync/notes-conflict.js): the 'not synced yet' pill " +
    "state and the per-paragraph / per-card conflict chooser.",
  "77-shutdown.css":
    "The Shut down screen (src/ui/shutdown.js): saves and syncs everything, then " +
    "closes the app or says it is safe to close the tab.",
  "76-home.css":
    "The home screen (src/ui/home.js): where every launch lands and where the ⌂ " +
    "buttons go. Takes the study surface's grid row while html.is-home hides it, " +
    "and keeps the app bar up even under a remembered focus mode.",
  "75-highlight-stability.css":
    "A short note (under 60 blocks, flagged by syncShortNoteClass) keeps no " +
    "content-visibility containment, so highlighting it cannot briefly make it " +
    "scrollable; and every block's clip edge is widened so a note fold's target " +
    "is never paint-clipped. Overrides 12-notes.css:255 — by class, not :has(), " +
    "see tools/style-scale-check.mjs.",
  "74-smart-highlight.css":
    "▣ as a highlighter that stays on: the pill that says how to use and stop " +
    "it, a text cursor over words, and the live preview of the words a drag " +
    "will highlight. Overrides rules in the frozen 37-document-chrome.css.",
  "73-ink-panel.css":
    "The pen's slim bar: the chip showing the armed tool's colour and size, " +
    "the context slot and its menus, and the panel under the chip (size " +
    "slider, presets, preview, colours, opacity, switches), floating over the " +
    "page so opening it moves nothing.",
  "72-ink-paper.css":
    "The highlighter's layer, a sibling of the ink layer that multiplies with " +
    "the page canvas so a band over a scanned line leaves the words legible " +
    "(screen on an inverted page), and the rail's pen swatches scoped to the " +
    "paper they will be drawn on rather than to the theme.",
  "71-dialog-fit.css":
    "Small dialogs that fit a phone: a <select> as wide as its longest folder " +
    "path pushed the Deck Category dialog, its close button and its actions " +
    "off the right edge of the screen. Bounded columns, an ellipsis, a height " +
    "cap, and actions that share the width on a phone.",
  "70-selection-compact.css":
    "The phone selection bar as one compact row placed beside the selection, " +
    "with a ⋯ that opens a second row holding every other action. See " +
    "placeTouchSelectionBar in src/notes/selection.js.",
  "69-repaint-stability.css":
    "What keeps an edit repaint from moving the page: a block an edit just " +
    "rebuilt is laid out for real on its first frames instead of standing in " +
    "at an estimated height (the highlight-in-a-code-block jump), and a missing " +
    "note link keeps its weight so the late check cannot re-wrap a paragraph. " +
    "See placeBlockNodes and markFreshBlocks in src/render/block-cache.js.",
  "68-job-console.css":
    "The panel every long job shows — backup, share, restore, import: the " +
    "steps, the item in hand, the counters and an activity log. See " +
    "src/backup/job-console.js for why a backup that said one sentence for " +
    "minutes needed all of it. Also the questions asked around a .recall " +
    "package: the share dialog, the import preview's rows and folder box, and " +
    "the restore preview's settings checkbox.",
  "64-notes-tight-padding.css":
    "Tighter left/right padding for the Notes reading column, as a horizontal-" +
    "only --notes-stage-pad-x token plus property-level overrides of the same " +
    "selectors .notes-stage and .notes-rendered use in the frozen 11-chrome.css " +
    "and 12-notes.css slices. --notes-stage-pad itself cannot shrink in place: " +
    "it is shared with .highlights-stage and matched deliberately by " +
    ".document-stage (36-document.css), and both consuming rules sit inside " +
    "frozen slices anyway. See the file's own header comment.",
  "63-notes-fold-twisty.css":
    "The per-heading fold arrow in the notes body — see " +
    "applyNotesFoldState/toggleNotesHeadingFold in src/render/block-cache.js. " +
    "Written since the split, so it lives on its own rather than in the frozen " +
    "06-rendered.css slice the heading rules it decorates sit in.",
  "62-frame-card-draggable.css":
    "The \"Make a flashcard\" panels — several at once, movable and " +
    "resizable, in a layer that passes every event through so the PDF or " +
    "notes behind them stay scrollable, and a bottom sheet on phones. A " +
    "region card's answer is often a picture of a spot on the page " +
    "(pdf-region-embed.js), so hiding that page behind the panel carding it " +
    "defeats the point. See src/notes/frame-card.js.",
  "61-frame-card-answer-editable.css":
    "The \"Make a flashcard\" modal's answer face as the shared note editor " +
    "(src/notes/note-editor-kit.js) with a live preview under it, each its " +
    "own scroller, instead of the read-only rendered preview it used to be — " +
    "see ensureFrameCardEditor in src/notes/anchors.js. Written since the " +
    "split; the frozen .frame-card-answer rule it replaced stays in " +
    "12-notes.css, unused but byte-identical to pre-modular.",
  "60-pdf-region-embed.css":
    "A card's reference to a PDF location, rendered live from the deck's own " +
    "stored PDF instead of a screenshot or extracted text — see " +
    "src/documents/pdf-region-embed.js and src/documents/pdf-region.js. " +
    "Written since the split, so it lives on its own rather than in the " +
    "frozen 06-rendered.css slice its content used to sit in.",
  "59-block-actions.css":
    "The box .pdf-block-actions-pop floats in, and its buttons — see " +
    "src/documents/block-actions-popover.js for why these six verbs (Style, " +
    "Edit, Duplicate, the two restacks, Delete) needed a home at the block " +
    "itself and not only in #inkRailBlock's top-bar rail. Separate from " +
    "58-block-style.css for the same reason that file gives for standing " +
    "apart from 53-handwriting.css: this is written since the split.",
  "58-block-style.css":
    "What a block on a page of handwriting looks like: the eight fills (each a " +
    "tint of the theme's own card, so eight colours work across ten themes with " +
    "no per-theme table), the three frames, the type multiplier, the four faces, " +
    "alignment, the ring on a selected block, and the two places the controls " +
    "themselves are arranged — a popover over the page and a row in the editor " +
    "window. The single look it replaces is in 53-handwriting.css, which is a " +
    "post-split file too; these are separate for the same reason the pen's " +
    "palette is not in 01-tokens.css.",
  "57-note-link-browser.css":
    "The [[ picker as a BROWSER rather than a search box: the breadcrumb, the " +
    "section headings, the folder rows and the marks over the characters a " +
    "fuzzy query matched. The rest of .note-link-picker is drawn in " +
    "12-notes.css, which is frozen — so this is the same rule this list exists " +
    "for, and the same one 53-handwriting.css states: anything written since " +
    "the split lives on its own.",
  "14-selection.css":
    "user-select on the app's own chrome. Without it a drag that left the note " +
    "it started in pulled the app's furniture in with it — 370 characters of " +
    "the top bar and the (only off-screen, never hidden) ☰ drawer, or the whole " +
    "notes toolbar when dragging upward. See tools/selection-check.mjs.",
  "15-headings.css":
    "One heading SIZE everywhere markdown renders. .rendered has sized h1-h6 at " +
    "1em since the underline ladder replaced the size ladder, but .qn-card-body " +
    "(Quick Notes board) and .epub-preview-chapter-body (import preview) don't " +
    "carry that class, so the same note's headings fell through to the UA " +
    "defaults — 2em and 1.5em — on those two surfaces alone.",
  "16-mobile-reading.css":
    "The phone reading surface. Four chrome bars stacked above the first line " +
    "of a note; this folds the render toolbar back into the notes header (six " +
    "buttons move behind a ⋯ popover), drops the card counters and the sync " +
    "countdown from the appbar while reading, hides the emptied notes header " +
    "in read mode, and dims the per-image controls on touch screens.",
  "17-toc-fold.css":
    "Foldable table-of-contents sections, folded by default. The list is flat " +
    "(the tree is drawn by rail spans, not by nesting), so there is no child " +
    "list to hide: this is the twisty laid over each branch row's dot cell, " +
    "and [hidden] on the rows JS works out are under a folded ancestor.",
  "18-paged-notes.css":
    "Paged reading mode: the note laid out as pages you turn, one column or " +
    "two, by giving #notesView columns + column-fill:auto and paging it with " +
    "scrollLeft. Also the rules that MUST turn content-visibility off there — " +
    "multicol has to measure every block, and its layout containment would " +
    "stop a paragraph flowing across a column boundary at all.",
  "19-notes-chunks.css":
    "Containment per GROUP of blocks, for notes far too long to lay out one " +
    "block at a time. content-visibility per block still leaves the engine " +
    "tracking one box each — 24,600 of them on a 4.1MB note, measured at 122ms " +
    "per scroll frame against 11ms of our own JS. Grouping takes that to ~600 " +
    "boxes: 122ms -> 17ms per frame, layout 853ms -> 41ms.",
  "20-broken-images.css":
    "The broken-image report (My Decks -> More -> Check for broken images), " +
    "which lists every image reference a deck still points at that no longer " +
    "resolves — a wider shell and a scrolling list, because the rows are full " +
    "storage URLs and there can be hundreds. Also the one rule the finished " +
    "backup panel needs (white-space on .backup-progress-note): missing " +
    "uploads and CORS-blocked web links are separate problems reported as " +
    "separate paragraphs, which collapse into one sentence without it.",
  "21-app-info-project.css":
    "The Supabase project rows in App Info — which project URL, ref, anon key " +
    "and account this device is connected to. Every install brings its own " +
    "backend and nothing in the app would say WHICH one, so a health check " +
    "run against the wrong project read as a broken app. Values are a URL, a " +
    "JWT and a uuid, so the rows stack label-over-value instead of using the " +
    "shared row's baseline-aligned two-column shape.",
  "22-selection-bar.css":
    "The floating selection pill is now the ONLY formatting surface — the card " +
    "faces' persistent render toolbar and the B/I/U half of all three raw-edit " +
    "toolbars are gone, because every button on them refused without a " +
    "selection. That left the pill carrying twelve controls, with two problems: " +
    "a phone-width bar could not show them all, and twelve identical circles in " +
    "a row say nothing about which does what. The first answer was a ⋯ " +
    "disclosure, which put a second tap on exactly the surface with the least " +
    "room to spare; it is gone. Both are answered by grouping instead — five " +
    "categories (capture / mark / style / use / cut) told apart by the space " +
    "between them, every control one press away at every width. Space rather " +
    "than hairlines because the bar genuinely wraps on a phone, and a rule " +
    "drawn before each group lands at the START of any group that begins a row.",
  "25-sync-report.css":
    "The per-phase timing panel in the sync report. \"Sync is slow\" used to be " +
    "unanswerable: the only thing on screen during a run was a button label, so " +
    "40 seconds spent reading deck bodies and 40 seconds spent waiting on one " +
    "stalled request looked identical — to the user and to anyone trying to fix " +
    "it. Collapsed by default, because which decks moved is still the headline. " +
    "See buildSyncTimingHtml in src/sync/report.js.",
  "24-highlight-tools.css":
    "The controls for a highlight that already exists, on the mark itself in " +
    "the note. A highlight used to be something you could read and jump to and " +
    "nothing else: changing its colour or removing it meant going back and " +
    "re-selecting exactly the same words, which the source search cannot " +
    "reliably do once there are tags around them. The menu addresses the mark " +
    "by its ORDINAL, so there is no text matching involved and no way to edit a " +
    "different copy of the same words. See src/notes/mark-menu.js.",
  "23-highlight-marks.css":
    "A highlight must not move the text it highlights. `.rendered mark` carried " +
    "`padding: 0 1px`, and wrapAcrossBlocks emits one mark per line/list item/" +
    "table cell — so a ten-bullet highlight widened its own text by 20px and " +
    "could re-wrap the block. renderNotesViewPinned measures its anchor BEFORE " +
    "the repaint, so that rewrap lands after the measurement and settleNotesPin " +
    "chases the residual for 400ms: the 'everything shivers when I highlight' " +
    "report. Cancels the padding with an equal negative margin (tint unchanged, " +
    "zero net advance) and adds box-decoration-break so a mark broken across a " +
    "wrap or a column break keeps its radius on both fragments.",
  "26-highlights-panel-rows.css":
    "What is left of the Highlights tab's old row layout — the per-row Go to / " +
    "note buttons and the image caps the preview needed. The tab is a " +
    "continuous editor now (44-highlights-editor.css), so the file is down to " +
    "the padding the frozen .highlights-list slice in 12-notes.css cannot be " +
    "given.",
  "27-highlight-notes.css":
    "Note-over-highlight: the mark-menu's Note button, the Highlights panel's " +
    "per-mark note button and rendered note block, and the popup editor " +
    "itself (src/notes/highlight-note-editor.js). Data lives in the " +
    "<mark data-note> attribute (src/format/highlight-notes.js) — no new " +
    "storage, so this file is presentation only.",
  "28-export-highlights.css":
    "The 'Export highlights' dialog (#exportHighlightsModal) — reuses the " +
    ".confirm-modal/.sync-modal-actions chrome other small dialogs already " +
    "have; only the context-size number input and the format row are new.",
  "29-print-safe-rendered.css":
    "Widens .cornell-print-row .rendered's print-safe link/heading/quote/code " +
    "colours (09-all-cards.css) to .cornell-print-document .rendered and " +
    "the new .highlights-export-page wrapper — the notes/highlights print " +
    "and standalone-HTML export paths put rendered content directly under " +
    "those instead of a Cornell row, so it fell through to the live-theme " +
    "screen rules and could render invisible (same colour as the fixed " +
    "print background) when exported from a dark theme.",
  "30-signed-out-chip.css":
    "The standing \"Sign in to sync\" chip. Boot used to answer any session it " +
    "could not confirm — a stalled refresh, a captive portal, a refresh token " +
    "rotated out from under a resumed PWA — by showing the login form, which " +
    "is why the app asked for a password on launch after launch. It now keeps " +
    "the local library open and says so with this chip instead; #syncIndicator " +
    "could not, because it blanks itself whenever no deck is open. See " +
    "tools/session-persistence-check.mjs.",
  "31-touch-selection.css":
    "Text selection on a touch screen. Long press had to be fought and the " +
    "native handles landed in the wrong place: the reading surfaces carried a " +
    "pan-only touch-action, which is the compositor fast path that suppresses " +
    "long-press-to-select and pins a handle to one axis, and the " +
    "content-visibility estimates on notes blocks/chunks re-laid the document " +
    "under the finger the moment a drag reached unread text. Coarse-pointer " +
    "only — selection-check.mjs asserts the mouse path is unchanged. See " +
    "tools/mobile-selection-check.mjs.",
  "32-touch-select.css":
    "The app's OWN touch selection, replacing the native gesture rather than " +
    "accommodating it — 31-touch-selection.css above did the accommodating and " +
    "the report after it shipped was its ceiling: a 3-4 second wait for a " +
    "press to become a selection (Android's long press is main-thread gated, " +
    "so no amount of the app doing less makes it deterministic) and handles " +
    "that still landed off the text (they are drawn from a layout snapshot, " +
    "which every content-visibility estimate resolving mid-drag invalidates). " +
    "So: user-select: none on the reading surfaces to take the gesture off the " +
    "browser, ::highlight(recall-touch-selection) to paint the selection in " +
    "the same layout pass as the text it covers, and two handles positioned " +
    "from the same live Range the highlight is painted from. Every rule is " +
    "under body.has-touch-select, added ONLY by arm() in " +
    "src/notes/touch-selection.js when canTouchSelect() passes — a desktop " +
    "never gets the class and so never reaches a declaration in this file. " +
    "See tools/touch-selection-check.mjs.",
  "33-reading-chrome.css":
    "The reading room's own chrome, quieted at EVERY width. " +
    "16-mobile-reading.css made this argument for a phone, where four stacked " +
    "bars over a 757px viewport made it unarguable; a laptop has the pixels, " +
    "which is why nothing was ever done about it. Measured on a 1280x800 " +
    "window with a note open: two bars and ~96px, of which the reader is using " +
    "the tabs — the rest is a card score for cards they are not looking at, a " +
    "sync countdown ticking once a second, a headline-weight title and a " +
    "filled category pill. While the quiz panel is in notes-mode (and only " +
    "then) the counters and countdown go, the title and category become text, " +
    "the two edit pencils wait for a pointer, and the tabs lose their frame. " +
    "Also the immersive-mode button's own pressed state, and the background " +
    "the root element paints in fullscreen.",
  "35-notes-menu.css":
    "The notes \u22ef menu as ten sentences rather than ten glyphs. It shipped " +
    "as a tray of icon buttons \u2014 two of them the same bookmark drawing, " +
    "filled and not \u2014 whose only explanation was a `title` that a phone " +
    "has no way to show, and whose three MODES said nothing about being on or " +
    "off. Each button is a row now: icon, the sentence in .nhm-label, and for " +
    "the modes a switch drawn from aria-pressed, under headings built from " +
    "data-nhm-group. The labels are displayed only inside the menu, so a " +
    "button that has not been moved there is still the icon button it was. " +
    "See src/notes/notes-head-overflow.js.",
  "36-document.css":
    "The Document surface \u2014 a PDF rendered page by page by pdf.js, in " +
    "three stacked layers whose ORDER is the whole design: the canvas at the " +
    "bottom, the highlights over it, and a transparent text layer on top that " +
    "is what makes native selection work over a canvas at all. Highlights use " +
    "the same four colour tokens as a <mark> at the same mix ratios, so one " +
    "palette covers both surfaces. Dark themes invert the CANVAS only \u2014 " +
    "inverting the page would turn a yellow highlight blue. " +
    "See src/documents/pdf-view.js.",
  "37-document-chrome.css":
    "Everything AROUND the PDF page, and it exists because a PDF deck is the " +
    "first deck with four tabs. `.view-mode-toggle` hardcoded three grid " +
    "columns, so Highlights wrapped onto a second line and grew the row that " +
    "focus mode animates; and the rule that stands the notes controls down " +
    "where they mean nothing covered Cards and Highlights but not Document, " +
    "so a table-of-contents button for a note nobody was reading and a " +
    "raw/rendered toggle for markdown that does not exist both sat there " +
    "doing nothing. The toggle counts its own tabs here, the document controls " +
    "take the notes controls' place in the same row, the page number and zoom " +
    "float over the page instead of above it, and region highlights are drawn " +
    "as an outline rather than tinted \u2014 a 35% multiply over a photograph " +
    "washes out the figure being highlighted. " +
    "See src/documents/pdf-region.js and src/documents/pdf-page-notes.js.",
  "38-reading-rail.css":
    "The rail focus mode gives back. body.chrome-collapsed folds the appbar " +
    "(the title bar) away, which takes the way back to My Decks with it; the " +
    "tab row used to fold too and no longer does. A nine-pixel " +
    "grip on the right edge (the left is the back gesture's, and the text is " +
    "the selection handles') expands into seven icon buttons and puts itself " +
    "away again. display:none outside focus mode, because every one of those " +
    "controls is already on screen in the row above when the chrome is not " +
    "folded. The grip is a \u263c-sized \u2630 rather than the original " +
    "nine-pixel stripe: a 26%-alpha tint has no background it reliably " +
    "contrasts with over an arbitrary PDF page, right:0 lands it on the " +
    "scrollbar, and top:50% is the one band the eye does not sweep. " +
    "See src/ui/reading-rail.js.",
  "39-document-export.css":
    "The Document surface's own export: the paper, with your notes on it. One " +
    "sheet per page, the page as an image rasterised by pdf.js with its " +
    "highlights painted on, and that page's notes printed underneath in two " +
    "columns \u2014 the same packing the on-screen strip uses, for the same " +
    "reason. Printed through the existing pipeline (installPdfPrintStyle), so " +
    "what is here is only what that pipeline cannot know. Fixed --print-* " +
    "colours throughout, like 28-export-highlights.css: this content can land " +
    "in the standalone HTML path, which inlines the LIVE theme around it, and " +
    "a dark background under a white scanned page reads as a printing fault. " +
    "See src/documents/pdf-export.js.",
  "40-image-controls.css":
    "Resize and delete controls that are usable on an image of ANY size. The " +
    "shell hugs its picture, so on a thumbnail the grip, the delete button and " +
    "the Zoom pill were painted on top of each other and on top of the image \u2014 " +
    "which is what 'small images have no controls' looks like. A tiny shell " +
    "gets a size floor and a compact layout for the three, and the two controls " +
    "that EDIT come back up from the 45% touch dim that 16-mobile-reading.css " +
    "applies to all three.",
  "41-image-compress.css":
    "The 'choose a compression level' dialog every image upload now goes " +
    "through, and the same level picker inside the EPUB import preview. Frame " +
    "borrowed from .category-choice-modal (08-panels.css) \u2014 the app's one " +
    "modal shape; what is here is the level row, the folded Advanced sliders, " +
    "and the per-file before/after list.",
  "42-highlight-badge.css":
    "The number on a highlight that has a note, and the dotted underline that " +
    "says one is there. It was a ::after tinted --accent-strong, which a " +
    "pseudo-element makes unpressable and unfocusable, and which vanished over " +
    "a yellow or pink tint on the dark themes — a colour-mixed background is " +
    "not something a single ink can be guaranteed to read on. It is an opaque " +
    "chip in --accent-contrast now, and a real <button>, kept out of flow so " +
    "it still moves the text by zero pixels. See src/notes/highlight-badges.js.",
  "43-drawer-highlights.css":
    "A Highlights section in each reading panel's contents drawer, so a reader " +
    "inside the Notes panel or the Document panel can find what they marked on " +
    "THAT surface without leaving it for the Highlights tab — which on a PDF " +
    "deck lists the paper's highlights and the deck note's together. A switch " +
    "row under the drawer head and a second scroll pane beside the contents " +
    "list; the drawer itself is a frozen slice and is not touched. See " +
    "src/panels/drawer-highlights.js.",
  "44-highlights-editor.css":
    "The Highlights tab as an editor: every highlight in reading order, grouped " +
    "by page or by chapter, its note under it and editable where it sits. " +
    "Arrived as the .doc-note* rules in 34-inline-highlight-notes.css, which " +
    "styled a PDF deck's Notes tab — the right surface at the wrong address, " +
    "since that tab is where the reader's own writing belongs. Renamed with the " +
    "move; a rule called .doc-note on a surface that is mostly not a document " +
    "reads as a leftover. See src/panels/highlights-editor.js.",
  "45-toc-rows.css":
    "One row class, two elements, and only one of them was ever styled. " +
    "src/notes/toc-tree.js builds a note's heading as an <a href> and a PDF's " +
    "page as a <button> (a page has no URL to link to), and .notes-toc-link in " +
    "the frozen 12-notes.css resets none of the user-agent button styling it " +
    "sits on top of \u2014 so a document's contents rendered as a stack of " +
    "ButtonFace-grey pills, each shrink-wrapped to its own title, text centred, " +
    "and the page numbers (margin-left:auto, in a box with no spare width) " +
    "never forming a column. The reset, the type ladder and the states, applied " +
    "to both drawers. Also re-centres the fold twisty, which 17-toc-fold.css " +
    "positions against the row's padding alone and so misses the border and the " +
    "flex gap between that padding and the dot it stands in for.",
  "46-highlight-cycle.css":
    "Side by side: the reading surface and the highlights made on it, in one " +
    "panel. \"The highlights view section, the numbering \u2014 visually they " +
    "are far detached from each other; one has to click the numbers then only " +
    "be able to see it.\" A highlight lived on the page and its note lived in " +
    "the Highlights tab, and a tab is somewhere you go INSTEAD of the page. " +
    ".quiz-panel is already a grid holding the four surfaces as siblings, so " +
    "this is a second and third track on that grid rather than a new container " +
    "\u2014 nothing is reparented, which matters because .pdf-page's " +
    "offsetParent is .document-stage and every highlight on a paper is " +
    "positioned against it. The tracks are `fr` and not per cent: a percentage " +
    "would divide the whole panel rather than the part being split, which came " +
    "out at 65:35 and made a drag drift away from the finger. Two columns above " +
    "720px, two rows below it \u2014 390px halved is two thumbnails. " +
    "See src/panels/highlight-cycle.js.",
  "47-broken-image.css":
    "\"The image is not visible.\" Every upload path writes ![](url) with an " +
    "EMPTY alt and #notesView .diagram-shell img:not(.has-custom-size) forces " +
    "width:auto, so an <img> whose source cannot be fetched paints NOTHING \u2014 " +
    "measured in Chrome at 393px against these stylesheets, the element " +
    "computes to 0x0 and its shell collapses to 82x50: an empty rounded box " +
    "holding only the Zoom pill. And inside a box that small the three " +
    "controls overlap each other (grip at 60,28; delete at 56,4; pill at " +
    "11,11). A failed image now gets a floor, a dashed box and a label naming " +
    "which picture it was, drawn on the SHELL because .diagram-shell img's " +
    "!important widths in the frozen 06-rendered.css can only be out-specified " +
    "per view id. Also carries the surface-agnostic .is-editable-image rule " +
    "that replaces three copies of \"move the Zoom pill aside when there is a " +
    "grip\" \u2014 written once per view in 06-rendered.css, 27-highlight-notes.css " +
    "and 44-highlights-editor.css, which is how a new editable surface kept " +
    "shipping without image controls. See src/images/broken.js.",
  "48-reading-chrome.css":
    "\"There are three different hamburger items that may confuse the user.\" " +
    "There were, and they were not three copies of one control — the app " +
    "menu, the contents drawer and the reading rail wore one glyph between " +
    "them. ☰ keeps the app menu; the contents drawer gets a contents glyph " +
    "(its bars are drawn in the frozen 12-notes.css, so the span is stood down " +
    "here and an <svg> sibling replaces it) and the rail gets a chevron " +
    "edge-tab in 38-reading-rail.css. Also the other three surfaces the same " +
    "report named: the EPUB dialog, whose .category-choice-shell has no " +
    "max-height and no scroller so Import fell off the bottom of a phone; the " +
    "selection bar, which mixed colour-font emoji with drawn icons across a " +
    "scatter of circles; and the highlight menu, which was six 20px targets " +
    "and no words.",
  "49-highlights-only.css":
    "The second WIDTH the highlights pane has: the same cards and the same " +
    "editor, holding the whole panel instead of one track beside the reading " +
    "surface. Reading back what you marked was only possible with the page " +
    "taking three fifths of the screen, and the Highlights tab that used to " +
    "answer that is deliberately gone — it was a VIEW, reached by leaving the " +
    "paper. This is not: state.viewMode, the deck and the stage's place in the " +
    "DOM are all untouched, so pageOffsetTop() and everything else that reads " +
    "them is unaffected. Collapses .quiz-panel's split grid to one track and " +
    "hides the stage and the divider, carries the .hc-wide switch that sets " +
    "it, and lays out the drawer's two ways in as one row. See splitMode in " +
    "src/panels/highlight-cycle.js.",
  "50-image-width.css":
    "A committed image width, on the first paint. The width lives on the tag " +
    "as an inline `--notes-img-w` and an inline `width`, and a non-important " +
    "inline width loses to 06-rendered.css's `img:not(.has-custom-size) { " +
    "width: auto !important }` — so a resized picture painted at its OLD size " +
    "until enhanceSurfaceImageControls added the class, which on a big note " +
    "waits for an idle callback with a 300ms backstop. That is the snap-back " +
    "on letting go of the grip, and the flash on opening any note that was " +
    "resized before today. Keyed off the property rather than the class so it " +
    "fixes the widths already written into people's notes as well as the ones " +
    "written from now on.",
  "55-code-copy-label.css":
    "The code block's copy button draws its label from data-label with ::before, " +
    "rather than carrying it as a text node — a text node there is selectable " +
    "however much user-select: none it has, and turned up on the clipboard in " +
    "the middle of any selection that crossed the block. Also keeps that " +
    "label quiet: small faint text, not a pill, brightening on hover. Belongs beside " +
    ".code-copy-btn in 06-rendered.css and cannot live there, for the reason " +
    "this whole list exists. See tools/selection-check.mjs.",
  "56-pen-text.css":
    "The pen's fourth tool, \"text\": a stylus that selects words instead of " +
    "drawing them, which is the only way a stylus could ever reach this app's " +
    "highlighter — it marks what you SELECTED, and on a paper a pen had no way " +
    "to select anything (inkTakesPointer took every pen pointer). Two rules: " +
    "the text cursor that says what the mode is to a mouse, beside the " +
    "crosshair region-select uses in 37-document-chrome.css; and the tool " +
    "button, whose three siblings are symbol glyphs where this one has to be a " +
    "letter, because no I-beam renders on Android, iOS and desktop alike.",
  "54-stacking.css":
    "Where a control sits and what it sits above — and, more to the point, three " +
    "rules that had been written into frozen slices instead. .tool-button.file-pick " +
    "was in 03-toolbar.css, the .category-choice-modal z-index in 08-panels.css, " +
    "and the formatting pill's lift over an editing sheet in 12-notes.css. Each " +
    "is load-bearing — the second is what lets a dialog opened from inside the " +
    "block editor be visible at all — and each was silently deleted by a bare run " +
    "of this very tool, which re-cuts those thirteen files out of " +
    "pre-modular:styles.css. They also kept css-parity red, which is how the " +
    "check that would have reported the next one stopped reporting anything. " +
    "Moving them here is the convention 53-handwriting.css already states: " +
    "anything written since the split lives on its own.",
  "65-bucket-settings.css":
    "The PDF storage card in Storage & Data — the five credential fields, their " +
    "labels and the disclosure that hides them once they work, and nothing " +
    "else, because every other part of that card is furniture 08-panels.css " +
    "already owns. PDFs moved out of the Supabase `documents` bucket because " +
    "one paper can outweigh a hundred figures and a handful of them spend the " +
    "free tier's whole gigabyte; they moved on from Google Drive because its " +
    "consent screen blocked readers outright. One of these five fields IS a " +
    "secret, which is why it is a password input where the Client ID it " +
    "replaced was plain text.",
  "66-code-marks.css":
    "Highlights inside a code block. The code panel is a fixed near-black in " +
    "every theme, so the prose tints (mixed for the theme's own ground) read as " +
    "a smudge under Prism's token colours; a mark in code gets a stronger wash " +
    "and a bar along the bottom of the line instead. Separate because the marks " +
    "only started rendering in code when src/render/code-marks.js was written.",
  "67-focus-fold.css":
    "Focus mode folds the header with no transition. The fold used to tween " +
    "max-height, margin, padding, border-width and the shell's gap — layout " +
    "properties, so every frame re-laid out the note under them, and on a " +
    "phone with a long note the 220ms fold ran at 10-20fps. It now changes " +
    "height once, with no transition (a compositor slide was measured and was " +
    "slower). The transitions it switches off are in the frozen 12-notes.css " +
    "slice, hence a file of its own. It also undoes that slice's fold of the " +
    "tab toggle, so focus mode folds the title bar only.",
  "53-handwriting.css":
    "Pages you can write on: the scrolling stack, the three papers (grid, ruled, " +
    "blank) and the notebook's own chrome. Separate from 52-ink.css because that " +
    "file is the PEN and this is the PAPER, and because the paper is now shared — " +
    "the drawing sheet inside a note and the Handwritten Notes section are the " +
    "same stack of A4 pages with different things done to them afterwards. A page " +
    "is 794x1123 model units whatever it is shown at, and the scale chosen for it " +
    "is written onto the element as --hw-scale, so the rule pitch and the grid " +
    "pitch are stated in model units and multiplied here rather than becoming a " +
    "different grid at every zoom step. What this REPLACED is the reason it " +
    "exists: the sheet used to be one flex-sized host with overflow:hidden, which " +
    "is why a drawing made on a phone re-opened tiny on a laptop and a drawing " +
    "larger than the box was silently cut off.",
  "52-ink.css":
    "Handwriting. The pen palette, the canvas layer a PDF page's ink is drawn " +
    "into, the tool rail over the paper, the ✎ on a drawing in a note, and the " +
    "drawing sheet itself. The palette is the part that does not belong here: " +
    "ink is opaque and sits on top, so it cannot use the four highlight tints " +
    "(which are color-mix alphas designed to sit UNDER text), and its five pens " +
    "are real colours stated once for dark themes and once for light. They " +
    "would naturally live beside the other tokens in styles/01-tokens.css, and " +
    "that is a frozen slice — so they are here, with the rules that use them. " +
    "The layer's z-index is the other thing worth knowing: dark-page mode puts " +
    "filter:invert(1) on .pdf-canvas, which makes it a z-index:0 stacking " +
    "context in tree order, so an unindexed sibling appended after it is simply " +
    "covered. The badge layer learned that first; this is the same trap.",

  "51-tablet-fit.css":
    "The window, back in the height chain between 721px and 1080px. That band " +
    "(styles/09-all-cards.css:1985) gives .quiz-panel a size of its own inside " +
    "an .app-shell still stretched to the whole window, so on a tablet the page " +
    "stopped short and the rest of the screen was bare background — ~180px of it " +
    "held upright, on cards, notes and papers alike. Same failure " +
    "styles/46-highlight-cycle.css:380 found on a phone on its side and fixed " +
    "for the split pane alone; this is that fix for the rest of the band.",
};

// styles.css itself is gone once the split has been applied, so the baseline
// comes from git — the point of the check is that styles/ still reassembles to
// the stylesheet the app shipped with before any of this began.
// The baseline is the TAG pre-modular, not a branch. It used to default to
// `main`, which stopped meaning anything the moment the restructure landed
// there — main became the thing under test, and the comparison had nothing
// left to compare against.
const BASE_REF = (process.argv.find((a) => a.startsWith("--base=")) || "--base=pre-modular").slice(7);
let source;
try {
  source = existsSync(SOURCE) ? readFileSync(SOURCE, "utf8") : baselineFile("styles.css", BASE_REF);
} catch (error) {
  // This used to be an uncaught execFileSync throw at module top level: forty
  // lines of Node stack, of which check.mjs printed the last one as this
  // check's "summary". See tools/baseline.mjs.
  console.error(error.message);
  process.exit(2);
}
const lines = source.split("\n");

// A boundary should carry the comment block sitting directly above it — that
// comment explains the rule it precedes, and leaving it at the end of the
// previous file strands it.
//
// It has to carry the WHOLE block, and the first version of this did not. It
// walked up while each line "looked like a comment" — started with `/*` or `*`,
// or ended with `*/` — which is wrong for the style used throughout this
// stylesheet, where continuation lines are indented prose with no leading `*`:
//
//     /* ── Headings: one system, six variations ─────────────────
//        Every level is body-sized (font-size: 1em) — deliberately.
//        …
//        headings (card faces, cloze context) must therefore hide ::after — see
//        `.card-question .rendered` and `.cloze-item .cloze-ctx` below. */
//     .rendered :is(h1, h2, h3, h4, h5, h6) { font-size: 1em; … }
//
// It pulled back exactly ONE line (the one ending `*/`) and stopped at the
// unindented prose above it. The comment was then split across two files: the
// opening `/*` stayed at the end of 05-study.css (harmless — an unterminated
// comment at EOF) while its closing line landed at the top of 06-rendered.css
// as bare text. A stylesheet is parsed per file, so that orphan is not a
// comment there: it becomes part of the SELECTOR of the rule beneath it, and an
// invalid selector drops the whole rule.
//
// The rule dropped was `font-size: 1em` on h1–h6. Every heading in every note
// silently fell back to the UA sizes (h1 2em, h2 1.5em) while the ::after
// underline ladder immediately below it — a separate, still-valid rule — kept
// applying. The same thing happened at the 07-library.css boundary.
//
// So: when the line above ends a block comment, walk up to the line that OPENS
// it and take the lot.
function pullBackComments(startLine) {
  const i = startLine - 1;             // 0-based index of the boundary line
  let j = i;
  for (;;) {
    let k = j;
    while (k > 0 && !lines[k - 1].trim()) k--;   // skip blank lines above
    if (k === 0) break;
    const above = lines[k - 1].trim();
    if (!above.endsWith("*/")) break;
    // Walk up to the `/*` that opened it. Required to be the first thing on its
    // line, so a trailing `color: red; /* note */` is never mistaken for one.
    let start = k - 1;
    while (start > 0 && !lines[start].trim().startsWith("/*")) start--;
    if (!lines[start].trim().startsWith("/*")) break;
    j = start;
  }
  // Don't drag a trailing blank line along with it.
  while (j < i && !lines[j].trim()) j++;
  return j + 1;
}

const bounds = SECTIONS.map(([line], k) => (k === 0 ? 1 : pullBackComments(line)));
for (let k = 1; k < bounds.length; k++) {
  if (bounds[k] <= bounds[k - 1]) {
    console.error(`Section ${SECTIONS[k][1]} starts at or before the previous one.`);
    process.exit(2);
  }
}

const parts = SECTIONS.map(([, name, blurb], k) => {
  const from = bounds[k];
  const to = k + 1 < bounds.length ? bounds[k + 1] - 1 : lines.length;
  return { name, blurb, body: lines.slice(from - 1, to).join("\n"), from, to };
});

// The whole point: the parts must reassemble into exactly the original.
const rebuilt = parts.map((p) => p.body).join("\n");
if (rebuilt !== source) {
  console.error("Reassembly does not match styles.css — refusing to write.");
  let i = 0;
  while (i < rebuilt.length && rebuilt[i] === source[i]) i++;
  console.error(`first difference at byte ${i}:`);
  console.error(`  original: ${JSON.stringify(source.slice(i - 60, i + 60))}`);
  console.error(`  rebuilt : ${JSON.stringify(rebuilt.slice(i - 60, i + 60))}`);
  process.exit(1);
}

if (CHECK_ONLY) {
  if (!existsSync(OUT_DIR)) {
    // Not a skip: styles/ not existing is the check's answer, and it is "no".
    console.log("styles/ does not exist yet.");
    console.log("CHECK: 1 checks · 1 failed");
    process.exit(1);
  }
  const onDisk = readdirSync(OUT_DIR).sort().filter((f) => f.endsWith(".css"));
  const slices = onDisk.filter((f) => !(f in POST_SPLIT));
  const added = onDisk.filter((f) => f in POST_SPLIT);
  const stray = slices.filter((f) => !SECTIONS.some(([, name]) => name === f));
  if (stray.length) {
    console.log(`styles/ has ${stray.length} file(s) that are neither a slice nor listed in POST_SPLIT: ${stray.join(", ")}`);
    console.log(`CHECK: ${onDisk.length} checks · ${stray.length} failed`);
    process.exit(1);
  }
  // Each file carries a three-line banner that is not part of the stylesheet.
  const joined = slices
    .map((f) => readFileSync(path.join(OUT_DIR, f), "utf8").replace(/^\/\*[\s\S]*?\*\/\n/, ""))
    .join("\n");
  const ok = joined === source;
  console.log(ok
    ? `styles/ reassembles to ${BASE_REF}:styles.css exactly (${slices.length} files, ${source.split("\n").length} lines)`
      + (added.length ? `, plus ${added.length} added since: ${added.join(", ")}` : "")
    : `styles/ does NOT reassemble to ${BASE_REF}:styles.css`);
  if (!ok) {
    let i = 0;
    while (i < joined.length && joined[i] === source[i]) i++;
    console.log(`  first difference at byte ${i}`);
    console.log(`    expected: ${JSON.stringify(source.slice(i - 50, i + 50))}`);
    console.log(`    got     : ${JSON.stringify(joined.slice(i - 50, i + 50))}`);
  }
  // One assertion per slice — each has to be byte-identical to its span of the
  // baseline — plus the reassembly of the whole. See tools/check.mjs.
  console.log(`CHECK: ${slices.length + 1} checks · ${ok ? 0 : 1} failed`);
  process.exit(ok ? 0 : 1);
}

// ── The write, and why it now refuses ─────────────────────────────────────
//
// This re-cuts the thirteen files out of `pre-modular:styles.css`, which is what
// the usage line above means by "split". It is therefore also a way to DELETE
// anything anyone has written into one of them since, silently, with no diff to
// read and nothing on stdout to say so — and it did exactly that, three times
// over, before anybody noticed:
//
//   .tool-button.file-pick        the positioning box a hidden file input needs
//   .category-choice-modal        the z-index that lets a dialog open over an
//                                 editing sheet at all
//   body.text-sheet-open …        the one that puts the formatting pill above
//                                 the text it formats
//
// All three are load-bearing, all three were reverted by a single bare run, and
// the only reason it was survivable is that the same edits also turned
// css-parity red — which is a check that had then been red for months and so
// could no longer report anything else either.
//
// So a slice that does not already hold what this would write is not
// overwritten. That is not a check on WHAT changed, deliberately: any difference
// at all means a human put something there, and this tool is not the thing that
// should decide whether it mattered. --force is the way to say "yes, re-cut it",
// which is what a genuine re-split wants and what nothing else does.
const FORCE = process.argv.includes("--force");
mkdirSync(OUT_DIR, { recursive: true });
const refused = [];
for (const p of parts) {
  const banner = `/* ${p.blurb}\n * Part of the split styles.css — see tools/split-css.mjs. Order matters.\n */\n`;
  const target = path.join(OUT_DIR, p.name);
  const wanted = banner + p.body;
  if (!FORCE && existsSync(target) && readFileSync(target, "utf8") !== wanted) {
    refused.push(p.name);
    continue;
  }
  writeFileSync(target, wanted);
  console.log(`  ${p.name.padEnd(20)} lines ${String(p.from).padStart(6)}–${String(p.to).padEnd(6)} (${p.to - p.from + 1})`);
}
if (refused.length) {
  console.log(`\n${refused.length} file(s) NOT rewritten, because what is on disk is not what this would write:`);
  for (const name of refused) console.log(`  styles/${name}`);
  console.log("\nSomething has been written into a slice since it was cut. Move it to a");
  console.log("file of its own above 13 (see styles/54-stacking.css, which is what three");
  console.log("such rules turned into), or pass --force to re-cut and lose it.");
  console.log("`node tools/split-css.mjs --check` says whether the slices still reassemble.");
  process.exit(1);
}
console.log(`\n${parts.length} files, ${lines.length} lines, reassembly verified byte-for-byte.`);
