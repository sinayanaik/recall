// Exporting one deck, a selection, or the whole library, in whichever format
// the user picked.

import { fetchCloudDeckIndex } from "../cloud/deck-list.js?v=__BUILD__";
import { isSignedIn, supabaseClient } from "../cloud/supabase-client.js?v=__BUILD__";
import { state } from "../core/state.js?v=__BUILD__";
import { deckPayloadSnapshot, downloadTextFile, statusByIdFromCards, touchWebDeckAccess, webDeckPayloadMarkdown } from "../cloud/web-decks.js?v=__BUILD__";
import { buildDocxBytes } from "./docx.js?v=__BUILD__";
import { exportMarkdownBundle } from "./markdown-assets.js?v=__BUILD__";
import { MARKDOWN_PDFREF_SCHEME } from "./markdown-assets-core.js?v=__BUILD__";
import { prepareExportHtml, wrapStandaloneHtmlDocument } from "./html.js?v=__BUILD__";
import { normalizeCardStatus, slugifyFileName } from "./markdown.js?v=__BUILD__";
import { buildCornellFlatDocument, buildNotesFlatDocument, exportNotesFlatPdf } from "./pdf.js?v=__BUILD__";
import { exportCardsPdf, imageEmbedSuffix } from "./run.js?v=__BUILD__";
import { askExportTheme } from "./theme-dialog.js?v=__BUILD__";
import { buildDeckSql } from "./sql.js?v=__BUILD__";
import { notesExportBlock } from "../import/parse-cards.js?v=__BUILD__";
import { listLocalDecks } from "../library/local-library.js?v=__BUILD__";
import { myDeckPayload } from "../library/my-decks-selection.js?v=__BUILD__";
import { isDeckTombstoned } from "../library/tombstones.js?v=__BUILD__";
import { setStatus, showToast } from "../ui/feedback.js?v=__BUILD__";
import { chooseExportContent } from "../ui/pickers.js?v=__BUILD__";

// Whether the export may draw its crops of PDF and Canvas pages (`pdfref:`
// pictures) for the Markdown folder. A crop is drawn from the papers of the
// file that is OPEN — that is where src/documents/pdf-region-embed.js looks
// them up — so it is drawn only when every file in the export that has one is
// the open file. Otherwise a ref in another file would be drawn from the wrong
// paper; it is left as it is written instead.
function isOpenFile(payload) {
  const id = String(payload?.deck?.id || "");
  return Boolean(id) && (id === String(state.deckId || "") || id === String(state.localDeckId || ""));
}

function cropsDrawable(payloads) {
  const hasCrop = (payload) => [payload.deck?.notes, ...(payload.cards || []).flatMap((card) => [card.question, card.answer])]
    .some((text) => String(text || "").includes(MARKDOWN_PDFREF_SCHEME));
  return payloads.every((payload) => isOpenFile(payload) || !hasCrop(payload));
}

