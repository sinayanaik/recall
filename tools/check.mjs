// Everything, in one command. Run this before every commit.
//
//   node tools/check.mjs
//   node tools/check.mjs --quick     # skip the browser (static checks only)
//   node tools/check.mjs --full      # ...and drive a real install/update/offline cycle
//   node tools/check.mjs --part 2/4  # every fourth check, from the second: CI runs the
//                                    # four parts side by side (.github/workflows/check.yml)
//
// This exists because running the checks individually meant one of them could
// be skipped, and one of them was: a `git checkout` during an unrelated
// experiment reverted an import fix, split-parity still passed (it compares
// declaration bodies, and the bodies were fine), and the commit shipped a
// module importing a name that had moved. The page died at instantiation with
// "does not provide an export named 'resetCardUndoHistory'". Every check needed
// to catch it existed; nothing made running all of them the default.
//
// Each check answers a different question, and none of them subsumes another:
//
//   split-parity    is the code still the same code?
//   scanner-audit   does the scanner module-symbols relies on actually SEE
//                   every reference? (it once did not, and hid 13 of them)
//   module-symbols  does every cross-module reference resolve?
//   css-parity      do the stylesheet slices still reassemble to the original?
//   port-sync       do the extension's copies still match?
//   readme-sql      ...and does the SQL the README tells you to PASTE still
//                   match the file? The README embeds the whole of
//                   supabase_setup.sql and asserts in prose that the two are
//                   identical, which is not self-enforcing — they drifted, and
//                   the documented setup path handed out the old schema
//   nomenclature    does every word on screen say File, Cards, Notes, PDFs and
//                   Canvas — never deck, notebook or flashcard? (NOMENCLATURE.md)
//   help-coverage   does the Help guide tell of every feature a person needs
//                   told about, and of none that has gone?
//   selector-audit  is every control a browser check presses still in the app?
//   vendor          are the vendored libraries on disk, unmodified, and
//                   precached? (a hole here is a blank page offline, not a
//                   missing feature — they are blocking tags before main.js)
//   incremental     when an edit re-splits the note by PATCHING the previous
//                   block array instead of re-lexing it, does that give the
//                   same blocks a full re-lex would? Pure Node, no browser — it
//                   loads the vendored marked and lifts the splitters out of
//                   block-cache.js as text. Also asserts the boundary property
//                   the chunked lexer rests on, which until now was argued for
//                   by citing a scratch file that is not in the tree
//   viewport        ...and when a note is not lexed at all until the reader
//                   comes near each part of it, do those parts add up to the
//                   same note? Same corpus as `incremental` (tools/note-shapes.mjs),
//                   six properties: spans tile and lex to the whole-document
//                   blocks; a boundary scan resumed at a safe cut reproduces the
//                   full scan's tail; the prelude derived from candidate spans
//                   alone equals the real one; the heading index agrees with
//                   marked's own headings; an edit taken locally leaves cuts
//                   that are still real; and it takes ordinary edits often
//                   enough to be worth having. Project memory warns that an
//                   earlier attempt in this area was reverted over corruption
//                   found by a fuzzer, with nothing left in git to read — this
//                   is the standing answer to that warning
//   document-sync   do a paper's highlights and the notes written on them
//                   actually reach the other device — and stop claiming a
//                   conflict every time? Two simulated devices and one in-memory
//                   cloud row driven through the real merge, in the order the
//                   reconcile calls it. Pure Node: the merge is string-and-object
//                   work by design, so this needs neither a browser nor the
//                   pre-modular tag the sync checks below rest on. It also asks
//                   whether the deck they live on ever gets SAVED: a paper is
//                   the one deck shape that is empty by every other measure (no
//                   cards, and a body that is empty because the PDF is the
//                   document), so a save predicate spelled out twice can
//                   disagree about it — and one did, the navigation flush
//                   restating it and dropping the last 400ms of highlighting on
//                   every PDF deck
//   merged-notes    when N decks are read as ONE document — a folder opened as
//                   one deck, or several ticked in My Decks and loaded together
//                   — does every deck get back exactly what it put in? The
//                   document is cut apart and written back on every autosave, so
//                   anything the split cannot place is deleted from a real deck
//                   400ms later. The half that is invisible until it bites: a
//                   deck's notes may END with the fenced highlight-notes block,
//                   the block is DEFINED to be last, so joining five annotated
//                   decks leaves four of them unfindable — their notes printed
//                   as prose in the middle of the reading view. Ten note shapes,
//                   every ordered pair of them, plus placement, id collisions
//                   between decks, and convergence
//   image-controls  does every image the renderer renders get a resize grip and
//                   a delete button — including the ones in a table cell, a
//                   link, or an HTML block that had none for as long as they
//                   were bound by token index — and does using one rewrite that
//                   image's own slice and nothing else in the note? marked is
//                   the oracle for "what is an image"
//   image-sync      does a picture that arrived by SYNC appear? Both Storage
//                   buckets are private, so an <img> needs a signed URL and a
//                   signature needs a session — and the app opens this device's
//                   decks before the session is confirmed, which is the window
//                   every image in a freshly pulled deck was rendered in and
//                   called broken in. Asserts that an image waiting on a
//                   signature is not judged, that it resolves itself when the
//                   answer lands, that one which genuinely cannot be signed IS
//                   still reported, and that warm-on-pull hands the worker
//                   signed URLs rather than public ones it can only 400 on
//   precache        does sw.js precache every module the app imports, and
//                   nothing that no longer exists? (a missing entry breaks the
//                   app OFFLINE only; a stale one stops any worker activating)
//   boot-check      does it actually run?
//   behaviour       does it still produce the same answers?
//   render-scale    does a BIG note still render? (2,000+ blocks takes a
//                   different branch that nothing else here ever reaches — a
//                   total failure of large notes once passed every other check)
//   mobile-menu     does the ☰ drawer still open on a PHONE with a book on
//                   screen? The only check that throttles the CPU and uses a
//                   fixture with figures in it, and it times the shared
//                   overlay/chrome plumbing directly — all three are why the
//                   drawer freeze survived five rounds of profiling
//   notes-menu      can you tell what the notes ⋯ menu's controls DO, and which
//                   way the modes in it are set, without pressing one to find
//                   out? Every row read the way a reader reads it — the label
//                   the CSS actually shows, the switch's own word, the two
//                   bookmark drawings compared — at desktop width and at 390px,
//                   plus whether a note printed into a paragraph is drawn any
//                   differently from the paragraph. Speaks CDP directly, so it
//                   runs wherever there is a Chrome rather than skipping
//   teleprompter    does a note scroll by itself at the speed it says, stop
//                   in the same tick a press lands (so the first long-press
//                   selects), stay the note while paused, carry on from where
//                   the text is, and give the Notes text back exactly on
//                   leaving? Paged mode suspended and restored, the end said,
//                   another tab pausing it, the raw editor ending it, and the
//                   bar fitting a 390px phone. CDP directly, like notes-menu
//   pdf-teleprompt  ...and does a PDF do the same IN READING ORDER: a title
//                   and abstract first, down the left column, back up to the
//                   head of the right one, then the next page — zoomed to the
//                   column on a phone, from a text layer and from a scan?
//   style           does a Style panel setting reach the element it names?
//   highlight       does highlighting mark the thing that was SELECTED?
//   erase           does Delete remove exactly what was selected — a heading
//                   with its ##, a bullet with its -, a selection across a
//                   formula, a table or a picture — and do highlight and cloze
//                   land on the same text? A selection is placed by its two
//                   ends, block by block (src/format/source-blocks.js)
//   web-import      does a saved or fetched web page come in as its article
//                   and nothing else — no ads, menus or banners, pictures at
//                   their real addresses and copied into Recall on confirm —
//                   and is My Files' Import the only way in?
//   note-link-brws  can you find a note to link to WITHOUT remembering its
//                   name? Walks the [[ picker's folder tree and asks a
//                   half-remembered query of it, then checks that neither route
//                   changed the id form the link is written in
//   split-parts     are two parts of a file both usable side by side? Every
//                   pair, the focus following a press with nothing re-rendered,
//                   a card flipped and a note typed beside each other, and the
//                   split closing for another file or a narrow window
//   note-editor     can you format a highlight's note with the keyboard — and
//                   does Ctrl+E flip the popup rather than the view behind it?
//                   Nothing drove .highlight-note-editor at all before it, which
//                   is how a key bound to "toggle raw/rendered" came to flip a
//                   surface the reader was not looking at while they typed into
//                   one floating over it
//   frame-card      can you WRITE in a "Make a flashcard" panel, does
//                   everything in it scroll, and is the page behind it still
//                   usable? Its answer's mirror painted over the textarea it
//                   mirrored, the panel ran off both ends of the screen, and as
//                   a modal it swallowed every scroll meant for the PDF or the
//                   notes — at desktop and phone (bottom-sheet) sizes: the
//                   editor, preview and body each scroll, the page behind
//                   scrolls, several drafts stay open side by side, and each
//                   Add adds its own card
//   paged           can you reach the end of a note in paged reading mode?
//   ribbon          does the caret band sit where the caret is, and stay still
//                   when it should?
//   toc-binding     ...and does the Nth row of the CONTENTS take you to the
//                   heading it names? A row is a descriptor scanned out of the
//                   source, a jump needs an element, and the two were married
//                   by position — which is wrong whenever the two sides
//                   disagree about how many headings a note has (`- ## thing`
//                   and a raw <h2> render as headings the contents does not
//                   carry; a note built span by span has most of its headings
//                   not in the document at all). `viewport` proves the
//                   descriptors are right and `ribbon` proves the band tracks
//                   the reader; neither can see a row that names one heading
//                   and lands on another
//   pdf-document    does a PDF deck work — imported, rendered, selected,
//                   highlighted, saved and read back? The only check that
//                   drives the Document surface, and the only one that can
//                   catch an anchor that works in the session that made it and
//                   nowhere else. It also reports a page that renders ZERO text
//                   items, which is the signal for a scanned PDF with no text
//                   layer: readable, but with no selection and no make-card
//                   (these three assert OUTCOMES rather than parity — a fix
//                   changes the answer, so parity cannot see it by design)
//   epub-import     ...and does importing an EPUB still work? The modal, the
//                   figure uploads and the decks, driven end to end through the
//                   app's own importEpubFile against a book built by hand
//                   (tools/epub-fixture.mjs). It exists because none of that
//                   ran at all: a figure-quality control added to the preview
//                   read an `imageEntries` the modal was never given, so every
//                   book with a picture in it died on a ReferenceError before
//                   the modal reached the screen. Nothing here noticed —
//                   module-symbols only asks about names another MODULE owns,
//                   and that one is a parameter three functions in the same
//                   file legitimately use. The fixture is shaped around the
//                   branches nothing else reaches: a front page the contents
//                   does not name, two chapters sharing one file and split at
//                   an anchor, and figures whose archive names and hrefs are
//                   spelled differently in both directions
//   sync            do the merge PRIMITIVES behave identically, and still
//                   refuse to lose data? (parity plus invariants — passing one
//                   is not passing the other)
//   reconcile       does the whole two-way sync behave identically end to end,
//                   driven against a stand-in backend?
//   quick-notes     do the pinned notes survive a sign-out, a stale "deleted"
//                   record and a second device, in the same order, with the
//                   same dates and source links? And the words beside them?
//   dictionary      is every file of the dictionary whole and filed where the
//                   app looks, does a selection find its word, and is another
//                   site asked only for a word that is not here? The same for
//                   the Hindi files, and how a word is said
//   words           does a looked-up word stay lit, get its Hindi, and turn up in
//                   the lists of the files it was met in, and in the exports?
//   s3-sign         is the AWS SigV4 signature RIGHT? Pinned to AWS's own
//                   published presigned-URL vector, and cross-checked against a
//                   second implementation written from the spec with
//                   node:crypto. It gets a check of its own because of how it
//                   fails: a bad signature is refused cross-origin, so the
//                   browser hands the app an opaque TypeError that looks
//                   exactly like a missing CORS policy or a dead network. Here
//                   is the only place the difference can be seen
//   s3-browser      ...and does a real browser SEND what was signed? The other
//                   two both replace the transport, so neither can see a URL
//                   the browser normalised or a request it refused. Chrome
//                   against a bucket that recomputes the signature — and the
//                   place the no-preflight claim behind the whole signing
//                   design is actually measured rather than asserted
//   s3-store        does a paper still come back, now that the bytes live in
//                   the reader's own S3 bucket? Resolution order (device, then
//                   the bucket, then Drive, then the old Supabase bucket), the
//                   recomputed key that survives a field-losing merge, and both
//                   ways the migration can be interrupted — including the one
//                   where a re-run would upload a second 100MB copy. Also the
//                   backfill that uploads papers no cloud has yet, and a
//                   connection test that has to prove UPLOADS work, not reads
//   s3-images       ...and the figures: identifier → bucket key → identifier
//                   (the service worker's half included), where a new figure
//                   goes, where one is loaded from, and a move that deletes a
//                   Supabase copy only when the bucket provably holds it
//   s3-keys-sync    ...and do the bucket keys reach the reader's other devices
//                   through their Supabase row — and only theirs?
//   reading-stats   reading progress, time left and the time log: the chapter
//                   and word arithmetic, a speed model that learns the reader
//                   and ignores skims, time that is never double counted, and
//                   one row per device that every device adds up the same way
//   ui-smoke        does the APP still work? 18 real actions — import, flip,
//                   mark known, All Cards, notes, export, sync — driven through
//                   the DOM on both builds and compared step by step
//   selection       can you still select text in a note without dragging the
//                   app's own chrome in with it? Real mouse drags, because
//                   selection is a browser behaviour, not a function
//   mobile-select   the same question with a FINGER: does the app still let go
//                   of the gesture a long press needs? touch-action on the
//                   reading surfaces, the card swipe standing down for a dwell,
//                   containment suspended under a live selection, the page snap
//                   held off, and the bar waiting for the drag to finish. The
//                   native handles themselves are browser UI and absent in
//                   headless Chrome — that half is a real-device check
//   touch-select    ...and the same question again, now that the APP owns the
//                   gesture rather than deferring to it. A press timed from
//                   inside the page, the handles it draws asserted against the
//                   boundaries they mark, a press in a block's gutter, drags
//                   both ways past the anchor, edge auto-scroll, and the
//                   highlight compared PIXEL BY PIXEL against the unselected
//                   page. None of that was drivable while the handles belonged
//                   to the browser, which is the second-best argument for the
//                   takeover after the behaviour itself. Ends by proving a
//                   desktop never arms any of it
//   large-select    ...and the same gesture once the note is big enough to be
//                   CHUNKED, which touch-select deliberately is not: a press
//                   taken while the note is still settling, a drag across a
//                   chunk boundary, and how many pixels the note travels after
//                   a highlight — the reported "violent shaking", as a number
//   offline         does it START with no network, a blocked CDN, or a CDN
//                   that hangs? (the one question nothing used to ask — every
//                   other check here runs with a working connection, and the
//                   app shipped unable to launch offline because of it)
//   release-check   (--full) does a release reach an existing install, and
//                   does it work offline?

