// The link between a card and the place in the notes it came from.
//
// An anchor is a text snippet plus a hint, not an offset — the note gets edited
// and offsets rot, so the anchor is re-found by matching and only falls back to
// the hint when that fails.

import { activeDeckMatchesMasterOrder } from "../cards/all-cards-edit.js?v=__BUILD__";
import { updateMeta } from "../cards/card-status.js?v=__BUILD__";
import { syncResults } from "../cards/study.js?v=__BUILD__";
import { supabaseClient } from "../cloud/supabase-client.js?v=__BUILD__";
import { loadWebDeck } from "../cloud/web-decks.js?v=__BUILD__";
import { el } from "../core/dom.js?v=__BUILD__";
import { READER_INPUT_EVENTS, notesAutoScrolling, readerActedSince, wheelGestureActive } from "../core/gesture.js?v=__BUILD__";
import { state } from "../core/state.js?v=__BUILD__";
import { DOC_SLOT_NOTEBOOK, activeDocSlot, deckHasPdf } from "../documents/doc-slot.js?v=__BUILD__";
import { flashDocumentHighlight } from "../documents/pdf-highlights.js?v=__BUILD__";
import { captureDocumentSelection, resolveDocumentAnchor } from "../documents/pdf-selection.js?v=__BUILD__";
import { isDocumentViewActive, openDocumentPdfId, scrollToDocumentPage } from "../documents/pdf-view.js?v=__BUILD__";
import { markTextMatches, renderedMarkText, scanMarks } from "../format/highlight.js?v=__BUILD__";
import { locateSelectionInSource, renderedSelectionStrings } from "../format/locate-selection.js?v=__BUILD__";
import { loadDeckFromLibrary, readLocalDeckIndex } from "../library/local-library.js?v=__BUILD__";
import { notesAnchorPlainText } from "./anchor-text.js?v=__BUILD__";
import { scrollTextareaToOffset } from "./caret.js?v=__BUILD__";
import { NOTES_PROGRAMMATIC_SCROLL_MS, isNotesRenderInFlight, markProgrammaticNotesScroll, markProgrammaticNotesSelection } from "./notes-view.js?v=__BUILD__";
import { estimateNotesPageForFraction, isNotesPaged, notesPageCount, notesPageForElement, revealInPagedNotes, revealRangeInPagedNotes } from "./paged-view.js?v=__BUILD__";
import { NOTES_BLOCK_SELECTOR, approximateRawOffsetForBlock, notesBlockForRawOffset } from "./raw-offset.js?v=__BUILD__";
import { currentDeckKey, deferNotesResume, notesReadingLineOffset, setCurrentReadingAnchor, setCurrentReadingAnchorDeckKey, setResumeLanding } from "./scroll-anchor.js?v=__BUILD__";
import { SELECTION_TARGETS, isTargetEditing, notesSelectionRange } from "./selection.js?v=__BUILD__";
import { ensureNotesLazyFractionBuilt, ensureNotesLazyOffsetBuilt, isNotesStreamBusy, notesLazyPlan, notesLazySpanAt, notesTopLevelBlocks, withChunkRendered } from "../render/block-cache.js?v=__BUILD__";
import { noteLinkEntryMatchesId } from "../render/note-links.js?v=__BUILD__";
import { scheduleDeckAutosave } from "../storage/deck-store.js?v=__BUILD__";
import { setStatus, showToast } from "../ui/feedback.js?v=__BUILD__";
import { setViewMode } from "../ui/view-mode.js?v=__BUILD__";
import { hideResumeLoader, showResumeLoader } from "./resume-loader.js?v=__BUILD__";

