// PDF import: one deck per paper, with the PDF itself as the document.
//
// Nothing is extracted. There is no markdown conversion step here and no OCR —
// the deck's Notes tab starts empty, for the reader to write in, and the
// PDF tab is the file. That is the whole design: reconstructing display
// maths from glyph positions is unreliable, and cropping every equation to an
// image would spend a 1GB budget on a few dozen papers.
//
// What IS read at import time is metadata: the title, the page count, and any
// highlights already in the file (Zotero, Preview, Okular). Those are converted
// to the app's own records once, so dropping in a paper you have already been
// annotating carries on where you left off rather than starting blank.
//
// Exports mirror src/import/epub.js — isPdfName / importPdfFile /
// reportPdfImportCrash — so the dispatch in files.js stays symmetric and a
// reader of that file does not have to learn two shapes.

import { updateMeta } from "../cards/card-status.js?v=__BUILD__";
import { el } from "../core/dom.js?v=__BUILD__";
import { ensurePdfJs, openPdfDocument } from "../core/lib-loader.js?v=__BUILD__";
import { state } from "../core/state.js?v=__BUILD__";
import { stripInvalidUnicode } from "../core/text.js?v=__BUILD__";
import { DOC_SLOT_DOC } from "../documents/doc-slot.js?v=__BUILD__";
import { QUAD_GEOMETRY_VERSION, annotationQuads, nearestHighlightColor } from "../documents/pdf-highlights.js?v=__BUILD__";
import { deckPdfs, mintPdfId, PDF_PRIMARY_ID, pdfStoreKey, stampRecordPdfIdAll, withDeckPdfs } from "../documents/pdf-multi.js?v=__BUILD__";
import { readPageTextContent, textForQuads } from "../documents/pdf-selection.js?v=__BUILD__";
import { MAX_DOCUMENT_BYTES, putDocument, sha256, uploadDocument } from "../documents/pdf-store.js?v=__BUILD__";
import { MARK_HIGHLIGHT_DEFAULT } from "../format/highlight-colors.js?v=__BUILD__";
import { setHighlightNoteInSource } from "../format/highlight-notes.js?v=__BUILD__";
import { storageFolderSlug } from "../images/upload.js?v=__BUILD__";
import { showImportProgress } from "./epub.js?v=__BUILD__";
import { normalizeDeckCategory } from "../library/folders.js?v=__BUILD__";
import { saveDeckToLibrary } from "../library/local-library.js?v=__BUILD__";
import { currentMyDecksFolder } from "../library/my-decks-menu.js?v=__BUILD__";
import { setMyDecksCwd } from "../library/my-decks-prefs.js?v=__BUILD__";
import { revealLocationInTree } from "../library/folder-tree.js?v=__BUILD__";
import { renderMyDecksList } from "../library/my-decks-render.js?v=__BUILD__";
import { persistWorkingDeck } from "../storage/quota.js?v=__BUILD__";
import { openMyDecksPanel } from "../ui/deck-header.js?v=__BUILD__";
import { openDocumentView } from "../documents/pdf-view.js?v=__BUILD__";
import { setStatus, showToast } from "../ui/feedback.js?v=__BUILD__";
import { setViewMode } from "../ui/view-mode.js?v=__BUILD__";
import { webCaptureNoteLine, webCaptureOf } from "./web-capture.js?v=__BUILD__";

export function isPdfName(name) {
  return /\.pdf$/i.test(String(name || ""));
}

// A PDF's own Title metadata is frequently the LaTeX class's leftovers
// ("untitled.dvi", "Microsoft Word - paper_final_v3.doc") rather than the
// paper's name, so a candidate has to earn its place. Anything that looks like
// a filename, a producer string, or a placeholder loses to the actual filename,
// which at least someone chose.
export const GENERIC_PDF_TITLE_RE = /^(untitled|unknown|no\s*title|n\/a|null|undefined|document\d*|paper|main|ms|manuscript)$/i;

export const MAX_PDF_TITLE_LENGTH = 120;

