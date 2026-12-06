// The export entry points, and the two ways a PDF actually gets made: the
// browser's own print dialog, or a hidden iframe.
//
// A print window has none of the app's styles, so each document carries its
// own inlined copy — and clozes are revealed before printing, since a masked
// answer on paper is not useful.

import { adjustCornellRows } from "../cards/all-cards.js?v=__BUILD__";
import { afterPaint } from "../cards/question-fit.js?v=__BUILD__";
import { downloadTextFile } from "../cloud/web-decks.js?v=__BUILD__";
import { el } from "../core/dom.js?v=__BUILD__";
import { notesForExport } from "./notes-body.js?v=__BUILD__";
import { buildCanvasPdfBytes, buildDocumentPrintDocument, documentExportBaseName, documentExportEmptyMessage, documentExportNoun, documentExportUnavailableReason, documentPrintPageCount, onCanvasSlot } from "../documents/pdf-export.js?v=__BUILD__";
import { currentPaperTone, saveDocumentCopy } from "../documents/pdf-view.js?v=__BUILD__";
import { saveAnnotatedPdf } from "../documents/pdf-annot-export.js?v=__BUILD__";
import { ensureMermaid, ensurePdfLib } from "../core/lib-loader.js?v=__BUILD__";
import { state } from "../core/state.js?v=__BUILD__";
import { escapeHtml } from "../core/text.js?v=__BUILD__";
import { buildDocxBytes } from "./docx.js?v=__BUILD__";
import { prepareExportImages } from "./images.js?v=__BUILD__";
import { exportTheme, loadExportTheme } from "./themes.js?v=__BUILD__";
import { prepareExportHtml, wrapStandaloneHtmlDocument } from "./html.js?v=__BUILD__";
import { exportBaseName, slugifyFileName } from "./markdown.js?v=__BUILD__";
import { exportMarkdownBundle } from "./markdown-assets.js?v=__BUILD__";
import { buildCornellFlatDocument, buildCornellPrintDocument, buildHighlightsExportBody, buildHighlightsExportMarkdown, buildHighlightsPrintDocument, buildNotesExportBody, highlightExportRegionSize, buildNotesPrintDocument, cardsForScope, closePrintPreview, exportJson, exportMarkdown, pdfPrintStyleId, printableCardCount, scopeTitle, setPrintTitleBeforeExport } from "./pdf.js?v=__BUILD__";
import { collectDeckHighlightsForExport } from "../panels/highlights-panel.js?v=__BUILD__";
import { preloadRegionImages } from "../documents/pdf-region-embed.js?v=__BUILD__";
import { exportSql } from "./sql.js?v=__BUILD__";
import { buildCanvasHtml } from "./canvas-html.js?v=__BUILD__";
import { canvasExportSelection } from "../documents/canvas-pages-panel.js?v=__BUILD__";
import { enhanceRenderedMarkdown } from "../render/enhance.js?v=__BUILD__";
import { setStatus } from "../ui/feedback.js?v=__BUILD__";
import { configureMermaid, currentThemeId } from "../ui/theme.js?v=__BUILD__";

// Appended to the success status when embedImagesAsDataUris couldn't inline
// every image (e.g. a private Drive share or a host that blocks hotlinking),
// so the user knows some images were kept as plain links instead of quietly
// discovering a broken image glyph after opening the file.
//
// Word gets a link in the picture's place; a PDF or HTML file keeps the
// picture, loading it from where it lives (src/export/images.js).
export function imageEmbedSuffix(failedImageCount, { format = "doc" } = {}) {
  if (!failedImageCount) return "";
  const many = failedImageCount !== 1;
  const kept = format === "doc"
    ? `kept as ${many ? "links" : "a link"}`
    : `${many ? "they load" : "it loads"} from the web`;
  return ` (${failedImageCount} image${many ? "s" : ""} couldn't be embedded — ${kept})`;
}

// What the status line calls a look, e.g. "Minimal".
function themeLabel(theme) {
  return exportTheme(theme).label;
}

// "An export is running, don't start a second one" — greyed out on the button
// that was actually pressed.
//
// Six sites used to write `el.exportBtn.disabled` directly, and unguarded: that
// was the ☰ drawer's "⇓ Export Cards…" row, which no longer exists (its menu
// was row for row what the ⇓ beside the tabs already offers — see
// VIEW_EXPORT_MENUS in src/ui/view-mode.js), so every one of them would now
// throw on `undefined.disabled` and take the export down with it.
//
// One function rather than six optional chains, because there is one fact here
// and it should have one name. #viewExportBtn is the opener in every path that
// reaches these — the tab row's ⇓ — and it is optional too: the button is not
// in the DOM before the app shell paints.
function setExportBusy(busy) {
  if (el.viewExportBtn) el.viewExportBtn.disabled = busy;
}

