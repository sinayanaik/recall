// ── The Map, to the Canvas ────────────────────────────────────────────────
//
// The Map as it is drawn (src/notes/map-view.js) — the boxes shown, where the
// reader left them — copied onto a new Canvas page as ordinary Blocks and
// connectors, to be drawn on, moved and written over by hand. A copy: the Map
// goes on following the Notes, and the Canvas page does not.
//
// Each box is a Block measured as the Canvas will draw it (measureCanvasItems,
// src/documents/canvas-feed.js); the Blocks are laid out by the Map's own
// layout (src/notes/map-layout.js) at those sizes, and the page is set up to
// the size of what it holds (within SHEET_SIZE_MAX). Each line is a connector
// tied to its two Blocks — a tree line plain, a link an arrow with its label,
// a mention dashed — all one step of the Canvas's undo.

import { showToast } from "../ui/feedback.js?v=__BUILD__";
import { DOC_SLOT_NOTEBOOK } from "../documents/doc-slot.js?v=__BUILD__";
import { bringCanvasUp, latestCanvasBlockStyle, measureCanvasItems, waitForCanvasLive } from "../documents/canvas-feed.js?v=__BUILD__";
import { documentBlocks, freshDocumentBlockId, nextBlockZ, PDF_BLOCK_MARKDOWN, runDiagramEdit, writeDocumentBlocks } from "../documents/pdf-blocks.js?v=__BUILD__";
import { applyDocumentRecordChanges, documentHighlights } from "../documents/pdf-highlights.js?v=__BUILD__";
import { newConnectorBase, newShapeRecord } from "../documents/pdf-shapes.js?v=__BUILD__";
import { diagramNodes, resolveConnector } from "../documents/pdf-connectors.js?v=__BUILD__";
import { appendNotebookPages, notebookPageCount, notebookPageSetup, setNotebookPageSetup } from "../documents/notebook.js?v=__BUILD__";
import { SHEET_SIZE_MAX, sheetBox } from "../documents/canvas-setup.js?v=__BUILD__";
import { EXTENT_MAX } from "../documents/canvas-extent.js?v=__BUILD__";
import { scrollToDocumentPage } from "../documents/pdf-view.js?v=__BUILD__";
import { documentViewOnly } from "../documents/view-only.js?v=__BUILD__";
import { layoutMap } from "./map-layout.js?v=__BUILD__";
import { MAP_EDGE_LINK, MAP_EDGE_MENTION, MAP_EDGE_TREE, MAP_KIND_HEADING, MAP_KIND_ROOT, MAP_LEAF_KINDS, mapSummaryShown } from "./map-model.js?v=__BUILD__";

// The room round the Map on its page, in points.
const MAP_PAGE_EDGE = 36;

// A summary as a Block's line: in italics, written as the Notes wrote it so
// its maths, bold and colours come across (map-model.js summaryMd).
function mapBlockSummary(node) {
  const md = String(node.summaryMd || "").trim();
  return md ? `<em>${md}</em>` : `*${String(node.summary || "").replace(/\*/g, "")}*`;
}