export function normalizePdfTitle(raw) {
  // Stripped FIRST. A PDF that wrote its Title as UTF-16BE without a BOM comes
  // back from pdf.js with a U+0000 between every letter, and neither [_\s]+ nor
  // .trim() matches one — so the title read as perfectly ordinary here, failed
  // no rule below, and then failed the whole deck's sync (see
  // stripInvalidUnicode). That is the bug this whole strip exists for.
  const text = stripInvalidUnicode(raw)
    .replace(/^Microsoft Word\s*-\s*/i, "")
    .replace(/\.(dvi|tex|doc|docx|pdf|ps|indd)$/i, "")
    .replace(/[_\s]+/g, " ")
    .trim();
  if (!text) return "";
  if (GENERIC_PDF_TITLE_RE.test(text)) return "";
  // A "title" that is really a path or a producer banner.
  if (/[\\/]/.test(text)) return "";
  if (text.length > MAX_PDF_TITLE_LENGTH) return text.slice(0, MAX_PDF_TITLE_LENGTH).trimEnd();
  return text;
}

export function pdfTitleFor(metadata, fileName) {
  // The generic-title filter applies to the PDF's own METADATA only. Those
  // words ("paper", "main", "ms", "manuscript") are what a LaTeX class or Word
  // leaves behind; a FILENAME is something a person typed, so "paper.pdf"
  // should give a deck called "paper" rather than one called "Imported PDF" —
  // which is both less informative and identical for every such file.
  const fromMetadata = normalizePdfTitle(metadata?.info?.Title);
  if (fromMetadata) return fromMetadata;
  const fromName = stripInvalidUnicode(fileName).replace(/\.pdf$/i, "").replace(/[_\s]+/g, " ").trim();
  return fromName.slice(0, MAX_PDF_TITLE_LENGTH).trim() || "Imported PDF";
}

// How many pages are scanned for existing annotations. A getAnnotations() per
// page is cheap, but a thousand-page reference work is a thousand of them
// during an import the reader is watching — and a document that long was not
// annotated by hand past this point either.
export const ANNOTATION_SCAN_PAGE_LIMIT = 600;

// Every Highlight annotation already in the file, as this app's own records.
//
// The annotation's own `contents` — what Zotero calls the comment on a
// highlight — becomes a highlight NOTE, written into the same "## Highlight
// Notes" section a note taken in this app goes into. That is the point of using
// one id namespace for both: an imported comment is not a second-class
// annotation, it is a note, and it is editable and exportable as one.
export async function readExistingHighlights(doc, progress) {
  const records = [];
  const notes = [];
  const pageCount = Math.min(doc.numPages, ANNOTATION_SCAN_PAGE_LIMIT);
  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
    if (progress?.cancelled()) break;
    if (pageNumber % 25 === 0) {
      progress?.update(`Reading existing highlights… page ${pageNumber} of ${pageCount}`, 0.1 + 0.5 * (pageNumber / pageCount));
      // Yields to the event loop so the progress modal actually repaints and
      // its Cancel button stays live on a long document.
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    let annotations;
    let page;
    try {
      page = await doc.getPage(pageNumber);
      annotations = await page.getAnnotations();
    } catch (error) {
      console.warn(`Could not read annotations on page ${pageNumber}`, error);
      continue;
    }
    const highlights = (annotations || []).filter((annotation) => annotation?.subtype === "Highlight");
    if (!highlights.length) continue;

    // Only fetched for a page that actually has highlights on it — this is the
    // expensive call, and most pages have none.
    let items = [];
    try {
      items = (await readPageTextContent(page, doc)).items || [];
    } catch (_) { /* an image-only page: the quads still paint, there is just no text */ }

    highlights.forEach((annotation, index) => {
      const quads = annotationQuads(annotation, pageNumber);
      if (!quads.length) return;
      const { text, item } = textForQuads(items, quads);
      const id = `hn-${(pageNumber * 1000 + index).toString(36)}${Math.random().toString(36).slice(2, 4)}`;
      records.push({
        id,
        color: nearestHighlightColor(annotation.color) || MARK_HIGHLIGHT_DEFAULT,
        page: pageNumber,
        anchor: { page: pageNumber, item, ch: 0 },
        focus: { page: pageNumber, item, ch: 0 },
        text,
        quads,
        imported: true,
        // These quads came out of the FILE — the rects the annotation itself
        // carries — not off our text layer, so they were never subject to the
        // ascent bug repairDocumentHighlightQuads exists to undo. Stamped as
        // current so that repair leaves an author's own highlights exactly
        // where the author put them.
        qv: QUAD_GEOMETRY_VERSION,
        at: Date.now()
      });
      // The annotation's own comment is a document string too — same decoder,
      // same NUL risk as the title above — and it becomes a highlight note in
      // the deck's synced notes body.
      const comment = stripInvalidUnicode(annotation.contentsObj?.str || annotation.contents || "").trim();
      if (comment) notes.push({ id, text: comment, label: text ? `“${text.slice(0, 60)}”` : "" });
    });
  }
  return { records, notes };
}

