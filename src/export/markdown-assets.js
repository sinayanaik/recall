// Every Markdown export, as a folder with its pictures — the browser half.
//
// The layout, the link rewriting and the file names are
// src/export/markdown-assets-core.js. This is the part that needs a browser:
// getting each picture's bytes, and drawing the crops of a PDF or Canvas page
// that only this app can draw.
//
// The bytes come the way the backup gets them (readBackupAssetBlob,
// src/backup/backup.js): a picture still waiting to upload from this device's
// outbox, one of ours from the offline cache or signed storage, a picture on
// someone else's site straight from it or through the public image proxy. A
// picture written into the note as a data: URL is saved as a file too, so the
// .md is readable text rather than a wall of base64. A picture that cannot be
// had keeps its link and is counted — the export never fails over one.
//
// Always a zip, whether or not there are pictures: the reader asked for the
// same folder every time, so that what they unpack never depends on what the
// note happened to hold.

import { isPackableImageRef, readBackupAssetBlob } from "../backup/backup.js?v=__BUILD__";
import { downloadTextFile } from "../cloud/web-decks.js?v=__BUILD__";
import { mapWithConcurrency } from "../cloud/net.js?v=__BUILD__";
import { renderPdfRefPicture } from "../documents/pdf-region-embed.js?v=__BUILD__";
import { MARKDOWN_ASSET_DIR, MARKDOWN_PDFREF_SCHEME, markdownAssetName, markdownAssetRefs, markdownBundleEntries, rewriteMarkdownAssetRefs } from "./markdown-assets-core.js?v=__BUILD__";
import { buildZipArchive } from "./zip.js?v=__BUILD__";

// A handful at a time, as the backup does: mostly cache hits, and the rest are
// latency-bound, but a few hundred at once would stall the connection pool.
const ASSET_FETCH_CONCURRENCY = 5;

function isInlinePicture(ref) {
  return /^data:image\//i.test(ref);
}

async function dataUrlBlob(url) {
  const response = await fetch(url);
  return response.blob();
}

async function pictureBlob(ref) {
  if (ref.startsWith(MARKDOWN_PDFREF_SCHEME)) {
    const url = await renderPdfRefPicture(ref);
    return url ? dataUrlBlob(url) : null;
  }
  if (isInlinePicture(ref)) return dataUrlBlob(ref);
  return readBackupAssetBlob(ref, null, { viaProxy: true });
}

// `markdown` is the finished text of the export. `baseName` names the zip, the
// folder in it and the .md in the folder. `renderCrops` says whether `pdfref:`
// crops are drawn: only the file that is open can draw them (its papers are
// looked up through it), so for any other file they are left as they are.
//
// Returns { bytes, fileName, pictures, failed }: `pictures` saved as files,
// `failed` kept as links.
export async function bundleMarkdownExport({ markdown, baseName, renderCrops = false }) {
  const text = String(markdown ?? "");
  const refs = markdownAssetRefs(text, {
    keep: (ref) => isPackableImageRef(ref) || isInlinePicture(ref)
      || (renderCrops && ref.startsWith(MARKDOWN_PDFREF_SCHEME))
  });
  const blobs = await mapWithConcurrency(refs, ASSET_FETCH_CONCURRENCY, async (ref) => {
    try {
      const blob = await pictureBlob(ref);
      return blob && blob.size ? blob : null;
    } catch (error) {
      console.warn("Markdown export: could not save a picture", ref.slice(0, 120), error);
      return null;
    }
  });
  const used = new Set();
  const map = {};
  const assets = [];
  let failed = 0;
  for (let i = 0; i < refs.length; i += 1) {
    const blob = blobs[i];
    if (!blob) {
      failed += 1;
      continue;
    }
    const name = markdownAssetName(refs[i], blob.type, assets.length, used);
    map[refs[i]] = `${MARKDOWN_ASSET_DIR}/${name}`;
    assets.push({ name, data: new Uint8Array(await blob.arrayBuffer()) });
  }
  const bytes = buildZipArchive(markdownBundleEntries(baseName, rewriteMarkdownAssetRefs(text, map), assets));
  return { bytes, fileName: `${baseName}.zip`, pictures: assets.length, failed };
}

export function downloadMarkdownExport(result) {
  downloadTextFile(result.bytes, result.fileName, "application/zip");
}

// The end of the status line: " with 3 pictures (.zip)", and what could not
// be saved, so a reader is not left to find a broken picture after opening it.
export function markdownExportSuffix({ pictures = 0, failed = 0 } = {}) {
  const saved = pictures ? ` with ${pictures} picture${pictures === 1 ? "" : "s"}` : "";
  const missed = failed
    ? ` (${failed} picture${failed === 1 ? "" : "s"} couldn't be saved — kept as ${failed === 1 ? "a link" : "links"})`
    : "";
  return `${saved} (.zip)${missed}`;
}

// The whole thing, for an export that has its text: bundle, download, and the
// status-line ending.
export async function exportMarkdownBundle({ markdown, baseName, renderCrops = false }) {
  const result = await bundleMarkdownExport({ markdown, baseName, renderCrops });
  downloadMarkdownExport(result);
  return { ...result, suffix: markdownExportSuffix(result) };
}