//
// ── What "ok" means, and what it used to mean ────────────────────────────────
//
// It used to mean exit code 0, and nothing else. That is not the same question
// as "did this check verify anything", and for most of this list the two
// answers disagreed. Twelve of the browser checks look for a globally installed
// puppeteer at a path that exists on one laptop, do not find it, print
// "… — skipping." and exit 0. The suite printed:
//
//     ok    ui-smoke      ui-smoke: no puppeteer/Chrome — skipping.
//
// with the word "ok" and the word "skipping" on the same line, and counted it
// towards "All checks passed." Every end-to-end check in this file was in that
// state: ui-smoke, selection, highlight, style, paged, ribbon, offline,
// boot-check, behaviour, sync, reconcile, interaction. So was the check written
// for the one failure this repo has shipped twice — offline.
//
// The same hole has a second mouth. tools/pdf-preview-check.mjs once called a
// function it had never imported, and a third of the file died on a TypeError
// (5ef409d). It exited 0. Thirty-odd assertions stopped running and the line
// still read ok.
//
// So a check is no longer trusted to report itself with an exit code. Every one
// of them must end with a RESULT LINE — a tally of what it actually asserted:
//
//     47 checks · 0 failed
//
// (`cases`/`assertions`/`problem(s)` are accepted too; several checks already
// spoke one of those dialects and there is no value in retyping them.) The
// runner below reads that line. No result line is a FAIL, whatever the exit
// code says — because "printed no tally" is what BOTH failures above look like
// from out here, and neither of them should ever have been green. A check with
// nothing to say can say `0 checks · 0 failed`, and that fails too: a check
// that asserts nothing is not passing, it is absent.
//
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const QUICK = process.argv.includes("--quick");
// The release path drives two real service-worker installs and takes ~40s, so
// it is opt-in. Run it before merging — it is the only check that exercises the
// failure this repo has actually shipped: a release that never reaches an
// existing install.
const FULL = process.argv.includes("--full");