export function addCardFromNotes(question, answer, noteAnchor = null) {
  const card = {
    // Random suffix: bare Date.now() collides when cards are created from
    // several selections in quick succession.
    id: `card-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    question,
    answer
  };
  // Remember where in these notes the answer came from, so the card can offer
  // a "Go to notes" jump back to that exact spot (see resolveCardNoteAnchor /
  // jumpToNoteForCurrentCard). Only cards distilled from a notes selection get
  // this; a selection made in a card face passes null.
  if (noteAnchor && (noteAnchor.text || noteAnchor.source)) card.noteAnchor = noteAnchor;
  const refreshActive = activeDeckMatchesMasterOrder();
  state.masterCards.push(card);
  if (refreshActive) state.cards.push(card);
  syncResults();
  updateMeta();
  scheduleDeckAutosave();
  showToast(`Card added · ${state.masterCards.length} total`);
  setStatus(state.deckId ? "Card added from notes locally. Sync to update the cloud copy." : "Card added from notes.");
}

// notesAnchorPlainText lives in src/notes/anchor-text.js, a leaf the scroll
// sampler can import without reaching back into this module.

// Snapshot of where the current NOTES selection sits, captured while the
// selection is still live. Returns null for a selection made anywhere other
// than the notes surface (so cards framed from a card face aren't note-linked).
export function captureNotesAnchor() {
  // ── The Document surface ─────────────────────────────────────────────────
  //
  // First, and before the empty-notes guard below: a PDF deck's note is very
  // often empty (it is yours to write in, and the paper is the document), so
  // that guard would refuse every card made from a paper.
  //
  // A document anchor is a coordinate, not a text hint — see the module comment
  // in src/documents/pdf-selection.js for why the reasoning at the top of THIS
  // file inverts for a file that cannot be edited. The `text` is carried
  // alongside anyway: it is what the card preview and the Highlights export
  // show, and it is the fallback if a future pdf.js shifts item indexing.
  if (isDocumentViewActive()) {
    const capture = captureDocumentSelection();
    if (!capture?.text) return null;
    return {
      pdf: { page: capture.anchor.page, item: capture.anchor.item, ch: capture.anchor.ch },
      quads: capture.quads,
      page: capture.page,
      text: capture.text.slice(0, 400),
      source: ""
    };
  }

  const notes = state.notes || "";
  if (!notes.trim()) return null;
  const notesTarget = SELECTION_TARGETS[0]; // { name: "notes", ... }
  if (state.viewMode !== "notes") return null;

  // Raw editor: exact character offsets are available directly.
  if (isTargetEditing(notesTarget)) {
    const { selectionStart, selectionEnd } = notesTarget.edit;
    if (selectionStart === selectionEnd) return null;
    const source = notes.slice(selectionStart, selectionEnd);
    const text = notesAnchorPlainText(source);
    if (!source.trim() && !text) return null;
    return { offset: selectionStart, source: source.slice(0, 400), text: text.slice(0, 400) };
  }

  // Rendered view: locate the selection back in the markdown source for an
  // offset hint; the plain text is the reliable key for re-finding it.
  const range = notesSelectionRange(notesTarget);
  if (!range) return null;
  const sel = renderedSelectionStrings(notesTarget.view);
  const plain = (range.toString() || (sel && sel.asText) || "").trim();
  let offset = null;
  let source = "";
  if (sel) {
    const loc = locateSelectionInSource(notes, sel);
    if (loc) {
      offset = loc.idx;
      source = notes.slice(loc.idx, loc.end);
    }
  }
  if (!plain && !source) return null;
  return { offset, source: source.slice(0, 400), text: plain.slice(0, 400) };
}

// The place, when the words are not in the Notes and not in a PDF's own text:
// the card being studied, or the page a Block is on.
function placeBesideNotes() {
  if (!state.localDeckId && !state.deckId) return null;
  if (state.viewMode === "cards") {
    const cardId = (state.previewCard || state.cards[state.current])?.id;
    return cardId ? { cardId, text: "", source: "" } : null;
  }
  if (!isDocumentViewActive()) return null;
  const node = window.getSelection()?.anchorNode;
  const at = node?.nodeType === Node.TEXT_NODE ? node.parentElement : node;
  const page = Number(at?.closest?.(".pdf-page")?.dataset.pageNumber);
  return page ? { pdf: { page }, page, text: "", source: "" } : null;
}

// Like captureNotesAnchor, but tags the anchor with the deck the notes belong
// to — so a card stored in a DIFFERENT deck (a quick_notes pin) can navigate
// back to the right deck first before searching its notes.
export function captureSourceAnchor() {
  const anchor = captureNotesAnchor() || placeBesideNotes();
  if (!anchor) return null;
  if (anchor.pdf) {
    if (activeDocSlot() === DOC_SLOT_NOTEBOOK) anchor.doc = DOC_SLOT_NOTEBOOK;
    else anchor.pdfId = openDocumentPdfId();
  }
  anchor.deckLocalId = state.localDeckId || null;
  anchor.deckId = state.deckId || null;
  anchor.deckTitle = state.deckTitle || "";
  return anchor;
}

// The open file and no place in it, for what was taken from somewhere that has none —
// an editor, a sheet. Null with no file open.
export function openFileAnchor() {
  return state.localDeckId || state.deckId
    ? { text: "", source: "", deckLocalId: state.localDeckId || null, deckId: state.deckId || null, deckTitle: state.deckTitle || "" }
    : null;
}

// The note anchor to use for a card: its stored anchor, or a content fallback
// when the card's answer text still appears in the notes. Returns null when
// there's nothing to link to.
export function resolveCardNoteAnchor(card) {
  if (!card) return null;
  const stored = card.noteAnchor;
  // A document anchor stands on its own: it points into the PDF, not into the
  // note, so an empty note (the normal state of a PDF deck) is no reason to
  // withhold the jump.
  if (stored?.pdf || Number.isFinite(stored?.pdfPage)) return stored;
  if (stored && (stored.text || stored.source)) {
    // A cross-deck anchor (e.g. a quick_notes pin) points at ANOTHER deck's
    // notes — trust it unconditionally; jumpToNoteForCurrentCard loads that
    // deck before searching. A same-deck anchor only earns the button when this
    // deck actually has notes to jump into.
    if (stored.deckLocalId || stored.deckId) return stored;
    return (state.notes || "").trim() ? stored : null;
  }
  // Content fallback (same deck only): the answer's text still sits in the notes.
  const notes = state.notes || "";
  if (!notes.trim()) return null;
  const plain = notesAnchorPlainText(card.answer);
  if (plain.length < 12) return null;
  if (notesAnchorPlainText(notes).includes(plain)) return { offset: null, source: "", text: plain };
  return null;
}

export function cardHasNoteLink(card) {
  return Boolean(resolveCardNoteAnchor(card));
}

// Character index of the anchor within raw state.notes (for raw-editor jumps),
// or null if it can't be found.
export function resolveRawNoteIndex(anchor) {
  const notes = state.notes || "";
  const needle = anchor.source || anchor.text;
  if (!needle) return null;
  if (anchor.offset != null && notes.slice(anchor.offset, anchor.offset + needle.length) === needle) {
    return anchor.offset;
  }
  let idx = notes.indexOf(needle);
  if (idx === -1 && anchor.text) idx = notes.indexOf(anchor.text);
  return idx === -1 ? null : idx;
}

// Build a DOM Range spanning the anchor text inside the rendered notes view, so
// it can be scrolled to and flashed. Falls back to a shorter prefix when the
// full selection can't be matched verbatim (e.g. the notes were edited since).
// How many pages either side of the estimate the paged text search covers.
// Wider than it needs to be for a good estimate, because being one page short
// means falling through to "not found" and a visible failure, while being two
// pages wide costs a TreeWalker over a few extra screens of a note that is at
// most NOTES_PAGED_MAX_CHARS long by construction.
export const PAGED_SEARCH_PAGES = 2;

// How far either side of the aimed-at block the anchor text is searched for.
// Wide enough to absorb notesBlockForRawOffset's own drift — measured at one to
// two blocks on a 5.2M-char book, because block keys ARE source text, so the
// mapping only drifts by whatever preprocessSpecialBlocks changed — with a
// margin large enough that an edit since the anchor was captured still lands.
// Not wider, because pickMatch resolves a repeated phrase by nearest block and
// a needlessly wide window gives it more wrong copies to choose between.
export const NOTES_ANCHOR_SEARCH_BLOCKS = 128;

// ...and the same window bounded in characters, for a note whose blocks are
// long. Collecting text costs no layout, but indexOf over it is still linear.
export const NOTES_ANCHOR_SEARCH_CHARS = 200000;

export function findRenderedNoteRange(anchor, offset = null) {
  const view = el.notesView;
  const needle = (anchor.text || "").trim();
  if (!view || !needle) return null;

  // When the caller knows the raw offset (the raw→rendered toggle, or a
  // jump-to-anchor), scope the text walk to a window around it instead of
  // flattening the whole (potentially enormous) document. Without an offset
  // (rare), fall back to a full walk.
  //
  // That window is measured in BLOCKS, not pixels, and this is the whole point.
  // It used to be a band of scroll pixels around `fraction * view.scrollHeight`
  // — and on a chunked note scrollHeight is mostly `content-visibility`
  // ESTIMATES, one per block, which are not proportional to how much SOURCE
  // each block holds. So "40% of the way down the pixels" and "40% of the way
  // through the markdown" are two different places on any note whose blocks are
  // not all the same size, which is every real book: short dialogue lines and
  // long descriptive paragraphs estimate to the same height and hold twenty
  // times the text.
  //
  // Measured on a 5.2M-char, 18,060-block fixture with realistic block-size
  // variance, at six positions through the note: the pixel window (~80 blocks
  // wide) missed the block the reader was actually on by between 623 and 2,564
  // BLOCKS, every time. Five of six searches therefore found nothing and the
  // resume warned "Reading position not found in the rendered note"; the sixth
  // was worse — it matched a paragraph six chapters early and landed there
  // silently. That is the bug reported as "the reading position never resumes",
  // and no amount of retrying could have fixed it: every retry re-asked the
  // same question of the same wrong region.
  //
  // notesBlockForRawOffset answers in source-character space (cumulative block
  // KEY lengths), which is exactly the space `offset` is in — the same call
  // scheduleNoteJump already uses to aim, so the search and the aim now agree
  // by construction instead of disagreeing by thousands of blocks. Measured on
  // the same fixture, its answer is within one or two blocks of the truth.
  //
  // It is also free of forced layout. `content-visibility` skips layout and
  // paint, not DOM traversal, so collecting textContent over a run of blocks
  // costs nothing — while choosing that run by pixel band required reading a
  // rect per binary-search probe, which is what un-skipped a streaming book's
  // backlog on every retry (measured at 49 forced layouts / 5.5s).
  //
  // The pixel band survives as the fallback below, for a surface the block
  // cache cannot answer for — and paged mode never used it at all, for a
  // related reason:
  // In paged mode every one of those numbers is a lie: scrollTop is always 0 and
  // scrollHeight === clientHeight, so `centerDoc` is a fraction of ONE viewport
  // and `half` (>= 4000) swallows it whole. The window degenerated to "the whole
  // document", the loop below never broke out of it, and indexOf then took the
  // FIRST occurrence of the phrase anywhere in the note — which is precisely the
  // wrong-copy failure the window exists to prevent. The binary search was
  // invalid there too: paged document order runs along X, so block `bottom`
  // values are not monotonic.
  //
  // The paged equivalent of "a band of pixels around the estimate" is "a band of
  // PAGES around it", which pageWindow below computes instead.
  const paged = offset != null && isNotesPaged();

  const segments = [];
  let full = "";
  const collect = (node) => {
    segments.push({ node, start: full.length });
    full += node.textContent;
  };
  const collectAll = (root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) collect(node);
  };
  // Where each collected BLOCK begins in `full`, and roughly where it sits in
  // the markdown source — so a needle that occurs more than once can be
  // resolved to the copy nearest the position asked for. See pickMatch below.
  const blockMarks = [];
  const collectBlock = (block) => {
    blockMarks.push({ start: full.length, approx: approximateRawOffsetForBlock(view, state.notes || "", block) });
    collectAll(block);
  };

  if (paged) {
    // Pages, like blocks, are non-decreasing in document order, so the same
    // binary-search-then-walk shape applies — just on the other axis. A note in
    // paged mode is at most NOTES_PAGED_MAX_CHARS, so the band can be generous.
    const fraction = Math.max(0, Math.min(1, offset / (state.notes || " ").length));
    const centre = Math.round(fraction * Math.max(0, notesPageCount() - 1));
    const lo = centre - PAGED_SEARCH_PAGES;
    const hi = centre + PAGED_SEARCH_PAGES;
    const blocks = notesTopLevelBlocks(view);
    const pageOf = (i) => notesPageForElement(blocks[i]);
    let low = 0;
    let high = blocks.length - 1;
    let first = blocks.length;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (pageOf(mid) < lo) low = mid + 1;
      else { first = mid; high = mid - 1; }
    }
    for (let i = first; i < blocks.length; i += 1) {
      if (blocks[i].nodeType !== 1) continue;
      if (pageOf(i) > hi) break;
      collectBlock(blocks[i]);
    }
  } else if (offset != null) {
    // Windowed, in block space — see the note above findRenderedNoteRange's
    // window for why this is not a band of pixels.
    // The aim FIRST, then the block list. On a note whose spans are built as
    // they are approached, notesBlockForRawOffset builds the span it lands in —
    // so a list taken before it would be the list from before that span existed,
    // and indexOf would answer -1 for the very block just built for us.
    const aim = notesBlockForRawOffset(view, state.notes || "", offset);
    const blocks = notesTopLevelBlocks(view);
    const aimIndex = aim ? blocks.indexOf(aim) : -1;
    if (aimIndex !== -1) {
      // Grow outward from the aim, alternating sides so the window stays
      // centred on it, and stop at whichever bound is reached first. Both
      // bounds exist because blocks vary enormously: NOTES_ANCHOR_SEARCH_BLOCKS
      // keeps a note of one-line blocks from making the window narrow in
      // characters, NOTES_ANCHOR_SEARCH_CHARS keeps a note of very long ones
      // from making it huge.
      let lo = aimIndex;
      let hi = aimIndex;
      let chars = (blocks[aimIndex].textContent || "").length;
      const room = () => hi - lo + 1 < NOTES_ANCHOR_SEARCH_BLOCKS && chars < NOTES_ANCHOR_SEARCH_CHARS;
      while (room() && (lo > 0 || hi < blocks.length - 1)) {
        if (lo > 0) {
          lo -= 1;
          chars += (blocks[lo].textContent || "").length;
        }
        if (room() && hi < blocks.length - 1) {
          hi += 1;
          chars += (blocks[hi].textContent || "").length;
        }
      }
      for (let i = lo; i <= hi; i += 1) {
        if (blocks[i].nodeType === 1) collectBlock(blocks[i]);
      }
    } else {
      // The block cache can't answer — an unchunked surface it has never
      // rendered, or a note whose blocks have been replaced since. Fall back to
      // the pixel band this used to always use. It is the wrong space (see
      // above), but on a surface small enough for the cache to be missing it is
      // also a surface small enough for the band to cover most of it.
      const fraction = Math.max(0, Math.min(1, offset / Math.max(1, (state.notes || "").length)));
      const centerDoc = fraction * view.scrollHeight;
      const half = Math.max(4000, view.clientHeight * 2);
      const viewTop = view.getBoundingClientRect().top;
      const winTopView = viewTop + (centerDoc - half) - view.scrollTop;
      const winBottomView = viewTop + (centerDoc + half) - view.scrollTop;
      let low = 0;
      let high = blocks.length - 1;
      let first = blocks.length;
      while (low <= high) {
        const mid = (low + high) >> 1;
        if (blocks[mid].getBoundingClientRect().bottom < winTopView) {
          low = mid + 1;
        } else {
          first = mid;
          high = mid - 1;
        }
      }
      for (let i = first; i < blocks.length; i += 1) {
        const block = blocks[i];
        if (block.nodeType !== 1) continue;
        if (block.getBoundingClientRect().top > winBottomView) break;
        collectBlock(block);
      }
    }
  } else {
    collectAll(view);
  }
  if (!segments.length) return null;

  // The NEAREST occurrence, not the first one.
  //
  // Taking the first match in the window is only right when the needle is
  // unique, and in real prose it very often is not — a caret resting
  // mid-paragraph gives a needle like "…to give the block a realistic height",
  // which recurs. Measured on a 390px phone before this: returning from raw mode
  // landed 32 paragraphs early at every scroll position, on exactly that needle.
  // The window narrows the field but its left edge is not the answer; the same
  // lesson is recorded for the source-side search in matchSnippetInSource.
  //
  // "Nearest" is measured in MARKDOWN offsets: each collected block knows
  // roughly where it starts in the source (approximateRawOffsetForBlock), so a
  // match inherits the estimate of the block it fell in and the one closest to
  // the offset asked for wins. With no offset, or no estimates, this degrades to
  // the first match — which is what it always did.
  const pickMatch = (text) => {
    if (!text) return -1;
    const first = full.indexOf(text);
    if (first === -1 || offset == null || !blockMarks.length) return first;
    let best = first;
    let bestDelta = Infinity;
    for (let at = first; at !== -1; at = full.indexOf(text, at + 1)) {
      let mark = null;
      for (let i = 0; i < blockMarks.length && blockMarks[i].start <= at; i += 1) mark = blockMarks[i];
      if (mark?.approx == null) continue;
      const delta = Math.abs(mark.approx - offset);
      if (delta < bestDelta) { bestDelta = delta; best = at; }
    }
    return best;
  };

  let matchStart = pickMatch(needle);
  let matchLen = needle.length;
  if (matchStart === -1) {
    // The rendered text collapses source whitespace differently — retry with a
    // short prefix, which is far likelier to survive verbatim.
    const prefix = needle.slice(0, 40).trim();
    matchStart = pickMatch(prefix);
    if (matchStart === -1) return null;
    matchLen = prefix.length;
  }
  const matchEnd = matchStart + matchLen;

  const locate = (pos) => {
    for (let i = segments.length - 1; i >= 0; i -= 1) {
      if (pos >= segments[i].start) {
        return { node: segments[i].node, offset: pos - segments[i].start };
      }
    }
    return { node: segments[0].node, offset: 0 };
  };

  try {
    const s = locate(matchStart);
    const e = locate(matchEnd);
    const range = document.createRange();
    range.setStart(s.node, Math.min(s.offset, s.node.textContent.length));
    range.setEnd(e.node, Math.min(e.offset, e.node.textContent.length));
    return range;
  } catch (_) {
    return null;
  }
}

// Scroll #notesView to the block containing a given RAW markdown offset — the
// reverse of findRawOffsetForRenderedPoint. Used when leaving raw-edit mode
// (the offset is a caret/scroll position in the textarea) and by the
// cross-device resume feature. Built on findRenderedNoteRange (a text search
// over the rendered DOM) rather than block-index arithmetic, because
// preprocessSpecialBlocks changes string length/structure between raw
// state.notes and what actually gets lexed into rendered blocks — an index
// computed one way wouldn't line up with the other.
// A rough proportional estimate of where `offset` sits in #notesView's
// scroll range — not the final answer, just enough to centre the windowed
// text search (findRenderedNoteRange) near the target. The precise landing
// spot still comes from that text search; the estimate only makes the search
// cheap on a long note (a slice of the DOM instead of the whole thing).
export function estimateNotesScrollForOffset(offset) {
  if (!el.notesView || !Number.isFinite(offset) || !state.notes) return;
  const fraction = Math.max(0, Math.min(1, offset / state.notes.length));
  // Paged mode has no scrollHeight to take a fraction of — the note runs
  // sideways — so the same proportional guess becomes a page number.
  if (estimateNotesPageForFraction(fraction)) return;
  markProgrammaticNotesScroll();
  // Of the SCROLLABLE range, not of scrollHeight. A fraction of the full height
  // overshoots by up to one viewport (fraction 1 asks for a scrollTop the
  // scroller cannot reach and clamps, fraction 0.5 lands half a screen low), and
  // this estimate exists to centre a text-search window on the target.
  const range = Math.max(0, el.notesView.scrollHeight - el.notesView.clientHeight);
  el.notesView.scrollTop = fraction * range;
}

// Puts `block` where rawOffsetForCurrentNotesScroll SAMPLES from, so that a
// round trip is the identity. This used to be scrollIntoView({block:"center"}),
// which centred the target while the sampler read from near the top — so every
// raw<->rendered toggle slid the note by about half a viewport, compounding in
// whichever direction you happened to be toggling.
export function scrollNotesBlockToReadingLine(block, smooth) {
  if (!block || !el.notesView) return;
  // In paged mode there is no reading line to put anything on: the block is
  // either on the page you are looking at or it is not. Turn to its page.
  if (revealInPagedNotes(block)) return;
  const view = el.notesView;
  const delta = block.getBoundingClientRect().top - view.getBoundingClientRect().top;
  const target = view.scrollTop + delta - notesReadingLineOffset(view.clientHeight);
  markProgrammaticNotesScroll(smooth ? 800 : NOTES_PROGRAMMATIC_SCROLL_MS);
  view.scrollTo({ top: Math.max(0, target), behavior: smooth ? "smooth" : "auto" });
}

// ── Aiming at a moving target ───────────────────────────────────────────────
//
// A long note does not know its own height until you get there: diagrams below
// the fold are only drawn as they approach the viewport, images only load then,
// content-visibility chunks swap an estimated height for a real one, and each
// one that arrives pushes everything under it down. So aiming ONCE at where the
// target looks like it is can land thousands of pixels off.
//
// The loop therefore runs to CONVERGENCE rather than to a fixed count. It stops
// when the residual is small enough, when two corrections in a row fail to
// improve it (heights that will not settle — a lazily-loading image below the
// fold — must not spin forever), or when the budget expires.
//
// `residual()` returns the signed pixels still to travel: add it to scrollTop
// and the target sits where it belongs. Returning null abandons the aim, which
// is how a caller says "the thing I was pointing at has left the document".
//
// Shared by the TOC heading jump (which wants the target at the top, under a
// small gap) and the anchor/highlight jump (which wants it centred) — they
// differ only in what they measure, so only `residual` differs.
export const NOTES_AIM_SETTLE_PX = 4;

export const NOTES_AIM_SETTLE_MS = 110;

// When the reader last put a finger, a wheel or a key to the page —
// readerActedSince — lives in src/core/gesture.js, where every surface that
// moves a scroller can ask it.

export async function convergeNotesScroll(residual, budgetMs, { smooth = true } = {}) {
  const view = el.notesView;
  if (!view) return;
  const aim = (delta, behavior) => {
    markProgrammaticNotesScroll(behavior === "smooth" ? 800 : NOTES_PROGRAMMATIC_SCROLL_MS);
    view.scrollTo({ top: Math.max(0, view.scrollTop + delta), behavior });
  };
  const first = residual();
  if (first == null) return;
  const startedAt = performance.now();
  // A resume asks for no animation, and it used to get one anyway: this
  // opened with a smooth scroll unconditionally, so a reopened note glided to
  // the saved block and then snapped the rest of the way with the corrections
  // below — two movements for one landing.
  aim(first, smooth ? "smooth" : "auto");
  const until = performance.now() + budgetMs;
  let best = Infinity;
  let stalled = 0;
  while (performance.now() < until) {
    // A frame first so the scroll and any chunk that just realised are laid out,
    // then a short settle for the smooth scroll and lazily-arriving content.
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, NOTES_AIM_SETTLE_MS)));
    // Never fight a wheel/trackpad scroll the reader is actively driving — a
    // correction here would move the content out from under it, which reads
    // as the view resisting and snapping back. The initial `aim` above is the
    // deliberate navigation (opening a note, a TOC/highlight jump) and still
    // runs regardless; only these follow-up corrections back off.
    if (wheelGestureActive()) return;
    // ...nor the teleprompter while it plays (src/notes/teleprompter.js): the
    // text moving on is not the aim drifting, and a correction would pull it
    // back.
    if (notesAutoScrolling()) return;
    // ...nor a finger. On a phone the reader scrolls by touch, which the wheel
    // test above never sees, so a correction arriving 110ms into their swipe
    // pulled the note back to where the jump had aimed — "I'm going to some
    // place and then to some other place". Any input since this began means the
    // reader has taken the scroller back.
    if (readerActedSince(startedAt)) return;
    const delta = residual();
    if (delta == null) return;
    const left = Math.abs(delta);
    if (left <= NOTES_AIM_SETTLE_PX) return;
    // Not improving: one more correction is worth trying (the first measurement
    // after a smooth scroll is taken mid-flight), two in a row is a stalemate.
    if (left >= best - 1) {
      stalled += 1;
      if (stalled >= 2) return;
    } else {
      stalled = 0;
    }
    best = Math.min(best, left);
    aim(delta, "auto");
  }
}

// How long the anchor/highlight jump keeps correcting. Shorter than the TOC's
// budget: a heading jump usually crosses the whole note, while this one is
// often already close.
export const NOTE_JUMP_BUDGET_MS = 1200;

// How far `range` still is from the middle of the notes viewport, or null if it
// has stopped being measurable.
//
// Measured through withChunkRendered on the range's own BLOCK, because on a
// chunked note the containment sits on the wrapper: a target inside a skipped
// chunk answers with its chunk's box, the same answer all 40 of its neighbours
// give. The range's rect is preferred over the block's — a paragraph that flows
// across a column break or runs several screens long would otherwise centre its
// own midpoint rather than the highlighted words — with the block as the
// fallback for a range the DOM no longer resolves.
export function noteRangeCenterResidual(range, block, view) {
  const target = block || view;
  if (!view || !target?.isConnected) return null;
  return withChunkRendered(target, view, () => {
    const rangeRect = range?.getBoundingClientRect?.();
    const rect = rangeRect && (rangeRect.height || rangeRect.width) ? rangeRect : target.getBoundingClientRect();
    if (!rect.height && !rect.width) return null;
    const viewTop = view.getBoundingClientRect().top;
    return rect.top - viewTop - Math.max(0, (view.clientHeight - rect.height) / 2);
  });
}

// The reading-line twin of noteRangeCenterResidual, for restoring a position
// rather than jumping to one.
//
// Centring is right for a jump to somewhere you weren't — you want the thing you
// asked for in the middle of the screen. It is wrong for putting a reader back
// where they were, because "where they were" was SAMPLED from the reading line
// (rawOffsetForCurrentNotesScroll, via notesReadingLineOffset) and restoring it
// anywhere else is not the identity. Centring a paragraph that was captured
// 64px from the top pushes it a third of a screen down, which puts the block
// ABOVE it on the reading line — so a resume that found its anchor perfectly
// still reopened the reader one block early, every time.
//
// Same measurement path as the centring version, and for the same reason: on a
// chunked note the containment sits on the wrapper, so a target inside a skipped
// chunk answers with its chunk's box unless the chunk is laid out first.
export function noteRangeReadingLineResidual(range, block, view) {
  const target = block || view;
  if (!view || !target?.isConnected) return null;
  return withChunkRendered(target, view, () => {
    const rangeRect = range?.getBoundingClientRect?.();
    const rect = rangeRect && (rangeRect.height || rangeRect.width) ? rangeRect : target.getBoundingClientRect();
    if (!rect.height && !rect.width) return null;
    const viewTop = view.getBoundingClientRect().top;
    return rect.top - viewTop - notesReadingLineOffset(view.clientHeight);
  });
}

export function blockForRange(range) {
  if (!range) return null;
  const startEl = range.startContainer.nodeType === Node.TEXT_NODE
    ? range.startContainer.parentElement
    : range.startContainer;
  return startEl?.closest?.(NOTES_BLOCK_SELECTOR) || startEl;
}

export function scrollRenderedNotesToRawOffset(offset, { smooth = true } = {}) {
  if (offset == null || !el.notesView || el.notesView.hidden) return;
  const notes = state.notes || "";
  // Snap BACK to the start of the line before taking the needle.
  //
  // The needle used to be "the 60 characters after the caret", and a caret
  // resting mid-paragraph makes that a slice of ordinary prose — which in a
  // real note recurs. Measured on a 390px phone: coming back from raw mode
  // landed 32 paragraphs early at every scroll position, because the needle was
  // "rose to give the block a realistic heigh" and the search took a different
  // copy of it. A line start is where a markdown paragraph, heading or list item
  // begins, so the needle taken from there is the distinctive part of the text
  // rather than its middle.
  const lineStart = notes.lastIndexOf("\n", Math.max(0, offset - 1)) + 1;
  const from = Number.isFinite(lineStart) && lineStart >= 0 && lineStart <= offset ? lineStart : offset;
  const forward = notes.slice(from, from + 80).trim();
  const backward = notes.slice(Math.max(0, offset - 60), offset).trim();
  const needle = forward || backward;
  if (!needle) return;

  // No proportional pre-scroll here any more. It used to run unconditionally,
  // "to centre the windowed text search" — but findRenderedNoteRange derives its
  // window from the offset's fraction of scrollHeight in DOCUMENT space and
  // subtracts scrollTop back out, so where the view happens to be scrolled makes
  // no difference to what it searches. The pre-scroll bought nothing and cost a
  // visible jump: the toggle moved once to a proportional guess and then again
  // to the real target, which is what made it feel broken even on a short note
  // where the target had never left the screen.
  const attempt = (retriesLeft) => {
    const block = blockForRange(findRenderedNoteRange({ text: needle }, offset));
    if (block) {
      scrollNotesBlockToReadingLine(block, smooth);
      return;
    }
    // Not found in the window — heights are still settling (images loading), so
    // the offset→position estimate the window was built from was off. Fall back
    // to one full-document search before giving up rather than looping.
    if (retriesLeft > 0) {
      const full = blockForRange(findRenderedNoteRange({ text: needle }));
      if (full) {
        scrollNotesBlockToReadingLine(full, smooth);
        return;
      }
      requestAnimationFrame(() => attempt(retriesLeft - 1));
    }
  };
  requestAnimationFrame(() => attempt(2));
}

// Put a rendered range on screen and (optionally) flash it. Shared by the
// anchor-text jump below and the exact-<mark> jump above it, which differ only
// in how they find the range.
//
// Centred by default: an explicit jump is to somewhere you weren't, so putting
// the target in the middle of the screen is what you want. `align:
// "reading-line"` is the other case — restoring a position rather than jumping
// to one — and see noteRangeReadingLineResidual for why it is not cosmetic.
export function revealRenderedNoteRange(range, { flash = true, smooth = true, align = "center" } = {}) {
  const block = blockForRange(range);
  markProgrammaticNotesScroll(smooth ? 800 : NOTES_PROGRAMMATIC_SCROLL_MS);
  // scrollIntoView WOULD move a paged view — it scrolls the nearest scrollable
  // ancestor, and here that scrolls sideways — but it stops as soon as the
  // target is visible, which leaves the reader mid-page with a column sliced
  // down the middle of the screen. Land on the page boundary instead.
  //
  // From the RANGE, not from `block`. A block that flows across a column break
  // reports the union of its fragments, so paging by the block sent every jump
  // whose target sat in the tail of such a paragraph to the previous page, with
  // the thing it was pointing at off-screen.
  if (!revealRangeInPagedNotes(range)) {
    // Centre it, then KEEP centring it. This used to be a single
    // scrollIntoView({block:"center"}), which aims once against heights that are
    // still estimates below the fold — and on a chunked note it aimed at a
    // target whose chunk had not laid out, where it and all 40 of its
    // neighbours report the same box. Between them that is the "Go to takes me
    // near the highlight but not to it" report. Deliberately not awaited: every
    // caller reads the boolean to decide whether to keep retrying, and the aim
    // has already been issued synchronously by the time this returns.
    const residual = align === "reading-line" ? noteRangeReadingLineResidual : noteRangeCenterResidual;
    convergeNotesScroll(() => residual(range, block, el.notesView), NOTE_JUMP_BUDGET_MS, { smooth });
  }
  if (!flash) return true;
  // The browser's own selection highlight makes the exact span obvious; the
  // block flash draws the eye there first.
  //
  // Declared as OURS before it is made. This is a real Selection and it fires
  // `selectionchange` like any other, so the floating formatting pill used to
  // appear over a span the reader never selected — every "Go to" from the
  // Highlights panel, every card's "Go to notes", every Quick Notes jump ended
  // with a toolbar in the way of the thing you had just asked to be shown.
  markProgrammaticNotesSelection(undefined, range);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  try { sel?.addRange(range); } catch (_) {}
  if (block && block.classList) {
    block.classList.add("note-anchor-flash");
    setTimeout(() => block.classList.remove("note-anchor-flash"), 1800);
  }
  return true;
}

// Jump straight to the Nth <mark> in the rendered notes, no text search at all.
//
// A highlight is a literal <mark>…</mark> pair in state.notes, so the Highlights
// panel already knows each entry's ordinal among all the marks in the source —
// and marked/DOMPurify preserve document order, so the Nth mark in the source is
// the Nth <mark> element in the view. That makes the jump exact, which the text
// search fundamentally cannot be: it takes the FIRST occurrence of the
// highlighted words inside a several-thousand-pixel window, so highlighting a
// phrase that recurs nearby landed on the wrong copy of it.
//
// `markCount` is the gate. A canonical <mark> inside a fenced code block is an
// element too (src/render/code-marks.js lifts it out of the escaped fence text
// and paints it over Prism's tokens as ONE <mark>), so the two counts agree
// there. What can still disagree is a mark the renderer never makes an element
// of — one typed by hand in a non-canonical form, or inside an inline `code`
// span — which the source scan counts and the DOM doesn't, so every ordinal after
// it would be off by one. When the two counts disagree we know nothing about the
// mapping and hand back false so the caller falls back to the text search.
// Every `<mark …>` open tag in `text`, by character offset. The highlights
// panel addresses a highlight by its ORDINAL in state.notes, and preprocess
// leaves a mark tag exactly as it found it, so the same ordinals index the
// prepared text — which is what lets a jump find its highlight in a note most
// of which is not in the DOM.
export const MARK_OPEN_TAG_RE = /<mark\b[^>]*>/g;

// Built on scanMarks (src/format/highlight.js), the one counter every edit
// uses, so an ordinal from here and an ordinal an edit resolves cannot be two
// different numbers.
export function markOpenOffsets(text) {
  return scanMarks(text).map((entry) => entry.start);
}

// Resolve `markIndex` against a note that is built as it is read: work out
// where that mark sits in the prepared text, build the span holding it, and
// count from that span's own first mark. Returns null when the counts disagree
// at all — the caller then falls back to the text search, exactly as it does
// today when the DOM's mark count does not match the source's.
export function lazyNoteMarkNode(view, markIndex, markCount) {
  const plan = notesLazyPlan(view);
  if (!plan) return null;
  const offsets = markOpenOffsets(plan.prepared);
  if (offsets.length !== markCount || markIndex >= offsets.length) return null;
  const at = offsets[markIndex];
  ensureNotesLazyOffsetBuilt(view, at);
  const index = notesLazySpanAt(plan, at);
  const chunk = plan.chunks[index];
  if (!chunk) return null;
  // How many marks the document holds before this span begins — the offset
  // list is sorted, so this is a walk, not a second scan.
  let base = 0;
  while (base < offsets.length && offsets[base] < plan.spans[index].start) base += 1;
  return chunk.querySelectorAll("mark")[markIndex - base] || null;
}

// The inverse of lazyNoteMarkNode: given a <mark> in the rendered note, which
// mark is it in the SOURCE?
//
// Everything that edits a highlight — removeHighlightAt, recolourHighlightAt,
// setHighlightNoteAt — is addressed by source ordinal, by how many <mark> opens
// precede it in state.notes. The mark menu handed those functions a DOM index
// instead (`[...view.querySelectorAll("mark")].indexOf(mark)`), on the
// assumption that the two are the same number. revealNoteMark, twenty lines
// down, exists because they are not: it tests marks.length === markCount before
// it will trust the fast path, and falls back to this machinery when the test
// fails.
//
// It fails on any note long enough to be built as it is read — most of its
// marks are not in the document at all — and the DOM index is then smaller than
// the ordinal by however many marks sit in the chunks above. What that meant is
// that ✕ removed a different highlight from the one that was tapped, and ✎
// opened and then SAVED OVER a different highlight's note. Both were reported.
//
// Returns -1 when the answer cannot be established, which callers must treat as
// "do nothing" rather than as zero.
export function sourceMarkIndexFor(view, mark) {
  if (!view || !mark) return -1;
  const marks = [...view.querySelectorAll("mark")];
  const domIndex = marks.indexOf(mark);
  if (domIndex === -1) return -1;
  const plan = notesLazyPlan(view);
  // An eagerly rendered note holds every one of its marks, so the DOM index IS
  // the ordinal — the case the old code assumed was the only one.
  if (!plan) return domIndex;
  const offsets = markOpenOffsets(plan.prepared);
  if (offsets.length === marks.length) return domIndex;
  // Otherwise: which chunk holds this mark, how many marks the source has
  // before that chunk starts, and how far into the chunk it is.
  const chunkIndex = plan.chunks.findIndex((chunk) => chunk && chunk.contains(mark));
  if (chunkIndex === -1 || !plan.spans[chunkIndex]) return -1;
  let base = 0;
  while (base < offsets.length && offsets[base] < plan.spans[chunkIndex].start) base += 1;
  const within = [...plan.chunks[chunkIndex].querySelectorAll("mark")].indexOf(mark);
  if (within === -1) return -1;
  const index = base + within;
  return index < offsets.length ? index : -1;
}

// sourceMarkIndexFor, checked: the entry it names must hold the words the
// tapped mark shows. A count that agrees can still be wrong — a mark the
// renderer made that the source does not have, and one the source has that the
// renderer did not, cancel out — and what a wrong ordinal did was remove or
// annotate a DIFFERENT highlight from the one pressed. When the words disagree
// the nearest entries either side are tried; when none of them is it, the
// answer is -1 ("do nothing") rather than a guess.
export const MARK_ORDINAL_SEARCH = 3;

export function verifiedSourceMarkIndexFor(view, mark, source = state.notes || "") {
  const index = sourceMarkIndexFor(view, mark);
  if (index < 0) return -1;
  const entries = scanMarks(source);
  const words = renderedMarkText(mark);
  const fits = (i) => entries[i] && markTextMatches(entries[i].inner, words);
  if (fits(index)) return index;
  for (let step = 1; step <= MARK_ORDINAL_SEARCH; step += 1) {
    if (fits(index - step)) return index - step;
    if (fits(index + step)) return index + step;
  }
  return -1;
}

// The rendered <mark> a locator names, or null. Split out of revealNoteMark
// because "which element is this highlight" and "take me to it" are two
// questions, and the highlights pane asks only the first — it lights a
// highlight while the pointer is over its card, which must not scroll the note.
//
// Note that resolving one can BUILD a span of a lazily-rendered note
// (lazyNoteMarkNode), which is the reason this is not a querySelector at the
// call site — and the reason `build` exists. A jump wants the span built,
// because the whole point is to put those words on screen. A hover does not: it
// only wants to tint a mark the reader can already see, and building a span of a
// book to tint something off-screen would be work nobody asked for, on the
// pointer's path, for no visible effect.
export function noteMarkNode(locator, { build = true } = {}) {
  const view = el.notesView;
  if (!view || view.hidden || !locator) return null;
  const { markIndex, markCount } = locator;
  if (!Number.isFinite(markIndex) || markIndex < 0) return null;
  if (!Number.isFinite(markCount)) return null;
  const marks = view.querySelectorAll("mark");
  // The whole-note count is the proof that the DOM and the source agree about
  // what the Nth mark IS. It cannot hold on a note that is built as it is read
  // — most of its marks are not in the document — so there the ordinal is
  // resolved against the SOURCE instead and the span holding it is built.
  if (marks.length === markCount) return marks[markIndex] || null;
  return build ? lazyNoteMarkNode(view, markIndex, markCount) : null;
}

export function revealNoteMark(locator, options) {
  const view = el.notesView;
  if (!view || view.hidden || !locator) return false;
  const node = noteMarkNode(locator);
  if (!node) return false;
  let range;
  try {
    range = document.createRange();
    range.selectNodeContents(node);
  } catch (_) {
    return false;
  }
  return revealRenderedNoteRange(range, options);
}

// Scroll to the anchor and briefly flash it. Handles both rendered and raw
// notes. Returns true when it found and revealed the spot. `flash`/`smooth`
// default to true (every existing caller — a deliberate jump-to-origin click)
// so only an ambient landing (cross-device reading-position resume on load)
// needs to opt out: no flash for something the reader didn't ask to jump to,
// no animated scroll on every deck open.
//
// `locator` is the optional exact-<mark> shortcut described above; the anchor is
// still required, because it's what the raw-editor branch and the fallback text
// search work from.
export function revealNoteAnchor(anchor, { flash = true, smooth = true, resume = false, align } = {}, locator = null) {
  // A resume asks for the reading line without having to say so — that is what
  // makes it a resume. Anything else may still ask explicitly (the in-app back
  // button restores a position too; see nav-history.js).
  const alignment = align || (resume ? "reading-line" : "center");
  const notesTarget = SELECTION_TARGETS[0];
  if (isTargetEditing(notesTarget)) {
    const idx = resolveRawNoteIndex(anchor);
    if (idx == null) return false;
    const len = Math.max(1, (anchor.source || anchor.text || "").length);
    const edit = notesTarget.edit;
    edit.focus();
    edit.setSelectionRange(idx, idx + len);
    // No flash in raw mode: the browser's own selection highlight over
    // setSelectionRange's range already marks the spot. (`flash` still governs
    // the rendered branch below, where there is no selection to see.)
    scrollTextareaToOffset(edit, idx);
    return true;
  }

  if (revealNoteMark(locator, { flash, smooth, align: alignment })) return true;

  const range = findRenderedNoteRange(anchor, anchor.offset);
  if (!range) return false;
  return revealRenderedNoteRange(range, { flash, smooth, align: alignment });
}

// ── Resuming where you were reading ────────────────────────────────────────
//
// How long an ambient resume keeps trying, and how often. Both are far beyond
// what a deliberate jump needs, and deliberately so: a book is STREAMED into the
// document (see streamRenderedBlocks) and its chunk heights settle after that
// again, so for the first few seconds the block the reader wants may not exist
// yet. The old loop gave up after 8 tries at 120ms — about a second — and, being
// an ambient landing, it gave up SILENTLY. On the notes this feature exists for,
// it therefore did nothing at all, every time.
export const NOTE_RESUME_BUDGET_MS = 8000;

export const NOTE_RESUME_RETRY_MS = 150;

// The cadence once the note has FINISHED streaming (isNotesStreamBusy false)
// and the anchor still hasn't resolved. NOTE_RESUME_RETRY_MS's tight 150ms
// cadence exists to track a target that is still MOVING as the book's chunk
// heights settle — legitimate while streaming, since the next attempt really
// might land differently. Once settled, revealNoteAnchor is asking the exact
// same question of a document that is no longer changing, and the answer
// will not change either: measured on a ~4M-char book with an anchor that
// never resolves, the attempts alone (a text search plus a block lookup,
// both of which force layout on whatever content-visibility blocks they
// touch) cost ~4.6s of blocked main thread over the full 8s budget at the
// tight cadence — which is what "open a note, the menu takes seconds to
// respond" turned out to be. This cadence keeps the same 8s "give up"
// threshold — a book that finishes streaming late still gets a fair shot —
// while cutting the number of expensive re-checks roughly 4x.
export const NOTE_RESUME_SETTLED_RETRY_MS = 600;

// A resume is the app moving the reader somewhere they did not ask to go. That
// is welcome as an opening position and unwelcome the moment they start reading,
// so anything that says "I am here now" ends it.
export const READER_INTERRUPTION_EVENTS = READER_INPUT_EVENTS;

// `accept`, when given, decides which of those events count. A resume passes
// readerTakesNoteBack: a tap on the app bar or on a toast is not the reader
// choosing a place in the note.
export function watchForReaderInterruption(onInterrupt = null, accept = null) {
  let interrupted = false;
  const stop = (event) => {
    if (accept && !accept(event)) return;
    interrupted = true;
    cancel();
    onInterrupt?.();
  };
  const cancel = () => {
    READER_INTERRUPTION_EVENTS.forEach((type) => document.removeEventListener(type, stop, true));
  };
  // Input events only, deliberately NOT the scroll event. A note that is still
  // streaming moves its own scrollTop as blocks land above the viewport and as
  // content-visibility chunks swap an estimate for a real height, and every one
  // of those fires `scroll` — so watching for scrolls would have this abandon
  // the resume within a frame or two of starting it, on exactly the long notes
  // it exists for. isProgrammaticNotesScroll cannot rescue that either: its
  // window is 250ms and the settling goes on for seconds. A finger or a wheel
  // is unambiguous.
  READER_INTERRUPTION_EVENTS.forEach((type) => document.addEventListener(type, stop, { capture: true, passive: true }));
  return { interrupted: () => interrupted, cancel };
}

// The keys that move the note. Anything else (a shortcut, Escape, a modifier on
// its own) is not the reader picking a place to read.
const NOTE_SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " ", "Spacebar"]);