// A box's words as a Block's Markdown.
function mapBlockMarkdown(node, { summaries: summariesOn, model, shown }) {
  const summaries = summariesOn && mapSummaryShown(node, model, (key) => shown.has(key));
  const title = String(node.title || node.plain || "").replace(/<\/?mark\b[^>]*>/gi, "").trim();
  // The hub: the Notes' opening sentence, or nothing (a dot on the Map, and
  // no Block here) — never the file's name.
  if (node.kind === MAP_KIND_ROOT) return summaries && node.summary ? mapBlockSummary(node) : "";
  if (node.kind === MAP_KIND_HEADING) {
    const head = `**${title}**`;
    // One line break: the Notes run with breaks on, so it is a new line, not a
    // new paragraph with a gap above it.
    return summaries && node.summary ? `${head}\n${mapBlockSummary(node)}` : head;
  }
  // Coloured words keep their colour; an item or a term with words after its
  // lead keeps them under it, as on the Map.
  const ink = node.ink && /^[#\w(),.%\s-]+$/.test(node.ink) ? node.ink : "";
  const head = ink ? `<span style="color: ${ink};">${title}</span>` : title;
  return summaries && node.summary ? `${head}\n${mapBlockSummary(node)}` : head;
}

// A Block's look by what it is: the file and the headings in a rounded box,
// the leaves plain; on top of the last Block's look.
function mapBlockStyle(node, base) {
  const style = { ...(base || {}) };
  if (node.kind === MAP_KIND_ROOT || node.kind === MAP_KIND_HEADING) {
    style.shape = "rounded";
    style.valign = "middle";
  }
  return Object.keys(style).length ? style : null;
}

// What is said when the Map is past the largest a Canvas page can reach.
export function mapTooBigMessage() {
  return "The Map is bigger than a Canvas page can reach — fold some branches or turn Leaves off, then try again";
}

// Whether the Map, at the sizes it is drawn at on screen, would be past the
// largest a Canvas page can reach — asked BEFORE the Canvas is brought up, so
// a Map too big for it does not leave the reader on an empty Canvas.
export function mapTooBigForCanvas(bounds) {
  if (!bounds) return false;
  return bounds.maxX - bounds.minX + MAP_PAGE_EDGE * 2 > EXTENT_MAX
    || bounds.maxY - bounds.minY + MAP_PAGE_EDGE * 2 > EXTENT_MAX;
}

// Whether Canvas page `page` has nothing on it.
function mapPageIsEmpty(page) {
  if (documentBlocks(page).length) return false;
  return !documentHighlights().some((record) => Number(record?.page) === page);
}

// Copy the drawn Map onto a Canvas page. Resolves to { page, blocks, connectors }
// or null.
export async function copyMapToCanvas({ model, visible, offsets = {}, sides = {}, showMentions = true, showSummaries = true }) {
  const keys = model.nodes.filter((node) => visible(node.key)).map((node) => node.key);
  const shown = new Set(keys);
  if (keys.length < 2) {
    showToast("Nothing on the Map to copy yet", "info");
    return null;
  }
  if (!(await bringCanvasUp())) {
    showToast("Could not open the Canvas", "error");
    return null;
  }
  if (documentViewOnly(DOC_SLOT_NOTEBOOK)) {
    showToast("The Canvas is View only — turn ✎ on to copy the Map onto it", "info");
    return null;
  }

  // The Blocks, measured as the Canvas will draw them. A box with no words
  // (the hub when the Notes open with a heading) is laid out as the small dot
  // it is on the Map, and is no Block.
  const lastPage = Math.max(1, notebookPageCount());
  const base = latestCanvasBlockStyle();
  const mdOf = new Map(keys.map((key) => [key, mapBlockMarkdown(model.byKey.get(key), { summaries: showSummaries, model, shown })]));
  const blockKeys = keys.filter((key) => mdOf.get(key));
  const items = blockKeys.map((key) => ({ kind: "text", md: mdOf.get(key) }));
  const measured = await measureCanvasItems(items, { page: lastPage, base });
  const sizes = new Map();
  keys.forEach((key) => sizes.set(key, { w: 16, h: 16 }));
  blockKeys.forEach((key, i) => {
    const entry = measured.sized[i];
    sizes.set(key, { w: Math.max(40, Math.round(entry?.w || 120)), h: Math.max(18, Math.round(entry?.h || 28)) });
  });
  const { pos, bounds } = layoutMap(model, sizes, { visible: (key) => shown.has(key), offsets, sides, rootKey: model.centerKey });
  const width = Math.ceil(bounds.maxX - bounds.minX + MAP_PAGE_EDGE * 2);
  const height = Math.ceil(bounds.maxY - bounds.minY + MAP_PAGE_EDGE * 2);
  if (width > EXTENT_MAX || height > EXTENT_MAX) {
    showToast(mapTooBigMessage(), "info");
    return null;
  }

  // The page: the Canvas's only page if nothing is on it yet, else a new one
  // at the end; set up to the Map's size, as large as one of its own. A page is
  // set up at most SHEET_SIZE_MAX across; a bigger Map goes on a page that
  // grows as needed (src/documents/canvas-extent.js), which reaches as far as
  // the Blocks put on it, up to EXTENT_MAX.
  let page = lastPage;
  if (!(lastPage === 1 && mapPageIsEmpty(1))) {
    if (!(await appendNotebookPages(1))) return null;
    page = lastPage + 1;
  }
  const setup = notebookPageSetup(page) || {};
  const grows = width > SHEET_SIZE_MAX || height > SHEET_SIZE_MAX;
  const wantW = Math.min(SHEET_SIZE_MAX, Math.max(width, Number(setup.w) || 0));
  const wantH = Math.min(SHEET_SIZE_MAX, Math.max(height, Number(setup.h) || 0));
  const wantFit = grows ? "grow" : "set";
  if (wantW !== Number(setup.w) || wantH !== Number(setup.h) || (setup.fit || "grow") !== wantFit) {
    await setNotebookPageSetup({ ...setup, w: wantW, h: wantH, fit: wantFit }, { page });
  }
  if (!(await waitForCanvasLive(page))) {
    showToast("Could not open the Canvas's new page", "error");
    return null;
  }
  const [x0, , , y1] = sheetBox(notebookPageSetup(page));
  const left = x0 + MAP_PAGE_EDGE + Math.max(0, (wantW - width) / 2);
  const top = y1 - MAP_PAGE_EDGE - Math.max(0, (wantH - height) / 2);

  const ids = new Map();
  const blocks = blockKeys.map((key, i) => {
    const node = model.byKey.get(key);
    const p = pos.get(key);
    const entry = measured.sized[i];
    const id = freshDocumentBlockId();
    ids.set(key, id);
    const style = mapBlockStyle(node, entry?.style || base);
    return {
      id,
      page,
      x: Math.round(left + (p.x - bounds.minX)),
      y: Math.round(top - (p.y - bounds.minY) - p.h),
      w: p.w,
      h: p.h,
      z: nextBlockZ(),
      kind: PDF_BLOCK_MARKDOWN,
      md: entry?.md || items[i].md,
      at: Date.now(),
      wHand: true,
      from: `map:${key}`,
      ...(style ? { style } : {})
    };
  });

  let connectors = [];
  runDiagramEdit(() => {
    writeDocumentBlocks([...documentBlocks(), ...blocks]);
    const nodes = diagramNodes(page);
    const made = [];
    const seen = new Set();
    // An end folded away goes to the box it is folded into, as on the Map; a
    // tree line only ever joins two boxes that are both shown.
    const shownAt = (key) => {
      let node = model.byKey.get(key);
      while (node && !shown.has(node.key)) node = model.byKey.get(node.parent);
      return node ? node.key : null;
    };
    model.edges.forEach((edge) => {
      if (edge.kind === MAP_EDGE_MENTION && !showMentions) return;
      const fromKey = edge.kind === MAP_EDGE_TREE ? edge.from : shownAt(edge.from);
      const toKey = edge.kind === MAP_EDGE_TREE ? edge.to : shownAt(edge.to);
      if (!fromKey || fromKey === toKey) return;
      const a = ids.get(fromKey);
      const b = ids.get(toKey);
      if (!a || !b) return;
      const pair = `${edge.kind}\u0000${a}\u0000${b}`;
      if (seen.has(pair)) return;
      seen.add(pair);
      const toNode = model.byKey.get(toKey);
      const shape = { ...newConnectorBase(), p: [[0, 0], [1, 1]], ends: [{ id: a }, { id: b }] };
      if (edge.kind === MAP_EDGE_TREE) {
        // From the parent's outer side to the child's inner one, as on the
        // Map, not whichever sides the page would pick.
        const side = pos.get(toKey)?.side || ((pos.get(toKey)?.x ?? 0) >= (pos.get(fromKey)?.x ?? 0) ? 1 : -1);
        shape.ends = [{ id: a, side: side > 0 ? "e" : "w" }, { id: b, side: side > 0 ? "w" : "e" }];
        shape.type = "line";
        shape.heads = ["none", "none"];
        shape.route = "curve";
        if (MAP_LEAF_KINDS.includes(toNode?.kind)) shape.width = 1;
      } else if (edge.kind === MAP_EDGE_LINK) {
        shape.type = "arrow";
        shape.heads = ["none", "filled"];
        // Square corners: the page routes an elbow ROUND every box in its way
        // (src/render/connector-route.js); a curve it can only aim.
        shape.route = "elbow";
        if (edge.label) shape.text = edge.label;
      } else {
        shape.type = "line";
        shape.heads = ["none", "none"];
        shape.dash = "dash";
        shape.route = "elbow";
      }
      const resolved = resolveConnector(shape, nodes);
      const record = resolved ? newShapeRecord(page, resolved) : null;
      if (record) made.push(record);
    });
    if (made.length) applyDocumentRecordChanges({ put: made });
    connectors = made.map((record) => record.id);
  });
  scrollToDocumentPage(page, 0, { smooth: true });
  const blockIds = new Set(blocks.map((block) => block.id));
  showToast(`The Map is on Canvas page ${page}: ${blocks.length} Blocks, ${connectors.length} connectors`, "success", {
    action: {
      label: "Undo",
      onClick: () => runDiagramEdit(() => {
        writeDocumentBlocks(documentBlocks().filter((block) => !blockIds.has(block.id)), { removed: [...blockIds] });
        if (connectors.length) applyDocumentRecordChanges({ remove: connectors });
      })
    }
  });
  return { page, blocks: [...blockIds], connectors };
}