const checks = [
  ["split-parity  ", ["node", ["tools/split-parity.mjs"], ROOT]],
  // Static, milliseconds, and it guards a class of bug that is invisible until
  // it destroys a whole check: a single backslash in a probe template, which
  // the template literal eats before the page ever sees it. See its header —
  // one such escape took all seventy-one of highlight-check's cases with it.
  ["probe-source  ", ["node", ["tools/probe-source-check.mjs"], ROOT]],
  ["scanner-audit ", ["node", ["tools/scanner-audit.mjs"], ROOT]],
  ["module-symbols", ["node", ["tools/module-symbols.mjs"], ROOT]],
  ["css-parity   ", ["node", ["tools/split-css.mjs", "--check"], ROOT]],
  ["port-sync     ", ["node", ["tools/port-sync.mjs"], path.join(ROOT, "recall-clipper")]],
  // The browser extensions ☰ → Extensions offers: the catalog the download
  // zips from must list exactly what is in each folder, and the extensions'
  // manifests, fixed IDs, shared rule engine, PDF metadata writer and page
  // geometry are checked without a browser.
  ["ext-catalog   ", ["node", ["tools/extension-catalog.mjs", "--check"], ROOT]],
  ["extensions    ", ["node", ["tools/extensions-check.mjs"], ROOT]],
  ["readme-sql    ", ["node", ["tools/readme-sql-check.mjs"], ROOT]],
  // Does every word a person reads say File, Cards, Notes, PDFs and Canvas?
  // The code keeps deck / notebook / handwriting — they are in the schema, the
  // storage keys and every backup ever written — so this reads only the text
  // that reaches the screen. See NOMENCLATURE.md.
  ["nomenclature  ", ["node", ["tools/nomenclature-check.mjs"], ROOT]],
  // Does the Help guide tell of what the app does now, and not of what it no
  // longer does? One row per feature (its module and a phrase the guide must
  // hold) and one per retired phrase; NOMENCLATURE.md and README.md are held to
  // the names they own. Nothing checked the manual before, and seven features
  // in thirty commits had reached the code and not the guide.
  ["help-coverage ", ["node", ["tools/help-coverage-check.mjs"], ROOT]],
  // Does every control a browser check presses still exist? A check that
  // presses a button that moved throws and ends with no tally, taking every
  // case after it along — handwriting-check ran none of its last four thousand
  // lines for days that way. This reads the checks' selectors and finds each
  // in the app, with no browser, in a second.
  ["selector-audit", ["node", ["tools/selector-audit.mjs"], ROOT]],
  ["vendor        ", ["node", ["tools/vendor-sync.mjs", "--check"], ROOT]],
  ["precache      ", ["node", ["tools/precache-check.mjs"], ROOT]],
  // Needs no browser and no network — it loads the vendored marked directly and
  // lifts the splitters out of block-cache.js as text — so it belongs with the
  // static checks rather than behind --quick. That is the point of it running
  // here: a check that skips is a check that never catches anything, and this one
  // guards the change most able to render a WRONG note.
  ["incremental   ", ["node", ["tools/incremental-split-check.mjs"], ROOT]],
  // Beside it, for the same reasons and against the same corpus: the viewport
  // path decides what a note IS, one span at a time, and gets no browser and no
  // network to do it.
  ["viewport      ", ["node", ["tools/viewport-split-check.mjs"], ROOT]],
  // Same shape again: pure string work, marked as the oracle. It asks whether
  // every image the renderer renders is one the resize/delete controls can
  // find, and whether using one rewrites that image's slice and nothing else
  // in the note.
  ["image-controls", ["node", ["tools/image-controls-check.mjs"], ROOT]],
  // Pure byte work: does an animated GIF, WebP, APNG or AVIF get kept whole
  // rather than flattened to its first frame by the canvas re-encode?
  ["animated-image", ["node", ["tools/animated-image-check.mjs"], ROOT]],
  // And again: a paper's highlights and the notes written on them, merged
  // between two devices. The merge is deliberately pure string-and-object work
  // (src/format/highlight-notes-merge.js, src/sync/document-sync.js) precisely
  // so this can drive it with no browser and no baseline tag — the sync checks
  // below need both, and a check that can only skip verifies nothing.
  ["document-sync ", ["node", ["tools/document-sync-check.mjs"], ROOT]],
  // The arithmetic behind a PDF's contents being rearranged by hand — a row
  // dragged with everything under it, a heading nested into another — and the
  // reading of where a link inside a PDF goes. Pure, imports nothing.
  ["toc-arrange   ", ["node", ["tools/pdf-toc-arrange-check.mjs"], ROOT]],
  // A PDF's page margins (src/documents/pdf-margins-core.js): the page grows
  // outward with its origin kept, so nothing written on it moves; a second
  // change starts from the page as it came; "None" restores it; a turned page
  // gets its margin on the side the reader sees; and the Canvas's own paper is
  // byte-for-byte unchanged. pdf-lib from disk, no browser.
  ["pdf-margins   ", ["node", ["tools/pdf-margins-check.mjs"], ROOT]],
  // A Canvas page's setup (src/documents/canvas-setup.js): a Canvas never set
  // up keeps its exact bytes; the default grid and ruled papers draw every line
  // where the first ones did; every page keeps its top-left at (0, 842) and its
  // lines on one lattice, so resizing moves nothing written; pages drawn alike
  // share a stream; a page's setup follows it through add, move and tear-out.
  // pdf-lib from disk, no browser.
  ["canvas-setup  ", ["node", ["tools/canvas-setup-check.mjs"], ROOT]],
  // Canvas pages that grow as needed, and Boundless pages (src/documents/
  // canvas-extent.js): a page that grows is never smaller than it was set up
  // at, grows right and down by just enough room in whole steps, holds rather
  // than changing at every stroke, and shrinks back when what pushed it is
  // gone; a Boundless page grows every way; nothing passes EXTENT_MAX; a
  // Boundless page's PDF is cut to what is on it; the paper keeps its lattice
  // and draws dots a row at a time; a fixed page's bytes are what they were.
  // pdf-lib from disk, no browser.
  ["canvas-extent ", ["node", ["tools/canvas-extent-check.mjs"], ROOT]],
  // Lists of Canvas pages (src/documents/canvas-page-list.js): which pages an
  // export takes and what its file is called, and where every page goes when
  // some are dragged in the Pages panel. Pure, no browser.
  ["canvas-pages  ", ["node", ["tools/canvas-page-list-check.mjs"], ROOT]],
  // To the Canvas (src/documents/canvas-flow.js): Blocks from the Notes, a
  // PDF or the Cards go under what is on the last page, stacked without
  // overlapping, onto new pages when it is full; a card is one row with room
  // for its arrow; a drop's top-left corner is where it was let go. No browser.
  ["canvas-feed   ", ["node", ["tools/canvas-feed-check.mjs"], ROOT]],
  ["notes-map     ", ["node", ["tools/notes-map-check.mjs"], ROOT]],
  // Markdown → PDF (src/documents/md-pdf/): every word is real text in the
  // PDF, in order; bookmarks and links; the page-break planner (smart, paper,
  // one long page, two columns, a new page per heading, breaks placed by hand);
  // the markdown kept in the file; pages spliced into somebody's PDF at the
  // start, middle and end; and a highlight's words found again on remade
  // pages. pdf-lib, fontkit, the fonts and pdf.js from disk, no browser.
  ["md-pdf        ", ["node", ["tools/md-pdf-check.mjs"], ROOT]],
  // Callouts (src/render/callout-types.js): what a `> [!type] Title` line
  // says (aliases, + and - for folding, unknown types), the Markdown the / menu
  // writes for one, and Notes as PDF drawing one as a titled, coloured quote.
  // Vendored marked, no browser.
  ["callouts      ", ["node", ["tools/callouts-check.mjs"], ROOT]],
  // The / menu (src/notes/slash-commands.js): when a "/" opens it (not in
  // and/or, a web address or code), what a query finds (other names, recents,
  // arguments), and the text each command writes — a line turned into a block,
  // tables and fences on lines of their own, dates, the line moved or deleted
  // at the document's edges. No browser.
  ["slash-commands", ["node", ["tools/slash-commands-check.mjs"], ROOT]],
  // Live editing (src/notes/live/): the Markdown grammar, what is hidden off
  // the caret's line and shown on it, the blocks the reading renderer draws,
  // and Enter/Tab on lists — against the vendored CodeMirror and lezer,
  // resolved through index.html's import map.
  ["live-rules    ", ["node", ["tools/live-editor-check.mjs"], ROOT]],
  // The fixes made to pdf.js's own source as the app loads it
  // (src/core/pdfjs-patches.js): each applies once to the pinned build, and the
  // patched code does what it says. pdf.js from disk, no browser.
  ["pdfjs-patches ", ["node", ["tools/pdfjs-patch-check.mjs"], ROOT]],
  // The section numbers on a note's headings (1, 1.1, 1.2 …) and the section
  // filter on its highlights: the counting, the section index the highlight
  // lists use agreeing with what the note draws, and which highlights a pick
  // of sections keeps. Pure, or lifted as text with the scanner it needs.
  ["heading-nums  ", ["node", ["tools/heading-numbers-check.mjs"], ROOT]],
  // The order a PDF page is read in, for the PDF teleprompter: one column, two
  // columns, a title and abstract across both, a caption cutting them, and a
  // scan with no text read from its picture. Pure, imports nothing.
  ["reading-path  ", ["node", ["tools/pdf-reading-path-check.mjs"], ROOT]],
  // Where a paper's BYTES live. getDocument is the one place those bytes are
  // resolved and four surfaces sit on it, so the resolution order — device,
  // then the reader's bucket, then Drive, then the old Supabase bucket for
  // everything uploaded before either move — is the difference between a
  // library that opens and one that does not.
  //
  // Two files, because there are now two backends worth keeping honest and
  // they fail differently. drive-store covers the Drive path, which is
  // READ-ONLY now and exists solely so a paper uploaded before the move still
  // opens on a device that never held it. s3-store covers the current one,
  // including both ways a migration can be interrupted.
  //
  // Each backend's requests go through a single replaceable transport, which
  // is what lets these run with no network, no Google account and no bucket:
  // CI has none of them.
  ["drive-store   ", ["node", ["tools/drive-store-check.mjs"], ROOT]],
  ["s3-store      ", ["node", ["tools/s3-store-check.mjs"], ROOT]],
  // ...and the figures, which followed the papers into the same bucket without
  // the URL in any note changing. The identifier-to-key mapping (and the
  // service worker's rebuild of it, read out of sw.js itself), where a new
  // figure goes and how a failure is reported — the outbox throws away a
  // figure whose upload failed "for good" — which storage a figure is loaded
  // from, and a move whose clean-up deletes only what the bucket provably
  // holds.
  ["s3-images     ", ["node", ["tools/s3-images-check.mjs"], ROOT]],
  // ...and whether the KEYS to that bucket reach the reader's other devices.
  // They used to live in the localStorage of whichever device they were typed
  // into, so a second device had every paper's record and could fetch none of
  // them. Two devices and one account's row, driven through the real module:
  // nothing untested is published, Forget reaches everywhere and stays, and one
  // account's secret never lands in another's row on a shared device.
  ["s3-keys-sync  ", ["node", ["tools/s3-config-sync-check.mjs"], ROOT]],
  // Reading progress and the time log (src/stats/). Measured on each device,
  // one row per device in reading_stats, added up on read — so what is checked
  // is that the adding up is right: time summed and never twice, the newest
  // place and the furthest point, and a project without the table carrying on.
  ["reading-stats ", ["node", ["tools/reading-stats-check.mjs"], ROOT]],
  // The signature itself, against AWS's own published presigned-URL vector and
  // against a second implementation written from the spec with node:crypto.
  //
  // It is separated from s3-store because of how a wrong signature FAILS: the
  // bucket refuses it, the browser withholds the refused cross-origin
  // response, and the app is handed an opaque TypeError indistinguishable from
  // a missing CORS policy or a dead network. This is the only place the
  // difference is legible, so it is pinned to a string that cannot drift.
  ["s3-sign       ", ["node", ["tools/s3-sign-check.mjs"], ROOT]],
  // Everything a deck can be IMPORTED from, which had no live check at all:
  // parse-cards.js (503 lines, five card syntaxes), mathml-to-tex.js (592 lines,
  // zero imports) and code-language.js. Driven against tools/adversarial-corpus.mjs
  // — the inputs this app has actually been broken by rather than inputs
  // somebody imagined. Pure Node, no browser, no baseline: it cannot skip.
  ["import        ", ["node", ["tools/import-check.mjs"], ROOT]],
  // ...and the other direction, which is the same question asked backwards:
  // export a deck, import the file back, is it the same deck? Nothing had ever
  // asked. The escaping alone makes it a real question — a card may contain a
  // standalone "---", which is also the separator the format puts between its
  // two sides, and the escape and the unescape live in different modules.
  ["export        ", ["node", ["tools/export-check.mjs"], ROOT]],
  // The two tables that decide what the app LOOKS like — ten themes and
  // fifty-one style settings — asked whether they still agree with each other.
  // style-check drives the panel in a browser and can only ever ask about the
  // settings somebody thought to list; this asks about all of them, and about
  // the themes, and needs neither a browser nor a list. The fault it is shaped
  // for is ce9f73a's: a colour that resolves to nothing, and every drawing
  // comes out black.
  ["theme         ", ["node", ["tools/theme-check.mjs"], ROOT]],
  // A folder IS a deck's category — a "/"-delimited path — so create, rename,
  // move, nest, sort and "is this deck inside that folder" are all string
  // arithmetic in one leaf module, and none of it was checked. Two data-loss
  // bugs have already landed in this area (8e1a552, 9e0291b); merged-notes
  // covers the document side and this covers the path side.
  ["library       ", ["node", ["tools/library-check.mjs"], ROOT]],
  // What the library's search box finds, and in what order: words in any
  // order, folder names, typos, accents, and that a folder which matches never
  // has files inside it that do not (selection depends on that). Pure Node.
  ["library-search", ["node", ["tools/library-search-check.mjs"], ROOT]],
  // What a web search is for: the words selected, with the Search prefix in
  // front when one is set and exactly as before when it is not. Pure Node.
  ["web-search    ", ["node", ["tools/web-search-check.mjs"], ROOT]],
  // Pure Node again, and for the same reason: the sanitizer and the repair are
  // string-and-object work with no imports worth speaking of. It asks the one
  // question a whole book's sync once turned on — can a character that came out
  // of a PDF still make a deck's upload fail? — against the JSON body Postgres
  // actually sees, and it asks the harder half too: is the local copy repaired,
  // or merely cleaned on the way out, which is what would re-push every card of
  // that book on every sync forever.
  ["text-sanitize ", ["node", ["tools/text-sanitize-check.mjs"], ROOT]],
  // Handwriting, and mostly the two questions a browser is the wrong instrument
  // for. A stroke is quantised, delta-encoded, packed into base64url and
  // simplified before it is stored, so: does it come back, and can what it emits
  // stop a deck syncing the way one U+0000 out of pdf.js once stopped a whole
  // book? Then the straightener, which is all thresholds — and where the
  // interesting assertions are the REFUSALS, because a shape that snaps when it
  // was not meant to takes somebody's handwriting away. Pure Node: the format is
  // a leaf and so is the shape fitter, deliberately, so this needs neither a
  // browser nor the pre-modular tag.
  ["ink           ", ["node", ["tools/ink-check.mjs"], ROOT]],
  // The geometry of annotations — shapes (src/render/annot-shapes.js) and the
  // way a text mark is drawn (src/format/mark-styles.js). Both are leaves, so
  // pure Node, like the ink format above.
  ["annot-shapes  ", ["node", ["tools/annot-shapes-check.mjs"], ROOT]],
  // ...and the Canvas as data, which the web page export carries for a program
  // to read beside the drawing (src/export/canvas-data.js): ids, ties, groups,
  // the page's own points, and a <script> nothing on the Canvas can close.
  // Pure Node: it imports only leaves.
  ["canvas-data   ", ["node", ["tools/canvas-data-check.mjs"], ROOT]],
  // ...and of a diagram: a block's outline and where a connector stops on it
  // (src/render/node-outlines.js), and what a drag snaps to
  // (src/render/snap-guides.js). Leaves too, so pure Node.
  ["diagram-geom  ", ["node", ["tools/diagram-geometry-check.mjs"], ROOT]],
  // The paper tones (src/format/paper-tones.js): every tone under every theme,
  // the picture keys White and Black must keep, a dark page never pure black,
  // and the rule that keeps a reader's own colour readable on whatever paper is
  // under it — a colour that reads is never touched. Pure Node, like the two
  // above. And the palette over it: every theme's accents, on every paper,
  // readable and in the theme's own hue (src/format/paper-palette.js).
  ["paper-tones   ", ["node", ["tools/paper-tones-check.mjs"], ROOT]],
  // The Notes teleprompter's time left (src/notes/teleprompter-eta.js): read
  // off the real pace over the last two minutes of playing, a move not taken
  // for pace, and a clock that counts down a second a second and never jumps.
  // Pure Node; the browser half is in the teleprompter check below.
  ["tp-time-left  ", ["node", ["tools/teleprompter-eta-check.mjs"], ROOT]],
  // ...and the speed both teleprompters keep (src/notes/teleprompter-pace.js,
  // and documentPace in src/documents/pdf-reading-path.js): a phone's late
  // frames through the loop's own sums, looked at by how far the text moved in
  // each second rather than by the speed it says; what is read off a note's
  // markdown to turn words a minute into pixels; the one speed of a PDF. Pure
  // Node, like the one above.
  ["tp-pace       ", ["node", ["tools/teleprompter-pace-check.mjs"], ROOT]],
  // The reading log (src/stats/reading-log*.js; supabase_setup.sql 4f): rows
  // in the reader's own project, one a stretch of reading on one chapter.
  // Reading never saves the file; a row sent twice or by two devices counts
  // once; a chapter renamed, or with a namesake inserted above, keeps its
  // time; a reset travels; the old in-file log is moved out only once its rows
  // are up; a project without the tables keeps it all on the device. Node,
  // with an in-memory project.
  ["reading-log   ", ["node", ["tools/reading-log-check.mjs"], ROOT]],
  // The Canvas's type: ◐ Canvas → Blocks / Headings / Code / Labels, whether
  // every variable they write is read by a stylesheet, a Block's own type stored
  // as only what was set, and a diagram on a page told its page's colours.
  // Pure Node; the browser half — does each face reach its heading, code, table
  // and page number — is canvas-blocks below.
  ["canvas-type   ", ["node", ["tools/canvas-type-check.mjs"], ROOT]],
  // Dark page keeping a page's photographs (src/documents/pdf-image-keep.js):
  // where an operator list paints pictures, which are paper and which are not,
  // and the real pdf.js's list for a fixture page. Node only here; the browser
  // half is `pdf-image-keep` below.
  ["image-keep    ", ["node", ["tools/pdf-image-keep-check.mjs", "--quick"], ROOT]],
  // The same shape once more, for the document several decks make when they are
  // read as one: does every deck get back exactly what it put in? The write-back
  // fires on every autosave over every deck in the selection, so anything the
  // split cannot place is deleted from a real deck a few hundred milliseconds
  // later. Pure Node for the same reason as the two above — the format is a
  // leaf (src/format/merged-notes.js) precisely so this can drive it.
  ["merged-notes  ", ["node", ["tools/merged-notes-check.mjs"], ROOT]],
  // ...and the other half of the sync: the per-card merge, the tombstones
  // that make a deletion stick, and the timestamps that choose the
  // direction. Those had no runnable check at all — sync-parity and
  // reconcile-parity below both need puppeteer AND the pre-modular tag, and
  // exit 0 without them, so on most machines they verified nothing. This one
  // drives the real modules in plain Node, like document-sync above, so it
  // cannot skip.
  ["sync-reconcile", ["node", ["tools/sync-reconcile-check.mjs"], ROOT]],
  // ...and the question nothing in this list had ever asked: is the thing you
  // pressed Backup for actually IN the file? Every feature the app grew after
  // the archive was written — papers, highlights, the notes written on them,
  // folders, reading positions — reached it late, partially or not at all,
  // because no check compared the two. Half of this one is a backup driven
  // through to a restore over the app's own stored-zip fallback (so it needs no
  // JSZip, no browser and no baseline tag, and cannot skip); the other half is a
  // COVERAGE floor that goes red when a new deck-meta key or a new IndexedDB
  // store appears that nobody has said belongs in a backup, or does not.
  ["backup        ", ["node", ["tools/backup-check.mjs"], ROOT]],
  ...(QUICK ? [] : [
    // First of the browser checks, deliberately: every one below it reaches
    // Chrome through tools/browser.mjs, so if that is broken this says so once
    // rather than letting twenty checks fail for a reason none of them names.
    ["browser       ", ["node", ["tools/browser-check.mjs"], ROOT]],
    // The same note open in two windows of the app, for real: two pages on one
    // origin sharing IndexedDB, BroadcastChannel and Web Locks. Each window's
    // edits must survive the other's saves, hides and syncs.
    ["multi-window  ", ["node", ["tools/multi-window-sync-check.mjs"], ROOT]],
    ["boot-check    ", ["node", ["tools/boot-check.mjs", "--baseline", "pre-modular"], ROOT]],
    ["behaviour     ", ["node", ["tools/behaviour-parity.mjs"], ROOT]],
    ["sync          ", ["node", ["tools/sync-parity.mjs"], ROOT]],
    ["reconcile     ", ["node", ["tools/reconcile-parity.mjs"], ROOT]],
    // Quick notes from the pin to the next sign-in and back, against a cloud in
    // memory: a stale "deleted" record, signing out a second after pinning, a
    // second device, a failed read. Everything that lost notes sat between
    // modules, where no check above could see it.
    ["quick-notes   ", ["node", ["tools/quick-notes-check.mjs"], ROOT]],
    ["dictionary    ", ["node", ["tools/dictionary-check.mjs"], ROOT]],
    ["words         ", ["node", ["tools/words-check.mjs"], ROOT]],
    ["ui-smoke      ", ["node", ["tools/ui-smoke.mjs"], ROOT]],
    // ☰ → Extensions downloads the zip, and Chrome loads it unzipped; then
    // Recall Web Clipper itself — Clean this page and Save as PDF — loaded unpacked.
    ["ext-store     ", ["node", ["tools/extension-store-check.mjs"], ROOT]],
    ["ext-browser   ", ["node", ["tools/extensions-browser-check.mjs"], ROOT]],
    ["selection     ", ["node", ["tools/selection-check.mjs"], ROOT]],
    ["mobile-select ", ["node", ["tools/mobile-selection-check.mjs"], ROOT]],
    ["touch-select  ", ["node", ["tools/touch-selection-check.mjs"], ROOT]],
    // The other half of image-controls above, and the half that needs a real
    // browser: whether a picture that cannot load is VISIBLE, whether its three
    // controls have room to not sit on top of each other, and whether a tap on
    // the delete button still produces a click after the note has been
    // scrolled. None of that is a fact about a string.
    ["image-render  ", ["node", ["tools/image-render-check.mjs"], ROOT]],
    // ...and the half neither of those two can see: the OTHER device. Both
    // buckets are private, so a rendered image needs a signature, and bootApp
    // opens this device's decks before the session that mints one is confirmed.
    // Everything above renders on a device that is already signed in, which is
    // exactly the state the failure cannot occur in.
    ["image-sync    ", ["node", ["tools/image-sync-check.mjs"], ROOT]],
    // The part s3-sign and s3-store between them cannot reach: both of those
    // replace the thing that actually sends the request, so neither can say
    // whether the BROWSER sends what was signed. This drives a real Chrome
    // against a bucket that recomputes the signature and refuses a mismatch,
    // and it is also where the claim s3-sign.js rests on is kept honest — that
    // a presigned read is a simple request and costs no preflight, which is
    // the reason opening a paper is one round trip rather than two.
    ["s3-browser    ", ["node", ["tools/s3-browser-check.mjs"], ROOT]],
    ["large-select  ", ["node", ["tools/large-note-selection-check.mjs"], ROOT]],
    // Whether the words stay where they were while a highlight lands: on the
    // glass, frame by frame, in a tall code block, a code line and a table cell
    // scrolled sideways, a quote and a long paragraph. A jump that snaps back
    // 150ms later nets out to zero, so nothing that compares before with after
    // could see the one this was written for.
    ["repaint-stab  ", ["node", ["tools/repaint-stability-check.mjs"], ROOT]],
    ["render-scale  ", ["node", ["tools/render-scale-check.mjs"], ROOT]],
    ["interaction   ", ["node", ["tools/interaction-scale-check.mjs"], ROOT]],
    // ...and whether pressing anything costs the same on a big note as on a
    // small one. Not JavaScript: style recalc. A :has() anchored on the note or
    // an ancestor of it makes every menu, every hidden button and every node a
    // highlight inserts re-style the whole note — 0.4s a press on a desktop,
    // seconds on a phone, before src/ui/chrome.js mirrored those facts into
    // classes. Also asserts nothing post-split brings one back.
    ["style-scale   ", ["node", ["tools/style-scale-check.mjs"], ROOT]],
    // ...and whether anything ELSE moves the reader once they are there: a sync
    // rewriting the note under them, a jump's corrections under their finger, a
    // resume racing a jump they asked for, a deck dragged off the tab it
    // reopened on. "Randomly I'm going to some place and then randomly to some
    // other place" — each case is one way two of those used to disagree.
    ["reading-pos   ", ["node", ["tools/reading-position-check.mjs"], ROOT]],
    // ...and the biggest re-flow of all: the phone turned on its side and back,
    // in a continuous note, a paged one and a fit-width PDF. "Jumping from
    // landscape to portrait, both in PDF and notes, I'm seeing significant
    // content jump."
    ["rotation      ", ["node", ["tools/rotation-check.mjs"], ROOT]],
    ["mobile-menu   ", ["node", ["tools/mobile-menu-check.mjs"], ROOT]],
    ["notes-menu    ", ["node", ["tools/notes-menu-check.mjs"], ROOT]],
    ["teleprompter  ", ["node", ["tools/teleprompter-check.mjs"], ROOT]],
    // ...and the PDF's: down the left column, back up to the right, on to the
    // next page, zoomed to the column on a phone — from a text layer and from
    // a scan — with the pages ahead still drawn while it moves.
    ["pdf-teleprompt", ["node", ["tools/pdf-teleprompter-check.mjs"], ROOT]],
    ["style         ", ["node", ["tools/style-check.mjs"], ROOT]],
    ["highlight     ", ["node", ["tools/highlight-check.mjs"], ROOT]],
    ["erase         ", ["node", ["tools/erase-check.mjs"], ROOT]],
    ["web-import    ", ["node", ["tools/web-page-import-check.mjs"], ROOT]],
    ["note-editor   ", ["node", ["tools/note-editor-check.mjs"], ROOT]],
    // ...and the other place a note-shaped answer is written: the "Make a
    // flashcard" panels, the same editor since the answer stopped being a
    // textarea its own mirror painted over.
    ["frame-card    ", ["node", ["tools/frame-card-check.mjs"], ROOT]],
    // ...and the other end of writing a note: finding the one you want to LINK
    // to. The [[ picker had no check at all while it was a substring filter
    // over eight alphabetical rows, which is the arrangement that made it worth
    // replacing — see the file's header.
    ["note-link-brws", ["node", ["tools/note-link-browser-check.mjs"], ROOT]],
    // ...and the rest of writing Notes: callouts drawn in the rendered Notes,
    // the / menu, and Live editing (rendered everywhere but the line being
    // written) — see the file's header.
    ["live-editor   ", ["node", ["tools/live-editor-browser-check.mjs"], ROOT]],
    // ...and finding a file in the library. Searching used to filter the files
    // and then draw the survivors as the folders they were in (Folder view, the
    // default), so a search for a file showed a folder. This drives every view.
    ["library-srch-b", ["node", ["tools/library-search-browser-check.mjs"], ROOT]],
    // ...and keeping it. Every delete in My Files keeps a copy in Recently
    // deleted first, Undo and Restore bring it back as a new file, a folder's
    // Delete asks whether to keep its files, and renaming a folder re-paths
    // every file under it rather than only the ones on screen — see the file's
    // header.
    ["my-files-b    ", ["node", ["tools/my-files-browser-check.mjs"], ROOT]],
    // ...and whether the app fits a small phone at all: nothing on Cards cut
    // off at 320 or 360px, New File keeping the edit made just before it, a
    // file of cards opening on its cards, and no field an iPhone zooms in on.
    ["phone-fit     ", ["node", ["tools/phone-fit-check.mjs"], ROOT]],
    // The two halves of handwriting a browser is the only instrument for.
    // tools/ink-check.mjs can ask whether a stroke survives being stored; it
    // cannot ask whether the line follows the nib. So: a stroke held still
    // mid-word and then continued (the straightener used to fire on the pause
    // and discard everything after it), the finished stroke reaching the dry
    // canvas BEFORE the wet layer gives it up, the wet layer being an ordinary
    // composited canvas rather than a desynchronized one (which turned the page
    // black under an S Pen), and the 185th stroke on a page costing what the 3rd
    // did — three separate things used to be O(everything on the page) per
    // stroke. Then the notebook: pages added,
    // torn out and read back from IndexedDB, and a text box dragged, resized and
    // still where it was put.
    ["handwriting   ", ["node", ["tools/handwriting-check.mjs"], ROOT]],
    // Two parts of one file side by side — any pair of Cards, Notes, PDFs and
    // Canvas: both up, each still doing its own job, the focus following the
    // hand without a re-render, and the split giving way to the Highlights
    // pane, another file and a window too narrow for two.
    ["split-parts   ", ["node", ["tools/split-parts-check.mjs"], ROOT]],
    ["paged         ", ["node", ["tools/paged-check.mjs"], ROOT]],
    // Section lines in Notes: drawn as each block's own border-image, so only
    // a screenshot can say a line is unbroken across the gaps between blocks
    // (and beside a code block, a quote and a rule). Plus the depths, a click
    // folding a section, the setting off, and a list hugging its lead-in line.
    ["section-lines ", ["node", ["tools/section-lines-check.mjs"], ROOT]],
    // Headings → Colour: one colour for all six levels by default, words,
    // underline and fold arrow alike; each fixed colour readable on a light and
    // a dark theme; each surface on its own setting; the v7 upgrade.
    ["heading-ink   ", ["node", ["tools/heading-ink-check.mjs"], ROOT]],
    ["ribbon        ", ["node", ["tools/ribbon-check.mjs"], ROOT]],
    // The JOIN nothing used to ask about: a contents row is a descriptor scanned
    // out of the SOURCE, a jump needs an ELEMENT, and the two are married by
    // position. `viewport` proves the descriptors are right and `ribbon` proves
    // the band tracks the reader; neither can see a row that names one heading
    // and lands on another, which is what "the TOC takes me to the wrong
    // heading" was.
    ["toc-binding   ", ["node", ["tools/toc-binding-check.mjs"], ROOT]],
    ["pdf-document  ", ["node", ["tools/pdf-preview-check.mjs"], ROOT]],
    // A line of Hindi from a Recall export: every word of the text layer where
    // the page paints it, the words in typed order, a double-click selecting
    // the word under it, and a highlight made over the old, drifting layer
    // moved back onto its words (src/core/pdfjs-patches.js, pdf-view.js).
    ["pdf-text-place", ["node", ["tools/pdf-text-place-check.mjs"], ROOT]],
    // A web page saved as ONE very tall PDF page: what is on screen must stay
    // sharp WHILE the reader scrolls (bands for tall pages), not a beat after
    // they stop — at 1x, on a 2x screen, and on a phone with its CPU slowed.
    ["pdf-tall      ", ["node", ["tools/pdf-tall-page-check.mjs"], ROOT]],
    ["pdf-tall-2x   ", ["node", ["tools/pdf-tall-page-check.mjs", "--dpr=2"], ROOT]],
    ["pdf-tall-phone", ["node", ["tools/pdf-tall-page-check.mjs", "--phone"], ROOT]],
    // ...and painted through a page-sized tiling pattern, as Chrome prints a
    // page's CSS mask: read in bands it must not grow "page breaks" the PDF
    // does not have (src/core/pdfjs-patches.js). pdf.js loaded the app's way.
    ["pdf-pattern   ", ["node", ["tools/pdf-pattern-band-check.mjs"], ROOT]],
    ["pdf-pattern-2x", ["node", ["tools/pdf-pattern-band-check.mjs", "--dpr=2"], ROOT]],
    // A photograph on a dark page keeps its own colours while the page, its
    // words and a line drawing beside it go dark — Black, Dim and back to
    // White, for kept pictures, the worker's canvases and the main thread.
    ["pdf-image-keep", ["node", ["tools/pdf-image-keep-check.mjs"], ROOT]],
    // Annotations on a PDF: underline, strike, squiggle and box in any colour,
    // the Shapes tool's lines, arrows, boxes, callouts, text and sticky notes,
    // and the file saved with them as real PDF annotations.
    ["annotations   ", ["node", ["tools/annotations-check.mjs"], ROOT]],
    // A Canvas drawn like draw.io: blocks in a diagram's shapes, the top edge
    // and Shift-corners, To front / To back, one ↶ for an edit that made a
    // block and a line together, connectors that follow what they join,
    // several things picked up and lined up at once, and the guides a drag
    // snaps to.
    ["diagram       ", ["node", ["tools/diagram-check.mjs"], ROOT]],
    // The Canvas as a place you put blocks on: a pen press on anything already
    // on the page draws nothing; typed words read on a dark page while typed;
    // the Block button and a tap place a block, open in place; a tap on a
    // picked-up block opens it, words select and the Notes bar styles them;
    // its width stays and its height follows the words.
    ["canvas-blocks ", ["node", ["tools/canvas-blocks-check.mjs"], ROOT]],
    // Cards from the Canvas: Card on the lasso's bar, a picked-up Block's
    // strip and the bar over several picked, and ▣'s box, each a live picture
    // of that spot of the Canvas (`pdfref:…:canvas`) that shows, opens the
    // Canvas, and follows its page when pages are torn out.
    ["canvas-cards  ", ["node", ["tools/canvas-cards-check.mjs"], ROOT]],
    // To the Canvas in the app: a pasted paragraph is a balanced box, not a
    // strip; the Notes' highlights, the Cards (question → arrow → answer) and a
    // PDF's highlights (words, or a region's live picture) go at the end of the
    // Canvas, onto new pages; the picker ticks only what is new; a drag from
    // beside lands where it is let go; the toast's Undo takes a batch back.
    ["canvas-feed-ui", ["node", ["tools/canvas-feed-browser-check.mjs"], ROOT]],
    // The Map of the Notes: drawn beside them, a press jumps into the Notes, a
    // link dragged between two boxes is written into the Notes and Ctrl+Z takes
    // it back, folds and moved boxes are kept on the file, To the Canvas copies it.
    ["notes-map-ui  ", ["node", ["tools/notes-map-browser-check.mjs"], ROOT]],
    // The same Map under the hand: a double-press folds with the Map alone, an
    // edit during a drag is drawn after it, Reset layout can be undone, a branch
    // dragged over the centre changes sides, a long note opens folded and Fit
    // shows the whole of it, a box that grows is laid out again.
    ["notes-map-hand", ["node", ["tools/notes-map-moves-check.mjs", "hand"], ROOT]],
    // ...and does the Map say where in the Notes the reader is, reading and
    // writing, without taking the Map from under their hand; and does Find
    // light, open and bring up every match, and write nothing to the file?
    ["notes-map-read", ["node", ["tools/notes-map-moves-check.mjs", "reading"], ROOT]],
    // Recall Drag to Canvas (recall-canvas-drag/), loaded unpacked: a part of
    // a web page picked with Alt, dragged by its ⠿ grip with real input onto a
    // Canvas page on another origin — Blocks with its pictures stored from the
    // bytes it carried, or with Shift a picture of it; never on Recall itself.
    ["canvas-drag-ext", ["node", ["tools/canvas-drag-extension-check.mjs"], ROOT]],
    // View only (✎ | 👁) on the PDFs and the Canvas, and a pinch that never
    // moves a Block: a second finger calls a finger's drag off and puts the
    // Block or the typed words back; on 👁 nothing is drawn, moved, added,
    // pasted or undone, the pen, Shapes and Insert leave the row, and the row
    // still fits at 360px; a real two-finger pinch on a Block zooms the page.
    ["view-only     ", ["node", ["tools/view-only-check.mjs"], ROOT]],
    // The offline viewer inside every backup, opened as a person opens it:
    // written in the app with the app's own Markdown pipeline, zipped, unzipped
    // on disk and index.html opened from a file:// address with the server
    // stopped — the folders, search, Notes (KaTeX in its own font, highlighted
    // code, a cloze, a highlight's note, a picture out of the zip), Cards and
    // Study, a PDF and its highlights, the Canvas's paper, pen, shapes, Blocks
    // and page numbers, side by side, the address keeping the place, a dark
    // theme, and index.html on its own saying to extract the whole backup.
    ["backup-viewer ", ["node", ["tools/backup-viewer-check.mjs"], ROOT]],
    // ⋯ → Canvas pages → Page setup… in the app: one page set to A5
    // landscape dot grid is laid out at that size while the next is A4, nothing
    // written moves, the setup follows its page through add, duplicate, move
    // and tear-out, a smaller page asks first, every page at once clears the
    // pages' own, the Canvas PDF keeps each size, plain grid again is the very
    // same file, View only hides the row, and a Canvas can start from it.
    ["canvas-setup-ui", ["node", ["tools/canvas-setup-browser-check.mjs"], ROOT]],
    // Pages that grow, in the app: a Block past the foot of a page that grows
    // makes it longer IN PLACE — no reopen, the other pages' canvases kept,
    // the reader not moved — and an undo takes the room back; a Boundless page
    // grows left and up with what is on it staying put on screen; the Canvas
    // PDF has the grown page whole and the Boundless one cut to what is on it,
    // drawn in tiles, unnumbered; and the web page export is one file with its
    // GIF in it byte for byte, that lays itself out on its own.
    ["canvas-extent-ui", ["node", ["tools/canvas-extent-browser-check.mjs"], ROOT]],
    // The Canvas's Pages panel, in the app: "＋ Page │ Page k ⋯" one cluster
    // the pager never covers; ▤ opens a picture of every page beside the
    // Canvas; Ctrl-click picks pages and ⇓ exports only those, numbered within
    // the export; a page dragged to the top takes its Blocks and the cards'
    // pictures of it; Duplicate and Delete act on the pages picked.
    ["canvas-pages-ui", ["node", ["tools/canvas-pages-panel-browser-check.mjs"], ROOT]],
    // A picture is stored once (src/images/media-reuse.js): the same bytes into
    // one file upload once, a GIF too, another file uploads its own, a gone
    // object is not reused, offline they are parked once, a picture copied out
    // of the file goes back at its address, and one on a page counts as used.
    ["media-reuse   ", ["node", ["tools/media-reuse-browser-check.mjs"], ROOT]],
    // Things put on a page where the mouse is: a pasted picture or pasted
    // words, a Block with T or B or a mouse double-click (never a
    // pen's), and a picture copied after ink or Blocks still pasting as one.
    ["page-place    ", ["node", ["tools/page-place-check.mjs"], ROOT]],
    // ⋯ → Page margins… in the app: what was written stays put, the page is
    // wider, a typed box goes in the margin, the file saved with annotations
    // carries the margin and the typed boxes, None and a re-attach both hold.
    ["pdf-margins-ui", ["node", ["tools/pdf-margins-browser-check.mjs"], ROOT]],
    // Markdown → PDF in the app: the sheet, its live preview and page breaks
    // (a click adds one, Undo takes it away), Make PDF, Insert Markdown pages…
    // into the fixture with its highlight moving with its page, Edit markdown…
    // remaking those pages, and the sheet on a phone.
    ["md-pdf-ui     ", ["node", ["tools/md-pdf-browser-check.mjs"], ROOT]],
    // What an export actually puts in the file: every picture inlined (the
    // PDFs never did, and an image added offline resolved nowhere), the look
    // asked for at export time, Word keeping a resized picture's width and a
    // highlight's colour, and a Canvas page printed with its typed blocks.
    ["export-render ", ["node", ["tools/export-render-check.mjs"], ROOT]],
    // The links inside a PDF, followed by a real press, and the reader's own
    // contents: a bookmark from a page's right-click menu, a heading dragged
    // into another, kept across a reload and undone by Reset.
    ["pdf-links     ", ["node", ["tools/pdf-links-check.mjs"], ROOT]],
    ["epub-import   ", ["node", ["tools/epub-import-check.mjs"], ROOT]],
    ["offline       ", ["node", ["tools/offline-check.mjs"], ROOT]],
    // Was in tools/ and in nothing's list: it drives the whole EPUB pipeline
    // over a page, and it is the only check that exercises session persistence
    // across a hanging refresh — the "is the login wall in my face or are my
    // decks" question.
    ["session       ", ["node", ["tools/session-persistence-check.mjs"], ROOT]],
    ...(FULL ? [["release-check ", ["node", ["tools/release-check.mjs"], ROOT]]] : [])
  ])
];