export function readerTakesNoteBack(event) {
  if (!event) return true;
  if (event.type === "keydown") return NOTE_SCROLL_KEYS.has(event.key);
  const stage = el.notesStage || el.notesView;
  const target = event.target;
  return Boolean(stage && target && typeof target === "object" && "nodeType" in target && stage.contains(target));
}

// Stands in for the watcher until a resume has put the reader somewhere.
const NOT_WATCHING = Object.freeze({ interrupted: () => false, cancel: () => {} });

// The longest a resume waits for the note to be rendered at all, on the
// slowest phone and the largest book. NOTE_RESUME_BUDGET_MS is counted from
// when the render is done; this caps the whole wait.
export const NOTE_RESUME_MAX_WAIT_MS = 30000;

// How long the note is kept out of sight while a resume waits for it — long
// enough that a book does not flash its contents page before landing, short
// enough that a slow render never leaves a blank screen.
export const NOTE_RESUME_HIDE_MS = 6000;

const NOTES_RESUMING_CLASS = "is-resuming";
let resumeHideTimer = 0;

// ...and, while it is out of sight, what is shown in its place: a loader saying
// where the reader is being taken, with a way to start from the top instead
// (src/notes/resume-loader.js). `loader` is what it needs — the offset being
// resumed to and how to call the resume off.
function setNotesResuming(active, loader = null) {
  clearTimeout(resumeHideTimer);
  resumeHideTimer = 0;
  el.notesView?.classList.toggle(NOTES_RESUMING_CLASS, Boolean(active));
  if (active) {
    showResumeLoader(loader || {});
    resumeHideTimer = setTimeout(() => setNotesResuming(false), NOTE_RESUME_HIDE_MS);
  } else {
    hideResumeLoader();
  }
}