export async function exportCardsFlat(scope, format, { theme = loadExportTheme() } = {}) {
  const cards = cardsForScope(scope);
  const title = scopeTitle(scope);
  if (!printableCardCount(cards)) {
    setStatus(`No ${scope === "review" ? "review" : scope} cards to export.`, "error");
    return;
  }
  const formatLabel = format === "doc" ? "Word" : "standalone HTML";
  setStatus(`Preparing ${title.toLowerCase()} ${formatLabel} export...`);
  setExportBusy(true);
  try {
    const docTitle = exportBaseName(scope);
    const rawBodyHtml = buildCornellFlatDocument(title, cards, { sourceTitle: state.deckTitle || state.sourceTitle });
    const failedImageCount = await downloadFlatExport(rawBodyHtml, docTitle, format, theme);
    setStatus(`Exported ${title.toLowerCase()} as ${format === "doc" ? "Word (.docx)" : formatLabel} · ${themeLabel(theme)}.${imageEmbedSuffix(failedImageCount, { format })}`);
  } catch (error) {
    console.error("Cards export failed", error);
    setStatus("Could not prepare the export.", "error");
  } finally {
    setExportBusy(false);
  }
}

// The Word or standalone HTML file for an already-built body, downloaded.
// Returns how many pictures could not be embedded.
async function downloadFlatExport(rawBodyHtml, docTitle, format, theme) {
  if (format === "doc") {
    const { bytes, failedImageCount } = await buildDocxBytes(rawBodyHtml, docTitle, { theme });
    downloadTextFile(bytes, `${docTitle}.docx`, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    return failedImageCount;
  }
  const { html: bodyHtml, failedImageCount } = await prepareExportHtml(rawBodyHtml);
  const html = await wrapStandaloneHtmlDocument(bodyHtml, docTitle, { theme });
  downloadTextFile(html, `${docTitle}.html`, "text/html;charset=utf-8");
  return failedImageCount;
}

export function notesExportBaseName() {
  return `${slugifyFileName(state.deckTitle || state.sourceTitle || "recall")} - notes`;
}

export async function exportNotesFlat(format, { theme = loadExportTheme() } = {}) {
  const notes = notesForExport();
  if (!notes.trim()) {
    setStatus("No notes to export.", "error");
    return;
  }
  const title = state.deckTitle || "Notes";
  const docTitle = notesExportBaseName();

  if (format === "markdown") {
    // A folder in a zip: the .md beside an assets/ folder holding every
    // picture the notes show (src/export/markdown-assets.js).
    setStatus("Preparing notes Markdown export...");
    setExportBusy(true);
    try {
      const { suffix } = await exportMarkdownBundle({
        markdown: `# ${title}\n\n${notes.trim()}\n`,
        baseName: docTitle,
        renderCrops: true
      });
      setStatus(`Exported notes as Markdown${suffix}.`);
    } catch (error) {
      console.error("Notes Markdown export failed", error);
      setStatus("Could not prepare the notes export.", "error");
    } finally {
      setExportBusy(false);
    }
    return;
  }

  const formatLabel = format === "doc" ? "Word" : "standalone HTML";
  setStatus(`Preparing notes ${formatLabel} export...`);
  setExportBusy(true);
  try {
    const rawBodyHtml = buildNotesExportBody(title, notes);
    const failedImageCount = await downloadFlatExport(rawBodyHtml, docTitle, format, theme);
    setStatus(`Exported notes as ${format === "doc" ? "Word (.docx)" : formatLabel} · ${themeLabel(theme)}.${imageEmbedSuffix(failedImageCount, { format })}`);
  } catch (error) {
    console.error("Notes export failed", error);
    setStatus("Could not prepare the notes export.", "error");
  } finally {
    // Plainly false, not `!notesForExport().trim()`. That expression was for
    // the drawer's own "Export Notes…" row, which stayed disabled while the
    // note was empty; the ⇓ that replaced it carries the cards and the
    // document as well, so leaving it disabled after an empty-note export
    // would take those with it.
    setExportBusy(false);
  }
}

// Every region and ink mark's picture, rendered before the export's markup is
// built — that markup is built synchronously, and a picture still on its way
// when it is serialised would be missing from the file. Never fatal: a region
// that cannot be pictured exports as its "Region · page N" label.
async function preloadHighlightRegionImages(items) {
  const regions = items.map((item) => item.region).filter(Boolean);
  if (!regions.length) return;
  // Each at its own size (highlightExportRegionSize) — the same width the
  // markup asks the cache for, or the picture is not found there.
  await Promise.all(regions.map((region) => preloadRegionImages([region], { width: highlightExportRegionSize(region).render }).catch(() => {})));
}

export function highlightsExportBaseName() {
  return `${slugifyFileName(state.deckTitle || state.sourceTitle || "recall")} - highlights`;
}

// Markdown/HTML, modeled directly on exportNotesFlat — the highlights
// counterpart just builds its body from collectDeckHighlightsForExport
// (via buildHighlightsExportBody/buildHighlightsExportMarkdown in pdf.js)
// instead of the raw notes string, with `options` (contextLines/
// includeChapter/includeNotes — the export dialog's own keep-or-drop
// toggles) threaded through.
export async function exportHighlightsFlat(format, options = {}) {
  const items = collectDeckHighlightsForExport(options);
  if (!items.length) {
    setStatus("No highlights to export.", "error");
    return;
  }
  const title = state.deckTitle || "Highlights";
  const docTitle = highlightsExportBaseName();

  if (format === "markdown") {
    downloadTextFile(buildHighlightsExportMarkdown(title, options), `${docTitle}.md`, "text/markdown;charset=utf-8");
    setStatus("Exported highlights as Markdown.");
    return;
  }

  const theme = options.theme || loadExportTheme();
  const formatLabel = format === "doc" ? "Word (.docx)" : "standalone HTML";
  setStatus(`Preparing highlights ${formatLabel} export...`);
  setExportBusy(true);
  try {
    await preloadHighlightRegionImages(items);
    const rawBodyHtml = buildHighlightsExportBody(title, options);
    const failedImageCount = await downloadFlatExport(rawBodyHtml, docTitle, format, theme);
    setStatus(`Exported highlights as ${formatLabel} · ${themeLabel(theme)}.${imageEmbedSuffix(failedImageCount, { format })}`);
  } catch (error) {
    console.error("Highlights export failed", error);
    setStatus("Could not prepare the highlights export.", "error");
  } finally {
    setExportBusy(false);
  }
}

export async function exportHighlightsPdf(options = {}) {
  const items = collectDeckHighlightsForExport(options);
  if (!items.length) {
    setStatus("No highlights to export as PDF.", "error");
    return;
  }
  const title = state.deckTitle || "Highlights";

  setStatus("Preparing highlights PDF...");
  el.printRoot.innerHTML = "";
  el.printRoot.classList.add("is-preparing");
  el.printRoot.classList.remove("is-preview");
  el.printRoot.setAttribute("aria-hidden", "true");
  setPrintTitleBeforeExport(document.title);
  document.title = highlightsExportBaseName();
  try {
    await afterPaint();
    await preloadHighlightRegionImages(items);
    el.printRoot.innerHTML = buildHighlightsPrintDocument(title, { ...options, theme: options.theme || loadExportTheme() });
    // Must precede configureMermaid("print") — see exportNotesPdf's own
    // comment: an unloaded mermaid makes that call a silent no-op, and the
    // enhanceRenderedMarkdown below would load it configured for the SCREEN
    // theme instead.
    await ensureMermaid();
    configureMermaid("print");
    try {
      await enhanceRenderedMarkdown(el.printRoot);
    } finally {
      configureMermaid(currentThemeId());
    }
    await prepareExportImages(el.printRoot, { mode: "pdf" });
    revealPrintRootClozes();
    await (document.fonts?.ready || Promise.resolve());
    await afterPaint();

    installPdfPrintStyle();
    const opened = printPreparedDocument();
    setStatus(opened
      ? "Opening highlights PDF — choose Save as PDF in the dialog."
      : "Could not prepare the highlights PDF export.", opened ? undefined : "error");
  } catch (error) {
    console.error("Highlights PDF export failed", error);
    setStatus("Could not prepare the highlights PDF export.", "error");
  } finally {
    closePrintPreview();
  }
}

export function handleExportHighlightsAction(format, options = {}) {
  if (el.exportHighlightsModal) el.exportHighlightsModal.hidden = true;
  if (format === "pdf") {
    setStatus("Opening highlights PDF export...");
    window.setTimeout(() => exportHighlightsPdf(options), 0);
    return;
  }
  exportHighlightsFlat(format, options);
}

export function markOversizePrintRows() {
  const a4PortraitContentHeightMm = 277;
  const pageHeight = Math.round(a4PortraitContentHeightMm * 96 / 25.4);
  el.printRoot.querySelectorAll(".cornell-print-row").forEach((row) => {
    row.classList.toggle("is-oversize", row.scrollHeight > pageHeight);
  });
}

export function installPdfPrintStyle() {
  let style = document.querySelector(`#${pdfPrintStyleId}`);
  if (!style) {
    style = document.createElement("style");
    style.id = pdfPrintStyleId;
    document.head.appendChild(style);
  }
  style.textContent = `
    @media print {
      @page { size: A4 portrait; margin: 14mm; }

      /* Card layout */
      .cornell-print-document { width: auto !important; border: none !important; box-shadow: none !important; }
      .cornell-print-table { padding: 7mm 0 0 !important; }
      .cornell-print-row {
        display: flex !important;
        flex-direction: row !important;
        align-items: stretch !important;
        border: 1.5px solid #bbb !important;
        border-radius: 8px !important;
        margin-bottom: 7mm !important;
        overflow: hidden !important;
        break-inside: avoid !important;
        page-break-inside: avoid !important;
      }
      .cornell-print-row .cornell-question-rail {
        flex: 0 0 45mm !important;
        width: 45mm !important;
        min-width: 45mm !important;
        border-right: 1.5px solid #bbb !important;
        padding: 5mm !important;
      }
      .cornell-print-row .cornell-answer-cell {
        flex: 1 1 0 !important;
        min-width: 0 !important;
        padding: 5mm 6mm !important;
      }
      .cornell-print-row .rendered { line-height: 1.42 !important; }
      .cornell-print-row .rendered p { margin: 0 0 0.55em !important; }
      .cornell-print-row .rendered p:last-child { margin-bottom: 0 !important; }

      /* Cover header spacing */
      .cornell-print-cover { padding: 0 0 5mm !important; margin-bottom: 3mm !important; }

      /* Clozes: always shown filled-in (never blank) in the exported PDF.
         Bold in the strong accent colour — no italics, no serif switch — so
         the answers stand out clearly without looking faint. */
      .cornell-print-document .cloze,
      .cornell-print-document .cloze.is-revealed {
        color: var(--print-accent-strong) !important;
        font-family: inherit !important;
        font-style: normal !important;
        font-weight: 700 !important;
        background: transparent !important;
        box-shadow: none !important;
        padding: 0 !important;
      }
      .cornell-print-document .cloze * {
        visibility: visible !important;
        color: inherit !important;
        font-weight: 700 !important;
      }
      /* Oversized cards (taller than a page): let them fragment but start on new page */
      .cornell-print-row.is-oversize {
        break-inside: auto !important;
        page-break-inside: auto !important;
        break-before: page;
        page-break-before: always;
      }

      /* Code block light theme for print */
      .cornell-print-row pre,
      .cornell-print-row pre[class*="language-"] {
        background: #f6f8fa !important;
        border: 1px solid #d0d0d0 !important;
        color: #24292e !important;
        box-shadow: none !important;
        border-radius: 0 !important;
      }
      .cornell-print-row pre code,
      .cornell-print-row pre code[class*="language-"] {
        color: #24292e !important;
        background: transparent !important;
      }
      .cornell-print-row .token.comment,
      .cornell-print-row .token.prolog,
      .cornell-print-row .token.doctype,
      .cornell-print-row .token.cdata { color: #6a737d !important; font-style: italic !important; }
      .cornell-print-row .token.keyword,
      .cornell-print-row .token.atrule { color: #d73a49 !important; font-weight: bold !important; }
      .cornell-print-row .token.function { color: #6f42c1 !important; }
      .cornell-print-row .token.string,
      .cornell-print-row .token.char,
      .cornell-print-row .token.attr-value { color: #032f62 !important; }
      .cornell-print-row .token.number,
      .cornell-print-row .token.boolean { color: #005cc5 !important; }
      .cornell-print-row .token.operator { color: #d73a49 !important; }
      .cornell-print-row .token.punctuation { color: #24292e !important; }
      .cornell-print-row .token.tag,
      .cornell-print-row .token.selector { color: #22863a !important; }
      .cornell-print-row .token.variable { color: #e36209 !important; }

      /* Tables */
      .cornell-print-row table {
        width: 100% !important;
        border-collapse: collapse !important;
        font-size: 8.5pt !important;
      }
      .cornell-print-row th { background: #f0f0f0 !important; font-weight: bold !important; color: #222 !important; }
      .cornell-print-row th,
      .cornell-print-row td { border: 1px solid #bbb !important; padding: 3px 6px !important; }

      /* Images */
      .cornell-print-row img {
        max-width: 100% !important;
        max-height: 50mm !important;
        object-fit: contain !important;
      }
    }
  `;
}

export function standalonePrintStyles() {
  const links = Array.from(document.querySelectorAll('link[rel="stylesheet"][href]'))
    .map((link) => `<link rel="stylesheet" href="${escapeHtml(link.href)}">`)
    .join("\n");
  const pdfPrintStyle = document.querySelector(`#${pdfPrintStyleId}`)?.textContent || "";
  return `
    ${links}
    <style>
      html,
      body {
        margin: 0;
        background: var(--print-bg);
        color: var(--print-text);
        print-color-adjust: exact;
        -webkit-print-color-adjust: exact;
      }
      body {
        padding: 0;
      }
      .print-root,
      .print-root.is-preview,
      .print-root.is-preparing {
        position: static !important;
        display: block !important;
        width: auto !important;
        min-height: 0 !important;
        overflow: visible !important;
        background: var(--print-bg) !important;
        color: var(--print-text) !important;
        padding: 0 !important;
        box-shadow: none !important;
        print-color-adjust: exact !important;
        -webkit-print-color-adjust: exact !important;
      }
      .cornell-print-document {
        width: auto !important;
        margin: 0 !important;
        box-shadow: none !important;
      }
      .print-preview-actions,
      [data-print-ui] {
        display: none !important;
      }
      @media screen {
        body {
          padding: 10px;
        }
      }
      ${pdfPrintStyle}
    </style>
  `;
}

export function standalonePrintDocumentHtml() {
  const documentNode = el.printRoot.querySelector(".cornell-print-document");
  if (!documentNode) return "";
  // A highlights document prints on white: its <html> carries the class
  // syncChromeState sets in the app (PRINT_HIGHLIGHTS_CLASS in
  // src/ui/chrome.js), since nothing observes this page to set it.
  //
  // The <html> style attribute is where the style settings panel writes the
  // reader's fonts and sizes (src/ui/style-settings.js); without it the print
  // frame fell back to the token defaults and the PDF changed face. Fancy reads
  // them; Plain and Minimal set their own. The page itself is white.
  //
  // `color-scheme: light`, because the frame carries the app's theme and a dark
  // theme's color-scheme paints the sheet's margins dark round a white page.
  const liveStyle = `${document.documentElement.getAttribute("style") || ""}; --print-bg: #ffffff; color-scheme: light;`;
  return `<!doctype html>
    <html lang="en" data-theme="${escapeHtml(currentThemeId())}" style="${escapeHtml(liveStyle)}"${documentNode.classList.contains("is-highlights") ? ' class="cs-print-highlights"' : ""}>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <base href="${escapeHtml(document.baseURI)}">
        <title>${escapeHtml(document.title || "Recall PDF")}</title>
        ${standalonePrintStyles()}
      </head>
      <body>
        <section class="print-root is-preview" aria-label="Cornell PDF export">
          ${documentNode.outerHTML}
        </section>
        <script>
          (() => {
            const printWhenReady = () => {
              const waitForImages = Promise.all(Array.from(document.images).map((img) => {
                if (img.complete) return Promise.resolve();
                return new Promise((resolve) => {
                  img.addEventListener("load", resolve, { once: true });
                  img.addEventListener("error", resolve, { once: true });
                });
              }));
              Promise.all([document.fonts ? document.fonts.ready : Promise.resolve(), waitForImages])
                .then(() => setTimeout(() => window.print(), 250));
            };
            if (document.readyState === "complete") {
              printWhenReady();
            } else {
              window.addEventListener("load", printWhenReady, { once: true });
            }
          })();
        <\/script>
      </body>
    </html>`;
}

export async function generatePdfDirectly() {
  const documentNode = el.printRoot.querySelector(".cornell-print-document");
  if (!documentNode) {
    setStatus("PDF preview is not ready yet.", "error");
    return;
  }

  // Use fast standalone print window — browser print is instant and uses @media print CSS
  openStandalonePrintDocument();
}

export function openStandalonePrintDocument() {
  const html = standalonePrintDocumentHtml();
  if (!html) {
    setStatus("PDF preview is not ready yet.", "error");
    return;
  }

  const printWindow = window.open("", "_blank");
  if (!printWindow) {
    setStatus("Could not open the print page. Allow pop-ups, then try Print / Save PDF again.", "error");
    return;
  }

  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
  setStatus("Opened a dedicated print page. Choose Save as PDF there.");
}

// One-click PDF: print the prepared document through a hidden same-origin iframe
// instead of a pop-up window. The iframe needs no user gesture (so it survives
// the async render step that a pop-up blocker would otherwise kill) and prints
// only its own document. The embedded auto-print script fires window.print()
// once fonts and images settle; we tear the frame down on afterprint.
export function printViaHiddenIframe(html) {
  document.querySelector("#recallPrintFrame")?.remove();
  const iframe = document.createElement("iframe");
  iframe.id = "recallPrintFrame";
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.cssText = "position:fixed; right:0; bottom:0; width:0; height:0; border:0; opacity:0; pointer-events:none;";
  document.body.appendChild(iframe);

  const win = iframe.contentWindow;
  if (!win) {
    iframe.remove();
    return false;
  }

  let removed = false;
  const cleanup = () => {
    if (removed) return;
    removed = true;
    window.setTimeout(() => iframe.remove(), 1000);
  };
  win.addEventListener("afterprint", cleanup, { once: true });
  // Safety net in case afterprint never arrives (some mobile browsers).
  window.setTimeout(cleanup, 120000);

  win.document.open();
  win.document.write(html);
  win.document.close();
  return true;
}

// Serialize the freshly rendered print root and send it straight to the browser
// print dialog — the one-click path shared by every PDF export. Returns false
// when the root isn't ready yet.
export function printPreparedDocument() {
  const html = standalonePrintDocumentHtml();
  if (!html) {
    setStatus("Could not prepare the PDF export.", "error");
    return false;
  }
  return printViaHiddenIframe(html);
}

// Reveal every {{cloze}} in the print root so the exported PDF shows the answers
// filled in rather than as blank redaction bars. Run before measuring rows so
// the revealed text is accounted for in the page layout.
export function revealPrintRootClozes() {
  el.printRoot.querySelectorAll(".cloze").forEach((node) => node.classList.add("is-revealed"));
}

export async function exportCardsPdf(sourceTitle, cards, options = {}) {
  const title = options.title || "All Cards";
  const statusById = options.statusById || {};
  const fileBaseName = slugifyFileName(options.fileBaseName || sourceTitle || "recall");
  const cardCount = printableCardCount(cards);

  if (!cardCount) {
    setStatus("No cards to export as PDF.", "error");
    return;
  }

  setStatus(`Preparing ${sourceTitle} Cornell PDF...`);
  setExportBusy(true);
  el.printRoot.innerHTML = "";
  el.printRoot.classList.add("is-preparing");
  el.printRoot.classList.remove("is-preview");
  el.printRoot.setAttribute("aria-hidden", "true");
  setPrintTitleBeforeExport(document.title);
  document.title = fileBaseName;

  try {
    await afterPaint();
    el.printRoot.innerHTML = buildCornellPrintDocument(title, cards, "all", { sourceTitle, statusById, theme: options.theme });
    // Must precede configureMermaid("print"): with mermaid loaded on demand,
    // an unloaded library makes that call a silent no-op, and the
    // enhanceRenderedMarkdown below would then load mermaid itself and
    // configure it with the SCREEN theme — exporting every diagram in the
    // dark palette onto white paper.
    await ensureMermaid();
    configureMermaid("print");
    try {
      await enhanceRenderedMarkdown(el.printRoot);
    } finally {
      configureMermaid(currentThemeId());
    }
    await prepareExportImages(el.printRoot, { mode: "pdf" });
    revealPrintRootClozes();
    await (document.fonts?.ready || Promise.resolve());
    await afterPaint();

    adjustCornellRows(el.printRoot);
    await afterPaint();
    installPdfPrintStyle();
    markOversizePrintRows();
    const opened = printPreparedDocument();
    setStatus(opened
      ? `Opening ${sourceTitle} Cornell PDF — choose Save as PDF in the dialog.`
      : "Could not prepare the PDF export.", opened ? undefined : "error");
  } catch (error) {
    console.error("PDF export failed", error);
    setStatus("Could not prepare the PDF export.", "error");
  } finally {
    closePrintPreview();
    setExportBusy(false);
  }
}

export async function exportPdf(scope = "all", { theme = loadExportTheme() } = {}) {
  const cards = cardsForScope(scope);
  const title = scopeTitle(scope);
  if (!cards.length) {
    setStatus(`No ${scope === "review" ? "review" : scope} cards to export.`, "error");
    return;
  }

  setStatus(`Preparing ${title.toLowerCase()} Cornell PDF...`);
  setExportBusy(true);
  el.printRoot.innerHTML = "";
  el.printRoot.classList.add("is-preparing");
  el.printRoot.classList.remove("is-preview");
  el.printRoot.setAttribute("aria-hidden", "true");
  setPrintTitleBeforeExport(document.title);
  document.title = exportBaseName(scope);
  try {
    await afterPaint();
    el.printRoot.innerHTML = buildCornellPrintDocument(title, cards, scope, { theme });
    // Must precede configureMermaid("print"): with mermaid loaded on demand,
    // an unloaded library makes that call a silent no-op, and the
    // enhanceRenderedMarkdown below would then load mermaid itself and
    // configure it with the SCREEN theme — exporting every diagram in the
    // dark palette onto white paper.
    await ensureMermaid();
    configureMermaid("print");
    try {
      await enhanceRenderedMarkdown(el.printRoot);
    } finally {
      configureMermaid(currentThemeId());
    }
    await prepareExportImages(el.printRoot, { mode: "pdf" });
    revealPrintRootClozes();
    await (document.fonts?.ready || Promise.resolve());
    await afterPaint();

    adjustCornellRows(el.printRoot);
    await afterPaint();
    installPdfPrintStyle();
    markOversizePrintRows();
    const opened = printPreparedDocument();
    setStatus(opened
      ? `Opening ${title} Cornell PDF — choose Save as PDF in the dialog.`
      : "Could not prepare the PDF export.", opened ? undefined : "error");
  } catch (error) {
    console.error("PDF export failed", error);
    setStatus("Could not prepare the PDF export.", "error");
  } finally {
    closePrintPreview();
    setExportBusy(false);
  }
}

// `theme` is the look asked for at the moment of exporting (src/export/
// theme-dialog.js); the formats with no look of their own ignore it.
export function handleExportAction(format, scope, { theme } = {}) {
  // The drawer's #exportMenu was closed here. It is gone, and the ⇓ menu that
  // replaced it closes itself in its own dispatch (closeViewExportMenu, called
  // before this) rather than making each export responsible for it.
  if (format === "pdf") {
    setStatus("Opening PDF export...");
    window.setTimeout(() => exportPdf(scope, { theme }), 0);
    return;
  }
  if (format === "json") {
    exportJson();
    return;
  }
  if (format === "sql") {
    exportSql(scope);
    return;
  }
  if (format === "html" || format === "doc") {
    exportCardsFlat(scope, format, { theme });
    return;
  }
  exportMarkdown(scope);
}

export async function exportNotesPdf({ theme = loadExportTheme() } = {}) {
  const notes = notesForExport();
  if (!notes.trim()) {
    setStatus("No notes to export as PDF.", "error");
    return;
  }
  const title = state.deckTitle || "Notes";

  setStatus("Preparing notes PDF...");
  setExportBusy(true);
  el.printRoot.innerHTML = "";
  el.printRoot.classList.add("is-preparing");
  el.printRoot.classList.remove("is-preview");
  el.printRoot.setAttribute("aria-hidden", "true");
  setPrintTitleBeforeExport(document.title);
  document.title = notesExportBaseName();
  try {
    await afterPaint();
    el.printRoot.innerHTML = buildNotesPrintDocument(title, notes, { theme });
    // Must precede configureMermaid("print"): with mermaid loaded on demand,
    // an unloaded library makes that call a silent no-op, and the
    // enhanceRenderedMarkdown below would then load mermaid itself and
    // configure it with the SCREEN theme — exporting every diagram in the
    // dark palette onto white paper.
    await ensureMermaid();
    configureMermaid("print");
    try {
      await enhanceRenderedMarkdown(el.printRoot);
    } finally {
      configureMermaid(currentThemeId());
    }
    await prepareExportImages(el.printRoot, { mode: "pdf" });
    revealPrintRootClozes();
    await (document.fonts?.ready || Promise.resolve());
    await afterPaint();

    installPdfPrintStyle();
    const opened = printPreparedDocument();
    setStatus(opened
      ? "Opening notes PDF — choose Save as PDF in the dialog."
      : "Could not prepare the notes PDF export.", opened ? undefined : "error");
  } catch (error) {
    console.error("Notes PDF export failed", error);
    setStatus("Could not prepare the notes PDF export.", "error");
  } finally {
    closePrintPreview();
    setExportBusy(false);
  }
}

// ── The Document view's own exports ──────────────────────────────────────
//
// Three things, and they are three different questions a reader has about the
// same paper: the whole document with everything marked on it, only the pages
// they wrote something about, and the notes on their own without the pages.
// The third is the highlights export with two options set, so it costs nothing;
// the first two go through src/documents/pdf-export.js, which rasterises pages.

export async function exportDocumentPdf({ annotatedOnly = false, theme = loadExportTheme() } = {}) {
  const blocked = documentExportUnavailableReason();
  if (blocked) {
    setStatus(blocked, "error");
    return;
  }
  if (!documentPrintPageCount({ annotatedOnly })) {
    setStatus(documentExportEmptyMessage({ annotatedOnly }), "error");
    return;
  }
  const noun = documentExportNoun();
  const title = state.deckTitle || state.sourceTitle || "Document";

  setStatus(`Preparing the ${noun} PDF…`);
  el.printRoot.innerHTML = "";
  el.printRoot.classList.add("is-preparing");
  el.printRoot.classList.remove("is-preview");
  el.printRoot.setAttribute("aria-hidden", "true");
  setPrintTitleBeforeExport(document.title);
  document.title = documentExportBaseName();
  try {
    await afterPaint();
    const html = await buildDocumentPrintDocument(title, { annotatedOnly, theme });
    // null means the deck was closed while its pages were rendering. Nothing to
    // report and nothing to print — the reader is looking at something else.
    if (html === null) return;
    el.printRoot.innerHTML = html;
    // No enhanceRenderedMarkdown pass over the PAGES — they are images, and the
    // only markdown in the document is inside the note bodies, which
    // markdownToSafeHtml has already rendered. Waiting on fonts still matters:
    // the notes are set in the app's own face.
    await (document.fonts?.ready || Promise.resolve());
    await afterPaint();

    installPdfPrintStyle();
    const opened = printPreparedDocument();
    setStatus(opened
      ? `Opening the ${noun} PDF — choose Save as PDF in the dialog.`
      : `Could not prepare the ${noun} PDF export.`, opened ? undefined : "error");
  } catch (error) {
    console.error("Document PDF export failed", error);
    setStatus(`Could not prepare the ${noun} PDF export.`, "error");
  } finally {
    closePrintPreview();
  }
}

// The Canvas's pages, exactly as they are on screen: no look to choose, no
// cover, no margins — each Canvas page becomes a PDF page of its own size, drawn
// as the screen draws it (buildCanvasPdfBytes, src/documents/pdf-export.js).
// Written with pdf-lib and downloaded, so no print dialog gets to scale or
// split it. The only Canvas export there is.
// `pages`: only these Canvas pages (the Pages panel's selection); none is
// every page.
export async function exportCanvasPdf({ pages = null } = {}) {
  const blocked = documentExportUnavailableReason();
  if (blocked) {
    setStatus(blocked, "error");
    return;
  }
  if (!documentPrintPageCount()) {
    setStatus(documentExportEmptyMessage(), "error");
    return;
  }
  setStatus("Preparing the Canvas PDF…");
  setExportBusy(true);
  try {
    if (!(await ensurePdfLib())) {
      setStatus(navigator.onLine === false
        ? "Exporting the Canvas needs to be online once, to fetch the PDF writer."
        : "Could not load the PDF writer.", "error");
      return;
    }
    const result = await buildCanvasPdfBytes({ pages });
    if (!result) return; // the file was closed while its pages rendered
    const url = URL.createObjectURL(new Blob([result.bytes], { type: "application/pdf" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = result.name;
    (el.app || document.body).appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
    setStatus(`Exported ${result.pages} Canvas page${result.pages === 1 ? "" : "s"} as PDF.`);
  } catch (error) {
    console.error("Canvas PDF export failed", error);
    setStatus("Could not export the Canvas as PDF.", "error");
  } finally {
    setExportBusy(false);
  }
}

// The Canvas as one web page (buildCanvasHtml, src/export/canvas-html.js):
// vector paper and ink, real words, and every picture in the file as itself,
// so a GIF moves. Downloaded, like the PDF — and, like it, on the paper the
// Canvas is seen on (the Canvas is the part in focus to get here).
export async function exportCanvasHtml({ pages = null } = {}) {
  const blocked = documentExportUnavailableReason();
  if (blocked) {
    setStatus(blocked, "error");
    return;
  }
  setStatus("Preparing the Canvas web page…");
  setExportBusy(true);
  try {
    const result = await buildCanvasHtml({
      tone: currentPaperTone(),
      pages,
      onProgress: (step, done, total) => {
        if (step === "pictures" && total) setStatus(`Preparing the Canvas web page — picture ${done} of ${total}…`);
      }
    });
    if (!result) {
      setStatus(documentExportEmptyMessage(), "error");
      return;
    }
    const url = URL.createObjectURL(new Blob([result.html], { type: "text/html;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = result.name;
    (el.app || document.body).appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
    const missed = result.missing ? ` ${result.missing} picture${result.missing === 1 ? "" : "s"} could not be read and keep their web address.` : "";
    setStatus(`Exported ${result.pages} Canvas page${result.pages === 1 ? "" : "s"} as one web page.${missed}`);
  } catch (error) {
    console.error("Canvas web page export failed", error);
    setStatus("Could not export the Canvas as a web page.", "error");
  } finally {
    setExportBusy(false);
  }
}

// The notes with no pages under them: every annotated highlight, grouped by the
// page it is on. Straight through the highlights pipeline with annotatedOnly
// and groupByPage — one call site, one option object, so the menu row cannot
// drift from what it says it does.
export function exportDocumentNotesPdf({ theme } = {}) {
  handleExportHighlightsAction("pdf", {
    theme,
    annotatedOnly: true,
    groupByPage: true,
    includeNotes: true,
    includeChapter: false,
    contextLines: 0
  });
}

export function handleExportDocumentAction(action, { theme } = {}) {
  if (el.viewExportMenu) el.viewExportMenu.hidden = true;
  // The Canvas has two exports: the web page, and the PDF for every other row.
  if (onCanvasSlot()) {
    // The Pages panel's selection, when it has one short of every page.
    const pages = canvasExportSelection();
    if (action === "canvas-html") exportCanvasHtml({ pages });
    else exportCanvasPdf({ pages });
    return;
  }
  if (action === "original") {
    saveDocumentCopy();
    return;
  }
  if (action === "native") {
    setStatus("Writing your marks into the PDF…");
    saveAnnotatedPdf();
    return;
  }
  if (action === "notes-pdf") {
    setStatus("Opening the notes PDF export…");
    window.setTimeout(() => exportDocumentNotesPdf({ theme }), 0);
    return;
  }
  // "pages-pdf" (everything) and "annotated-pdf" (only the pages with notes).
  const annotatedOnly = action === "annotated-pdf";
  setStatus("Opening the document PDF export…");
  window.setTimeout(() => exportDocumentPdf({ annotatedOnly, theme }), 0);
}

export function handleExportNotesAction(format, { theme } = {}) {
  // As in handleExportAction: the drawer's own #exportNotesMenu was closed
  // here, and the ⇓ menu that replaced it closes itself before dispatching.
  if (format === "pdf") {
    setStatus("Opening notes PDF export...");
    window.setTimeout(() => exportNotesPdf({ theme }), 0);
    return;
  }
  exportNotesFlat(format, { theme });
}