// port-sync has two PRE-EXISTING drifts, present since before the restructure
// began and unrelated to it (the clipper's protectInline has not picked up note
// links, and its SANITIZE_CONFIG lags on ADD_ATTR). Failing every run on them
// would train the eye to ignore a red line, so the expected count is pinned
// here: any OTHER drift, or these two being fixed, changes the number and fails.
const PORT_SYNC_EXPECTED_DRIFT = 2;

// Was 2 while the render ran as one synchronous burst — a 2.6MB note blocked
// the main thread for 382ms and showed nothing at all until it finished. The
// render is now streamed in batches with a frame between them (first visible
// text at ~170ms instead of ~880ms), so those cases pass and this is 0. It must
// never go up again.
const RENDER_SCALE_EXPECTED_FAILURES = 0;

// ── One case allowed by NAME, on the machines where it fails ─────────────────
//
// selection-check's card case: a mouse drag across a card's question selects
// nothing — on the CI runner, and nowhere it could be reproduced (Chrome 153 and
// 155, field trials on and off, a starved CPU all pass). It used to be pinned as
// "exactly 1 selection failure", which was wrong the other way: every machine
// where the case passes failed the suite. Two real causes behind it are fixed
// (5a82ced, the card swipe taking a drag across the words; f1f5934, a deferred
// question refit landing mid-drag). What the runner still shows, in the trace
// the case prints when it fails: every move reaches the card, nothing cancels
// or redraws, and the selection stays a caret that follows the mouse.
//
// So a failure of THIS case is reported and let through, a pass is a pass, and
// a failure of any other selection case fails as it always did.
const SELECTION_KNOWN_ON_SOME_MACHINES = ["a card answer selects without pulling in the button row"];