// Cancels the resume currently in flight, or null when there isn't one. See
// the note inside scheduleNoteJump.
let cancelResume = null;

// Switch to the notes view (if needed) and reveal the anchor. setViewMode
// re-renders the notes markdown asynchronously, so retry across a few frames
// before giving up. Two rAFs cover the initial render; the timeout loop is a
// belt-and-braces fallback for slower renders / a just-loaded deck. `options`
// (flash/smooth) is threaded straight through to revealNoteAnchor, as is
// `locator` (the exact-<mark> shortcut used by the Highlights panel).
//
// `options.resume` marks an ambient landing — see the block above.
//
// `options.patient` asks for the SAME generous retry budget as a resume
// (NOTE_RESUME_BUDGET_MS) without the rest of what makes a resume a resume —
// it still reports failure with a status message (the Highlights panel's "Go
// to →", Go to bookmark). Without this, revealNoteMark's exact <mark>-ordinal
// path (see below) silently gives up the instant the target's block hasn't
// streamed into the DOM yet — which on a large book is routine for a mark near
// the end — and falls back to a text search whose windowed estimate can be
// wrong on an unstreamed note. Patience is what lets the exact path win once
// streaming catches up instead of settling for that guess after ~1s.
//
// ── ...and patience is not ownership ─────────────────────────────────────
//
// A patient jump used to ignore the reader: no interruption watcher, and a
// re-aim at the target block on every pass for the whole eight seconds. On an
// imported book, whose markup means the exact words are often not found, that
// was a hard scroll back to the bookmark every 600ms under the reader's
// finger — "when I scroll anywhere else it's resisting and bringing me back".
// Every jump that retries now stands down the moment the reader puts a finger,
// a wheel or a key to the page. The watcher is armed here, inside the press
// that asked for the jump, so that press's own pointerdown/touchstart/keydown
// have already gone by and cannot cancel it.
export function scheduleNoteJump(anchor, options, locator = null) {
  // ── One opinion about where the reader is ─────────────────────────────────
  //
  // A jump the reader ASKED for — Go to, back, a [[link]], a card's "go to
  // notes" — ends any resume still landing. The resume is patient (up to eight
  // seconds while a book streams in) and its interruption watcher only arms
  // after the tap that started the navigation, so the two used to share the
  // scroller: the jump landed, then the resume moved the note to the old
  // reading position, or the other way round.
  if (!options?.resume) cancelResume?.();
  // ── Jumping into the document ────────────────────────────────────────────
  //
  // Everything below this branch is the notes machinery: a text search over
  // rendered markdown, a proportional estimate, a retry loop that waits for a
  // streaming note to catch up. None of it applies to a PDF, and none of it is
  // needed — the anchor already carries the page and the quads already carry
  // the position on it, so this is a scroll and a flash.
  //
  // The one thing that does need patience is the page itself: scrolling to a
  // page is what makes it render, and the quads cannot be measured until it
  // has. So the ratio is applied twice — once from whatever is known now, and
  // once a couple of frames later against the laid-out page.
  const pdfAnchor = anchor?.pdf || (Number.isFinite(anchor?.pdfPage) ? { page: anchor.pdfPage } : null);
  // A spot on the Canvas (`doc: "notebook"`, src/documents/region-card.js) is a
  // page of the Canvas, not of a PDF — the same jump, on the other part.
  const onCanvas = anchor?.doc === DOC_SLOT_NOTEBOOK;
  const hasPaper = onCanvas ? Boolean(state.meta?.notebook || state.meta?.pdf?.notebook) : deckHasPdf(state.meta);
  if (pdfAnchor && hasPaper) {
    const part = onCanvas ? "handwriting" : "document";
    if (state.viewMode !== part) setViewMode(part);
    // The same line revealNoteAnchor already carries for the note surface, so
    // both halves of the split answer "centre it, or put it back?" the same way.
    // Centring is right for a jump to somewhere you weren't; a RESUME must land
    // top-aligned, because its ratio was sampled top-aligned by
    // currentDocumentRatio() and restoring it anywhere else is not the identity.
    const alignment = options?.align || (options?.resume ? "top" : "center");
    const land = () => {
      const resolved = resolveDocumentAnchor(anchor) || { page: pdfAnchor.page, ratio: anchor?.ratio || 0, span: 0 };
      scrollToDocumentPage(resolved.page, Number.isFinite(anchor?.ratio) ? anchor.ratio : resolved.ratio, {
        smooth: options?.smooth !== false,
        // Centred only once the quads have been measured against a laid-out
        // page. This first pass runs before the page exists, where `span` is 0
        // and the ratio is 0 too — centring that would aim half a screen ABOVE
        // the page and correct back down a quarter of a second later, a visible
        // jump in the wrong direction. This pass lands ON the page, which is
        // what makes it lay out; the pass below centres.
        align: resolved.span > 0 ? alignment : "top",
        span: resolved.span
      });
    };
    const startedAt = performance.now();
    land();
    // The page it landed on has had time to render by now, so the quads it
    // carries can be measured and flashed.
    //
    // ...unless the reader has already taken the paper back. The first land is
    // a smooth glide on a phone, and a flick during it used to be answered by
    // this second land pulling the page back to the target.
    setTimeout(() => {
      if (!readerActedSince(startedAt)) land();
      if (options?.flash !== false && locator?.highlightId) flashDocumentHighlight(locator.highlightId);
      options?.onSettled?.();
    }, 260);
    return;
  }
  if (state.viewMode !== "notes") setViewMode("notes");
  const resume = Boolean(options?.resume);
  const patient = resume || Boolean(options?.patient);
  let estimatedOnce = false;
  const scheduledAt = performance.now();
  // Counted from when the note has finished rendering, not from now: a big book
  // can spend most of eight seconds being parsed and streamed in, and a budget
  // that ran out meanwhile gave up without ever having aimed. Pushed forward
  // while the render is busy (see attempt), never past NOTE_RESUME_MAX_WAIT_MS.
  let until = scheduledAt + NOTE_RESUME_BUDGET_MS;
  const waitCap = scheduledAt + NOTE_RESUME_MAX_WAIT_MS;
  // The reader taking over ends the jump there and then — any jump, not only a
  // resume (see "patience is not ownership" above). For a resume that includes
  // the "a resume is landing" gate on reading-position captures, which would
  // otherwise hold until the eight-second budget ran out.
  //
  // ...but a RESUME only listens once it has put the reader somewhere. Until
  // then the screen shows the top of the book, and a touch there (most often
  // the app bar, a toast, or a reader waiting for the place to appear) is not
  // somebody choosing to read the contents page. It used to end the resume
  // there for good — the book stayed at its contents, the next scroll saved
  // that as the place, and the next sync pushed it as the bookmark. A jump the
  // reader asks for (a contents row, Go to bookmark) still ends it at once,
  // through cancelResume.
  const watchReader = () => watchForReaderInterruption(
    resume ? () => { finishResume(); settleOnce(true); } : null,
    resume ? readerTakesNoteBack : null
  );
  let reader = resume ? NOT_WATCHING : watchReader();
  const listenForReader = () => {
    if (reader === NOT_WATCHING && !cancelled && !settled) reader = watchReader();
  };
  // At most one ambient resume, ever. Nobody asks for a resume — two of them
  // are two different opinions about where the reader is, both moving the same
  // scroller for up to eight seconds. There are two schedulers (loadDeckSnapshot
  // and loadWebDeck) and re-opening a deck arms another, so the loops stacked:
  // that is why the reported console shows this warning dozens of times over
  // rather than once, and why their work overlapped on the one note.
  //
  // Resumes only. A deliberate jump (`patient`, the Highlights panel's "Go to",
  // the in-app back button) is something the reader asked for, and asking twice
  // is allowed.
  let cancelled = false;
  let self = null;
  const finishResume = () => {
    if (self && cancelResume === self) {
      cancelResume = null;
      setResumeLanding(false);
      setNotesResuming(false);
    }
  };
  if (resume) {
    cancelResume?.();
    cancelResume = () => {
      cancelled = true;
      reader.cancel();
      finishResume();
    };
    self = cancelResume;
    setResumeLanding(true);
    // Out of sight while the note renders, so a book does not show its
    // contents page and then jump. Only when there is a render to wait for —
    // a note already on screen lands within two frames.
    if (isNotesRenderInFlight() || isNotesStreamBusy()) {
      setNotesResuming(true, {
        offset: anchor?.offset,
        // The reader would rather read from the top than wait: the resume ends
        // as though they had taken the note back — settled first, so the deck
        // open still arms its bookmark capture (see settleOnce), then stopped —
        // and the loader puts them at the top.
        onStartFromTop: () => {
          if (cancelResume !== self) return;
          settleOnce(true);
          cancelResume();
        }
      });
    }
  }
  // ── Settled means "no longer moving the note", however it got there ──────
  //
  // onSettled is how a deck open learns the resume is over (it arms the
  // bookmark capture — see bookmarkResumeSettled). It used to be called only
  // when the resume LANDED, so a reader who touched the note while a book was
  // still landing left it uncalled for the rest of the session: no bookmark
  // was ever taken for that file, and its way back stayed hidden. The reader taking over
  // settles it too. Out of the touch handler, not inside it, and never for a
  // resume a newer one replaced — that deck is not the open one any more.
  let settled = false;
  const settleOnce = (deferred = false) => {
    if (settled || cancelled) return;
    settled = true;
    if (deferred) setTimeout(() => options?.onSettled?.(), 0);
    else options?.onSettled?.();
  };
  const done = () => {
    reader.cancel();
    // Landed without the reader taking over: the place it landed IS the
    // reading position, and the in-memory copy a deck save folds into meta
    // says so — rather than whatever was last captured before the deck opened.
    if (resume && !cancelled && !reader.interrupted()) {
      setCurrentReadingAnchor(anchor);
      setCurrentReadingAnchorDeckKey(currentDeckKey());
    }
    finishResume();
    settleOnce();
  };
  const attempt = (retries) => {
    // A newer resume owns the scroller now.
    if (cancelled) return;
    // The reader took over. Their position is the real one now — and having
    // moved on, they are owed no "couldn't find that spot" either.
    if (reader.interrupted()) return;
    // The reader has gone to another tab while the note was still rendering.
    // Landing now would pull them back to Notes (revealNoteAnchor switches
    // views), so the resume is held, exactly as for a file that opened on
    // Cards, and lands when they come back to Notes (see deferNotesResume).
    if (resume && state.viewMode !== "notes") {
      if (Number.isFinite(anchor?.offset)) deferNotesResume(currentDeckKey(), anchor);
      reader.cancel();
      finishResume();
      settleOnce();
      return;
    }
    // A big note mid-stream has a growing backlog of freshly appended,
    // never-laid-out blocks. Both revealNoteAnchor's text search and the
    // re-aim below it read block geometry, which — same reason notesStreamBusy
    // exists for ui/chrome.js's callers — forces that whole backlog to lay
    // out right here, synchronously, on every single retry. Measured on a
    // ~4M-char book with an anchor that doesn't resolve: 49 forced layouts,
    // 5.5s of blocked main thread, entirely inside this loop — which is what
    // "open a note, the menu takes seconds to respond" turned out to be.
    //
    // Skipped here, not skipped entirely: every exit path below (give up,
    // report, reschedule) still runs exactly as it would otherwise, so a
    // budget that expires mid-stream still reports itself instead of quietly
    // vanishing into this branch. Only the forced-layout work is withheld —
    // once the stream settles, a single unhurried pass lands correctly, and
    // the backlog is gone by then anyway, so nothing already scheduled is
    // wasted by having waited.
    const streaming = isNotesStreamBusy() || isNotesRenderInFlight();
    if (streaming) until = Math.min(waitCap, Math.max(until, performance.now() + NOTE_RESUME_BUDGET_MS));
    if (!streaming) {
      // ── Build the part of the note this jump is aimed at ─────────────────
      //
      // On a note whose spans are built as the reader approaches them, the
      // target of a deliberate jump is by definition somewhere the reader has
      // not been — so its blocks are not in the document and every search below
      // would be searching for text that is not there. This is the explicit
      // "materialise the span I am about to land in" that the retry loop used
      // to get by accident, from a stream that happened still to be running.
      // A no-op on an ordinary note and on a span that is already built.
      if (Number.isFinite(anchor?.offset)) {
        ensureNotesLazyFractionBuilt(el.notesView, anchor.offset / Math.max(1, (state.notes || "").length));
      }
      if (revealNoteAnchor(anchor, options, locator)) { done(); return; }
      // findRenderedNoteRange (inside revealNoteAnchor) does a text search over
      // the rendered DOM. Nudge toward a proportional estimate so the windowed
      // search is centred near the target before retrying.
      //
      // For a resume (and a patient jump) this is also the landing itself, and
      // it is re-aimed on every pass that reaches here rather than once — but
      // only a pass the stream has let through, and the first of those on a
      // block that can be named is the last (see below). That is what "land
      // straight away, then correct" means here. The reader is put roughly in the right chapter
      // within a frame or two and converges on the exact paragraph as the note
      // settles, instead of sitting at the top of a book waiting for a search
      // that has nothing to search yet.
      if (Number.isFinite(anchor?.offset) && !isTargetEditing(SELECTION_TARGETS[0]) && (patient || !estimatedOnce)) {
        estimatedOnce = true;
        // By BLOCK where the block cache can answer, by pixel fraction only as a
        // fallback. See notesBlockForRawOffset: a fraction of scrollHeight is a
        // fraction of a height that is mostly estimates on a note nobody has
        // scrolled through yet, and on a 2.6MB book that put the landing half a
        // million pixels from where the reader actually was.
        const block = notesBlockForRawOffset(el.notesView, state.notes || "", anchor.offset);
        if (block) scrollNotesBlockToReadingLine(block, false);
        else estimateNotesScrollForOffset(anchor.offset);
        // The reader is near their place now, so from here a touch on the note
        // means they have taken it back.
        listenForReader();
        if (resume) setNotesResuming(false);
        // Landed. The note has finished streaming and the block the offset
        // falls in has been put on the reading line — which is the resume, and
        // is measured as the resume by interaction-scale-check (the CONTENT at
        // the reading line, never a scroll offset).
        //
        // What revealNoteAnchor adds on top is the exact paragraph within that
        // block, and it has now been asked once against a document that has
        // stopped changing. Asking again at 600ms intervals for the rest of the
        // eight-second budget cannot answer differently — the note is not
        // moving any more — so the old loop spent the remaining budget
        // re-deriving the same "no" and then reported the resume as failed even
        // though the reader was already in the right place. A resume that
        // cannot find its exact words in a note that has since been edited
        // elsewhere should land on the block and say nothing, which is what
        // this does. The warning below is now only for a resume that could not
        // place itself at all.
        //
        // Converged rather than aimed once, for the same reason the exact path
        // converges (see convergeNotesScroll): a block put on the reading line
        // does not STAY there while the chunks below it swap estimated heights
        // for real ones. The old loop got this for free by re-aiming on every
        // retry; stopping here has to ask for it. Not in paged mode, where
        // scrollNotesBlockToReadingLine has already turned to the block's page
        // and there is no vertical residual to chase.
        //
        // A patient jump stops here too. It used to keep re-aiming at this
        // block every 600ms for the rest of its budget, which on a settled
        // note cannot land anywhere new and could only take the note back from
        // a reader who had started to scroll. The convergence still corrects
        // for the chunks settling, and it yields to the reader's input itself.
        if (patient && block) {
          if (!isNotesPaged()) {
            convergeNotesScroll(() => noteRangeReadingLineResidual(null, block, el.notesView), NOTE_JUMP_BUDGET_MS, { smooth: false });
          }
          done();
          return;
        }
      }
    }
    if (patient) {
      if (performance.now() < until) {
        // Tight cadence while streaming (cheap — the expensive work above is
        // skipped); slower once settled, where a repeat is asking the exact
        // same question of a document that has stopped changing. See
        // NOTE_RESUME_SETTLED_RETRY_MS.
        setTimeout(() => attempt(0), streaming ? NOTE_RESUME_RETRY_MS : NOTE_RESUME_SETTLED_RETRY_MS);
      } else {
        done();
        if (resume) {
          // Never a toast — nobody asked for this jump — but not silent
          // either. "The resume quietly did nothing" was impossible to tell
          // from "there was nothing to resume to".
          console.warn("Reading position not found in the rendered note", anchor?.offset);
        } else if (!options || options.flash !== false) {
          setStatus("Couldn't find that spot in the notes — it may have been edited.", "info");
        }
      }
      return;
    }
    if (retries > 0) setTimeout(() => attempt(retries - 1), 120);
    else {
      reader.cancel();
      if (!options || options.flash !== false) {
        setStatus("Couldn't find that spot in the notes — it may have been edited.", "info");
      }
    }
  };
  requestAnimationFrame(() => requestAnimationFrame(() => attempt(8)));
}