// Why the document did not reach the cloud, in the reader's terms. Deliberately
// not fatal to either caller: the deck is readable on this device either way,
// and what is lost is the copy that would let them open it on their phone —
// which they can only decide what to do about if they are told.
export function describePdfUploadFailure(error) {
  if (error?.message === "OFFLINE") return "you're offline";
  // These two were the hole this function had from the day the backend first
  // changed: NO_DRIVE was thrown and never mapped, so the reader was shown the
  // raw token — "Could not upload the document — NO_DRIVE" — for the ONE case
  // that has a clear answer and a page in the README explaining it.
  if (error?.message === "NO_STORAGE" || error?.message === "NO_DRIVE") {
    return "this device has no bucket keys yet — add them in ☰ → Cloud bucket, or sign in and sync if you set a bucket up on another device";
  }
  if (error?.message === "NOT_SIGNED_IN") return "you're not signed in";
  if (error?.message === "CANCELLED") return "you cancelled it";
  // A CORS refusal names itself, because "the upload failed" would send the
  // reader to check their keys when the keys are fine and the bucket's policy
  // is not. See s3NetworkError in src/cloud/s3-files.js.
  if (error?.corsLikely) return error.message;
  if (/timed out/i.test(error?.message || "")) return "the connection timed out";
  // Nothing uploads to Supabase any more, so this is the reader's own bucket
  // answering. It used to be matched on the bare word "bucket" and blamed on
  // supabase_setup.sql — for a bucket that lives at Cloudflare.
  if (/NoSuchBucket/i.test(error?.message || "")) return "the bucket named in ☰ → Cloud bucket doesn't exist at that endpoint";
  return error?.message || "the upload failed";
}

export function reportPdfImportCrash(error) {
  console.error("PDF import failed", error);
  const message = `Could not import this PDF — ${error?.message || error?.name || "unexpected error"}`;
  setStatus(message, "error");
  showToast(message, "error");
}