// A check that cannot run is not a check that passed. This is pinned at zero
// for the same reason PORT_SYNC_EXPECTED_DRIFT is pinned at two: a number
// somebody has to change deliberately, in a diff a reviewer can see, rather
// than a silence nobody notices. If a check has to be skipped on some machine,
// that is an argument for rewriting it so it cannot skip — which is what
// tools/browser.mjs was written for, and what the pure-Node checks in the list
// above already do.
const SKIP_BUDGET = 0;

// No check in this file has any business taking eight minutes. Two of them
// carry their own watchdogs (pdf-preview, epub-import) precisely because this
// did not exist: spawnSync with no timeout does not fail on a hung check, it
// STOPS THE SUITE, with the cursor sitting under a line that has not printed
// its verdict yet and no indication of which check is holding it.
const DEFAULT_TIMEOUT_MS = 8 * 60 * 1000;
const TIMEOUT_MS = {
  // The two that drive a real browser through a real PDF, and the release cycle
  // that installs two service workers, are given longer — they are slow on
  // purpose, and a deadline tuned for the others would abort a passing run.
  "pdf-document": 12 * 60 * 1000,
  "handwriting": 12 * 60 * 1000,
  "release-check": 12 * 60 * 1000,
  "touch-select": 12 * 60 * 1000,
  "interaction": 12 * 60 * 1000,
  // Times whole sections of a note at a set speed on three screens, and a
  // note read end to end for its time left: slow on purpose.
  "teleprompter": 16 * 60 * 1000,
  // The same for a PDF: whole pages at a set speed, and one run to its end.
  "pdf-teleprompt": 12 * 60 * 1000
};