// ── Landing a just-opened deck where the reader left it ────────────────────
//
// The one rule both deck loaders (loadDeckSnapshot and loadWebDeck) follow, so
// the two routes into a deck cannot resume differently:
//
//   • A PAPER position is never landed from here. The document lands it itself
//     (landOnReadingPosition, from its own per-slot record) when it opens; doing
//     it here as well was a second landing, from the shared record, at 0ms and
//     again at 260ms — the paper opened on one page and then jumped to another.
//   • A NOTES position is landed now if the deck opened on Notes, and otherwise
//     held until the reader goes there (see deferNotesResume). It used to switch
//     to Notes to land, taking the reader off the tab the deck had reopened on.
export function resumeOpenedDeck(resumeAt, onSettled = null) {
  // Whatever was held for a deck opened before this one is not this deck's.
  deferNotesResume(null, null);
  const isDocumentPosition = Boolean(resumeAt?.pdf) || Number.isFinite(resumeAt?.pdfPage);
  if (!resumeAt || isDocumentPosition) {
    onSettled?.();
    return;
  }
  if (state.viewMode === "notes") {
    scheduleNoteJump(resumeAt, { flash: false, smooth: false, resume: true, onSettled });
    return;
  }
  deferNotesResume(currentDeckKey(), resumeAt);
  onSettled?.();
}