// Entry point, wired to the Import panel's file input and to My Decks →
// Import PDF.
export async function importPdfFile(file, folderPath = null) {
  if (!file) return;
  if (file.size > MAX_DOCUMENT_BYTES) {
    const message = `${file.name} is larger than the ${Math.round(MAX_DOCUMENT_BYTES / (1024 * 1024))}MB limit for a document.`;
    setStatus(message, "error");
    showToast(message, "error");
    return;
  }
  setStatus(`Reading ${file.name}…`);
  if (!(await ensurePdfJs())) {
    setStatus("The PDF reader did not load — reconnect once and try again.", "error");
    showToast("The PDF reader did not load", "error");
    return;
  }

  let doc;
  let metadata = null;
  try {
    // A copy, because pdf.js transfers the buffer it is given to its worker and
    // the File has to stay readable afterwards for the store and the upload.
    const data = new Uint8Array(await file.arrayBuffer());
    doc = await openPdfDocument(data);
    metadata = await doc.getMetadata().catch(() => null);
  } catch (error) {
    console.error("PDF parse failed", error);
    setStatus(`Could not read ${file.name}.`, "error");
    showToast("Could not read this PDF", "error");
    return;
  }

  const title = pdfTitleFor(metadata, file.name);
  const progress = showImportProgress(title, "PDF");
  let savedState = null;
  try {
    progress.update("Reading the document…", 0.05);
    const pageCount = doc.numPages;
    const { records, notes } = await readExistingHighlights(doc, progress);
    // The parsed document has done its job — the reader gets a fresh one when
    // the deck opens, from the stored blob.
    await doc.destroy().catch(() => {});
    doc = null;

    progress.update("Hashing the file…", 0.65);
    const hash = await sha256(file);

    // The working deck is put back afterwards, exactly as runEpubImport does:
    // this writes a deck through saveDeckToLibrary rather than the
    // one-deck-at-a-time editor flow, so it must not clobber whatever the
    // reader had open.
    savedState = {
      deckId: state.deckId, localDeckId: state.localDeckId, deckTitle: state.deckTitle,
      deckCategory: state.deckCategory, notes: state.notes, masterCards: state.masterCards,
      sourceTitle: state.sourceTitle, meta: state.meta
    };

    const parentFolder = folderPath != null ? folderPath : currentMyDecksFolder();
    const targetFolder = normalizeDeckCategory(parentFolder);
    const sanitizedTitle = title.replace(/\//g, "-").trim() || "Imported PDF";

    // Imported comments become highlight notes in the deck's own note, through
    // the same writer the note editor uses — so the section is byte-identical
    // in shape to one this app wrote itself.
    // A page saved by the Recall Web Clipper extension says where it came from;
    // the file's Notes then open with a link back to it.
    const webCapture = webCaptureOf(metadata);
    let deckNotes = webCapture ? `${webCaptureNoteLine(webCapture, sanitizedTitle)}\n` : "";
    notes.forEach((note) => {
      deckNotes = setHighlightNoteInSource(deckNotes, note.id, note.text, note.label);
    });

    state.deckId = null;
    state.localDeckId = null;
    state.deckTitle = sanitizedTitle;
    state.deckCategory = targetFolder;
    state.notes = deckNotes;
    state.masterCards = [];
    state.sourceTitle = sanitizedTitle;
    state.meta = {
      pdf: {
        name: file.name,
        size: file.size,
        pages: pageCount,
        sha256: hash,
        // Filled in below once the upload lands. A deck saved with no path is a
        // perfectly good device-local PDF deck — which is exactly what a failed
        // or offline import should leave behind.
        path: null,
        importedAt: new Date().toISOString(),
        ...(webCapture ? { source: webCapture } : {})
      },
      pdfHighlights: records
    };

    progress.update("Saving the file…", 0.7);
    if (!(await saveDeckToLibrary({ silent: true }))) {
      throw new Error("could not save the file on this device");
    }
    const deckLocalId = state.localDeckId;

    // The device copy FIRST, and before the upload: it is the copy the reader
    // is about to open, and it is the one that survives being offline. An
    // import that gets this far is already a usable deck.
    progress.update("Storing the document on this device…", 0.75);
    await putDocument({ deckLocalId, blob: file, sha256: hash, name: file.name, at: Date.now() });

    let uploadError = "";
    try {
      progress.update("Uploading the document…", 0.85);
      // The hash goes up with the file. It is what lets the paper be found
      // again if a sync ever takes the id off this record — see
      // driveFileMetadata in src/cloud/drive-files.js.
      const locator = await uploadDocument(file, {
        name: storageFolderSlug(file.name.replace(/\.pdf$/i, ""), "document"),
        pdfId: PDF_PRIMARY_ID,
        sha256: hash
      }, progress);
      state.meta = { ...state.meta, pdf: { ...state.meta.pdf, ...locator } };
      await saveDeckToLibrary({ silent: true });
    } catch (error) {
      // Deliberately not fatal, and deliberately said out loud. The deck is
      // readable on this device either way; what the reader loses is the copy
      // that would let them open it on their phone, and they can only decide
      // what to do about that if they are told.
      uploadError = describePdfUploadFailure(error);
      console.warn("Could not upload the document", error);
    }

    Object.assign(state, savedState);
    persistWorkingDeck();
    savedState = null;

    // Lands where they went, in whichever view you use (the location is shared).

    setMyDecksCwd(targetFolder);

    revealLocationInTree();
    if (el.myDecksPanel && !el.myDecksPanel.hidden) renderMyDecksList();
    else openMyDecksPanel();

    const highlightNote = records.length
      ? ` · ${records.length} existing highlight${records.length === 1 ? "" : "s"} imported`
      : "";
    const summary = `Imported "${title}" — ${pageCount} page${pageCount === 1 ? "" : "s"}${highlightNote}`;
    progress.update(summary, 1);
    if (uploadError) {
      const message = `${summary}. It's on this device, but not in the cloud yet — ${uploadError}. It uploads by itself at the next sync once that's sorted.`;
      setStatus(message, "error");
      showToast(message, "error");
    } else {
      setStatus(`${summary}.`);
      showToast(summary);
    }
  } catch (error) {
    console.error("PDF import failed", error);
    if (savedState) {
      Object.assign(state, savedState);
      persistWorkingDeck();
    }
    const message = `Could not import "${title}" — ${error?.message || error?.name || "unexpected error"}`;
    setStatus(message, "error");
    showToast(message, "error");
  } finally {
    await doc?.destroy?.().catch(() => {});
    progress.close();
  }
}

// ── Attaching a PDF to a deck that already exists ───────────────────────────
//
// "Once a deck has been created without a PDF there is no option to attach one
// again." There genuinely was not. Importing a PDF made a NEW deck, and the
// Document surface — which owns "Re-attach the PDF…" — only exists for a deck
// that already has meta.pdf, so a deck without one had no way in at all. That
// left three ordinary situations with no route out: a paper whose import failed
// after the deck was written, notes typed up before the file was to hand, and a
// deck made by hand that the reader then wanted to read the paper alongside.
//
// Re-attach is a different thing and stays where it is. That one points a deck
// back at bytes it already knows the hash of, and REFUSES a file that does not
// match, because a highlight is a coordinate into one exact file. This one is
// for a deck that has no document at all, so there is nothing to match against
// and nothing to refuse.
//
// Everything else is the import path, deliberately: the same page count, the
// same annotations read out of the file, the same device-copy-then-upload order,
// the same "it is on this device but not in the cloud" wording when the upload
// cannot happen. What it does NOT do is touch the deck's title, category, cards
// or notes body — this is an addition to a deck the reader already has, not an
// import that happens to land on top of one.
//
// `entry` is merged into the new PDF's record: a PDF made from markdown
// (src/documents/md-pdf/save.js) carries its tab name and the fact that it can
// be edited again.
export async function attachPdfToOpenDeck(file, { entry: extraEntry = null } = {}) {
  if (!file) return false;
  if (!state.deckTitle && !state.masterCards.length && !String(state.notes || "").trim()) {
    showToast("Open or create a file first, then attach its PDF", "error");
    return false;
  }
  if (file.size > MAX_DOCUMENT_BYTES) {
    const message = `${file.name} is larger than the ${Math.round(MAX_DOCUMENT_BYTES / (1024 * 1024))}MB limit for a document.`;
    setStatus(message, "error");
    showToast(message, "error");
    return false;
  }
  setStatus(`Reading ${file.name}…`);
  if (!(await ensurePdfJs())) {
    setStatus("The PDF reader did not load — reconnect once and try again.", "error");
    showToast("The PDF reader did not load", "error");
    return false;
  }

  const progress = showImportProgress(state.deckTitle || file.name, "PDF");
  let doc = null;
  try {
    progress.update("Reading the document…", 0.05);
    const data = new Uint8Array(await file.arrayBuffer());
    doc = await openPdfDocument(data);
    const pageCount = doc.numPages;
    const { records, notes } = await readExistingHighlights(doc, progress);
    await doc.destroy().catch(() => {});
    doc = null;

    progress.update("Hashing the file…", 0.65);
    const hash = await sha256(file);

    // The first PDF a deck ever gets is its PRIMARY — the fixed id every
    // device agrees to synthesize for a bare meta.pdf, so a deck attaching
    // its first paper still writes exactly what it always wrote (withDeckPdfs
    // mirrors the primary entry back onto meta.pdf). Every one after that
    // mints a fresh id: this is what "attach ANOTHER PDF" means.
    const existingPdfs = deckPdfs(state.meta);
    const pdfId = existingPdfs.length ? mintPdfId() : PDF_PRIMARY_ID;

    // Written into the deck BEFORE the save, so the save is what persists them —
    // one write, and no window in which the deck claims a document it has not
    // stored the bytes for.
    let deckNotes = state.notes || "";
    notes.forEach((note) => { deckNotes = setHighlightNoteInSource(deckNotes, note.id, note.text, note.label); });
    state.notes = deckNotes;
    const newEntry = {
      id: pdfId,
      name: file.name,
      size: file.size,
      pages: pageCount,
      sha256: hash,
      path: null,
      importedAt: new Date().toISOString(),
      ...(extraEntry && typeof extraEntry === "object" ? extraEntry : {}),
      at: Date.now()
    };
    state.meta = {
      ...withDeckPdfs(state.meta, [...existingPdfs, newEntry]),
      pdfActiveId: pdfId,
      // Merged rather than assigned: a deck can already carry highlights from
      // its own <mark>s, and an id minted here is from the same namespace.
      // Tagged with this PDF's id (a no-op tag for the primary) so a second
      // paper's highlights are never mixed up with the first's.
      pdfHighlights: [
        ...(Array.isArray(state.meta?.pdfHighlights) ? state.meta.pdfHighlights : []),
        ...stampRecordPdfIdAll(records, pdfId)
      ]
    };

    progress.update("Saving the file…", 0.7);
    if (!(await saveDeckToLibrary({ silent: true }))) {
      throw new Error("could not save the file on this device");
    }
    const deckLocalId = state.localDeckId;

    // The device copy first, and before the upload: it is the copy the reader is
    // about to open, and the one that survives being offline.
    progress.update("Storing the document on this device…", 0.75);
    await putDocument({ deckLocalId: pdfStoreKey(deckLocalId, pdfId), blob: file, sha256: hash, name: file.name, at: Date.now() });

    let uploadError = "";
    try {
      progress.update("Uploading the document…", 0.85);
      const locator = await uploadDocument(file, {
        name: storageFolderSlug(file.name.replace(/\.pdf$/i, ""), "document"),
        pdfId,
        sha256: hash
      }, progress);
      state.meta = withDeckPdfs(state.meta, deckPdfs(state.meta).map((entry) => (
        entry.id === pdfId ? { ...entry, ...locator, at: Date.now() } : entry
      )));
      await saveDeckToLibrary({ silent: true });
    } catch (error) {
      uploadError = describePdfUploadFailure(error);
      console.warn("Could not upload the document", error);
    }

    // The PDF tab does not exist until meta.pdf does, so both of these have
    // to run before the view can be switched to it.
    updateMeta();
    setViewMode("document");
    await openDocumentView({ force: true, slot: DOC_SLOT_DOC, pdfId });

    const imported = records.length
      ? ` · ${records.length} existing highlight${records.length === 1 ? "" : "s"} imported`
      : "";
    const summary = `Attached "${file.name}" — ${pageCount} page${pageCount === 1 ? "" : "s"}${imported}`;
    progress.update(summary, 1);
    if (uploadError) {
      const message = `${summary}. It's on this device, but not in the cloud yet — ${uploadError}. It uploads by itself at the next sync once that's sorted.`;
      setStatus(message, "error");
      showToast(message, "error");
    } else {
      setStatus(`${summary}.`);
      showToast(summary);
    }
    return true;
  } catch (error) {
    console.error("PDF attach failed", error);
    // The deck is left exactly as it was: meta.pdf is only written after the
    // parse succeeds, and a save that fails throws before it.
    const message = `Could not attach "${file.name}" — ${error?.message || error?.name || "unexpected error"}`;
    setStatus(message, "error");
    showToast(message, "error");
    return false;
  } finally {
    await doc?.destroy?.().catch(() => {});
    progress.close();
  }
}