// ── Reading a check's result line ────────────────────────────────────────────
//
// The dialects that already existed in this repo, unified. Two shapes:
//
//   "<n> checks · <m> failed"        backup, document-sync, ink, merged-notes,
//                                    sync-reconcile, text-sanitize
//   "<n> cases · … · <m> failed"     incremental, viewport, image-controls,
//                                    toc-binding, render-scale
//   "… <m> problem(s)"               module-symbols, precache, split-parity
//
// The count of ASSERTIONS is what makes this more than an exit code: it is the
// number that goes to zero when a check dies half way through, and the number
// that stays zero when a check decides it has nothing to run.
const TALLY_PATTERNS = [
  // The canonical form, for checks written from here on.
  /^\s*CHECK:\s*(?<total>\d+)\s+(?:checks?|cases?|assertions?)\b[^\n]*?·\s*(?<failed>\d+)\s+failed/im,
  // The dialects already in use, which there is no value in retyping:
  //   "184 paged cases · 0 failed"      one adjective before the noun
  //   "150 probes · 0 differ · 0 threw" a different word for a failure
  //   "26 interaction cases · 0 failed"
  /(?<total>\d+)\s+(?:[a-z-]+\s+)?(?:checks?|cases?|assertions?|probes?|scenarios?|invariants?)\b[^\n]*?·\s*(?<failed>\d+)\s+(?:failed|differ|violated)/i,
  // "N baseline symbols · … · M problem(s)" and "N modules · … · M problem(s)"
  /(?<total>\d+)\s+(?:[a-z-]+\s+)?(?:symbols?|modules?)\b[^\n]*?·\s*(?<failed>\d+)\s+problem\(s\)/i
];