// True when the currently-loaded deck is the one this anchor came from (so no
// deck switch is needed before jumping).
export function onAnchorSourceDeck(anchor) {
  if (!anchor.deckLocalId && !anchor.deckId) return true; // no deck tag = same deck by construction (in-deck make-card)
  if (anchor.deckLocalId && anchor.deckLocalId === state.localDeckId) return true;
  if (anchor.deckId && anchor.deckId === state.deckId) return true;
  return Boolean(state.localDeckId) && anchorSourceEntry(anchor)?.id === state.localDeckId;
}

// The file an anchor was made in, as this device holds it now — or null.
//
// An anchor carries two names for that file and neither is enough alone. The
// local id is this DEVICE's: after a sign-out and back in, and on every other
// device, the same file has another one. The cloud id is missing from an anchor
// made before the file first synced. What survives both is meta.linkIds — every
// id the file has ever gone by, which is what keeps a [[link]] working across
// devices — so it is asked with the same question a link is.
export function anchorSourceEntry(anchor) {
  if (!anchor?.deckLocalId && !anchor?.deckId) return null;
  const index = readLocalDeckIndex();
  const exact = index.find((entry) => anchor.deckLocalId && entry.id === anchor.deckLocalId)
    || index.find((entry) => anchor.deckId && entry.deckId === anchor.deckId);
  if (exact) return exact;
  const answersTo = (entry, id) => noteLinkEntryMatchesId({ localId: entry.id, deckId: entry.deckId, aliasIds: entry.linkIds }, id);
  return index.find((entry) => answersTo(entry, anchor.deckLocalId) || answersTo(entry, anchor.deckId)) || null;
}

