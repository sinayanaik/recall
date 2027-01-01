// Does a PDF deck actually work — read, highlighted, and reloaded?
//
//   node tools/pdf-preview-check.mjs
//   node tools/pdf-preview-check.mjs some-real-paper.pdf   # ...against your own
//   node tools/pdf-preview-check.mjs --shot=document.png
//
// Modelled on tools/epub-preview-check.mjs in intent — run the app's OWN import
// and reading code in a real browser rather than reimplementing any of it — and
// on tools/notes-menu-check.mjs in mechanism, because it speaks CDP directly
// (tools/cdp.mjs) instead of skipping itself wherever puppeteer is not
// installed. A check that skips is a check that never catches anything.
//
// Five things are asserted, and each one is a failure this feature can have
// that nothing else in tools/ would notice:
//
//   1. the import produces ONE deck, with meta.pdf and a page count;
//   2. every page renders a text layer with items in it. A page that renders
//      ZERO text items is the signal for a scanned PDF with no text layer —
//      readable, but with no selection, no highlights and no make-card. It is
//      reported loudly rather than passing quietly, because everything else
//      about such a document looks fine;
//   3. the file's OWN highlights (a Zotero-shaped annotation with a comment)
//      arrive as records, with the comment landing in the note's "## Highlight
//      Notes" section — the one place where the reuse of the markdown machinery
//      either holds or silently does not;
//   4. a selection over a known range on page 3 becomes a highlight with the
//      expected { page, item, ch } and real quads;
//   5. ...and after the deck is dropped from memory and re-read from IndexedDB,
//      the SAME quads repaint. That last step is the whole anchoring design
//      under test: coordinates that only work in the session that made them
//      would pass every other assertion here.

import { spawn } from "node:child_process";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findChrome, launchChrome, connect, openPage, emulatePhone } from "./cdp.mjs";
import { PDFJS_VERSION, pdfjsSources, servePdfjsFromDisk } from "./pdfjs-source.mjs";
import { PDFLIB_VERSION, pdflibSource } from "./pdflib-source.mjs";
import { HTMLTOIMAGE_VERSION, htmlToImageSource } from "./htmltoimage-source.mjs";
import { FONT_SIZE, OVERPRINT_STAMPS, OVERPRINT_TEXT, PAGE_HEIGHT, PAGE_WIDTH, SCAN_MEASURE, SPLIT_WORD_TEXT, buildFixturePdf, fixtureLineOrigin, scannedInkY, scannedPaperY } from "./pdf-fixture.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const SHOT = (args.find((a) => a.startsWith("--shot=")) || "").slice(7)
  || (args.includes("--shot") ? "pdf-document.png" : "");
const OWN_PDF = args.find((a) => a.endsWith(".pdf"));
// --shot-menu opens the ⇓ export menu before the shot is taken.
const SHOT_MENU = args.includes("--shot-menu");
// --shot-pages takes the shot on a PHONE with the printed notes turned on: the
// two things that only meet there are a page fitted edge to edge and the sheet
// of notes under it, and neither is visible in the desktop shot above.
const SHOT_PAGES = args.includes("--shot-pages");
// --shot-notes takes it on the Highlights tab instead, which is where a paper's
// notes are written (src/panels/highlights-editor.js).
const SHOT_NOTES = args.includes("--shot-notes");
// --shot-toc opens the contents drawer, on its Highlights half. That drawer was
// unreachable for its whole life (a missing .is-open class and a --toc-width
// that did not resolve outside .notes-stage), and every assertion about it
// passed the entire time, because they all read its DOM. A picture of it is the
// cheapest guard against the next thing that only fails on the glass.
const SHOT_TOC = args.includes("--shot-toc");
// ...and --shot-toc=contents for the other half.
const SHOT_TOC_SECTION = args.includes("--shot-toc-contents") ? "contents" : "highlights";

// ── pdf.js, locally ─────────────────────────────────────────────────────────
//
// Every id the markup authors inside .document-head, straight out of
// index.html. src/notes/notes-head-overflow.js moves these into #viewModeRow at
// boot and the box they start in is display:none, so an id the lift's list
// forgets is a control that is in the document and cannot be reached — which is
// what happened to the pen. Reading the markup keeps this an independent
// statement rather than a restatement of the list under test.
// The ids authored inside .document-head.
//
// There was briefly a second head for the notebook's controls, lifted into the
// same row. It is gone, and the reason is a case further down: the row is a
// nowrap line with a budget, and five more controls in it clipped the tab labels
// mid-word. The notebook's controls live over the page now — in the pen's rail
// and in the ⋯ menu — so there is one head again.
function documentHeadControlIds() {
  const html = readFileSync(path.join(ROOT, "index.html"), "utf8");
  const open = html.indexOf('<div class="document-head"');
  if (open < 0) return [];
  // The control row is a flat run of buttons and one menu; it ends at the
  // scroller that follows it, which is the next sibling in the stage.
  const end = html.indexOf('<div class="document-scroll"', open);
  const block = html.slice(open, end < 0 ? html.length : end);
  return [...block.matchAll(/\sid="([A-Za-z0-9_-]+)"/g)]
    .map((m) => m[1])
    .filter((id) => id !== "documentHead");
}

function serveOn(dir) {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [path.join(ROOT, "tools/static-server.mjs"), dir, "0"],
      { stdio: ["ignore", "pipe", "ignore"] });
    let buf = "";
    proc.stdout.on("data", (chunk) => {
      buf += chunk;
      const nl = buf.indexOf("\n");
      if (nl === -1) return;
      resolve({ proc, base: `http://127.0.0.1:${buf.slice(0, nl).trim()}` });
    });
    const deadline = setTimeout(() => reject(new Error("static server did not start")), 10000);
    proc.stdout.on("data", () => clearTimeout(deadline));
    proc.on("error", (error) => { clearTimeout(deadline); reject(error); });
  });
}

// The app exposes no global API, so the modules the check drives are imported
// and flattened into one object — the same approach as notes-menu-check's
// API_SRC and mobile-menu-check's.
const API_SRC = `async () => {
  const paths = [
    "/src/documents/pdf-view.js?v=__BUILD__",
    // The page renderer and App Info's readout, for section 14.
    "/src/documents/pdf-render-worker.js?v=__BUILD__",
    "/src/documents/pdf-timing.js?v=__BUILD__",
    "/src/documents/pdf-selection.js?v=__BUILD__",
    "/src/documents/pdf-highlights.js?v=__BUILD__",
    "/src/documents/pdf-outline.js?v=__BUILD__",
    "/src/documents/pdf-store.js?v=__BUILD__",
    "/src/import/pdf.js?v=__BUILD__",
    "/src/format/highlight-notes.js?v=__BUILD__",
    "/src/format/notes-fence.js?v=__BUILD__",
    // The legacy-section upgrader, which this file calls as api.fenceLegacySection
    // and had never imported — so every check from "a legacy ## Highlight Notes
    // section is fenced on read" onward died on a TypeError, taking the last
    // third of this file with it. It lives in highlight-notes-merge.js, and is
    // listed AFTER highlight-notes.js deliberately: the flatten below keeps the
    // first module to export a name, and the two share several.
    "/src/format/highlight-notes-merge.js?v=__BUILD__",
    "/src/documents/pdf-export.js?v=__BUILD__",
    "/src/export/run.js?v=__BUILD__",
    "/src/export/pdf.js?v=__BUILD__",
    "/src/export/notes-body.js?v=__BUILD__",
    "/src/panels/highlights-panel.js?v=__BUILD__",
    "/src/notes/highlight-note-editor.js?v=__BUILD__",
    "/src/library/local-library.js?v=__BUILD__",
    "/src/storage/deck-store.js?v=__BUILD__",
    "/src/documents/pdf-region.js?v=__BUILD__",
    "/src/documents/pdf-page-notes.js?v=__BUILD__",
    "/src/panels/highlights-editor.js?v=__BUILD__",
    "/src/panels/drawer-highlights.js?v=__BUILD__",
    "/src/panels/highlight-cycle.js?v=__BUILD__",
    "/src/panels/highlight-index.js?v=__BUILD__",
    "/src/documents/pdf-region-embed.js?v=__BUILD__",
    "/src/documents/pdf-switcher.js?v=__BUILD__",
    "/src/documents/pdf-multi-actions.js?v=__BUILD__",
    "/src/documents/pdf-multi.js?v=__BUILD__",
    "/src/notes/notes-edit-split.js?v=__BUILD__",
    "/src/notes/notes-view.js?v=__BUILD__",
    "/src/ui/view-mode.js?v=__BUILD__",
    "/src/ui/deck-header.js?v=__BUILD__",
    "/src/ui/chrome.js?v=__BUILD__",
    "/src/ui/reading-rail.js?v=__BUILD__",
    "/src/notes/bookmark.js?v=__BUILD__",
    "/src/ui/boot-screens.js?v=__BUILD__",
    "/src/cloud/supabase-client.js?v=__BUILD__",
    "/src/core/state.js?v=__BUILD__",
    // applyPillHighlight — what a colour pressed on the selection pill runs.
    "/src/format/selection-tools.js?v=__BUILD__",
    // Last, so nothing here can shadow a name one of the modules above owns —
    // the flatten keeps the FIRST module to export a key.
    "/src/notes/touch-selection.js?v=__BUILD__",
    "/src/boot.js?v=__BUILD__"
  ];
  const mods = await Promise.all(paths.map((p) => import(p)));
  const api = {};
  for (const m of mods) for (const k of Object.keys(m)) if (!(k in api)) api[k] = m[k];
  return api;
}`;

const SETUP_SRC = `async (apiSrc) => {
  const api = await (0, eval)(apiSrc)();
  const settle = (ms) => new Promise((r) => setTimeout(r, ms));
  // The reader's timings are off by default; everything here reads them.
  api.setPdfDiagnostics?.(true);
  window.__recall = { api, settle };
  // Signed in, but with a client that refuses every network call. The import
  // has to reach the "could not upload, kept it on this device" branch, which
  // is both the offline story and the branch a check can actually run.
  api.setSupabaseClient({
    auth: {
      getSession: async () => ({ data: { session: { user: { id: "u1", email: "you@example.com" }, access_token: "t" } }, error: null }),
      getUser: async () => ({ data: { user: { id: "u1" } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => ({ error: null })
    },
    from: () => { throw new Error("pdf-preview-check does not touch the network"); },
    storage: { from: () => ({
      upload: async () => ({ error: { message: "offline in this check" } }),
      remove: async () => ({ error: null }),
      list: async () => ({ data: [], error: null }),
      createSignedUrls: async () => ({ data: [], error: null }),
      getPublicUrl: (p) => ({ data: { publicUrl: "https://example.supabase.co/storage/v1/object/public/images/" + p } })
    }) }
  });
  // The app's own boot has to land first — see the same wait in
  // notes-menu-check for what happens when it does not.
  for (let i = 0; i < 80 && document.getElementById("setupOverlay")?.hidden !== false; i += 1) await settle(50);
  api.setSignedIn(true);
  api.showAuthenticatedUI();
  api.initAppForUser();
  await settle(600);
  return true;
}`;

// ── A hard ceiling on the whole run ─────────────────────────────────────────
//
// tools/check.mjs runs every check through spawnSync and reads its output when
// it exits, so a check that hangs does not fail the suite — it stops it, with
// nothing on screen to say which one. This one drives a real browser through a
// real PDF, which is more moving parts than most, so it is given an explicit
// deadline and turns a hang into an ordinary failure with a name on it.
export const WATCHDOG_MS = 8 * 60 * 1000;

const chrome = findChrome();
if (!chrome) { console.log("pdf-preview-check: no Chrome on this machine — skipping."); process.exit(0); }

let sources;
try {
  sources = pdfjsSources();
} catch (error) {
  console.log(`pdf-preview-check: could not obtain pdf.js ${PDFJS_VERSION} (${error?.message || error}) — skipping.`);
  process.exit(0);
}

// pdf-lib is needed only for "Save as PDF" on a region. Without it those cases
// say so and the rest of the check still runs.
let pdflib = null;
try {
  pdflib = pdflibSource();
} catch (error) {
  console.log(`pdf-preview-check: could not obtain pdf-lib ${PDFLIB_VERSION} (${error?.message || error}) — region-PDF cases will be skipped.`);
}

// html-to-image draws a typed block inside a region as pixels. Without it the
// block-in-a-picture cases say so and everything else still runs.
let htmlToImage = null;
try {
  htmlToImage = htmlToImageSource();
} catch (error) {
  console.log(`pdf-preview-check: could not obtain html-to-image ${HTMLTOIMAGE_VERSION} (${error?.message || error}) — block-picture cases will be skipped.`);
}

const fixture = OWN_PDF
  ? { bytes: new Uint8Array(readFileSync(OWN_PDF)), pages: null, linesPerPage: null, title: path.basename(OWN_PDF), annotation: null }
  : buildFixturePdf();

const server = await serveOn(ROOT);
const launched = await launchChrome(chrome);
const client = await connect(launched.wsUrl);
const page = await openPage(client);

// Armed only once there is something to tear down. Everything it kills is
// killed again by the finally below on the normal path; doing it here as well
// is what makes the deadline reliable rather than advisory.
const watchdog = setTimeout(() => {
  console.log(`  FAIL  the check itself: gave up after ${WATCHDOG_MS / 1000}s`);
  try { client.close(); } catch (_) { /* already gone */ }
  try { launched.proc.kill("SIGKILL"); } catch (_) { /* already gone */ }
  try { server.proc.kill("SIGKILL"); } catch (_) { /* already gone */ }
  process.exit(1);
}, WATCHDOG_MS);

const failures = [];
const notes = [];
// Every assertion reached, for the tally at the end. See tools/check.mjs.
let ran = 0;
function check(label, ok, detail = "") {
  ran += 1;
  if (ok) console.log(`  ok    ${label}${detail ? `  ${detail}` : ""}`);
  else {
    console.log(`  FAIL  ${label}${detail ? `  ${detail}` : ""}`);
    failures.push(label);
  }
}

try {
  await page.call("Emulation.setDeviceMetricsOverride", {
    width: 1280, height: 900, deviceScaleFactor: 1, mobile: false
  });

  // pdf.js, before the app's own scripts run — so ensurePdfJs finds it already
  // on window and sets no workerSrc of its own. The worker is a blob of the
  // same local source, which is what ensurePdfJs would have built from the CDN
  // copy; without it pdf.js falls back to a main-thread fake worker whose own
  // source resolution has nothing to resolve against here.
  await page.call("Page.addScriptToEvaluateOnNewDocument", {
    source: `${sources.main}
;(function () {
  try {
    var blob = new Blob([${JSON.stringify(sources.worker)}], { type: "text/javascript" });
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(blob);
  } catch (e) { console.warn("check: could not install the pdf.js worker", e); }
})();`
  });

  // ...and the same source for the CDN URLs, which the PDF page renderer
  // fetches to hand to its worker (src/documents/pdf-render-worker.js). The
  // pages in this check are drawn there, as they are in the app.
  await servePdfjsFromDisk(client, page, sources);

  if (pdflib) await page.call("Page.addScriptToEvaluateOnNewDocument", { source: pdflib });
  if (htmlToImage) await page.call("Page.addScriptToEvaluateOnNewDocument", { source: htmlToImage });

  await page.goto(`${server.base}/index.html`);
  await page.evaluate(SETUP_SRC, API_SRC);

  // ── 1. Import ────────────────────────────────────────────────────────────
  const imported = await page.evaluate(`async (bytes, name) => {
    const { api, settle } = window.__recall;
    const file = new File([new Uint8Array(bytes)], name, { type: "application/pdf" });
    await api.importPdfFile(file, null);
    await settle(400);
    const index = api.readLocalDeckIndex();
    const entry = index.find((m) => m.title && m.title !== "Untitled file") || index[0];
    if (!entry) return { error: "no deck was created" };
    await api.loadDeckFromLibrary(entry.id);
    await settle(400);
    return {
      decks: index.length,
      title: api.state.deckTitle,
      pdf: api.state.meta?.pdf || null,
      highlights: (api.state.meta?.pdfHighlights || []).length,
      notes: api.state.notes || "",
      viewMode: api.state.viewMode
    };
  }`, Array.from(fixture.bytes), OWN_PDF ? path.basename(OWN_PDF) : "fixture.pdf");

  if (imported.error) throw new Error(imported.error);
  check("import creates one deck", imported.decks === 1, `${imported.decks} deck(s) · “${imported.title}”`);
  check("the deck carries meta.pdf", Boolean(imported.pdf), imported.pdf ? `${imported.pdf.pages} page(s), sha256 ${String(imported.pdf.sha256).slice(0, 12)}…` : "no meta.pdf");
  check("the deck opens on its PDF tab", imported.viewMode === "document", `viewMode = ${imported.viewMode}`);
  if (fixture.pages) {
    check("the page count is read from the file", imported.pdf?.pages === fixture.pages, `${imported.pdf?.pages} vs ${fixture.pages}`);
    check("the title comes from the PDF's own metadata", imported.title === fixture.title, `“${imported.title}”`);
  }

  // ── 3. The file's own highlights ─────────────────────────────────────────
  if (fixture.annotation) {
    check("an existing PDF highlight is imported", imported.highlights === 1, `${imported.highlights} record(s)`);
    // The fence, not the "## Highlight Notes" heading this used to assert. The
    // heading is what an EXPORT emits now (src/export/notes-body.js); what is
    // STORED is a block of HTML comments, because a heading is not a boundary —
    // a paper whose own text contains those words was indistinguishable from
    // the app's section — and because a heading renders, which is why the
    // rendered view had to hunt one down and hide it again.
    check(
      "its comment lands in the note's highlight-notes block",
      imported.notes.includes("<!--recall:highlight-notes-->")
        && imported.notes.includes("<!--/recall:highlight-notes-->")
        && imported.notes.includes(fixture.annotation.comment),
      imported.notes.includes(fixture.annotation.comment) ? "" : JSON.stringify(imported.notes.slice(0, 120))
    );
    check(
      "...and nothing else, on a paper whose reader has written nothing",
      imported.notes.trimStart().startsWith("<!--recall:highlight-notes-->"),
      JSON.stringify(imported.notes.slice(0, 60))
    );
  }

  // ── 2. Rendering, and the text layer ─────────────────────────────────────
  const rendered = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.setViewMode("document");
    await settle(200);
    await api.openDocumentView({ force: true });
    // Give the observer-driven renders a moment to land, then walk every page
    // by scrolling to it — the whole point of the virtualized view is that they
    // are NOT all rendered at once, so they have to be visited.
    await settle(600);
    const out = [];
    const count = api.currentPdfPageCount();
    for (let p = 1; p <= count; p++) {
      api.scrollToDocumentPage(p, 0, { smooth: false });
      // Awaited, not slept at: the view renders on an IntersectionObserver's
      // own schedule, so a fixed wait is a race that reports a slow page as an
      // image-only one.
      await api.whenDocumentPageReady(p);
      const el = document.querySelector('.pdf-page[data-page-number="' + p + '"]');
      out.push({
        page: p,
        canvas: Boolean(el?.querySelector(".pdf-canvas")),
        items: el?.querySelectorAll(".pdf-text-layer span[data-item-index]").length || 0
      });
    }
    api.scrollToDocumentPage(1, 0, { smooth: false });
    await settle(200);
    return { count, pages: out, outline: api.documentOutlineEntries().map((e) => ({ title: e.title, page: e.page })) };
  }`);

  check("every page renders a canvas", rendered.pages.every((p) => p.canvas),
    `${rendered.pages.filter((p) => p.canvas).length}/${rendered.count}`);

  const textless = rendered.pages.filter((p) => p.items === 0);
  check("every page renders a text layer with items in it", textless.length === 0,
    rendered.pages.map((p) => `p${p.page}:${p.items}`).join(" "));
  if (textless.length) {
    notes.push(
      `${textless.length} page(s) rendered ZERO text items (${textless.map((p) => p.page).join(", ")}). `
      + "That is a scanned PDF with no text layer: it will read fine, but it has no text selection, "
      + "no text on a highlight record and no make-card-from-text. Nothing here is broken — but nothing "
      + "in stage 4 applies to those pages either."
    );
  }
  if (fixture.linesPerPage) {
    check("the text item count matches the fixture",
      rendered.pages.every((p) => p.items === fixture.linesPerPage),
      `expected ${fixture.linesPerPage} per page`);
    check("the outline resolves every entry to its page",
      rendered.outline.length === fixture.pages && rendered.outline.every((e, i) => e.page === i + 1),
      rendered.outline.map((e) => `${e.title}→${e.page}`).join(" "));
  }

  // ── 2a. Can you reach the controls this surface has? ────────────────────
  //
  // The question this asks is deliberately not "is the pen button there". It is
  // "did EVERY control authored in .document-head reach the row it is moved
  // into, and does it have a box on screen" — because the fault this was written
  // for was the list and not the button.
  //
  // .document-head is `display: none` (styles/37-document-chrome.css), because
  // liftNotesControlsIntoRow empties it at boot into #viewModeRow. The list it
  // moves is a hand-written array of selectors in src/notes/notes-head-
  // overflow.js, and #documentInkBtn was simply not in it. So the ✎ existed, had
  // a handler, had a tooltip, and could not be seen or pressed by anyone — and
  // since it is the only thing that opens the pen's rail, that meant no colour,
  // no nib, no eraser, no lasso and no undo on this surface at all, and no way
  // for a mouse to draw. A stylus still drew, which is exactly why it took a
  // report to notice.
  //
  // Nothing but a check that walks the whole set can catch the next one.
  // Read out of index.html rather than out of the app, and that is the whole
  // point: asking the lift's own selector list which controls exist would make
  // this check pass by construction. The markup is the independent statement of
  // what this row is supposed to carry.
  const authoredIds = documentHeadControlIds();
  check("the markup still authors its controls in .document-head",
    authoredIds.length >= 5, `${authoredIds.length} id(s): ${authoredIds.join(" ")}`);

  const controls = await page.evaluate(`async (authored) => {
    const { settle } = window.__recall;
    await settle(50);
    const seen = authored.map((id) => {
      const node = document.getElementById(id);
      const box = node?.getBoundingClientRect();
      return {
        id,
        inRow: Boolean(node?.closest("#viewModeRow")),
        // A popover is legitimately hidden until it is opened, and the re-attach
        // <input type="file" hidden> is never meant to be seen at all. A BUTTON
        // in this row is meant to be pressed, so a button with no box is the
        // fault being looked for. The PDF switcher is the one button hidden on
        // purpose: it only appears once a deck has a second paper to switch to.
        needsBox: node?.tagName === "BUTTON" && !(id === "documentPdfSwitcher" && node.hidden),
        visible: Boolean(box && box.width > 0 && box.height > 0)
      };
    });
    // ...and then actually use the one that was missing.
    const before = !document.getElementById("documentInkRail").hidden;
    document.getElementById("documentInkBtn").click();
    await settle(50);
    const rail = document.getElementById("documentInkRail");
    const railBox = rail.getBoundingClientRect();
    return {
      seen,
      railWasShut: !before,
      railOpen: !rail.hidden && railBox.width > 0 && railBox.height > 0,
      pens: rail.querySelectorAll("[data-ink-pen]").length,
      nibs: rail.querySelectorAll("[data-ink-width]").length,
      eraser: Boolean(rail.querySelector('[data-ink-tool="eraser"]')),
      lasso: Boolean(rail.querySelector('[data-ink-tool="lasso"]')),
      undo: Boolean(rail.querySelector('[data-ink-action="undo"]')),
      clear: Boolean(rail.querySelector('[data-ink-action="clear"]'))
    };
  }`, authoredIds);

  const stranded = controls.seen.filter((c) => !c.inRow);
  check("every control authored in .document-head reaches #viewModeRow",
    stranded.length === 0,
    stranded.length ? `stranded in a display:none box: ${stranded.map((c) => "#" + c.id).join(", ")}`
      : controls.seen.map((c) => "#" + c.id).join(" "));

  const invisible = controls.seen.filter((c) => c.needsBox && !c.visible);
  check("...and has a box on screen once it is there",
    invisible.length === 0,
    invisible.length ? `zero-sized: ${invisible.map((c) => "#" + c.id).join(", ")}` : `${controls.seen.length} control(s)`);

  // ── ...and the same question of the Write tab's own controls ───────────
  //
  // They are not in this row any more — they are a group in the pen's rail and
  // rows of ⋯ — but the fault they can have is the same one the pen button had:
  // a control that exists, has a handler and a tooltip, and cannot be seen or
  // pressed. Asked ON that view, because that is the only place they are meant
  // to have a box.
  const writeControls = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.setViewMode("handwriting");
    await settle(300);
    // A deck with no notebook opens the tab to the offer of one; the controls
    // have nothing to act on until it exists.
    document.querySelector("#documentView .pdf-missing-pick")?.click();
    for (let i = 0; i < 80 && !document.querySelector("#documentStage .pdf-page .pdf-canvas"); i += 1) await settle(100);
    await settle(400);
    const boxed = (node) => {
      const box = node?.getBoundingClientRect();
      return Boolean(box && box.width > 0 && box.height > 0);
    };
    // The adders (Block, the block shapes, Picture, Paste picture) are rows
    // of the top row's Insert menu, so Insert is pressed first — the same
    // press a reader makes — and the rows are asked for a box with the menu
    // open. Insert itself has to have one before that.
    const addButton = document.getElementById("documentInsertBtn");
    const addBoxed = boxed(addButton);
    addButton?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    await settle(150);
    const pageGroup = [...document.querySelectorAll("#documentInsertMenu [data-hw-action], #documentInsertMenu #handwritingImageBtn")];
    const pageGroupBoxedNow = pageGroup.filter(boxed).length;
    addButton?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    await settle(100);
    document.getElementById("documentMoreBtn")?.click();
    await settle(200);
    const menuRows = [...document.querySelectorAll('#documentMoreMenu [data-slot="notebook"]')];
    const docRows = [...document.querySelectorAll('#documentMoreMenu [data-slot="doc"]')];
    const result = {
      // The rail is open on arriving, and its page group has real boxes.
      railOpen: boxed(document.getElementById("documentInkRail")),
      pageGroup: pageGroup.length,
      pageGroupBoxed: pageGroupBoxedNow,
      addBoxed,
      // The notebook's rows are the ones on offer; the document's are not.
      menuRows: menuRows.length,
      menuRowsBoxed: menuRows.filter(boxed).length,
      menuActions: menuRows.map((row) => row.dataset.documentAction || (row.classList.contains("md-menu-head") ? "(heading)" : "?")),
      docRowsBoxed: docRows.filter(boxed).length,
      // The paper picker, ▣ (a box round a drawing, to make a card of it), the
      // pen, the contents drawer and ⋯ all mean something on a Canvas.
      darkShown: boxed(document.getElementById("documentDarkBtn")),
      regionShown: boxed(document.getElementById("documentRegionBtn")),
      moreShown: boxed(document.getElementById("documentMoreBtn")),
      inkShown: boxed(document.getElementById("documentInkBtn")),
      tocShown: boxed(document.getElementById("documentTocBtn"))
    };
    document.getElementById("documentMoreBtn")?.click();
    await settle(150);
    api.setViewMode("document");
    await settle(400);
    return result;
  }`);

  check("the pen's rail is up on arriving at the Write tab",
    writeControls.railOpen, `rail has a box=${writeControls.railOpen}`);
  check("...and beside it Insert — a menu whose every row is pressable",
    // Block, the nine block shapes, Picture, Paste picture and Paste blocks.
    // Pages are ⋯'s.
    writeControls.addBoxed && writeControls.pageGroup === 13 && writeControls.pageGroupBoxed === 13,
    `Insert has a box=${writeControls.addBoxed}; ${writeControls.pageGroupBoxed} of ${writeControls.pageGroup} rows with a box once it is open`);
  // Named rather than counted, so a row that comes or goes fails by name: a
  // heading of its own, the Pages panel, five page rows (after this one, at the
  // end, duplicate, up, down), Page setup… (which replaced the three paper
  // rows), pages that grow, page numbers and the tear-out. This was a bare
  // "9", which went stale when the Pages panel and Pages grow rows arrived.
  const expectedNotebookRows = ["(heading)", "hw-pages-panel", "hw-page-after", "hw-page-end",
    "hw-page-duplicate", "hw-page-up", "hw-page-down", "hw-page-setup", "hw-pages-grow",
    "hw-page-numbers", "hw-tear-out"];
  check("the ⋯ menu offers the notebook's rows and not the document's",
    JSON.stringify(writeControls.menuActions) === JSON.stringify(expectedNotebookRows)
      && writeControls.menuRowsBoxed === expectedNotebookRows.length && writeControls.docRowsBoxed === 0,
    `${writeControls.menuRowsBoxed}/${writeControls.menuRows} notebook row(s), ${writeControls.docRowsBoxed} document row(s): ${writeControls.menuActions.join(" ")}`);
  // The paper button came BACK: it was a dark page on/off, hidden here because
  // the pen followed the theme; it is a tone picker now (src/documents/
  // paper-menu.js) and the pen follows the paper. ▣ came back too: a box round
  // a drawing is how a card is made of it (tools/canvas-cards-check.mjs).
  check("...and the paper picker and ▣ are on the Canvas with the pen, the contents and ⋯",
    writeControls.darkShown && writeControls.regionShown
      && writeControls.inkShown && writeControls.tocShown && writeControls.moreShown,
    `paper=${writeControls.darkShown} region=${writeControls.regionShown} `
    + `pen=${writeControls.inkShown} contents=${writeControls.tocShown} more=${writeControls.moreShown}`);

  check("the pen button opens the rail", controls.railWasShut && controls.railOpen,
    controls.railOpen ? "shut, then open" : "the rail did not appear");
  check("...with the colours, the nibs, the eraser and the lasso on it",
    controls.pens >= 5 && controls.nibs >= 4 && controls.eraser && controls.lasso,
    `${controls.pens} pen(s) · ${controls.nibs} nib(s) · eraser ${controls.eraser} · lasso ${controls.lasso}`);
  check("...and undo and clear", controls.undo && controls.clear,
    `undo ${controls.undo} · clear ${controls.clear}`);

  // ── 2b. A relayout landing on a render that is still in flight ───────────
  //
  // Two zooms in one tick, which is not a contrived thing to do: it is a pinch
  // commit with the debounced refit behind it, two taps on +, or — the report
  // this check was written for — a phone's first resize landing while the pages
  // of a freshly opened document are still rasterising.
  //
  // renderPage used to turn away a request that arrived while a render was in
  // flight, and the in-flight render then correctly threw its own canvas away
  // because the scale had moved under it. Nobody was left to start the render
  // at the new scale, and the IntersectionObserver never fired again because
  // the page's intersection had not changed. Every visible page stayed on its
  // stretched stale canvas with no text layer — or, for a document being opened
  // for the first time, on a bare placeholder, which with dark page on is a
  // black rectangle where the paper should be.
  const raced = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.scrollToDocumentPage(1, 0, { smooth: false });
    await api.whenDocumentPageReady(1);
    const pageWidth = () => Math.round(document.querySelector('.pdf-page[data-page-number="1"]')?.getBoundingClientRect().width || 0);
    const before = pageWidth();
    api.zoomDocument(1.25);
    api.zoomDocument(1.25);
    await settle(2500);
    // Page 1 alone, and deliberately: at the zoom these two steps reach, page 2
    // is a long way below the window and relayoutDocument is RIGHT to drop it
    // back to a placeholder. The page the reader is looking at is the whole
    // claim here.
    const pages = [1].map((n) => {
      const el = document.querySelector('.pdf-page[data-page-number="' + n + '"]');
      return {
        page: n,
        canvas: Boolean(el?.querySelector(".pdf-canvas")),
        stale: Boolean(el?.querySelector(".pdf-canvas.is-stale")),
        placeholder: Boolean(el?.querySelector(".pdf-page-label")),
        items: el?.querySelectorAll(".pdf-text-layer span[data-item-index]").length || 0
      };
    });
    return { before, after: pageWidth(), pages };
  }`);

  check("two zooms in one tick still re-render the page",
    raced.pages.every((p) => p.canvas && !p.stale && !p.placeholder),
    raced.pages.map((p) => `p${p.page}:${p.placeholder ? "placeholder" : p.stale ? "stale" : p.canvas ? "fresh" : "empty"}`).join(" "));
  check("...with its text layer rebuilt at the scale it landed on",
    raced.pages.every((p) => p.items > 0),
    raced.pages.map((p) => `p${p.page}:${p.items}`).join(" "));
  check("...and the zoom itself took", raced.after > raced.before,
    `${raced.before}px → ${raced.after}px`);

  await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.fitDocumentToWidth();
    api.scrollToDocumentPage(1, 0, { smooth: false });
    await settle(400);
  }`);

  // ── 4. A selection on page 3 becomes a highlight ─────────────────────────
  const madeOn = Math.min(3, rendered.count);
  const made = await page.evaluate(`async (pageNumber) => {
    const { api, settle } = window.__recall;
    api.scrollToDocumentPage(pageNumber, 0, { smooth: false });
    await api.whenDocumentPageReady(pageNumber);
    const el = document.querySelector('.pdf-page[data-page-number="' + pageNumber + '"]');
    const spans = el?.querySelectorAll(".pdf-text-layer span[data-item-index]");
    if (!spans || spans.length < 3) return { error: "no text layer to select in" };
    // A known range: the whole of the page's SECOND text item. Deliberately not
    // the first — the first is the heading, and an anchor of { item: 0, ch: 0 }
    // would pass even if the item index were never read at all.
    const span = spans[1];
    const range = document.createRange();
    range.setStart(span.firstChild, 0);
    range.setEnd(span.firstChild, span.firstChild.length);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    const capture = api.captureDocumentSelection();
    if (!capture) return { error: "captureDocumentSelection returned null" };
    const record = api.addDocumentHighlight(capture, "green");
    selection.removeAllRanges();
    await settle(250);
    return {
      capture: { anchor: capture.anchor, focus: capture.focus, text: capture.text, quads: capture.quads.length },
      record: record ? { id: record.id, color: record.color, page: record.page, quads: record.quads } : null,
      painted: el.querySelectorAll('.pdf-mark[data-highlight-id="' + (record ? record.id : "") + '"]').length,
      stored: (api.state.meta?.pdfHighlights || []).length
    };
  }`, madeOn);

  if (made.error) throw new Error(made.error);
  check("a selection captures an anchor of { page, item, ch }",
    made.capture.anchor?.page === madeOn && made.capture.anchor?.item === 1 && made.capture.anchor?.ch === 0,
    JSON.stringify(made.capture.anchor));
  check("...and an end offset at the item's last character",
    made.capture.focus?.item === 1 && made.capture.focus?.ch > 10,
    JSON.stringify(made.capture.focus));
  check("...and quads in PDF user space", made.capture.quads > 0 && Array.isArray(made.record?.quads?.[0]?.rect),
    `${made.capture.quads} quad(s) · ${JSON.stringify(made.record?.quads?.[0]?.rect?.map((n) => Math.round(n)))}`);
  check("the highlight is painted on the page", made.painted > 0, `${made.painted} mark div(s)`);
  check("...and stored on the deck", made.stored === (fixture.annotation ? 2 : 1), `${made.stored} record(s)`);

  if (fixture.linesPerPage && made.record?.quads?.[0]) {
    // Compared against where the fixture DREW that line, which is the whole
    // value of a generated fixture: the coordinates are known in advance rather
    // than being whatever the code happened to produce.
    //
    // The left edge and the baseline band are the honest comparison. The right
    // edge is not: the fixture writes text at a start position and Helvetica
    // decides how wide it ends up, so an expected x1 would be asserting a font
    // metric rather than this app's maths.
    const { x0, baseline } = fixtureLineOrigin(1);
    const got = made.record.quads[0].rect;
    const left = Math.abs(got[0] - x0) < 4;
    const band = got[1] > baseline - 6 && got[1] < baseline + 4 && got[3] > baseline && got[3] < baseline + 20;
    check("the quad lands where the fixture drew that line", left && band,
      `got [${got.map((n) => Math.round(n))}] · line starts at x=${x0}, baseline y=${baseline}`);
    check("...and is narrower than the page it sits on",
      got[2] > got[0] && got[2] < 612, `x1 = ${Math.round(got[2])}`);
    // ── Does the band actually ENCLOSE the line? ────────────────────────────
    //
    // The check above allows a band anywhere in a 10pt window around the
    // baseline, which is what let the real bug through: the text layer placed
    // every span from `baseline - 1em` down to the baseline EXACTLY, so a
    // highlight covered the ascenders and left every descender outside it — the
    // band rode high over its own words.
    //
    // The fixture is the oracle here, not the DOM: it DREW this line, so the
    // baseline is known in advance and this cannot be satisfied by two copies of
    // the same mistake agreeing with each other. In PDF user space y runs UP, so
    // rect[1] is the BOTTOM of the band and has to sit below the baseline for a
    // descender to be inside it.
    check("...and encloses the line rather than riding above it",
      got[1] < baseline - 1 && got[3] > baseline + FONT_SIZE * 0.5,
      `band ${Math.round(got[1])}..${Math.round(got[3])} around baseline ${baseline}, ${FONT_SIZE}pt text`);
  }

  // ── 4a. Highlights stored under the old geometry are repaired ────────────
  //
  // Every quad captured before the text layer knew about font ascents is a fifth
  // of an em too high, and fixing the capture cannot reach a highlight somebody
  // already made. repairDocumentHighlightQuads snaps those bands back onto the
  // glyphs as each page paints; this drives it against a record deliberately put
  // back into the old shape.
  if (made.record?.quads?.length) {
    const repaired = await page.evaluate(`async (args) => {
      const { api, settle } = window.__recall;
      const id = args.id;
      const pageNumber = args.page;
      const before = (api.state.meta.pdfHighlights || []).find((r) => r.id === id);
      const lift = (before.quads[0].rect[3] - before.quads[0].rect[1]) * 0.2;
      // A COPY of the real highlight, not the highlight itself: the reload
      // round-trip further down compares the stored quads against the ones the
      // capture produced, and a repair applied to that record would make this
      // check quietly rewrite the evidence another one depends on.
      const staleId = "hn-stale0";
      const stale = {
        ...before,
        id: staleId,
        // The old geometry, exactly: the whole band shifted up by the ascent
        // that used to be missing, and no stamp saying it has been looked at.
        quads: before.quads.map((q) => ({ ...q, rect: [q.rect[0], q.rect[1] + lift, q.rect[2], q.rect[3] + lift] }))
      };
      // ...and no stamp. addDocumentHighlight marks every record it makes as
      // current, so a copy of one is current too — which is the whole thing this
      // case has to undo to have anything to repair.
      delete stale.qv;
      api.state.meta.pdfHighlights = [...(api.state.meta.pdfHighlights || []), stale];
      // A region alongside it, also unstamped: a box dragged round a figure was
      // never measured off the text layer and must not be moved.
      const areaRect = [72, 300, 300, 400];
      api.state.meta.pdfHighlights = [...api.state.meta.pdfHighlights, {
        id: "hn-areat0", color: "blue", page: pageNumber, kind: "area",
        anchor: { page: pageNumber, item: 0, ch: 0 },
        quads: [{ page: pageNumber, rect: areaRect.slice() }], text: "", at: 1
      }];
      const staleAt = (api.state.meta.pdfHighlights || []).find((r) => r.id === staleId).at;
      const ran = api.repairDocumentHighlightQuads(pageNumber);
      await settle(80);
      const after = (api.state.meta.pdfHighlights || []).find((r) => r.id === staleId);
      // Twice, to prove it settles: the stamp is what stops a page repairing the
      // same record on every paint for the rest of the deck's life.
      const again = api.repairDocumentHighlightQuads(pageNumber);
      const settled = (api.state.meta.pdfHighlights || []).find((r) => r.id === staleId);
      const area = (api.state.meta.pdfHighlights || []).find((r) => r.id === "hn-areat0");
      const painted = document.querySelectorAll('.pdf-page[data-page-number="' + pageNumber + '"] .pdf-mark[data-highlight-id="' + staleId + '"]').length;
      return {
        ran, again, lift, painted,
        staleBottom: before.quads[0].rect[1] + lift,
        repairedBottom: after.quads[0].rect[1],
        originalBottom: before.quads[0].rect[1],
        qv: after.qv,
        version: api.QUAD_GEOMETRY_VERSION,
        atHeld: after.at === staleAt,
        settledSame: JSON.stringify(settled.quads) === JSON.stringify(after.quads),
        areaMoved: JSON.stringify(area.quads[0].rect) !== JSON.stringify(areaRect),
        areaStamped: area.qv,
        // Both scratch records go back out again. Everything after this — the
        // reload round-trip, the exports, the panel counts — counts highlights,
        // and two planted ones would fail those checks for the wrong reason.
        left: (api.state.meta.pdfHighlights = (api.state.meta.pdfHighlights || [])
          .filter((r) => r.id !== staleId && r.id !== "hn-areat0")).length
      };
    }`, { id: made.record.id, page: madeOn });

    const tenth = (n) => Math.round(n * 10) / 10;
    check("a quad stored under the old geometry is snapped back onto its line",
      repaired.ran && Math.abs(repaired.repairedBottom - repaired.originalBottom) < 1.5,
      `${tenth(repaired.staleBottom)} → ${tenth(repaired.repairedBottom)} (captured at ${tenth(repaired.originalBottom)}, lifted by ${tenth(repaired.lift)})`);
    check("...and stamped, so the next paint of the page leaves it alone",
      repaired.qv === repaired.version && repaired.again === false && repaired.settledSame,
      `qv=${repaired.qv} secondRun=${repaired.again} unchanged=${repaired.settledSame}`);
    check("...without moving `at`, which would out-rank a real edit made elsewhere",
      repaired.atHeld, String(repaired.atHeld));
    check("...and a region is stamped but never moved",
      repaired.areaStamped === repaired.version && !repaired.areaMoved,
      `qv=${repaired.areaStamped} moved=${repaired.areaMoved}`);
    check("...with the page's marks repainted against the corrected quads",
      repaired.painted > 0, `${repaired.painted} mark div(s)`);
  }

  // ── 4b. A selection that spans more than one text item ───────────────────
  //
  // "I'm seeing garbage value most of the time when I'm highlighting something
  // and then try to write a note for it."
  //
  // Section 4 above selects the whole of ONE text item, which is the one shape
  // of selection this bug cannot show: a highlight's text is range.toString()
  // over the text layer, and Range.toString() concatenates text DATA and ignores
  // elements — so with one bare <span> per item and nothing between them, every
  // selection that crossed an item boundary came back welded together. Two lines
  // of a title page arrived as "DURRANT-WHYTESimultaneous…", and that string is
  // then the highlight's name in the note, the panel, the printed page and every
  // export.
  //
  // The second half is the repair: the words of a highlight already stored that
  // way are read back off the page's own text items through the { item, ch }
  // anchors it stored alongside them, when the page paints.
  const acrossItems = await page.evaluate(`async (pageNumber) => {
    const { api, settle } = window.__recall;
    api.scrollToDocumentPage(pageNumber, 0, { smooth: false });
    await api.whenDocumentPageReady(pageNumber);
    const el = document.querySelector('.pdf-page[data-page-number="' + pageNumber + '"]');
    const spans = Array.from(el.querySelectorAll(".pdf-text-layer span[data-item-index]"));
    if (spans.length < 4) return { error: "not enough text items to span" };
    const range = document.createRange();
    range.setStart(spans[1].firstChild, 0);
    range.setEnd(spans[3].firstChild, spans[3].firstChild.length);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    const capture = api.captureDocumentSelection();
    selection.removeAllRanges();
    if (!capture) return { error: "captureDocumentSelection returned null across items" };
    // What the three items say, and what they used to weld into.
    const parts = [spans[1], spans[2], spans[3]].map((s) => s.textContent);
    const welded = parts.join("");
    const spaced = parts.join(" ");
    const record = api.addDocumentHighlight(capture, "yellow");
    api.setDocumentHighlightNote(record.id, "A note on a passage that runs across three items.");
    await settle(150);
    // Now put the record back the way a build without separators would have
    // stored it, and make the page paint again. Nothing else is touched: the
    // anchors are the ones the capture really produced.
    const list = api.state.meta.pdfHighlights.map((r) => (r.id === record.id ? { ...r, text: welded } : r));
    api.state.meta.pdfHighlights = list;
    api.zoomDocument(1.1);
    await settle(700);
    api.fitDocumentToWidth();
    await settle(500);
    const repaired = (api.state.meta.pdfHighlights || []).find((r) => r.id === record.id);
    const notes = api.state.notes || "";
    const result = {
      captured: capture.text,
      welded,
      spaced,
      repairedText: repaired ? repaired.text : "",
      // The quoted label on the note is regenerated from the record's text, so
      // it has to have moved with it — that label is what the printed notes page
      // and the Highlights panel show.
      labelHasWelded: notes.indexOf(welded) !== -1,
      labelHasSpaced: notes.indexOf(spaced.slice(0, 40)) !== -1,
      noteKept: (api.readHighlightNotes(notes).get(record.id) || "")
    };
    api.removeDocumentHighlight(record.id);
    await settle(200);
    return result;
  }`, madeOn);

  if (acrossItems.error) throw new Error(acrossItems.error);
  check("a selection across three text items keeps the words apart",
    acrossItems.captured === acrossItems.spaced,
    `got "${acrossItems.captured.slice(0, 64)}"`);
  check("...rather than welding them into one string",
    acrossItems.captured !== acrossItems.welded && acrossItems.welded !== acrossItems.spaced,
    `welded would be "${acrossItems.welded.slice(0, 64)}"`);
  check("a highlight already stored welded repairs itself when its page paints",
    acrossItems.repairedText === acrossItems.spaced,
    `now "${acrossItems.repairedText.slice(0, 64)}"`);
  check("...taking the quoted label on its note with it",
    !acrossItems.labelHasWelded && acrossItems.labelHasSpaced);
  check("...and leaving the note itself alone",
    acrossItems.noteKept === "A note on a passage that runs across three items.",
    `"${acrossItems.noteKept}"`);

  // ── 5. Reload from IndexedDB, and repaint ────────────────────────────────
  const reloaded = await page.evaluate(`async (pageNumber, id) => {
    const { api, settle } = window.__recall;
    // A note on this highlight, for the stamp the sync merge decides by. \`at\`
    // dates the highlight and \`noteAt\` dates its note, and they are resolved
    // independently (see mergePdfHighlights) precisely so a recolour on one
    // device cannot out-rank a note written on another — which only works if
    // noteAt is actually written to disk and read back.
    api.setDocumentHighlightNote(id, "Stamped, for the sync merge.");
    const noteAtBefore = (api.state.meta?.pdfHighlights || []).find((r) => r.id === id)?.noteAt || 0;
    // Long enough to cover the 400ms autosave debounce and the async save it
    // starts. The \`api.deckAutosaveTimer\` loop below cannot be relied on for
    // this on its own: \`api\` is a flattened copy of the module namespaces, so
    // that field is the value the binding had when the harness was built and not
    // the live one. The cases before this one only ever waited it out by
    // accident, through the settles their own steps happened to need.
    await settle(900);
    // The autosave is debounced, so the highlight is in memory and not yet on
    // disk. Waited out rather than forced with a direct save: what this case is
    // actually testing is that the ORDINARY path persists a PDF deck, which is
    // exactly the thing that was silently not happening.
    for (let i = 0; i < 60 && api.deckAutosaveTimer; i += 1) await settle(100);
    await settle(300);
    // Genuinely dropped and re-read: the deck is unloaded, the document view is
    // torn down, and everything below comes back off disk.
    api.tearDownDocumentView();
    const index = api.readLocalDeckIndex();
    const deckId = index[0].id;
    api.state.meta = {};
    api.state.notes = "";
    await settle(100);
    await api.loadDeckFromLibrary(deckId);
    await settle(300);
    api.setViewMode("document");
    await api.openDocumentView({ force: true });
    api.scrollToDocumentPage(pageNumber, 0, { smooth: false });
    await api.whenDocumentPageReady(pageNumber);
    await settle(100);
    const record = (api.state.meta?.pdfHighlights || []).find((r) => r.id === id) || null;
    const painted = Array.from(document.querySelectorAll('.pdf-mark[data-highlight-id="' + id + '"]'))
      .map((el) => [Math.round(el.offsetLeft), Math.round(el.offsetTop), Math.round(el.offsetWidth), Math.round(el.offsetHeight)]);
    return {
      record: record ? { quads: record.quads, color: record.color, anchor: record.anchor, noteAt: record.noteAt } : null,
      noteAtBefore,
      noteText: (api.state.notes || "").indexOf("Stamped, for the sync merge.") !== -1,
      painted,
      rows: api.collectHighlightEntries().length
    };
  }`, madeOn, made.record.id);

  check("the highlight survives a reload from IndexedDB", Boolean(reloaded.record),
    reloaded.record ? `colour ${reloaded.record.color}` : "record is gone");
  check("...with the same quads",
    JSON.stringify(reloaded.record?.quads) === JSON.stringify(made.record.quads),
    JSON.stringify(reloaded.record?.quads?.[0]?.rect?.map((n) => Math.round(n))));
  check("...and repaints in the same place", reloaded.painted.length > 0,
    JSON.stringify(reloaded.painted[0] || null));
  check("the Highlights panel lists it",
    reloaded.rows >= (fixture.annotation ? 2 : 1), `${reloaded.rows} row(s)`);
  check("...and so does its note, with the noteAt stamp the merge decides by",
    reloaded.noteText && reloaded.record?.noteAt === reloaded.noteAtBefore && reloaded.noteAtBefore > 0,
    `noteAt ${reloaded.noteAtBefore} → ${reloaded.record?.noteAt}, note text ${reloaded.noteText ? "kept" : "LOST"}`);

  // ── 5b. The highlight/note pipeline ──────────────────────────────────────
  //
  // Four reports, four separate causes, none of which any check here could see.
  //
  //   * a fresh highlight arriving already wearing another highlight's note;
  //   * the Highlights panel scanning a different string from the one the
  //     reader is looking at, so a <mark> typed INTO a note became a row of its
  //     own and broke the exact "Go to" for every other row;
  //   * ✕ on a selection reporting "Nothing highlighted there";
  //   * and several highlights on one line each getting their own row and their
  //     own "Go to", in an order that came from when they were made rather than
  //     from where they are on the page.
  const pipeline = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    const out = {};

    // ── An id that must not be re-minted ──────────────────────────────────
    //
    // Put a note entry in the fence whose id belongs to no record — what a sync
    // merge that carried the tail without the record, or a restore, leaves
    // behind — and mint two hundred ids. Not one of them may collide with it,
    // because a collision IS the reported symptom: the new highlight silently
    // adopts the orphan's note.
    const orphan = "hn-orph01";
    const before = api.state.notes;
    api.state.notes = api.setHighlightNoteInSource(before || "", orphan, "A note with no highlight.", "orphan");
    out.orphanStored = api.readHighlightNotes(api.state.notes).get(orphan) || "";
    let collided = false;
    for (let i = 0; i < 200; i += 1) if (api.freshDocumentHighlightId() === orphan) collided = true;
    out.idCollides = collided;
    api.state.notes = before;

    // ── The panel reads what the reader reads ─────────────────────────────
    //
    // A <mark> inside a highlight's own note. The pill's Highlight button
    // writes exactly this, so it is not a contrived string.
    const rowsBefore = api.collectHighlightEntries().length;
    const notesBefore = api.state.notes;
    const ids = api.documentHighlightsInReadingOrder().map((r) => r.id);
    api.state.notes = api.setHighlightNoteInSource(
      notesBefore || "", ids[0], 'A note with a <mark data-color="green">highlighted phrase</mark> in it.', "note");
    out.rowsWithMarkInNote = api.collectHighlightEntries().length;
    out.rowsBefore = rowsBefore;
    api.state.notes = notesBefore;

    // ── Two highlights on one line ────────────────────────────────────────
    //
    // Made right-to-left on purpose: reading order has to put them back in the
    // order they are READ in, which is the tiebreak that was missing — two
    // highlights with the same first-quad y fell through to Array.sort's
    // stability, which is to say to the order they were created in.
    api.setViewMode("document");
    await api.openDocumentView();
    await settle(400);
    api.scrollToDocumentPage(1, 0, { smooth: false });
    await api.whenDocumentPageReady(1);
    const page1 = document.querySelector('.pdf-page[data-page-number="1"]');
    const spans = page1 ? Array.from(page1.querySelectorAll(".pdf-text-layer span[data-item-index]")) : [];
    out.spans = spans.length;
    // A body line, not the heading — and one long enough to cut in two.
    const line = spans.slice(1).find((sp) => (sp.firstChild?.length || 0) >= 12) || null;
    out.lineText = line ? (line.textContent || "").slice(0, 24) : "";
    const madeIds = [];
    if (line) {
      const text = line.firstChild;
      const len = text.length;
      // The right half first, then the left half.
      for (const [from, to] of [[Math.ceil(len * 0.6), len], [0, Math.floor(len * 0.4)]]) {
        const range = document.createRange();
        range.setStart(text, from);
        range.setEnd(text, to);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        const capture = api.captureDocumentSelection();
        const record = capture && api.addDocumentHighlight(capture, "yellow");
        if (record) madeIds.push(record.id);
        sel.removeAllRanges();
      }
    }
    out.madeOnOneLine = madeIds.length;
    if (madeIds.length === 2) {
      const [right, left] = madeIds.map((id) => api.documentHighlightById(id));
      out.sameLine = api.sameDocumentLine(left, right);
      const order = api.documentHighlightsInReadingOrder().map((r) => r.id);
      out.leftComesFirst = order.indexOf(madeIds[1]) < order.indexOf(madeIds[0]);
      // ── ✕ over a selection that spans the whole line ────────────────────
      //
      // The old hit test read the selection's BOUNDING rect at its left edge,
      // half way down — a point in the margin for anything taller than one
      // line, and the reason this reported "Nothing highlighted there".
      const whole = document.createRange();
      whole.setStart(line.firstChild, 0);
      whole.setEnd(line.firstChild, line.firstChild.length);
      const rects = Array.from(whole.getClientRects());
      out.rectCount = rects.length;
      // ...and with something ON TOP of the words, which is the normal case:
      // the selection pill is raised over the text it was raised for. A hit
      // test would find that overlay and answer "no page here".
      const overlay = document.createElement("div");
      overlay.style.cssText = "position:fixed;left:0;top:0;right:0;bottom:0;z-index:99999";
      document.body.appendChild(overlay);
      out.foundUnderOverlay = api.documentHighlightsUnderRects(rects).length;
      overlay.remove();
      out.foundUnderSelection = api.documentHighlightsUnderRects(rects).length;
      // Touched is not covered. The whole line is only partly highlighted — the
      // two runs leave a gap in the middle — so pressing a colour over it means
      // "highlight this line", not "recolour the two bits of it that are
      // already marked".
      out.coveringWholeLine = api.documentHighlightsCovering(rects).length;
      // ...and over words that ARE entirely highlighted, it is a recolour.
      const inner = document.createRange();
      inner.setStart(line.firstChild, 0);
      inner.setEnd(line.firstChild, Math.floor(line.firstChild.length * 0.4));
      out.coveringMarkedRun = api.documentHighlightsCovering(Array.from(inner.getClientRects())).length;
      madeIds.forEach((id) => api.removeDocumentHighlight(id));
      out.goneAfterRemove = madeIds.every((id) => !api.documentHighlightById(id));
    }
    return out;
  }`);

  check("a fresh highlight id never lands on an orphaned note's id",
    pipeline.orphanStored !== "" && pipeline.idCollides === false,
    pipeline.orphanStored === "" ? "the orphan entry was not written" : "200 ids, 0 collisions");
  check("a <mark> typed INTO a note is not listed as a highlight of the paper",
    pipeline.rowsWithMarkInNote === pipeline.rowsBefore,
    `${pipeline.rowsBefore} row(s) before, ${pipeline.rowsWithMarkInNote} with a mark in a note`);
  check("two highlights on one line are recognised as one line",
    pipeline.madeOnOneLine === 2 && pipeline.sameLine === true,
    `${pipeline.madeOnOneLine} made of 2 · sameLine=${pipeline.sameLine} · ${pipeline.spans} span(s) "${pipeline.lineText}"`);
  check("...and read left to right, whichever was made first",
    pipeline.leftComesFirst === true, `leftComesFirst=${pipeline.leftComesFirst}`);
  // There used to be a case here asserting that two highlights on one line
  // shared a ROW, so one "Go to" was enough for both. That merge is gone with
  // the rows: the Highlights tab is an editor now, and two annotations under one
  // line would be offered a single box to write both notes in. sameDocumentLine
  // — the geometry the merge was built on — is still asserted directly above,
  // because reading order still depends on it.
  check("a selection over the line finds the highlights under it",
    pipeline.foundUnderSelection === 2 && pipeline.foundUnderOverlay === 2,
    `${pipeline.foundUnderSelection} found over ${pipeline.rectCount} rect(s), ${pipeline.foundUnderOverlay} with something on top`);
  check("a partly-marked line is not treated as already highlighted",
    pipeline.coveringWholeLine === 0, `${pipeline.coveringWholeLine} covering record(s)`);
  check("...but a run that IS marked recolours instead of stacking a duplicate",
    pipeline.coveringMarkedRun === 1, `${pipeline.coveringMarkedRun} covering record(s)`);
  check("...and removing them actually removes them",
    pipeline.goneAfterRemove === true, `gone=${pipeline.goneAfterRemove}`);

  // ── 6. The control row, at two widths ────────────────────────────────────
  //
  // A PDF deck is the first deck with FOUR tabs, and `.view-mode-toggle` had
  // three hardcoded grid columns — so Highlights wrapped onto a second line and
  // the row grew, taking --view-toggle-h (which focus mode animates) with it.
  // The row's own height against ONE tab's is the honest test of that: a wrapped
  // row is about twice a tab tall however the tabs are styled, and no fixed
  // pixel expectation here could survive a font change.
  //
  // Beside it, the other half of the same report: the three lifted NOTES
  // controls sat on screen in Document view and all three were inert — a table
  // of contents for a note nobody is reading, a raw/rendered toggle for markdown
  // that does not exist, and the notes ⋯ menu. Asserted through
  // getComputedStyle, because they are hidden by a CSS rule and an element that
  // is merely `hidden` in the markup would pass a naive check.
  for (const [label, width] of [["desktop", 1280], ["phone", 390]]) {
    await page.call("Emulation.setDeviceMetricsOverride", {
      width, height: 900, deviceScaleFactor: 1, mobile: width < 700
    });
    const row = await page.evaluate(`async () => {
      const { settle } = window.__recall;
      await settle(150);
      const rowEl = document.getElementById("viewModeRow");
      const tab = document.querySelector('[data-view-mode="document"]');
      const hidden = (sel) => {
        const node = document.querySelector(sel);
        return !node || getComputedStyle(node).display === "none";
      };
      return {
        rowHeight: rowEl ? rowEl.offsetHeight : 0,
        tabHeight: tab ? tab.offsetHeight : 0,
        tabTops: Array.from(document.querySelectorAll("#viewModeToggle [data-view-mode]"))
          .filter((b) => !b.hidden)
          .map((b) => Math.round(b.getBoundingClientRect().top)),
        // The vertical CENTRE of every visible control in the row, tabs and
        // tools alike — one line means one centre, whatever their heights.
        centres: Array.from(rowEl ? rowEl.children : [])
          .filter((n) => getComputedStyle(n).display !== "none" && n.getBoundingClientRect().width > 0
            && !n.matches('[role="menu"], .view-mode-row-break'))
          .map((n) => { const r = n.getBoundingClientRect(); return Math.round(r.top + r.height / 2); }),
        overflow: rowEl ? rowEl.scrollWidth - rowEl.clientWidth : 0,
        // Whose LABEL does not fit the box it is in. .vm-label is a flex item
        // inheriting white-space: nowrap, so without a min-width of its own it
        // refuses to shrink, overflows, and the button's overflow: hidden cuts
        // the word in half — "DOCUMENT" arrived on a phone as "OCU". An ellipsis
        // is a squeeze; a word cut mid-letter is a bug, and this is the
        // difference between them.
        clipped: Array.from(document.querySelectorAll("#viewModeToggle [data-view-mode]"))
          .filter((b) => !b.hidden)
          .filter((b) => {
            const label = b.querySelector(".vm-label");
            return label && label.scrollWidth > label.clientWidth + 1;
          })
          .map((b) => b.dataset.viewMode),
        notesTocHidden: hidden("#viewModeRow > #notesTocBtn"),
        editPillHidden: hidden("#viewModeRow > .edit-toggle-pill"),
        notesMoreHidden: hidden("#viewModeRow > .notes-head-more-btn"),
        docTocShown: !hidden("#viewModeRow > #documentTocBtn"),
        docDarkShown: !hidden("#viewModeRow > #documentDarkBtn"),
        docRegionShown: !hidden("#viewModeRow > #documentRegionBtn"),
        pagerShown: !hidden("#documentPager"),
        toolbarGone: !document.querySelector(".document-toolbar")
      };
    }`);
    const oneLine = new Set(row.tabTops).size === 1;
    // Four: Cards, Notes, Document and Write. Not five — the Highlights tab is
    // gone, and its cards are the side-by-side pane's, which is not a view mode
    // (see src/panels/highlight-cycle.js). Write is on every open deck for the
    // reason Document is: a surface you have to be told about is one most people
    // never find. The toggle is `grid-auto-flow: column`, so the row takes an
    // extra tab without anything counting anything — which is exactly what this
    // is here to keep true.
    check(`the four tabs sit on one line (${label})`, oneLine && row.tabTops.length === 4,
      `${row.tabTops.length} tab(s) at y = ${[...new Set(row.tabTops)].join(", ")}`);
    check(`...and no tab label is cut off (${label})`, row.clipped.length === 0,
      row.clipped.length ? `clipped: ${row.clipped.join(", ")}` : `${row.tabTops.length} tab(s), all whole`);
    // ONE line on a desktop: the tabs, ⇓, a hairline, then the PDF's own tools.
    // It used to be two everywhere — the tools wrapped onto a second centred
    // line of bordered squares, which read as a separate toolbar stacked over
    // the page. Below 480px one line only fits by squeezing every tab to ~45px,
    // so a phone held upright gets two COMPACT rows instead: ☰, the tabs and ⇓,
    // then the tools (styles/53-handwriting.css). Either way no more than two,
    // and never a tab word cut — the "no tab label is cut off" check above.
    // Lines = clusters of centres more than 3px apart, so a 1px rounding
    // difference inside one line never counts as two.
    const lines = [...row.centres].sort((a, b) => a - b)
      .filter((c, i, all) => i === 0 || c - all[i - 1] > 3).length;
    const wantLines = width <= 480 ? 2 : 1;
    check(`...and the PDF tools sit in ${wantLines === 1 ? "the tabs' line" : "one compact row under the tabs"} (${label})`,
      row.tabHeight > 0 && lines === wantLines && row.rowHeight < row.tabHeight * (wantLines + 0.9),
      `row ${row.rowHeight}px vs tab ${row.tabHeight}px, ${row.centres.length} control(s) on ${lines} line(s)`);
    check(`...without running off the row (${label})`, row.overflow <= 1,
      `row overflows by ${row.overflow}px`);
    check(`the inert notes controls stand down (${label})`,
      row.notesTocHidden && row.editPillHidden && row.notesMoreHidden,
      `toc=${row.notesTocHidden} pill=${row.editPillHidden} more=${row.notesMoreHidden}`);
    check(`...and the document's own controls take their place (${label})`,
      row.docTocShown && row.docDarkShown && row.docRegionShown && row.pagerShown && row.toolbarGone,
      `toc=${row.docTocShown} dark=${row.docDarkShown} region=${row.docRegionShown} pager=${row.pagerShown}`);
  }
  await page.call("Emulation.setDeviceMetricsOverride", {
    width: 1280, height: 900, deviceScaleFactor: 1, mobile: false
  });

  // ── 7. ▣: regions, words, and the same reload round-trip ─────────────────
  //
  // The one thing a text selection cannot do: a figure has no text layer to drag
  // across, so captureDocumentSelection returns null over one and half the
  // content of a paper could not be highlighted at all. A region is committed
  // through the same rectToPdfQuad → addDocumentHighlight path, which is what
  // makes this worth asserting — a record whose quad is in PDF user space is one
  // that survives a zoom and a reload, and a record whose quad is in client
  // pixels would pass every check made in the session that created it.
  //
  // And ▣ is a highlighter that stays on now ("it should be reusable until
  // released, and smart enough to distinguish"): two boxes in a row with no
  // re-arm, a drag that starts on words highlights those words — snapped to
  // whole words, at once, with no selection bar — and each one is on the pen's
  // undo ring. src/documents/pdf-region.js.
  const region = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    const menu = await import("/src/notes/mark-menu.js?v=__BUILD__");
    const ink = await import("/src/documents/pdf-ink.js?v=__BUILD__");
    const { renderFormatDefaults } = await import("/src/format/render-toolbar.js?v=__BUILD__");
    // The reload above went through loadDeckFromLibrary, which leaves the My
    // Decks panel on screen — and a full-screen panel over the page is exactly
    // what stops elementFromPoint finding the .pdf-page under the drag. In the
    // app that never arises (the press would land on the panel, not on
    // #documentView, so the region listener never runs at all); here the events
    // are dispatched straight at the view, so the panel has to be closed
    // explicitly or the geometry under test is somebody else's.
    api.closeMyDecksPanel();
    await settle(100);
    api.setViewMode("document");
    await api.openDocumentView();
    api.scrollToDocumentPage(2, 0, { smooth: false });
    await api.whenDocumentPageReady(2);
    await settle(150);
    const pageEl = document.querySelector('.pdf-page[data-page-number="2"]');
    if (!pageEl) return { error: "page 2 did not render" };
    // The text layer is built after whenDocumentPageReady resolves, not with
    // it, so on a slower machine it is not there yet — and reading it without
    // asking cost the remaining 196 assertions of this file on a CI runner:
    //
    //   FAIL  the check itself: TypeError: Failed to execute 'getComputedStyle'
    //         on 'Window': parameter 1 is not of type 'Element'.
    //
    // Waited for, and scoped to page 2 the way the app scopes it itself (see
    // src/documents/pdf-page-notes.js) rather than taking whichever text layer
    // happens to be first in the document.
    let textLayer = pageEl.querySelector(".pdf-text-layer");
    for (let i = 0; i < 60 && !(textLayer && textLayer.querySelector("[data-item-index]")); i += 1) {
      await settle(50);
      textLayer = pageEl.querySelector(".pdf-text-layer");
    }
    if (!textLayer) return { error: "page 2 never built a text layer" };
    await settle(100);
    const box = pageEl.getBoundingClientRect();
    const view = document.getElementById("documentView");
    const send = (type, point, extra = {}) => view.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, button: 0, pointerType: "mouse",
      clientX: point.x, clientY: point.y, ...extra
    }));
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
    const drag = async (from, to, steps = 3) => {
      send("pointerdown", from);
      for (let i = 1; i <= steps; i += 1) {
        send("pointermove", { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }, { buttons: 1 });
      }
      await frame();
      const preview = pageEl.querySelectorAll(".pdf-smart-preview-band").length;
      const marquee = Boolean(pageEl.querySelector(".pdf-region-marquee"));
      send("pointerup", to);
      await settle(120);
      return { preview, marquee };
    };
    const areas = () => (api.state.meta?.pdfHighlights || []).filter((r) => r.kind === "area");
    const texts = () => (api.state.meta?.pdfHighlights || []).filter((r) => r.kind === "text" && r.page === 2);
    const lineSpan = (n) => [...pageEl.querySelectorAll(".pdf-text-layer [data-item-index]")]
      .find((span) => span.textContent.startsWith("Page 2 line " + n + " carries"));
    const charAt = (span, index) => {
      const r = document.createRange();
      r.setStart(span.firstChild, index);
      r.setEnd(span.firstChild, index + 1);
      const b = r.getBoundingClientRect();
      return { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 };
    };
    const ends = (n) => {
      const span = lineSpan(n);
      if (!span) return null;
      const text = span.textContent;
      return { from: charAt(span, text.indexOf("line") + 1), to: charAt(span, text.indexOf("sentence") + 3) };
    };
    const onScreen = (p) => p && p.y > 0 && p.y < window.innerHeight && p.x > 0 && p.x < window.innerWidth;
    const color = renderFormatDefaults.highlight || "yellow";

    api.setRegionSelect(true);
    const armedClass = document.getElementById("documentStage").classList.contains("is-region-select");
    const textLayerInert = getComputedStyle(textLayer).pointerEvents === "none";

    // ── One box per press of ▣ ────────────────────────────────────────────
    // Each starts in the left MARGIN, off the words, so each is a box. The
    // first turns the mode off — one highlight per press, which is what was
    // asked — so the second is armed again first.
    const from1 = { x: box.left + box.width * 0.04, y: box.top + box.height * 0.3 };
    const to1 = { x: box.left + box.width * 0.7, y: box.top + box.height * 0.5 };
    const before1 = areas().length;
    const first = await drag(from1, to1);
    const record = areas().length === before1 + 1 ? areas()[areas().length - 1] : null;
    const armedAfterFirst = api.isRegionSelectArmed();
    const marqueeCleared = !pageEl.querySelector(".pdf-region-marquee");
    menu.closeMarkMenu();
    api.setRegionSelect(true);
    const from2 = { x: box.left + box.width * 0.03, y: from1.y };
    const to2 = { x: box.left + box.width * 0.55, y: to1.y };
    const second = await drag(from2, to2);
    const record2 = areas().length === before1 + 2 ? areas()[areas().length - 1] : null;
    const armedAfterSecond = api.isRegionSelectArmed();
    menu.closeMarkMenu();

    // ── A drag across words highlights them ──────────────────────────────
    const lineA = ends(2);
    const lineB = ends(3);
    if (!lineA || !lineB || ![lineA.from, lineA.to, lineB.from, lineB.to].every(onScreen)) {
      api.setRegionSelect(false);
      return { error: "lines 2 and 3 of page 2 are not on screen to drag across" };
    }
    const textsBefore = texts().length;
    api.setRegionSelect(true);
    const forward = await drag(lineA.from, lineA.to, 4);
    const madeA = texts().length === textsBefore + 1 ? texts()[texts().length - 1] : null;
    const menuAfterText = menu.isMarkMenuOpen();
    const previewCleared = !document.querySelector(".pdf-smart-preview-band");
    const selectionCollapsed = window.getSelection()?.isCollapsed !== false;
    const armedAfterText = api.isRegionSelectArmed();

    // Right to left, on the next line: the same words, the same snapping.
    api.setRegionSelect(true);
    await drag(lineB.to, lineB.from, 4);
    const madeB = texts().length === textsBefore + 2 ? texts()[texts().length - 1] : null;

    // The same words again, in the same colour: nothing new.
    api.setRegionSelect(true);
    await drag(lineA.from, lineA.to, 4);
    const countAfterRepeat = texts().length;

    // A press that barely moved is a tap, not a highlight — and having made
    // nothing, it does not use up the press: the mode is still on after it.
    api.setRegionSelect(true);
    await drag(lineA.from, { x: lineA.from.x + 3, y: lineA.from.y }, 1);
    const countAfterTap = texts().length;
    const armedAfterTap = api.isRegionSelectArmed();

    // ── On the pen's undo ring, in order ─────────────────────────────────
    const canUndo = ink.canUndoInk();
    ink.undoInk();
    await settle(60);
    const afterUndo1 = { b: Boolean(madeB && texts().some((r) => r.id === madeB.id)), a: Boolean(madeA && texts().some((r) => r.id === madeA.id)) };
    ink.undoInk();
    await settle(60);
    const afterUndo2 = { a: Boolean(madeA && texts().some((r) => r.id === madeA.id)) };
    ink.redoInk();
    await settle(60);
    const redone = madeA ? texts().find((r) => r.id === madeA.id) || null : null;
    const redonePainted = madeA ? pageEl.querySelectorAll('.pdf-mark[data-highlight-id="' + madeA.id + '"]').length : 0;

    // ── A tap on a highlight still opens it ──────────────────────────────
    await settle(450);
    const mark = madeA ? pageEl.querySelector('.pdf-mark[data-highlight-id="' + madeA.id + '"]') : null;
    let tapOpened = false;
    let tapMade = 0;
    if (mark) {
      const b = mark.getBoundingClientRect();
      const at = { x: b.left + b.width / 2, y: b.top + b.height / 2 };
      const countBefore = (api.state.meta?.pdfHighlights || []).length;
      api.setRegionSelect(true);
      send("pointerdown", at);
      send("pointerup", at);
      view.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, detail: 1 }));
      await settle(120);
      tapOpened = menu.isMarkMenuOpen();
      tapMade = (api.state.meta?.pdfHighlights || []).length - countBefore;
      menu.closeMarkMenu();
    }

    // ── Running on from a highlight of the same colour GROWS it ──────────
    // From inside "sentence" — already highlighted — on to "selecting": one
    // highlight over the lot, with the same id, not a second laid half over
    // the first. And undone, it is the highlight it was.
    let merge = null;
    if (madeA) {
      const span = lineSpan(2);
      const text = span.textContent;
      const countBefore = texts().length;
      await settle(450);
      api.setRegionSelect(true);
      await drag(charAt(span, text.indexOf("sentence") + 2), charAt(span, text.indexOf("selecting") + 3), 4);
      const grown = texts().find((r) => r.id === madeA.id) || null;
      merge = { added: texts().length - countBefore, text: grown?.text || "" };
      ink.undoInk();
      await settle(60);
      merge.undone = texts().find((r) => r.id === madeA.id)?.text || "";
      ink.redoInk();
      await settle(60);
      merge.redone = texts().find((r) => r.id === madeA.id)?.text || "";
    }

    // ── Held at the bottom edge, a drag scrolls the page along ───────────
    // One finger is the highlighter while ▣ is on, so the page has to move
    // under a drag that wants to go further than the screen does.
    let edge = null;
    {
      const span = lineSpan(6);
      if (span) {
        const start = charAt(span, span.textContent.indexOf("line") + 1);
        const viewBox = view.getBoundingClientRect();
        const at = { x: start.x + 20, y: viewBox.bottom - 8 };
        const scrollBefore = view.scrollTop;
        const ids = texts().map((r) => r.id);
        await settle(450);
        api.setRegionSelect(true);
        send("pointerdown", start);
        send("pointermove", { x: start.x + 10, y: start.y + 10 }, { buttons: 1 });
        send("pointermove", at, { buttons: 1 });
        await settle(500);
        const scrolled = view.scrollTop - scrollBefore;
        send("pointerup", at);
        await settle(150);
        const made = texts().filter((r) => !ids.includes(r.id));
        edge = { scrolled, made: made.length, text: made[0]?.text || "" };
        if (made.length) ink.undoInk();
        view.scrollTop = scrollBefore;
        await settle(150);
      }
    }

    return {
      armedClass,
      textLayerInert,
      marqueeDrawn: first.marquee,
      marqueeCleared,
      record: record ? { id: record.id, page: record.page, kind: record.kind, quads: record.quads } : null,
      record2: Boolean(record2 && record2.id !== record?.id),
      armedAfterFirst,
      armedAfterSecond,
      painted: document.querySelectorAll('.pdf-mark[data-kind="area"]').length,
      textPreview: forward.preview,
      textMarquee: forward.marquee,
      madeA: madeA ? { id: madeA.id, text: madeA.text, quads: madeA.quads.length, page: madeA.anchor?.page, color: madeA.color } : null,
      madeB: madeB ? { text: madeB.text } : null,
      color,
      menuAfterText,
      previewCleared,
      selectionCollapsed,
      armedAfterText,
      armedAfterTap,
      repeatAdded: countAfterRepeat - (textsBefore + 2),
      tapAdded: countAfterTap - countAfterRepeat,
      canUndo,
      afterUndo1,
      afterUndo2,
      redone: Boolean(redone),
      redonePainted,
      tapOpened,
      tapMade,
      merge,
      edge,
      madeIds: [madeA?.id, madeB?.id].filter(Boolean),
      // For the real-input drags below, outside this evaluate.
      mouseLine: ends(4),
      penLine: ends(5),
      armedAtEnd: api.isRegionSelectArmed()
    };
  }`);

  // Named rather than left to cascade: without this, a probe that returned an
  // error would fail the cases below with `class=undefined`, which says
  // nothing about which of the preconditions was missing.
  check("the region fixture is ready", !region.error, region.error || "page 2 rendered with a text layer");
  check("▣ arms the surface", region.armedClass && region.textLayerInert,
    `class=${region.armedClass} textLayerInert=${region.textLayerInert}`);
  check("...and a drag that starts off the words draws a marquee", Boolean(region.marqueeDrawn));
  check("...which becomes an area highlight",
    region.record?.kind === "area" && region.record?.quads?.length === 1,
    region.record ? `page ${region.record.page} · ${JSON.stringify(region.record.quads[0].rect.map((n) => Math.round(n)))}` : "no record");
  check("...painted as an outline, not a tint", region.painted > 0, `${region.painted} mark div(s)`);
  check("...and the mode turns itself off after it — one box per press of ▣",
    !region.armedAfterFirst && region.marqueeCleared && region.record2 && !region.armedAfterSecond,
    `armed after 1st=${region.armedAfterFirst}, 2nd box made=${region.record2}, armed after 2nd=${region.armedAfterSecond}, marquee cleared=${region.marqueeCleared}`);
  check("a drag that starts ON words previews them, with no marquee",
    region.textPreview > 0 && !region.textMarquee, `${region.textPreview} preview band(s), marquee=${region.textMarquee}`);
  check("...and highlights exactly those words, snapped to whole words",
    region.madeA?.text === "line 2 carries a sentence" && region.madeA?.quads === 1 && region.madeA?.page === 2,
    region.madeA ? `"${region.madeA.text}", ${region.madeA.quads} quad(s), page ${region.madeA.page}` : "no text highlight made");
  check("...in the reader's highlight colour, with no menu, and the mode off after it",
    region.madeA?.color === region.color && !region.menuAfterText && region.previewCleared && region.selectionCollapsed && !region.armedAfterText,
    `colour ${region.madeA?.color} (want ${region.color}), menu=${region.menuAfterText}, preview left=${!region.previewCleared}, armed=${region.armedAfterText}`);
  check("...right to left as well as left to right",
    region.madeB?.text === "line 3 carries a sentence", region.madeB ? `"${region.madeB.text}"` : "no highlight from the reverse drag");
  check("...and the same words again in the same colour add nothing, nor does a tap",
    region.repeatAdded === 0 && region.tapAdded === 0, `repeat added ${region.repeatAdded}, tap added ${region.tapAdded}`);
  check("...and a tap, having made nothing, leaves ▣ on", region.armedAfterTap === true, `armed after tap=${region.armedAfterTap}`);
  check("the pen's undo takes the highlights back in order, and redo restores the same one",
    region.canUndo && !region.afterUndo1.b && region.afterUndo1.a && !region.afterUndo2.a && region.redone && region.redonePainted > 0,
    `undo 1: B live=${region.afterUndo1.b} A live=${region.afterUndo1.a}; undo 2: A live=${region.afterUndo2.a}; redo: A back=${region.redone}, painted=${region.redonePainted}`);
  check("a tap on a highlight while ▣ is on opens its menu, and makes nothing",
    region.tapOpened && region.tapMade === 0, `menu=${region.tapOpened}, made ${region.tapMade}`);
  check("running on from a highlight of the same colour grows it, rather than stacking a second",
    region.merge?.added === 0 && region.merge?.text === "line 2 carries a sentence worth selecting",
    region.merge ? `added ${region.merge.added}, now "${region.merge.text}"` : "not run");
  check("...and undo shrinks it back, redo grows it again",
    region.merge?.undone === "line 2 carries a sentence" && region.merge?.redone === "line 2 carries a sentence worth selecting",
    region.merge ? `undo → "${region.merge.undone}", redo → "${region.merge.redone}"` : "not run");
  check("a drag held at the bottom edge scrolls the page along, and still highlights",
    region.edge?.scrolled > 20 && region.edge?.made === 1 && /^line 6 carries/.test(region.edge?.text || ""),
    region.edge ? `scrolled ${region.edge.scrolled}px, made ${region.edge.made}: "${region.edge.text.slice(0, 60)}…"` : "not run");

  // ── Real input, through Chrome's own pipeline ─────────────────────────────
  //
  // A mouse drag, so the click the browser raises after it is the real one —
  // the one that would open the new highlight's menu if it were not swallowed.
  // And a pen, which the ink layer stands aside for while ▣ is on.
  const realDrags = { mouse: null, pen: null };
  if (!region.error && region.mouseLine && region.penLine) {
    const countText = () => page.evaluate(`() => (window.__recall.api.state.meta?.pdfHighlights || []).filter((r) => r.kind === "text" && r.page === 2).length`);
    // One highlight per press of ▣, so each real drag is armed for first.
    const arm = () => page.evaluate(`() => window.__recall.api.setRegionSelect(true)`);
    const before = await countText();
    await arm();
    const { from, to } = region.mouseLine;
    await page.call("Input.dispatchMouseEvent", { type: "mousePressed", x: from.x, y: from.y, button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 4; i += 1) {
      await new Promise((r) => setTimeout(r, 16));
      await page.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: from.x + ((to.x - from.x) * i) / 4, y: from.y + ((to.y - from.y) * i) / 4, button: "left", buttons: 1 });
    }
    await page.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: to.x, y: to.y, button: "left", buttons: 0, clickCount: 1 });
    await new Promise((r) => setTimeout(r, 200));
    realDrags.mouse = await page.evaluate(`async (before) => {
      const { api } = window.__recall;
      const menu = await import("/src/notes/mark-menu.js?v=__BUILD__");
      const texts = (api.state.meta?.pdfHighlights || []).filter((r) => r.kind === "text" && r.page === 2);
      return { added: texts.length - before, text: texts[texts.length - 1]?.text || "", menu: menu.isMarkMenuOpen(), id: texts[texts.length - 1]?.id };
    }`, before);
    const beforePen = await countText();
    const inkBefore = await page.evaluate(`() => (window.__recall.api.state.meta?.pdfHighlights || []).filter((r) => r.kind === "ink").length`);
    const pen = region.penLine;
    await arm();
    const stroke = [];
    for (let i = 0; i <= 6; i += 1) stroke.push([pen.from.x + ((pen.to.x - pen.from.x) * i) / 6, pen.from.y + ((pen.to.y - pen.from.y) * i) / 6, 0.5]);
    await page.penStroke(stroke);
    await new Promise((r) => setTimeout(r, 300));
    realDrags.pen = await page.evaluate(`async ({ beforePen, inkBefore }) => {
      const { api } = window.__recall;
      const all = api.state.meta?.pdfHighlights || [];
      const texts = all.filter((r) => r.kind === "text" && r.page === 2);
      return { added: texts.length - beforePen, text: texts[texts.length - 1]?.text || "", ink: all.filter((r) => r.kind === "ink").length - inkBefore, id: texts[texts.length - 1]?.id, armed: api.isRegionSelectArmed() };
    }`, { beforePen, inkBefore });
  }
  check("a real mouse drag across words highlights them, and its click opens no menu",
    realDrags.mouse?.added === 1 && realDrags.mouse?.text === "line 4 carries a sentence" && realDrags.mouse?.menu === false,
    realDrags.mouse ? `added ${realDrags.mouse.added} "${realDrags.mouse.text}", menu=${realDrags.mouse.menu}` : "not run");
  check("...and a real stylus drag does the same, drawing no ink while ▣ is on, and turning ▣ off",
    realDrags.pen?.added === 1 && realDrags.pen?.text === "line 5 carries a sentence" && realDrags.pen?.ink === 0 && realDrags.pen?.armed === false,
    realDrags.pen ? `added ${realDrags.pen.added} "${realDrags.pen.text}", ink marks +${realDrags.pen.ink}, armed=${realDrags.pen.armed}` : "not run");

  const regionOff = await page.evaluate(`async (ids) => {
    const { api, settle } = window.__recall;
    // Escape is how a reader gets out without finding the button.
    api.setRegionSelect(true);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle(60);
    const escaped = !api.isRegionSelectArmed();
    const layer = document.querySelector('.pdf-page[data-page-number="2"] .pdf-text-layer');
    const selectable = layer ? getComputedStyle(layer).pointerEvents !== "none" : false;
    // ...and the toolbar's own toggle still arms and disarms an idle tool. Left
    // OFF on the way out so later checks in this file (which assume the text
    // layer is selectable again) see the surface the way a reader who tapped
    // the button off would leave it.
    api.setRegionSelect(true);
    const armedByToggle = api.isRegionSelectArmed();
    api.setRegionSelect(false);
    const disarmedAfterToggle = !api.isRegionSelectArmed();
    // The words highlighted above are taken back off, so the cases after this
    // see the paper with exactly the two regions they always have.
    (api.state.meta?.pdfHighlights || []).filter((r) => r.kind === "text" && r.page === 2 && ids.includes(r.id))
      .forEach((r) => api.removeDocumentHighlight(r.id));
    await settle(60);
    return { escaped, selectable, armedByToggle, disarmedAfterToggle, areas: (api.state.meta?.pdfHighlights || []).filter((r) => r.kind === "area").length };
  }`, [...(region.madeIds || []), realDrags.mouse?.id, realDrags.pen?.id].filter(Boolean));
  check("Escape turns ▣ off, and the words are selectable again",
    regionOff.escaped && regionOff.selectable, `off=${regionOff.escaped}, text layer selectable=${regionOff.selectable}`);
  check("...and the toolbar toggle still arms/disarms an idle tool",
    regionOff.armedByToggle && regionOff.disarmedAfterToggle,
    `armedByToggle=${regionOff.armedByToggle} disarmedAfterToggle=${regionOff.disarmedAfterToggle}`);

  const regionReloaded = region.record
    ? await page.evaluate(`async (id) => {
        const { api, settle } = window.__recall;
        // Long enough to cover the 400ms autosave debounce and the async save it
        // starts — see the identical comment on the text-highlight reload case
        // above; api.deckAutosaveTimer is a stale snapshot and cannot be polled.
        await settle(900);
        for (let i = 0; i < 60 && api.deckAutosaveTimer; i += 1) await settle(100);
        await settle(300);
        api.tearDownDocumentView();
        const deckId = api.readLocalDeckIndex()[0].id;
        api.state.meta = {};
        api.state.notes = "";
        await settle(100);
        await api.loadDeckFromLibrary(deckId);
        await settle(300);
        api.setViewMode("document");
        await api.openDocumentView({ force: true });
        api.scrollToDocumentPage(2, 0, { smooth: false });
        await api.whenDocumentPageReady(2);
        await settle(150);
        const record = (api.state.meta?.pdfHighlights || []).find((r) => r.id === id) || null;
        return {
          quads: record?.quads || null,
          kind: record?.kind || null,
          painted: document.querySelectorAll('.pdf-mark[data-highlight-id="' + id + '"]').length
        };
      }`, region.record.id)
    : { quads: null, kind: null, painted: 0 };

  check("the region survives a reload from IndexedDB",
    JSON.stringify(regionReloaded.quads) === JSON.stringify(region.record?.quads)
      && regionReloaded.kind === "area",
    `kind=${regionReloaded.kind}`);
  check("...and repaints on the page", regionReloaded.painted > 0,
    `${regionReloaded.painted} mark div(s)`);

  // ── 7b. A region is listed as a picture of itself ───────────────────────
  //
  // "The selected regions are being shown as 'Region #' instead of the actual
  // region." Three causes, each asserted: the Highlights pane put the picture
  // INSIDE the quote that renderMarkdown then overwrote; nothing was pictured
  // unless the Document view had that very paper open; and the drawer and the
  // page notes only ever had the words to show.
  const regionPictures = region.record
    ? await page.evaluate(`async (id) => {
        const { api, settle } = window.__recall;
        const record = (api.state.meta?.pdfHighlights || []).find((r) => r.id === id);
        const pixelsOf = async (url) => {
          const img = new Image();
          img.src = url;
          await img.decode();
          const canvas = document.createElement("canvas");
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0);
          const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          let inked = 0;
          for (let i = 0; i < data.length; i += 4) if (data[i] < 160) inked += 1;
          return { w: img.naturalWidth, h: img.naturalHeight, inked };
        };
        const url = await api.renderRegionImage(record);
        const pixels = url ? await pixelsOf(url) : null;

        api.setViewMode("document");
        await settle(300);
        api.openHighlightSplit("document");
        await settle(600);
        const cardOf = () => document.querySelector('#highlightCycleBody .hl-note[data-highlight-key="doc:' + id + '"]');
        for (let i = 0; i < 40 && !cardOf()?.querySelector(".hl-note-region img"); i += 1) await settle(100);
        const card = cardOf();
        const pane = {
          card: Boolean(card),
          img: Boolean(card?.querySelector(".hl-note-region img.highlight-region-thumb")),
          quoteHidden: card?.querySelector(".hl-note-quote")?.hidden === true,
          saysRegion: /Region · page/.test(card?.textContent || "")
        };
        api.closeHighlightSplit();

        const entry = api.documentHighlightEntries().find((e) => e.key === "doc-" + id);

        // No Document view at all, and a stamp no memo has seen — so this is a
        // fresh render, from the paper on the device, not from the viewer.
        api.tearDownDocumentView();
        const box = document.createElement("div");
        document.body.appendChild(box);
        api.addRegionPreview(box, { ...record, at: (record.at || 0) + 1 });
        for (let i = 0; i < 60 && !box.querySelector("img"); i += 1) await settle(100);
        const detached = Boolean(box.querySelector("img.highlight-region-thumb"));
        box.remove();

        await api.openDocumentView({ force: true });
        await settle(300);
        return { pixels, pane, drawerRegion: Boolean(entry?.region), detached };
      }`, region.record.id)
    : null;

  check("a region renders as a picture of what it holds",
    regionPictures?.pixels?.w > 0 && regionPictures?.pixels?.inked > 0,
    regionPictures?.pixels ? `${regionPictures.pixels.w}×${regionPictures.pixels.h}, ${regionPictures.pixels.inked} inked pixel(s)` : "no picture");
  check("...which the Highlights pane shows, instead of \"Region · page N\"",
    regionPictures?.pane?.img && regionPictures.pane.quoteHidden && !regionPictures.pane.saysRegion,
    JSON.stringify(regionPictures?.pane));
  check("...and the outline drawer is handed the record to picture",
    regionPictures?.drawerRegion === true);
  check("...even with no Document view open to render it from",
    regionPictures?.detached === true);

  // ── 7a. The text under a region is still the reader's to highlight ───────
  //
  // A region's box covers every line inside it, so the pill's "is this already
  // highlighted?" answered yes for any selection in a figure: a colour pressed
  // there recoloured the REGION and ✕ deleted it, and the words themselves
  // could never be highlighted. And a relayout at the scale the pages already
  // have — which every background sync ends in — used to drop and re-rasterise
  // every rendered page: the periodic blink.
  const underRegion = region.record
    ? await page.evaluate(`async (regionId) => {
        const { api, settle } = window.__recall;
        // The text layer, which is built once the page is drawn, on screen and
        // still — asked for by name rather than raced (see whenDocumentPageReady).
        await api.whenDocumentPageReady(2);
        const pageEl = document.querySelector('.pdf-page[data-page-number="2"]');
        const mark = pageEl?.querySelector('.pdf-mark[data-highlight-id="' + regionId + '"]');
        if (!mark) return { error: "the region is not painted on page 2" };
        const box = mark.getBoundingClientRect();
        // The region is a box over the middle of the page and the fixture's
        // lines run the full measure, so the words are picked out character by
        // character: the run of a line that lies wholly inside the box.
        const charRect = (node, i) => {
          const r = document.createRange();
          r.setStart(node, i);
          r.setEnd(node, i + 1);
          return r.getBoundingClientRect();
        };
        let range = null;
        for (const span of pageEl.querySelectorAll(".pdf-text-layer span")) {
          const node = span.firstChild;
          if (node?.nodeType !== 3) continue;
          const sr = span.getBoundingClientRect();
          if (sr.top < box.top || sr.bottom > box.bottom) continue;
          let from = -1;
          let to = -1;
          for (let i = 0; i < node.length; i += 1) {
            const c = charRect(node, i);
            if (c.left >= box.left && c.right <= box.right) {
              if (from < 0) from = i;
              to = i + 1;
            }
          }
          if (from < 0 || !node.data.slice(from, to).trim() || to - from < 3) continue;
          range = document.createRange();
          range.setStart(node, from);
          range.setEnd(node, to);
          break;
        }
        if (!range) return { error: "no text item inside the region" };
        const rects = Array.from(range.getClientRects());
        const out = {
          coveredByRegion: api.documentHighlightsCovering(rects).some((r) => r.id === regionId),
          coveringText: api.documentHighlightsCovering(rects, { textOnly: true }).length
        };
        const before = (api.state.meta?.pdfHighlights || []).map((r) => r.id);
        const regionColour = api.documentHighlightById(regionId)?.color;
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        api.applyPillHighlight(regionColour === "green" ? "pink" : "green");
        await settle(100);
        const made = (api.state.meta?.pdfHighlights || []).filter((r) => !before.includes(r.id));
        out.madeText = made.length === 1 && made[0].kind === "text";
        out.regionKeptColour = api.documentHighlightById(regionId)?.color === regionColour;
        // A tap on those words opens THEIR menu, not the region's.
        const r0 = rects[0];
        out.tapFinds = api.documentHighlightAtPoint((r0.left + r0.right) / 2, (r0.top + r0.bottom) / 2)?.id === made[0]?.id;
        made.forEach((r) => api.removeDocumentHighlight(r.id));

        // ── A relayout that changes nothing redraws nothing ────────────────
        //
        // One refit first, so the scale really is the fitted one — the scroller
        // here may have gained a scrollbar since the page was last fitted, and
        // that refit is a real change that SHOULD redraw. The one after it is
        // the one every background sync makes, and must not.
        api.relayoutDocument({ refit: true });
        await api.whenDocumentPageReady(2);
        for (let i = 0; i < 60 && !pageEl.querySelector(".pdf-text-layer"); i += 1) await settle(50);
        await settle(150);
        const canvas = pageEl.querySelector(".pdf-canvas");
        const textLayer = pageEl.querySelector(".pdf-text-layer");
        api.relayoutDocument({ refit: true });
        await settle(200);
        out.canvasKept = Boolean(canvas) && pageEl.querySelector(".pdf-canvas") === canvas && !canvas.classList.contains("is-stale");
        out.textLayerKept = pageEl.querySelector(".pdf-text-layer") === textLayer;
        return out;
      }`, region.record.id)
    : { error: "no region was made" };

  check("text inside a region is found by the region's box", !underRegion.error && underRegion.coveredByRegion,
    underRegion.error || `coveredByRegion=${underRegion.coveredByRegion}`);
  check("...but the pill does not treat it as already highlighted", underRegion.coveringText === 0,
    `${underRegion.coveringText} covering text record(s)`);
  check("...so a colour pressed on it highlights the words", underRegion.madeText === true,
    `madeText=${underRegion.madeText}`);
  check("...and leaves the region's own colour alone", underRegion.regionKeptColour === true,
    `regionKeptColour=${underRegion.regionKeptColour}`);
  check("...and a tap on those words finds the words, not the region", underRegion.tapFinds === true,
    `tapFinds=${underRegion.tapFinds}`);
  check("a relayout at the same scale keeps the page's canvas", underRegion.canvasKept === true,
    `canvasKept=${underRegion.canvasKept}`);
  check("...and its text layer", underRegion.textLayerKept === true,
    `textLayerKept=${underRegion.textLayerKept}`);

  // ── 7a'. A sync that reloads the deck leaves the paper exactly as it is ────
  //
  // Every background sync that touches the open deck reloads it in place
  // (loadDeckFromLibrary with keepPlace). That used to reach openDocumentView
  // while state.localDeckId was transiently null, miss its already-open test,
  // and rebuild the whole document: "Opening the document…", a re-parse and a
  // re-raster of every page, every few minutes — the blank-and-blink a reader
  // saw without ever leaving their page. Watched here the way it looked: which
  // nodes left the scroller, and whether the loading line ever appeared.
  const syncReload = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    const view = document.getElementById("documentView");
    const deckId = api.state.localDeckId;
    if (!deckId) return { error: "no library deck is open" };
    api.setViewMode("document");
    await api.openDocumentView();
    api.scrollToDocumentPage(2, 0.3, { smooth: false });
    await api.whenDocumentPageReady(2);
    await settle(400);
    // A highlight that is on disk but not on screen, so the reload has
    // something to deliver — put there the way a sync puts it: made (which
    // autosaves), taken off the page and saved without it, and then written
    // back onto the disk copy alone, as a pull from another device would. It
    // used to be dropped from memory only; but memory moving away from disk is
    // now the reader's own edit (every save merges it in — see
    // finishSaveDeckToLibrary), so that no longer simulated a sync at all.
    // After the reload it has to be painted — the in-place repaint is still how
    // synced content reaches the page.
    const pageEl = document.querySelector('.pdf-page[data-page-number="2"]');
    const span = pageEl?.querySelector(".pdf-text-layer span");
    if (!span?.firstChild) return { error: "page 2 has no text layer" };
    const range = document.createRange();
    range.setStart(span.firstChild, 0);
    range.setEnd(span.firstChild, Math.min(4, span.firstChild.length));
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    const record = api.addDocumentHighlight(api.captureDocumentSelection(), "blue");
    sel.removeAllRanges();
    if (!record) return { error: "could not make a highlight" };
    await settle(900);
    for (let i = 0; i < 60 && api.deckAutosaveTimer; i += 1) await settle(100);
    await settle(300);
    const synced = (await api.readDeckSnapshotFresh(deckId))?.meta?.pdfHighlights?.find((r) => r.id === record.id);
    if (!synced) return { error: "the highlight never reached the disk" };
    api.state.meta = { ...api.state.meta, pdfHighlights: (api.state.meta.pdfHighlights || []).filter((r) => r.id !== record.id) };
    api.repaintDocumentHighlights();
    await api.saveDeckToLibrary({ silent: true });
    await settle(300);
    const hiddenBefore = !document.querySelector('.pdf-mark[data-highlight-id="' + record.id + '"]');
    // The "pull": another device's copy, with the highlight, lands on disk.
    const onDisk = await api.readDeckSnapshotFresh(deckId);
    onDisk.meta = { ...onDisk.meta, pdfHighlights: [...(onDisk.meta?.pdfHighlights || []), synced] };
    if (onDisk.meta.deletedHighlightIds) delete onDisk.meta.deletedHighlightIds[record.id];
    api.writeDeckSnapshot(deckId, onDisk);

    const events = [];
    const observer = new MutationObserver((mutations) => mutations.forEach((m) => {
      m.removedNodes.forEach((n) => { if (n.nodeType === 1 && n.matches(".pdf-pages, .pdf-page, .pdf-canvas")) events.push("removed " + n.className); });
      m.addedNodes.forEach((n) => { if (n.nodeType === 1 && n.matches(".pdf-loading")) events.push("loading"); });
    }));
    observer.observe(view, { childList: true, subtree: true });
    const canvases = Array.from(view.querySelectorAll(".pdf-canvas"));
    const top = view.scrollTop;
    await api.loadDeckFromLibrary(deckId, { keepPlace: true });
    await settle(1200);
    const afterReload = {
      events: events.slice(),
      canvasesKept: canvases.length > 0 && canvases.every((c) => c.isConnected && !c.classList.contains("is-stale")),
      topHeld: Math.abs(view.scrollTop - top) <= 1,
      top: top + "→" + view.scrollTop,
      synced: Boolean(document.querySelector('.pdf-mark[data-highlight-id="' + record.id + '"]'))
    };
    // ...and the next tab press is still the already-open path.
    api.setViewMode("notes");
    await settle(200);
    api.setViewMode("document");
    await api.openDocumentView();
    await settle(600);
    observer.disconnect();
    const afterTabs = canvases.every((c) => c.isConnected && !c.classList.contains("is-stale")) && !events.includes("loading");
    api.removeDocumentHighlight(record.id);
    return { hiddenBefore, ...afterReload, afterTabs };
  }`);

  check("a sync's in-place reload never shows \"Opening the document…\"",
    !syncReload.error && !syncReload.events.includes("loading"),
    syncReload.error || syncReload.events.join(", ") || "no loading line");
  check("...and never takes the pages off the screen",
    !syncReload.error && !syncReload.events.some((e) => e.startsWith("removed")),
    syncReload.error || syncReload.events.join(", ") || "nothing removed");
  check("...keeping every canvas that was there", syncReload.canvasesKept === true,
    `canvasesKept=${syncReload.canvasesKept}`);
  check("...and the reader exactly where they were", syncReload.topHeld === true, `scrollTop ${syncReload.top}`);
  check("...while what the sync brought is painted onto those pages",
    syncReload.hiddenBefore === true && syncReload.synced === true,
    `hiddenBefore=${syncReload.hiddenBefore} synced=${syncReload.synced}`);
  check("...and the next Notes → PDF tab press still keeps them", syncReload.afterTabs === true,
    `afterTabs=${syncReload.afterTabs}`);

  // ── 7a-ii. Adjust: a paper's highlight of words, resized by its grips ─────
  //
  // The mark menu's Adjust puts a grip on each end of a text highlight
  // (src/documents/pdf-highlight-adjust.js on src/ui/adjust-handles.js); one
  // dragged a word further and applied moves the SAME record — its id and its
  // note stay — over the longer run. Escape writes nothing, and a region has
  // no words to drag along, so it is not offered there.
  const adjust = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    const menu = await import("/src/notes/mark-menu.js?v=__BUILD__");
    const hl = await import("/src/documents/pdf-highlights.js?v=__BUILD__");
    api.setViewMode("document");
    await api.openDocumentView();
    await settle(400);
    const view = document.querySelector("#documentView");
    const pageEl = document.querySelector('.pdf-page[data-page-number="1"]');
    pageEl?.scrollIntoView({ block: "start" });
    await settle(500);
    pageEl?.classList.add("is-text-awake");
    const spans = Array.from(pageEl?.querySelectorAll(".pdf-text-layer span[data-item-index]") || []);
    const span = spans.find((s) => {
      const words = (s.firstChild?.nodeValue || "").split(" ").filter(Boolean);
      return words.length >= 3 && words[0].length >= 2 && words[1].length >= 2 && !/rotate/.test(s.style.transform || "");
    });
    if (!span) return { error: "no span with three words on page 1" };
    const node = span.firstChild;
    const text = node.nodeValue;
    const lead = text.length - text.trimStart().length;
    const first = text.indexOf(" ", lead);
    const secondStart = first + 1;
    const secondEnd = text.indexOf(" ", secondStart);
    const wordRange = (a, b) => { const r = document.createRange(); r.setStart(node, a); r.setEnd(node, b); return r; };
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(wordRange(lead, first));
    const record = hl.addDocumentHighlight(api.captureDocumentSelection(), "pink");
    sel.removeAllRanges();
    if (!record) return { error: "could not make a highlight" };
    hl.setDocumentHighlightNote(record.id, "kept note");
    await settle(300);
    const openAdjust = async () => {
      const anchor = document.querySelector('.pdf-mark[data-highlight-id="' + record.id + '"]');
      if (!anchor) return false;
      menu.openMarkMenuWith(anchor, record.id, hl.DOCUMENT_MARK_HANDLERS, "pink");
      const row = document.querySelector(".mark-menu .mark-menu-adjust");
      const shown = Boolean(row && !row.hidden);
      if (row) row.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      await settle(200);
      return shown;
    };
    const offered = await openAdjust();
    const endGrip = document.querySelector(".adjust-handle.is-end");
    const gripsShown = Boolean(endGrip && !endGrip.hidden && !endGrip.closest(".adjust-handle-layer").hidden);
    const drag = async (grip, toX, toY) => {
      const bulb = grip.querySelector(".adjust-handle-bulb");
      const stem = grip.getBoundingClientRect();
      const fromX = stem.left;
      const fromY = stem.top + stem.height / 2;
      const opts = (x, y) => ({ bubbles: true, cancelable: true, pointerId: 9, pointerType: "mouse", button: 0, buttons: 1, isPrimary: true, clientX: x, clientY: y });
      bulb.dispatchEvent(new PointerEvent("pointerdown", opts(fromX, fromY)));
      for (let i = 1; i <= 6; i += 1) {
        document.dispatchEvent(new PointerEvent("pointermove", opts(fromX + (toX - fromX) * i / 6, fromY + (toY - fromY) * i / 6)));
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      document.dispatchEvent(new PointerEvent("pointerup", opts(toX, toY)));
      await settle(80);
    };
    const second = wordRange(secondStart, secondEnd === -1 ? text.length : secondEnd).getBoundingClientRect();
    const target = { x: second.left + second.width * 0.6, y: second.top + second.height / 2 };
    // Escape first: nothing written.
    if (gripsShown) await drag(endGrip, target.x, target.y);
    const preview = document.querySelectorAll(".pdf-smart-preview-band").length;
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(200);
    const afterEscape = hl.documentHighlightById(record.id)?.text || "";
    const previewCleared = document.querySelectorAll(".pdf-smart-preview-band").length === 0;
    // ...then for real.
    await openAdjust();
    if (gripsShown) await drag(document.querySelector(".adjust-handle.is-end"), target.x, target.y);
    const apply = document.querySelector(".highlight-adjust-bar [data-adjust=apply]");
    apply?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    await settle(400);
    const after = hl.documentHighlightById(record.id);
    const out = {
      offered,
      gripsShown,
      preview,
      before: record.text,
      afterEscape,
      previewCleared,
      after: after?.text || "",
      expected: text.slice(lead, secondEnd === -1 ? text.length : secondEnd).trim(),
      sameId: Boolean(after),
      note: hl.documentHighlightNote(record.id),
      quadsGrew: Boolean(after) && JSON.stringify(after.quads) !== JSON.stringify(record.quads),
      barGone: document.querySelector(".highlight-adjust-bar")?.hidden === true
    };
    // A region is not offered Adjust.
    const area = hl.addDocumentHighlight({ kind: "area", page: 1, anchor: { page: 1, item: 0, ch: 0 }, focus: { page: 1, item: 0, ch: 0 }, text: "", quads: [{ page: 1, rect: [10, 10, 60, 60] }] }, "yellow");
    await settle(150);
    const areaAnchor = area && document.querySelector('.pdf-mark[data-highlight-id="' + area.id + '"]');
    if (areaAnchor) {
      menu.openMarkMenuWith(areaAnchor, area.id, hl.DOCUMENT_MARK_HANDLERS, "yellow");
      const row = document.querySelector(".mark-menu .mark-menu-adjust");
      out.areaOffered = Boolean(row && !row.hidden);
      menu.closeMarkMenu();
    }
    if (area) hl.removeDocumentHighlight(area.id, { undo: false });
    hl.removeDocumentHighlight(record.id, { undo: false });
    return out;
  }`);
  check("Adjust is offered on a paper's highlight of words", adjust.offered === true,
    adjust.error || `offered=${adjust.offered}`);
  check("...and puts a grip on each end", adjust.gripsShown === true, adjust.error || "no grips");
  check("...dragging one previews the new extent on the page", adjust.preview > 0, `preview bands=${adjust.preview}`);
  check("...Escape writes nothing and clears the preview",
    adjust.afterEscape === adjust.before && adjust.previewCleared === true,
    `before=${JSON.stringify(adjust.before)} afterEscape=${JSON.stringify(adjust.afterEscape)} cleared=${adjust.previewCleared}`);
  check("...Apply moves the same highlight over the words the grips cover",
    // Whole words: trailing punctuation after the second word ("1:") stays out,
    // as it does for the highlighter's own drag.
    adjust.sameId === true && adjust.after.length > adjust.before.length && adjust.expected.startsWith(adjust.after)
      && adjust.after.includes(" ") && adjust.quadsGrew === true && adjust.barGone === true,
    `after=${JSON.stringify(adjust.after)} expected=${JSON.stringify(adjust.expected)} quadsGrew=${adjust.quadsGrew} barGone=${adjust.barGone}`);
  check("...keeping its note", adjust.note === "kept note", `note=${JSON.stringify(adjust.note)}`);
  check("...and a region is not offered Adjust", adjust.areaOffered === false, `areaOffered=${adjust.areaOffered}`);

  // ── 7b. Copy location, a region resized in the Notes, and Ctrl Ctrl ──────
  //
  // Three things a reader does moving between the paper and the note: take a
  // spot on the page with them (the mark menu's "Copy location", a pdfref:),
  // size the picture it becomes once pasted into the note — written back into
  // the note, the way a card face already wrote it back into the card — and
  // flip between the two surfaces from the keyboard.
  const location = region.record ? await page.evaluate(`async (id) => {
    const { api, settle } = window.__recall;
    const embed = await import("/src/documents/pdf-region-embed.js?v=__BUILD__");
    const menu = await import("/src/notes/mark-menu.js?v=__BUILD__");
    const records = api.state.meta?.pdfHighlights || [];
    const record = records.find((r) => r.id === id) || null;
    const ref = record ? embed.pdfRegionRefForRecord(record) : null;
    const parsed = ref ? embed.parsePdfRef(ref.slice(4, -1)) : null;
    const regionRefMatches = Boolean(parsed && parsed.page === record.page
      && JSON.stringify(parsed.rect) === JSON.stringify(record.quads[0].rect.map(Number)));

    // A text highlight's location has to CONTAIN every quad it has on its page.
    const text = records.find((r) => r.kind !== "area" && r.kind !== "ink" && r.quads?.length) || null;
    const textRef = text ? embed.pdfRegionRefForRecord(text) : null;
    const textParsed = textRef ? embed.parsePdfRef(textRef.slice(4, -1)) : null;
    const textRefContains = Boolean(textParsed && textParsed.page === text.page
      && text.quads.filter((q) => !q.page || q.page === text.page).every((q) =>
        Math.min(q.rect[0], q.rect[2]) >= textParsed.rect[0] && Math.min(q.rect[1], q.rect[3]) >= textParsed.rect[1]
        && Math.max(q.rect[0], q.rect[2]) <= textParsed.rect[2] && Math.max(q.rect[1], q.rect[3]) <= textParsed.rect[3]));

    const anchor = document.querySelector('.pdf-mark[data-highlight-id="' + id + '"]');
    let rowShown = false;
    if (anchor) {
      menu.openMarkMenuWith(anchor, id, api.DOCUMENT_MARK_HANDLERS, record?.color);
      const row = document.querySelector(".mark-menu .mark-menu-location");
      rowShown = Boolean(row && !row.hidden);
      menu.closeMarkMenu();
    }

    // The Markdown export saves it as a picture in assets/ and points the
    // note at it, the way the PDF and Word exports picture it.
    let mdCrop = { pictures: 0, failed: 0, linked: false, picture: false };
    if (ref) {
      const assets = await import("/src/export/markdown-assets.js?v=__BUILD__");
      const zipLite = await import("/src/backup/zip-lite.js?v=__BUILD__");
      const bundled = await assets.bundleMarkdownExport({ markdown: "A figure:\\n\\n" + ref + "\\n", baseName: "crop", renderCrops: true });
      const archive = await zipLite.LiteZip.loadAsync(bundled.bytes);
      const md = await archive.files["crop/crop.md"]?.async("string");
      const pngName = Object.keys(archive.files).find((name) => /^crop\\/assets\\/0001-page-\\d+-crop\\.(?:jpg|png|webp)$/.test(name));
      const png = pngName ? await archive.files[pngName].async("uint8array") : null;
      mdCrop = {
        pictures: bundled.pictures, failed: bundled.failed,
        linked: Boolean(md && pngName && md.includes("](" + pngName.slice("crop/".length) + ")")),
        // JPEG (FF D8) is what the region renderer encodes; PNG would do too.
        picture: Boolean(png && png.length > 200 && ((png[0] === 0xff && png[1] === 0xd8) || (png[0] === 0x89 && png[1] === 0x50)))
      };
    }

    // Pasted into the note, it renders — and carries a grip.
    const originalNotes = api.state.notes || "";
    // In FRONT of what is there: this deck's note is its highlight-notes block
    // and nothing else, and text after that block is not part of the body the
    // Notes view reads (see readerNotesBody).
    api.state.notes = "A figure:\\n\\n" + ref + "\\n\\n" + originalNotes;
    if (api.isNotesEditing()) api.resetNotesEditingUI();
    api.setViewMode("notes");
    let wrapper = null;
    for (let i = 0; i < 100; i += 1) {
      wrapper = document.querySelector("#notesView .pdf-region-embed:not(.is-loading)");
      if (wrapper?.querySelector(".pdf-region-resize-handle")) break;
      await settle(50);
    }
    const handle = wrapper?.querySelector(".pdf-region-resize-handle") || null;
    let startWidth = 0;
    let savedWidth = null;
    let renderedWidth = 0;
    if (handle) {
      wrapper.scrollIntoView({ block: "center" });
      await settle(50);
      startWidth = Math.round(wrapper.getBoundingClientRect().width);
      const h = handle.getBoundingClientRect();
      const at = (dx) => ({ clientX: h.left + h.width / 2 + dx, clientY: h.top + h.height / 2 });
      const send = (type, dx) => handle.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId: 7, isPrimary: true, button: 0, ...at(dx)
      }));
      send("pointerdown", 0);
      send("pointermove", -60);
      send("pointerup", -60);
      await settle(100);
      const match = (api.state.notes || "").match(/pdfref:[^)]*::(\\d+)\\)/);
      savedWidth = match ? Number(match[1]) : null;
      for (let i = 0; i < 100; i += 1) {
        const next = document.querySelector("#notesView .pdf-region-embed:not(.is-loading)");
        renderedWidth = next ? Math.round(next.getBoundingClientRect().width) : 0;
        if (next && next !== wrapper && renderedWidth) break;
        await settle(50);
      }
    }
    api.state.notes = originalNotes;

    // Ctrl Ctrl: from the Notes back to the paper, and back again. A Ctrl+C
    // in between two lone Ctrl presses is not a double tap.
    // Dispatched at the window, where the detector listens — a document-level
    // shortcut never sees these, so the stray "c" copies nothing.
    const key = (type, k) => window.dispatchEvent(new KeyboardEvent(type, { key: k, ctrlKey: type === "keydown", bubbles: true }));
    const tap = () => { key("keydown", "Control"); key("keyup", "Control"); };
    await settle(450);
    const before = api.state.viewMode;
    tap(); tap();
    await settle(150);
    const afterFirst = api.state.viewMode;
    await settle(450);
    tap(); tap();
    await settle(150);
    const afterSecond = api.state.viewMode;
    await settle(450);
    key("keydown", "Control"); key("keydown", "c"); key("keyup", "Control");
    tap();
    await settle(150);
    const afterCopy = api.state.viewMode;
    await settle(450);
    api.setViewMode("document");
    await settle(100);

    return {
      ref, regionRefMatches, textRef, textRefContains, rowShown, mdCrop,
      embedShown: Boolean(wrapper), gripShown: Boolean(handle),
      startWidth, savedWidth, renderedWidth,
      before, afterFirst, afterSecond, afterCopy
    };
  }`, region.record.id) : null;

  if (location) {
    check("\"Copy location\" on a region gives its own box as a pdfref:",
      location.regionRefMatches, location.ref || "no ref");
    check("...a text highlight's location contains every quad it has",
      location.textRefContains, location.textRef || "no text highlight to test");
    check("...and the row is offered on the paper's mark menu", location.rowShown);
    check("the Markdown export saves a region's crop as a picture in assets/ and links it",
      location.mdCrop.pictures === 1 && location.mdCrop.failed === 0 && location.mdCrop.linked && location.mdCrop.picture,
      JSON.stringify(location.mdCrop));
    check("a location pasted into the Notes renders with a resize grip",
      location.embedShown && location.gripShown,
      `embed=${location.embedShown} grip=${location.gripShown}`);
    check("...and a drag on the grip is written back into the note",
      location.savedWidth === location.startWidth - 60 && Math.abs(location.renderedWidth - location.savedWidth) <= 1,
      `start=${location.startWidth} saved=${location.savedWidth} rendered=${location.renderedWidth}`);
    check("Ctrl Ctrl flips to the previous view and back",
      location.before === "notes" && location.afterFirst === "document" && location.afterSecond === "notes",
      `${location.before} → ${location.afterFirst} → ${location.afterSecond}`);
    check("...but a Ctrl+C before a lone Ctrl is not a double tap",
      location.afterCopy === location.afterSecond, `after=${location.afterCopy}`);
  }

  // ── 7b-ii. A region saved as a file, and shown without its colour ────────
  //
  // The mark menu on a region offers "Save as image" and "Save as PDF" (and a
  // sentence offers neither). The image is a picture of the box; the PDF is the
  // paper's own page cropped to it, so it opens as one page exactly the box's
  // size in points. And a region shown anywhere but the paper carries no
  // highlight colour: the embed's edge used to be the 2px outline in the
  // region's own colour.
  const saved = region.record ? await page.evaluate(`async (id) => {
    const { api, settle } = window.__recall;
    const menu = await import("/src/notes/mark-menu.js?v=__BUILD__");
    const download = await import("/src/documents/pdf-region-download.js?v=__BUILD__");
    const colors = await import("/src/format/highlight-colors.js?v=__BUILD__");
    const records = api.state.meta?.pdfHighlights || [];
    const record = records.find((r) => r.id === id) || null;
    const rect = record.quads[0].rect.map(Number);
    const rw = Math.abs(rect[2] - rect[0]);
    const rh = Math.abs(rect[3] - rect[1]);

    api.setViewMode("document");
    await settle(150);
    const rowsFor = (rid) => {
      const r = records.find((x) => x.id === rid);
      const anchor = document.querySelector('.pdf-mark[data-highlight-id="' + rid + '"]');
      if (!anchor) return null;
      menu.openMarkMenuWith(anchor, rid, api.DOCUMENT_MARK_HANDLERS, r?.color);
      const shown = (cls) => { const b = document.querySelector(".mark-menu .mark-menu-" + cls); return Boolean(b && !b.hidden); };
      const out = { image: shown("saveImage"), pdf: shown("savePdf") };
      menu.closeMarkMenu();
      return out;
    };
    const regionRows = rowsFor(id);
    const text = records.find((r) => r.kind !== "area" && r.kind !== "ink" && r.quads?.length) || null;
    const textRows = text ? rowsFor(text.id) : null;

    // Every download goes through an <a download> click; catch them instead.
    const caught = [];
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) caught.push({ name: this.download, href: this.href });
      else click.call(this);
    };
    let image = null;
    let pdf = null;
    try {
      await download.downloadRegionImage(record);
      const png = caught.find((c) => c.name.endsWith(".png"));
      if (png) {
        const blob = await (await fetch(png.href)).blob();
        const bitmap = await createImageBitmap(blob);
        image = { name: png.name, type: blob.type, w: bitmap.width, h: bitmap.height };
      }
      if (window.PDFLib) {
        await download.downloadRegionPdf(record);
        const file = caught.find((c) => c.name.endsWith(".pdf"));
        if (file) {
          const bytes = new Uint8Array(await (await fetch(file.href)).arrayBuffer());
          const doc = await window.pdfjsLib.getDocument({ data: bytes, isEvalSupported: false }).promise;
          const p = await doc.getPage(1);
          const vp = p.getViewport({ scale: 1 });
          const canvas = document.createElement("canvas");
          canvas.width = Math.ceil(vp.width * 2);
          canvas.height = Math.ceil(vp.height * 2);
          const ctx = canvas.getContext("2d");
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await p.render({ canvasContext: ctx, viewport: p.getViewport({ scale: 2 }) }).promise;
          const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          let inked = 0;
          for (let i = 0; i < data.length; i += 4) if (data[i] < 200 || data[i + 1] < 200 || data[i + 2] < 200) inked += 1;
          const textItems = (await p.getTextContent()).items.length;
          pdf = { name: file.name, pages: doc.numPages, w: vp.width, h: vp.height, inked, textItems };
        }
      }
    } finally {
      HTMLAnchorElement.prototype.click = click;
    }

    // The same region, pasted into the Notes: its edge is the page, not the
    // highlight's outline.
    const originalNotes = api.state.notes || "";
    const embedMod = await import("/src/documents/pdf-region-embed.js?v=__BUILD__");
    // Given a width of its own on purpose: a rendered block is cached by its
    // source, and 7c needs the plain ref painted afresh at the phone's density.
    api.state.notes = "A figure:\\n\\n" + embedMod.pdfRegionRefMarkdown(record.page, rect, record.pdfId, 300) + "\\n\\n" + originalNotes;
    if (api.isNotesEditing()) api.resetNotesEditingUI();
    api.setViewMode("notes");
    let canvas = null;
    for (let i = 0; i < 100; i += 1) {
      canvas = document.querySelector("#notesView .pdf-region-embed:not(.is-loading) canvas");
      if (canvas) break;
      await settle(50);
    }
    let edge = null;
    if (canvas) {
      const hex = colors.MARK_HIGHLIGHT_HEX[record.color] || colors.MARK_HIGHLIGHT_HEX.yellow;
      const want = [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16));
      const ctx = canvas.getContext("2d");
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const near = (i) => Math.abs(data[i] - want[0]) < 40 && Math.abs(data[i + 1] - want[1]) < 40 && Math.abs(data[i + 2] - want[2]) < 40;
      // A frame is a ring round ALL FOUR edges. A text highlight inside the
      // box (there is one, from the colour pressed on it above) may touch one
      // edge — so what is asked is whether every edge is tinted, edge by edge.
      const ring = Math.max(2, Math.round(canvas.width / 200));
      const share = (xs, ys) => {
        let tinted = 0;
        let total = 0;
        for (const y of ys) for (const x of xs) { total += 1; if (near((y * canvas.width + x) * 4)) tinted += 1; }
        return total ? tinted / total : 0;
      };
      const range = (a, b) => Array.from({ length: Math.max(0, b - a) }, (_, i) => a + i);
      const allX = range(0, canvas.width);
      const allY = range(0, canvas.height);
      const edges = [
        share(allX, range(0, ring)),
        share(allX, range(canvas.height - ring, canvas.height)),
        share(range(0, ring), allY),
        share(range(canvas.width - ring, canvas.width), allY)
      ];
      edge = { edges: edges.map((v) => Math.round(v * 100)), framed: Math.min(...edges) > 0.5 };
    }
    api.state.notes = originalNotes;
    if (api.isNotesEditing()) api.resetNotesEditingUI();
    api.setViewMode("document");
    await settle(100);

    return { rw, rh, regionRows, textRows, image, pdf, edge, hasPdfLib: Boolean(window.PDFLib) };
  }`, region.record.id) : null;

  if (saved) {
    check("a region's mark menu offers Save as image and Save as PDF",
      saved.regionRows?.image && saved.regionRows?.pdf, JSON.stringify(saved.regionRows));
    check("...and a text highlight's offers neither",
      saved.textRows ? !saved.textRows.image && !saved.textRows.pdf : true,
      saved.textRows ? JSON.stringify(saved.textRows) : "no text highlight to test");
    const ratio = saved.image ? saved.image.w / saved.image.h : 0;
    check("Save as image downloads a PNG the region's shape, at print resolution",
      saved.image?.type === "image/png" && Math.abs(ratio - saved.rw / saved.rh) < 0.05
        && saved.image.w >= Math.min(saved.rw * 3, 1000),
      saved.image ? `${saved.image.name} ${saved.image.w}×${saved.image.h} (box ${Math.round(saved.rw)}×${Math.round(saved.rh)}pt)` : "nothing downloaded");
    if (saved.hasPdfLib) {
      check("Save as PDF downloads one page exactly the region's size",
        saved.pdf?.pages === 1 && Math.abs(saved.pdf.w - saved.rw) < 1 && Math.abs(saved.pdf.h - saved.rh) < 1,
        saved.pdf ? `${saved.pdf.name} ${saved.pdf.w.toFixed(1)}×${saved.pdf.h.toFixed(1)}pt` : "nothing downloaded");
      check("...holding the paper's own content (real text, drawn)",
        saved.pdf?.inked > 0 && saved.pdf?.textItems > 0,
        saved.pdf ? `${saved.pdf.inked} inked px, ${saved.pdf.textItems} text item(s)` : "");
    } else {
      notes.push("Save as PDF not exercised: pdf-lib was not available");
    }
    check("a region pasted into the Notes carries no frame in its own colour",
      saved.edge && !saved.edge.framed,
      saved.edge ? `% of each edge in the region's colour: ${saved.edge.edges.join(", ")}` : "no embed rendered");
  }

  // ── 7b-iii. ...and every picture of it keeps what is drawn inside it ──────
  //
  // A region pictured anywhere — pasted into the Notes, zoomed, saved as an
  // image or a PDF — shows the reader's annotations inside the box: a text
  // highlight (blue here), pen ink (red), and a typed block. Only the region's
  // own frame is left off. The PDF keeps the paper vector, draws the highlight
  // and ink as vector paths, the block as an image, and carries the file's OWN
  // annotations that touch the box (a Highlight and its Popup) while dropping
  // what does not belong (a Link). All three marks are taken off again after,
  // so nothing later in this file sees them.
  const annotated = region.record ? await page.evaluate(`async (id) => {
    const { api, settle } = window.__recall;
    const embed = await import("/src/documents/pdf-region-embed.js?v=__BUILD__");
    const download = await import("/src/documents/pdf-region-download.js?v=__BUILD__");
    const strokes = await import("/src/format/ink-strokes.js?v=__BUILD__");
    const records = api.state.meta?.pdfHighlights || [];
    const record = records.find((r) => r.id === id);
    const rect = record.quads[0].rect.map(Number);
    const [x0, y0, x1, y1] = rect;
    const w = x1 - x0;
    const h = y1 - y0;
    const paper = { ...(record.doc ? { doc: record.doc } : {}), ...(record.pdfId ? { pdfId: record.pdfId } : {}) };
    const now = Date.now();
    const blueRect = [x0 + w * 0.05, y0 + h * 0.55, x0 + w * 0.45, y0 + h * 0.8];
    const inkPts = [x0 + w * 0.08, y0 + h * 0.15, 0.6, x0 + w * 0.3, y0 + h * 0.35, 0.6, x0 + w * 0.45, y0 + h * 0.2, 0.6];
    const blockBox = { x: x0 + w * 0.55, y: y0 + h * 0.1, w: Math.min(w * 0.4, Math.max(95, w * 0.4)), h: Math.max(40, h * 0.5) };
    const originalMarks = api.state.meta.pdfHighlights;
    const originalBlocks = api.state.meta.pdfBlocks;
    const withMarks = (on) => {
      api.state.meta = {
        ...api.state.meta,
        pdfHighlights: on ? originalMarks.concat([
          { id: "check-blue", color: "blue", page: record.page, anchor: null, focus: null, text: "", quads: [{ page: record.page, rect: blueRect }], at: now, ...paper },
          { id: "check-ink", color: "pink", page: record.page, anchor: null, focus: null, text: "", kind: "ink",
            quads: [{ page: record.page, rect: [inkPts[0] - 4, inkPts[4] - 4, inkPts[6] + 4, inkPts[4] + 4] }],
            ink: { v: 1, s: strokes.encodeInkStrokes([{ w: 6, c: "red", p: inkPts }]) }, at: now, ...paper }
        ]) : originalMarks,
        pdfBlocks: on ? (originalBlocks || []).concat([
          { id: "check-block", page: record.page, ...blockBox, z: 0, md: "**Boxed words**", style: { fill: "green" }, at: now, ...paper }
        ]) : originalBlocks
      };
    };
    // Pictures of the same box at the same size, with the marks and without.
    // The paper is not white (the fixture's is cream), so what is measured is
    // how much each mark CHANGED the picture, not an absolute colour.
    const shifted = (a, b, test) => {
      if (!a || !b || a.w !== b.w || a.h !== b.h) return -1;
      let n = 0;
      for (let i = 0; i < a.data.length; i += 4) if (test(a.data, b.data, i)) n += 1;
      return n;
    };
    const towardBlue = (m, p, i) => (m[i + 2] - m[i]) - (p[i + 2] - p[i]) > 20;
    // Pens are themed (#dc2626 on a light theme, #f87171 on a dark one).
    const towardRed = (m, p, i) => m[i] > 150 && (m[i] - m[i + 1]) - (p[i] - p[i + 1]) > 60;
    const pixelsOfCanvas = (c) => ({ w: c.width, h: c.height, data: c.getContext("2d").getImageData(0, 0, c.width, c.height).data });
    const pixelsOf = async (blob) => {
      const bitmap = await createImageBitmap(blob);
      const c = document.createElement("canvas");
      c.width = bitmap.width; c.height = bitmap.height;
      c.getContext("2d").drawImage(bitmap, 0, 0);
      return pixelsOfCanvas(c);
    };
    const renderPdf = async (bytes) => {
      const doc = await window.pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
      const p = await doc.getPage(1);
      const vp = p.getViewport({ scale: 3 });
      const c = document.createElement("canvas");
      c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
      await p.render({ canvasContext: ctx, viewport: vp }).promise;
      return { pixels: pixelsOfCanvas(c), textItems: (await p.getTextContent()).items.length };
    };
    // How much of the block's own box changed.
    const blockChange = (a, b) => {
      if (!a || !b || a.w !== b.w) return 0;
      const sx = a.w / w;
      const sy = a.h / h;
      const left = Math.round((blockBox.x - x0) * sx);
      const top = Math.round((y1 - (blockBox.y + blockBox.h)) * sy);
      const right = Math.min(a.w, Math.round((blockBox.x + blockBox.w - x0) * sx));
      const bottom = Math.min(a.h, Math.round((y1 - blockBox.y) * sy));
      let changed = 0;
      let total = 0;
      for (let y = top; y < bottom; y += 2) for (let x = left; x < right; x += 2) {
        const i = (y * a.w + x) * 4;
        total += 1;
        if (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]) > 30) changed += 1;
      }
      return total ? changed / total : 0;
    };

    const caught = [];
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) caught.push({ name: this.download, href: this.href });
      else click.call(this);
    };
    const fetchCaught = async (ext) => {
      const file = caught.filter((c) => c.name.endsWith(ext)).pop();
      return file ? (await fetch(file.href)).blob() : null;
    };
    const out = { hasHtmlToImage: Boolean(window.htmlToImage), hasPdfLib: Boolean(window.PDFLib) };
    try {
      // The image.
      withMarks(false);
      await download.downloadRegionImage(record);
      const bare = await fetchCaught(".png");
      withMarks(true);
      await download.downloadRegionImage(record);
      const marked = await fetchCaught(".png");
      const a = marked ? await pixelsOf(marked) : null;
      const b = bare ? await pixelsOf(bare) : null;
      out.image = a && b ? { blue: shifted(a, b, towardBlue), red: shifted(a, b, towardRed), block: blockChange(a, b) } : null;

      // The zoom's crop (a bare pdfref:, so the region's own frame is found by
      // its box).
      const source = embed.regionSource(record);
      const pdfPage = await embed.regionPdfPage(source, record.page);
      withMarks(false);
      const zoomBare = pixelsOfCanvas(await embed.renderRegionCrop(pdfPage, rect, 2, source, { excludeRect: rect }));
      withMarks(true);
      const zoomMarked = pixelsOfCanvas(await embed.renderRegionCrop(pdfPage, rect, 2, source, { excludeRect: rect }));
      out.zoom = { blue: shifted(zoomMarked, zoomBare, towardBlue), red: shifted(zoomMarked, zoomBare, towardRed) };

      // The PDF: rendered back through pdf.js, and its insides read with pdf-lib.
      if (window.PDFLib) {
        withMarks(false);
        await download.downloadRegionPdf(record);
        const pdfBare = await fetchCaught(".pdf");
        withMarks(true);
        await download.downloadRegionPdf(record);
        const pdfMarked = await fetchCaught(".pdf");
        if (pdfBare && pdfMarked) {
          const markedBytes = new Uint8Array(await pdfMarked.arrayBuffer());
          const m = await renderPdf(markedBytes);
          const p = await renderPdf(new Uint8Array(await pdfBare.arrayBuffer()));
          const { PDFDocument, PDFName, PDFDict } = window.PDFLib;
          const countImages = async (bytes) => {
            const lib = await PDFDocument.load(bytes);
            const xobjects = lib.getPage(0).node.Resources()?.lookupMaybe(PDFName.of("XObject"), PDFDict);
            return xobjects ? xobjects.keys().filter((k) => xobjects.lookup(k)?.dict?.get(PDFName.of("Subtype"))?.toString() === "/Image").length : 0;
          };
          out.pdf = {
            blue: shifted(m.pixels, p.pixels, towardBlue), red: shifted(m.pixels, p.pixels, towardRed),
            images: (await countImages(markedBytes)) - (await countImages(new Uint8Array(await pdfBare.arrayBuffer()))),
            textItems: m.textItems
          };
        }

        // The file's own annotations: a paper made here with a Highlight (and
        // its Popup) inside the box, and a Link and another Highlight outside.
        const { PDFDocument, PDFName, PDFString } = window.PDFLib;
        const made = await PDFDocument.create();
        const pg = made.addPage([600, 800]);
        pg.drawText("A figure with somebody else's highlight on it", { x: 60, y: 200, size: 12 });
        const ctxObj = made.context;
        const hlRef = ctxObj.register(ctxObj.obj({ Type: "Annot", Subtype: "Highlight", Rect: [60, 195, 300, 215],
          QuadPoints: [60, 215, 300, 215, 60, 195, 300, 195], C: [1, 1, 0], Contents: PDFString.of("theirs") }));
        const popRef = ctxObj.register(ctxObj.obj({ Type: "Annot", Subtype: "Popup", Rect: [320, 195, 420, 260], Parent: hlRef }));
        const linkRef = ctxObj.register(ctxObj.obj({ Type: "Annot", Subtype: "Link", Rect: [60, 230, 200, 245], Border: [0, 0, 0] }));
        const farRef = ctxObj.register(ctxObj.obj({ Type: "Annot", Subtype: "Highlight", Rect: [60, 700, 300, 720],
          QuadPoints: [60, 720, 300, 720, 60, 700, 300, 700], C: [0, 1, 0] }));
        pg.node.set(PDFName.of("Annots"), ctxObj.obj([hlRef, popRef, linkRef, farRef]));
        const cropped = await download.cropPdfToRegion(await made.save(), 1, [40, 150, 340, 300]);
        const back = await PDFDocument.load(cropped);
        const annots = back.getPage(0).node.Annots();
        const kinds = [];
        for (let i = 0; i < (annots ? annots.size() : 0); i += 1) {
          kinds.push(annots.lookup(i).get(PDFName.of("Subtype")).toString().slice(1));
        }
        out.fileAnnots = kinds.sort();
      }
    } finally {
      HTMLAnchorElement.prototype.click = click;
    }

    // Pasted into the Notes, with the marks and without: the canvas carries the highlight
    // and the ink, and the block is live DOM inside the embed.
    const originalNotes = api.state.notes || "";
    const embedFor = async (on, width) => {
      withMarks(on);
      // The alt text is the only difference between the two, so each is its
      // own rendered block at the same size.
      const ref = embed.pdfRegionRefMarkdown(record.page, rect, record.pdfId, width).replace("![]", on ? "![marked]" : "![bare]");
      api.state.notes = "Annotated:\\n\\n" + ref + "\\n\\n" + originalNotes;
      if (api.isNotesEditing()) api.resetNotesEditingUI();
      api.setViewMode("notes");
      let wrapper = null;
      for (let i = 0; i < 100; i += 1) {
        wrapper = document.querySelector("#notesView .pdf-region-embed:not(.is-loading)");
        if (wrapper?.dataset.pdfRef?.includes(":" + width + ")") && (!on || wrapper.querySelector(".pdf-region-embed-blocks .pdf-block"))) break;
        await settle(50);
      }
      const canvas = wrapper?.querySelector("canvas");
      return canvas ? { pixels: pixelsOfCanvas(canvas), block: Boolean(wrapper.querySelector(".pdf-region-embed-blocks .pdf-block")) } : null;
    };
    const embedMarked = await embedFor(true, 310);
    const embedBare = await embedFor(false, 310);
    if (embedMarked && embedBare) {
      out.embed = {
        blue: shifted(embedMarked.pixels, embedBare.pixels, towardBlue),
        red: shifted(embedMarked.pixels, embedBare.pixels, towardRed),
        block: embedMarked.block
      };
    }
    api.state.notes = originalNotes;
    if (api.isNotesEditing()) api.resetNotesEditingUI();

    // A list picture is drawn again once the page gains a mark.
    withMarks(false);
    const thumbA = await embed.renderRegionImage(record);
    withMarks(true);
    const thumbB = await embed.renderRegionImage(record);
    out.thumbRedrawn = Boolean(thumbA && thumbB && thumbA !== thumbB);

    withMarks(false);
    api.setViewMode("document");
    await settle(150);
    return out;
  }`, region.record.id) : null;

  if (annotated) {
    if (annotated.image) {
      check("a region saved as an image keeps a text highlight inside it", annotated.image.blue > 200, `${annotated.image.blue} px turned blue`);
      check("...and the pen ink inside it", annotated.image.red > 200, `${annotated.image.red} px turned red`);
      if (annotated.hasHtmlToImage) {
        check("...and the typed block inside it", annotated.image.block > 0.3, `${Math.round(annotated.image.block * 100)}% of the block's box changed`);
      } else {
        notes.push("block-in-a-picture not exercised: html-to-image was not available");
      }
    } else {
      check("a region saved as an image keeps its annotations", false, "nothing downloaded");
    }
    check("the zoom's picture keeps the highlight and the ink",
      annotated.zoom?.blue > 200 && annotated.zoom?.red > 100, JSON.stringify(annotated.zoom));
    if (annotated.hasPdfLib) {
      check("a region saved as a PDF draws the highlight and the ink over the paper",
        annotated.pdf?.blue > 200 && annotated.pdf?.red > 100, JSON.stringify(annotated.pdf));
      check("...keeps the paper's own text as text", annotated.pdf?.textItems > 0, `${annotated.pdf?.textItems} text item(s)`);
      if (annotated.hasHtmlToImage) {
        check("...and carries the typed block as an image", annotated.pdf?.images === 1, `${annotated.pdf?.images} more image XObject(s) than without it`);
      }
      check("...and keeps the file's own annotations in the box, dropping links and the rest",
        JSON.stringify(annotated.fileAnnots) === JSON.stringify(["Highlight", "Popup"]), JSON.stringify(annotated.fileAnnots));
    }
    check("a region pasted into the Notes shows the highlight and the ink inside it",
      annotated.embed?.blue > 100 && annotated.embed?.red > 50, JSON.stringify(annotated.embed));
    check("...and the typed block, as live content over the page", annotated.embed?.block === true);
    check("a list picture of the region is redrawn when the page gains a mark", annotated.thumbRedrawn);
  }


  // ── 7c. A region embed on a phone: its buttons, its fit, Zoom and go-to ──
  //
  // "There is no option to go to that PDF location", and "the captured region
  // looks too small on mobile". Both are about the rendered picture of a
  // pdfref:, so both are asserted on one: it carries a "p. N ↗" and a "Zoom";
  // at a phone's width it fills the column with its whole box visible — width
  // and height both follow the box's REAL width, which is what a fixed 420px
  // and a fixed height got wrong — and each button does what it says.
  const embedPhone = region.record ? await (async () => {
    // The phone first, so the embed is painted at the phone's own density.
    await emulatePhone(page, { width: 375, height: 812 });
    const setup = await page.evaluate(`async (id) => {
      const { api, settle } = window.__recall;
      const embed = await import("/src/documents/pdf-region-embed.js?v=__BUILD__");
      const record = (api.state.meta?.pdfHighlights || []).find((r) => r.id === id) || null;
      const ref = record ? embed.pdfRegionRefForRecord(record) : null;
      window.__regionOriginalNotes = api.state.notes || "";
      api.state.notes = "A figure:\\n\\n" + ref + "\\n\\n" + window.__regionOriginalNotes;
      if (api.isNotesEditing()) api.resetNotesEditingUI();
      api.setViewMode("notes");
      let wrapper = null;
      for (let i = 0; i < 100; i += 1) {
        wrapper = document.querySelector("#notesView .pdf-region-embed:not(.is-loading)");
        if (wrapper?.querySelector(".pdf-region-embed-btn")) break;
        await settle(50);
      }
      const buttons = wrapper ? Array.from(wrapper.querySelectorAll(".pdf-region-embed-btn")).map((b) => b.textContent) : [];
      return { ref, buttons, page: record?.page || null };
    }`, region.record.id);
    const measured = await page.evaluate(`async (ref) => {
      const { api, settle } = window.__recall;
      const embed = await import("/src/documents/pdf-region-embed.js?v=__BUILD__");
      await settle(500);
      const wrapper = document.querySelector("#notesView .pdf-region-embed:not(.is-loading)");
      if (!wrapper) return { error: "no embed on the phone" };
      wrapper.scrollIntoView({ block: "center" });
      await settle(200);
      const parsed = embed.parsePdfRef(ref.slice(4, -1));
      const quadW = Math.abs(parsed.rect[2] - parsed.rect[0]);
      const quadH = Math.abs(parsed.rect[3] - parsed.rect[1]);
      const box = wrapper.getBoundingClientRect();
      const column = wrapper.parentElement.getBoundingClientRect().width;
      const group = wrapper.querySelector(".pdf-region-embed-page");
      const canvas = group?.querySelector("canvas");
      const k = Number((group?.style.transform.match(/scale\\(([^)]+)\\)/) || [])[1]);
      // The page's own width in points, off pdf.js — the render scale is the
      // page group's CSS width over it, and the crop's rendered width is the
      // quad's width at that scale.
      const doc = api.currentPdfDocument();
      const pdfPage = doc ? await doc.getPage(parsed.page) : null;
      const pageW = pdfPage ? pdfPage.getViewport({ scale: 1 }).width : 0;
      const renderScale = pageW ? parseFloat(group.style.width) / pageW : 0;
      const shownCropWidth = k * quadW * renderScale;
      return {
        defaultWidth: wrapper.classList.contains("is-default-width"),
        width: Math.round(box.width), height: Math.round(box.height), column: Math.round(column),
        aspectWanted: quadH / quadW, aspectShown: box.height / box.width,
        shownCropWidth: Math.round(shownCropWidth), innerWidth: wrapper.clientWidth,
        sharp: canvas ? canvas.width > parseFloat(canvas.style.width) : false
      };
    }`, setup.ref);
    const zoom = await page.evaluate(`async () => {
      const { settle } = window.__recall;
      const wrapper = document.querySelector("#notesView .pdf-region-embed:not(.is-loading)");
      const button = Array.from(wrapper?.querySelectorAll(".pdf-region-embed-btn") || []).find((b) => b.textContent === "Zoom");
      if (!button) return { opened: false };
      button.click();
      const modal = document.getElementById("diagramModal");
      for (let i = 0; i < 100 && modal.hidden; i += 1) await settle(50);
      await settle(150);
      const img = document.querySelector("#diagramModalBody img");
      const result = { opened: !modal.hidden, natural: img?.naturalWidth || 0, shown: wrapper.clientWidth };
      document.getElementById("diagramModal").querySelector("[data-diagram-close], .diagram-modal-close, #closeDiagramBtn")?.click();
      if (!modal.hidden) { const m = await import("/src/render/diagram-zoom.js?v=__BUILD__"); m.closeDiagramModal(); }
      await settle(100);
      result.closed = modal.hidden;
      return result;
    }`);
    const goTo = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      const wrapper = document.querySelector("#notesView .pdf-region-embed:not(.is-loading)");
      const button = Array.from(wrapper?.querySelectorAll(".pdf-region-embed-btn") || []).find((b) => b.textContent.startsWith("p. "));
      if (!button) return { pressed: false };
      button.click();
      let flash = null;
      for (let i = 0; i < 120; i += 1) {
        flash = document.querySelector(".pdf-page .pdf-region-flash");
        if (api.state.viewMode === "document" && flash) break;
        await settle(50);
      }
      const pageEl = flash?.closest(".pdf-page");
      const view = document.getElementById("documentView").getBoundingClientRect();
      const box = flash?.getBoundingClientRect();
      const onScreen = Boolean(box && box.bottom > view.top && box.top < view.bottom);
      api.state.notes = window.__regionOriginalNotes;
      return {
        pressed: true, viewMode: api.state.viewMode, flashed: Boolean(flash),
        flashPage: pageEl ? Number(pageEl.dataset.pageNumber) : null, onScreen
      };
    }`);
    await page.call("Emulation.setTouchEmulationEnabled", { enabled: false });
    await page.call("Emulation.setDeviceMetricsOverride", {
      width: 1280, height: 900, deviceScaleFactor: 1, mobile: false
    });
    await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      api.setViewMode("document");
      await settle(300);
    }`);
    return { setup, measured, zoom, goTo };
  })() : null;

  if (embedPhone) {
    const { setup, measured, zoom, goTo } = embedPhone;
    check("a region embed carries a go-to and a Zoom button",
      setup.buttons.length === 2 && setup.buttons[0] === `p. ${setup.page} \u2197` && setup.buttons[1] === "Zoom",
      JSON.stringify(setup.buttons));
    check("...on a phone, an unresized region fills the column",
      !measured.error && measured.defaultWidth && Math.abs(measured.width - measured.column) <= 2,
      measured.error || `width=${measured.width} column=${measured.column}`);
    check("...its height follows that width (the whole box, not a clipped one)",
      !measured.error && Math.abs(measured.aspectShown / measured.aspectWanted - 1) < 0.03,
      measured.error || `shown=${measured.aspectShown?.toFixed(3)} wanted=${measured.aspectWanted?.toFixed(3)}`);
    check("...and the render is scaled to the box's real width",
      !measured.error && Math.abs(measured.shownCropWidth - measured.innerWidth) <= 2,
      measured.error || `crop=${measured.shownCropWidth} box=${measured.innerWidth}`);
    check("...painted at the screen's pixel density", Boolean(measured.sharp));
    check("Zoom opens the region full screen, at more than its on-page resolution",
      zoom.opened && zoom.natural > zoom.shown && zoom.closed,
      `opened=${zoom.opened} natural=${zoom.natural} shown=${zoom.shown} closed=${zoom.closed}`);
    check("\"p. N ↗\" opens the PDF on that page and shows the region there",
      goTo.pressed && goTo.viewMode === "document" && goTo.flashed && goTo.flashPage === setup.page && goTo.onScreen,
      `view=${goTo.viewMode} flashed=${goTo.flashed} page=${goTo.flashPage} onScreen=${goTo.onScreen}`);
  }

  // ── 8. A note printed under the page it belongs to ───────────────────────
  //
  // The Document surface's answer to the notes view's inline highlight notes.
  // The load-bearing assertion is the LAST one: the block is a sibling of the
  // page and never a child, because a .pdf-page's box is what every highlight
  // quad on it is measured against — a note that changed the page's height would
  // move every anchor on it, silently.
  const pageNotes = region.record ? await page.evaluate(`async (id) => {
    const { api, settle } = window.__recall;
    api.setDocumentHighlightNote(id, "A note on the figure, for the check.");
    await settle(120);
    const pageEl = document.querySelector('.pdf-page[data-page-number="2"]');
    const heightBefore = pageEl.offsetHeight;
    const badgesBefore = pageEl.querySelectorAll(".pdf-note-badge").length;
    api.setPdfPageNotesFlag(false);
    api.togglePdfPageNotes();
    await settle(200);
    const block = document.querySelector('.pdf-page-notes[data-page-number="2"]');
    const result = {
      badgesBefore,
      on: api.isPdfPageNotesOn(),
      blockExists: Boolean(block),
      blockIsSibling: block ? block.previousElementSibling === pageEl : false,
      blockText: block ? block.textContent : "",
      heightBefore,
      heightAfter: pageEl.offsetHeight,
      // The strip is matched to the paper, not to a fixed 760px, so a wide page
      // gets a wide strip and the columns have somewhere to go. Compared to the
      // page's own width rather than to a number, since that is the promise.
      blockWidth: block ? Math.round(block.getBoundingClientRect().width) : 0,
      pageWidth: Math.round(pageEl.getBoundingClientRect().width),
      // What multicol actually did. column-width is what makes it responsive,
      // and column-span:all on the head is what keeps the head across the whole
      // strip rather than down the first column. (No backticks in here: this
      // whole function is a template literal handed to CDP.)
      columnWidth: block ? getComputedStyle(block).columnWidth : "",
      // Capped at how many notes there are, so the ONE note on this page gets
      // the whole strip rather than a 260px column with three empty ones beside
      // it. Read off the block, since it is set per block.
      columnCount: block ? getComputedStyle(block).columnCount : "",
      noteCount: block ? block.querySelectorAll(".pdf-page-note").length : 0,
      noteWidth: block ? Math.round(block.querySelector(".pdf-page-note").getBoundingClientRect().width) : 0,
      headSpan: block ? getComputedStyle(block.querySelector(".pdf-page-notes-head")).columnSpan : "",
      noteBreak: block ? getComputedStyle(block.querySelector(".pdf-page-note")).breakInside : ""
    };
    // ...and off again, so the mode does not leak into anything after this.
    api.togglePdfPageNotes();
    await settle(150);
    result.removedWhenOff = !document.querySelector(".pdf-page-notes");
    return result;
  }`, region.record.id) : null;

  if (pageNotes) {
    check("an annotated highlight gets a numbered badge", pageNotes.badgesBefore > 0,
      `${pageNotes.badgesBefore} badge(s)`);
    check("the note prints under its page", pageNotes.blockExists && pageNotes.on,
      pageNotes.blockText.slice(0, 60));
    check("...as a SIBLING of the page, leaving its height alone",
      pageNotes.blockIsSibling && pageNotes.heightBefore === pageNotes.heightAfter,
      `sibling=${pageNotes.blockIsSibling} · page ${pageNotes.heightBefore}px → ${pageNotes.heightAfter}px`);
    check("...and goes away when the mode is turned off", pageNotes.removedWhenOff);

    // ── The ROW in the menu, driven as a reader drives it ─────────────────
    //
    // Everything above calls api.togglePdfPageNotes() directly, which is why
    // "the show inline note button in the PDF is essentially dead" was true of
    // a build where every one of those assertions passed. What was dead was the
    // feedback: styles/35-notes-menu.css hides .nhm-state and turns it back on
    // only inside .notes-head-more-menu, so this row's On/Off switch had never
    // been rendered — a mode toggle that looks identical before and after.
    const modeRow = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      api.setPdfPageNotesFlag(false);
      api.setViewMode("document");
      await settle(300);
      document.getElementById("documentMoreBtn").click();
      await settle(200);
      const row = document.querySelector('#documentMoreMenu [data-document-action="page-notes"]');
      const stateEl = row.querySelector(".nhm-state");
      const knob = row.querySelector(".nhm-switch");
      const read = () => {
        const cs = getComputedStyle(stateEl);
        return {
          pressed: row.getAttribute("aria-pressed"),
          display: cs.display,
          direction: cs.flexDirection,
          word: getComputedStyle(stateEl, "::before").content,
          knob: getComputedStyle(knob, "::after").transform,
          width: Math.round(stateEl.getBoundingClientRect().width)
        };
      };
      const before = read();
      row.click();
      await settle(500);
      const after = read();
      const printed = document.querySelectorAll(".pdf-page-notes").length;
      // ...and off again, so the mode does not leak into the shots below.
      row.click();
      await settle(300);
      document.getElementById("documentMoreBtn").click();
      await settle(100);
      return { before, after, printed };
    }`);

    check("the ⋯ menu's 'Notes on the page' row shows a switch at all",
      modeRow.before.display !== "none" && modeRow.before.width > 20
        && modeRow.before.direction === "row",
      `display=${modeRow.before.display} direction=${modeRow.before.direction} ${modeRow.before.width}px`);
    check("...that says Off before the press and On after it",
      /off/i.test(modeRow.before.word) && /on/i.test(modeRow.after.word)
        && modeRow.before.pressed === "false" && modeRow.after.pressed === "true",
      `${modeRow.before.word} → ${modeRow.after.word}`);
    check("...with the knob actually moving",
      modeRow.before.knob !== modeRow.after.knob,
      `${modeRow.before.knob} → ${modeRow.after.knob}`);
    check("...and the press printing the notes it promised",
      modeRow.printed > 0, `${modeRow.printed} sheet(s)`);
    // The packing. One full-width row per note under a 900px page is a line of
    // text nobody wants to read and a page with five notes on it is a wall, so
    // the strip is a multicol flow now — and the three declarations below are
    // the whole of it. Asserted as computed style rather than by counting
    // columns, because how many columns fit is a function of the viewport and
    // the number of notes, and the check has one note on this page.
    check("...the strip is matched to the page, not to a fixed column",
      pageNotes.blockWidth > 0 && Math.abs(pageNotes.blockWidth - pageNotes.pageWidth) <= 2,
      `strip ${pageNotes.blockWidth}px vs page ${pageNotes.pageWidth}px`);
    check("...and packs its notes into columns",
      pageNotes.columnWidth === "260px" && pageNotes.headSpan === "all" && pageNotes.noteBreak === "avoid",
      `column-width=${pageNotes.columnWidth} head=${pageNotes.headSpan} note=${pageNotes.noteBreak}`);
    // Two halves of one promise. The cap is what stops a lone note being
    // stranded in a 260px column with three empty ones beside it; the width is
    // what says each note actually FILLS the column it was given, which
    // `width: auto` on a <button> quietly does not.
    const columns = Number(pageNotes.columnCount) || 1;
    check("...but never more columns than there are notes",
      columns === pageNotes.noteCount,
      `${pageNotes.noteCount} note(s), ${columns} column(s)`);
    check("...and each note fills the column it is in",
      pageNotes.noteWidth > (pageNotes.blockWidth / columns) * 0.75,
      `note ${pageNotes.noteWidth}px of ~${Math.round(pageNotes.blockWidth / columns)}px`);
  }

  // ── 8c. Typing into a note leaves the document where it was ─────────────
  //
  // "Whenever I'm editing the highlight the whole PDF rendering gets refreshed."
  //
  // Two mechanisms, both of them here. The editor autosaves on a 700ms debounce
  // and passes { rerender: false }, which the document side used to drop — so
  // every typing pause rebuilt the Highlights panel and every printed notes page
  // in the document. And refreshPdfPageNotes removed and re-created every block
  // whether or not its page's notes had moved.
  //
  // Asserted on NODE IDENTITY, which is the only honest way to ask "was this
  // rebuilt": a block that was torn down and built again renders the same text.
  const quiet = region.record ? await page.evaluate(`async (id) => {
    const { api, settle } = window.__recall;
    api.setPdfPageNotesFlag(false);
    api.togglePdfPageNotes();
    await settle(200);
    const pick = () => document.querySelector('.pdf-page-notes[data-page-number="2"]');
    const before = pick();
    if (!before) return { error: "no printed notes block to watch" };
    const badgeLayerBefore = document.querySelector('.pdf-page[data-page-number="2"] .pdf-badge-layer');
    // Two autosaves, exactly as typing produces them.
    api.setDocumentHighlightNote(id, "Typed once.", { rerender: false });
    await settle(80);
    api.setDocumentHighlightNote(id, "Typed twice, still typing.", { rerender: false });
    await settle(150);
    const sameAfterTyping = pick() === before;
    // ...and the one repaint the editor makes on the way out.
    api.repaintPdfPageNotes();
    await settle(150);
    const afterRepaint = pick();
    const result = {
      sameAfterTyping,
      textWhileTyping: before.textContent.indexOf("still typing") !== -1,
      rebuiltOnRepaint: afterRepaint !== before,
      textAfterRepaint: afterRepaint ? afterRepaint.textContent.indexOf("still typing") !== -1 : false,
      // A second repaint with nothing changed must not rebuild anything: that is
      // the signature guard, and it is what makes a highlight made on page 9 not
      // re-render the notes on every other page of the document.
      idleRebuilt: false,
      badgeLayerKept: false
    };
    api.repaintPdfPageNotes();
    await settle(150);
    result.idleRebuilt = pick() !== afterRepaint;
    result.badgeLayerKept = document.querySelector('.pdf-page[data-page-number="2"] .pdf-badge-layer') === badgeLayerBefore;
    api.setDocumentHighlightNote(id, "A note on the figure, for the check.");
    api.togglePdfPageNotes();
    await settle(150);
    return result;
  }`, region.record.id) : null;

  if (quiet) {
    if (quiet.error) throw new Error(quiet.error);
    check("typing into a note rebuilds nothing in the document",
      quiet.sameAfterTyping && !quiet.textWhileTyping,
      `same block=${quiet.sameAfterTyping}, block still shows the old text=${!quiet.textWhileTyping}`);
    check("...and the one repaint on close brings it up to date",
      quiet.rebuiltOnRepaint && quiet.textAfterRepaint);
    check("...while a repaint with nothing to say rebuilds nothing at all",
      !quiet.idleRebuilt && quiet.badgeLayerKept,
      `block rebuilt=${quiet.idleRebuilt}, badge layer kept=${quiet.badgeLayerKept}`);
  }

  // ── 8a. ...and the strip does not decide how wide the DOCUMENT is ────────
  //
  // "The PDFs are never by default taking 100% of width."
  //
  // .pdf-pages is `width: max-content`, because a page wider than the window has
  // to be scrollable to. max-content means the widest CHILD sizes it — and the
  // strip above is `columns: N 260px`, whose max-content contribution is
  // N × 260px plus the gaps. One page with two notes on it is 538px; one with
  // four is 1094px. On a 390px phone that made the page column two to three
  // screens wide, with the correctly-fitted page centred inside it and hanging
  // off to the right.
  //
  // Every fit-width check in this file passed while that happened, because none
  // of them ever turned the printed notes ON. This one does, and it measures the
  // page against the SCREEN — the one thing that does not move.
  const notesFit = [];
  for (const width of [360, 390]) {
    await emulatePhone(page, { width, height: 780 });
    const one = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      api.setViewMode("document");
      await api.openDocumentView({ force: true });
      await settle(600);
      // Four notes on ONE page, which is what it takes to reach four columns.
      // Fabricated quads rather than real selections: this is a layout question,
      // and every millimetre of it is decided by how many notes a page has.
      const made = [];
      for (let i = 0; i < 4; i += 1) {
        const y = 600 - i * 40;
        const record = api.addDocumentHighlight({
          page: 1,
          anchor: { page: 1, item: i, ch: 0 },
          focus: { page: 1, item: i, ch: 4 },
          text: "Fit width, with notes on, line " + (i + 1),
          quads: [{ page: 1, rect: [72, y - 12, 320, y] }]
        });
        if (record) made.push(record.id);
      }
      made.forEach((id, i) => api.setDocumentHighlightNote(id,
        "Note " + (i + 1) + " on page 1, long enough to want a column of its own."));
      api.setPdfPageNotesFlag(false);
      api.togglePdfPageNotes();
      await settle(400);
      const view = document.getElementById("documentView");
      const pageEl = document.querySelector('.pdf-page[data-page-number="1"]');
      const host = view.querySelector(":scope > .pdf-pages");
      const block = document.querySelector('.pdf-page-notes[data-page-number="1"]');
      const result = {
        notes: block ? block.querySelectorAll(".pdf-page-note").length : 0,
        screenWidth: Math.round(window.innerWidth),
        pageWidth: Math.round(pageEl.getBoundingClientRect().width),
        hostWidth: Math.round(host.getBoundingClientRect().width),
        blockWidth: block ? Math.round(block.getBoundingClientRect().width) : 0,
        scrollWidth: view.scrollWidth,
        clientWidth: view.clientWidth,
        // A sheet, not a strip: the paper's own shadow, and no accent rail.
        shadow: block ? getComputedStyle(block).boxShadow : "",
        // The type is a function of the paper's width, which is what stops the
        // notes reading as the document and the page as a thumbnail. Measured
        // by zooming rather than by parsing the declaration: what matters is
        // that a pinch takes the notes with it.
        typeAtFit: block ? parseFloat(getComputedStyle(block).fontSize) : 0
      };
      api.zoomDocument(1.6);
      await settle(300);
      const zoomed = document.querySelector('.pdf-page-notes[data-page-number="1"]');
      result.typeZoomedIn = zoomed ? parseFloat(getComputedStyle(zoomed).fontSize) : 0;
      result.pageZoomedIn = Math.round(document.querySelector('.pdf-page[data-page-number="1"]').getBoundingClientRect().width);
      result.blockZoomedIn = zoomed ? Math.round(zoomed.getBoundingClientRect().width) : 0;
      api.fitDocumentToWidth();
      await settle(300);
      // Put the deck back exactly as it was: the export checks below count the
      // annotated pages, and four more of them on page 1 would rewrite their
      // answers.
      api.togglePdfPageNotes();
      made.forEach((id) => api.removeDocumentHighlight(id));
      await settle(200);
      return result;
    }`);
    notesFit.push({ width, ...one });
  }

  // ── 9c-2. Selecting text on the paper, with a finger ─────────────────────
  //
  // The Document surface was the one reading surface in this app still using
  // the browser's own touch selection. src/notes/touch-selection.js opens with
  // why that is not good enough — a press gated behind the main thread, handles
  // drawn off a layout snapshot that every render invalidates, a hit-test that
  // resolves into padding at a block's edge — and every one of those is worse
  // over a PDF: the text layer is hundreds of absolutely-positioned transparent
  // spans over a canvas that repaints as the reader moves.
  //
  // Driven as real touch input through Input.dispatchTouchEvent, exactly as
  // tools/touch-selection-check.mjs drives it over a note, because a controller
  // the app implements is one a harness can actually drive.
  const touchStart = (x, y) => page.call("Input.dispatchTouchEvent", {
    type: "touchStart", touchPoints: [{ x, y, radiusX: 12, radiusY: 12, force: 1, id: 1 }]
  });
  const touchMove = (x, y) => page.call("Input.dispatchTouchEvent", {
    type: "touchMove", touchPoints: [{ x, y, radiusX: 12, radiusY: 12, force: 1, id: 1 }]
  });
  const touchEnd = () => page.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));

  const armed = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.setViewMode("document");
    await api.whenDocumentPageReady(1);
    // Put page 1 on screen before measuring anything off it. The section above
    // scrolls the document around, and a span whose rect is off the top of the
    // viewport gives coordinates that Input.dispatchTouchEvent delivers to
    // nothing at all.
    api.scrollToDocumentPage(1, 0, { smooth: false });
    await settle(400);
    // Awake while a span is picked (a sleeping layer is not hit-tested), then
    // asleep again, as the reader finds it: the press itself has to wake it.
    api.wakeDocumentPageText(1);
    // ...and pick a span the point actually LANDS on: the text layer is
    // absolutely-positioned transparent boxes, and the first one on the page can
    // be a stray under the pager or clipped by the scroller's edge.
    const spans = Array.from(document.querySelectorAll('.pdf-page[data-page-number="1"] .pdf-text-layer [data-item-index]'));
    const scroller = document.getElementById("documentView").getBoundingClientRect();
    let picked = null;
    for (const span of spans) {
      const box = span.getBoundingClientRect();
      if (box.width < 80 || box.height < 6) continue;
      if (box.top < scroller.top + 40 || box.bottom > scroller.bottom - 80) continue;
      const x = Math.round(box.left + Math.min(60, box.width / 3));
      const y = Math.round(box.top + box.height / 2);
      if (document.elementFromPoint(x, y) !== span) continue;
      picked = { span, box, x, y };
      break;
    }
    if (!picked) return { error: "no reachable text layer span on page 1" };
    api.sleepDocumentTextLayers();
    const layer = picked.span.closest(".pdf-text-layer");
    const asleep = {
      contentVisibility: getComputedStyle(layer).contentVisibility,
      hit: document.elementFromPoint(picked.x, picked.y) === picked.span,
      measured: picked.span.getBoundingClientRect().width > 0,
      awake: api.documentTextPagesAwake()
    };
    return {
      asleep,
      hasClass: document.body.classList.contains("has-touch-select"),
      userSelect: getComputedStyle(picked.span).userSelect,
      overlay: Boolean(document.querySelector(".touch-select-layer")),
      word: picked.span.textContent.trim().slice(0, 20),
      x: picked.x,
      y: picked.y,
      right: Math.round(picked.box.right),
      lineHeight: Math.round(picked.box.height)
    };
  }`);
  if (armed.error) throw new Error(armed.error);

  check("the app owns touch selection over a PDF too",
    armed.hasClass && armed.userSelect === "none" && armed.overlay,
    `has-touch-select=${armed.hasClass} user-select=${armed.userSelect} overlay=${armed.overlay}`);
  // The third phone report: every frame of a scroll waited on the text
  // layers. Under the touch controller they are built but not rendered until
  // pressed — still measurable, not hit-tested.
  check("...where a page's text layer sleeps until pressed: not rendered, not hit, still measurable",
    armed.asleep.contentVisibility === "hidden" && armed.asleep.hit === false && armed.asleep.measured && armed.asleep.awake === 0,
    JSON.stringify(armed.asleep));

  let pdfTouch = { error: "not run" };
  if (armed.hasClass) {
    await touchStart(armed.x, armed.y);
    await pause(420);            // LONG_PRESS_MS is 240
    const pressed = await page.evaluate(`() => {
      const sel = window.getSelection();
      const range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
      return {
        // Range.toString(), never Selection.toString(): over user-select:none
        // content the second answers "" and the first is correct, which is the
        // measurement the whole takeover rests on.
        text: range ? range.toString() : "",
        painted: Boolean(window.CSS && CSS.highlights && CSS.highlights.has("recall-touch-selection")),
        handles: Array.from(document.querySelectorAll(".touch-select-handle"))
          .filter((h) => !h.classList.contains("is-hidden")).length,
        awake: document.querySelector('.pdf-page[data-page-number="1"]').classList.contains("is-text-awake")
      };
    }`);
    // Extend along the line, which is the gesture that used to hand the page
    // back to the browser mid-drag.
    for (let i = 1; i <= 6; i += 1) {
      await touchMove(armed.x + ((armed.right - 8 - armed.x) * i) / 6, armed.y);
      await pause(28);
    }
    await pause(120);
    const dragged = await page.evaluate(`() => {
      const sel = window.getSelection();
      const range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
      return { text: range ? range.toString() : "" };
    }`);
    await touchEnd();
    await pause(250);
    pdfTouch = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      await settle(150);
      // The capture the floating pill's Highlight button acts on. Asking for it
      // is the whole chain under test: our Range, mirrored into the real
      // Selection, read back as PDF-space anchors and quads.
      const capture = api.captureDocumentSelection();
      if (!capture) return { capture: null };
      const before = (api.state.meta?.pdfHighlights || []).length;
      const record = api.addDocumentHighlight(capture, "green");
      await settle(200);
      return {
        capture: { text: capture.text, page: capture.page, quads: capture.quads.length, anchor: capture.anchor },
        added: (api.state.meta?.pdfHighlights || []).length - before,
        colour: record?.color,
        painted: document.querySelectorAll('.pdf-mark[data-highlight-id="' + record?.id + '"]').length
      };
    }`);
    pdfTouch.pressed = pressed;
    pdfTouch.dragged = dragged;
  }

  if (pdfTouch.pressed) {
    check("...a press selects a word off the page",
      pdfTouch.pressed.text.trim().length > 0 && pdfTouch.pressed.painted,
      `"${pdfTouch.pressed.text.trim().slice(0, 30)}" painted=${pdfTouch.pressed.painted}`);
    check("...the press having woken that page's text layer to find it",
      pdfTouch.pressed.awake === true, JSON.stringify({ awake: pdfTouch.pressed.awake }));
    check("...with our own handles on it, not the platform's",
      pdfTouch.pressed.handles === 2, `${pdfTouch.pressed.handles} handle(s)`);
    check("...and sliding the finger extends it",
      pdfTouch.dragged.text.length > pdfTouch.pressed.text.length,
      `${pdfTouch.pressed.text.trim().length} → ${pdfTouch.dragged.text.trim().length} chars`);
    check("...which the pill can still turn into a highlight",
      Boolean(pdfTouch.capture) && pdfTouch.capture.quads > 0
        && Number.isFinite(pdfTouch.capture.anchor?.item) && pdfTouch.added === 1,
      pdfTouch.capture
        ? `page ${pdfTouch.capture.page}, ${pdfTouch.capture.quads} quad(s), item ${pdfTouch.capture.anchor?.item}`
        : "no capture");
    check("...and it paints on the page like any other",
      pdfTouch.colour === "green" && pdfTouch.painted > 0,
      `${pdfTouch.colour} · ${pdfTouch.painted} mark div(s)`);
  }

  await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    // Taken back out: everything after this counts the paper's highlights, and
    // a green one made by a finger would be an extra row in all of it.
    const records = api.state.meta?.pdfHighlights || [];
    const mine = records.filter((r) => r.color === "green").map((r) => r.id);
    mine.forEach((id) => api.removeDocumentHighlight(id));
    window.getSelection()?.removeAllRanges();
    await settle(200);
  }`);
  // ...and with nothing selected, a scroll puts it back to sleep.
  const slept = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.clearTouchSelection?.();
    try { window.CSS?.highlights?.delete("recall-touch-selection"); } catch (_) {}
    window.getSelection()?.removeAllRanges();
    const view = document.getElementById("documentView");
    view.scrollTop += 40;
    await settle(150);
    view.scrollTop -= 40;
    await settle(150);
    const layer = document.querySelector('.pdf-page[data-page-number="1"] .pdf-text-layer');
    return { awake: api.documentTextPagesAwake(), contentVisibility: layer ? getComputedStyle(layer).contentVisibility : "" };
  }`);
  check("...and a scroll with nothing selected puts it back to sleep",
    slept.awake === 0 && slept.contentVisibility === "hidden", JSON.stringify(slept));

  // ── 9c-3. A finger on the paper does not hold the page back ─────────────
  //
  // "Significant lag zooming in and out and panning", on a phone where one
  // page took 0.7–1.7s to draw. An earlier answer PAUSED every render while a
  // finger was on the paper; on a phone a finger is on the paper most of the
  // time, so pages sat stretched or blank until it lifted, and the readout from
  // the phone got worse, not better. What is held back now is only what can
  // wait while the page is MOVING (a scroll, a zoom step a moment ago, a
  // pinch): a finger resting on the glass is somebody about to press on a word.
  //
  // What must hold: a page zoomed under a resting finger is redrawn without
  // waiting for the lift; its text layer survives the zoom, re-scaled rather
  // than rebuilt (keepTextLayerForScale); the page comes back drawn fresh,
  // with its text layer, after a jiggling finger lifts; and a finger whose
  // touchend never arrives does not hold the paper's renders for ever.
  const jiggle = async (x, y, ms) => {
    const until = Date.now() + ms;
    let dy = 14;
    while (Date.now() < until) {
      await touchMove(x, y + dy);
      dy = -dy;
      await pause(40);
    }
  };
  const freshAfter = `async (limitMs) => {
    const { api, settle } = window.__recall;
    const t0 = performance.now();
    while (performance.now() - t0 < limitMs) {
      const page = api.currentDocumentPage();
      const el = api.pdfPageElement(page);
      if (el && el.querySelector(".pdf-canvas:not(.is-stale)") && !el.querySelector(".pdf-canvas.is-stale")
        && el.querySelector(".pdf-text-layer")) return { ok: true, ms: Math.round(performance.now() - t0), page };
      await settle(50);
    }
    return { ok: false, page: api.currentDocumentPage() };
  }`;
  const heldSpot = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    window.getSelection()?.removeAllRanges();
    api.fitDocumentToWidth();
    api.scrollToDocumentPage(1, 0.2, { smooth: false });
    await settle(1500);
    const box = document.getElementById("documentView").getBoundingClientRect();
    return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
  }`);
  // A resting finger: down, and then still.
  const beforeZoom = await page.evaluate(`() => {
    const { api } = window.__recall;
    const el = api.pdfPageElement(api.currentDocumentPage());
    const layer = el && el.querySelector(".pdf-text-layer");
    if (layer) layer.dataset.checkMarker = "kept";
    return { page: api.currentDocumentPage(), layer: Boolean(layer) };
  }`);
  await touchStart(heldSpot.x, heldSpot.y);
  await page.evaluate(`() => { window.__recall.api.zoomDocument(1.25); return true; }`);
  const underFinger = await page.evaluate(freshAfter, 6000);
  const keptLayer = await page.evaluate(`(pageNumber) => {
    const { api } = window.__recall;
    const el = api.pdfPageElement(pageNumber);
    const layer = el && el.querySelector(".pdf-text-layer");
    const box = el && el.getBoundingClientRect();
    const rect = layer && layer.getBoundingClientRect();
    return {
      kept: Boolean(layer && layer.dataset.checkMarker === "kept"),
      layers: el ? el.querySelectorAll(".pdf-text-layer").length : 0,
      fits: Boolean(rect && box && Math.abs(rect.width - box.width) < 2 && Math.abs(rect.height - box.height) < 2),
      size: rect && box ? Math.round(rect.width) + "x" + Math.round(rect.height) + " in " + Math.round(box.width) + "x" + Math.round(box.height) : "none"
    };
  }`, beforeZoom.page);
  await touchEnd();
  check("a page zoomed under a resting finger is redrawn without waiting for the lift",
    underFinger.ok, underFinger.ok ? `page ${underFinger.page} in ${underFinger.ms}ms` : `page ${underFinger.page} still stale`);
  check("...keeping its text layer through the zoom, re-scaled rather than rebuilt",
    beforeZoom.layer && keptLayer.kept && keptLayer.layers === 1 && keptLayer.fits,
    `kept=${keptLayer.kept} layers=${keptLayer.layers} ${keptLayer.size}`);

  // A jiggling finger: the page is moving, so the redraw may wait — but it
  // comes back once the finger lifts, text layer and all.
  await touchStart(heldSpot.x, heldSpot.y);
  await touchMove(heldSpot.x, heldSpot.y + 14);
  await page.evaluate(`() => { window.__recall.api.zoomDocument(0.8); return true; }`);
  await jiggle(heldSpot.x, heldSpot.y, 900);
  await touchEnd();
  const afterLift = await page.evaluate(freshAfter, 8000);
  check("...and is redrawn, text layer and all, once a moving finger lifts",
    afterLift.ok, afterLift.ok ? `page ${afterLift.page} in ${afterLift.ms}ms` : `page ${afterLift.page} still stale`);

  // A finger that went down and is never seen to come up.
  await touchStart(heldSpot.x, heldSpot.y);
  await touchMove(heldSpot.x, heldSpot.y + 14);
  await page.evaluate(`() => { window.__recall.api.zoomDocument(0.8); return true; }`);
  const staleTouch = await page.evaluate(freshAfter, 3000 + 6000);
  await touchEnd();
  check("a touch whose end never arrives does not hold the paper's renders for ever",
    staleTouch.ok, staleTouch.ok ? `redrawn ${staleTouch.ms}ms after the zoom` : "still stale");

  // ── 9c-4. Zoomed far in, and far out ───────────────────────────────────
  //
  // In: a page at 500% used to be one canvas floored at a pixel per CSS
  // pixel — twelve million of them on a phone, three in the render window. The
  // base canvas now stays inside the per-canvas budget and the part on screen
  // is drawn sharp by a detail tile.
  //
  // Out: pages used to be trimmed by page count (current ±3), so at the lowest
  // zoom, with more pages than that on screen, visible pages were unrendered
  // and asked for again, over and over. They are trimmed by distance now.
  const zoomedIn = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    window.getSelection()?.removeAllRanges();
    const view = document.getElementById("documentView");
    api.fitDocumentToWidth();
    api.scrollToDocumentPage(1, 0.3, { smooth: false });
    await settle(1200);
    api.setDocumentScale(5);
    let el = null, base = null, detail = null;
    for (let i = 0; i < 200; i += 1) {
      await settle(50);
      el = api.pdfPageElement(api.currentDocumentPage());
      base = el && el.querySelector(".pdf-canvas:not(.is-stale)");
      detail = el && el.querySelector(".pdf-detail");
      if (base && detail) break;
    }
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const vr = view.getBoundingClientRect();
    const pr = el ? el.getBoundingClientRect() : null;
    const dr = detail ? detail.getBoundingClientRect() : null;
    const seen = pr ? { left: Math.max(vr.left, pr.left), top: Math.max(vr.top, pr.top),
      right: Math.min(vr.right, pr.right), bottom: Math.min(vr.bottom, pr.bottom) } : null;
    const covers = Boolean(dr && seen && dr.left <= seen.left + 1 && dr.top <= seen.top + 1
      && dr.right >= seen.right - 1 && dr.bottom >= seen.bottom - 1);
    return {
      // naturalWidth for a page kept as a picture (an <img>), width for a canvas.
      basePixels: base ? (base.naturalWidth || base.width) * (base.naturalHeight || base.height) : 0,
      budget: api.canvasPixelBudget(),
      density: detail ? Math.round(detail.width / parseFloat(detail.style.width) * 100) / 100 : 0,
      dpr, covers
    };
  }`);
  check("a page zoomed to 500% keeps its canvas inside the pixel budget",
    zoomedIn.basePixels > 0 && zoomedIn.basePixels <= zoomedIn.budget * 1.01,
    `${(zoomedIn.basePixels / 1e6).toFixed(1)}MP of ${(zoomedIn.budget / 1e6).toFixed(1)}MP`);
  check("...and draws what is on screen sharp, in a detail tile at the screen's density",
    zoomedIn.covers && zoomedIn.density >= Math.min(zoomedIn.dpr, 2) - 0.05,
    `covers=${zoomedIn.covers} density ${zoomedIn.density} on a ${zoomedIn.dpr}x screen`);
  const zoomedOut = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    const view = document.getElementById("documentView");
    api.setDocumentScale(0.01);
    await settle(4000);
    const box = view.getBoundingClientRect();
    const onScreen = Array.from(view.querySelectorAll(".pdf-page")).filter((p) => {
      const r = p.getBoundingClientRect();
      return r.bottom > box.top && r.top < box.bottom;
    });
    const canvases = onScreen.map((p) => p.querySelector(".pdf-canvas:not(.is-stale)"));
    await settle(1500);
    const kept = canvases.filter((c) => c && c.isConnected).length;
    api.fitDocumentToWidth();
    await settle(1000);
    return { onScreen: onScreen.length, drawn: canvases.filter(Boolean).length, kept };
  }`);
  check("zoomed all the way out, every page on screen is drawn and stays drawn",
    zoomedOut.onScreen > 0 && zoomedOut.drawn === zoomedOut.onScreen && zoomedOut.kept === zoomedOut.onScreen,
    `${zoomedOut.onScreen} on screen · ${zoomedOut.drawn} drawn · ${zoomedOut.kept} still drawn 1.5s later`);
  await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    window.getSelection()?.removeAllRanges();
    api.fitDocumentToWidth();
    await settle(800);
  }`);

  await page.call("Emulation.setTouchEmulationEnabled", { enabled: false, maxTouchPoints: 1 });
  await page.call("Emulation.setDeviceMetricsOverride", {
    width: 1280, height: 900, deviceScaleFactor: 1, mobile: false
  });

  check("four notes on one page all print under it",
    notesFit.every((f) => f.notes === 4),
    notesFit.map((f) => `${f.width}:${f.notes} note(s)`).join(" "));
  // The regression itself. Without `contain: inline-size` on .pdf-page-notes the
  // host comes back at 1094px on both of these.
  check("...without the strip widening the page column past the screen",
    notesFit.every((f) => f.hostWidth <= f.screenWidth + 1),
    notesFit.map((f) => `${f.width}:host ${f.hostWidth}px`).join(" "));
  check("...leaving nothing to pan sideways to",
    notesFit.every((f) => f.scrollWidth <= f.clientWidth + 1),
    notesFit.map((f) => `${f.width}:${f.scrollWidth}/${f.clientWidth}`).join(" "));
  // Edge to edge, not "nearly". PDF_FIT_PADDING_NARROW is 0, so the only thing
  // between the paper and the screen is whatever the scroller's own scrollbar
  // takes.
  check("...and the page opening at the full width of the screen",
    notesFit.every((f) => f.pageWidth >= f.clientWidth - 1),
    notesFit.map((f) => `${f.width}:page ${f.pageWidth}px of ${f.clientWidth}px`).join(" "));
  // ── ...and it is a PAGE of notes, not a strip beside one ────────────────
  check("...the notes read as a sheet of the same document",
    notesFit.every((f) => f.shadow && f.shadow !== "none"),
    notesFit.map((f) => `${f.width}:${f.shadow.slice(0, 28)}`).join(" | "));
  // The other half of the report: a flat 0.86rem next to a page whose own body
  // text is about 6px at fit width read as twice the size of the document it
  // was annotating. Sized off --pdf-page-w, a zoom takes the notes with it.
  check("...with type that scales with the paper, not against it",
    notesFit.every((f) => f.pageZoomedIn > f.pageWidth && f.typeZoomedIn > f.typeAtFit),
    notesFit.map((f) => `${f.width}: page ${f.pageWidth}→${f.pageZoomedIn}px, type ${f.typeAtFit}→${f.typeZoomedIn}px`).join(" · "));
  check("...and a sheet that stays exactly as wide as its page at any zoom",
    notesFit.every((f) => Math.abs(f.blockZoomedIn - f.pageZoomedIn) <= 2),
    notesFit.map((f) => `${f.width}:sheet ${f.blockZoomedIn}px vs page ${f.pageZoomedIn}px`).join(" "));

  // ── 8b. The container the notes live in ──────────────────────────────────
  //
  // Three things this format has to get right, and every one of them is a
  // report from use rather than a hypothetical:
  //
  //   the raw editor of a MARKDOWN deck must not open full of highlight notes:
  //   the block is machine-managed text and it used to sit under the reader's
  //   own writing with nothing between them. (A document deck is the exception
  //   and gets the whole source — see section 8d, where the body is empty
  //   because the paper is the document, so slicing the block off left the
  //   editor with nothing in it at all);
  //
  //   committing that editor must not lose them. The textarea holds the body
  //   and the block is re-attached on the way back, through one choke point,
  //   because seven places copy between state.notes and the textarea and a
  //   single unrouted one deletes every note in the deck on the next keystroke;
  //
  //   and a deck still in the OLD heading form has to migrate, not vanish.
  const fence = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    const before = api.state.notes;
    const editorSees = api.splitHighlightNotesTail(before).body;

    // A note written the way this app wrote them a version ago.
    const legacy = "Some prose the reader wrote.\\n\\n---\\n\\n## Highlight Notes\\n\\n"
      + "### [hn-old1] “an excerpt”\\n\\nThe note that was taken on it.\\n";
    const migrated = api.migrateLegacyHighlightNotes(legacy);
    const readBack = api.readHighlightNotes(migrated).get("hn-old1") || "";

    // ...and one that merely MENTIONS the heading, which the old parser could
    // not tell apart from its own section.
    const innocent = "# A paper about notes\\n\\n## Highlight Notes\\n\\nA section the author wrote.\\n";

    return {
      storesAFence: before.includes("<!--recall:highlight-notes-->"),
      // The whole point: what the editor is handed has none of it in it.
      editorIsClean: !editorSees.includes("<!--recall:highlight-notes-->")
        && !editorSees.includes("Highlight Notes"),
      // Split, then join, is the identity on anything this app wrote.
      roundTrips: api.joinHighlightNotesTail(editorSees, api.splitHighlightNotesTail(before).tail).trim() === before.trim(),
      // The export form is still readable prose.
      exportsAsMarkdown: api.highlightNotesSectionMarkdown(before).startsWith("## Highlight Notes"),
      migratedToFence: migrated.includes("<!--recall:highlight-notes-->") && !migrated.includes("## Highlight Notes"),
      migratedKeptTheProse: migrated.startsWith("Some prose the reader wrote."),
      migratedKeptTheNote: readBack,
      innocentUntouched: api.fenceLegacySection(innocent) === innocent,
      // What an export makes of each of the three shapes a note can be in. The
      // trap the third one is here for: readerNotesBody only knows about the
      // fence, so a note still in the heading form would have its section
      // rebuilt and appended to a body that already contained it.
      exportOfFenced: api.notesForExport(),
      exportOfLegacy: (() => {
        const held = api.state.notes;
        api.state.notes = legacy;
        const out = api.notesForExport();
        api.state.notes = held;
        return out;
      })()
    };
  }`);

  check("a highlight note is stored in a fenced block", fence.storesAFence);
  check("...which the raw editor is never handed", fence.editorIsClean);
  check("...and which split → join puts back byte for byte", fence.roundTrips);
  check("...while an export still says '## Highlight Notes'", fence.exportsAsMarkdown);
  check("an older note in the heading form migrates to the fence",
    fence.migratedToFence && fence.migratedKeptTheProse,
    `fenced=${fence.migratedToFence} prose=${fence.migratedKeptTheProse}`);
  check("...carrying its note text across",
    fence.migratedKeptTheNote === "The note that was taken on it.",
    JSON.stringify(fence.migratedKeptTheNote));
  check("...and a paper that merely CONTAINS that heading is left alone",
    fence.innocentUntouched);
  check("an export writes the section out once, from either form",
    fence.exportOfFenced.split("## Highlight Notes").length === 2
      && fence.exportOfLegacy.split("## Highlight Notes").length === 2
      && fence.exportOfLegacy.includes("The note that was taken on it."),
    `fenced=${fence.exportOfFenced.split("## Highlight Notes").length - 1}× legacy=${fence.exportOfLegacy.split("## Highlight Notes").length - 1}×`);

  // ── 8d. Where a paper's notes are written ───────────────────────────────
  //
  // "The highlighted notes are not visible anywhere as continuous, easily
  // editable text" was answered by building them into the NOTES tab, which put
  // a paper's annotations in the one tab that should hold the reader's own
  // writing. The answer is the same surface at a different address now: the
  // side-by-side pane is that continuous editor, beside the paper rather than
  // instead of it, and the Notes tab is a note.
  //
  // Both halves are asserted here, because shipping either without the other is
  // a visible regression — an editor nobody can reach, or a Notes tab that is
  // blank AND will not open its editor.
  const docNotes = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.setViewMode("document");
    await settle(400);
    api.openHighlightSplit("document");
    await settle(600);
    const list = document.getElementById("highlightCycleBody");
    const section = list.querySelector(":scope > .hl-notes");
    const articles = Array.from(list.querySelectorAll(".hl-note[data-highlight-key]"));
    const records = api.documentHighlightsInReadingOrder();
    // Every highlight, not only the annotated ones: this is where a note is
    // WRITTEN, so one with nothing on it yet is a blank waiting for a note.
    const withNotes = articles.filter((a) => !a.querySelector(".hl-note-body").classList.contains("is-empty"));
    // Grouped by the page they are on, which is what makes a list of forty
    // passages from a paper navigable at all.
    const groups = Array.from(list.querySelectorAll(".hl-notes-group-head")).map((h) => h.textContent);
    // Press one and type into it. No popup may open: writing note after note
    // without a window per note is the whole of the request.
    const target = articles.find((a) => a.querySelector(".hl-note-body").classList.contains("is-empty")) || articles[0];
    const key = target.dataset.highlightKey;
    const id = key.replace(/^doc:/, "");
    target.querySelector(".hl-note-edit").click();
    await settle(150);
    const area = target.querySelector(".hl-note-editor .note-editor-input");
    // In Live editing the focus is the editor's, over that text box.
    const focused = Boolean(document.activeElement?.closest(".hl-note-editor .note-live, .hl-note-editor .highlight-textarea-wrapper"));
    const popupOpen = Boolean(document.querySelector(".highlight-note-editor:not([hidden])"));
    area.value = "Typed straight into the pane.";
    area.dispatchEvent(new Event("input", { bubbles: true }));
    await settle(120);
    // Still typing: nothing may have been rebuilt under the reader yet.
    const stillOpen = target.querySelector(".hl-note-editor .note-editor-input") === area;
    // A REAL blur, not a synthetic one: the in-place editor commits when the
    // focus leaves the whole editor (a toolbar press must not tear it down),
    // which is a focusout and not a non-bubbling blur Event.
    document.activeElement.blur();
    await settle(400);
    const stored = api.readHighlightNotes(api.state.notes || "").get(id) || "";
    const rendered = list.querySelector('.hl-note[data-highlight-key="' + key + '"] .hl-note-body');
    // ...and the Notes tab, which is now the reader's own writing and nothing
    // else: no highlights built into it, and a raw editor with the machine-
    // managed block sliced off exactly as on any other deck.
    api.setViewMode("notes");
    await settle(400);
    const view = document.getElementById("notesView");
    const notesHasHighlights = Boolean(view.querySelector(".hl-notes"));
    const editorSees = api.rawEditorValueFor(api.state.notes || "");
    const roundTrip = api.sourceFromRawEditor(editorSees) === api.state.notes;
    // An empty note opens its editor rather than sitting there blank — the
    // regression that testing state.notes (which holds the block) would cause.
    const editorOpen = api.isNotesEditing();
    // Put it back so nothing downstream sees a note this check invented.
    api.setDocumentHighlightNote(id, "");
    await settle(150);
    api.setViewMode("document");
    await settle(200);
    return {
      hasSection: Boolean(section),
      articles: articles.length,
      records: records.length,
      annotated: withNotes.length,
      groups,
      focused, popupOpen, stillOpen, stored,
      renderedText: rendered ? rendered.textContent.trim() : "",
      notesHasHighlights,
      editorHasFence: editorSees.includes("<!--recall:highlight-notes-->"),
      editorOpen,
      roundTrip
    };
  }`);

  check("the pane lists every highlight in the paper, with its note",
    docNotes.hasSection && docNotes.articles === docNotes.records && docNotes.records > 0,
    `${docNotes.articles} entry(s) for ${docNotes.records} highlight(s), ${docNotes.annotated} written on`);
  check("...grouped by the page they are on",
    docNotes.groups.length > 0 && docNotes.groups.every((g) => /^Page \d+$/.test(g)),
    docNotes.groups.join(", ") || "no group headings");
  check("...and pressing one opens an editor in the flow, focused, with no popup",
    docNotes.focused && docNotes.stillOpen && !docNotes.popupOpen,
    `focused=${docNotes.focused} open=${docNotes.stillOpen} popup=${docNotes.popupOpen}`);
  check("...and what is typed there is the highlight's note",
    docNotes.stored === "Typed straight into the pane."
      && docNotes.renderedText === "Typed straight into the pane.",
    `stored "${docNotes.stored}" · shown "${docNotes.renderedText}"`);
  check("the Notes tab is the reader's own writing, not the paper's annotations",
    !docNotes.notesHasHighlights && !docNotes.editorHasFence && docNotes.roundTrip,
    `highlights in notes=${docNotes.notesHasHighlights} fence in editor=${docNotes.editorHasFence} round-trips=${docNotes.roundTrip}`);
  check("...and being empty, it opens its editor rather than sitting blank",
    docNotes.editorOpen, `raw editor open=${docNotes.editorOpen}`);

  // ── 8d-ii. An annotated highlight wears a fold, and nothing is numbered ───
  //
  // The page badge was a numbered pill just outside the highlight's corner, and
  // the card in the pane repeated the number. Both went, the way they went in the
  // notes view: the page wears a small unnumbered fold tucked into the
  // highlight's own top-right corner, and the card is the quote with its note.
  // A highlight with nothing written on it wears no fold at all.
  const numbering = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.setViewMode("document");
    await settle(300);
    const records = api.documentHighlightsInReadingOrder();
    // Put back afterwards, exactly as found: the stages below this one need the
    // fixture's own annotations, and a check that quietly eats them makes the
    // next four failures look like the feature's fault.
    const was = records.map((record) => [record.id, api.documentHighlightNote(record.id)]);
    // One annotated and, deliberately, one left bare: the sequence must skip the
    // bare one rather than count it.
    api.setDocumentHighlightNote(records[0].id, "The first note.");
    api.setDocumentHighlightNote(records[1].id, "");
    await settle(200);
    api.openHighlightSplit("document");
    await settle(700);
    await api.whenDocumentPageReady(records[0].page || 1);
    await settle(400);
    const list = document.getElementById("highlightCycleBody");
    const fold = (id) => document.querySelector('.pdf-note-badge[data-highlight-id="' + id + '"]');
    const annotatedFold = fold(records[0].id);
    const rect = annotatedFold?.getBoundingClientRect();
    const result = {
      annotatedFold: Boolean(annotatedFold),
      foldText: annotatedFold ? annotatedFold.textContent : null,
      foldSize: rect ? [Math.round(rect.width), Math.round(rect.height)] : null,
      bareFold: Boolean(fold(records[1].id)),
      // No number anywhere: not on a card, not beside a note printed under a page.
      numbers: list.querySelectorAll(".hl-note-n").length
        + document.querySelectorAll(".pdf-page-note-num").length,
      // ...and the place label, so a card scrolled away from its group heading
      // still says which page it came from.
      where: list.querySelector('.hl-note[data-highlight-key="doc:' + records[0].id + '"] .hl-note-where')?.textContent || ""
    };
    was.forEach(([id, note]) => api.setDocumentHighlightNote(id, note));
    await settle(250);
    return result;
  }`);

  check("an annotated highlight on the page wears a fold with no digits in it",
    numbering.annotatedFold && numbering.foldText === ""
      && numbering.foldSize && numbering.foldSize[0] <= 12 && numbering.foldSize[1] <= 12,
    `fold=${numbering.annotatedFold} text=${JSON.stringify(numbering.foldText)} size=${JSON.stringify(numbering.foldSize)}`);
  check("...a highlight with nothing written on it wears none",
    !numbering.bareFold, `bare fold=${numbering.bareFold}`);
  check("...and neither the pane's cards nor the notes under the page carry a number",
    numbering.numbers === 0, `${numbering.numbers} number(s) on screen`);
  check("...and the card says which page it came from",
    /^Page \d+$/.test(numbering.where), numbering.where || "no place label");

  // ── 8d-ii-b. ...and it appears the MOMENT the note is written ────────────
  //
  // The fold is the whole indicator that a note exists — this case says it is
  // on screen at all. It was
  // not: writing a note in the pane and closing the editor left the paper
  // showing nothing, and the only way to see the badge was to leave the
  // document and come back. "I have to juggle from documents to some other
  // panel, then only the numbering appears."
  //
  // Two faults had to coincide, so both are exercised by one press:
  //
  //   * commitOpenNote decided whether to notify by asking whether the textarea
  //     still held text nobody had saved — and the autosave saves on every
  //     typing pause, so after the pause that answer is no. The ordinary way of
  //     writing a note therefore told nobody it had been written.
  //   * setDocumentHighlightNote read its { rerender: false } as { notify:
  //     false } too, so the autosave had not told anyone either.
  //
  // The note is CLEARED first and the card re-queried afterwards: an earlier
  // stage in this file leaves the fixture annotated, and a check whose premise
  // is "this highlight has no note" has to make that true rather than hope.
  const liveBadge = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    const records = api.documentHighlightsInReadingOrder();
    const was = records.map((record) => [record.id, api.documentHighlightNote(record.id)]);
    const target = records[0];
    api.setViewMode("document");
    await settle(300);
    records.forEach((record) => api.setDocumentHighlightNote(record.id, ""));
    await settle(250);
    api.openHighlightSplit("document");
    await settle(700);
    await api.whenDocumentPageReady(target.page || 1);
    api.scrollToDocumentPage(target.page || 1, 0, { smooth: false });
    await settle(500);
    const list = document.getElementById("highlightCycleBody");
    const badgeOf = () => Boolean(document.querySelector('.pdf-note-badge[data-highlight-id="' + target.id + '"]'));
    const before = { badge: badgeOf() };
    const card = list.querySelector('.hl-note[data-highlight-key="doc:' + target.id + '"]');
    if (!card) return { error: "the pane lists no card for the first highlight" };
    card.querySelector(".hl-note-edit").click();
    await settle(200);
    const area = card.querySelector(".hl-note-editor .note-editor-input");
    if (!area) return { error: "pressing the pencil opened no editor" };
    area.value = "Written beside the paper.";
    area.dispatchEvent(new Event("input", { bubbles: true }));
    // PAST the autosave, deliberately: that is the state the bug lived in. With
    // the text already saved, the commit had nothing left to write and used to
    // take that as nothing to say.
    await settle(700);
    const savedWhileOpen = api.documentHighlightNote(target.id);
    document.activeElement.blur();
    await settle(500);
    const after = { badge: badgeOf() };
    was.forEach(([id, note]) => api.setDocumentHighlightNote(id, note));
    await settle(300);
    return { before, after, savedWhileOpen };
  }`);

  check("a note written in the pane puts its fold on the paper at once, with no view change",
    !liveBadge.error && !liveBadge.before?.badge && liveBadge.after?.badge === true,
    liveBadge.error || `fold ${liveBadge.before?.badge} -> ${liveBadge.after?.badge}, `
      + `autosaved while open=${JSON.stringify(liveBadge.savedWhileOpen)}`);

  // ── 8d-iii. Pressing a fold shows the note, not a window over it ────────
  //
  // A badge press opened a floating editor over the page. That is right when
  // there is nowhere else for the note to be, and wrong when the note is already
  // on screen beside the paper — a window covering the page it is about, showing
  // what the pane is showing anyway.
  const badgePress = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    const records = api.documentHighlightsInReadingOrder();
    const was = records.map((record) => [record.id, api.documentHighlightNote(record.id)]);
    // The LAST highlight, annotated, so revealing it has to scroll the pane —
    // a card already in view would prove nothing about the reveal.
    const target = records[records.length - 1];
    records.forEach((record) => api.setDocumentHighlightNote(record.id, "Note on " + record.id + "."));
    await settle(300);
    api.setViewMode("document");
    await settle(300);
    api.openHighlightSplit("document");
    await settle(700);
    await api.whenDocumentPageReady(target.page || 1);
    api.scrollToDocumentPage(target.page || 1, 0, { smooth: false });
    await settle(600);
    const badge = document.querySelector('.pdf-note-badge[data-highlight-id="' + target.id + '"]');
    if (!badge) return { error: "no badge painted for the last highlight" };
    badge.click();
    await settle(400);
    const card = document.querySelector('#highlightCycleBody .hl-note[data-highlight-key="doc:' + target.id + '"]');
    const box = document.getElementById("highlightCycleBody").getBoundingClientRect();
    const rect = card?.getBoundingClientRect();
    const result = {
      popupOpen: Boolean(document.querySelector(".highlight-note-editor:not([hidden])")),
      current: Boolean(card?.classList.contains("is-current")),
      // Actually brought into view, not merely marked.
      inView: Boolean(rect && rect.bottom > box.top && rect.top < box.bottom),
      count: document.getElementById("highlightCycleCount")?.textContent || ""
    };
    // ...and with the pane closed the popup is still the answer.
    api.closeHighlightSplit();
    await settle(300);
    badge.click();
    await settle(400);
    result.popupWithoutPane = Boolean(document.querySelector(".highlight-note-editor:not([hidden])"));
    api.closeHighlightNoteEditor();
    await settle(200);
    was.forEach(([id, note]) => api.setDocumentHighlightNote(id, note));
    await settle(250);
    return result;
  }`);

  check("pressing a fold reveals that note in the pane",
    !badgePress.error && badgePress.current && badgePress.inView && !badgePress.popupOpen,
    badgePress.error || `current=${badgePress.current} in view=${badgePress.inView} popup=${badgePress.popupOpen} counter=${badgePress.count}`);
  check("...and with no pane open, it still opens the window it always did",
    Boolean(badgePress.popupWithoutPane), String(badgePress.popupWithoutPane));

  // ── 8d-v. The badges after the paper has been laid out again ────────────
  //
  // "As soon as I go to Highlights → Side by side the numbered indicators are
  // gone." Every assertion above this one presses a badge on a page that has
  // been painted once and never re-laid-out, and that is the whole reason they
  // all passed while the reported bug was live.
  //
  // What a relayout did: stalePageForRelayout dropped the mark and text layers
  // and left the badge layer standing, then the re-render appended a fresh
  // canvas and the layer build appended two more layers after it — leaving the
  // badges as the page's FIRST child, under all three. Under the text layer
  // they stop taking the press. Under a canvas wearing `filter: invert(1)`
  // (dark page) they stop being visible at all, because a filtered element
  // paints in tree order with its positioned siblings and that canvas is
  // opaque. Highlights kept showing throughout, which is exactly the picture in
  // the report.
  //
  // So this drives the reader's own route — the drawer's Side by side button,
  // dark page on — and waits PAST the 160ms debounce that re-fits the paper,
  // which is the relayout in question. Three things are asserted and each one
  // fails on its own against the old code: where the layer is, that the badges
  // are still there, and that a badge is what is actually on top at its own
  // centre. The last is the only one of the three that reads the glass rather
  // than the DOM, and it is the one the bug was.
  const badgesAfterRelayout = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    // loadDeckFromLibrary earlier in this file leaves the My Decks panel over
    // the page, and elementFromPoint answers about what is on screen — see the
    // same call in the region case above.
    api.closeMyDecksPanel();
    const records = api.documentHighlightsInReadingOrder();
    const was = records.map((record) => [record.id, api.documentHighlightNote(record.id)]);
    const target = records[0];
    if (!target) return { error: "the fixture has no highlights" };
    api.setViewMode("document");
    await settle(300);
    records.forEach((record) => api.setDocumentHighlightNote(record.id, ""));
    api.setDocumentHighlightNote(target.id, "A note to hang a number on.");
    await settle(300);
    const pageNumber = target.page || 1;
    api.scrollToDocumentPage(pageNumber, 0, { smooth: false });
    await api.whenDocumentPageReady(pageNumber);
    await settle(300);
    const inverted = document.getElementById("documentStage").classList.contains("is-pdf-inverted");
    if (!inverted) api.togglePdfInvert();
    await settle(300);
    // The reader's route in, not openHighlightSplit: the button is what they
    // press, and a check that skips it is a check about a different thing.
    const drawer = document.getElementById("documentOutlineDrawer");
    api.setDrawerSection(drawer, "highlights");
    api.refreshDrawerOnOpen(drawer);
    await settle(300);
    const button = drawer.querySelector(".drawer-side-by-side");
    if (!button) return { error: "no Side by side button in the document drawer" };
    button.click();
    // Past SPLIT_RELAYOUT_MS (160) and the re-render behind it. Everything this
    // case is about happens in that window.
    await settle(1800);
    api.scrollToDocumentPage(pageNumber, 0, { smooth: false });
    await settle(600);
    const pageEl = document.querySelector('.pdf-page[data-page-number="' + pageNumber + '"]');
    if (!pageEl) return { error: "the page did not come back after the relayout" };
    const order = [...pageEl.children].map((node) => node.className.split(" ")[0]).join(",");
    const badge = pageEl.querySelector('.pdf-note-badge[data-highlight-id="' + target.id + '"]');
    let hit = "";
    if (badge) {
      // Brought into the scroller by hand: scrollIntoView can scroll any
      // scrollable ancestor, which is the hazard the app-shell already carries a
      // note about.
      const scroller = document.querySelector(".document-scroll");
      const before = badge.getBoundingClientRect();
      const box = scroller.getBoundingClientRect();
      scroller.scrollTop += (before.top - box.top) - 200;
      await settle(200);
      const rect = badge.getBoundingClientRect();
      const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      hit = top === badge ? "badge" : (top ? (String(top.className) || top.tagName) : "none");
    }
    const result = {
      order,
      last: pageEl.lastElementChild?.classList.contains("pdf-badge-layer") === true,
      badges: pageEl.querySelectorAll(".pdf-note-badge").length,
      number: badge ? badge.textContent : "",
      hit,
      marks: pageEl.querySelectorAll(".pdf-mark").length
    };
    if (!inverted) api.togglePdfInvert();
    api.closeHighlightSplit();
    was.forEach(([id, note]) => api.setDocumentHighlightNote(id, note));
    await settle(300);
    return result;
  }`);

  check("the badge layer is still on top of the page after a re-fit",
    !badgesAfterRelayout.error && badgesAfterRelayout.last,
    badgesAfterRelayout.error || `children: ${badgesAfterRelayout.order}`);
  check("...with its folds still painted, as the highlights under them are",
    !badgesAfterRelayout.error && badgesAfterRelayout.badges > 0 && badgesAfterRelayout.marks > 0,
    badgesAfterRelayout.error || `${badgesAfterRelayout.badges} badge(s) “${badgesAfterRelayout.number}”, ${badgesAfterRelayout.marks} mark(s)`);
  // On the GLASS. Dark page puts a filter on the canvas, and a filtered canvas
  // painted after this layer covers it completely while every DOM assertion
  // above still passes.
  check("...and a badge is what is on top at its own centre, on a dark page",
    !badgesAfterRelayout.error && badgesAfterRelayout.hit === "badge",
    badgesAfterRelayout.error || `topmost = ${badgesAfterRelayout.hit}`);

  // ── 8d-v½. Dark page in the pixels, highlights blended as one layer ─────
  //
  // "Almost unusable" on a 2.6x phone with dark page on and a paper full of
  // highlights, after the main-thread work had been taken out: frames of a
  // second while scrolling with ONE long task in two minutes. The GPU was
  // re-running the invert filter over every page canvas on every frame, plus an
  // offscreen blend pass per highlight. So dark page is drawn into the canvas
  // once (bakePagePaper) and the highlights blend as a layer. What has to hold:
  // the paper really is dark in the pixels and carries no filter; the probe that
  // spots a canvas the browser cleared does not mistake a dark page for one;
  // switching back to white covers the page at once and then redraws it white;
  // and the marks paint normally inside a layer that does the blending, with
  // regions in an unblended layer of their own.
  const darkPixels = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    if (!api.canBakeDarkPage()) return { unsupported: true };
    const stage = document.getElementById("documentStage");
    const wasDark = stage.classList.contains("is-pdf-inverted");
    if (wasDark) api.togglePdfInvert();
    const target = api.documentHighlightsInReadingOrder().find((r) => r.kind !== "area" && r.kind !== "ink");
    const pageNumber = target?.page || 1;
    api.scrollToDocumentPage(pageNumber, 0, { smooth: false });
    await api.whenDocumentPageReady(pageNumber);
    await settle(300);
    const pageEl = document.querySelector('.pdf-page[data-page-number="' + pageNumber + '"]');
    const live = () => pageEl.querySelector(".pdf-canvas:not(.is-stale)");
    // One pixel of paper: the top-left corner, inside the margin every paper has.
    const paper = (canvas) => {
      const probe = document.createElement("canvas");
      probe.width = 1;
      probe.height = 1;
      const ctx = probe.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(canvas, 4, 4, 1, 1, 0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      return r + g + b;
    };
    const until = async (test, limit = 6000) => {
      const t0 = performance.now();
      while (!test()) {
        if (performance.now() - t0 > limit) return false;
        await settle(50);
      }
      return true;
    };
    const out = {};
    const white = live();
    out.whiteFirst = Boolean(white) && !white.classList.contains("is-dark-pixels") && paper(white) > 700;
    api.togglePdfInvert();
    out.coveredAtOnce = getComputedStyle(white).filter.includes("invert");
    out.redrawnDark = await until(() => live()?.classList.contains("is-dark-pixels"));
    const dark = live();
    out.darkFilter = dark ? getComputedStyle(dark).filter : "";
    out.darkPaper = dark ? paper(dark) : -1;
    out.lostPixels = api.recoverLostPageCanvases();
    const markLayer = pageEl.querySelector(".pdf-mark-layer:not(.is-area)");
    const mark = markLayer?.querySelector(".pdf-mark");
    out.markBlend = mark ? getComputedStyle(mark).mixBlendMode : "no mark";
    out.layerBlendDark = markLayer ? getComputedStyle(markLayer).mixBlendMode : "no layer";
    const areas = [...document.querySelectorAll('.pdf-mark[data-kind="area"]')];
    out.areas = areas.length;
    out.areasInAreaLayer = areas.every((node) => node.parentElement?.classList.contains("is-area"));
    out.areaLayerBlend = areas[0] ? getComputedStyle(areas[0].parentElement).mixBlendMode : "normal";
    api.togglePdfInvert();
    out.uncoveredAtOnce = Boolean(dark) && getComputedStyle(dark).filter.includes("invert");
    out.redrawnWhite = await until(() => {
      const canvas = live();
      return Boolean(canvas) && !canvas.classList.contains("is-dark-pixels");
    });
    out.whitePaper = live() ? paper(live()) : -1;
    out.layerBlendWhite = markLayer?.isConnected ? getComputedStyle(markLayer).mixBlendMode
      : getComputedStyle(pageEl.querySelector(".pdf-mark-layer:not(.is-area)")).mixBlendMode;
    if (wasDark) api.togglePdfInvert();
    await settle(300);
    return out;
  }`);

  if (darkPixels.unsupported) {
    check("dark page is drawn into the pixels where the browser can (skipped: no ctx.filter here)", true);
  } else {
    check("a white page is white in its pixels", darkPixels.whiteFirst === true, JSON.stringify(darkPixels));
    check("turning dark page on covers a drawn page at once", darkPixels.coveredAtOnce === true);
    check("...then redraws it dark in its own pixels", darkPixels.redrawnDark === true && darkPixels.darkPaper >= 0 && darkPixels.darkPaper < 60,
      `paper r+g+b = ${darkPixels.darkPaper}`);
    check("...with no filter left on it for the GPU to run every frame", darkPixels.darkFilter === "none",
      `filter: ${darkPixels.darkFilter}`);
    check("...and a dark page is not taken for one the browser cleared", darkPixels.lostPixels === 0,
      `${darkPixels.lostPixels} page(s) thought lost`);
    check("turning it off covers the dark pixels at once", darkPixels.uncoveredAtOnce === true);
    check("...then redraws the page white", darkPixels.redrawnWhite === true && darkPixels.whitePaper > 700,
      `paper r+g+b = ${darkPixels.whitePaper}`);
    check("highlights paint normally inside their layer", darkPixels.markBlend === "normal", `.pdf-mark: ${darkPixels.markBlend}`);
    check("...and the layer is what blends: screen on a dark page, multiply on white",
      darkPixels.layerBlendDark === "screen" && darkPixels.layerBlendWhite === "multiply",
      `dark ${darkPixels.layerBlendDark}, white ${darkPixels.layerBlendWhite}`);
    check("regions sit in an unblended layer of their own", darkPixels.areasInAreaLayer === true && darkPixels.areaLayerBlend === "normal",
      `${darkPixels.areas} region(s), layer blend ${darkPixels.areaLayerBlend}`);
  }

  // ── 8d-v¾. The one render slot only does work the reader will see ────────
  //
  // A pinch from 92% to 33% on the phone waited for the 92% draw of a page to
  // finish — in the only render slot a phone has — and then threw it away. And
  // every render asked the worker for the page's text the moment it started,
  // so a render cancelled a moment later still left a text extraction queued in
  // the worker ahead of the page the reader was waiting for. A render in flight
  // for a zoom that has gone is stopped now, and the text is asked for once the
  // page has drawn.
  // Slowed down, so a page is still being drawn when the zoom lands: on this
  // machine, at full speed, a fixture page draws in a frame or two.
  await page.call("Emulation.setCPUThrottlingRate", { rate: 12 });
  // On the CANVAS path: a page kept as a picture is not drawn again by a zoom
  // at all, so there is no render in flight for a zoom to stop — which is the
  // point of keeping it, and is checked in its own section (14a). This one is
  // about the queue the canvas path still uses.
  const slotWork = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    localStorage.setItem("recall:pdfPictures", "0");
    api.fitDocumentToWidth();
    await settle(400);
    // Every page's text request, counted, on the page proxies of whatever
    // document opens next: they share one prototype.
    const proto = Object.getPrototypeOf(await api.currentPdfDocument().getPage(1));
    const original = proto.getTextContent;
    const asks = {};
    proto.getTextContent = function (...args) {
      asks[this.pageNumber] = (asks[this.pageNumber] || 0) + 1;
      return original.apply(this, args);
    };
    const total = () => Object.values(asks).reduce((a, b) => a + b, 0);
    const before = api.documentRenderStats();
    // A fresh open, so the pages on screen are drawn from nothing...
    const opening = api.openDocumentView({ force: true });
    let caught = false;
    for (let i = 0; i < 2000 && !caught; i += 1) {
      if (api.documentRenderStats().drawing > 0) caught = true;
      else await new Promise((r) => setTimeout(r, 1));
    }
    // ...and the zoom lands while the first of them is still being drawn.
    const asksWhenCaught = total();
    const cancelledBefore = api.documentRenderStats().cancelled;
    if (caught) api.zoomDocument(1.25);
    // On the spot: nothing is still drawing for the old zoom the moment the new
    // one lands. (A fresh render for the new zoom waits for its turn first, so
    // it is not drawing yet either.) The count is kept as the cancelled render
    // settles, a tick later.
    const drawingAfterZoom = api.documentRenderStats().drawing;
    await new Promise((r) => setTimeout(r, 0));
    const cancelled = api.documentRenderStats().cancelled - cancelledBefore;
    await opening;
    const pageNumber = api.currentDocumentPage();
    await api.whenDocumentPageReady(pageNumber);
    await settle(600);
    const pageEl = document.querySelector('.pdf-page[data-page-number="' + pageNumber + '"]');
    const canvas = pageEl?.querySelector(".pdf-canvas:not(.is-stale)");
    const out = {
      caught,
      asksWhenCaught,
      cancelled,
      drawingAfterZoom,
      pageAsks: asks[pageNumber] || 0,
      drawnAtNewScale: Boolean(canvas) && Math.abs(parseFloat(canvas.style.width) - parseFloat(pageEl.style.width)) <= 1,
      textLayer: Boolean(pageEl?.querySelector(".pdf-text-layer")),
      totalCancelled: api.documentRenderStats().cancelled - before.cancelled
    };
    proto.getTextContent = original;
    localStorage.removeItem("recall:pdfPictures");
    await api.openDocumentView({ force: true });
    api.fitDocumentToWidth();
    await settle(600);
    return out;
  }`);
  await page.call("Emulation.setCPUThrottlingRate", { rate: 1 });

  check("a page's text is not asked for while it is still being drawn",
    slotWork.caught === true && slotWork.asksWhenCaught === 0,
    `caught=${slotWork.caught} · ${slotWork.asksWhenCaught} ask(s) mid-draw`);
  check("a zoom stops a render in flight for the old zoom on the spot",
    slotWork.caught === true && slotWork.drawingAfterZoom === 0 && slotWork.cancelled >= 1,
    `${slotWork.drawingAfterZoom} still drawing · ${slotWork.cancelled} cancelled`);
  check("...and the page is then drawn at the new zoom, with its text asked for once",
    slotWork.drawnAtNewScale === true && slotWork.textLayer === true && slotWork.pageAsks === 1,
    JSON.stringify(slotWork));

  // ── 8d-vi. The tint that says which highlight the pane is on ────────────
  //
  // paintDocumentHighlights rebuilds the whole mark layer with innerHTML = "",
  // so the class the pane paints on the current highlight's quads goes with the
  // elements that carried it. Nothing asked for it back: paintLink ran only on a
  // move through the list, so a zoom — or scrolling back to a page that had been
  // trimmed — left the pane saying one thing and the paper marked with another.
  //
  // The second half is the scroll spy, which moved the counter and the lit card
  // down the list and left the paper's tint where it was.
  const linkAfterRelayout = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.closeMyDecksPanel();
    api.setViewMode("document");
    await settle(300);
    api.openHighlightSplit("document");
    await settle(900);
    const list = document.getElementById("highlightCycleBody");
    if (list.querySelectorAll(".hl-note").length < 2) return { error: "the pane lists fewer than two highlights" };
    api.cycleHighlightBy(1);
    await settle(500);
    const idOf = () => document.querySelector(".pdf-mark.is-linked")?.dataset.highlightId || "";
    const before = idOf();
    api.zoomDocument(1.25);
    await settle(1800);
    const afterZoom = idOf();
    // ...and the spy: scroll the list to the end and see whether the paper
    // follows the card the counter has moved to.
    list.scrollTop = list.scrollHeight;
    list.dispatchEvent(new Event("scroll"));
    await settle(500);
    const current = document.querySelector("#highlightCycleBody .hl-note.is-current")?.dataset.highlightKey || "";
    const afterScroll = idOf();
    api.fitDocumentToWidth();
    api.closeHighlightSplit();
    await settle(500);
    return { before, afterZoom, current, afterScroll };
  }`);

  check("the highlight the pane is on stays marked on the paper across a zoom",
    !linkAfterRelayout.error && Boolean(linkAfterRelayout.before)
      && linkAfterRelayout.afterZoom === linkAfterRelayout.before,
    linkAfterRelayout.error || `“${linkAfterRelayout.before}” -> “${linkAfterRelayout.afterZoom}”`);
  check("...and follows the pane's own scrollbar, not only its ◀ ▶",
    !linkAfterRelayout.error && Boolean(linkAfterRelayout.afterScroll)
      && linkAfterRelayout.current === `doc:${linkAfterRelayout.afterScroll}`,
    linkAfterRelayout.error || `current card ${linkAfterRelayout.current}, tinted mark ${linkAfterRelayout.afterScroll || "none"}`);

  // ── 8d-vii. The note's own badges, when they have gone missing ──────────
  //
  // The notes surface's counterpart, asserted here rather than in
  // tools/highlight-check.mjs because that check needs puppeteer and skips
  // itself outright without it — which is the case in this checkout, so a case
  // written there would prove nothing.
  //
  // refreshHighlightBadges guards on a signature taken from state.notes, which
  // says the numbers and the texts have not moved and nothing at all about
  // whether the badges are still on screen. So the one function whose job is to
  // put missing badges back returned on its first line whenever they went
  // missing without the note changing.
  const badgeRecovery = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    const badges = await import("/src/notes/highlight-badges.js?v=__BUILD__");
    api.closeMyDecksPanel();
    const was = api.state.notes;
    let source = 'A <mark data-note="hn-aaaa">one</mark> B <mark data-note="hn-bbbb">two</mark>.';
    source = api.setHighlightNoteInSource(source, "hn-aaaa", "the first note", "one");
    source = api.setHighlightNoteInSource(source, "hn-bbbb", "the second note", "two");
    api.state.notes = source;
    api.setViewMode("notes");
    await settle(300);
    await api.renderNotesView();
    await settle(700);
    const count = () => document.querySelectorAll("#notesView .hl-note-badge").length;
    const painted = count();
    // Taken out without touching state.notes — which is what a repaint that
    // rebuilds the body does, and the state the guard could not see.
    document.querySelectorAll("#notesView .hl-note-badge").forEach((node) => node.remove());
    badges.refreshHighlightBadges();
    await settle(300);
    const recovered = count();
    api.state.notes = was;
    await api.renderNotesView();
    await settle(300);
    return { painted, recovered };
  }`);

  check("a note's annotated marks wear numbered badges",
    badgeRecovery.painted === 2, `${badgeRecovery.painted} badge(s)`);
  check("...and the sweep puts them back when they have gone, note unchanged",
    badgeRecovery.recovered === badgeRecovery.painted,
    `${badgeRecovery.painted} -> removed -> ${badgeRecovery.recovered}`);

  // ── 8d-iv. Typing, then stepping away ───────────────────────────────────
  //
  // End to end through the pane: sit on a highlight, write on it, press ▶. What
  // must happen is that the text is saved on the way out and the step lands on
  // the next highlight — a commit fires notifyHighlightsChanged, which rebuilds
  // this very list, so the two halves of that sentence are not independent.
  const stepAfterTyping = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    const records = api.documentHighlightsInReadingOrder();
    if (records.length < 2) return { error: "the fixture has fewer than two highlights" };
    const was = records.map((record) => [record.id, api.documentHighlightNote(record.id)]);
    records.forEach((record) => api.setDocumentHighlightNote(record.id, ""));
    await settle(250);
    api.setViewMode("document");
    await settle(300);
    api.openHighlightSplit("document");
    await settle(700);
    const list = document.getElementById("highlightCycleBody");
    const cardFor = (id) => list.querySelector('.hl-note[data-highlight-key="doc:' + id + '"]');
    // Sit on the first, open its note, and type something that MUST renumber the
    // list: this highlight becomes annotated where nothing was before.
    api.cycleToLocator({ highlightId: records[0].id });
    await settle(300);
    cardFor(records[0].id).querySelector(".hl-note-edit").click();
    await settle(250);
    const area = cardFor(records[0].id).querySelector(".hl-note-editor .note-editor-input");
    if (!area) return { error: "the card's editor did not open" };
    area.value = "Typed, then stepped away from.";
    area.dispatchEvent(new Event("input", { bubbles: true }));
    await settle(120);
    // ▶ — which commits what was typed and then has to land on the SECOND
    // highlight, not on whatever now sits at the old index.
    document.getElementById("highlightCycleNextBtn").click();
    await settle(500);
    const result = {
      current: list.querySelector(".hl-note.is-current")?.dataset.highlightKey || "",
      wanted: "doc:" + records[1].id,
      stored: api.documentHighlightNote(records[0].id)
    };
    api.closeHighlightSplit();
    await settle(200);
    was.forEach(([id, note]) => api.setDocumentHighlightNote(id, note));
    await settle(250);
    return result;
  }`);

  check("▶ after typing into a note lands on the next highlight",
    !stepAfterTyping.error && stepAfterTyping.current === stepAfterTyping.wanted,
    stepAfterTyping.error || `landed on ${stepAfterTyping.current || "nothing"}, wanted ${stepAfterTyping.wanted}`);
  check("...and what was typed is saved on the way",
    stepAfterTyping.stored === "Typed, then stepped away from.",
    JSON.stringify(stepAfterTyping.stored));

  // ── 8e. The document panel's own list of what was marked on it ──────────
  //
  // The pane lists a paper's highlights and its deck note's separately, by the
  // surface they are on. The Document panel's contents drawer carries its own
  // Highlights section too, so a reader looking for one does not have to leave
  // the page they are on.
  const drawer = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.setViewMode("document");
    await settle(400);
    // Through the button, not the module: the drawer is built on the way open,
    // and a check that calls the builder directly would not notice if nothing
    // called it.
    document.getElementById("documentTocBtn").click();
    await settle(400);
    const el = document.getElementById("documentOutlineDrawer");
    // ── Is the drawer actually ON SCREEN? ────────────────────────────────
    //
    // Everything below reads the drawer's DOM, and the DOM was always right:
    // rows were built, tabs were installed, jumps worked. What the reader got
    // was nothing at all, because .notes-toc-drawer is
    // 'transform: translateX(-104%); opacity: 0' until something adds .is-open
    // (styles/12-notes.css), and this drawer was only ever un-hidden — and
    // because 'width: var(--toc-width)' did not resolve outside .notes-stage,
    // so the box was shrink-wrapped as well as invisible. Two faults, both
    // invisible to a DOM query, so this is measured off getComputedStyle and
    // the box the reader would actually see.
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const seen = {
      open: el.classList.contains("is-open"),
      opacity: Number(style.opacity),
      transform: style.transform,
      width: Math.round(box.width),
      left: Math.round(box.left),
      stageWidth: Math.round(document.getElementById("documentStage").getBoundingClientRect().width)
    };
    const tabs = Array.from(el.querySelectorAll("[data-drawer-tab]")).map((t) => t.textContent);
    api.setDrawerSection(el, "highlights");
    await settle(300);
    const rows = Array.from(el.querySelectorAll(".drawer-highlight-jump")).map((row) => ({
      text: row.querySelector(".drawer-highlight-text").textContent,
      colour: row.querySelector(".drawer-highlight-chip").dataset.color,
      where: row.querySelector(".drawer-highlight-where")?.textContent || "",
      noted: Boolean(row.querySelector(".drawer-highlight-noted"))
    }));
    const records = api.documentHighlightsInReadingOrder();
    const contentsHidden = el.querySelector('[data-drawer-section="contents"]').hidden;
    // A row goes to its highlight. Not merely "the page scrolled": the flash is
    // painted on that record's own quads, which is what says the jump was exact.
    const before = api.currentDocumentPage();
    const onPage = rows.findIndex((r) => r.where && r.where !== "p. " + before);
    const index = onPage === -1 ? 0 : onPage;
    el.querySelectorAll(".drawer-highlight-jump")[index].click();
    await settle(1400);
    const wanted = Number(String(rows[index].where).replace(/[^0-9]/g, "")) || 0;
    return {
      tabs, rows, contentsHidden, seen,
      records: records.length,
      landedOn: api.currentDocumentPage(),
      wanted
    };
  }`);

  // Before anything about its contents: pressing ☰ has to put a panel on the
  // glass. "I'm clicking the hamburger in the PDF and seeing nothing" was true
  // of every build that passed every other assertion in this block.
  check("pressing the document's ☰ actually shows the drawer",
    drawer.seen.open && drawer.seen.opacity > 0.9
      && !/matrix\(1, 0, 0, 1, -?[1-9]/.test(drawer.seen.transform),
    `is-open=${drawer.seen.open} opacity=${drawer.seen.opacity} transform=${drawer.seen.transform}`);
  check("...at the width a contents drawer is meant to be",
    drawer.seen.width >= 200 && drawer.seen.width <= drawer.seen.stageWidth
      && drawer.seen.left >= -1,
    `${drawer.seen.width}px in a ${drawer.seen.stageWidth}px stage, left=${drawer.seen.left}`);

  check("the Document panel's drawer carries a Highlights section",
    drawer.tabs.join("/") === "Contents/Highlights/Words" && drawer.contentsHidden,
    drawer.tabs.join(" / ") || "no tabs");
  check("...listing this document's own highlights, with their pages",
    drawer.rows.length === drawer.records && drawer.rows.length > 0
      && drawer.rows.every((r) => /^p\. \d+$/.test(r.where)),
    `${drawer.rows.length} row(s) for ${drawer.records} highlight(s) · ${drawer.rows.map((r) => r.where).join(", ")}`);
  check("...saying which of them carry a note",
    drawer.rows.some((r) => r.noted),
    drawer.rows.map((r) => (r.noted ? "✎" : "–")).join(""));
  check("...and a row goes to the page its highlight is on",
    drawer.wanted === 0 || drawer.landedOn === drawer.wanted,
    `wanted page ${drawer.wanted}, landed on ${drawer.landedOn}`);

  // ── 8f. The contents rows, as the reader sees them ──────────────────────
  //
  // One row class, two elements: src/notes/toc-tree.js builds a note's heading
  // as an <a href> and a PDF's page as a <button>, and .notes-toc-link reset
  // none of the user-agent button styling underneath it. So a document's
  // contents rendered as a stack of ButtonFace pills, each shrink-wrapped to
  // its own title with the text centred and the page number pushed up against
  // it — while every DOM assertion about the drawer passed, exactly as they all
  // did while it was invisible. Measured off getComputedStyle and the boxes,
  // for the same reason.
  const tocRows = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    const el = document.getElementById("documentOutlineDrawer");
    // OPEN, not merely present. A closed drawer is display:none and every box in
    // it measures 0x0 — which every assertion below would then pass vacuously,
    // which is the exact failure mode this whole block exists to catch.
    if (!el.classList.contains("is-open")) document.getElementById("documentTocBtn").click();
    await settle(400);
    api.setDrawerSection(el, "contents");
    await settle(200);
    const list = document.getElementById("documentOutlineList");
    const rows = Array.from(list.querySelectorAll(".notes-toc-link"));
    if (!rows.length || !list.getBoundingClientRect().width) return { rows: rows.length, listWidth: 0 };
    const listBox = list.getBoundingClientRect();
    const widths = rows.map((row) => Math.round(row.getBoundingClientRect().width));
    // The lit row is SUPPOSED to have a background — it is the section the
    // reader is in. What must not have one is an ordinary row, which is where
    // the user agent's ButtonFace was coming through.
    const styles = rows.filter((row) => !row.classList.contains("is-active")).map((row) => {
      const s = getComputedStyle(row);
      return { align: s.textAlign, bg: s.backgroundColor, tag: row.tagName };
    });
    // The page numbers form a column only if every one of them ends at the same
    // x — which is the thing margin-left:auto could not do inside a box that
    // was only as wide as its own text.
    const pageRights = rows
      .map((row) => row.querySelector(".document-toc-page"))
      .filter(Boolean)
      .map((tail) => Math.round(tail.getBoundingClientRect().right));
    return {
      rows: rows.length,
      listWidth: Math.round(listBox.width),
      widths,
      sameWidth: new Set(widths).size === 1,
      align: styles.map((s) => s.align),
      quiet: styles.length,
      opaque: styles.filter((s) => s.bg !== "rgba(0, 0, 0, 0)" && s.bg !== "transparent" && !s.bg.endsWith(", 0)")).length,
      tags: Array.from(new Set(styles.map((s) => s.tag))),
      pageRights,
      pagesAligned: pageRights.length > 1 && new Set(pageRights).size === 1
    };
  }`);

  check("a contents row is as wide as the drawer, not as wide as its title",
    tocRows.rows > 1 && tocRows.listWidth > 100 && tocRows.sameWidth
      && tocRows.widths[0] >= tocRows.listWidth - 2,
    `${tocRows.rows} row(s) of ${new Set(tocRows.widths || []).size} different width(s) in a ${tocRows.listWidth}px list`);
  check("...with its text against the left edge",
    (tocRows.align || []).every((a) => a === "left" || a === "start"),
    Array.from(new Set(tocRows.align || [])).join(", "));
  check("...and no button of its own painted behind it",
    tocRows.quiet > 0 && tocRows.opaque === 0,
    `${tocRows.opaque} of ${tocRows.quiet} unlit row(s) carry a background · ${(tocRows.tags || []).join("/")}`);
  check("...and the page numbers line up as a column",
    tocRows.pagesAligned,
    `${(tocRows.pageRights || []).length} number(s) ending at ${Array.from(new Set(tocRows.pageRights || [])).join(", ")}`);

  // ── 8g. A contents entry whose page is not known yet ────────────────────
  //
  // Resolving an outline destination costs a worker round trip each, so only
  // the first OUTLINE_EAGER_LIMIT of them are done before the drawer paints.
  // Everything past that used to keep page 0 forever, and the click handler
  // read page 0 as "nowhere to go" and did nothing whatsoever: a book with more
  // than 300 chapters had a contents list whose bottom half was dead. This is
  // that state, made deterministically on a four-page fixture — the entry's
  // page is cleared, which is exactly what the cap left behind.
  const lateToc = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    const el = document.getElementById("documentOutlineDrawer");
    const entries = api.documentOutlineEntries();
    const target = entries.findIndex((entry) => entry.page > 1 && entry.dest);
    if (target < 0) return { skipped: true };
    const wanted = entries[target].page;
    // Back to page 1, so a jump that does not happen is visible as one.
    api.scrollToDocumentPage(1, 0, { smooth: false });
    await settle(200);
    // Un-resolve it, exactly as the cap left it.
    entries[target].page = 0;
    entries[target].dead = false;
    api.renderDocumentOutline();
    await settle(120);
    if (!document.getElementById("documentTocBtn").getAttribute("aria-expanded") !== false) {
      // The drawer closes on a jump, so re-open it for this one.
      if (!el.classList.contains("is-open")) document.getElementById("documentTocBtn").click();
      await settle(300);
    }
    api.setDrawerSection(el, "contents");
    await settle(120);
    const row = document.querySelectorAll('#documentOutlineList .notes-toc-link')[target];
    const hadNumber = Boolean(row.querySelector(".document-toc-page"));
    row.click();
    await settle(900);
    return {
      wanted,
      hadNumber,
      landedOn: api.currentDocumentPage(),
      resolved: api.documentOutlineEntries()[target].page,
      numberNow: row.querySelector(".document-toc-page")?.textContent || ""
    };
  }`);

  if (lateToc.skipped) {
    notes.push("no outline entry past page 1 with a destination — the late-resolve check had nothing to un-resolve.");
  } else {
    check("a contents row whose page is not resolved yet still jumps",
      lateToc.landedOn === lateToc.wanted,
      `wanted page ${lateToc.wanted}, landed on ${lateToc.landedOn} (row showed a number first: ${lateToc.hadNumber})`);
    check("...and the row gets its page number from that press",
      lateToc.resolved === lateToc.wanted && lateToc.numberNow === String(lateToc.wanted),
      `entry.page=${lateToc.resolved}, row reads “${lateToc.numberNow}”`);
  }

  // A destination the file does not define is a different thing from one not
  // looked up yet, and the reader has to be able to tell: the row says so and
  // the drawer stays open, rather than closing on a jump that did not happen.
  const deadToc = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    const el = document.getElementById("documentOutlineDrawer");
    if (!el.classList.contains("is-open")) document.getElementById("documentTocBtn").click();
    await settle(300);
    api.setDrawerSection(el, "contents");
    const entries = api.documentOutlineEntries();
    const target = entries.findIndex((entry) => entry.dest);
    if (target < 0) return { skipped: true };
    entries[target].page = 0;
    entries[target].dead = false;
    entries[target].dest = "no-such-destination-in-this-file";
    api.renderDocumentOutline();
    await settle(120);
    const row = document.querySelectorAll('#documentOutlineList .notes-toc-link')[target];
    row.click();
    await settle(700);
    return {
      marked: row.closest(".notes-toc-item").dataset.tocUnresolved === "true",
      stillOpen: el.classList.contains("is-open")
    };
  }`);

  if (!deadToc.skipped) {
    check("a contents entry that points nowhere says so instead of doing nothing",
      deadToc.marked, `data-toc-unresolved=${deadToc.marked}`);
    check("...and leaves the contents open, since it took you nowhere",
      deadToc.stillOpen, `drawer open=${deadToc.stillOpen}`);
  }

  // ── 8h. Side by side ────────────────────────────────────────────────────
  //
  // The page and what you wrote on it, in one panel. The layout is a second and
  // third track on .quiz-panel's own grid rather than a new container, because
  // a .pdf-page's offsetParent is .document-stage and pageOffsetTop() measures
  // against it — so the assertions below are about where the boxes ended up on
  // screen, and about the paper still being where it was.
  const split = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.setViewMode("document");
    await settle(300);
    const drawerEl = document.getElementById("documentOutlineDrawer");
    if (!drawerEl.classList.contains("is-open")) document.getElementById("documentTocBtn").click();
    await settle(300);
    api.setDrawerSection(drawerEl, "highlights");
    await settle(200);
    const button = drawerEl.querySelector(".drawer-side-by-side");
    if (!button) return { error: "no Side by side button in the drawer" };
    button.click();
    await settle(700);
    const panel = document.querySelector(".quiz-panel");
    const stage = document.getElementById("documentStage").getBoundingClientRect();
    const pane = document.getElementById("highlightCycle").getBoundingClientRect();
    const cards = document.querySelectorAll("#highlightCycleBody .hl-note");
    const records = api.documentHighlightsInReadingOrder();
    const first = {
      count: document.getElementById("highlightCycleCount").textContent,
      page: api.currentDocumentPage(),
      current: document.querySelector("#highlightCycleBody .hl-note.is-current")?.dataset.highlightKey || ""
    };
    document.getElementById("highlightCycleNextBtn").click();
    await settle(1200);
    const second = {
      count: document.getElementById("highlightCycleCount").textContent,
      page: api.currentDocumentPage(),
      current: document.querySelector("#highlightCycleBody .hl-note.is-current")?.dataset.highlightKey || ""
    };
    // The divider, dragged left. Synthetic PointerEvents, so setPointerCapture
    // has no real pointer to capture — which the handler is written to survive.
    const divider = document.getElementById("splitDivider");
    const grip = divider.getBoundingClientRect();
    const send = (type, x) => divider.dispatchEvent(new PointerEvent(type, {
      bubbles: true, pointerId: 1, clientX: x, clientY: grip.top + grip.height / 2
    }));
    send("pointerdown", grip.left + grip.width / 2);
    send("pointermove", stage.left + (pane.right - stage.left) * 0.4);
    send("pointerup", stage.left + (pane.right - stage.left) * 0.4);
    await settle(500);
    const dragged = {
      stage: Math.round(document.getElementById("documentStage").getBoundingClientRect().width),
      pane: Math.round(document.getElementById("highlightCycle").getBoundingClientRect().width)
    };
    return {
      isSplit: panel.classList.contains("is-split"),
      side: Math.round(pane.left) >= Math.round(stage.right) - 1,
      sameRow: Math.abs(Math.round(pane.top) - Math.round(stage.top)) <= 2,
      ratio: stage.width / (stage.width + pane.width),
      cards: cards.length,
      records: records.length,
      viewMode: api.state.viewMode,
      drawerClosed: !drawerEl.classList.contains("is-open"),
      first, second, dragged
    };
  }`);

  check("the drawer's Highlights half offers side by side, and it opens",
    split.isSplit && !split.error, split.error || `is-split=${split.isSplit}, drawer closed behind it=${split.drawerClosed}`);
  check("...with the paper on the left and its highlights on the right",
    split.side && split.sameRow,
    `pane starts at the stage's right edge=${split.side}, same row=${split.sameRow}`);
  check("...at 3:2", Math.abs((split.ratio || 0) - 0.6) < 0.03, `${((split.ratio || 0) * 100).toFixed(1)}% / ${(100 - (split.ratio || 0) * 100).toFixed(1)}%`);
  check("...without leaving the Document view", split.viewMode === "document", `viewMode=${split.viewMode}`);
  check("...listing every highlight on this paper, with its note under it",
    split.cards === split.records && split.cards > 0,
    `${split.cards} card(s) for ${split.records} highlight(s)`);
  check("▶ moves to the next highlight",
    split.first?.count !== split.second?.count && split.second?.current && split.first?.current !== split.second?.current,
    `${split.first?.count} → ${split.second?.count}`);
  check("...and takes the page with it",
    split.second?.page !== undefined,
    `page ${split.first?.page} → ${split.second?.page}`);
  check("the divider resizes the two halves",
    split.dragged?.pane > split.dragged?.stage * 0.9,
    `${split.dragged?.stage}px / ${split.dragged?.pane}px after dragging to 40%`);

  // On a phone the same 3:2 has to be two ROWS: 390px halved is two thumbnails.
  // Read AFTER the viewport shrinks, so the media query has actually flipped.
  await page.call("Emulation.setDeviceMetricsOverride", {
    width: 390, height: 844, deviceScaleFactor: 2, mobile: true
  });
  const stacked = await page.evaluate(`async () => {
    const { settle } = window.__recall;
    await settle(600);
    // The drag above left the split at 40%. A double-press on the divider is
    // the documented way back to 3:2, so it is exercised here and the heights
    // below are measured against the default rather than against a leftover.
    document.getElementById("splitDivider").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await settle(500);
    const stage = document.getElementById("documentStage").getBoundingClientRect();
    const pane = document.getElementById("highlightCycle").getBoundingClientRect();
    const divider = document.getElementById("splitDivider");
    return {
      stacked: Math.round(pane.top) >= Math.round(stage.bottom) - 1,
      sameColumn: Math.abs(Math.round(pane.left) - Math.round(stage.left)) <= 2,
      cursor: getComputedStyle(divider).cursor,
      orientation: divider.getAttribute("aria-orientation"),
      paneWidth: Math.round(pane.width),
      viewWidth: window.innerWidth,
      ratio: stage.height / (stage.height + pane.height),
      stageHeight: Math.round(stage.height),
      paneHeight: Math.round(pane.height),
      viewHeight: window.innerHeight
    };
  }`);
  check("on a phone the split stacks instead of halving the width",
    stacked.stacked && stacked.sameColumn && stacked.paneWidth > stacked.viewWidth * 0.7,
    `pane ${stacked.paneWidth}px wide, below the page=${stacked.stacked}, in a ${stacked.viewWidth}px viewport`);
  check("...and the divider drags the other way",
    stacked.cursor === "row-resize" && stacked.orientation === "horizontal",
    `cursor=${stacked.cursor}, aria-orientation=${stacked.orientation}`);
  // The heights, and this one has drawn blood: `fr` divides FREE space, which
  // only exists when the container's size in that axis is definite — and down
  // the page, on a phone, .quiz-panel's is not. Flexible ROW tracks in an
  // indefinite container are sized to their CONTENT, so 60fr/40fr gave the
  // paper its 22px minimum and the pane 695px of an 844px screen. The stacked
  // rows are measured lengths now (applyStackedSpace); this is what says so.
  check("...and a double-press on it comes back to 3:2 down the screen",
    Math.abs((stacked.ratio || 0) - 0.6) < 0.04
      && stacked.stageHeight > stacked.viewHeight * 0.35,
    `${stacked.stageHeight}px of paper over ${stacked.paneHeight}px of highlights `
    + `(${((stacked.ratio || 0) * 100).toFixed(1)}%) in a ${stacked.viewHeight}px viewport`);

  // ── ...and the whole of it fits on a screen 390px tall ───────────────────
  //
  // Turned on its side, a phone is ~844x390 and the appbar plus the tabs row
  // take a third of it. Two things then conspired:
  //
  //   * styles/09-all-cards.css gives .quiz-panel `min-height: 520px` on this
  //     breakpoint — right for a panel holding a flashcard, 130px taller than
  //     the screen for one holding a measured split. The page then scrolls past
  //     the panel, and .quiz-panel is overflow:hidden, so what is under it is
  //     nothing at all.
  //   * applyStackedSpace floored --split-space at 240px, so the two halves were
  //     sized for a screen with more room than this one has, and the leftover
  //     inside the panel was blank too.
  //
  // "When there's no highlights left and I'm scrolling I'm being shown blank
  // page" is both of those. The assertion is the plain one: the bottom of the
  // pane is on screen, and the document does not scroll.
  await page.call("Emulation.setDeviceMetricsOverride", {
    width: 844, height: 390, deviceScaleFactor: 2, mobile: true
  });
  const shortScreen = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    await settle(600);
    const read = () => {
      const panel = document.querySelector(".quiz-panel").getBoundingClientRect();
      const pane = document.getElementById("highlightCycle").getBoundingClientRect();
      const stage = document.getElementById("documentStage").getBoundingClientRect();
      return {
        panelBottom: Math.round(panel.bottom),
        paneBottom: Math.round(pane.bottom),
        stageHeight: Math.round(stage.height),
        paneHeight: Math.round(pane.height),
        scrollable: Math.round(document.documentElement.scrollHeight - document.documentElement.clientHeight),
        viewHeight: window.innerHeight
      };
    };
    const before = read();
    // ...and again once the chrome folds, which moves the stage's top by ~130px
    // and fires no resize event at all. The measurement is re-taken from
    // applyChromeCollapse's own hook; without that the halves stay sized for the
    // layout that is no longer on screen.
    api.setFocusMode(true);
    await settle(600);
    const folded = read();
    api.setFocusMode(false);
    await settle(400);
    return { before, folded };
  }`);
  check("a landscape phone's split fits the screen it is on",
    shortScreen.before?.paneBottom <= shortScreen.before?.viewHeight + 2
      && shortScreen.before?.scrollable <= 2,
    `pane ends at ${shortScreen.before?.paneBottom}px in a ${shortScreen.before?.viewHeight}px viewport, `
    + `${shortScreen.before?.scrollable}px of page scroll`);
  // ...and it is still on screen once the chrome folds. At this width the split
  // is two columns rather than two rows, so the panel's height does not change
  // here — what this rules out is the fold leaving the page scrollable behind a
  // panel that has stopped fitting.
  check("...and stays on it once the chrome folds away",
    shortScreen.folded?.paneBottom <= shortScreen.folded?.viewHeight + 2
      && shortScreen.folded?.scrollable <= 2,
    `pane ends at ${shortScreen.folded?.paneBottom}px of ${shortScreen.folded?.viewHeight}px, `
    + `${shortScreen.folded?.scrollable}px of page scroll`);

  await page.call("Emulation.setDeviceMetricsOverride", {
    width: 1280, height: 900, deviceScaleFactor: 1, mobile: false
  });
  const splitClosed = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    await settle(300);
    // Leaving for a view that is not a reading surface closes it. There is
    // nowhere else for these cards to be — the Highlights tab that used to hold
    // them is gone — so the pane going away is the whole of the answer.
    api.setViewMode("cards");
    await settle(500);
    const closed = {
      isSplit: document.querySelector(".quiz-panel").classList.contains("is-split"),
      paneHidden: document.getElementById("highlightCycle").hidden
    };
    api.setViewMode("document");
    await settle(400);
    return closed;
  }`);

  check("leaving for a view with nothing to be beside puts the split away",
    !splitClosed.isSplit && splitClosed.paneHidden,
    `is-split=${splitClosed.isSplit}, pane hidden=${splitClosed.paneHidden}`);

  // The Notes panel's own drawer does the same thing, and must list a DIFFERENT
  // set: a PDF deck's Notes tab is an ordinary note the reader may well have
  // highlighted too, and the whole point of the drawer's split is that each
  // panel lists what was marked on IT. A pane beside the note showing the
  // paper's highlights would be the bug this feature is meant to remove.
  const notesSplit = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.setViewMode("notes");
    await settle(400);
    // Two marks in the note body, made the way the note itself stores them.
    const q = String.fromCharCode(34);
    const body = 'A first marked <mark data-color=' + q + 'green' + q + '>phrase in the note</mark> here.\\n\\n'
      + 'And a second <mark data-color=' + q + 'blue' + q + '>phrase further down</mark> it.\\n\\n';
    api.state.notes = body + api.state.notes;
    api.renderNotesView();
    await settle(500);
    document.getElementById("notesTocBtn").click();
    await settle(400);
    const drawerEl = document.getElementById("notesTocDrawer");
    api.setDrawerSection(drawerEl, "highlights");
    await settle(250);
    const button = drawerEl.querySelector(".drawer-side-by-side");
    if (!button) return { error: "no Side by side button in the notes drawer" };
    button.click();
    await settle(700);
    const stage = document.getElementById("notesStage").getBoundingClientRect();
    const pane = document.getElementById("highlightCycle").getBoundingClientRect();
    const keys = Array.from(document.querySelectorAll("#highlightCycleBody .hl-note"))
      .map((card) => card.dataset.highlightKey);
    const out = {
      isSplit: document.querySelector(".quiz-panel").classList.contains("is-split"),
      beside: Math.round(pane.left) >= Math.round(stage.right) - 1,
      viewMode: api.state.viewMode,
      keys,
      count: document.getElementById("highlightCycleCount").textContent
    };
    api.closeHighlightSplit();
    await settle(200);
    return out;
  }`);

  check("the notes drawer opens the same split beside the note",
    notesSplit.isSplit && notesSplit.beside && notesSplit.viewMode === "notes",
    notesSplit.error || `is-split=${notesSplit.isSplit}, beside the note=${notesSplit.beside}`);
  check("...listing the NOTE's own marks, not the paper's",
    (notesSplit.keys || []).length >= 2 && (notesSplit.keys || []).every((k) => k.startsWith("mark:")),
    `${(notesSplit.keys || []).length} card(s): ${(notesSplit.keys || []).join(", ")} · ${notesSplit.count}`);

  // ── ...and moving the split between the two surfaces ────────────────────
  //
  // The split FOLLOWS the reader between Notes and Document rather than closing,
  // and the other surface's list is a different list — so the position in this
  // one means nothing over there. It was kept anyway, and because it was almost
  // always still in range, nearestCycleIndex returned it unchanged and its whole
  // "the first highlight on or after the page you are looking at" answer never
  // ran. Standing on the paper's last highlight and tapping Notes landed the
  // pane on whichever mark happened to share that index.
  //
  // The note now carries two marks (the stage above put them there) and the
  // fixture's paper carries two highlights, so "kept the index" and "started
  // afresh" are two different cards and the check can tell them apart.
  const surfaceSwap = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.setViewMode("document");
    await settle(400);
    api.openHighlightSplit("document");
    await settle(600);
    const records = api.documentHighlightsInReadingOrder();
    if (records.length < 2) return { error: "the fixture has fewer than two document highlights" };
    // The LAST one, so the index being carried over is not 0 — which is the
    // answer a fresh start gives, and would hide the bug.
    api.cycleToLocator({ highlightId: records[records.length - 1].id });
    await settle(300);
    const from = document.querySelector("#highlightCycleBody .hl-note.is-current")?.dataset.highlightKey || "";
    api.setViewMode("notes");
    await settle(700);
    const out = {
      from,
      landed: document.querySelector("#highlightCycleBody .hl-note.is-current")?.dataset.highlightKey || "",
      count: document.getElementById("highlightCycleCount").textContent
    };
    api.closeHighlightSplit();
    await settle(200);
    return out;
  }`);

  check("moving the split to the other surface starts at the top of ITS list",
    !surfaceSwap.error && surfaceSwap.landed === "mark:0",
    surfaceSwap.error || `stood on ${surfaceSwap.from || "nothing"}, landed on ${surfaceSwap.landed || "nothing"} (${surfaceSwap.count})`);

  // ── 8b-iv. The pane's scroll stays in the pane ───────────────────────────
  //
  // "When I'm coming to the end of the scroll in the highlights panel, I'm
  // scrolling the main app and being shown blank page." A scroller that reaches
  // its end hands the rest of the wheel to whichever ancestor will take it, and
  // .hc-body carried no overscroll-behavior at all — so the app slid out from
  // under the reader, and .quiz-panel being overflow:hidden, what was left
  // behind it was nothing.
  //
  // This is the CHAINING half of that report. The sizing half — a panel taller
  // than the screen it is on — is the landscape-phone pair above; the two are
  // independent and neither subsumes the other.
  //
  // Both premises are established rather than assumed, because either one being
  // false makes the wheel a no-op and the check vacuous:
  //
  //   * the PAGE has to be able to scroll. --app-height is the app's own lever
  //     for that — the Style panel writes exactly this property, and
  //     src/ui/overlays.js names an App height over 100% as the one
  //     configuration where the document scrolls at all;
  //   * the LIST has to be able to scroll, or .hc-body is not a scroll container
  //     and the wheel passes straight through it whatever overscroll-behavior
  //     says. Long notes on the fixture's highlights are what make the two cards
  //     taller than the pane.
  //
  // The wheel is dispatched through the browser's own input pipeline rather than
  // synthesised in the page: scroll chaining is something the compositor does
  // between scrollers, and a `new WheelEvent` never reaches it.
  const chainSetup = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.setViewMode("document");
    await settle(300);
    api.openHighlightSplit("document");
    await settle(600);
    const records = api.documentHighlightsInReadingOrder();
    if (!records.length) return { error: "the fixture has no document highlights" };
    window.__hcNotesWere = records.map((record) => [record.id, api.documentHighlightNote(record.id)]);
    const long = ("A long note, written beside the paper, so that this card is "
      + "taller than the pane it sits in and the list beneath it can be "
      + "scrolled to an end at all. ").repeat(40);
    records.forEach((record) => api.setDocumentHighlightNote(record.id, long));
    await settle(900);
    // The one configuration where the document itself scrolls. Kept so the
    // teardown below can put back exactly what was there.
    window.__appHeightWas = document.documentElement.style.getPropertyValue("--app-height");
    document.documentElement.style.setProperty("--app-height", "160vh");
    await settle(500);
    const list = document.getElementById("highlightCycleBody");
    list.scrollTop = list.scrollHeight;
    await settle(400);
    const box = list.getBoundingClientRect();
    const root = document.documentElement;
    return {
      pageCanScroll: root.scrollHeight > root.clientHeight + 1,
      listCanScroll: list.scrollHeight > list.clientHeight + 1,
      atEnd: list.scrollTop >= list.scrollHeight - list.clientHeight - 2,
      behaviour: getComputedStyle(list).overscrollBehaviorY,
      x: Math.round(box.left + box.width / 2),
      y: Math.round(box.top + box.height / 2),
      panelTop: Math.round(document.querySelector(".quiz-panel").getBoundingClientRect().top)
    };
  }`);
  // Four of them, well past the end: one wheel can be absorbed by the list's
  // own last few pixels, and the report is about what happens when the reader
  // keeps going.
  if (!chainSetup.error) {
    for (let i = 0; i < 4; i += 1) {
      await page.call("Input.dispatchMouseEvent", {
        type: "mouseWheel", x: chainSetup.x, y: chainSetup.y, deltaX: 0, deltaY: 320
      });
    }
  }
  const chained = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    await settle(500);
    const root = document.documentElement;
    const out = {
      page: Math.round(root.scrollTop || window.scrollY || 0),
      layout: Math.round(document.querySelector(".study-layout")?.scrollTop || 0),
      shell: Math.round(document.querySelector(".app-shell")?.scrollTop || 0),
      panelTop: Math.round(document.querySelector(".quiz-panel").getBoundingClientRect().top)
    };
    if (window.__appHeightWas) document.documentElement.style.setProperty("--app-height", window.__appHeightWas);
    else document.documentElement.style.removeProperty("--app-height");
    (window.__hcNotesWere || []).forEach(([id, note]) => api.setDocumentHighlightNote(id, note));
    await settle(600);
    return out;
  }`);

  check("the pane's own scroll is what the wheel moves, past its end too",
    !chainSetup.error && chainSetup.pageCanScroll && chainSetup.listCanScroll && chainSetup.atEnd
      && chainSetup.behaviour === "contain",
    chainSetup.error || `overscroll-behavior-y=${chainSetup.behaviour}, page scrollable=${chainSetup.pageCanScroll}, `
      + `list scrollable=${chainSetup.listCanScroll}, at its end=${chainSetup.atEnd}`);
  check("...so four wheels past it move neither the page nor the panel",
    !chainSetup.error && chained.page === 0 && chained.layout === 0 && chained.shell === 0
      && Math.abs(chained.panelTop - chainSetup.panelTop) <= 2,
    `page ${chained.page}px, .study-layout ${chained.layout}px, .app-shell ${chained.shell}px, `
      + `panel top ${chainSetup.panelTop} → ${chained.panelTop}`);

  // ── 8b-v. ...and a jump lands the highlight in the MIDDLE ────────────────
  //
  // "I am being correctly taken to that specific location, but that is almost at
  // the start of the page." resolveDocumentAnchor reports the ratio of the
  // highlight's TOP edge and scrollToDocumentPage put that ratio on the top edge
  // of the viewport, so the marked words sat flush against the top of the screen
  // with the whole page below them and nothing above.
  //
  // The aiming is asserted here directly rather than through a jump, and the
  // numbers are exact rather than a tolerance band, because a jump cannot say
  // which of three things it exercised: `smooth: false` and a laid-out page
  // leave nothing settling, so a pixel is a pixel. What a jump WOULD add — that
  // the reader's route reaches this at all — is the check after it.
  //
  // The three alignments have to be told apart, and the fixture's own highlights
  // cannot tell them apart: both sit near the top of page 2, where centring is
  // clamped to the page top and therefore looks exactly like the behaviour it
  // replaced. So the ratio is CHOSEN, from the page and viewport actually on
  // screen, to be far enough down the page that centring has room — and `roomy`
  // asserts that choice worked rather than assuming it.
  const aim = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.closeHighlightSplit();
    api.setViewMode("document");
    await settle(400);
    const view = document.getElementById("documentView");
    const pageNo = Math.min(2, api.currentPdfPageCount() || 1);
    await api.whenDocumentPageReady(pageNo);
    await settle(300);
    const pageEl = api.pdfPageElement(pageNo);
    if (!pageEl) return { error: "page " + pageNo + " has no element to measure" };
    const pageH = pageEl.offsetHeight;
    const viewH = view.clientHeight;
    const span = 0.02;
    const ratio = Math.min(0.9, (viewH / 2) / pageH + 0.08);
    // Where the target sits relative to the top of the scrollport, now.
    const at = () => {
      const from = pageEl.getBoundingClientRect().top - view.getBoundingClientRect().top;
      return { top: from + pageH * ratio, middle: from + pageH * (ratio + span / 2), page: from };
    };

    api.scrollToDocumentPage(pageNo, ratio, { smooth: false });
    await settle(250);
    const topAligned = Math.round(at().top);

    api.scrollToDocumentPage(pageNo, ratio, { align: "center", span, smooth: false });
    await settle(250);
    const offCentre = Math.round(at().middle - viewH / 2);

    // ...and the clamp. The same call aimed at the very top of the page must not
    // scroll ABOVE that page: "which page am I on" is whatever sits at the top
    // of the viewport, so a highlight centred out of its own page renames it.
    api.scrollToDocumentPage(pageNo, 0, { align: "center", span, smooth: false });
    await settle(250);
    return {
      pageNo,
      pageH: Math.round(pageH),
      viewH: Math.round(viewH),
      ratio: Number(ratio.toFixed(3)),
      roomy: pageH * ratio >= viewH / 2,
      topAligned,
      offCentre,
      clamped: Math.round(at().page),
      clampedPage: api.currentDocumentPage()
    };
  }`);

  check("the aim has a page with room above the target to centre into",
    !aim.error && aim.roomy,
    aim.error || `ratio ${aim.ratio} of a ${aim.pageH}px page in a ${aim.viewH}px view`);
  check("a page jump still lands the point it names on the top of the view",
    !aim.error && Math.abs(aim.topAligned) <= 4,
    aim.error || `${aim.topAligned}px from the top`);
  check("...and a highlight jump lands it in the middle instead",
    !aim.error && Math.abs(aim.offCentre) <= 4,
    aim.error || `${aim.offCentre}px off the centre of a ${aim.viewH}px view`);
  check("...but never above the page the highlight is on",
    !aim.error && Math.abs(aim.clamped) <= 4 && aim.clampedPage === aim.pageNo,
    aim.error || `page top ${aim.clamped}px from the top of the view, reading as page ${aim.clampedPage}`);

  // The reader's route to all of that: a card's own "Go to →", which is where
  // the alignment is CHOSEN (scheduleNoteJump's document branch) rather than
  // applied. Asserted as the reader would judge it — the marked words are on
  // screen, below the top edge, and the paper still says it is on their page.
  const goneTo = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.setViewMode("document");
    await settle(300);
    api.openHighlightSplit("document");
    await settle(600);
    const records = api.documentHighlightsInReadingOrder();
    const target = records[records.length - 1];
    if (!target) return { error: "the fixture has no document highlights" };
    await api.whenDocumentPageReady(target.page || 1);
    // Somewhere else first, so the jump has to actually travel.
    api.scrollToDocumentPage(1, 0, { smooth: false });
    await settle(400);
    const card = document.querySelector('#highlightCycleBody .hl-note[data-highlight-key="doc:' + target.id + '"]');
    const goto = card?.querySelector(".hl-note-goto");
    if (!goto) return { error: "the pane lists no Go to for the last highlight" };
    goto.click();
    // Past the 260ms second pass AND the smooth scroll it starts.
    await settle(1800);
    const view = document.getElementById("documentView").getBoundingClientRect();
    const marks = Array.from(document.querySelectorAll('.pdf-mark[data-highlight-id="' + target.id + '"]'));
    if (!marks.length) return { error: "the highlight painted no marks after the jump" };
    const top = Math.min(...marks.map((mark) => mark.getBoundingClientRect().top));
    const bottom = Math.max(...marks.map((mark) => mark.getBoundingClientRect().bottom));
    const out = {
      fromTop: Math.round(top - view.top),
      fromBottom: Math.round(view.bottom - bottom),
      landedOn: api.currentDocumentPage(),
      wanted: target.page || 1
    };
    api.closeHighlightSplit();
    await settle(300);
    return out;
  }`);

  check("a press on a card's Go to brings its highlight onto the screen",
    !goneTo.error && goneTo.fromTop >= 0 && goneTo.fromBottom >= 0,
    goneTo.error || `${goneTo.fromTop}px below the top, ${goneTo.fromBottom}px above the bottom`);
  check("...on the page the card says it is on",
    !goneTo.error && goneTo.landedOn === goneTo.wanted,
    goneTo.error || `wanted page ${goneTo.wanted}, landed on ${goneTo.landedOn}`);

  // ── 8c. Exporting the paper with the notes on it ─────────────────────────
  //
  // The Document view's own export, which is the one thing this surface could
  // not do: save a copy gave you the ORIGINAL file, and the Highlights tab gave
  // you a list of passages — neither is the paper you read with what you wrote
  // printed under each page.
  //
  // The print DOCUMENT is built here rather than printed: printPreparedDocument
  // opens a browser print dialog, which a headless check cannot dismiss. What is
  // asserted is everything up to that point, which is where all the risk is —
  // the pages rasterise, the right ones are chosen, and every note lands under
  // its own page.
  const docExport = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.setViewMode("document");
    await settle(300);
    const all = await api.buildDocumentPrintDocument("Fixture", { annotatedOnly: false });
    const annotated = await api.buildDocumentPrintDocument("Fixture", { annotatedOnly: true });
    // split(), not a regex literal: this whole function is a template literal
    // handed to CDP, and a "/" in it is one more thing to escape correctly.
    const countOf = (html, needle) => html.split(needle).length - 1;
    const sheets = (html) => countOf(html, 'class="doc-print-sheet"');
    const images = (html) => countOf(html, '<img src="data:image');
    return {
      pageCount: api.currentPdfPageCount(),
      allSheets: sheets(all),
      allImages: images(all),
      annotatedSheets: sheets(annotated),
      annotatedPages: api.documentPrintPageCount({ annotatedOnly: true }),
      // The note under the page it belongs to, and the excerpt beside it.
      annotatedCarriesTheNote: annotated.includes("doc-print-note-body"),
      // annotatedOnly must not silently print nothing when there ARE notes.
      annotatedNotEmpty: !annotated.includes("No page of this document has a note"),
      // ...and the notes-only export is the highlights pipeline with two flags.
      notesOnly: api.buildHighlightsPrintDocument("Fixture", {
        annotatedOnly: true, groupByPage: true, includeNotes: true, includeChapter: false
      })
    };
  }`);

  check("every page of the document rasterises for the export",
    docExport.allSheets === docExport.pageCount && docExport.allImages === docExport.pageCount,
    `${docExport.allSheets} sheet(s), ${docExport.allImages} image(s) for ${docExport.pageCount} page(s)`);
  check("...and 'only the annotated pages' prints just those",
    docExport.annotatedPages > 0
      && docExport.annotatedSheets === docExport.annotatedPages
      && docExport.annotatedSheets < docExport.pageCount,
    `${docExport.annotatedSheets} of ${docExport.pageCount} page(s)`);
  check("...with the note printed under its own page",
    docExport.annotatedCarriesTheNote && docExport.annotatedNotEmpty);
  check("the notes-only export groups them by page",
    docExport.notesOnly.includes("highlight-export-page-heading")
      && !docExport.notesOnly.includes("highlight-export-page\">"),
    docExport.notesOnly.includes("highlight-export-page-heading") ? "" : "no page heading");

  // The export button beside the tabs: one control, rebuilt per view, and it
  // must never offer a Cards row from the Document view.
  const exportMenu = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    const rowsFor = async (mode) => {
      api.setViewMode(mode);
      await settle(220);
      api.paintViewExportMenu();
      return Array.from(document.querySelectorAll("#viewExportMenu [data-view-export]"))
        .map((b) => b.dataset.viewExport);
    };
    const document_ = await rowsFor("document");
    const notes = await rowsFor("notes");
    const cards = await rowsFor("cards");
    api.setViewMode("document");
    await settle(220);
    const btn = document.getElementById("viewExportBtn");
    const box = btn.getBoundingClientRect();
    return { document_, notes, cards, visible: box.width > 0 && box.height > 0 };
  }`);

  check("the export button is on screen beside the tabs", exportMenu.visible);
  // The invariant is that a row belongs to the surface you are looking at —
  // asserted as "every row carries this view's prefix", which is the same thing
  // for as long as every row IS a format of the view.
  //
  // "hl:open" is the exception, and it is deliberate. It is not a format of
  // anything: it opens #exportHighlightsModal, which asks its own questions and
  // then exports in whichever format is chosen there. It arrived when the ☰
  // drawer's three export rows were removed as duplicates of this menu — that
  // one had nothing here to be a duplicate OF, so rather than delete it, it
  // became a row on the two views that can carry highlights. So it is allowed
  // on either reading view and nowhere else, and the "no Cards row in the
  // Document view" rule this case exists for is unchanged.
  const surfaceRows = (rows, prefix) => rows.filter((row) => row !== "hl:open").every((row) => row.startsWith(prefix));
  check("...offering the document's own exports in the Document view",
    surfaceRows(exportMenu.document_, "doc:")
      && exportMenu.document_.includes("doc:annotated-pdf")
      && exportMenu.document_.includes("doc:original"),
    exportMenu.document_.join(", "));
  check("...the notes exports in Notes, and the card exports in Cards",
    surfaceRows(exportMenu.notes, "notes:") && exportMenu.cards.includes("pdf"),
    `${exportMenu.notes.length} notes row(s), ${exportMenu.cards.length} cards row(s)`);
  check("...and the highlights export on both reading views, but not on Cards",
    exportMenu.document_.includes("hl:open")
      && exportMenu.notes.includes("hl:open")
      && !exportMenu.cards.includes("hl:open"),
    `document ${exportMenu.document_.includes("hl:open")}, notes ${exportMenu.notes.includes("hl:open")}, cards ${exportMenu.cards.includes("hl:open")}`);

  // ── 9. The reading rail ──────────────────────────────────────────────────
  //
  // Focus mode folds the appbar and the view-mode row away, which is the point
  // of it and also takes the contents, the four views and the way back to My
  // Decks with them. The rail is what stays behind.
  //
  // It used to be asserted OFF screen while the chrome was expanded — a second
  // copy of a visible control. That is no longer the contract, and the reason is
  // the report this section now covers: the rail could never be the way IN. On a
  // landscape phone the routes into focus mode were a scroll (portrait-gated,
  // back when folding was scroll-driven — since removed, see the note at the
  // top of src/ui/chrome.js), Ctrl+. (no keyboard) and a row three presses deep
  // in the notes ⋯ menu. So the rail is on screen whenever a deck is open, and
  // what body.chrome-collapsed decides is how LOUD it is: the two assertions
  // are now "always there" and "louder once the chrome folds".
  //
  // Read through getComputedStyle rather than the hidden attribute, because the
  // fact is decided by a :has() rule from <body> and an element that is merely
  // present in the markup would pass a naive check.
  const rail = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    const shown = () => {
      const node = document.getElementById("readingRail");
      return Boolean(node) && getComputedStyle(node).display !== "none";
    };
    const gripAlpha = () => {
      const node = document.getElementById("readingRailGrip");
      return node ? Number(getComputedStyle(node).opacity) : -1;
    };
    api.setFocusMode(false);
    await settle(150);
    const beforeFocus = shown();
    const quietAlpha = gripAlpha();
    api.setFocusMode(true);
    // The fold is a 220ms CSS transition (styles/16-mobile-reading.css:331), so
    // the row's height is only honest once it has finished — 150ms here caught
    // it mid-collapse and read as a rail that had not appeared.
    await settle(450);
    const inFocus = shown();
    const loudAlpha = gripAlpha();
    // Focus mode folds the title bar and NOTHING ELSE: the tab row, with the
    // tabs and the file's tools, stays on screen. "The focus mode is hiding too
    // much like the tabs and tools, it should hide only the titlebar."
    const appbarFolded = document.querySelector(".appbar").getBoundingClientRect().height < 2;
    const rowShown = document.getElementById("viewModeRow").getBoundingClientRect().height > 10;
    // The grip itself, before it is pressed. "I am not seeing anything in focus
    // mode" was a report about a control that WAS on screen and rendering — a
    // 9px, 26%-alpha stripe sitting on top of the scrollbar. So a display test
    // is not enough: it has to be a box a finger can find, and it has to be the
    // thing under its own centre rather than something painted over it.
    const grip = document.getElementById("readingRailGrip");
    const gripRect = grip.getBoundingClientRect();
    const gripBox = { w: Math.round(gripRect.width), h: Math.round(gripRect.height) };
    const hit = document.elementFromPoint(gripRect.left + gripRect.width / 2, gripRect.top + gripRect.height / 2);
    const gripIsHit = Boolean(hit) && (hit === grip || grip.contains(hit));
    // Expand it the way a reader does, and count what it offers.
    grip.click();
    await settle(120);
    const tray = document.getElementById("readingRailTray");
    const expanded = getComputedStyle(tray).display !== "none";
    const visible = () => Array.from(tray.querySelectorAll("button")).filter((b) => !b.hidden);
    const buttons = visible().length;
    // The ROWS, not every button in the tray: the head's ✕ is a button too and
    // is deliberately a glyph with no label, the same as every other close
    // control in the app.
    const rows = () => visible().filter((b) => b.classList.contains("reading-rail-btn"));
    const labelled = rows().every((b) => (b.querySelector(".rr-label")?.textContent || "").trim().length > 0);
    // Sixteen rows in a column is a list to search rather than a menu to read,
    // so each run of rows carries a heading built from its data-rail-group.
    const groups = Array.from(document.querySelectorAll("#readingRailTray .rr-group"))
      .filter((g) => !g.hidden)
      .map((g) => g.textContent.trim());
    // ...and the two mode toggles are pinned to the bottom of the scroller
    // rather than being simply the last rows of it. On a landscape phone the
    // tray scrolls, and "the last two rows of sixteen" put focus mode and full
    // screen below the fold on the one screen shape that needs them most.
    // Guarded for the same reason as the text layer above: a tray that has not
    // been built yet is one failed assertion, not a TypeError that takes the
    // rest of the file with it.
    const modesEl = document.querySelector("#readingRailTray .rr-modes");
    const modesStick = modesEl ? getComputedStyle(modesEl).position === "sticky" : false;
    const modesInView = (() => {
      const box = document.querySelector("#readingRailTray .rr-modes")?.getBoundingClientRect();
      const tray = document.getElementById("readingRailTray")?.getBoundingClientRect();
      if (!box || !tray) return false;
      return box.bottom <= tray.bottom + 1 && box.top >= tray.top - 1 && box.height > 0;
    })();
    // What it OFFERS, by name, rather than how many rows it happens to have.
    // A count is a test that fails every time a control is added and passes
    // every time the wrong one is removed; these are the things focus mode
    // takes away, so these are the things the rail has to give back.
    const offers = (action) => visible().some((b) => b.dataset.railAction === action);
    // What the rail owes a reader in EVERY view. "focus" was "leave-focus", a
    // one-way button: the rail could turn focus mode off and had no way to say
    // it was on, while the real toggle sat inside the row focus mode used to
    // fold away. Both modes are toggles here now, which is what the two assertions
    // below are about.
    const railOffers = ["decks", "contents", "style", "sync", "immersive", "focus"]
      .filter((action) => !offers(action));
    // ...and both of them SAY which way they are set — to a reader, not only to
    // a screen reader. refreshReadingRailModes has mirrored aria-pressed onto
    // these rows since the rail was written and no stylesheet ever painted it,
    // so every one of them was a working toggle that looked identical on and
    // off. Read back through getComputedStyle for exactly that reason: the
    // attribute being right is the half that was already true.
    const modeRow = (action) => visible().find((b) => b.dataset.railAction === action) || null;
    const pressedPaints = (action) => {
      const row = modeRow(action);
      if (!row) return false;
      const was = row.getAttribute("aria-pressed");
      row.setAttribute("aria-pressed", "false");
      const off = getComputedStyle(row).backgroundColor;
      row.setAttribute("aria-pressed", "true");
      const on = getComputedStyle(row).backgroundColor;
      row.setAttribute("aria-pressed", was === null ? "false" : was);
      return off !== on;
    };
    const modesAnnounce = ["focus", "immersive"].every((a) => Boolean(modeRow(a)?.hasAttribute("aria-pressed")));
    const modesPaint = ["focus", "immersive"].every(pressedPaints);
    // ...and the rows that belong to one surface. A row that does nothing when
    // pressed is worse than no row, and "Fit to width" has no page to fit while
    // a markdown note is being read.
    const documentRows = ["fit-width", "dark-page", "region"];
    // "inline-notes" is not here any more: the mode that printed every
    // highlight's note into the paragraph it annotated is gone, and a note is
    // read by pressing the fold on its highlight.
    //
    // Nor is "bookmark-set", and nor is this list about the notes any more. The
    // bookmark used to be two notes-only rows; the sync saves the spot now, and
    // what is left is the way BACK — which belongs to both reading surfaces,
    // because a paper's reader has no other door to it (.notes-head, where the
    // button lives, is not shown over a PDF). So the question changed shape: it
    // is no longer "which view", it is "is there a bookmark at all". Measured
    // below, in both views, before and after there is one.
    const documentRowsInDocument = documentRows.filter((action) => !offers(action));
    const bookmarkSetGone = !document.querySelector('[data-rail-action="bookmark-set"], #bookmarkSetBtn');
    const goBeforeInDocument = offers("bookmark-go");
    const documentIconShown = !tray.querySelector('[data-view-mode="document"]').hidden;
    const activeMatches = tray.querySelector('[data-view-mode="document"]').classList.contains("is-active");
    // The tray's own view buttons have to actually switch view.
    tray.querySelector('[data-view-mode="notes"]').click();
    await settle(250);
    const switched = api.state.viewMode;
    const collapsedAfterUse = getComputedStyle(tray).display === "none";
    // ...and the two sets have to have swapped over with the view.
    grip.click();
    await settle(120);
    const documentRowsOutside = documentRows.filter((action) => offers(action));
    document.getElementById("readingRail").dataset.expanded = "false";
    api.setViewMode("notes");
    await settle(250);
    grip.click();
    await settle(120);
    const goBeforeInNotes = offers("bookmark-go");
    document.getElementById("readingRail").dataset.expanded = "false";
    // ...and now there is one. Written straight onto the deck rather than
    // through a sync: reconcileAllDecks wants a signed-in client, and the rule
    // under test is refreshReadingRailRows', not the capture's.
    api.state.meta.bookmark = { offset: 0, pdfPage: 1, ratio: 0, text: "Page 1", at: Date.now() };
    api.refreshBookmarkButtonUI();
    grip.click();
    await settle(120);
    const goAfterInNotes = offers("bookmark-go");
    document.getElementById("readingRail").dataset.expanded = "false";
    api.setViewMode("document");
    await settle(250);
    grip.click();
    await settle(120);
    const goAfterInDocument = offers("bookmark-go");
    document.getElementById("readingRail").dataset.expanded = "false";
    api.setViewMode("notes");
    await settle(250);
    // ...and leaving focus mode has to take the rail with it.
    api.setFocusMode(false);
    await settle(450);
    const afterFocus = shown();
    api.setViewMode("document");
    await settle(200);
    return { beforeFocus, inFocus, appbarFolded, rowShown, expanded, buttons, labelled, groups, modesStick, modesInView, quietAlpha, loudAlpha, gripBox, gripIsHit, modesAnnounce, modesPaint, documentIconShown, activeMatches, switched, collapsedAfterUse, afterFocus, railOffers, documentRowsInDocument, documentRowsOutside, bookmarkSetGone, goBeforeInDocument, goBeforeInNotes, goAfterInNotes, goAfterInDocument };
  }`);

  check("the rail is on screen whether or not focus mode is on",
    rail.beforeFocus === true && rail.inFocus === true && rail.afterFocus === true,
    `before=${rail.beforeFocus} in=${rail.inFocus} after=${rail.afterFocus}`);
  check("...quiet while the chrome is up, full strength once the title bar folds",
    rail.quietAlpha < rail.loudAlpha && rail.quietAlpha > 0 && rail.appbarFolded,
    `opacity ${rail.quietAlpha} → ${rail.loudAlpha}, appbarFolded=${rail.appbarFolded}`);
  check("focus mode folds the title bar only: the tab row stays on screen",
    rail.appbarFolded && rail.rowShown,
    `appbarFolded=${rail.appbarFolded}, rowShown=${rail.rowShown}`);
  check("...as a hamburger big enough to find, and hittable",
    rail.gripBox.w >= 24 && rail.gripBox.h >= 24 && rail.gripIsHit,
    `${rail.gripBox.w}×${rail.gripBox.h}px · hit=${rail.gripIsHit}`);
  check("the grip expands it into the controls focus mode took",
    rail.expanded && rail.railOffers.length === 0,
    rail.railOffers.length ? `missing: ${rail.railOffers.join(", ")}` : `${rail.buttons} row(s)`);
  check("...with both reading modes as toggles, not a one-way Leave focus",
    rail.modesAnnounce, `aria-pressed on focus + immersive = ${rail.modesAnnounce}`);
  check("...and a pressed one that actually looks pressed",
    rail.modesPaint, `the aria-pressed rule paints = ${rail.modesPaint}`);
  check("...every one of them named, not just drawn",
    rail.labelled, `labels=${rail.labelled}`);
  check("...gathered under headings rather than run together as one list",
    rail.groups.length >= 3, rail.groups.join(" · ") || "no headings");
  check("...and the two modes pinned to the bottom, never below the fold",
    rail.modesStick && rail.modesInView,
    `sticky=${rail.modesStick} inView=${rail.modesInView}`);
  check("...with the document's own controls in the document view, and only there",
    rail.documentRowsInDocument.length === 0 && rail.documentRowsOutside.length === 0,
    rail.documentRowsInDocument.length
      ? `missing in Document: ${rail.documentRowsInDocument.join(", ")}`
      : rail.documentRowsOutside.length
        ? `shown outside Document: ${rail.documentRowsOutside.join(", ")}`
        : "3 row(s), Document only");
  check("...and no row for setting a bookmark, on either surface",
    rail.bookmarkSetGone, `a set-bookmark control is still in the page = ${!rail.bookmarkSetGone}`);
  check("...nor a way back to one, until a sync has saved somewhere to go",
    rail.goBeforeInDocument === false && rail.goBeforeInNotes === false,
    `document=${rail.goBeforeInDocument} notes=${rail.goBeforeInNotes}`);
  check("...and once there is one, it is offered over the paper as well as the note",
    rail.goAfterInNotes === true && rail.goAfterInDocument === true,
    `notes=${rail.goAfterInNotes} document=${rail.goAfterInDocument}`);
  check("...including the Document view, lit for the view you are in",
    rail.documentIconShown && rail.activeMatches,
    `shown=${rail.documentIconShown} active=${rail.activeMatches}`);
  check("...and its view buttons switch view, then put the tray away",
    rail.switched === "notes" && rail.collapsedAfterUse,
    `viewMode=${rail.switched} collapsed=${rail.collapsedAfterUse}`);

  // ── 9b. A phone, an amoled theme, dark page, focus mode ──────────────────
  //
  // The report this exists for: open a PDF deck's PDF tab on an Android
  // phone and get a full-screen black rectangle where the paper should be, and
  // it never comes back — not by scrolling, not by pinching, not by leaving the
  // tab and coming back.
  //
  // Everything above this line passed against the code that did that, which is
  // the first thing worth saying about it. Section 2b even drives two zooms in
  // one tick specifically to catch a page left blank. What none of it did was
  // run as a PHONE: emulatePhone is the mechanism, and the half that matters is
  // not the 390px — it is setTouchEmulationEnabled, because `(pointer: coarse)`
  // is the media query documentObserverLead() branches on. A "phone" check that
  // only narrows the viewport runs the desktop render path and proves nothing
  // about the device every one of these reports came from.
  //
  // Four things had to be true at once for that to be ONE report rather than
  // four, and all four are asserted below:
  //
  //   * --surface-2 was defined in no theme, so .document-scroll's
  //     `background: var(--surface-2, var(--bg))` always took the fallback —
  //     and three themes set --bg to #000000. An empty scroller was a pure
  //     black panel;
  //   * `.is-pdf-inverted .pdf-page` was #111, so a page that had not drawn was
  //     a black rectangle inside it, at a contrast ratio of 1.10;
  //   * the only thing that ever STARTED a page's first render was an
  //     IntersectionObserver whose root is that scroller, and an
  //     IntersectionObserver speaks only on a CHANGE — so a report of "nothing
  //     is intersecting", made against a scroller that had not been laid out
  //     yet, was final;
  //   * and every recovery went through one expression, `isPageNearViewport(n)
  //     && renderPage(n)`, either half of which could be a permanent no.
  //
  // The canvas is SAMPLED, not counted. getContext("2d", { alpha: false })
  // initialises a bitmap to opaque black, so an element test passes for a
  // canvas that was allocated and never painted — which is this exact failure
  // wearing the shape of a pass.
  await emulatePhone(page, { width: 390, height: 844 });

  const onPhone = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    // The reader's actual configuration, set the way the app persists it so
    // nothing here is a special case the app never otherwise reaches.
    try {
      localStorage.setItem("recall:pdfInvert", "1");
      localStorage.setItem("recall:focusMode", "1");
    } catch (e) { /* the calls below still set the live state */ }
    document.documentElement.dataset.theme = "dark-amoled";
    api.applyPdfInvert(true);
    api.setFocusMode(true);
    // The fold is a 220ms transition and it CHANGES THE SCROLLER'S HEIGHT,
    // which is the geometry every assertion below depends on.
    await settle(450);

    const coarse = window.matchMedia("(pointer: coarse)").matches;

    // Opened the way the app opens it: from another view, with the stage
    // hidden, and with openDocumentView called in the same tick the stage is
    // un-hidden — which is what setViewMode does, and is why the scroller can
    // be measured at zero height.
    api.tearDownDocumentView();
    api.setViewMode("cards");
    await settle(200);
    api.setViewMode("document");
    const opened = await api.openDocumentView({ force: true });
    await settle(600);
    // ...and at page 1, which is the page every assertion below is about.
    // Earlier sections leave a reading position on page 3, and an open resumes
    // to it — correctly. A phone's render lead is half a viewport either side
    // (documentObserverLead), so page 1 is genuinely not due to be rasterised
    // from there, and asserting that it has been would be asserting that the
    // virtualisation does not work.
    api.scrollToDocumentPage(1, 0, { smooth: false });
    await settle(1500);

    const view = document.getElementById("documentView");
    const pageEl = document.querySelector('.pdf-page[data-page-number="1"]');
    const canvas = pageEl && pageEl.querySelector(".pdf-canvas");

    // What the reader can actually tell apart. Not "are these two colours
    // different" — #000 and #111 ARE different, and are the same rectangle on
    // an OLED screen — but a contrast ratio, which is the number that says
    // whether there is an edge there at all.
    const channel = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    const rgb = (value) => (String(value).match(/[\\d.]+/g) || [0, 0, 0]).slice(0, 3).map(Number);
    const lum = (value) => { const c = rgb(value); return 0.2126 * channel(c[0]) + 0.7152 * channel(c[1]) + 0.0722 * channel(c[2]); };
    const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    // The label's colour is an rgba OVER the page, so it has to be composited
    // before it can be compared to it: getComputedStyle reports what was
    // authored, not what was painted.
    const over = (fg, bg) => {
      const f = rgb(fg), b = rgb(bg);
      const a = Number((String(fg).match(/[\\d.]+/g) || [])[3] ?? 1);
      return "rgb(" + f.map((v, i) => Math.round(v * a + b[i] * (1 - a))).join(",") + ")";
    };

    const mount = getComputedStyle(view).backgroundColor;
    const paper = pageEl ? getComputedStyle(pageEl).backgroundColor : "";
    // The placeholder's page number, measured off a PROBE rather than off
    // whichever page happens to still be one. On a four-page fixture at phone
    // width every page can have rasterised by now, and renderPage removes the
    // label as it appends the canvas — so reading a real page's label is a race
    // this check would lose intermittently and silently. The probe is the same
    // two elements the placeholder is built from, so it resolves the same
    // cascade; it is never in the layout long enough to be seen.
    const probePage = document.createElement("div");
    probePage.className = "pdf-page";
    const probeLabel = document.createElement("span");
    probeLabel.className = "pdf-page-label";
    probeLabel.textContent = "1";
    probePage.appendChild(probeLabel);
    view.appendChild(probePage);
    const labelColor = getComputedStyle(probeLabel).color;
    const probePaper = getComputedStyle(probePage).backgroundColor;
    probePage.remove();

    // The bitmap itself. Downscaled onto a scratch canvas in one drawImage, so
    // this reads 768 pixels rather than a million, and reported as a spread of
    // luminance: a canvas that was allocated and never painted is one value
    // repeated, whatever that value happens to be.
    let darkest = -1, lightest = -1;
    // A page kept as a picture is an <img>: its bitmap is naturalWidth across.
    const bitmapW = canvas ? (canvas.naturalWidth || canvas.width) : 0;
    const bitmapH = canvas ? (canvas.naturalHeight || canvas.height) : 0;
    if (canvas && bitmapW && bitmapH) {
      // Sampled, not averaged: an <img> is downscaled with mipmaps, which
      // averages a line of text into the paper around it at 24×32.
      const scratch = document.createElement("canvas");
      scratch.width = 96;
      scratch.height = 128;
      const ctx = scratch.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(canvas, 0, 0, bitmapW, bitmapH, 0, 0, 96, 128);
      const data = ctx.getImageData(0, 0, 96, 128).data;
      darkest = 255; lightest = 0;
      for (let i = 0; i < data.length; i += 4) {
        const y = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        if (y < darkest) darkest = y;
        if (y > lightest) lightest = y;
      }
    }

    return {
      coarse,
      opened,
      surfaceToken: getComputedStyle(document.documentElement).getPropertyValue("--surface-2").trim(),
      pages: document.querySelectorAll(".pdf-page").length,
      pageCount: api.currentPdfPageCount(),
      scrollerHeight: Math.round(view.getBoundingClientRect().height),
      scrollerWidth: Math.round(view.getBoundingClientRect().width),
      pageBox: pageEl ? Math.round(pageEl.getBoundingClientRect().width) + "x" + Math.round(pageEl.getBoundingClientRect().height) : "none",
      hasCanvas: Boolean(canvas),
      isStale: Boolean(canvas && canvas.classList.contains("is-stale")),
      placeholder: Boolean(pageEl && pageEl.querySelector(".pdf-page-label")),
      items: pageEl ? pageEl.querySelectorAll(".pdf-text-layer span[data-item-index]").length : 0,
      mount, paper, labelColor, probePaper,
      mountVsPaper: paper ? ratio(mount, paper) : 0,
      labelVsPaper: labelColor && probePaper ? ratio(over(labelColor, probePaper), probePaper) : 0,
      darkest: Math.round(darkest),
      lightest: Math.round(lightest)
    };
  }`);

  check("the phone check is actually running as a phone",
    onPhone.coarse === true, `(pointer: coarse) = ${onPhone.coarse}`);
  check("a phone opens the document onto pages, not an empty scroller",
    onPhone.opened === true && onPhone.pages === onPhone.pageCount && onPhone.scrollerHeight > 100,
    `opened=${onPhone.opened} · ${onPhone.pages}/${onPhone.pageCount} page(s) · scroller ${onPhone.scrollerHeight}px`);
  check("...and page 1 carries a fresh canvas, not a placeholder",
    onPhone.hasCanvas && !onPhone.isStale && !onPhone.placeholder,
    `${onPhone.placeholder ? "p1:placeholder" : onPhone.isStale ? "p1:stale" : onPhone.hasCanvas ? "p1:fresh" : "p1:empty"} · page ${onPhone.pageBox} in a ${onPhone.scrollerWidth}px scroller`);
  check("...with a page actually painted on it, not an empty bitmap",
    onPhone.lightest - onPhone.darkest >= 40,
    `luminance ${onPhone.darkest}..${onPhone.lightest}`);
  check("...and its text layer built at the scale it landed on",
    onPhone.items > 0, `p1:${onPhone.items} item(s)`);
  check("--surface-2 resolves to a colour rather than falling through to --bg",
    onPhone.surfaceToken !== "", onPhone.surfaceToken || "(undefined — the fallback wins)");
  // 1.4 is not a decoration threshold. #000 against #111 is 1.10: two
  // rectangles nobody can tell apart on an OLED phone, which is why "the
  // document did not open" and "the page has not drawn yet" arrived as one
  // report and took two attempts to tell apart.
  check("...so an empty scroller is not the same black as an undrawn page",
    onPhone.mountVsPaper >= 1.4,
    `${onPhone.mount} vs ${onPhone.paper} = ${onPhone.mountVsPaper.toFixed(2)}:1`);
  check("...and the placeholder's page number is legible on it",
    onPhone.labelVsPaper >= 3,
    `${onPhone.labelColor} on ${onPhone.probePaper} = ${onPhone.labelVsPaper.toFixed(2)}:1`);

  // ── 9b′. A render held while the reader scrolls ─────────────────────────
  //
  // A page that already shows something (here, the stretched canvas a zoom
  // leaves) waits between pdf.js slices while the reader is scrolling, so its
  // GPU work does not share their frames. The last version of this gave the
  // held render's slot away, and more renders ran together after a release
  // than a phone's ONE slot allows; and a held render that was never woken
  // would leave the page stretched for good. So, across a zoom and a scroll:
  // never more than one render at a time, and everything finished, with the
  // page drawn fresh, once the scrolling stops.
  const heldOnPhone = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    const view = document.getElementById("documentView");
    api.scrollToDocumentPage(1, 0.2, { smooth: false });
    await settle(600);
    api.zoomDocument(1.3);
    let maxSlots = 0;
    let maxHeld = 0;
    const sample = () => {
      const stats = api.documentRenderStats();
      maxSlots = Math.max(maxSlots, stats.slots);
      maxHeld = Math.max(maxHeld, stats.held);
      return stats;
    };
    for (let i = 0; i < 100 && !sample().drawing; i += 1) await new Promise((r) => setTimeout(r, 2));
    for (let i = 0; i < 50; i += 1) {
      view.scrollTop += i % 2 ? -2 : 2;
      sample();
      await new Promise((r) => requestAnimationFrame(r));
    }
    let clean = false;
    for (let i = 0; i < 100 && !clean; i += 1) {
      const stats = sample();
      clean = !stats.held && !stats.drawing && !stats.waiting && !stats.slots;
      if (!clean) await settle(50);
    }
    const page = api.currentDocumentPage();
    const pageEl = document.querySelector('.pdf-page[data-page-number="' + page + '"]');
    const out = {
      limit: api.documentRenderStats().limit,
      maxSlots,
      maxHeld,
      clean,
      fresh: Boolean(pageEl?.querySelector(".pdf-canvas:not(.is-stale)")) && !pageEl?.querySelector(".pdf-canvas.is-stale")
    };
    api.fitDocumentToWidth();
    await settle(600);
    return out;
  }`);

  check("a phone never draws more than one page at a time across a zoom and a scroll",
    heldOnPhone.maxSlots <= heldOnPhone.limit && heldOnPhone.limit === 1,
    `${heldOnPhone.maxSlots} slot(s) of ${heldOnPhone.limit} · ${heldOnPhone.maxHeld} held at most`);
  check("...and once the scrolling stops, nothing is left held and the page is drawn fresh",
    heldOnPhone.clean === true && heldOnPhone.fresh === true,
    JSON.stringify(heldOnPhone));

  // ── 9c. A first render that never answers ────────────────────────────────
  //
  // renderPage's in-flight guard — "a render is already going, remember the
  // request and let that one finish" — is right until the render it is waiting
  // for never finishes, and then it is a dead end. A pdf.js render is a round
  // trip to a worker, and a worker on a phone is a thing the OS can kill
  // without telling anyone: the promise neither resolves nor rejects,
  // entry.task stays truthy, and every later request is turned away by that
  // guard. The rerender flag those requests set is only ever read from inside
  // the finally() that is never going to run.
  //
  // That is "it never comes back" as a matter of control flow, and it is why
  // the previous fix for this symptom did not land: that change altered what
  // happens UNDER the guard and left the guard.
  //
  // Simulated by hanging exactly one getPage, once, and then doing the three
  // things the reader actually did.
  //
  // On the CANVAS path, like 9c-1 below: both are about a page canvas — one
  // whose render never answers, one whose bitmap the browser cleared — and a
  // page kept as a picture has neither (a zoom does not redraw it, and an <img>
  // has no context to lose). Turned back on at the end of 9c-1.
  const hung = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    localStorage.setItem("recall:pdfPictures", "0");
    await api.openDocumentView({ force: true });
    api.scrollToDocumentPage(1, 0, { smooth: false });
    await api.whenDocumentPageReady(1);
    await settle(300);
    const doc = api.currentPdfDocument();
    const real = doc.getPage.bind(doc);
    let hangs = 1;
    doc.getPage = (n) => (n === 1 && hangs-- > 0) ? new Promise(() => {}) : real(n);

    // A zoom, which is a real scale change, so page 1 keeps its old canvas as
    // the stretched is-stale one while a fresh render is asked for — and that
    // ask is the one that hangs. Precisely the shape the previous fix for this
    // symptom described and did not cure: a page that had rendered before keeps
    // the stretched stale canvas forever, with no text layer and no highlights.
    //
    // So stuck asks for a FRESH canvas, not for any canvas. A stale one is
    // present throughout and is exactly what the reader is complaining about.
    const fresh = () => {
      const c = document.querySelector('.pdf-page[data-page-number="1"] .pdf-canvas');
      return Boolean(c && !c.classList.contains("is-stale"));
    };
    api.zoomDocument(1.25);
    await settle(600);
    const stuck = !fresh();

    // Everything the reader tried, in the order they tried it.
    api.scrollToDocumentPage(3, 0, { smooth: false });
    await settle(300);
    api.scrollToDocumentPage(1, 0, { smooth: false });
    await settle(300);
    api.fitDocumentToWidth();
    await settle(300);
    api.setViewMode("cards");
    await settle(150);
    api.setViewMode("document");
    await api.openDocumentView();
    // Long enough for the render deadline to release the pinned entry. Nothing
    // shorter can pass: the whole point is that no amount of READER action
    // reaches a render that never settles, so what rescues it is a timer.
    await settle(Math.max(2000, api.PDF_RENDER_DEADLINE_MS + 3000));

    const el = document.querySelector('.pdf-page[data-page-number="1"]');
    doc.getPage = real;
    return {
      stuck,
      canvas: fresh(),
      placeholder: Boolean(el && el.querySelector(".pdf-page-label")),
      error: Boolean(el && el.querySelector(".pdf-page-label.is-error"))
    };
  }`);

  check("a first render that never answers does leave the page blank at first",
    hung.stuck === true, `stuck=${hung.stuck}`);
  check("...and the page comes back anyway, without the reader doing anything",
    hung.canvas && !hung.placeholder,
    hung.error ? "the page says it could not be drawn"
      : hung.placeholder ? "p1:placeholder — still stuck"
        : hung.canvas ? "p1:fresh" : "p1:empty");

  // ── 9c-1. A page that drew, and then lost its pixels ─────────────────────
  //
  // "The PDF shows black, and only after I zoom in or out does it come back."
  // Not a placeholder — the page had rendered, its highlights were still on it
  // — but a canvas the browser had CLEARED: Chrome drops an accelerated 2D
  // canvas's bitmap when the GPU context behind it goes (a phone app sent to
  // the background, memory pressure), fires contextlost / contextrestored, and
  // hands it back blank. An `alpha: false` blank is opaque black. A zoom fixed
  // it only because a zoom builds a new canvas.
  //
  // A real context loss cannot be caused from a page, so it is staged the way
  // the browser leaves it: the bitmap painted black, with and without the
  // events. What must survive is the page — repainted, with the layers that
  // were on it still the same elements, not rebuilt.
  const lostPixels = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.scrollToDocumentPage(1, 0, { smooth: false });
    await settle(400);
    await api.whenDocumentPageReady(1);
    const pageEl = () => document.querySelector('.pdf-page[data-page-number="1"]');
    const canvasOf = (el) => el && el.querySelector("canvas.pdf-canvas:not(.is-stale)");
    // A page drawn by the page renderer is a bitmaprenderer canvas, which is
    // blanked by handing it a black bitmap; one drawn on the main thread is a 2D
    // canvas, painted black.
    const wipe = (c) => {
      const shown = c.getContext("bitmaprenderer");
      if (shown) {
        const black = new OffscreenCanvas(c.width, c.height);
        const bctx = black.getContext("2d");
        bctx.fillStyle = "#000";
        bctx.fillRect(0, 0, c.width, c.height);
        shown.transferFromImageBitmap(black.transferToImageBitmap());
        return;
      }
      const ctx = c.getContext("2d");
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.restore();
    };
    const spread = (c) => {
      if (!c) return 0;
      const probe = document.createElement("canvas");
      probe.width = 24; probe.height = 32;
      const ctx = probe.getContext("2d");
      ctx.drawImage(c, 0, 0, c.width, c.height, 0, 0, 24, 32);
      const data = ctx.getImageData(0, 0, 24, 32).data;
      let lo = 255, hi = 0;
      for (let i = 0; i < data.length; i += 4) {
        const y = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        if (y < lo) lo = y;
        if (y > hi) hi = y;
      }
      return Math.round(hi - lo);
    };
    const first = canvasOf(pageEl());
    const cpuBacked = Boolean(first && first.getContext("2d")?.getContextAttributes?.().willReadFrequently);
    const textLayer = pageEl()?.querySelector(".pdf-text-layer") || null;

    // With the events: contextlost, then a restore that comes back blank.
    wipe(first);
    const wipedSpread = spread(first);
    first.dispatchEvent(new Event("contextlost"));
    first.dispatchEvent(new Event("contextrestored"));
    await settle(900);
    const afterEvent = canvasOf(pageEl());
    const evented = {
      replaced: Boolean(afterEvent && afterEvent !== first),
      spread: spread(afterEvent),
      layersKept: Boolean(textLayer && textLayer.isConnected && textLayer.parentNode === pageEl()),
      placeholder: Boolean(pageEl()?.querySelector(".pdf-page-label"))
    };

    // Without them: the bitmap simply blank when the reader comes back.
    const second = afterEvent;
    if (second) wipe(second);
    document.dispatchEvent(new Event("visibilitychange"));
    await settle(1400);
    const afterReturn = canvasOf(pageEl());
    const silent = {
      replaced: Boolean(afterReturn && afterReturn !== second),
      spread: spread(afterReturn),
      placeholder: Boolean(pageEl()?.querySelector(".pdf-page-label"))
    };

    // ...and one the reader is NOT looking at goes back to a placeholder rather
    // than spending a render now — or staying black for when they get there.
    api.scrollToDocumentPage(3, 0, { smooth: false });
    await settle(700);
    const offscreen = [...document.querySelectorAll(".pdf-page")]
      .map((el) => Number(el.dataset.pageNumber))
      .find((n) => !api.isPageNearViewport(n) && canvasOf(document.querySelector('.pdf-page[data-page-number="' + n + '"]')));
    let away = { page: offscreen || 0, placeholder: false, black: true };
    if (offscreen) {
      const awayEl = document.querySelector('.pdf-page[data-page-number="' + offscreen + '"]');
      wipe(canvasOf(awayEl));
      const found = api.recoverLostPageCanvases();
      await settle(300);
      away = {
        page: offscreen,
        found,
        placeholder: Boolean(awayEl.querySelector(".pdf-page-label")),
        black: Boolean(canvasOf(awayEl))
      };
    }
    api.scrollToDocumentPage(1, 0, { smooth: false });
    await settle(300);

    // The canvas covers its page box exactly — no strip of the box's own
    // background along the bottom or right edge. Measured at a zoom whose page
    // size is NOT a whole number of pixels — at least half a pixel over in both
    // directions, which is the only case where a floored canvas and a rounded
    // box disagree. Searched for rather than hard-coded, so it stays that kind
    // of scale whatever the fixture's page size.
    const vp = api.pdfPageViewport(1);
    const baseW = vp.width / vp.scale;
    const baseH = vp.height / vp.scale;
    const frac = (x) => x - Math.floor(x);
    let target = vp.scale * 1.07;
    for (let s = vp.scale * 1.02; s < vp.scale * 1.4; s += 0.0005) {
      if (frac(baseW * s) > 0.6 && frac(baseH * s) > 0.6) { target = s; break; }
    }
    api.setDocumentScale(target);
    await settle(500);
    await api.whenDocumentPageReady(1);
    const zoomedCanvas = canvasOf(pageEl());
    const boxRect = pageEl().getBoundingClientRect();
    const canvasRect = zoomedCanvas ? zoomedCanvas.getBoundingClientRect() : null;
    const strip = canvasRect
      ? { w: Math.round((boxRect.width - canvasRect.width) * 100) / 100, h: Math.round((boxRect.height - canvasRect.height) * 100) / 100,
          box: Math.round(boxRect.width * 100) / 100 + "x" + Math.round(boxRect.height * 100) / 100 }
      : null;
    api.fitDocumentToWidth();
    await settle(500);
    return { cpuBacked, rendererActive: api.pageRendererActive(), strip, wipedSpread, evented, silent, away };
  }`);

  // Drawn by the page renderer's worker and SHOWN on an unaccelerated canvas:
  // the drawing costs the main thread nothing, and a software canvas is painted
  // into the page's own layer rather than composited as a layer of its own —
  // which a GPU canvas is, taking every mark, region and fold above it into
  // layers of their own and re-blending them on every frame of a scroll (the
  // readout from an annotated paper: two-second frames, main thread idle).
  // Drawn on the main thread (no renderer), it stays on the GPU, where pdf.js's
  // own drawing is cheapest there.
  check("a page drawn in the worker is shown on an unaccelerated canvas, on the GPU when drawn here",
    lostPixels.rendererActive ? lostPixels.cpuBacked === true : lostPixels.cpuBacked === false,
    `renderer=${lostPixels.rendererActive} · willReadFrequently=${lostPixels.cpuBacked}`);
  check("...and covers its page box exactly, with no strip of page showing past it",
    lostPixels.strip && Math.abs(lostPixels.strip.w) < 0.5 && Math.abs(lostPixels.strip.h) < 0.5,
    lostPixels.strip ? `page ${lostPixels.strip.box} · box minus canvas: ${lostPixels.strip.w}px × ${lostPixels.strip.h}px` : "no canvas");
  check("a canvas cleared to black by a context loss is repainted without a zoom",
    lostPixels.wipedSpread < 5 && lostPixels.evented.replaced && lostPixels.evented.spread >= 40 && !lostPixels.evented.placeholder,
    `wiped spread ${lostPixels.wipedSpread} → replaced=${lostPixels.evented.replaced} spread ${lostPixels.evented.spread} placeholder=${lostPixels.evented.placeholder}`);
  check("...in place, keeping the text layer that was already on the page",
    lostPixels.evented.layersKept, `text layer kept=${lostPixels.evented.layersKept}`);
  check("...and one cleared with no event at all is caught on returning to the app",
    lostPixels.silent.replaced && lostPixels.silent.spread >= 40 && !lostPixels.silent.placeholder,
    `replaced=${lostPixels.silent.replaced} spread ${lostPixels.silent.spread} placeholder=${lostPixels.silent.placeholder}`);
  check("...while a cleared page off screen goes back to a placeholder, not a black page",
    lostPixels.away.page > 0 && lostPixels.away.placeholder && !lostPixels.away.black,
    lostPixels.away.page ? `p${lostPixels.away.page}: placeholder=${lostPixels.away.placeholder} canvas=${lostPixels.away.black}` : "no rendered off-screen page to clear");

  // Back to the desktop viewport and the ordinary preferences, so section 10
  // and the screenshot are not taken on a phone in focus mode with dark page on.
  await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.setFocusMode(false);
    api.applyPdfInvert(false);
    try {
      localStorage.setItem("recall:pdfInvert", "0");
      localStorage.setItem("recall:focusMode", "0");
    } catch (e) { /* the live state above is what the rest of the run reads */ }
    // ...and pictures back on, after 9c and 9c-1's canvases.
    localStorage.removeItem("recall:pdfPictures");
    await api.openDocumentView({ force: true });
    await settle(450);
  }`);
  await page.call("Emulation.setTouchEmulationEnabled", { enabled: false, maxTouchPoints: 1 });
  await page.call("Emulation.setDeviceMetricsOverride", {
    width: 1280, height: 900, deviceScaleFactor: 1, mobile: false
  });

  // ── 9d. A wide document, on a phone ──────────────────────────────────────
  //
  // "It doesn't start at 100% width, and I can't pan or zoom out."
  //
  // Every fixture above is Letter portrait, 612pt — which on any phone fits
  // across at a scale comfortably above the floor, so no check here has ever
  // asked whether fit-width can actually reach the width it needs. A slide deck
  // can not: a 1280pt 16:9 slide on a 390px screen wants 0.267 and the floor
  // was a flat 0.4, so the page opened 512px wide in a 342px scroller. Pressing
  // − or pinching in hit the same floor, and "Fit to width" recomputed the same
  // clamped number — a page the reader could not fit, could not zoom out of,
  // and could only pan around.
  //
  // Asserted at three widths, because the failure is a function of the ratio
  // between the page and the screen and picking one width is picking one answer.
  if (!OWN_PDF) {
    const wide = buildFixturePdf({ pages: 2, annotate: false, width: 1280, height: 720 });
    const wideResult = await page.evaluate(`async (bytes) => {
      const { api, settle } = window.__recall;
      const before = api.readLocalDeckIndex().map((m) => m.id);
      const file = new File([new Uint8Array(bytes)], "slides.pdf", { type: "application/pdf" });
      await api.importPdfFile(file, null);
      await settle(400);
      const index = api.readLocalDeckIndex();
      const entry = index.find((m) => !before.includes(m.id));
      if (!entry) return { error: "no deck was created for the wide PDF" };
      for (let i = 0; i < 60 && api.deckAutosaveTimer; i += 1) await settle(100);
      await api.loadDeckFromLibrary(entry.id);
      // loadDeckFromLibrary reaches openDocumentView through setViewMode and
      // does not await it, so ask for the document directly before measuring.
      api.setViewMode("document");
      await api.openDocumentView({ force: true });
      await settle(400);
      // Measured off the rendered page rather than off api.openPdf: the check's
      // api object is a flattened snapshot of each module's exports, so a
      // binding the module reassigns later — which openPdf is, on every open —
      // is a stale null here forever. The page's own proportions prove the same
      // thing, and prove it about what actually reached the screen.
      const el1 = document.querySelector('.pdf-page[data-page-number="1"]');
      const box = el1 ? el1.getBoundingClientRect() : null;
      return { deckId: entry.id, ratio: box && box.height ? box.width / box.height : 0 };
    }`, [...wide.bytes]);
    if (wideResult.error) throw new Error(wideResult.error);

    check("a 16:9 slide deck opens as a wide document",
      Math.abs(wideResult.ratio - 1280 / 720) < 0.02,
      `page is ${wideResult.ratio.toFixed(3)}:1 (16:9 is ${(1280 / 720).toFixed(3)})`);


  // ── A sync that rewrote the deck under the reader ────────────────────────
  //
  // Two reports, one line of code. reconcileAllDecks reloads the open deck when
  // its copy on disk moved — and used to do it with a bare loadDeckFromLibrary,
  // whose loadDeckSnapshot calls setViewMode(documentTabForOpenDeck()). That
  // answers "notes" for any deck without a paper and "document" for one with,
  // regardless of where the reader actually is: "when sync is happening i am
  // being moved to always Notes panel".
  //
  // And it did not even work. openDocumentView early-returns when
  // documentOpenKey matches — deckKey|slot|sha256, none of which an annotation
  // merge moves — and relayoutDocument never repaints marks, so the new
  // highlights were on disk and not on the page: "it says synced but not
  // displaying correct content".
  //
  // Driven the way the sync drives it: a snapshot written straight to the store
  // (which is what pullCloudDeckIntoLibraryLocked does) and then the same
  // keepPlace reload reconcileAllDecks now performs.
  {
    const refreshed = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      const index = api.readLocalDeckIndex();
      const entry = index.find((m) => m.pdfPages || true);
      if (!entry) return { error: "no deck in the library" };
      await api.loadDeckFromLibrary(entry.id);
      api.setViewMode("document");
      await api.openDocumentView({ force: true });
      await settle(500);
      // Stand somewhere that is NOT where a reopen would land: the Notes tab of
      // a PDF deck is the tab documentTabForOpenDeck would take us OFF, and a
      // scroll position is the thing a resume would throw away.
      api.setViewMode("notes");
      await settle(200);
      const notesView = document.getElementById("notesView");
      if (notesView) notesView.scrollTop = 120;
      const scrollBefore = notesView ? notesView.scrollTop : -1;

      // What a sync does: the merged snapshot lands on disk, carrying a
      // highlight this device has never seen. Written through the store rather
      // than through state, exactly as the pull does — the point of the case is
      // that state is STALE until the reload re-seeds it.
      const snapshot = await api.readDeckSnapshot(entry.id);
      const arrived = {
        id: "hl-from-another-device",
        page: 1,
        color: "yellow",
        quads: [{ page: 1, x: 40, y: 60, w: 120, h: 14 }],
        at: Date.now()
      };
      snapshot.meta = { ...(snapshot.meta || {}), pdfHighlights: [...(snapshot.meta?.pdfHighlights || []), arrived] };
      snapshot.notes = String(snapshot.notes || "") + "\\n\\nA paragraph from the other device.";
      api.writeDeckSnapshot(entry.id, snapshot);

      const staleBefore = (api.state.meta?.pdfHighlights || []).some((r) => r.id === arrived.id);

      await api.loadDeckFromLibrary(entry.id, { keepPlace: true });
      await settle(400);

      return {
        staleBefore,
        modeAfter: api.state.viewMode,
        scrollBefore,
        scrollAfter: notesView ? notesView.scrollTop : -1,
        adopted: (api.state.meta?.pdfHighlights || []).some((r) => r.id === arrived.id),
        notesAdopted: String(api.state.notes || "").includes("A paragraph from the other device.")
      };
    }`);
    if (refreshed.error) throw new Error(refreshed.error);

    check("a snapshot written by a sync is not yet in state",
      refreshed.staleBefore === false,
      "the fixture did not actually simulate a stale in-memory copy");
    // The reported symptom, asserted directly.
    check("a keepPlace reload leaves the reader on the tab they were on",
      refreshed.modeAfter === "notes",
      `moved to ${refreshed.modeAfter}`);
    check("...and does not throw away where they were on it",
      refreshed.scrollAfter === refreshed.scrollBefore,
      `${refreshed.scrollBefore} -> ${refreshed.scrollAfter}`);
    // ...and the half that makes the reload worth doing at all: without it the
    // next autosave writes the pre-merge state.meta back over the merge.
    check("...while the arriving highlight reaches the in-memory copy",
      refreshed.adopted === true,
      "state.meta.pdfHighlights is still the pre-sync array");
    check("...and so does the arriving note",
      refreshed.notesAdopted === true,
      "state.notes is still the pre-sync body");
  }

  // ...and the one reload that SHOULD move the reader: the paper they are
  // looking at was removed on another device, so the tab has nothing to show.
  // loadDeckSnapshot moves them off it — and only then. It used to ask "is there
  // a document in this slot now?", which a deck that never had one also
  // answers no to, so the reader who had just opened the "Attach a PDF" panel
  // was sent back to Notes by the next autosave (see "...which opens to the
  // offer of one, inside the panel").
  {
    const removed = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      const entry = api.readLocalDeckIndex().find((m) => m.pdfPages || true);
      if (!entry) return { error: "no deck in the library" };
      await api.loadDeckFromLibrary(entry.id);
      api.setViewMode("document");
      await api.openDocumentView({ force: true });
      await settle(400);
      const before = api.state.viewMode;
      const original = await api.readDeckSnapshot(entry.id);
      const gone = JSON.parse(JSON.stringify(original));
      delete gone.meta.pdf;
      delete gone.meta.pdfs;
      delete gone.meta.pdfActiveId;
      api.writeDeckSnapshot(entry.id, gone);
      await api.loadDeckFromLibrary(entry.id, { keepPlace: true });
      await settle(300);
      const after = api.state.viewMode;
      const paperAfter = Boolean(api.state.meta?.pdf || api.state.meta?.pdfs?.length);
      // Put the paper back for the cases below.
      api.writeDeckSnapshot(entry.id, original);
      await api.loadDeckFromLibrary(entry.id);
      await settle(300);
      return { before, after, paperAfter, restored: Boolean(api.state.meta?.pdf) };
    }`);
    if (removed.error) throw new Error(removed.error);
    check("a paper removed on another device moves the reader off its tab",
      removed.before === "document" && removed.after !== "document",
      `on ${removed.before} before the reload, ${removed.after} after it (paper still in state.meta: ${removed.paperAfter})`);
    check("...and the paper put back is a paper again", removed.restored === true,
      "the fixture deck lost its PDF for the cases that follow");
  }

  // ── The reopen that threw a reader off their page ────────────────────────
  //
  // "I am reading and it randomly throws me to a different page" — page 1, or
  // wherever they were some minutes ago — on every PDF, on desktop and on
  // Android. Three fixes shipped against that report and it survived all three,
  // because each one narrowed WHEN the reopen fires and none of them changed
  // what a reopen DOES.
  //
  // What it does is land on documentResumePosition: the deck's stored reading
  // position, which is right when somebody opens a deck and is "wherever I was
  // some minutes ago" every other time. The background sync reaches it through
  // main.js's deck-reloaded-in-place hook, which reopens whenever
  // openDocumentIsCurrent() says the bytes moved — and that test has now been
  // wrong in three different ways, because it compared a whole string key baked
  // out of state.deckId, state.localDeckId, the folder key, the active-PDF id
  // and the hash, every one of which a sync can rewrite with nothing having
  // changed.
  //
  // So this asks both halves. First that a reopen HOLDS the reader (the fix
  // that makes being wrong about the test survivable), and second that the test
  // itself no longer answers "changed" to things that are not a change.
  //
  // force: true is how the cold path is reached here, and it is faithful: the
  // hook calls without it, but it only calls at all when openDocumentIsCurrent
  // is false, and every way that can now happen also moves documentOpenKey —
  // so the idempotent early-return is not on the hook's path either.
  //
  // A shorter window for this case only. The deck it opens is the two-page
  // 16:9 fixture, which at 1280×900 is barely taller than its scroller: the
  // control row above the page used to be two lines, and once the PDF tools
  // joined the tabs' line (styles/37-document-chrome.css) the scroller grew
  // by that line and scrolling to the bottom no longer stood the reader on
  // page 2. Nothing about the reopen depends on the height; the fixture just
  // needs room to be somewhere other than the stored page.
  await page.call("Emulation.setDeviceMetricsOverride", {
    width: 1280, height: 760, deviceScaleFactor: 1, mobile: false
  });
  {
    const reopened = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      const index = api.readLocalDeckIndex();
      const entry = index[0];
      if (!entry) return { error: "no deck in the library" };
      await api.loadDeckFromLibrary(entry.id);
      api.setViewMode("document");
      await api.openDocumentView({ force: true });
      await settle(600);
      const view = document.getElementById("documentView");
      if (!view) return { error: "no document scroller" };
      // openDocumentSlot rather than activeDocSlot: doc-slot.js is not in this
      // check's module list, and the surface can say which shelf it is showing
      // perfectly well on its own.
      const slot = api.openDocumentSlot();
      if (!slot) return { error: "no document open" };
      // docSlotReadingPositionKey's answer, written out rather than imported,
      // for the same reason. A drift here would show up as case 1 below failing
      // to land on the stored page, which is exactly what that control is for.
      const positionKey = slot === "notebook" ? "readingPositionNotebook" : "readingPositionPdf";

      // A stored position that is NOT where the reader will be standing. This
      // is the "page I was on ten minutes ago" in the report, made explicit —
      // without it a reopen could land correctly by accident and this case
      // would be asking nothing.
      const stampStoredPage1 = () => {
        api.state.meta = {
          ...(api.state.meta || {}),
          [positionKey]: { offset: 1, pdfPage: 1, ratio: 0, at: Date.now() + 5000 }
        };
      };

      const standOffTheStoredPage = async () => {
        api.scrollToDocumentPage(3, 0.25, { smooth: false });
        await settle(350);
        return { page: api.currentDocumentPage(), scroll: view.scrollTop };
      };

      // ── 1. A reopen with no hold resumes from storage ──────────────────
      //
      // Today's behaviour, asserted so the case below cannot pass vacuously: if
      // this ever stops landing on page 1, the fixture has stopped telling the
      // two apart and the real assertion is worthless.
      const before = await standOffTheStoredPage();
      stampStoredPage1();
      await api.openDocumentView({ force: true, slot });
      await settle(600);
      const bare = { page: api.currentDocumentPage(), scroll: view.scrollTop };

      // ── 2. ...and one asked to hold does not ───────────────────────────
      const again = await standOffTheStoredPage();
      stampStoredPage1();
      await api.openDocumentView({ force: true, slot, holdReader: true });
      await settle(600);
      const heldAfter = { page: api.currentDocumentPage(), scroll: view.scrollTop };

      // ── 3. What openDocumentIsCurrent answers to a sync's noise ────────
      //
      // Each of these is a real thing a reconcile does to the open deck, and
      // each of them used to read as "the bytes changed" and force the reopen
      // above.
      const currentWhenUntouched = api.openDocumentIsCurrent();

      const deckIdBefore = api.state.deckId;
      api.state.deckId = "cloud-" + Math.random().toString(36).slice(2, 10);
      const currentAfterDeckId = api.openDocumentIsCurrent();
      api.state.deckId = deckIdBefore;

      const metaBefore = api.state.meta;
      // A merged entry that arrived without a hash — an older client's row, or
      // a union-by-id merge that has not carried this PDF's own entry forward.
      // "I do not know" is not "they differ".
      const pdfBefore = api.state.meta?.pdf ? { ...api.state.meta.pdf } : null;
      if (pdfBefore) {
        const { sha256: _drop, ...noHash } = pdfBefore;
        api.state.meta = { ...api.state.meta, pdf: noHash, pdfs: undefined };
      }
      const currentAfterMissingHash = api.openDocumentIsCurrent();

      // ...and a hash that is present, known and genuinely different, which is
      // the one case worth tearing a reader off their page for.
      if (pdfBefore) api.state.meta = { ...api.state.meta, pdf: { ...pdfBefore, sha256: "0".repeat(64) }, pdfs: undefined };
      const currentAfterRealChange = api.openDocumentIsCurrent();
      api.state.meta = metaBefore;

      return {
        beforePage: before.page,
        barePage: bare.page,
        againPage: again.page,
        againScroll: again.scroll,
        heldPage: heldAfter.page,
        heldScroll: heldAfter.scroll,
        currentWhenUntouched,
        currentAfterDeckId,
        currentAfterMissingHash,
        currentAfterRealChange,
        hadPdfMeta: Boolean(pdfBefore)
      };
    }`);
    if (reopened.error) throw new Error(reopened.error);

    // Whatever page the scroll actually lands on — asked of the surface rather
    // than assumed from the fixture's geometry, because the only property this
    // case needs is that it is not the stored one. A four-page paper in a tall
    // scroller clamps, and hard-coding the answer would make this fail for a
    // reason that has nothing to do with the bug.
    check("the fixture really does stand the reader off the stored page",
      reopened.beforePage > 1 && reopened.againPage > 1 && reopened.beforePage === reopened.againPage,
      `stood on ${reopened.beforePage} then ${reopened.againPage}, wanted the same page, above 1`);
    // The control. Without this the assertion below could pass having proved
    // only that a reopen does nothing at all.
    check("a reopen with no hold resumes from the stored position",
      reopened.barePage === 1,
      `landed on page ${reopened.barePage}, wanted the stored page 1`);
    // The reported symptom, asserted directly. Fails without the fix: the
    // reader is on page 3 and the reopen puts them on page 1.
    check("...and a reopen asked to hold leaves the reader where they were",
      reopened.heldPage === reopened.againPage,
      `landed on page ${reopened.heldPage}, wanted ${reopened.againPage}`);
    check("...within a pixel of the offset they were at",
      Math.abs(reopened.heldScroll - reopened.againScroll) <= 1,
      `${reopened.againScroll} -> ${reopened.heldScroll}`);

    check("an untouched document reads as current",
      reopened.currentWhenUntouched === true,
      "openDocumentIsCurrent() is false with nothing changed at all");
    check("...and a deck picking up its cloud id is not the bytes changing",
      reopened.currentAfterDeckId === true,
      "a state.deckId flip still forces a reopen");
    check("...nor is an entry that arrived without a hash",
      reopened.hadPdfMeta === false || reopened.currentAfterMissingHash === true,
      "a missing sha256 still reads as a changed file");
    check("...while a hash that is known and different still does",
      reopened.hadPdfMeta === false || reopened.currentAfterRealChange === false,
      "a genuinely different sha256 no longer forces a reopen");
  }
  await page.call("Emulation.setDeviceMetricsOverride", {
    width: 1280, height: 900, deviceScaleFactor: 1, mobile: false
  });

  // ── A page above the reader that discovers it is a different size ────────
  //
  // Opening a paper does not ask the worker for 400 pages' dimensions before
  // drawing anything, so every page is laid out at PAGE 1's size and corrects
  // itself when it is parsed. On a paper whose pages are all one size that
  // correction is a no-op. On a scan, a plate section or anything with a
  // landscape figure in it, it is a real height change in the middle of a
  // column of pages — and isPageNearViewport renders a whole viewport height
  // ABOVE the scroll position, so the page that changes size is regularly one
  // the reader has already gone past.
  //
  // Nothing compensated for that. Jumping to page 8 rendered pages 6 and 7
  // behind the reader, each of them grew, and the paper slid out from under
  // them with no gesture to explain it.
  //
  // The jump is the case rather than a contrived scroll because it is the one
  // that happens constantly: a contents row, the pager, a highlight, and the
  // resume on every single open.
  if (!OWN_PDF) {
    const uneven = buildFixturePdf({
      pages: 10,
      annotate: false,
      outline: false,
      // Page 1 is the one every placeholder is sized from, so it is the odd one
      // out on purpose: every OTHER page is half as tall again, which makes the
      // uncompensated shift several hundred pixels rather than a few.
      heightForPage: (n) => (n === 1 ? 792 : 1188)
    });
    const shifted = await page.evaluate(`async (bytes) => {
      const { api, settle } = window.__recall;
      const before = api.readLocalDeckIndex().map((m) => m.id);
      const file = new File([new Uint8Array(bytes)], "uneven.pdf", { type: "application/pdf" });
      await api.importPdfFile(file, null);
      await settle(400);
      const index = api.readLocalDeckIndex();
      const entry = index.find((m) => !before.includes(m.id));
      if (!entry) return { error: "no deck was created for the uneven PDF" };
      for (let i = 0; i < 60 && api.deckAutosaveTimer; i += 1) await settle(100);
      await api.loadDeckFromLibrary(entry.id);
      api.setViewMode("document");
      await api.openDocumentView({ force: true });
      await settle(700);
      const view = document.getElementById("documentView");
      if (!view) return { error: "no document scroller" };

      // Straight to a page deep enough that the pages behind it have never been
      // parsed, and far enough from the end that nothing is clamped.
      api.scrollToDocumentPage(8, 0, { smooth: false });
      const landedPage = api.currentDocumentPage();
      const landedScroll = view.scrollTop;
      // Long enough for the sweep to have parsed the pages around the landing,
      // which is when their real heights arrive.
      await settle(1200);

      const heights = [];
      for (const n of [1, 2, 7, 8]) {
        const box = document.querySelector('.pdf-page[data-page-number="' + n + '"]');
        heights.push(box ? Math.round(box.getBoundingClientRect().height) : 0);
      }
      return {
        landedPage,
        landedScroll,
        settledPage: api.currentDocumentPage(),
        settledScroll: view.scrollTop,
        heights,
        moves: JSON.stringify((window.__recallReaderMoves || []).slice(-12))
      };
    }`, [...uneven.bytes]);
    if (shifted.error) throw new Error(shifted.error);

    // The fixture really is uneven, and the pages really did re-size. Without
    // this the assertion below could pass on a paper where nothing moved.
    check("a paper whose pages are not all one size lays them out unevenly",
      shifted.heights[0] > 0 && shifted.heights[1] > shifted.heights[0] * 1.2,
      `page 1 is ${shifted.heights[0]}px, page 2 is ${shifted.heights[1]}px`);
    check("a jump to page 8 lands on page 8",
      shifted.landedPage === 8,
      `landed on ${shifted.landedPage}`);
    // The symptom. Without the compensation, pages 6 and 7 growing behind the
    // reader pushed page 8 down past them.
    check("...and the pages behind it growing does not take the reader with them",
      shifted.settledPage === 8,
      `drifted from page 8 to ${shifted.settledPage}`);
    // ── ...and asserted on OUR arithmetic, not on the offset ───────────────
    //
    // The offset cannot tell this apart in Chrome. Chrome implements scroll
    // anchoring, so with the compensation taken out the scroller still ends up
    // 788px further down — the browser having done exactly the same sum. Both
    // runs measure +788 and the assertion above passes either way.
    //
    // That is not a reason to leave it to the browser. Safari implements no
    // scroll anchoring at all, anchoring is suppressed in cases the spec lists
    // (and silently by any `overflow-anchor: none` a later stylesheet adds),
    // and a surface that relies on it is a surface whose behaviour is decided
    // elsewhere. So the check asks the question the offset cannot: did THIS
    // code account for the growth, and for the whole of it?
    //
    // It reads the reader-move log, which exists for this and for the next
    // report of a jump that gets this far without a cause attached to it.
    const compensations = JSON.parse(shifted.moves).filter((m) => m.cause === "compensate:page-resized");
    check("...because the resize behind them was compensated for here",
      compensations.length > 0,
      "no page above the reader reported a compensated resize");
    check("...by exactly the height the page gained",
      compensations.every((m) => m.shift === m.delta),
      compensations.map((m) => `p${m.page}: ${m.shift} of ${m.delta}`).join(", ") || "none");
  }

    const fits = [];
    for (const width of [360, 390, 430]) {
      await emulatePhone(page, { width, height: 780 });
      const one = await page.evaluate(`async () => {
        const { api, settle } = window.__recall;
        api.setViewMode("document");
        await api.openDocumentView({ force: true });
        await settle(900);
        const view = document.getElementById("documentView");
        const pageEl = document.querySelector('.pdf-page[data-page-number="1"]');
        const host = view.querySelector(":scope > .pdf-pages");
        // Zoom all the way out from wherever it landed, then fit again — both
        // routes have to reach a page that fits, because "Fit to width" doing
        // nothing was half of the report.
        api.zoomDocument(0.8);
        await settle(300);
        const afterZoomOut = Math.round(document.querySelector('.pdf-page[data-page-number="1"]').getBoundingClientRect().width);
        api.fitDocumentToWidth();
        await settle(400);
        const refitted = document.querySelector('.pdf-page[data-page-number="1"]');
        return {
          // The WINDOW, not the scroller. Measuring the page against its own
          // scroller is the assertion that cannot fail: without min-width: 0 a
          // wide page widens the scroller to fit itself, so the two matched
          // exactly while the page hung half off the side of the screen and the
          // whole app scrolled sideways. The screen is the thing that does not
          // move.
          screenWidth: Math.round(window.innerWidth),
          viewWidth: Math.round(view.clientWidth),
          pageWidth: Math.round(pageEl.getBoundingClientRect().width),
          refittedWidth: Math.round(refitted.getBoundingClientRect().width),
          afterZoomOut,
          scrollWidth: view.scrollWidth,
          clientWidth: view.clientWidth,
          // Nothing may be left transforming the page host: a stuck pinch
          // transform is a page that looks zoomed in and cannot be panned to,
          // because a transform moves the pixels and not the scroll extents.
          hostTransform: host ? getComputedStyle(host).transform : "none"
        };
      }`);
      fits.push({ width, ...one });
    }

    fits.forEach(({ width, screenWidth, viewWidth, pageWidth }) => {
      check(`...and fits across a ${width}px phone on open`,
        pageWidth <= screenWidth && viewWidth <= screenWidth,
        `page ${pageWidth}px, scroller ${viewWidth}px, screen ${screenWidth}px`);
    });
    check("...with no horizontal panning left to do at fit width",
      fits.every((f) => f.scrollWidth <= f.clientWidth + 1),
      fits.map((f) => `${f.width}:${f.scrollWidth}/${f.clientWidth}`).join(" "));
    check("...and zooming out actually zooms out",
      fits.every((f) => f.afterZoomOut < f.pageWidth),
      fits.map((f) => `${f.width}:${f.pageWidth}\u2192${f.afterZoomOut}`).join(" "));
    check("...and Fit to width brings it back to the width",
      fits.every((f) => f.refittedWidth <= f.screenWidth && f.refittedWidth > f.screenWidth * 0.8),
      fits.map((f) => `${f.width}:${f.refittedWidth}/${f.screenWidth}`).join(" "));
    check("...leaving nothing transforming the page host",
      fits.every((f) => f.hostTransform === "none" || f.hostTransform === "matrix(1, 0, 0, 1, 0, 0)"),
      fits.map((f) => f.hostTransform).join(" | "));

    await page.call("Emulation.setTouchEmulationEnabled", { enabled: false, maxTouchPoints: 1 });
    await page.call("Emulation.setDeviceMetricsOverride", {
      width: 1280, height: 900, deviceScaleFactor: 1, mobile: false
    });
  }

  // ── 10. A PDF with no annotations in it ──────────────────────────────────
  //
  // The ordinary case, and the one every assertion above manages to miss. A
  // file that arrives WITH highlights gives its deck a non-empty note (the
  // imported comments land in "## Highlight Notes"), and it was the empty note
  // that broke everything: "a deck is cards or notes" made a freshly imported
  // paper indistinguishable from an empty deck, so it never autosaved and
  // loadDeckSnapshot threw "No cards in flashcard JSON" when it was opened —
  // reported to the reader as "That saved deck is corrupted and could not be
  // loaded", on a deck that was entirely intact.
  //
  // So this imports a second, un-annotated copy and does the one thing a reader
  // does next: opens it.
  if (!OWN_PDF) {
    const plain = buildFixturePdf({ annotate: false });
    const plainResult = await page.evaluate(`async (bytes) => {
      const { api, settle } = window.__recall;
      const before = api.readLocalDeckIndex().map((m) => m.id);
      const file = new File([new Uint8Array(bytes)], "unannotated.pdf", { type: "application/pdf" });
      await api.importPdfFile(file, null);
      await settle(400);
      const index = api.readLocalDeckIndex();
      const entry = index.find((m) => !before.includes(m.id));
      if (!entry) return { error: "no deck was created for the un-annotated PDF" };
      // Let the ordinary debounced autosave land, then open it the way a reader
      // would — through loadDeckFromLibrary, which is where the throw surfaced.
      for (let i = 0; i < 60 && api.deckAutosaveTimer; i += 1) await settle(100);
      await settle(400);
      let loadError = "";
      const loaded = await api.loadDeckFromLibrary(entry.id).catch((e) => { loadError = String(e?.message || e); return false; });
      await settle(400);
      return {
        notes: api.state.notes || "",
        loaded,
        loadError,
        hasPdfMeta: Boolean(api.state.meta?.pdf),
        viewMode: api.state.viewMode,
        tabHidden: document.querySelector('[data-view-mode="document"]')?.hidden,
        status: document.getElementById("statusBar")?.textContent || ""
      };
    }`, Array.from(plain.bytes));

    if (plainResult.error) throw new Error(plainResult.error);
    check("a PDF with no annotations imports to a deck with an empty note",
      plainResult.notes.trim() === "", `${plainResult.notes.length} chars of note`);
    check("...and that deck OPENS rather than reading as corrupted",
      plainResult.loaded === true && !plainResult.loadError,
      plainResult.loadError || plainResult.status || "");
    check("...with its meta.pdf intact", plainResult.hasPdfMeta === true, String(plainResult.hasPdfMeta));
    check("...and its PDF tab on screen",
      plainResult.viewMode === "document" && plainResult.tabHidden === false,
      `viewMode=${plainResult.viewMode} tabHidden=${plainResult.tabHidden}`);
  }

  // ── 11b. Words set in more than one font copy as words ──────────────────
  //
  // "A bs tr ac t — Man y app li ca ti ons i n r obo ti cs", copied off a LaTeX
  // paper that every other reader copies as "Abstract—Many applications in
  // robotics". pdf.js makes a new text item at every font switch, and the text
  // layer used to put a space between any two items on a line — so every seam
  // inside a word became a space, on the clipboard and in every highlight.
  //
  // The fixture page sets its words in two fonts with no gap at the seams,
  // and the check reads the page three ways: what a select-all-and-copy gives
  // (range.toString over the layer, which is what the browser copies), what a
  // highlight stores, and what an imported annotation over it would be named.
  if (!OWN_PDF) {
    const split = buildFixturePdf({ pages: 1, annotate: false, outline: false, splitWords: true });
    const joined = await page.evaluate(`async (bytes) => {
      const { api, settle } = window.__recall;
      const before = api.readLocalDeckIndex().map((m) => m.id);
      const file = new File([new Uint8Array(bytes)], "split-words.pdf", { type: "application/pdf" });
      await api.importPdfFile(file, null);
      await settle(400);
      const entry = api.readLocalDeckIndex().find((m) => !before.includes(m.id));
      if (!entry) return { error: "no deck was created for the split-word PDF" };
      await api.loadDeckFromLibrary(entry.id);
      await settle(300);
      api.closeMyDecksPanel();
      api.setViewMode("document");
      await api.openDocumentView({ force: true });
      if (!(await api.whenDocumentPageReady(1))) return { error: "page 1 of the split-word PDF never got a text layer" };
      const pageEl = document.querySelector('.pdf-page[data-page-number="1"]');
      const spans = Array.from(pageEl.querySelectorAll(".pdf-text-layer span[data-item-index]"));
      const range = document.createRange();
      range.setStart(spans[0].firstChild, 0);
      const last = spans[spans.length - 1].firstChild;
      range.setEnd(last, last.length);
      const copied = range.toString();
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      const capture = api.captureDocumentSelection();
      selection.removeAllRanges();
      return { spans: spans.length, copied, captured: capture ? capture.text : null };
    }`, Array.from(split.bytes));

    if (joined.error) throw new Error(joined.error);
    check("a word set in two fonts is several text items — the case this is about",
      joined.spans > 2, `${joined.spans} span(s)`);
    check("...and copies as one word, with the line break where the page has one",
      joined.copied === SPLIT_WORD_TEXT, JSON.stringify(joined.copied));
    check("...and a highlight over it stores the words, not the seams",
      joined.captured === SPLIT_WORD_TEXT.replace(/\s+/g, " "), JSON.stringify(joined.captured));
  }

  // ── 11a. Words drawn more than once, on top of themselves ───────────────
  //
  // "inininininin ducducducduc tivetivetive biasbiasbias in a model": copied
  // off The Little Book of Deep Learning, whose underlined words are stamped
  // several times at sub-point offsets and then drawn for real. pdf.js reports
  // every stamp as a text item — and glues the real syllable onto the next
  // one's first stamp ("induc", "ductive") — and the layer used to give every
  // one of them a span.
  //
  // The fixture stamps each syllable of "inductive bias" eleven times; the
  // other two lines are controls that must come through untouched ("the the",
  // "all", and "bias" again on its own line).
  if (!OWN_PDF) {
    const stamped = buildFixturePdf({ pages: 1, annotate: false, outline: false, overprint: true });
    const over = await page.evaluate(`async (bytes) => {
      const { api, settle } = window.__recall;
      const before = api.readLocalDeckIndex().map((m) => m.id);
      const file = new File([new Uint8Array(bytes)], "overprint.pdf", { type: "application/pdf" });
      await api.importPdfFile(file, null);
      await settle(400);
      const entry = api.readLocalDeckIndex().find((m) => !before.includes(m.id));
      if (!entry) return { error: "no deck was created for the overprinted PDF" };
      await api.loadDeckFromLibrary(entry.id);
      await settle(300);
      api.closeMyDecksPanel();
      api.setViewMode("document");
      await api.openDocumentView({ force: true });
      if (!(await api.whenDocumentPageReady(1))) return { error: "page 1 of the overprinted PDF never got a text layer" };
      const items = api.pdfPageTextItems(1);
      const shadows = api.textItemShadows(items);
      const pageEl = document.querySelector('.pdf-page[data-page-number="1"]');
      const spans = Array.from(pageEl.querySelectorAll(".pdf-text-layer span[data-item-index]"));
      const selection = window.getSelection();
      const capture = (range) => {
        selection.removeAllRanges();
        selection.addRange(range);
        const got = api.captureDocumentSelection();
        selection.removeAllRanges();
        return got;
      };
      // Everything, as a select-all and copy would take it.
      const all = document.createRange();
      all.setStart(spans[0].firstChild, 0);
      const last = spans[spans.length - 1].firstChild;
      all.setEnd(last, last.length);
      const whole = capture(all);
      // From inside the underlined word to the end of its line.
      const spanOf = (text) => spans.find((s) => s.textContent === text);
      const lineEnd = spanOf("in a model,");
      const fromWord = document.createRange();
      fromWord.setStart(spanOf("in").firstChild, 0);
      fromWord.setEnd(lineEnd.firstChild, lineEnd.firstChild.length);
      const word = capture(fromWord);
      // From the middle of a span that carries only part of its item: the "u"
      // of the "duc" kept out of "induc". Its anchor has to count in the item's
      // characters, which is what data-ch-start is for.
      const part = spans.find((s) => s.textContent === "duc" && s.hasAttribute("data-ch-start"));
      const fromPart = document.createRange();
      fromPart.setStart(part.firstChild, 1);
      fromPart.setEnd(lineEnd.firstChild, lineEnd.firstChild.length);
      const partial = capture(fromPart);
      return {
        items: items.length,
        stampedIn: items.filter((it) => it.str === "in").length,
        spans: spans.length,
        keptItems: items.filter((it, i) => it.str && shadows.start[i] < shadows.end[i]).length,
        indicesOk: spans.every((s) => {
          const it = items[Number(s.dataset.itemIndex)];
          const from = Number(s.getAttribute("data-ch-start")) || 0;
          return it && it.str.slice(from, from + s.textContent.length) === s.textContent;
        }),
        copied: all.toString(),
        captured: whole?.text ?? null,
        word: word?.text ?? null,
        wordReread: word ? api.textForAnchorRange(items, word.anchor, word.focus) : null,
        partial: partial?.text ?? null,
        partialAnchor: partial?.anchor ?? null,
        partialItem: partial ? items[partial.anchor.item].str : null,
        partialReread: partial ? api.textForAnchorRange(items, partial.anchor, partial.focus) : null,
        imported: word ? api.textForQuads(items, word.quads).text : null,
        legacy: word ? api.textForAnchorRange(items, word.anchor, word.focus, { shadows: "keep" }) : null,
        anchor: word?.anchor ?? null,
        focus: word?.focus ?? null,
        quads: word?.quads ?? null
      };
    }`, Array.from(stamped.bytes));

    if (over.error) throw new Error(over.error);
    // Ten of the eleven: pdf.js glues the last (real) "in" onto the first
    // stamp of "duc" behind it, which is why the stamps are found per character.
    check("an underlined word stamped eleven times is that many text items — the case this is about",
      over.stampedIn >= OVERPRINT_STAMPS - 1, `${over.stampedIn} items read "in", of ${over.items}`);
    check("...and the layer has a span for each item that is read, not for each stamp",
      over.spans === over.keptItems && over.spans < over.items, `${over.spans} span(s) for ${over.items} item(s)`);
    check("...every span still names its own item, and where in it its text starts",
      over.indicesOk, String(over.indicesOk));
    check("...a select-all copies every word once, with the controls intact",
      over.copied === OVERPRINT_TEXT, JSON.stringify(over.copied));
    check("...and a highlight over the page stores the words once",
      over.captured === OVERPRINT_TEXT.replace(/\s+/g, " "), JSON.stringify(over.captured));
    check("...a highlight from inside the underlined word stores it once",
      over.word === "inductive bias in a model,", JSON.stringify(over.word));
    check("...and reads back off its anchors as the same words",
      over.wordReread === over.word, JSON.stringify(over.wordReread));
    check("...a highlight starting mid-way through a partly-stamped item anchors in that item's own characters",
      over.partial === "uctive bias in a model," && over.partialItem === "induc" && over.partialAnchor?.ch === 3
        && over.partialReread === over.partial,
      `${JSON.stringify(over.partial)} at ${JSON.stringify(over.partialAnchor)} of ${JSON.stringify(over.partialItem)}`);
    // Over the same quads: an annotation imported from the file is named by
    // the items under it, the stamps' items included.
    check("...and an annotation imported over those words is named once too",
      over.imported === "inductive bias in a model,", JSON.stringify(over.imported));

    // ...and a highlight that was STORED the old way, eleven times over, is
    // rewritten as the page paints — while one whose text somebody edited is
    // left exactly as it is.
    const repairedText = await page.evaluate(`async (args) => {
      const { api, settle } = window.__recall;
      const base = { color: "yellow", page: 1, anchor: args.anchor, focus: args.focus, quads: args.quads, at: 1 };
      const stale = { ...base, id: "hn-stamp0", text: args.legacy.replace(/\\s+/g, " ").trim() };
      const edited = { ...base, id: "hn-stamp1", text: "inductive bias, in my words" };
      api.state.meta.pdfHighlights = [...(api.state.meta.pdfHighlights || []), stale, edited];
      const ran = api.repairDocumentHighlightText(1);
      await settle(200);
      const find = (id) => (api.state.meta.pdfHighlights || []).find((r) => r.id === id);
      const out = { ran, stale: find("hn-stamp0")?.text, edited: find("hn-stamp1")?.text, at: find("hn-stamp0")?.at };
      api.state.meta.pdfHighlights = (api.state.meta.pdfHighlights || []).filter((r) => r.id !== "hn-stamp0" && r.id !== "hn-stamp1");
      return out;
    }`, { anchor: over.anchor, focus: over.focus, quads: over.quads, legacy: over.legacy });
    check("a highlight already stored with the stamps in it is the bug's own record",
      /^(in){5,}/.test(over.legacy.replace(/\s+/g, "")), JSON.stringify(over.legacy.slice(0, 40)));
    check("...and is rewritten to the words once when its page paints",
      repairedText.ran && repairedText.stale === "inductive bias in a model,", JSON.stringify(repairedText.stale));
    check("...without moving `at`, and without touching text somebody edited",
      repairedText.at === 1 && repairedText.edited === "inductive bias, in my words", JSON.stringify(repairedText));
  }

  // ── 12. A contents for a PDF that carries none ──────────────────────────
  //
  // The outline dictionary is what a well-made book has and what almost no
  // PAPER does. Every assertion above about the contents drawer runs against a
  // fixture that HAS one, so none of them could see that the drawer is empty on
  // most of what people actually read on this surface.
  //
  // This imports a paper with no /Outlines at all and headings set only in
  // larger type — a preprint, in other words — and asks whether the drawer
  // fills in anyway.
  if (!OWN_PDF) {
    const noOutline = buildFixturePdf({ pages: 6, annotate: false, outline: false, headingSize: 18 });
    const derived = await page.evaluate(`async (bytes) => {
      const { api, settle } = window.__recall;
      const before = api.readLocalDeckIndex().map((m) => m.id);
      const file = new File([new Uint8Array(bytes)], "no-outline.pdf", { type: "application/pdf" });
      await api.importPdfFile(file, null);
      await settle(400);
      const entry = api.readLocalDeckIndex().find((m) => !before.includes(m.id));
      if (!entry) return { error: "no deck was created for the outline-less PDF" };
      await api.loadDeckFromLibrary(entry.id);
      await settle(300);
      api.closeMyDecksPanel();
      api.setViewMode("document");
      await api.openDocumentView({ force: true });
      await api.whenDocumentPageReady(1);
      // The scan runs in the BACKGROUND, off the open path — that is the whole
      // design — so it is waited for rather than assumed.
      for (let i = 0; i < 120 && !api.documentOutlineEntries().length; i += 1) await settle(100);
      await settle(400);
      const entries = api.documentOutlineEntries().map((e) => ({ title: e.title, page: e.page, depth: e.depth }));
      document.getElementById("documentTocBtn").click();
      await settle(400);
      const drawer = document.getElementById("documentOutlineDrawer");
      const rows = Array.from(drawer.querySelectorAll(".notes-toc-link")).map((row) => ({
        text: row.querySelector(".notes-toc-text").textContent,
        page: row.querySelector(".document-toc-page")?.textContent || "",
        hidden: Boolean(row.closest(".notes-toc-item").hidden)
      }));
      const result = {
        entries,
        rows,
        derivedNote: drawer.querySelector(".document-toc-derived")?.textContent || "",
        branches: drawer.querySelectorAll(".notes-toc-item.is-branch").length,
        twisties: drawer.querySelectorAll(".notes-toc-twisty").length,
        rails: drawer.querySelectorAll(".notes-toc-rail").length,
        foldAllHidden: document.getElementById("documentTocFoldAllBtn").hidden,
        cached: JSON.parse(JSON.stringify(api.state.meta?.pdfToc || null)),
        deckId: entry.id
      };
      document.getElementById("documentTocCloseBtn").click();
      await settle(300);
      // ...and back off disk, which is the half that says the cache is real: a
      // second session must not pay for the scan again.
      for (let i = 0; i < 60 && api.deckAutosaveTimer; i += 1) await settle(100);
      await api.loadDeckFromLibrary(entry.id);
      await settle(300);
      api.closeMyDecksPanel();
      api.setViewMode("document");
      await api.openDocumentView({ force: true });
      await api.whenDocumentPageReady(1);
      const started = performance.now();
      for (let i = 0; i < 60 && !api.documentOutlineEntries().length; i += 1) await settle(50);
      result.reloadMs = Math.round(performance.now() - started);
      result.afterReload = api.documentOutlineEntries().map((e) => ({ title: e.title, page: e.page, depth: e.depth }));
      result.stillDerived = api.isDocumentOutlineDerived();
      return result;
    }`, Array.from(noOutline.bytes));

    if (derived.error) throw new Error(derived.error);
    const tops = derived.entries.filter((e) => e.depth === 0);
    const subs = derived.entries.filter((e) => e.depth === 1);
    check("a PDF with no outline still gets a contents, read off its pages",
      derived.entries.length > 0, `${derived.entries.length} entr(y/ies)`);
    check("...one heading per page, on the right page",
      tops.length === noOutline.pages
        && tops.every((e, i) => e.title === noOutline.headings[i].title && e.page === i + 1),
      tops.map((e) => `${e.title}→${e.page}`).join(" · ").slice(0, 90));
    check("...with a numbered subsection one level under it",
      subs.length === noOutline.pages
        && subs.every((e, i) => e.title === noOutline.headings[i].sub && e.page === i + 1),
      subs.map((e) => `${e.title}→${e.page}`).join(" · ").slice(0, 90));
    check("...and nothing else off the page mistaken for a heading",
      derived.entries.length === tops.length + subs.length,
      `${derived.entries.length} kept of ${tops.length + subs.length} wanted`);
    check("...drawn as the SAME tree the notes contents draws",
      derived.rows.length === derived.entries.length && derived.branches === noOutline.pages
        && derived.twisties === noOutline.pages && derived.rails > 0 && !derived.foldAllHidden,
      `${derived.rows.length} row(s), ${derived.branches} branch(es), ${derived.rails} rail(s)`);
    check("...folded to its top level on open, exactly as a note's contents is",
      derived.rows.filter((r) => r.hidden).length === subs.length,
      `${derived.rows.filter((r) => r.hidden).length} of ${derived.rows.length} row(s) folded away`);
    check("...saying it was inferred rather than read from the file",
      /found in the text/i.test(derived.derivedNote), derived.derivedNote.slice(0, 70));
    check("...and each row carrying the page it goes to",
      derived.rows.every((r) => /^\d+$/.test(r.page)),
      derived.rows.map((r) => r.page).join(","));
    check("the derived contents is cached on the deck",
      derived.cached?.pages === noOutline.pages && derived.cached.entries.length === derived.entries.length,
      `v${derived.cached?.v} · ${derived.cached?.entries?.length} entr(y/ies) for ${derived.cached?.pages} page(s)`);
    check("...so re-opening the deck does not scan the pages again",
      derived.afterReload.length === derived.entries.length
        && derived.afterReload.every((e, i) => e.title === derived.entries[i].title && e.page === derived.entries[i].page)
        && derived.stillDerived,
      `${derived.afterReload.length} entr(y/ies) back in ${derived.reloadMs}ms`);
  }

  // ── How a heavily annotated paper scales ─────────────────────────────────
  //
  // Every surface that lists a paper's highlights has to resolve each one's note
  // out of the fenced block at the end of state.notes, and reading that block
  // means walking all of it. Ask per record and the cost is quadratic in how
  // many highlights the paper has — and paintPageNoteBadges asks from the
  // page-painted hook, so the reader pays it again for every page they scroll
  // past. Measured before this was fixed: 3.9ms to paint four pages' badges at
  // 25 annotated highlights and 312ms at 300, which is what "rendering and
  // scrolling became hella slow" was made of.
  //
  // ── Why a ratio, and why the bound is where it is ──────────────────────
  //
  // A millisecond budget would mean different things on a fast laptop and a
  // loaded CI box, so this asks how the cost GROWS: twelve times the highlights
  // must not cost anything like twelve times squared. Linear is ~12x plus
  // whatever constant per-page DOM work there is; quadratic is ~144x, and the
  // version this replaced measured 80x. 45 sits clear of both — high enough that
  // a slow machine cannot trip it, low enough that the regression cannot hide
  // under it. A guard that fails on noise trains the eye to ignore a red line.
  //
  // Both ends are measured over enough repetitions to be well above timer
  // resolution, and the pages are confirmed rendered first: paintPageNoteBadges
  // returns immediately for a page that has no text layer yet, so measuring
  // before they are up times an early return and proves nothing.
  const scaling = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    const before = { notes: api.state.notes, meta: api.state.meta };
    for (let p = 1; p <= 4; p += 1) {
      api.scrollToDocumentPage(p, 0, { smooth: false });
      await api.whenDocumentPageReady(p);
    }
    api.scrollToDocumentPage(1, 0, { smooth: false });
    // Page 1 may have been trimmed while the others were drawn, and is drawn
    // again now; its text layer is asked for by name rather than raced.
    await api.whenDocumentPageReady(1);
    await settle(200);
    const live = [1, 2, 3, 4].filter((p) => document.querySelector('.pdf-page[data-page-number="' + p + '"] .pdf-text-layer'));

    const build = (k) => {
      const records = [];
      let notes = "";
      for (let i = 0; i < k; i += 1) {
        const id = "hn-" + (100000 + i).toString(36);
        const page = (i % 4) + 1;
        records.push({ id, color: "yellow", page, kind: "text",
          text: "some highlighted words number " + i,
          quads: [{ page, rect: [72, 700 - (i % 30) * 18, 300, 712 - (i % 30) * 18] }],
          anchor: { page, item: 0, ch: 0 }, focus: { page, item: 0, ch: 0 },
          qv: 1, at: 1, noteAt: 1 });
        notes = api.setHighlightNoteInSource(notes, id, "A note of a few words about highlight " + i + ".", "“words " + i + "”");
      }
      return { records, notes };
    };
    const REPS = 30;
    const measure = async (k) => {
      const { records, notes } = build(k);
      api.state.meta = { ...api.state.meta, pdfHighlights: records };
      api.state.notes = notes;
      await settle(50);
      // Warm, then measure: the first pass pays for a badge layer every later
      // pass reuses, and that one-off would land entirely on whichever end of
      // the comparison ran first.
      for (const p of live) api.paintPageNoteBadges(p);
      const started = performance.now();
      for (let r = 0; r < REPS; r += 1) for (const p of live) api.paintPageNoteBadges(p);
      return (performance.now() - started) / REPS;
    };
    const small = await measure(25);
    const large = await measure(300);
    api.state.notes = before.notes;
    api.state.meta = before.meta;
    api.repaintPdfPageNotes();
    await settle(100);
    return {
      pages: live.length,
      small: +small.toFixed(2),
      large: +large.toFixed(2),
      ratio: +(large / Math.max(small, 0.001)).toFixed(1)
    };
  }`);

  check("the scaling measurement actually has pages to paint on",
    scaling.pages > 0 && scaling.small > 0,
    `${scaling.pages} rendered page(s), ${scaling.small}ms per pass at 25 highlights`);
  check("painting a page's note badges scales with the highlights, not their square",
    scaling.ratio < 45,
    `12x the highlights cost ${scaling.ratio}x the time (${scaling.small}ms → ${scaling.large}ms per pass over ${scaling.pages} page(s))`);

  // ── Attaching a paper to a deck that already exists ──────────────────────
  //
  // "Once a deck has been created without a PDF there is no option to attach one
  // again." Every route into the Document surface used to start with an IMPORT,
  // which makes a new deck, and "Re-attach the PDF…" lives inside a surface that
  // does not exist until meta.pdf does — so a deck whose import failed, or one
  // whose notes were written before the file was to hand, had no way in at all.
  //
  // The first answer was a row in the ☰ drawer. The second — "the attach pdf
  // needs to be inside the panels itself" — was the PDF tab on every deck,
  // opening to the offer of a paper. Both shipped, and for a while both stood.
  // The drawer row is gone now: it was the app menu carrying something scoped
  // to one open deck, calling the identical function the panel calls, and a
  // second door onto one room is a thing to keep in step rather than a feature.
  // So the cases below assert the panel route AND assert that the drawer row
  // has not come back.
  const attached = await page.evaluate(`async (bytes, name) => {
    const { api, settle } = window.__recall;
    api.closeMyDecksPanel();
    // What every real navigation does before it replaces the open deck: write
    // out the save still armed for the outgoing one. The cases above read a PDF,
    // and reading arms a lazy save of the position; left armed, it fired in the
    // middle of this case against the deck the lines below put into state, and
    // the in-place reload that followed took the reader off the PDF tab.
    await api.flushPendingDeckAutosave();
    // A perfectly ordinary deck: notes, no document, nothing PDF-shaped anywhere
    // near it.
    api.state.deckId = null;
    api.state.localDeckId = null;
    api.state.deckTitle = "A deck that had no paper";
    api.state.deckCategory = "";
    api.state.notes = "# Written before the paper turned up\\n\\nSome notes.";
    api.state.masterCards = [];
    api.state.cards = [];
    api.state.meta = {};
    api.setViewMode("notes");
    await api.saveDeckToLibrary({ silent: true });
    // Through the ordinary open path, so the chrome is painted from this deck
    // rather than from whatever the previous case left on screen —
    // refreshDocumentTab is what hides the PDF tab and shows the attach
    // row, and it runs from updateMeta, which loading is what triggers.
    await api.loadDeckFromLibrary(api.state.localDeckId);
    await settle(300);
    // The ☰ drawer's own "Attach a PDF" row, which is GONE — see below.
    const drawerRow = Boolean(document.getElementById("attachPdfBtn"));
    const tabBefore = document.querySelector('#viewModeToggle [data-view-mode="document"]')?.hidden;

    // ── ...and the panel that offers it ───────────────────────────────────
    //
    // "The attach pdf needs to be inside the panels itself." The drawer row
    // above is a route you have to be told about; the PDF tab is on every
    // deck now, and on one with no paper it opens to the offer of a paper. So:
    // press the tab the way a reader does, and read what is in the panel.
    document.querySelector('#viewModeToggle [data-view-mode="document"]')?.click();
    await settle(350);
    const panelView = api.state.viewMode;
    const panel = document.querySelector("#documentView .pdf-missing");
    const panelHeading = panel?.querySelector("h2")?.textContent || "";
    const panelPicks = Boolean(panel?.querySelector('.pdf-missing-pick input[type="file"]'));
    // The document's own controls have nothing to act on here, and four inert
    // buttons over an attach panel is the same fault as a table of contents over
    // a paper — see styles/37-document-chrome.css.
    const inertShown = ["documentTocBtn", "documentDarkBtn", "documentRegionBtn", "documentMoreBtn"]
      .filter((id) => {
        const node = document.getElementById(id);
        return node && getComputedStyle(node).display !== "none";
      });
    const pagerShown = getComputedStyle(document.getElementById("documentPager")).display !== "none";

    const file = new File([new Uint8Array(bytes)], name, { type: "application/pdf" });
    const ok = await api.attachPdfToOpenDeck(file);
    await settle(700);
    // Attached AGAIN, deliberately — a deck can carry more than one PDF now,
    // and this is the case that keeps a second attach welcomed rather than
    // refused.
    const secondName = "attached-again.pdf";
    const file2 = new File([new Uint8Array(bytes)], secondName, { type: "application/pdf" });
    const twice = await api.attachPdfToOpenDeck(file2);
    await settle(700);

    return {
      ok, twice,
      drawerRow, tabBefore,
      panelView, panelHeading, panelPicks, inertShown, pagerShown,
      drawerRowAfter: Boolean(document.getElementById("attachPdfBtn")),
      tabAfter: document.querySelector('#viewModeToggle [data-view-mode="document"]')?.hidden,
      title: api.state.deckTitle,
      notesKept: (api.state.notes || "").indexOf("Written before the paper turned up") !== -1,
      pages: api.state.meta?.pdf?.pages || 0,
      sha: (api.state.meta?.pdf?.sha256 || "").length,
      highlights: (api.state.meta?.pdfHighlights || []).length,
      viewMode: api.state.viewMode,
      stored: Boolean(await api.readDocument(api.state.localDeckId).then((e) => e?.blob).catch(() => null)),
      painted: document.querySelectorAll(".pdf-page").length,
      // ── After the second attach ─────────────────────────────────────────
      pdfsCount: api.state.meta?.pdfs?.length || 0,
      primaryStillFirst: api.state.meta?.pdfs?.[0]?.id === "primary",
      secondName: api.state.meta?.pdfs?.[1]?.name || "",
      activeIsSecond: api.state.meta?.pdfActiveId === api.state.meta?.pdfs?.[1]?.id,
      switcherHidden: document.getElementById("documentPdfSwitcher")?.hidden !== false,
      switcherIsButton: document.getElementById("documentPdfSwitcher")?.tagName === "BUTTON",
      switcherNamesOpen: (document.querySelector("#documentPdfSwitcher .document-pdf-switcher-name")?.textContent || "") === secondName
    };
  }`, Array.from(fixture.bytes), "attached.pdf");

  // ONE door, not two. This used to assert the ☰ drawer's "📄 Attach a PDF…"
  // row was showing, and that row existed because the Document surface only
  // existed once meta.pdf did. It does not any more — refreshDocumentTab puts
  // the tab on every open deck and the panel below offers the same picker
  // calling the same attachPdfToOpenDeck — so the drawer row was a second
  // route onto one function, in the app menu, for something scoped to the one
  // deck on screen. It is removed, and this is the case that keeps it removed.
  check("a deck created without a PDF is not offered a drawer row for it",
    attached.drawerRow === false,
    `drawer row present=${attached.drawerRow}, PDF tab hidden=${attached.tabBefore}`);
  check("...including a PDF tab, on a deck that has no document",
    attached.tabBefore === false, `tab hidden=${attached.tabBefore}`);
  check("...which opens to the offer of one, inside the panel",
    attached.panelView === "document" && attached.panelPicks && /attach/i.test(attached.panelHeading),
    `view=${attached.panelView} · “${attached.panelHeading}” · picker=${attached.panelPicks}`);
  check("...with no document controls hanging over it",
    attached.inertShown.length === 0 && attached.pagerShown === false,
    attached.inertShown.length ? `still shown: ${attached.inertShown.join(", ")}` : `pager=${attached.pagerShown}`);
  check("...and attaching one gives that deck a PDF tab", attached.ok && attached.tabAfter === false,
    `attached=${attached.ok}, tab hidden=${attached.tabAfter}, view=${attached.viewMode}`);
  check("...with the file's pages and hash on the deck", attached.pages > 0 && attached.sha === 64,
    `${attached.pages} page(s), sha256 ${attached.sha} chars`);
  check("...and the bytes on this device, so it reads offline", attached.stored && attached.painted > 0,
    `stored=${attached.stored}, ${attached.painted} page(s) painted`);
  check("...leaving the deck's own title and notes exactly as they were",
    attached.title === "A deck that had no paper" && attached.notesKept,
    `title "${attached.title}", notes ${attached.notesKept ? "kept" : "LOST"}`);
  check("...and highlights already in the file imported with it", attached.highlights >= (fixture.annotation ? 1 : 0),
    `${attached.highlights} record(s)`);
  // ...and a deck that HAS a paper is now offered a second one, rather than
  // refused. This check used to assert the opposite — a deck could carry
  // exactly one PDF, and attachPdfToOpenDeck refused every attach after the
  // first. src/documents/pdf-multi.js is what lifted that ceiling: the first
  // PDF stays the PRIMARY (meta.pdf's mirror, first in meta.pdfs), the second
  // becomes the deck's active PDF, and the dropdown switcher comes on once
  // there is more than one to choose between.
  check("a deck that already has a document welcomes a second attach",
    attached.twice === true && attached.pdfsCount === 2,
    `second attach ok=${attached.twice}, meta.pdfs has ${attached.pdfsCount} entr(y/ies)`);
  check("...with the first PDF kept as the primary, unchanged",
    attached.primaryStillFirst && attached.pages > 0 && attached.sha === 64,
    `primary first=${attached.primaryStillFirst}, ${attached.pages} page(s), sha256 ${attached.sha} chars`);
  check("...and the newly attached one made the deck's active PDF",
    attached.activeIsSecond && attached.secondName === "attached-again.pdf",
    `active is second=${attached.activeIsSecond}, name="${attached.secondName}"`);
  check("...with a switcher naming the open one now on screen",
    attached.switcherHidden === false && attached.switcherIsButton && attached.switcherNamesOpen,
    `switcher hidden=${attached.switcherHidden}, button=${attached.switcherIsButton}, names the open paper=${attached.switcherNamesOpen}`);

  // ── ...and the reader can put the papers in their own order ─────────────
  //
  // "Currently the PDFs are organised in chronological order; I want to drag
  // and arrange them." And then: "why do I have to click a separate panel to
  // reorganize — it can happen in the first panel." So the switcher opens ONE
  // list, and that list is dragged in place: by the row itself, not only a
  // small grip, and committed on drop with no Done to press. POINTER events,
  // since that is what a finger on a phone produces.
  const arranged = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    const trigger = document.getElementById("documentPdfSwitcher");
    const before = api.deckPdfs(api.state.meta).map((entry) => entry.id);
    trigger.click();
    await settle(80);
    const panel = document.getElementById("documentPdfPanel");
    const open = Boolean(panel && !panel.hidden);
    const rows = () => [...(panel?.querySelectorAll(".pdf-panel-row") || [])];
    const panelOrder = rows().map((row) => row.dataset.pdfId);
    const activeMarked = panel?.querySelector(".pdf-panel-row.is-active")?.dataset.pdfId === api.state.meta.pdfActiveId;
    // Drag the LAST row by its NAME (the body of the row, not the grip) to
    // above the first row, with a mouse: it starts once the pointer has moved.
    const fire = (target, type, x, y, pointerType = "mouse") => target.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 9, pointerType, isPrimary: true, button: 0, clientX: x, clientY: y
    }));
    const last = rows()[rows().length - 1];
    const body = last.querySelector(".pdf-panel-name");
    const from = body.getBoundingClientRect();
    const first = rows()[0].getBoundingClientRect();
    const x = from.left + from.width / 2;
    fire(body, "pointerdown", x, from.top + from.height / 2);
    for (let y = from.top + from.height / 2; y > first.top + 2; y -= 5) fire(window, "pointermove", x, y);
    fire(window, "pointermove", x, first.top + 2);
    const dragging = Boolean(panel.querySelector(".pdf-panel-row.is-dragging"));
    fire(window, "pointerup", x, first.top + 2);
    // The click a real mouse would send at the end of that drag must not be
    // taken as "open this paper".
    body.click();
    await settle(60);
    const afterDrag = rows().map((row) => row.dataset.pdfId);
    const stillOpen = !panel.hidden;
    const activeAfterDrag = api.state.meta.pdfActiveId;

    // ...and by keyboard: Alt+↓ on the (new) first row puts it back second.
    const firstName = rows()[0].querySelector(".pdf-panel-name");
    firstName.focus();
    firstName.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true, cancelable: true }));
    await settle(30);
    const afterKey = rows().map((row) => row.dataset.pdfId);
    const storedAfterKey = api.deckPdfs(api.state.meta).map((entry) => entry.id);
    firstName.closest(".pdf-panel-row") && rows()[1].querySelector(".pdf-panel-name").dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true, cancelable: true }));
    await settle(30);

    // ...and a press on a row's name that does not move is a switch.
    const other = rows().find((row) => row.dataset.pdfId !== api.state.meta.pdfActiveId);
    const otherId = other?.dataset.pdfId;
    other?.querySelector(".pdf-panel-name").click();
    await settle(700);
    return {
      before, open, panelOrder, activeMarked, dragging, afterDrag, stillOpen, activeAfterDrag,
      afterKey, storedAfterKey,
      stored: api.state.meta?.pdfOrder?.ids || null,
      listed: api.deckPdfs(api.state.meta).map((entry) => entry.id),
      switchedTo: api.state.meta.pdfActiveId, otherId,
      closedOnSwitch: panel.hidden
    };
  }`);
  const reversed = [...arranged.before].reverse();
  check("the switcher opens one panel listing the papers in their order, the open one marked",
    arranged.open && arranged.panelOrder.join(",") === arranged.before.join(",") && arranged.activeMarked,
    `open=${arranged.open} panel=${arranged.panelOrder.join(",")} deck=${arranged.before.join(",")} active marked=${arranged.activeMarked}`);
  check("...where dragging a row by its body moves it, and the order is kept on drop",
    arranged.dragging && arranged.afterDrag.join(",") === reversed.join(",")
      && arranged.stillOpen && arranged.activeAfterDrag !== undefined,
    `dragging=${arranged.dragging} ${arranged.before.join(",")} → ${arranged.afterDrag.join(",")}, panel still open=${arranged.stillOpen}`);
  check("...as Alt+arrow does from the keyboard, committed at once",
    arranged.afterKey.join(",") === arranged.before.join(",") && arranged.storedAfterKey.join(",") === arranged.before.join(","),
    `→ ${arranged.afterKey.join(",")} (deck ${arranged.storedAfterKey.join(",")})`);
  check("...with the deck's order stamped for the sync, no Done to press",
    arranged.listed.join(",") === reversed.join(",") && arranged.stored?.join(",") === reversed.join(","),
    `deck=${arranged.listed.join(",")} stored=${JSON.stringify(arranged.stored)}`);
  check("...and a plain press on a name switches to that paper and closes the panel",
    arranged.switchedTo === arranged.otherId && arranged.closedOnSwitch,
    `active=${arranged.switchedTo} wanted=${arranged.otherId} closed=${arranged.closedOnSwitch}`);

  // ── Rename and remove ANY paper from the same list ──────────────────────
  //
  // "Editing more PDFs in the deck is very difficult" — rename and remove
  // used to act only on the paper already open — "and while removing it says
  // the first PDF can't be removed." Neither restriction is left.
  const edited = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    const panel = document.getElementById("documentPdfPanel");
    const trigger = document.getElementById("documentPdfSwitcher");
    const rows = () => [...panel.querySelectorAll(".pdf-panel-row")];
    trigger.click();
    await settle(60);
    // Rename a row that is NOT the open paper, in place.
    const target = rows().find((row) => row.dataset.pdfId !== api.state.meta.pdfActiveId);
    const targetId = target.dataset.pdfId;
    target.querySelector("[data-pdf-rename]").click();
    const input = panel.querySelector(".pdf-panel-input");
    const inline = Boolean(input);
    input.value = "Renamed in place";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await settle(60);
    const renamed = api.deckPdfById(api.state.meta, targetId)?.label;
    const rowShows = panel.querySelector('.pdf-panel-row[data-pdf-id="' + targetId + '"] .pdf-panel-label')?.textContent;
    api.closePdfPanel();

    // Removal on a deck of its own, so the cases after this one still have the
    // two papers above to measure: three papers, so removing the first still
    // leaves two and the panel.
    const homeId = api.state.localDeckId;
    const bytes = await api.readDocument(homeId).then((e) => e?.blob);
    api.state.deckId = null;
    api.state.localDeckId = null;
    api.state.deckTitle = "Papers to remove";
    api.state.deckCategory = "";
    api.state.notes = "# Three papers";
    api.state.masterCards = [];
    api.state.cards = [];
    api.state.meta = {};
    await api.saveDeckToLibrary({ silent: true });
    await api.loadDeckFromLibrary(api.state.localDeckId);
    await settle(200);
    for (const name of ["one.pdf", "two.pdf", "three.pdf"]) {
      await api.attachPdfToOpenDeck(new File([bytes], name, { type: "application/pdf" }));
      await settle(500);
    }
    trigger.click();
    await settle(60);

    // Remove the PRIMARY — the deck's first paper — from its own row.
    const marksBefore = (api.state.meta.pdfHighlights || []).filter((r) => r.pdfId).length;
    const primaryRow = panel.querySelector('.pdf-panel-row[data-pdf-id="primary"]');
    primaryRow.querySelector("[data-pdf-remove]").click();
    await settle(40);
    const confirmShown = !document.getElementById("confirmModal").hidden;
    document.getElementById("confirmModalOkBtn").click();
    await settle(900);
    const afterPrimary = {
      ids: api.deckPdfs(api.state.meta).map((entry) => entry.id),
      mirror: Boolean(api.state.meta.pdf),
      tab: document.querySelector('#viewModeToggle [data-view-mode="document"]')?.hidden,
      noDocument: document.getElementById("documentStage").classList.contains("has-no-document"),
      painted: document.querySelectorAll("#documentView .pdf-page").length,
      tombstone: Boolean(api.state.meta.deletedPdfIds?.primary),
      marksKept: (api.state.meta.pdfHighlights || []).filter((r) => r.pdfId).length === marksBefore,
      panelRows: panel.hidden ? -1 : rows().length
    };

    // ...and then the rest, down to none: the last one goes too.
    for (const entry of api.deckPdfs(api.state.meta)) {
      await api.removePdfFromDeck(entry.id);
      await settle(500);
    }
    const empty = {
      count: api.deckPdfs(api.state.meta).length,
      keptList: Array.isArray(api.state.meta.pdfs),
      noDocument: document.getElementById("documentStage").classList.contains("has-no-document"),
      attachOffered: Boolean(document.querySelector("#documentView .pdf-missing")),
      switcherHidden: trigger.hidden,
      panelClosed: panel.hidden
    };
    // Back to the two-paper deck for the cases that follow.
    await api.loadDeckFromLibrary(homeId);
    await settle(200);
    api.setViewMode("document");
    await settle(900);
    return { inline, renamed, rowShows, confirmShown, afterPrimary, empty };
  }`);
  check("a paper that is not the open one is renamed in place, from its own row",
    edited.inline && edited.renamed === "Renamed in place" && edited.rowShows === "Renamed in place",
    `inline=${edited.inline} label=${edited.renamed} row shows=${edited.rowShows}`);
  check("the deck's FIRST paper can be removed, with a confirmation",
    edited.confirmShown && !edited.afterPrimary.ids.includes("primary") && edited.afterPrimary.ids.length === 2
      && edited.afterPrimary.tombstone && !edited.afterPrimary.mirror,
    `confirm=${edited.confirmShown} left=${edited.afterPrimary.ids.join(",")} tombstone=${edited.afterPrimary.tombstone} meta.pdf=${edited.afterPrimary.mirror}`);
  check("...leaving the others readable, their marks intact, and the panel open on them",
    edited.afterPrimary.tab === false && !edited.afterPrimary.noDocument && edited.afterPrimary.painted > 0
      && edited.afterPrimary.marksKept && edited.afterPrimary.panelRows === 2,
    `tab hidden=${edited.afterPrimary.tab} no-document=${edited.afterPrimary.noDocument} painted=${edited.afterPrimary.painted} marks kept=${edited.afterPrimary.marksKept} panel rows=${edited.afterPrimary.panelRows}`);
  check("...and the LAST paper can go too, leaving the offer to attach one",
    edited.empty.count === 0 && edited.empty.keptList && edited.empty.noDocument && edited.empty.attachOffered
      && edited.empty.switcherHidden && edited.empty.panelClosed,
    JSON.stringify(edited.empty));

  // ── ...and that dropdown fits a phone, whatever the paper is called ──────
  //
  // "Something got broken in mobile view, the PDF view is broken": the tools
  // row ran off the right edge and the pages sat cropped to one side. The
  // switcher is a <select> as wide as its longest option, capped only by a
  // percentage of the row it was widening, so a long paper title took the row
  // — and .quiz-panel's grid track, and the stage, and every page fitted to
  // it — to 618px inside a 378px panel. See styles/37-document-chrome.css.
  await emulatePhone(page, { width: 390, height: 844 });
  const longTitle = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    const second = api.state.meta.pdfs[1];
    const before = second.label;
    second.label = "B-star - Efficient and Optimal Base Placement for Fixed-Base Manipulators (IEEE RA-L preprint)";
    api.renderDocumentPdfSwitcher();
    await settle(500);
    const width = (sel) => Math.round(document.querySelector(sel).getBoundingClientRect().width);
    const out = {
      panel: width(".quiz-panel"),
      row: width("#viewModeRow"),
      stage: width("#documentStage"),
      switcher: width("#documentPdfSwitcher"),
      scrollWidth: document.documentElement.scrollWidth,
      viewWidth: window.innerWidth,
      // The tab words, with the switcher on the same line as them. The row
      // check in section 6 runs on a one-PDF deck, where there is no switcher,
      // and that is how "CAR… NOT…" got past it.
      clipped: Array.from(document.querySelectorAll("#viewModeToggle [data-view-mode]"))
        .filter((b) => !b.hidden)
        .filter((b) => {
          const label = b.querySelector(".vm-label");
          return label && label.scrollWidth > label.clientWidth + 1;
        })
        .map((b) => b.dataset.viewMode),
      lines: Array.from(document.getElementById("viewModeRow").children)
        .filter((n) => getComputedStyle(n).display !== "none" && n.getBoundingClientRect().width > 0
          && !n.matches('[role="menu"], .view-mode-row-break'))
        .map((n) => { const r = n.getBoundingClientRect(); return r.top + r.height / 2; })
        .sort((a, b) => a - b)
        .filter((c, i, all) => i === 0 || c - all[i - 1] > 3).length
    };
    second.label = before;
    api.renderDocumentPdfSwitcher();
    await settle(200);
    return out;
  }`);
  check("a long PDF title keeps the tools row inside a phone's panel",
    longTitle.row <= longTitle.panel + 1 && longTitle.switcher < longTitle.panel,
    `row ${longTitle.row}px, switcher ${longTitle.switcher}px, panel ${longTitle.panel}px`);
  check("...with the switcher in the tools' row and every tab's word whole",
    longTitle.lines <= 2 && longTitle.clipped.length === 0,
    `${longTitle.lines} line(s), clipped: ${longTitle.clipped.join(", ") || "none"}`);
  check("...and the pages' stage with it, with nothing to scroll sideways",
    longTitle.stage <= longTitle.panel + 1 && longTitle.scrollWidth <= longTitle.viewWidth,
    `stage ${longTitle.stage}px in a ${longTitle.panel}px panel, page ${longTitle.scrollWidth}px in a ${longTitle.viewWidth}px viewport`);

  // ── A phone on its side ──────────────────────────────────────────────────
  //
  // "In mobile view the hamburger in full screen / focus mode is not there, and
  // it's not seamlessly changing the modes. There should be some dedicated
  // reliable button for full / focus screen in even mobile screen landscape
  // mode."
  //
  // Every rail assertion above ran at a desktop-shaped viewport, and this is
  // the other shape: does the rail actually work on a phone turned sideways.
  //
  // The scroll-driven half of this that used to matter here — a phone
  // rotating in or out of a `(max-width: 720px)` query, and a scroll-driven
  // lock riding along with it — is gone: folding the chrome is a manual act
  // now, full stop (see the note at the top of src/ui/chrome.js), so there is
  // no portrait/landscape distinction left to test on that front. What is
  // worth guarding instead is the inverse of the old bug: that scrolling a
  // phone-sized document no longer folds anything on its own, and that focus
  // mode entered explicitly still survives a rotation and still gives the
  // rail its way in.
  await emulatePhone(page, { width: 390, height: 844 });
  const portrait = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.setFocusMode(false);
    await settle(200);
    // A fling down a long paper used to lock the chrome away by itself; now
    // nothing should happen at all.
    const scroller = document.getElementById("documentView");
    scroller.scrollTop = 0;
    scroller.scrollTop = 400;
    await settle(400);
    const stayedOpenOnScroll = !document.body.classList.contains("chrome-collapsed");
    // Into focus mode explicitly, still in portrait — the only way in now —
    // so the next phase can check it survives the rotation that follows.
    api.setFocusMode(true);
    await settle(300);
    return { stayedOpenOnScroll };
  }`);

  await emulatePhone(page, { width: 844, height: 390 });
  const rotated = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    // Long enough for the 220ms fold transition and any resize-driven layout
    // to have settled.
    await settle(500);
    const entered = document.body.classList.contains("chrome-collapsed");
    const grip = document.getElementById("readingRailGrip");
    const gripRect = grip.getBoundingClientRect();
    const gripOnScreen = getComputedStyle(document.getElementById("readingRail")).display !== "none"
      && gripRect.width >= 24 && gripRect.height >= 24
      && gripRect.top >= 0 && gripRect.bottom <= window.innerHeight
      && gripRect.right <= window.innerWidth + 1;
    const hit = document.elementFromPoint(gripRect.left + gripRect.width / 2, gripRect.top + gripRect.height / 2);
    const gripIsHit = Boolean(hit) && (hit === grip || grip.contains(hit));
    grip.click();
    await settle(200);
    const tray = document.getElementById("readingRailTray");
    const trayRect = tray.getBoundingClientRect();
    // The tray has to fit the screen it is on, not overhang it — the box is
    // pinned top and bottom now precisely so its max-height of 100% is the real
    // remaining height rather than a fraction of the viewport.
    const trayFits = trayRect.top >= 0 && trayRect.bottom <= window.innerHeight + 1;
    // ...and the two mode rows have to be reachable WITHOUT scrolling the tray,
    // which is the whole of "a dedicated reliable button for full / focus
    // screen". Measured from the unscrolled tray, as a reader finds it.
    const modes = tray.querySelector(".rr-modes").getBoundingClientRect();
    const modesReachable = modes.height > 0
      && modes.bottom <= trayRect.bottom + 1 && modes.top >= trayRect.top - 1;
    const focusRow = tray.querySelector('[data-rail-action="focus"]');
    const immersiveRow = tray.querySelector('[data-rail-action="immersive"]');
    const focusSaysOn = focusRow.getAttribute("aria-pressed") === "true";
    // Pressing it leaves focus mode AND leaves the tray open, so the switch can
    // be seen to move and pressed again. It used to close the tray on every row.
    focusRow.click();
    await settle(450);
    const leftFocus = !document.body.classList.contains("chrome-collapsed");
    const trayStayedOpen = document.getElementById("readingRail").dataset.expanded === "true";
    const focusSaysOff = focusRow.getAttribute("aria-pressed") === "false";
    // ...and back in from the same row, at the same landscape size, with the
    // chrome up: the rail is the way IN now, not only the way out.
    focusRow.click();
    await settle(450);
    const backIn = document.body.classList.contains("chrome-collapsed");
    document.getElementById("readingRail").dataset.expanded = "false";
    api.setFocusMode(false);
    await settle(300);
    return { entered, gripOnScreen, gripIsHit, trayFits, modesReachable, focusSaysOn, leftFocus, trayStayedOpen, focusSaysOff, backIn };
  }`);

  check("scrolling a phone-sized document never folds the chrome by itself",
    portrait.stayedOpenOnScroll, `chrome-collapsed after scroll=${!portrait.stayedOpenOnScroll}`);
  check("focus mode entered explicitly still works after rotating to landscape",
    rotated.entered, `chrome-collapsed=${rotated.entered}`);
  check("...and the hamburger is on the landscape screen, hittable",
    rotated.gripOnScreen && rotated.gripIsHit,
    `onScreen=${rotated.gripOnScreen} hit=${rotated.gripIsHit}`);
  check("...with a tray that fits the short screen",
    rotated.trayFits, `fits=${rotated.trayFits}`);
  check("...and focus / full screen reachable in it without scrolling",
    rotated.modesReachable, `reachable=${rotated.modesReachable}`);
  check("...saying focus mode is on, and turning it off when pressed",
    rotated.focusSaysOn && rotated.leftFocus && rotated.focusSaysOff,
    `on=${rotated.focusSaysOn} left=${rotated.leftFocus} nowOff=${rotated.focusSaysOff}`);
  check("...leaving the tray open, so the switch can be pressed again",
    rotated.trayStayedOpen, `trayOpen=${rotated.trayStayedOpen}`);
  check("...and the same row takes a landscape phone back INTO focus mode",
    rotated.backIn, `chrome-collapsed=${rotated.backIn}`);

  // ── The pen ──────────────────────────────────────────────────────────────
  //
  // Driven with a REAL stylus through Chrome's input pipeline (page.penStroke
  // in tools/cdp.mjs), not a dispatchEvent from inside the page: the ink
  // surface decides what to do with a press by reading pointerType off a
  // trusted event, so a synthesised one would be exercising a path no stylus
  // ever takes.
  //
  // What cannot be driven here is the compatibility TOUCH events a real S-Pen
  // or Apple Pencil fires alongside its pointer events — CDP has no way to say
  // "a touch that is also a pen". So the half of src/documents/pdf-ink.js that
  // keeps the touch-selection controller and the scroller out of a stroke's way
  // is checked by hand on real hardware, exactly as the native long press in
  // tools/mobile-selection-check.mjs is.

  // Put the reader back on a page that is actually rendered, and hand back a
  // point in the middle of it to write on.
  const inkSpot = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.setViewMode("document");
    await settle(300);
    // Scrolled to, not assumed. The phase above left the reader 400px down a
    // portrait page 1 and then turned the phone, and a turn now HOLDS that
    // place — three quarters of the way down a page twice the height — so the
    // spot written on below is above the screen. It used to be on it only
    // because the refit kept scrollTop as a pixel count, which was the bug. So
    // the spot is put in the middle of the scroller, which on a screen 390px
    // tall is the only place a point 45% down a 1000px page can be seen.
    api.scrollToDocumentPage(1, 0.45, { smooth: false, align: "center" });
    await api.whenDocumentPageReady(1);
    await settle(200);
    const el = document.querySelector('.pdf-page[data-page-number="1"]');
    if (!el) return { error: "page 1 never rendered" };
    const box = el.getBoundingClientRect();
    if (box.width < 80 || box.height < 80) return { error: "page 1 has no size" };
    return {
      x: Math.round(box.left + (box.width * 0.5)), y: Math.round(box.top + (box.height * 0.45)),
      // The left margin at the same height: bare paper, with no text run and so
      // no highlight under it, for the tap.
      marginX: Math.round(box.left + (box.width * 0.05))
    };
  }`);

  if (inkSpot.error) {
    check("the pen has a page to write on", false, inkSpot.error);
  } else {
    const before = await page.evaluate(`() => (window.__recall.api.state.meta?.pdfHighlights || []).length`);

    // ── A tap on bare paper is a dot, not a stroke ────────────────────────
    //
    // It left nothing at all, and handwriting is full of taps — the dot on an i,
    // a full stop, a decimal point. Through Chrome's real input pipeline, in the
    // page's margin where nothing answers a press.
    await page.penTap(inkSpot.marginX, inkSpot.y);
    const afterTap = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      await settle(250);
      const marks = (api.state.meta?.pdfHighlights || []);
      const ink = marks.filter((m) => m.kind === "ink");
      const { decodeInkStrokes } = await import("/src/format/ink-strokes.js?v=__BUILD__");
      const strokes = ink.flatMap((m) => decodeInkStrokes(m.ink?.s || []));
      const result = { total: marks.length, ink: ink.length, points: strokes.map((st) => st.p.length / 3) };
      // Taken back, so the stroke below is the first ink on the page as the
      // cases after it expect.
      const { undoInk } = await import("/src/documents/pdf-ink.js?v=__BUILD__");
      undoInk();
      await settle(250);
      result.after = (api.state.meta?.pdfHighlights || []).filter((m) => m.kind === "ink").length;
      return result;
    }`);
    check("a pen TAP on bare paper leaves a dot, not a stroke",
      afterTap.ink === 1 && afterTap.points.length === 1 && afterTap.points[0] === 1 && afterTap.after === 0,
      `${afterTap.ink} ink mark(s) holding ${JSON.stringify(afterTap.points)} point(s); ${afterTap.after} after undo`);

    // ── A stroke is ───────────────────────────────────────────────────────
    const stroke = [];
    for (let i = 0; i <= 24; i += 1) {
      stroke.push([inkSpot.x + (i * 4), inkSpot.y + Math.round(Math.sin(i / 3) * 12), 0.4 + (0.4 * Math.sin(i / 7))]);
    }
    await page.penStroke(stroke);
    const afterStroke = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      await settle(500);
      const marks = (api.state.meta?.pdfHighlights || []).filter((m) => m.kind === "ink");
      const layer = document.querySelector('.pdf-page[data-page-number="1"] .pdf-ink-layer canvas');
      let painted = 0;
      if (layer) {
        const ctx = layer.getContext("2d");
        const data = ctx.getImageData(0, 0, layer.width, layer.height).data;
        for (let i = 3; i < data.length; i += 4) if (data[i] > 8) painted += 1;
      }
      return {
        count: marks.length,
        strokes: marks[0]?.ink?.s?.length || 0,
        version: marks[0]?.ink?.v,
        quads: marks[0]?.quads?.length || 0,
        page: marks[0]?.page,
        text: marks[0]?.text,
        hasLayer: Boolean(layer),
        painted,
        quad: marks[0]?.quads?.[0]?.rect || null
      };
    }`);
    check("a pen STROKE makes one ink mark", afterStroke.count === 1, `${afterStroke.count} mark(s), ${afterStroke.strokes} stroke(s)`);
    check("...stamped with the format version it was written under", afterStroke.version === 1, `v=${afterStroke.version}`);
    check("...on the page it was drawn on, with a bounding quad", afterStroke.page === 1 && afterStroke.quads === 1,
      `page ${afterStroke.page}, ${afterStroke.quads} quad(s)`);
    check("...and no text, because handwriting has none", afterStroke.text === "", `text = ${JSON.stringify(afterStroke.text)}`);
    check("...painted onto its own canvas layer", afterStroke.hasLayer && afterStroke.painted > 50,
      `layer=${afterStroke.hasLayer}, ${afterStroke.painted} inked pixel(s)`);
    check("a pen stroke does not become a text highlight", afterStroke.count + afterTap.after === 1,
      `${afterTap.total} record(s) before, ${afterStroke.count} ink after`);

    // ── ...and it survives the canvas under it being cleared ─────────────────
    //
    // The same context loss that turns a page black clears an ink canvas too,
    // and ink is transparent: what that looks like is the handwriting quietly
    // gone until a zoom repaints it. Staged as the page's was in 9c-1 — the
    // bitmap cleared, with the browser's event and then without it.
    const inkLoss = await page.evaluate(`async () => {
      const { settle } = window.__recall;
      const layer = () => document.querySelector('.pdf-page[data-page-number="1"] .pdf-ink-layer canvas');
      const inked = (c) => {
        if (!c) return -1;
        const data = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let i = 3; i < data.length; i += 4) if (data[i] > 8) n += 1;
        return n;
      };
      const wipe = (c) => {
        const ctx = c.getContext("2d");
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, c.width, c.height);
        ctx.restore();
      };
      const c = layer();
      if (!c) return { hasLayer: false };
      wipe(c);
      const wiped = inked(c);
      c.dispatchEvent(new Event("contextrestored"));
      await settle(300);
      const afterEvent = inked(layer());
      wipe(layer());
      document.dispatchEvent(new Event("visibilitychange"));
      await settle(300);
      const afterReturn = inked(layer());
      return { hasLayer: true, wiped, afterEvent, afterReturn };
    }`);
    check("ink whose canvas was cleared by a context loss is repainted",
      inkLoss.hasLayer && inkLoss.wiped === 0 && inkLoss.afterEvent > 50,
      `layer=${inkLoss.hasLayer} · wiped ${inkLoss.wiped} → ${inkLoss.afterEvent} inked pixel(s)`);
    check("...and cleared with no event at all, it is repainted on returning to the app",
      inkLoss.afterReturn > 50, `${inkLoss.afterReturn} inked pixel(s) after the return`);

    // ── Zoom: the strokes are coordinates INTO the page, so they must not
    //    move in PDF space — and the layer must be rebuilt at the new scale
    //    rather than left stretched, which is the fault the mark, text and
    //    badge layers all learned separately.
    const zoomed = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      const was = document.querySelector('.pdf-page[data-page-number="1"]').getBoundingClientRect().width;
      api.zoomDocument(1.25);
      api.zoomDocument(1.25);
      await settle(600);
      await api.whenDocumentPageReady(1);
      await settle(400);
      const now = document.querySelector('.pdf-page[data-page-number="1"]').getBoundingClientRect().width;
      const mark = (api.state.meta?.pdfHighlights || []).find((m) => m.kind === "ink");
      const canvas = document.querySelector('.pdf-page[data-page-number="1"] .pdf-ink-layer canvas');
      return {
        grew: now > was + 4,
        quad: mark?.quads?.[0]?.rect || null,
        canvasWidth: canvas ? canvas.getBoundingClientRect().width : 0,
        pageWidth: now
      };
    }`);
    check("zooming actually changed the page's size", zoomed.grew, `${zoomed.pageWidth}px wide`);
    check("...and the ink's own coordinates did not move", Boolean(zoomed.quad) && Boolean(afterStroke.quad)
      && zoomed.quad.every((v, i) => Math.abs(v - afterStroke.quad[i]) < 0.01),
      `${JSON.stringify(afterStroke.quad?.map((v) => Math.round(v)))} → ${JSON.stringify(zoomed.quad?.map((v) => Math.round(v)))}`);
    check("...while its canvas was rebuilt to the page's new size",
      Math.abs(zoomed.canvasWidth - zoomed.pageWidth) < 2,
      `canvas ${Math.round(zoomed.canvasWidth)}px vs page ${Math.round(zoomed.pageWidth)}px`);

    // ── The round trip. A mark that only exists in the session that made it
    //    is the exact failure this whole file was written to catch.
    const reloaded = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      await api.flushPendingDeckAutosave?.();
      await settle(400);
      const id = api.state.localDeckId;
      await api.loadDeckFromLibrary(id);
      await settle(600);
      const marks = (api.state.meta?.pdfHighlights || []).filter((m) => m.kind === "ink");
      return { count: marks.length, strokes: marks[0]?.ink?.s?.length || 0, quad: marks[0]?.quads?.[0]?.rect || null };
    }`);
    check("ink survives closing and reopening the deck", reloaded.count === 1 && reloaded.strokes > 0,
      `${reloaded.count} mark(s), ${reloaded.strokes} stroke(s)`);
    check("...with its coordinates intact", Boolean(reloaded.quad)
      && reloaded.quad.every((v, i) => Math.abs(v - afterStroke.quad[i]) < 0.01),
      reloaded.quad ? JSON.stringify(reloaded.quad.map((v) => Math.round(v))) : "no quad");

    // ── The drawing FILE. inkStrokesFromSvg needs a DOMParser, so this half
    //    cannot be checked in tools/ink-check.mjs — and a drawing whose strokes
    //    cannot be read back is one that renders and can never be edited again.
    const svg = await page.evaluate(`async () => {
      const mod = await import("/src/format/ink-svg.js");
      const strokes = [
        { w: 2.2, c: "ink", p: [10, 10, 0.4, 20, 18, 0.7, 34, 14, 0.9, 44, 26, 0.5] },
        { w: 3.4, c: "red", p: [50, 50, 0.6] }
      ];
      const text = mod.inkStrokesToSvg(strokes, { title: 'A "quoted" <drawing> & more' });
      const back = mod.inkStrokesFromSvg(text);
      const url = URL.createObjectURL(new Blob([text], { type: "image/svg+xml" }));
      const img = new Image();
      const size = await new Promise((resolve) => {
        img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
        img.onerror = () => resolve(null);
        img.src = url;
      });
      let painted = 0;
      if (size) {
        const c = document.createElement("canvas");
        c.width = size.w; c.height = size.h;
        c.getContext("2d").drawImage(img, 0, 0);
        const data = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
        for (let i = 3; i < data.length; i += 4) if (data[i] > 8) painted += 1;
      }
      return {
        back: back.length, pens: back.map((s) => s.c).join(","), widths: back.map((s) => s.w).join(","),
        rendered: Boolean(size), painted,
        notOurs: mod.inkStrokesFromSvg("<svg xmlns='http://www.w3.org/2000/svg'></svg>").length,
        junk: mod.inkStrokesFromSvg("not xml <<<").length
      };
    }`);
    check("a drawing's strokes survive the trip through its own SVG",
      svg.back === 2 && svg.pens === "ink,red" && svg.widths === "2.2,3.4",
      `${svg.back} stroke(s) · ${svg.pens} · ${svg.widths}`);
    check("...and the file really renders as an image", svg.rendered && svg.painted > 10,
      `rendered=${svg.rendered}, ${svg.painted} inked pixel(s)`);
    check("...while an SVG that is not ours reads as no strokes rather than throwing",
      svg.notOurs === 0 && svg.junk === 0, `plain=${svg.notOurs}, junk=${svg.junk}`);
  }

  // ── 12b. The highlighter, over words and not ────────────────────────────
  //
  // A real stylus, the pen bar's highlighter, on page 1 of the text fixture.
  // Swept along a line of words it is a highlight OF the words — the text is
  // there to be had, so it is taken: searchable, and a card with the words on
  // it. Over blank paper, or drawn round something rather than along it, it is
  // the band it always was. src/documents/pdf-smart-highlight.js.
  if (!OWN_PDF) {
    // Every target is scrolled to the middle of the screen before it is drawn
    // on: the run has left the window a landscape phone by now, and a stroke
    // aimed below the bottom of it is a stroke that never reaches the page.
    const aim = (x, y, lineText = null) => page.evaluate(`async ({ x, y, lineText }) => {
      const { api, settle } = window.__recall;
      const view = document.getElementById("documentView");
      const pageEl = document.querySelector('.pdf-page[data-page-number="1"]');
      if (!pageEl) return { error: "page 1 is not on the stage" };
      const viewport = api.pdfPageViewport(1);
      const at = (px, py) => { const b = pageEl.getBoundingClientRect(); const [vx, vy] = viewport.convertToViewportPoint(px, py); return { x: b.left + vx, y: b.top + vy }; };
      const target = at(x, y);
      view.scrollTop += target.y - (window.innerHeight / 2);
      await settle(300);
      const out = { point: at(x, y), unit: Math.abs(at(0, 0).y - at(0, 1).y) };
      if (lineText) {
        const span = [...pageEl.querySelectorAll(".pdf-text-layer [data-item-index]")].find((node) => node.textContent.startsWith(lineText));
        if (!span) return { error: "no '" + lineText + "' on the text layer" };
        const charAt = (index) => {
          const r = document.createRange();
          r.setStart(span.firstChild, index);
          r.setEnd(span.firstChild, index + 1);
          const b = r.getBoundingClientRect();
          return { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 };
        };
        out.from = charAt(span.textContent.indexOf("line") + 1);
        out.to = charAt(span.textContent.indexOf("worth") + 2);
      }
      return out;
    }`, { x, y, lineText });
    const spots = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      api.closeMyDecksPanel?.();
      api.setRegionSelect?.(false);
      api.setViewMode("document");
      await settle(200);
      await api.whenDocumentPageReady(1);
      api.scrollToDocumentPage(1, 0, { smooth: false });
      await settle(400);
      const ink = await import("/src/documents/pdf-ink.js?v=__BUILD__");
      ink.setInkTool("highlighter");
      return { ok: true };
    }`);
    // Line 3's baseline is at PDF y 666; the blank paper below the last line
    // of text (the twelve lines end at 522); the middle of lines 5 to 7.
    const line3 = await aim(150, 669, "Page 1 line 3 carries");
    if (line3.error) spots.error = line3.error;
    if (spots.error) {
      check("the highlighter has a line of words to sweep", false, spots.error);
    } else {
      const counts = () => page.evaluate(`() => {
        const all = window.__recall.api.state.meta?.pdfHighlights || [];
        return { text: all.filter((r) => r.kind === "text" && r.page === 1).map((r) => r.id), ink: all.filter((r) => r.kind === "ink").map((r) => r.id) };
      }`);
      const sweepFrom = (a, b, n = 12) => {
        const points = [];
        for (let i = 0; i <= n; i += 1) points.push([a.x + ((b.x - a.x) * i) / n, a.y + ((b.y - a.y) * i) / n + Math.round(Math.sin(i) * 1), 0.5]);
        return points;
      };
      const newest = async (before, kind) => {
        const after = await counts();
        return after[kind].filter((id) => !before[kind].includes(id));
      };
      const read = (ids) => page.evaluate(`async (ids) => {
        const { api } = window.__recall;
        const { decodeInkStrokes } = await import("/src/format/ink-strokes.js?v=__BUILD__");
        return ids.map((id) => {
          const r = (api.state.meta?.pdfHighlights || []).find((entry) => entry.id === id);
          return r ? { kind: r.kind, text: r.text, color: r.color, tokens: r.kind === "ink" ? decodeInkStrokes(r.ink?.s || []).map((st) => st.c) : [] } : null;
        });
      }`, ids);
      const undo = () => page.evaluate(`async () => {
        const ink = await import("/src/documents/pdf-ink.js?v=__BUILD__");
        ink.undoInk();
        await window.__recall.settle(150);
      }`);

      // Along the words.
      let before = await counts();
      await page.penStroke(sweepFrom(line3.from, line3.to));
      await new Promise((r) => setTimeout(r, 400));
      const sweptText = await newest(before, "text");
      const sweptInk = await newest(before, "ink");
      const swept = (await read(sweptText))[0] || null;
      await undo();
      const afterUndo = await counts();
      check("a stylus highlighter swept along a line of words makes a TEXT highlight of them",
        sweptText.length === 1 && sweptInk.length === 0 && swept?.text === "line 3 carries a sentence worth" && swept?.color === "yellow",
        `${sweptText.length} text, ${sweptInk.length} ink · "${swept?.text || ""}" ${swept?.color || ""}`);
      check("...that the pen's undo takes back off", !afterUndo.text.includes(sweptText[0]),
        `${afterUndo.text.length} text highlight(s) on page 1 after undo`);

      // Over blank paper: a band, as ever.
      const blankAim = await aim(150, 470);
      spots.blank = blankAim.point;
      before = await counts();
      await page.penStroke(sweepFrom(spots.blank, { x: spots.blank.x + 180, y: spots.blank.y }));
      await new Promise((r) => setTimeout(r, 400));
      const blankInk = await newest(before, "ink");
      const blankText = await newest(before, "text");
      const blank = (await read(blankInk))[0] || null;
      await undo();
      check("...while over blank paper it lays the band it always did",
        blankInk.length === 1 && blankText.length === 0 && /^hyellowq35$/.test(blank?.tokens?.[0] || ""),
        `${blankInk.length} ink, ${blankText.length} text · ${JSON.stringify(blank?.tokens || [])}`);

      // A ring drawn round three lines is a drawing, not a sweep.
      const ringAim = await aim(250, 630);
      spots.ring = ringAim.point;
      spots.ringRadius = ringAim.unit * 28;
      before = await counts();
      const ring = [];
      for (let i = 0; i <= 28; i += 1) {
        const t = (i / 28) * Math.PI * 2;
        ring.push([spots.ring.x + Math.cos(t) * spots.ringRadius * 4, spots.ring.y + Math.sin(t) * spots.ringRadius, 0.5]);
      }
      await page.penStroke(ring);
      await new Promise((r) => setTimeout(r, 400));
      const ringInk = await newest(before, "ink");
      const ringText = await newest(before, "text");
      await undo();
      check("...and a ring drawn round some lines stays a band, not a highlight of them",
        ringInk.length === 1 && ringText.length === 0, `${ringInk.length} ink, ${ringText.length} text`);
      await page.evaluate(`async () => {
        const ink = await import("/src/documents/pdf-ink.js?v=__BUILD__");
        ink.setInkTool("pen");
      }`);
    }
  }

  // ── 13. A highlighter over a SCANNED page ───────────────────────────────
  //
  // "Some PDFs are simply scanned copies — I want some highlights over those
  // scanned texts too." A scan is a picture per page and no text at all, so the
  // text highlight has nothing to select. The highlighter is the answer, and
  // this is the reader's case end to end: a paper whose page is an image,
  // a highlighter swept along one of its lines with a real stylus, a mark that
  // is filed like any other highlight — and, read off the SCREEN rather than
  // off a canvas, the words under the band still black while the paper round
  // them takes the colour. That last is the compositor's answer, and only a
  // screenshot can give it: a band painted over the top at 35% would leave the
  // same canvases and grey the words.
  if (!OWN_PDF) {
    const scan = buildFixturePdf({ pages: 1, annotate: false, outline: false, scanned: true });
    const line = 3;
    const opened = await page.evaluate(`async (bytes) => {
      const { api, settle } = window.__recall;
      const before = api.readLocalDeckIndex().map((m) => m.id);
      const file = new File([new Uint8Array(bytes)], "scanned.pdf", { type: "application/pdf" });
      await api.importPdfFile(file, null);
      await settle(400);
      const entry = api.readLocalDeckIndex().find((m) => !before.includes(m.id));
      if (!entry) return { error: "no deck was created for the scanned PDF" };
      await api.loadDeckFromLibrary(entry.id);
      await settle(300);
      api.closeMyDecksPanel?.();
      api.applyPdfInvert?.(false, { remember: false });
      api.setViewMode("document");
      await api.openDocumentView?.({ force: true });
      await api.whenDocumentPageReady(1);
      await settle(500);
      document.querySelectorAll(".toast, #toastHost > *").forEach((n) => n.remove());
      const pageEl = document.querySelector('.pdf-page[data-page-number="1"]');
      const canvas = pageEl?.querySelector(".pdf-canvas");
      if (!canvas) return { error: "the scanned page never rendered" };
      const view = document.getElementById("documentView");
      view.scrollTop = Math.max(0, view.scrollTop + canvas.getBoundingClientRect().top - view.getBoundingClientRect().top - 40);
      await settle(400);
      const ink = await import("/src/documents/pdf-ink.js?v=__BUILD__");
      ink.setInkTool("highlighter");
      // Wide, so the band covers the white above and below the line as well as
      // its black — the two things this asks about, side by side.
      ink.setInkHighlighter({ width: 30 });
      const box = canvas.getBoundingClientRect();
      return {
        deck: entry.id,
        words: pageEl.querySelectorAll(".textLayer span, .pdf-text-layer span").length,
        box: { left: box.left, top: box.top, width: box.width, height: box.height },
        before: (api.state.meta?.pdfHighlights || []).length
      };
    }`, Array.from(scan.bytes));

    if (opened.error) {
      check("a scanned paper opens", false, opened.error);
    } else {
      const scale = opened.box.width / PAGE_WIDTH;
      const at = (x, y) => [Math.round(opened.box.left + (x * scale)), Math.round(opened.box.top + ((PAGE_HEIGHT - y) * scale))];
      const sweep = [];
      for (let i = 0; i <= 24; i += 1) {
        const [x, y] = at(72 + 30 + (i * 10), scannedInkY(line));
        sweep.push([x, y + Math.round(Math.sin(i / 2) * 1.5), 0.5]);
      }
      await page.penStroke(sweep);
      await new Promise((r) => setTimeout(r, 700));

      // The screen, decoded by the page itself: a PNG back into an <img> and
      // onto a canvas, which is the one decoder this harness already has.
      const shot = await page.call("Page.captureScreenshot", { format: "png" });
      const samples = {
        underInk: at(220, scannedInkY(line)),
        underPaper: at(220, scannedPaperY(line)),
        // Past the end of the band, still on the scan: the same black and the
        // same white with no band over them, so the two above are compared with
        // what the page looks like untouched rather than with a number typed here.
        clearInk: at(72 + SCAN_MEASURE - 30, scannedInkY(line)),
        clearPaper: at(72 + SCAN_MEASURE - 30, scannedPaperY(line))
      };
      const scanned = await page.evaluate(`async (png, samples) => {
        const { api, settle } = window.__recall;
        const img = new Image();
        await new Promise((resolve) => { img.onload = resolve; img.onerror = resolve; img.src = "data:image/png;base64," + png; });
        const c = document.createElement("canvas");
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        const ctx = c.getContext("2d");
        ctx.drawImage(img, 0, 0);
        const dpr = img.naturalWidth / window.innerWidth;
        const read = ([x, y]) => {
          const d = ctx.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data;
          return [d[0], d[1], d[2]];
        };
        const pixels = Object.fromEntries(Object.entries(samples).map(([k, v]) => [k, read(v)]));
        const marks = api.state.meta?.pdfHighlights || [];
        const band = marks.find((m) => m.kind === "ink") || null;
        const { decodeInkStrokes } = await import("/src/format/ink-strokes.js?v=__BUILD__");
        const strokes = band ? decodeInkStrokes(band.ink?.s || []) : [];
        const ink = await import("/src/documents/pdf-ink.js?v=__BUILD__");
        const result = {
          pixels,
          marks: marks.length,
          tokens: strokes.map((st) => st.c),
          colour: band?.color || "",
          page: band?.page,
          isHighlight: band ? ink.inkMarkIsHighlight(band.id) : false
        };
        // Put back: the band taken off, the pen as it was. The deck itself is
        // left in the library, with nothing on it.
        ink.undoInk();
        ink.setInkHighlighter({ width: 14 });
        ink.setInkTool("pen");
        await settle(300);
        result.after = (api.state.meta?.pdfHighlights || []).length;
        return result;
      }`, shot.data, samples);

      const lum = (px) => (px ? Math.round((px[0] + px[1] + px[2]) / 3) : -1);
      const { underInk, underPaper, clearInk, clearPaper } = scanned.pixels;
      check("a scanned page has no words to select — the case the highlighter is for",
        opened.words === 0, `${opened.words} text-layer span(s) on an image-only page`);
      check("...and a highlighter swept along one of its lines files a highlight on it",
        scanned.marks === opened.before + 1 && scanned.page === 1 && scanned.isHighlight,
        `${scanned.marks - opened.before} new mark(s) on page ${scanned.page}, highlight=${scanned.isHighlight}`);
      check("...in the highlighter's own colour word, straightened, filed yellow",
        scanned.tokens.length === 1 && /^hyellowq35$/.test(scanned.tokens[0]) && scanned.colour === "yellow",
        `tokens ${scanned.tokens.join(", ") || "none"}, filed ${scanned.colour}`);
      check("...that leaves the scanned words under it as black as they were",
        lum(clearInk) < 40 && lum(underInk) < 25,
        `black under the band ${JSON.stringify(underInk)} (lum ${lum(underInk)}), untouched ${JSON.stringify(clearInk)} — a band painted over the top would grey it`);
      check("...while the paper round them takes the band's colour",
        lum(clearPaper) > 235 && underPaper[0] > 200 && underPaper[2] < underPaper[0] - 40,
        `paper under the band ${JSON.stringify(underPaper)}, untouched ${JSON.stringify(clearPaper)}`);
      check("...and an undo takes the band back off", scanned.after === opened.before,
        `${scanned.after} mark(s) after undo, ${opened.before} before`);

      // ▣ on the same scan: there are no words to start on, so a drag that
      // starts on a scanned line — black, and to the eye exactly a line of
      // text — draws a box and makes a region, never a text highlight.
      const scanBox = await page.evaluate(`async ({ inkY, left, width }) => {
        const { api, settle } = window.__recall;
        const canvas = document.querySelector('.pdf-page[data-page-number="1"] .pdf-canvas');
        const b = canvas.getBoundingClientRect();
        const scale = b.width / ${PAGE_WIDTH};
        const y = b.top + ((${PAGE_HEIGHT} - inkY) * scale);
        const from = { x: b.left + ((left + 20) * scale), y };
        const to = { x: b.left + ((left + width - 40) * scale), y: y + (40 * scale) };
        const view = document.getElementById("documentView");
        const send = (type, p) => view.dispatchEvent(new PointerEvent(type, {
          bubbles: true, cancelable: true, pointerId: 7, isPrimary: true, button: 0, pointerType: "mouse", clientX: p.x, clientY: p.y
        }));
        const smart = await import("/src/documents/pdf-smart-highlight.js?v=__BUILD__");
        const ink = await import("/src/documents/pdf-ink.js?v=__BUILD__");
        const menu = await import("/src/notes/mark-menu.js?v=__BUILD__");
        const marks = () => api.state.meta?.pdfHighlights || [];
        const before = marks().length;
        api.setRegionSelect(true);
        send("pointerdown", from);
        send("pointermove", { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 });
        send("pointermove", to);
        send("pointerup", to);
        await settle(150);
        menu.closeMarkMenu();
        const made = marks().slice(before);
        ink.undoInk();
        await settle(100);
        const afterUndo = marks().length - before;
        api.setRegionSelect(false);
        return { hasText: smart.smartHlPageHasText(1), kinds: made.map((r) => r.kind), afterUndo };
      }`, { inkY: scannedInkY(line), left: 72, width: SCAN_MEASURE });
      check("...and ▣ dragged across a scanned line makes a region, never a text highlight",
        scanBox.hasText === false && scanBox.kinds.length === 1 && scanBox.kinds[0] === "area",
        `page has text=${scanBox.hasText}, made ${JSON.stringify(scanBox.kinds)}`);
      check("...which the pen's undo takes back off", scanBox.afterUndo === 0, `${scanBox.afterUndo} mark(s) left after undo`);
    }
  }

  // ── 13½. Reading costs nothing it does not have to ───────────────────────
  //
  // The reading position used to arm the 400ms whole-deck save on every scroll
  // stop: on an annotated paper, a long task each time the reader paused, and an
  // upload at the next sync. It arms a LAZY save now — the same timer every
  // flush knows about, which a real edit shortens again.
  {
    const lazy = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      await api.openDocumentView({ force: true });
      await api.whenDocumentPageReady(1);
      await api.flushPendingDeckAutosave();
      const view = document.getElementById("documentView");
      const states = [];
      for (const top of [400, 900, 1400]) {
        view.scrollTop = top;
        view.dispatchEvent(new Event("scroll"));
        await settle(700);
        states.push(api.deckAutosaveState());
      }
      // A real edit while the lazy one waits takes the short timer back.
      api.scheduleDeckAutosave();
      const afterEdit = api.deckAutosaveState();
      await api.flushPendingDeckAutosave();
      const flushed = api.deckAutosaveState();
      return { states, afterEdit, flushed };
    }`);
    check("three scroll stops leave the deck save waiting, lazily, instead of saving after each",
      lazy.states.every((s) => s.armed && s.lazy), JSON.stringify(lazy.states));
    check("...a real edit takes the short save back, and a navigation flush writes it out",
      lazy.afterEdit.armed && !lazy.afterEdit.lazy && !lazy.flushed.armed,
      JSON.stringify({ afterEdit: lazy.afterEdit, flushed: lazy.flushed }));
  }

  // ── 14a. Pages kept as pictures ───────────────────────────────────────────
  //
  // Nine rounds of work made a page faster to DRAW, and the phone still drew
  // every nearby page on every zoom, every page on screen on a zoom out, and
  // the whole paper again on every open. A page is now drawn once, kept as a
  // picture on the device (src/documents/pdf-pictures.js) and shown as an
  // <img>; what is asserted here is that the drawing really does not happen
  // again: not on a zoom out, not on a zoom within what the picture can carry,
  // not on a reopen — which does not even open the renderer's copy of the
  // paper — and not on a dark page toggle, which is a compose.
  {
    const kept = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      const spread = (img) => {
        const probe = document.createElement("canvas");
        probe.width = 24; probe.height = 32;
        const ctx = probe.getContext("2d");
        ctx.drawImage(img, 0, 0, img.naturalWidth, img.naturalHeight, 0, 0, 24, 32);
        const data = ctx.getImageData(0, 0, 24, 32).data;
        let lo = 255, hi = 0;
        for (let i = 0; i < data.length; i += 4) {
          const y = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
          if (y < lo) lo = y;
          if (y > hi) hi = y;
        }
        return Math.round(hi - lo);
      };
      const view = document.getElementById("documentView");
      const onScreen = () => {
        const box = view.getBoundingClientRect();
        return Array.from(view.querySelectorAll(".pdf-page")).filter((p) => {
          const r = p.getBoundingClientRect();
          return r.bottom > box.top && r.top < box.bottom;
        });
      };
      const counts = () => api.documentPictureCounts();
      const pictures = await import("/src/documents/pdf-pictures.js?v=__BUILD__");
      api.applyPdfInvert(false, { remember: false });
      // A paper with pages to keep ahead of the reader: the last section left
      // a one-page scan open.
      for (const entry of api.readLocalDeckIndex()) {
        await api.loadDeckFromLibrary(entry.id);
        await settle(200);
        api.closeMyDecksPanel?.();
        api.setViewMode("document");
        await api.openDocumentView({ force: true });
        await settle(300);
        if (api.currentPdfPageCount() >= 3) break;
      }
      // From nothing kept, so what follows is drawn by this section.
      await pictures.clearAllPdfPictures();
      await api.openDocumentView({ force: true });
      api.fitDocumentToWidth();
      api.scrollToDocumentPage(1, 0, { smooth: false });
      await api.whenDocumentPageReady(1);
      await settle(500);
      const out = {};
      const pageEl = document.querySelector('.pdf-page[data-page-number="1"]');
      const img = pageEl?.querySelector("img.pdf-picture");
      out.shown = {
        active: counts().active,
        img: Boolean(img),
        fills: Boolean(img) && Math.abs(img.getBoundingClientRect().width - pageEl.getBoundingClientRect().width) <= 1
          && Math.abs(img.getBoundingClientRect().height - pageEl.getBoundingClientRect().height) <= 1,
        spread: img ? spread(img) : 0,
        noCanvas: !pageEl?.querySelector("canvas.pdf-canvas")
      };
      // A relayout at the scale the page already has (a tab switch, a sync's
      // in-place reload) leaves a picture page exactly as it is: the same
      // picture and the same layers, not rebuilt.
      await api.whenDocumentPageReady(1);
      await settle(300);
      const layersBefore = Array.from(pageEl.querySelectorAll(".pdf-text-layer, .pdf-mark-layer"));
      api.relayoutDocument({ refit: true });
      await settle(400);
      const layersAfter = Array.from(pageEl.querySelectorAll(".pdf-text-layer, .pdf-mark-layer"));
      out.sameScale = {
        layers: layersBefore.length,
        kept: layersBefore.length > 0 && layersBefore.every((layer) => layer.isConnected) && layersAfter.length === layersBefore.length,
        picture: pageEl.querySelector("img.pdf-picture") === img
      };
      // Left still, the pages within PDF_PRERENDER_RADIUS of the reader are
      // drawn ahead and kept — and no more than those: drawing ahead is work
      // the worker cannot drop when the reader moves.
      let aheadBefore = counts().ahead;
      let aheadDone = false;
      const near = Math.min(api.currentPdfPageCount(), 1 + api.PDF_PRERENDER_RADIUS);
      for (let i = 0; i < 400 && !aheadDone; i += 1) {
        await settle(50);
        const have = pictures.pagesWithPictures(counts().sha, "light", 1);
        aheadDone = Array.from({ length: near }, (_, k) => k + 1).every((p) => have.has(p));
      }
      out.ahead = { done: aheadDone, ahead: counts().ahead - aheadBefore, pages: api.currentPdfPageCount(), near };
      // Nothing is drawn ahead while the worker has a job out — a cancelled
      // one included, until it answers: an encode cannot be stopped halfway.
      const worker = await import("/src/documents/pdf-render-worker.js?v=__BUILD__");
      const keptOne = pictures.storedPicture({ sha: counts().sha, page: 1, paper: "light", minWidth: 1 });
      const source = keptOne ? await pictures.getPictureBlob(keptOne.key) : null;
      out.busy = { skipped: !source };
      if (source) {
        const idle = worker.pageRendererBusy();
        const job = worker.composePagePicture({ source, bakeDarkPage: true });
        job.promise.catch(() => {});
        const during = { busy: worker.pageRendererBusy(), blockedBy: api.prerenderBlockedBy() };
        job.cancel();
        const afterCancel = worker.pageRendererBusy();
        let settled = afterCancel;
        for (let i = 0; i < 200 && settled > idle; i += 1) {
          await settle(30);
          settled = worker.pageRendererBusy();
        }
        out.busy = { idle, during, afterCancel, settled };
      }
      // Out: as far as it goes. Nothing drawn for a page that is kept, and
      // every page on screen a picture.
      let before = counts();
      const keptBeforeOut = pictures.pagesWithPictures(counts().sha, "light", 1);
      api.setDocumentScale(0.01);
      await settle(2500);
      const outPages = onScreen();
      out.zoomOut = {
        drawn: counts().drawn - before.drawn,
        onScreen: outPages.length,
        notKept: outPages.filter((p) => !keptBeforeOut.has(Number(p.dataset.pageNumber))).length,
        pictures: outPages.filter((p) => p.querySelector("img.pdf-picture")).length
      };
      // In, a little: within what the fit-width picture carries.
      api.fitDocumentToWidth();
      await settle(1200);
      before = counts();
      api.setDocumentScale(api.fitWidthScale() * 1.05);
      await settle(1500);
      // The newest zoom in App Info's "recent", which this one should be —
      // ended by the page in view, kept, not by whichever page drew next.
      const zoomLine = api.pdfTimingReport().split("\\n").find((line) => /^\\s+zoom: \\d+ms \\(to /.test(line)) || "";
      out.smallZoom = { drawn: counts().drawn - before.drawn, zoomLine, zoomMs: Number((zoomLine.match(/zoom: (\\d+)ms/) || [])[1]) };
      api.fitDocumentToWidth();
      await settle(1200);
      // A reopen: every page kept, so nothing drawn and no second copy opened.
      before = counts();
      await api.openDocumentView({ force: true });
      api.scrollToDocumentPage(1, 0, { smooth: false });
      await api.whenDocumentPageReady(1);
      await settle(600);
      out.reopen = { drawn: counts().drawn - before.drawn, kept: counts().kept - before.kept, renderCopyOpened: counts().renderCopyOpened, by: counts().renderCopyOpenedBy };
      // A region's picture of the open paper: cut out of the kept page, with
      // no pdf.js document opened and the renderer's copy still unopened.
      const pdfjs = window.pdfjsLib;
      const realGetDocument = pdfjs.getDocument;
      let documentsOpened = 0;
      pdfjs.getDocument = function (...args) { documentsOpened += 1; return realGetDocument.apply(this, args); };
      out.region = { skipped: true };
      if (api.openDocumentSlot() === "doc") {
        const pdfId = api.openDocumentPdfId();
        const record = { id: "hn-checkkept", kind: "area", color: "yellow", page: 1, at: Date.now(),
          quads: [{ page: 1, rect: [72, 400, 400, 700] }] };
        if (pdfId && pdfId !== "primary") record.pdfId = pdfId;
        const embed = await import("/src/documents/pdf-region-embed.js?v=__BUILD__");
        const keptBefore = embed.regionPictureCounts().kept;
        const url = await api.renderRegionImage(record, { width: 180 });
        out.region = { jpeg: String(url || "").startsWith("data:image/jpeg"), documentsOpened, fromKept: embed.regionPictureCounts().kept - keptBefore };
      }
      pdfjs.getDocument = realGetDocument;
      // Dark page: the other paper, composed from the kept picture.
      before = counts();
      api.applyPdfInvert(true, { remember: false });
      let dark = false;
      for (let i = 0; i < 100 && !dark; i += 1) {
        await settle(50);
        dark = Boolean(document.querySelector('.pdf-page[data-page-number="1"] img.pdf-picture.is-dark-pixels'));
      }
      out.dark = { dark, drawn: counts().drawn - before.drawn, composed: counts().composed - before.composed };
      // ...and the rest of the paper is NOT made ahead for dark page: a page
      // kept on the light paper is one compose away when it is shown on the
      // dark one, and composing it ahead was work the worker could not drop
      // when the reader moved (the second phone report: p90 3.2s a compose).
      aheadBefore = counts().ahead;
      await settle(api.PDF_PRERENDER_IDLE_MS + 1500);
      out.aheadDark = { ahead: counts().ahead - aheadBefore, drawn: counts().drawn - before.drawn };
      api.applyPdfInvert(false, { remember: false });
      await settle(800);
      out.report = /pages shown as: kept pictures/.test(api.pdfTimingReport());
      return out;
    }`);
    check("a page is shown as a kept picture: an <img> filling the page box, with the page on it",
      kept.shown.active && kept.shown.img && kept.shown.fills && kept.shown.spread >= 40 && kept.shown.noCanvas,
      JSON.stringify(kept.shown));
    check("a relayout at the same scale keeps a picture page's picture and layers as they are",
      kept.sameScale.kept && kept.sameScale.picture, JSON.stringify(kept.sameScale));
    check("zooming all the way out draws only pages not kept yet, and every page on screen is a picture",
      kept.zoomOut.drawn <= kept.zoomOut.notKept && kept.zoomOut.onScreen > 0 && kept.zoomOut.pictures === kept.zoomOut.onScreen,
      JSON.stringify(kept.zoomOut));
    check("a zoom within what the picture carries draws nothing", kept.smallZoom.drawn === 0, JSON.stringify(kept.smallZoom));
    check("...and its time in App Info ends when the page in view is shown, not when some page next draws",
      /picture, kept/.test(kept.smallZoom.zoomLine) && kept.smallZoom.zoomMs < 1000, JSON.stringify(kept.smallZoom));
    // In, past what the picture carries: on a 3x phone, where the budget
    // leaves room above fit width (on this 1x desktop window the fit-width
    // picture is already as wide as a page may be, and the detail tile does
    // the rest — correctly drawing nothing).
    await page.call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    const bigZoom = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      const counts = () => api.documentPictureCounts();
      await settle(800);
      api.fitDocumentToWidth();
      api.scrollToDocumentPage(1, 0, { smooth: false });
      await api.whenDocumentPageReady(1);
      await settle(1200);
      const fitPicture = api.pdfPageElement(api.currentDocumentPage())?.querySelector("img.pdf-picture");
      const fitWidth = fitPicture ? fitPicture.naturalWidth : 0;
      const before = counts();
      // 1.4x: past what the fit-width picture carries, short of the budget
      // (past it, the detail tile does the sharpening and a softer picture
      // under it is kept on purpose — PDF_PICTURE_UNDER_TILE).
      api.setDocumentScale(api.fitWidthScale() * 1.4);
      let sharp = false;
      let width = 0;
      for (let i = 0; i < 160 && !sharp; i += 1) {
        await settle(50);
        const pic = api.pdfPageElement(api.currentDocumentPage())?.querySelector("img.pdf-picture");
        width = pic ? pic.naturalWidth : 0;
        sharp = width > fitWidth * 1.1;
      }
      const out = { drawn: counts().drawn - before.drawn, kept: counts().kept - before.kept, sharp, fitWidth, width };
      api.fitDocumentToWidth();
      await settle(600);
      return out;
    }`);
    await page.call("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.evaluate(`async () => { await window.__recall.settle(800); }`);
    check("a zoom past it swaps in a wider picture for the page in view, drawing at most the pages on screen",
      bigZoom.sharp && bigZoom.drawn + bigZoom.kept >= 1 && bigZoom.drawn <= 3, JSON.stringify(bigZoom));
    // (The renderer's copy of the paper may still be opened here: on this
    // headless window the per-page budget is under fit width, so the detail
    // tile — which pdf.js draws — is wanted even at fit. renderCopyOpenedBy
    // says who opened it.)
    check("reopening the paper draws nothing",
      kept.reopen.drawn === 0 && kept.reopen.kept >= 1, JSON.stringify(kept.reopen));
    check("a region's picture of the open paper is cut out of its kept page, opening no copy of the paper",
      kept.region.skipped === true || (kept.region.jpeg && kept.region.documentsOpened === 0 && kept.region.fromKept === 1),
      JSON.stringify(kept.region));
    check("dark page is the kept picture composed, not the page drawn again",
      kept.dark.dark && kept.dark.drawn === 0 && kept.dark.composed >= 1, JSON.stringify(kept.dark));
    check("left still, the pages within two of the reader are drawn ahead and kept, and no more",
      kept.ahead.done && kept.ahead.pages >= 3 && kept.ahead.ahead >= 1 && kept.ahead.ahead <= kept.ahead.near, JSON.stringify(kept.ahead));
    check("nothing is drawn ahead while the worker has a job out, a cancelled one included until it answers",
      !kept.busy.skipped && kept.busy.during.busy === kept.busy.idle + 1 && kept.busy.during.blockedBy === "worker busy"
        && kept.busy.afterCancel === kept.busy.idle + 1 && kept.busy.settled <= kept.busy.idle,
      JSON.stringify(kept.busy));
    check("...and for dark page nothing is composed or drawn ahead: a page is made on the other paper when it is shown",
      kept.aheadDark.ahead === 0 && kept.aheadDark.drawn === 0, JSON.stringify(kept.aheadDark));
    check("...and App Info says pages are kept pictures", kept.report === true);

    const store = await page.evaluate(`async () => {
      const pictures = await import("/src/documents/pdf-pictures.js?v=__BUILD__");
      const sha = "check-" + Date.now();
      const blob = new Blob([new Uint8Array(5000)], { type: "image/jpeg" });
      await pictures.loadPaperPictures(sha);
      const meta = { sha, page: 1, width: 300, height: 400, paper: "light", kind: "plain", stamp: "" };
      const key = await pictures.putPicture(meta, blob);
      const back = await pictures.getPictureBlob(key);
      const found = pictures.storedPicture({ sha, page: 1, paper: "light", minWidth: 280 });
      const tooNarrow = pictures.storedPicture({ sha, page: 1, paper: "light", minWidth: 301 });
      const url = pictures.holdPictureUrl(key, back);
      const again = pictures.holdPictureUrl(key, back);
      pictures.releasePictureUrl(key);
      const stillHeld = pictures.heldPictureCount();
      pictures.releasePictureUrl(key);
      return {
        roundTrip: Boolean(back) && back.size === 5000,
        found: found?.key === key,
        tooNarrow: tooNarrow === null,
        sharedUrl: url === again,
        released: pictures.heldPictureCount() === stillHeld - 1
      };
    }`);
    check("a kept picture comes back from the store, found by the width it can carry",
      store.roundTrip && store.found && store.tooNarrow, JSON.stringify(store));
    check("...and its blob URL is shared and revoked only when the last holder lets go",
      store.sharedUrl && store.released, JSON.stringify(store));

    // App Info's reader test: the same scroll and zooms every run, reported.
    const readerTest = await page.evaluate(`async () => {
      const { api } = window.__recall;
      const text = await api.runPdfReaderTest();
      return { text, inReport: api.pdfTimingReport().includes("reader test (") };
    }`);
    const testLines = String(readerTest.text || "").split("\n");
    check("App Info's reader test scrolls and zooms the open paper and reports each step",
      /pages as kept pictures/.test(readerTest.text) && testLines.filter((l) => /frames · p50/.test(l)).length === 5
        && /sharp after/.test(readerTest.text) && readerTest.inReport,
      testLines.slice(0, 3).join(" | "));

    // Diagnostics off (the default for a reader): nothing timed, nothing
    // observed, and what had been recorded is forgotten — and back on, timed
    // again.
    const diag = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      api.setPdfDiagnostics(false);
      const offReport = api.pdfTimingReport();
      api.setDocumentScale(api.fitWidthScale() * 1.2);
      await settle(1200);
      api.fitDocumentToWidth();
      await settle(1200);
      const afterZoomOff = api.pdfTimingReport();
      const stored = localStorage.getItem(api.PDF_DIAGNOSTICS_KEY);
      api.setPdfDiagnostics(true);
      api.setDocumentScale(api.fitWidthScale() * 1.2);
      await settle(1200);
      const onReport = api.pdfTimingReport();
      api.fitDocumentToWidth();
      await settle(800);
      return {
        off: /diagnostics: off/.test(offReport) && !/recent:/.test(offReport) && !/zoom: \\d+ms/.test(offReport),
        stillOff: !/zoom: \\d+ms/.test(afterZoomOff),
        stored,
        on: /zoom: \\d+ms/.test(onReport) && !/diagnostics: off/.test(onReport),
        storedOn: localStorage.getItem(api.PDF_DIAGNOSTICS_KEY)
      };
    }`);
    check("diagnostics off: nothing is timed and what was recorded is forgotten; on again, a zoom is timed",
      diag.off && diag.stillOff && diag.stored === null && diag.on && diag.storedOn === "1", JSON.stringify(diag));

    // App Info's "Find what's slow": the same scroll with one part of the page
    // hidden at a time, each reported, and the page left as it was. Short
    // passes here; on the phone each is two seconds each way.
    const probe = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      const prerenderBefore = api.prerenderBlockedBy();
      const running = api.runPdfSlowProbe({ passMs: 250 });
      await settle(50);
      const during = api.prerenderBlockedBy();
      const text = await running;
      return {
        text,
        during,
        prerenderBefore,
        inReport: api.pdfTimingReport().includes("find what's slow ("),
        left: Array.from(document.getElementById("documentStage").classList).filter((c) => c.startsWith("pdf-probe-")),
        after: api.prerenderBlockedBy()
      };
    }`);
    const probeLines = String(probe.text || "").split("\n");
    check("App Info's Find what's slow scrolls the paper once for each of its nine parts and reports each, with the GPU",
      probeLines.filter((l) => /frames · p50/.test(l) && !/standing still/.test(l)).length === 9
        && /standing still/.test(probe.text) && /GPU: /.test(probe.text) && probe.inReport,
      probeLines.slice(0, 4).join(" | "));
    check("...nothing is drawn ahead while it runs, and the page is left as it was",
      probe.during === "finding what's slow" && probe.left.length === 0 && probe.after !== "finding what's slow",
      JSON.stringify({ during: probe.during, left: probe.left, after: probe.after }));
  }

  // ── 14b. The reader's marks, baked into the page's picture ────────────────
  //
  // On a heavily annotated page the compositor used to blend a mark layer of
  // divs over the paper and composite the ink's GPU canvases, one inside a
  // blended layer, every frame of a scroll. The highlights and the ink are
  // baked into the kept picture now, and the live marks paint nothing while it
  // matches them — until the marks change or a pen goes down, when the page is
  // the plain picture with live marks again, and is baked again once still.
  //
  // On a 3x phone: on this 1x desktop window the per-page budget is under fit
  // width, so a detail tile covers every page at fit — and a page under a tile
  // is shown unbaked, on purpose (its marks have to be over the tile too).
  {
    await page.call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await page.evaluate(`async () => { await window.__recall.settle(800); window.__recall.api.fitDocumentToWidth(); await window.__recall.settle(800); }`);
    const baked = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      const edit = await import("/src/format/highlight-edit.js?v=__BUILD__");
      const highlights = await import("/src/documents/pdf-highlights.js?v=__BUILD__");
      const counts = () => api.documentPictureCounts();
      const record = highlights.documentHighlightsInReadingOrder().find((r) => r.kind !== "area" && r.kind !== "ink"
        && (r.quads || []).some((q) => Number(q.page) === Number(r.page)));
      if (!record) return { skipped: true };
      const pageNumber = Number(record.page);
      api.scrollToDocumentPage(pageNumber, 0, { smooth: false });
      await api.whenDocumentPageReady(pageNumber);
      const pageEl = document.querySelector('.pdf-page[data-page-number="' + pageNumber + '"]');
      const until = async (test, limit = 6000) => {
        const t0 = performance.now();
        while (!test()) {
          if (performance.now() - t0 > limit) return false;
          await settle(40);
        }
        return true;
      };
      const isBaked = () => pageEl.classList.contains("is-baked");
      const out = {};
      // The pen's rail is left armed by the ink sections above, and an armed
      // pen is exactly when the live ink must show: put it down first.
      const ink = await import("/src/documents/pdf-ink.js?v=__BUILD__");
      ink.setInkArmed(false);
      out.bakedAtRest = await until(isBaked);
      out.state = api.documentPageBakeState(pageNumber);
      // The highlight's own pixels, in the picture: its colour, not the paper's.
      const quad = record.quads.find((q) => Number(q.page) === pageNumber);
      const sample = (dy = 0) => {
        const img = pageEl.querySelector("img.pdf-picture");
        const viewport = api.pdfPageViewport(pageNumber);
        if (!img || !viewport) return null;
        const [x0, y0, x1, y1] = viewport.convertToViewportRectangle(quad.rect.map(Number));
        const k = img.naturalWidth / pageEl.getBoundingClientRect().width;
        const x = ((Math.min(x0, x1) + Math.max(x0, x1)) / 2) * k;
        const y = (Math.min(y0, y1) + dy) * k + 2;
        const c = document.createElement("canvas");
        c.width = 1; c.height = 1;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(img, x, y, 1, 1, 0, 0, 1, 1);
        return Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3));
      };
      const mark = pageEl.querySelector(".pdf-mark-layer:not(.is-area) .pdf-mark");
      const markLayer = pageEl.querySelector(".pdf-mark-layer:not(.is-area)");
      out.atRest = {
        markPaints: mark ? getComputedStyle(mark).backgroundColor : "no mark",
        layerBlend: markLayer ? getComputedStyle(markLayer).mixBlendMode : "no layer",
        inkShown: Array.from(pageEl.querySelectorAll(".pdf-ink-layer, .pdf-ink-hl-layer")).filter((l) => getComputedStyle(l).display !== "none").length,
        tint: sample(),
        paper: sample(-12)
      };
      // A recolour: the live marks are back at once, and the page is baked
      // again — composed, not drawn — once it is still. Counted from a renderer
      // with nothing out: the switch to a phone's width above still has pages
      // to draw at the new size on a slow machine, and one of those landing in
      // the window read as the recolour having drawn a page (seen on the CI
      // runner, drawn 1, on the run after one that drew 0).
      await until(() => { const c = counts(); return !c.workerJobs && !c.aheadBusy; });
      const before = counts();
      const next = record.color === "green" ? "pink" : "green";
      api.state.meta.pdfHighlights = api.state.meta.pdfHighlights.map((r) => (r.id === record.id ? { ...r, color: next, at: Date.now() } : r));
      highlights.repaintDocumentHighlights();
      edit.notifyHighlightsChanged();
      out.liveAtOnce = !isBaked();
      out.rebaked = await until(isBaked);
      out.recoloured = { composed: counts().composed - before.composed, drawn: counts().drawn - before.drawn, tint: sample() };
      // A pen on the page: live ink at once, baked again once it rests.
      api.documentInkPageActive(pageNumber);
      out.penLive = !isBaked();
      out.penRebaked = await until(isBaked, api.PDF_INK_REST_MS + 6000);
      // Put the colour back.
      api.state.meta.pdfHighlights = api.state.meta.pdfHighlights.map((r) => (r.id === record.id ? { ...r, color: record.color } : r));
      highlights.repaintDocumentHighlights();
      edit.notifyHighlightsChanged();
      await until(isBaked);
      return out;
    }`);
    await page.call("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.evaluate(`async () => { await window.__recall.settle(800); }`);
    if (baked.skipped) {
      notes.push("14b skipped: no text highlight on the open paper");
    } else {
      const differs = (a, b) => Boolean(a && b) && Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) > 30;
      check("at rest, a highlighted page shows its marks baked into the picture",
        baked.bakedAtRest && differs(baked.atRest.tint, baked.atRest.paper), JSON.stringify({ ...baked.atRest, state: baked.state }));
      check("...while its live marks paint nothing, nothing blends, and its ink layers are not composited",
        /rgba\(0, 0, 0, 0\)|transparent/.test(baked.atRest.markPaints) && baked.atRest.layerBlend === "normal" && baked.atRest.inkShown === 0,
        JSON.stringify(baked.atRest));
      check("recolouring a highlight puts the live marks back at once, then bakes the page again without drawing it",
        baked.liveAtOnce && baked.rebaked && baked.recoloured.composed >= 1 && baked.recoloured.drawn === 0
          && differs(baked.recoloured.tint, baked.atRest.tint),
        JSON.stringify({ liveAtOnce: baked.liveAtOnce, rebaked: baked.rebaked, ...baked.recoloured }));
      check("a pen going down on the page shows its live ink at once, and the page is baked again once it rests",
        baked.penLive && baked.penRebaked, JSON.stringify({ penLive: baked.penLive, penRebaked: baked.penRebaked }));
    }
  }

  // ── 14. Pages drawn in a worker, and drawn here when that fails ───────────
  //
  // On the phone, drawing a page of a paper full of figures cost the main
  // thread 0.6–7s however the canvas was set up, and the reader's scroll waited
  // for all of it. Pages are drawn in the page renderer's worker now
  // (src/documents/pdf-render-worker.js) and shown as finished bitmaps — every
  // check above ran that way. Asserted here: that it really is the worker
  // drawing (a bitmaprenderer canvas, not a 2D one), with a real page on it;
  // and that when the worker fails, pages are drawn on the main thread for the
  // rest of the session, still with a page on them, and App Info says which.
  // Last in the file, because the failure is for the rest of the session.
  const spreadOf = `(c) => {
    const probe = document.createElement("canvas");
    probe.width = 24; probe.height = 32;
    const ctx = probe.getContext("2d");
    ctx.drawImage(c, 0, 0, c.width, c.height, 0, 0, 24, 32);
    const data = ctx.getImageData(0, 0, 24, 32).data;
    let lo = 255, hi = 0;
    for (let i = 0; i < data.length; i += 4) {
      const y = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      if (y < lo) lo = y;
      if (y > hi) hi = y;
    }
    return Math.round(hi - lo);
  }`;
  // On the canvas path: this section is about how a page CANVAS is drawn and
  // shown, and pages kept as pictures were checked in 14a above.
  const renderer = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    const spread = ${spreadOf};
    localStorage.setItem("recall:pdfPictures", "0");
    await api.openDocumentView({ force: true });
    api.scrollToDocumentPage(1, 0, { smooth: false });
    await api.whenDocumentPageReady(1);
    await settle(300);
    const canvasNow = () => document.querySelector('.pdf-page[data-page-number="1"] canvas.pdf-canvas:not(.is-stale)');
    const shown = canvasNow();
    // ── A region's picture, from the worker, without another pdf.js copy ──
    const pdfjs = window.pdfjsLib;
    const realGetDocument = pdfjs.getDocument;
    let documentsOpened = 0;
    pdfjs.getDocument = function (...args) { documentsOpened += 1; return realGetDocument.apply(this, args); };
    let picture = { skipped: true };
    if (api.openDocumentSlot() === "doc") {
      const pdfId = api.openDocumentPdfId();
      const record = { id: "hn-checkpicture", kind: "area", color: "yellow", page: 1, at: Date.now(),
        quads: [{ page: 1, rect: [72, 500, 300, 700] }] };
      if (pdfId && pdfId !== "primary") record.pdfId = pdfId;
      const url = await api.renderRegionImage(record, { width: 200 });
      picture = { jpeg: String(url || "").startsWith("data:image/jpeg"), documentsOpened };
    }
    pdfjs.getDocument = realGetDocument;
    // ── ...and the folds, which carry no filter of their own any more ─────
    const fold = document.querySelector(".pdf-note-badge");
    const foldFilter = fold ? getComputedStyle(fold, "::after").filter : "none";
    const inWorker = {
      active: api.pageRendererActive(),
      software: Boolean(shown) && shown.getContext("2d")?.getContextAttributes?.().willReadFrequently === true,
      spread: shown ? spread(shown) : 0,
      says: /pages drawn: in a background thread/.test(api.pdfTimingReport())
    };
    api.pageRendererFailed("forced by the check");
    await api.openDocumentView({ force: true });
    api.scrollToDocumentPage(1, 0, { smooth: false });
    await api.whenDocumentPageReady(1);
    await settle(300);
    const drawnHere = canvasNow();
    const onMain = {
      twoD: Boolean(drawnHere?.getContext("2d")),
      spread: drawnHere ? spread(drawnHere) : 0,
      says: /pages drawn: on the main thread \\(forced by the check\\)/.test(api.pdfTimingReport()),
      restarts: await api.startPageRenderer()
    };
    return { inWorker, onMain, picture, foldFilter };
  }`);
  check("pages are drawn in the page renderer's worker and shown on an unaccelerated canvas",
    renderer.inWorker.active === true && renderer.inWorker.software === true && renderer.inWorker.spread >= 40,
    JSON.stringify(renderer.inWorker));
  check("a region's picture of the open paper comes from the worker, opening no other copy of it",
    renderer.picture.skipped === true || (renderer.picture.jpeg === true && renderer.picture.documentsOpened === 0),
    JSON.stringify(renderer.picture));
  check("a note's fold carries no filter of its own", renderer.foldFilter === "none", `filter: ${renderer.foldFilter}`);
  check("...and App Info says so", renderer.inWorker.says === true);
  check("when the worker fails, pages are drawn on the main thread instead, with a page on them",
    renderer.onMain.twoD === true && renderer.onMain.spread >= 40, JSON.stringify(renderer.onMain));
  check("...App Info says which and why, and the worker is not started again this session",
    renderer.onMain.says === true && renderer.onMain.restarts === false);

  if (SHOT) {
    if (SHOT_PAGES) await emulatePhone(page, { width: 390, height: 780 });
    // The Document surface itself, not whatever the last assertion happened to
    // leave on screen — the run ends inside the un-annotated-import case, which
    // finishes with My Decks open over the whole window.
    await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      api.closeMyDecksPanel();
      await settle(100);
      // The deck with HIGHLIGHTS on it, not simply the first one in the index:
      // the run also imports a slide deck and an un-annotated paper, and a shot
      // of a document with nothing marked on it shows none of what this feature
      // is. Falls back to the first deck if somehow none has any.
      const index = api.readLocalDeckIndex();
      let picked = null;
      for (const entry of index) {
        await api.loadDeckFromLibrary(entry.id);
        await settle(200);
        if ((api.state.meta && api.state.meta.pdfHighlights || []).length) { picked = entry.id; break; }
      }
      if (!picked) await api.loadDeckFromLibrary(index[0].id);
      await settle(300);
      api.closeMyDecksPanel();
      api.setViewMode("document");
      await api.openDocumentView({ force: true });
      await api.whenDocumentPageReady(1);
      await settle(400);
      // The import's own toast sits over the control row this shot exists to
      // show — it is the check's doing, not the app's.
      document.querySelectorAll(".toast, #toastHost > *").forEach((n) => n.remove());
      // ...and, with --shot-menu, the export menu open over it: it is new UI
      // built per view, and a shot of the row alone cannot show whether its rows
      // are the RIGHT ones for the view under them.
      if (SHOT_MENU) {
        api.paintViewExportMenu();
        document.getElementById("viewExportBtn").click();
        await settle(120);
      }
      if (SHOT_PAGES) {
        api.setPdfPageNotesFlag(false);
        api.togglePdfPageNotes();
        await api.whenDocumentPageReady(2);
        await settle(300);
        api.scrollToDocumentPage(2, 0, { smooth: false });
        await settle(500);
      }
      if (SHOT_NOTES) {
        api.openHighlightSplit("document");
        await settle(600);
      }
      if (SHOT_TOC) {
        // Only if it is not already open. The stages above open this drawer
        // several times over now, and a bare click on a toggle that is already
        // on is a click that turns it off — which is a screenshot of no drawer.
        if (!document.getElementById("documentOutlineDrawer").classList.contains("is-open")) {
          document.getElementById("documentTocBtn").click();
        }
        await settle(400);
        api.setDrawerSection(document.getElementById("documentOutlineDrawer"), "SHOT_TOC_SECTION");
        await settle(300);
      }
      await settle(60);
    }`.replace("SHOT_MENU", String(SHOT_MENU))
      .replace("SHOT_PAGES", String(SHOT_PAGES))
      .replace("SHOT_TOC_SECTION", SHOT_TOC_SECTION)
      .replace("SHOT_TOC", String(SHOT_TOC))
      .replace("SHOT_NOTES", String(SHOT_NOTES)));
    const shot = await page.call("Page.captureScreenshot", { format: "png" });
    writeFileSync(path.resolve(ROOT, SHOT), Buffer.from(shot.data, "base64"));
    console.log(`      screenshot → ${SHOT}`);
  }
} catch (error) {
  console.log(`  FAIL  the check itself: ${error?.message || error}`);
  failures.push("harness");
} finally {
  clearTimeout(watchdog);
  client.close();
  // SIGKILL, not the default SIGTERM: check.mjs reads this process's output
  // through a pipe every descendant inherits, so a Chrome that lingers keeps
  // that pipe open and the suite waits on a check that has already finished.
  launched.proc.kill("SIGKILL");
  server.proc.kill("SIGKILL");
}

notes.forEach((note) => console.log(`  note  ${note}`));
if (failures.length) {
  console.log(`\npdf-preview-check: ${failures.length} failure(s) — ${failures.join(", ")}`);
  console.log(`CHECK: ${ran} checks · ${failures.length} failed`);
  process.exit(1);
}
console.log(`\npdf-preview-check: ${fixture.pages || "?"} pages · text layers, anchors, quads and a reload round-trip all hold`);
console.log(`CHECK: ${ran} checks · ${failures.length} failed`);