// Read the tally out of the tail of the output. The tail, not the whole of it:
// several checks print per-case lines that contain the word "failed", and the
// answer wanted here is the summary the check chose to end on.
function readTally(out) {
  const lines = out.split("\n").filter((l) => l.trim());
  const tail = lines.slice(-6).join("\n");
  for (const re of TALLY_PATTERNS) {
    const m = tail.match(re);
    if (m) return { total: Number(m.groups.total), failed: Number(m.groups.failed) };
  }
  return null;
}

const ONLY = (() => {
  const i = process.argv.indexOf("--only");
  return i !== -1 ? process.argv[i + 1] : null;
})();

// --part k/n: the checks dealt round n hands, and this is hand k. Dealt rather than cut in
// runs because the slow ones stand together in the list. Every check is in exactly one.
const PART = (() => {
  const i = process.argv.indexOf("--part");
  if (i === -1) return null;
  const [, k, n] = (/^(\d+)\/(\d+)$/.exec(process.argv[i + 1] || "") || []).map(Number);
  if (!(k >= 1 && k <= n)) {
    console.error(`--part takes which of how many, as in 2/4. Got '${process.argv[i + 1] ?? ""}'.`);
    process.exit(2);
  }
  return { k, n };
})();

const selected = ONLY ? checks.filter(([label]) => label.trim() === ONLY)
  : PART ? checks.filter((_, i) => i % PART.n === PART.k - 1)
  : checks;