// Shared writer for every My Decks export path. `payloads` come from
// myDeckPayload; a single payload exports as that deck, several export as one
// document/file with per-deck dividers (PDF) or concatenation (MD/SQL/JSON).
// `contentType` — "both" (default, the single/per-row export's long-standing
// behaviour: cards-only for pdf/html/doc, cards+notes combined for
// markdown/json/sql), or "cards"/"notes" when a bulk export (Export All /
// multi-select) asked the user which one they wanted via chooseExportContent().
// Returns false when the reader cancelled the look it asks for, so the caller
// does not announce an export that never happened.
export async function exportDeckPayloads(payloads, format, { fileBaseName, title }, contentType = "both") {
  // A PDF, Word or HTML file is given a look, asked for here as it is from the
  // ⇓ menu (src/export/theme-dialog.js). Cancel exports nothing.
  let theme;
  if (format === "pdf" || format === "html" || format === "doc") {
    theme = await askExportTheme({ title: `Export as ${{ pdf: "PDF", html: "HTML", doc: "Word" }[format]}` });
    if (!theme) return false;
  }
  if (contentType === "notes") {
    if (format === "pdf") {
      await exportNotesFlatPdf(payloads, { fileBaseName, title, theme });
      return;
    }
    if (format === "html" || format === "doc") {
      const sections = payloads.map((payload) => ({
        title: payload.deck.title,
        category: payload.deck.category,
        notes: payload.deck.notes || ""
      }));
      const rawBodyHtml = buildNotesFlatDocument(title, sections);
      if (format === "doc") {
        const { bytes, failedImageCount } = await buildDocxBytes(rawBodyHtml, fileBaseName, { theme });
        downloadTextFile(bytes, `${fileBaseName}.docx`, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
        setStatus(`Exported notes as Word (.docx).${imageEmbedSuffix(failedImageCount)}`);
      } else {
        const { html: bodyHtml, failedImageCount } = await prepareExportHtml(rawBodyHtml);
        const html = await wrapStandaloneHtmlDocument(bodyHtml, fileBaseName, { theme });
        downloadTextFile(html, `${fileBaseName}.html`, "text/html;charset=utf-8");
        setStatus(`Exported notes as standalone HTML.${imageEmbedSuffix(failedImageCount, { format: "html" })}`);
      }
      return;
    }
    if (format === "markdown") {
      // Wrapped in the recall:notes sentinels the importer looks for, so a
      // notes export re-imports as notes. Without them the file is just a
      // Markdown document with headings, and importing it used to chop it into
      // one flashcard per heading. The sentinels are HTML comments, so the file
      // still reads normally in any other Markdown tool.
      const markdown = payloads.map((payload) => {
        const body = String(payload.deck.notes || "").trim();
        return `# ${payload.deck.title}\n\n${body ? notesExportBlock(body) : "*No notes for this file.*"}`;
      }).join("\n\n---\n\n");
      setStatus("Preparing notes Markdown export...");
      const { suffix } = await exportMarkdownBundle({ markdown, baseName: fileBaseName, renderCrops: cropsDrawable(payloads) });
      setStatus(`Exported notes as Markdown${suffix}.`);
      return;
    }
    // sql / json: keep the deck row itself, but strip cards down to none.
    payloads = payloads.map((payload) => ({ ...payload, cards: [] }));
  } else if (contentType === "cards") {
    // sql / json: keep the cards, but blank the notes column/field. pdf/html/doc
    // never included notes in the first place, so nothing changes for them.
    payloads = payloads.map((payload) => ({ ...payload, deck: { ...payload.deck, notes: "" } }));
  }

  if (format === "pdf") {
    if (payloads.length === 1) {
      const payload = payloads[0];
      await exportCardsPdf(payload.deck.title, payload.cards, {
        fileBaseName,
        statusById: statusByIdFromCards(payload.cards),
        theme
      });
      return;
    }
    const cards = [];
    const statusById = {};
    payloads.forEach((payload) => {
      cards.push({
        type: "deck-divider",
        title: payload.deck.title,
        category: payload.deck.category
      });
      payload.cards.forEach((card) => {
        const id = `${payload.deck.id}:${card.id}`;
        cards.push({ id, question: card.question, answer: card.answer, position: cards.length });
        const status = normalizeCardStatus(card.status);
        if (status) statusById[id] = status;
      });
    });
    await exportCardsPdf(title, cards, { fileBaseName, statusById, theme });
    return;
  }

  if (format === "html" || format === "doc") {
    const cards = [];
    const statusById = {};
    if (payloads.length === 1) {
      payloads[0].cards.forEach((card) => cards.push(card));
      Object.assign(statusById, statusByIdFromCards(payloads[0].cards));
    } else {
      payloads.forEach((payload) => {
        cards.push({
          type: "deck-divider",
          title: payload.deck.title,
          category: payload.deck.category
        });
        payload.cards.forEach((card) => {
          const id = `${payload.deck.id}:${card.id}`;
          cards.push({ id, question: card.question, answer: card.answer, position: cards.length });
          const status = normalizeCardStatus(card.status);
          if (status) statusById[id] = status;
        });
      });
    }
    const rawBodyHtml = buildCornellFlatDocument(title, cards, { sourceTitle: title, statusById });
    if (format === "doc") {
      const { bytes, failedImageCount } = await buildDocxBytes(rawBodyHtml, fileBaseName, { theme });
      downloadTextFile(bytes, `${fileBaseName}.docx`, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
      setStatus(`Exported as Word (.docx).${imageEmbedSuffix(failedImageCount)}`);
    } else {
      const { html: bodyHtml, failedImageCount } = await prepareExportHtml(rawBodyHtml);
      const html = await wrapStandaloneHtmlDocument(bodyHtml, fileBaseName, { theme });
      downloadTextFile(html, `${fileBaseName}.html`, "text/html;charset=utf-8");
      setStatus(`Exported as standalone HTML.${imageEmbedSuffix(failedImageCount, { format: "html" })}`);
    }
    return;
  }

  if (format === "markdown") {
    setStatus("Preparing Markdown export...");
    const { suffix } = await exportMarkdownBundle({
      markdown: payloads.map(webDeckPayloadMarkdown).join("\n\n---\n\n"),
      baseName: fileBaseName,
      renderCrops: cropsDrawable(payloads)
    });
    setStatus(`Exported as Markdown${suffix}.`);
    return;
  }

  if (format === "sql") {
    // Derived from contentType directly rather than the (possibly already
    // blanked/emptied) `payloads` above — buildDeckSql needs to know to omit
    // the notes column / the cards statements entirely, not just receive an
    // empty value for them (see buildDeckSql's own comment for why).
    const sqlOptions = { includeNotes: contentType !== "cards", includeCards: contentType !== "notes" };
    downloadTextFile(buildDeckSql(payloads, `${title} SQL Export`, sqlOptions), `${fileBaseName}.sql`, "application/sql;charset=utf-8");
    setStatus("Exported as SQL.");
    return;
  }

  const body = payloads.length === 1
    ? deckPayloadSnapshot(payloads[0])
    : {
      app: "recall",
      version: 1,
      exportedAt: new Date().toISOString(),
      decks: payloads.map(deckPayloadSnapshot)
    };
  downloadTextFile(`${JSON.stringify(body, null, 2)}\n`, `${fileBaseName}.json`, "application/json;charset=utf-8");
  setStatus("Exported as JSON.");
}

export async function exportMyDeck(sel, format) {
  try {
    setStatus("Exporting file...");
    const payload = await myDeckPayload(sel);
    const done = await exportDeckPayloads([payload], format, {
      fileBaseName: slugifyFileName(payload.deck.title || "recall"),
      title: payload.deck.title || "File"
    });
    if (done === false) { setStatus("Export cancelled."); return; }
    if (format !== "pdf") showToast(`Exported "${payload.deck.title || "file"}" as ${format.toUpperCase()}`);
    if (sel.deckId && supabaseClient && isSignedIn && navigator.onLine) {
      touchWebDeckAccess(sel.deckId).catch(() => {});
    }
  } catch (error) {
    console.error("Failed to export deck", error);
    setStatus("Failed to export file.", "error");
    showToast("Export failed", "error");
  }
}

export async function exportSelectedMyDecks(selections, format) {
  if (!selections.length) return;
  const contentType = await chooseExportContent();
  if (!contentType) return; // cancelled
  try {
    setStatus(`Exporting ${selections.length} file${selections.length === 1 ? "" : "s"}...`);
    const payloads = [];
    for (const sel of selections) payloads.push(await myDeckPayload(sel));
    const done = await exportDeckPayloads(payloads, format, { fileBaseName: `selected-files-${contentType}`, title: "Selected Files" }, contentType);
    if (done === false) { setStatus("Export cancelled."); return; }
    if (format !== "pdf") showToast(`Exported ${payloads.length} file${payloads.length === 1 ? "" : "s"} ${contentType} as ${format.toUpperCase()}`);
  } catch (error) {
    console.error("Failed to export selected decks", error);
    setStatus("Failed to export selected files.", "error");
    showToast("Export failed", "error");
  }
}

// Everything My Decks shows: all on-device decks, plus cloud-only decks when
// the cloud is reachable (skipped with a warning when it isn't).
export async function allMyDeckSelections() {
  const localDecks = listLocalDecks();
  const selections = localDecks.map((deck) => ({ localId: deck.id, deckId: deck.deckId || null }));
  if (supabaseClient && isSignedIn && navigator.onLine) {
    try {
      const localCloudIds = new Set(localDecks.map((d) => String(d.deckId)).filter((id) => id && id !== "null"));
      (await fetchCloudDeckIndex())
        .filter((deck) => !localCloudIds.has(String(deck.id)) && !isDeckTombstoned(deck.id))
        .forEach((deck) => selections.push({ localId: null, deckId: String(deck.id) }));
    } catch (error) {
      console.warn("Could not include cloud-only decks in the export", error);
    }
  }
  return selections;
}

export async function exportAllMyDecks(format) {
  const contentType = await chooseExportContent();
  if (!contentType) return; // cancelled
  try {
    setStatus("Exporting all files...");
    const selections = await allMyDeckSelections();
    if (!selections.length) {
      setStatus("No files to export.", "error");
      return;
    }
    const payloads = [];
    for (const sel of selections) payloads.push(await myDeckPayload(sel));
    const done = await exportDeckPayloads(payloads, format, { fileBaseName: `all-files-${contentType}`, title: "All Files" }, contentType);
    if (done === false) { setStatus("Export cancelled."); return; }
    if (format !== "pdf") showToast(`Exported all files' ${contentType} as ${format.toUpperCase()}`);
  } catch (error) {
    console.error("Failed to export all decks", error);
    setStatus("Failed to export all files.", "error");
    showToast("Export failed", "error");
  }
}