// Opens the file an anchor points into and goes to the spot. `around` wraps the
// file being loaded, for a caller that has already recorded where it came from.
export async function openAnchorSource(anchor, around = (load) => load(), land = scheduleNoteJump) {
  if (onAnchorSourceDeck(anchor)) { land(anchor); return; }
  setStatus("Opening the source file…");
  const entry = anchorSourceEntry(anchor);
  if (entry && (await around(() => loadDeckFromLibrary(entry.id)))) {
    land(anchor);
    return;
  }
  if (anchor.deckId && supabaseClient && navigator.onLine) {
    try {
      await around(() => loadWebDeck(anchor.deckId));
      land(anchor);
    } catch (_) {
      setStatus("Couldn't open the source file for this note.", "error");
    }
    return;
  }
  setStatus("Couldn't open the source file for this note — it isn't available on this device.", "error");
}

export async function jumpToNoteForCurrentCard() {
  const card = state.cards[state.current];
  const anchor = resolveCardNoteAnchor(card);
  if (!anchor) {
    setStatus("This card isn't linked to a spot in the notes.", "error");
    return;
  }

  // A cross-deck anchor (quick_notes pin) opens the source deck first, then
  // jumps. The deck loaders record the back history themselves.
  await openAnchorSource(anchor);
}