if (process.argv.includes("--list")) {
  for (const [label] of selected) console.log(label.trim());
  process.exit(0);
}

if (ONLY && !selected.length) {
  console.error(`No check named '${ONLY}'. Run with --list to see the names.`);
  process.exit(2);
}

let failed = 0;
let skipped = 0;
const ledger = [];

for (const [label, [cmd, args, cwd]] of selected) {
  const name = label.trim();
  const timeout = TIMEOUT_MS[name] || DEFAULT_TIMEOUT_MS;
  const r = spawnSync(cmd, args, {
    cwd,
    encoding: "utf8",
    timeout,
    killSignal: "SIGKILL",
    maxBuffer: 256 * 1024 * 1024
  });
  const out = (r.stdout || "") + (r.stderr || "");
  // The tally is read from stdout first. stderr is appended after it, so a few
  // lines of noise there (an `npm notice` from a cold download cache, a
  // warning) used to push a real tally out of the tail readTally looks at,
  // and a passing check was reported as having no result line.
  const tally = readTally(r.stdout || "") || readTally(out);

  let state = "ok";
  let note = out.trim().split("\n").filter(Boolean).pop() || "";

  if (r.error && r.error.code === "ETIMEDOUT") {
    // Previously this was the suite stopping dead. Now it is one red line with
    // a name on it.
    state = "FAIL";
    note = `no verdict after ${Math.round(timeout / 1000)}s — killed (a hang, not a failure)`;
  } else if (name === "port-sync") {
    // port-sync exits 1 by design whenever anything has drifted, so its verdict
    // is the NUMBER rather than the code. Keeping the -1 fallback matters: if
    // the tool vanishes or crashes the regex misses, the drift reads -1, and
    // this fails. That is the one place a disappearing check was ever caught.
    const drift = Number(out.match(/(\d+) drifted/)?.[1] ?? -1);
    state = drift === PORT_SYNC_EXPECTED_DRIFT ? "ok" : "FAIL";
    note = state === "ok"
      ? `(${drift} known pre-existing drift)`
      : `expected ${PORT_SYNC_EXPECTED_DRIFT} drifted, got ${drift}`;
  } else if (name === "render-scale") {
    const failedCases = Number(out.match(/·\s*(\d+) failed/)?.[1] ?? -1);
    state = failedCases === RENDER_SCALE_EXPECTED_FAILURES ? "ok" : "FAIL";
    note = state === "ok"
      ? `${out.trim().split("\n").filter(Boolean).pop()}${failedCases ? ` (${failedCases} known)` : ""}`
      : `expected ${RENDER_SCALE_EXPECTED_FAILURES} known failure(s), got ${failedCases}`;
  } else if (name === "selection" && tally && tally.failed > 0) {
    const failing = [...out.matchAll(/^\s*FAIL\s+(.+?)(?: — |$)/gm)].map((m) => m[1].trim());
    const unknown = failing.filter((caseName) => !SELECTION_KNOWN_ON_SOME_MACHINES.includes(caseName));
    if (failing.length === tally.failed && !unknown.length) {
      note = `${note} (${failing.length} known on some machines: ${failing.join("; ")} — see SELECTION_KNOWN_ON_SOME_MACHINES)`;
    } else {
      state = "FAIL";
    }
  } else if (!tally) {
    // The heart of it. No tally means the check did not get far enough to count
    // anything — it skipped, it threw, or it was written without a result line.
    // All three used to read as ok; none of them is.
    const looksLikeSkip = /\bskipp?(?:ing|ed)\b/i.test(out.split("\n").slice(-4).join("\n"));
    state = looksLikeSkip ? "SKIP" : "FAIL";
    if (!looksLikeSkip) note = `no result line — ${note || "(no output)"}`;
  } else if (tally.failed > 0) {
    state = "FAIL";
  } else if (tally.total === 0) {
    state = "FAIL";
    note = `ran, asserted nothing — ${note}`;
  } else if (r.status !== 0) {
    // A clean tally and a non-zero exit disagree; trust the exit code and say so.
    state = "FAIL";
    note = `exit ${r.status} despite a clean tally — ${note}`;
  }

  console.log(`  ${state === "ok" ? " ok " : state === "SKIP" ? "SKIP" : "FAIL"}  ${label}  ${note}`);
  if (state === "FAIL") {
    failed += 1;
    console.log(out.split("\n").map((l) => `        ${l}`).join("\n"));
  }
  if (state === "SKIP") {
    skipped += 1;
    ledger.push(`${name}: ${note}`);
  }
}

if (skipped) {
  console.log(`\n${skipped} check(s) SKIPPED — they ran nothing and asserted nothing:`);
  for (const line of ledger) console.log(`  ${line}`);
}

const overBudget = skipped > SKIP_BUDGET;
if (failed || overBudget) {
  const parts = [];
  if (failed) parts.push(`${failed} check(s) failed`);
  if (overBudget) parts.push(`${skipped} skipped (budget ${SKIP_BUDGET})`);
  console.log(`\n${parts.join(", ")}.`);
} else {
  console.log("\nAll checks passed.");
}
process.exit(failed || overBudget ? 1 : 0);
