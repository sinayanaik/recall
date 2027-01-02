// The Quick Notes board: a skim view of every quick note, filtered by subject.
//
// Its own screen rather than the card deck, because quick notes are read by
// scanning rather than one at a time.

import { closeAllCardsPanel, goToCard } from "../cards/all-cards-edit.js?v=__BUILD__";
import { isSignedIn, supabaseClient } from "../cloud/supabase-client.js?v=__BUILD__";
import { fetchCardsForDecks } from "../cloud/deck-list.js?v=__BUILD__";
import { CLOUD_TIMEOUT_MS, abortable, withTimeout } from "../cloud/net.js?v=__BUILD__";
import { defaultDeckCategory } from "../core/constants.js?v=__BUILD__";
import { el } from "../core/dom.js?v=__BUILD__";
import { state } from "../core/state.js?v=__BUILD__";
import { escapeHtml } from "../core/text.js?v=__BUILD__";
import { appendCardToLocalLibraryDeck, readLocalDeckIndex } from "../library/local-library.js?v=__BUILD__";
import { openAnchorSource, scheduleNoteJump } from "../notes/anchors.js?v=__BUILD__";
import { flushPendingQuickNoteAnchors, noteAnchorsFromMeta, queuePendingQuickNoteAnchors, resolveMissingQuickNoteSources, saveQuickNoteAnchors, setQnDeckNotesCache, setQuickNoteCardCategory, trimNoteAnchor } from "./anchors.js?v=__BUILD__";
import { applyQuickNoteCategoryOps, cachedUserId, categoryDeleteOp, categoryUpsertOp, ensureLocalQuickNotesSnapshot, flushPendingQuickNoteCategories, generateCategoryId, getQuickNotesDeckId, normalizeCategoryColor, normalizeQuickNoteCategories, quickNoteCategoriesFromMeta, readCachedQuickNoteCategories, readLocalSnapshotByDeckId, writeCachedQuickNoteCategories } from "./categories.js?v=__BUILD__";
import { QUICK_NOTES_DECK_TITLE, QUICK_NOTE_CATEGORIES_CACHE_KEY, QUICK_NOTE_COLOR_PALETTE, QUICK_NOTE_DEFAULT_COLOR, quickNotesDeletedIn } from "./palette.js?v=__BUILD__";
import { closePractise } from "./practise.js?v=__BUILD__";
import { activePdfId, deckPdfById } from "../documents/pdf-multi.js?v=__BUILD__";
import { switchToPdf } from "../documents/pdf-view.js?v=__BUILD__";
import { scheduleDeckAutosave } from "../storage/deck-store.js?v=__BUILD__";
import { setViewMode } from "../ui/view-mode.js?v=__BUILD__";
import { changeWordPlaces, deleteQuickNotes, patchQuickNote, putBackQuickNotes } from "./store.js?v=__BUILD__";
import { fileFinder, placesWithFiles } from "./word-files.js?v=__BUILD__";
import { extraPlacesByNote, firstPlaceKey, newPlaceKey, withoutDeletedAnchors } from "./word-places.js?v=__BUILD__";
import { WORD_CATEGORY, findSavedWord, isWordCard, remarkedAnswer, wholeWordAnswer } from "./words.js?v=__BUILD__";
import { renderWordsBody, renderWordsFilters, wordsSummary } from "./words-tab.js?v=__BUILD__";
import { closeDictionary } from "../dictionary/popup.js?v=__BUILD__";
import { markdownToSafeHtml } from "../render/preprocess.js?v=__BUILD__";
import { numberHeadingsInHtml } from "../notes/heading-numbers.js?v=__BUILD__";
import { mergeCloudCardsIntoSnapshot } from "../sync/cards.js?v=__BUILD__";
import { formatRelativeTime } from "../sync/indicator.js?v=__BUILD__";
import { setStatus, showConfirmModal, showToast } from "../ui/feedback.js?v=__BUILD__";
import { recordNavHistory, refreshNavBack, suppressNavRecording } from "../ui/nav-history.js?v=__BUILD__";
import { lockPageScroll, unlockPageScroll } from "../ui/overlays.js?v=__BUILD__";

// ── Quick Notes board (dedicated skim surface) ───────────────────
// Independent of the active study deck: pulls the quick_notes deck's cards
// straight from the cloud (falling back to the local snapshot offline), so the
// board can be opened at any time without disturbing whatever you're studying.
export const qnBoard = {
  cards: [],       // [{ id, question, answer, status, category, noteAnchor, places, updatedAt, pinnedAt }]
  // Selected category chips: a Set of category ids, plus the literal "none" for
  // uncategorised. Empty means "All". Multi-select, so several subjects can be
  // read side by side.
  filters: new Set(),
  query: "",       // free-text search across note bodies
  // Which of the two lists is up, "notes" or "words" (./words-tab.js), and which
  // words: "all", "learning" or "mastered". Words are quick notes, so both lists
  // are `cards`, told apart by isWordCard.
  tab: "notes",
  wordFilter: "all",
  // The words of one file: its key (./word-files.js), "none" for the ones met
  // outside any, or "" for all. And their order: "new" or "az".
  wordFile: "",
  wordSort: "new",
  loading: false,
  // Why the list may not be all of it: "" (it is), "unreachable", "offline" or
  // "signedout". See QN_PROBLEMS.
  problem: ""
};

// What the board says when it could not read the cloud: over an empty list, and
// over this device's own copy.
const QN_PROBLEMS = {
  unreachable: {
    title: "Couldn't read your quick notes from the cloud",
    body: "Nothing is lost. They will appear here as soon as a sync gets through — or tap Sync Now.",
    line: "Couldn't reach the cloud — showing the notes on this device."
  },
  offline: {
    title: "You're offline, and your quick notes aren't on this device yet",
    body: "They will appear here after the first sync. Anything you pin meanwhile is kept.",
    line: "You're offline — the rest of your notes will appear after the first sync."
  },
  signedout: {
    title: "Your sign-in has lapsed, and your quick notes aren't on this device yet",
    body: "Sign in again and they will appear here.",
    line: "Your sign-in has lapsed — the rest of your notes will appear once you sign in."
  }
};

// A card passes when nothing is selected (All), or when its own category is
// among the selected chips.
export function quickNoteMatchesFilters(card) {
  if (!qnBoard.filters.size) return true;
  const known = card.category && findQuickNoteCategory(card.category);
  return known ? qnBoard.filters.has(card.category) : qnBoard.filters.has("none");
}

// The search box narrows the board before the category filter and the chip
// counts are applied, so the counts always describe what you can actually see.
function pinnedNotes() {
  return qnBoard.cards.filter((c) => !isWordCard(c));
}

export function quickNotesMatchingQuery() {
  const q = qnBoard.query.trim().toLowerCase();
  const notes = pinnedNotes();
  if (!q) return notes;
  return notes.filter((c) =>
    String(c.question || "").toLowerCase().includes(q) ||
    String(c.answer || "").toLowerCase().includes(q)
  );
}

export function findQuickNoteCategory(id) {
  return state.quickNoteCategories.find((c) => c.id === id) || null;
}

// When a note was pinned. It is in the note's id (`card-<ms>-<random>`, minted by
// saveQuickNote), which is the one thing about a note that never changes. The
// board used to sort and date by `updated_at`, and a sync re-stamps that on
// every row it writes — so choosing a category moved a note to the top, and a
// sync could reorder the whole board and call last month's notes "just now".
// A note without such an id (from a package, or made in Cards) has only its
// last change to go by.
export function quickNotePinnedMs(card) {
  const minted = /^card-(\d{13})-/.exec(String(card?.id || ""));
  if (minted) return Number(minted[1]);
  const changed = Date.parse(card?.updatedAt || "");
  return Number.isFinite(changed) ? changed : 0;
}

// One note as the board holds it. `places` is the other files a word is in, by key
// (./word-places.js); a note has none.
function boardCard(card, anchor, places = null) {
  const pinned = quickNotePinnedMs(card);
  return {
    id: String(card.id),
    question: String(card.question || ""),
    answer: String(card.answer || ""),
    status: card.status || null,
    category: card.category || null,
    noteAnchor: anchor || null,
    places: places || null,
    updatedAt: card.updatedAt || null,
    pinnedAt: pinned ? new Date(pinned).toISOString() : null
  };
}

// Newest pins first — a skim board wants the freshest thoughts on top.
export function sortQuickNotes(cards) {
  return cards.sort((a, b) => quickNotePinnedMs(b) - quickNotePinnedMs(a) || String(b.id).localeCompare(String(a.id)));
}

// How many times the cloud has answered. A read of this device alone that was
// overtaken by one of those has nothing to add, and must not replace it.
let cloudReads = 0;

// Merge cloud cards (authoritative for text/category) with the deck's cloud
// meta bag (source anchors) and the local snapshot (offline fallback + anchors
// pinned before anchors were synced).
//
// `cloud: false` reads this device only: right after a sync, which has just put
// the two in agreement.
//
// What could not be read is said in qnBoard.problem, never shown as an empty
// board: "no quick notes yet" over a failed request is indistinguishable, to the
// person reading it, from having lost every one of them.
export async function loadQuickNotesData({ cloud = true } = {}) {
  const cloudReadsBefore = cloudReads;
  const deckId = getQuickNotesDeckId();
  const local = await readLocalSnapshotByDeckId(deckId);
  const localCards = local && Array.isArray(local.snapshot.cards) ? local.snapshot.cards : [];
  const syncedHere = Boolean(local && readLocalDeckIndex().find((e) => e.id === local.localId)?.lastSyncedAt);
  const localAnchors = { ...noteAnchorsFromMeta(local?.snapshot?.meta) };
  for (const card of localCards) if (card.noteAnchor) localAnchors[String(card.id)] = card.noteAnchor;

  let categories = readCachedQuickNoteCategories();
  if (!categories.length && local) categories = quickNoteCategoriesFromMeta(local.snapshot.meta);

  const localPlaces = extraPlacesByNote(localAnchors);
  let cards = localCards.map((c) => boardCard(c, localAnchors[String(c.id)], localPlaces.get(String(c.id))));
  let problem = "";

  if (cloud && deckId && !(supabaseClient && isSignedIn && navigator.onLine)) {
    // This device's copy is the board while there is no way to ask — unless it
    // has never had one.
    if (!syncedHere) problem = navigator.onLine ? "signedout" : "offline";
  } else if (cloud && deckId) {
    try {
      // Deliver pending offline meta edits BEFORE the read below, because that
      // read treats the cloud row as authoritative. Reading first would show the
      // pre-offline categories, and the next edit from the board would then
      // write that stale list back and clear the pending record — losing the
      // offline edit permanently. Same ordering rule as reconcileAllDecks.
      await flushPendingQuickNoteCategories();
      await flushPendingQuickNoteAnchors();

      // The same reader a sync uses: paged, and it THROWS on an error or a short
      // answer rather than handing back part of the list.
      const [deckRes, byDeck] = await Promise.all([
        withTimeout(
          abortable((signal) => supabaseClient.from("decks").select("meta").eq("id", deckId).maybeSingle().abortSignal(signal)),
          CLOUD_TIMEOUT_MS,
          "read quick notes"
        ),
        fetchCardsForDecks([deckId], "id, deck_id, question, answer, status, category, position, updated_at")
      ]);
      if (deckRes.error) throw deckRes.error;
      const cloudMeta = deckRes.data?.meta || {};
      const cloudAnchors = noteAnchorsFromMeta(cloudMeta);
      // Merged, not replaced. Pins are local writes now, so a note made since
      // the last sync exists only on this device — reading the cloud straight
      // into the board would make it disappear the moment you opened the
      // board, which is exactly the bug the pull-side merge exists to stop.
      const { cards: mergedCards } = mergeCloudCardsIntoSnapshot(
        local?.snapshot || { cards: localCards },
        byDeck.get(deckId) || [],
        new Date().toISOString(),
        { deletedOnPurpose: quickNotesDeletedIn(cloudMeta, local?.snapshot?.meta) }
      );
      // Both sides' places, less what either has taken away.
      const places = extraPlacesByNote(withoutDeletedAnchors({ ...localAnchors, ...cloudAnchors }, quickNotesDeletedIn(cloudMeta, local?.snapshot?.meta)));
      // Cloud anchor first (works on every device), local snapshot second.
      cards = mergedCards.map((c) => boardCard(c, cloudAnchors[String(c.id)] || c.noteAnchor || localAnchors[String(c.id)], places.get(String(c.id))));
      // The cloud deck row is authoritative whenever we could read it —
      // including when it comes back empty. Preferring the local cache on an
      // empty cloud set meant deleting your last category on another device
      // never propagated: the stale cache kept resurrecting it here.
      if (deckRes.data) categories = quickNoteCategoriesFromMeta(cloudMeta);

      // Repair pins made before anchors were synced: any anchor this device
      // still has locally but the cloud doesn't gets pushed up once, so the
      // source button comes back here and appears on other devices too.
      const backfill = {};
      for (const card of cards) {
        if (cloudAnchors[card.id]) continue;
        const trimmed = trimNoteAnchor(localAnchors[card.id]);
        if (trimmed) backfill[card.id] = trimmed;
      }
      for (const card of cards) {
        for (const [key, place] of Object.entries(card.places || {})) if (!cloudAnchors[key]) backfill[key] = place;
      }
      if (Object.keys(backfill).length) saveQuickNoteAnchors(backfill);
    } catch (error) {
      console.warn("Quick notes cloud load failed; using this device's copy", error);
      problem = "unreachable";
    }
  }

  // The cloud was read, and this device with it, while this read only the device.
  if (!cloud && cloudReads !== cloudReadsBefore) return;
  if (cloud) cloudReads += 1;
  state.quickNoteCategories = normalizeQuickNoteCategories(categories);
  writeCachedQuickNoteCategories(state.quickNoteCategories);
  qnBoard.cards = sortQuickNotes(cards);
  qnBoard.problem = problem;
}

// A sync has just finished (src/sync/reconcile.js). An open board shows what it
// brought without being closed and opened again — and a board that could not be
// read fills in. Left alone under an open menu, and not repainted at all when
// nothing moved, so a background sync is never felt.
export async function refreshQuickNotesBoardAfterSync() {
  if (!el.quickNotesBoard || qnBoard.loading) return;
  if (el.quickNotesBoard.hidden) { await readWordsAgain(); return; }
  if (document.querySelector(".qn-cat-menu")) return;
  const before = JSON.stringify([qnBoard.cards, qnBoard.problem, state.quickNoteCategories]);
  await loadQuickNotesData({ cloud: false });
  if (el.quickNotesBoard.hidden) return;
  if (JSON.stringify([qnBoard.cards, qnBoard.problem, state.quickNoteCategories]) === before) return;
  repaintQuickNotesBoard();
  announceWords();
}

// ── The words, for whoever else shows them ──────────────────────────────────
//
// The board is one view of them. A file's own list (src/panels/drawer-words.js) and
// the underlines in its text (src/dictionary/saved-marks.js) are others, and are up
// when the board never has been. All of them read qnBoard.cards, and are told here
// when a word changes.
const wordListeners = new Set();
let wordsRead = null; // the read under way or done; null before the first

export function onWordsChange(listener) {
  wordListeners.add(listener);
}

function announceWords() {
  for (const listener of wordListeners) listener();
}

// Repaints every list of words that is up, the board's among them.
export function repaintWords() {
  if (!el.quickNotesBoard.hidden) repaintQuickNotesBoard();
  announceWords();
}

// Resolves once qnBoard.cards holds this device's words. No network: whoever wants
// the cloud's as well opens the board.
export function ensureWordsRead() {
  if (!getQuickNotesDeckId()) return Promise.resolve();
  wordsRead ||= loadQuickNotesData({ cloud: false }).catch((error) => {
    wordsRead = null;
    throw error;
  });
  return wordsRead;
}

// After a sync. Nothing to do when nothing has asked for the words yet.
async function readWordsAgain() {
  if (!wordsRead) return;
  const before = JSON.stringify(qnBoard.cards.filter(isWordCard));
  await loadQuickNotesData({ cloud: false });
  if (JSON.stringify(qnBoard.cards.filter(isWordCard)) !== before) announceWords();
}

// Paint again without losing the reader's place in the list.
export function repaintQuickNotesBoard() {
  const top = el.qnBody.scrollTop;
  renderQuickNotesBoard();
  el.qnBody.scrollTop = top;
}

// Everything the board remembers, dropped: signing out, or another account
// signing in. See resetLocalLibrary in src/boot.js.
export function forgetQuickNotesBoard() {
  if (el.quickNotesBoard && !el.quickNotesBoard.hidden) closeQuickNotesBoard();
  qnBoard.cards = [];
  qnBoard.filters.clear();
  qnBoard.query = "";
  qnBoard.problem = "";
  qnBoard.tab = "notes";
  qnBoard.wordFilter = "all";
  qnBoard.wordFile = "";
  wordsRead = null;
  closePractise();
  closeDictionary();
  announceWords();
  state.quickNoteCategories = [];
  setQnDeckNotesCache(null);
  setQnReturnState(null);
  try { localStorage.removeItem(QUICK_NOTE_CATEGORIES_CACHE_KEY); } catch (_) {}
}

export function quickNoteCounts(cards = quickNotesMatchingQuery()) {
  const counts = { all: cards.length, none: 0 };
  for (const cat of state.quickNoteCategories) counts[cat.id] = 0;
  for (const card of cards) {
    if (card.category && counts[card.category] !== undefined) counts[card.category] += 1;
    else counts.none += 1;
  }
  return counts;
}

// The chips ARE the category navigation now that the board is one flat grid:
// each toggles independently, so you can read two or three subjects together.
// "All" is simply the state where nothing is selected.
export function renderQuickNotesFilters(cards = quickNotesMatchingQuery()) {
  const counts = quickNoteCounts(cards);
  const chip = (key, label, color) => {
    const selected = key === "all" ? !qnBoard.filters.size : qnBoard.filters.has(key);
    const dot = color ? `<span class="qn-chip-dot" style="background:${color}"></span>` : "";
    // The chip wears its category's colour while selected, so the active
    // filters and the cards they let through read as the same thing.
    const style = color ? ` style="--qn-accent:${color}"` : "";
    return `<button type="button" class="qn-chip${selected ? " is-active" : ""}"${style}` +
      ` data-qn-filter="${escapeHtml(key)}" aria-pressed="${selected}">` +
      `${dot}${escapeHtml(label)} <span class="qn-chip-count">${counts[key] || 0}</span></button>`;
  };
  let html = chip("all", "All");
  for (const cat of state.quickNoteCategories) html += chip(cat.id, cat.name, cat.color);
  html += chip("none", "Uncategorized");
  el.qnFilters.innerHTML = html;
}

export function renderQnCard(card) {
  const cat = card.category ? findQuickNoteCategory(card.category) : null;
  // The category colour drives the whole card (tint, border, badge) via this
  // one custom property — uncategorised cards fall back to a neutral treatment.
  const accent = cat ? cat.color : "var(--qn-neutral)";
  const anchor = card.noteAnchor;
  // A recovered anchor is a best guess (matched by text), so say so on hover
  // rather than promising it's exactly where you pinned from.
  const hint = anchor && anchor.guessed
    ? "Best match — found by searching your files' notes"
    : "Go to where this was pinned";
  const source = anchor && (anchor.deckTitle || anchor.deckId || anchor.deckLocalId)
    ? `<button type="button" class="qn-card-source" data-qn-jump="${escapeHtml(card.id)}" title="${escapeHtml(hint)}">&#8618; ${escapeHtml(anchor.deckTitle || "source")}</button>`
    : "";
  const catLabel = cat
    ? `<span class="qn-chip-dot" style="background:${cat.color}"></span>${escapeHtml(cat.name)}`
    : `<span class="qn-chip-dot qn-dot-empty"></span><span class="qn-card-cat-empty">Set category</span>`;
  const when = formatRelativeTime(card.pinnedAt || card.updatedAt);
  const time = when ? `<time class="qn-card-time" datetime="${escapeHtml(card.pinnedAt || card.updatedAt || "")}">${escapeHtml(when)}</time>` : "";
  const classes = `qn-card${cat ? "" : " qn-card-uncat"}`;
  return `<article class="${classes}" data-qn-card="${escapeHtml(card.id)}" style="--qn-accent:${accent}">
    <div class="qn-card-top">
      <button type="button" class="qn-card-cat-btn" data-qn-cat-btn="${escapeHtml(card.id)}" aria-haspopup="true" title="Change category">${catLabel}<span class="qn-caret" aria-hidden="true">&#9662;</span></button>
      ${time}
    </div>
    <div class="qn-card-body">${numberHeadingsInHtml(markdownToSafeHtml(card.question || ""))}</div>
    <div class="qn-card-foot">
      ${source}
      <button type="button" class="qn-card-copy" data-qn-copy="${escapeHtml(card.id)}" title="Copy this note" aria-label="Copy this note">&#128203;</button>
      <button type="button" class="qn-card-copy qn-card-delete" data-qn-delete="${escapeHtml(card.id)}" title="Delete this note" aria-label="Delete this note">&#128465;</button>
    </div>
  </article>`;
}

export function updateQnSummary(matching = quickNotesMatchingQuery()) {
  const total = pinnedNotes().length;
  const cats = state.quickNoteCategories.length;
  if (qnBoard.problem && qnBoard.cards.length) {
    el.qnSummary.textContent = QN_PROBLEMS[qnBoard.problem].line;
    return;
  }
  if (qnBoard.tab === "words") {
    el.qnSummary.textContent = wordsSummary();
    return;
  }
  if (!total) {
    el.qnSummary.textContent = "Pinned snippets across all your files, at a glance.";
    return;
  }
  if (qnBoard.query.trim()) {
    el.qnSummary.textContent = `${matching.length} of ${total} note${total === 1 ? "" : "s"} match your search.`;
    return;
  }
  const uncategorized = quickNoteCounts(pinnedNotes()).none;
  const tail = uncategorized ? ` · ${uncategorized} to sort` : "";
  el.qnSummary.textContent = `${total} note${total === 1 ? "" : "s"} across ${cats} categor${cats === 1 ? "y" : "ies"}${tail}.`;
}

// Masonry pass: give every card a row span equal to its own rendered height, so
// a short note doesn't reserve the height of the tallest card in its row. The
// grid is 1px rows (see .qn-grid) and the 12px gap is the card's margin-bottom.
export function layoutQuickNotesGrid(retries = 3) {
  const grid = el.qnBody?.querySelector(".qn-grid");
  if (!grid) return;
  const gap = 12;
  const cards = [...grid.children];
  // Zero heights mean the grid hasn't been laid out yet (the board was still
  // hidden when this ran). Retry on the next frame rather than burning in a
  // wrong span — a bounded retry so a permanently-hidden board can't spin.
  if (cards.length && cards.every((card) => !card.getBoundingClientRect().height)) {
    if (retries > 0) requestAnimationFrame(() => layoutQuickNotesGrid(retries - 1));
    return;
  }
  for (const card of cards) {
    const height = card.getBoundingClientRect().height;
    if (!height) continue;
    card.style.gridRowEnd = `span ${Math.max(1, Math.ceil(height) + gap)}`;
  }
  grid.classList.add("is-measured");
}

// Cards change height when the window resizes (text rewraps) or when late
// content lands (images, fonts, KaTeX), so re-measure on both.
export let qnCardResizeObserver = null;

export function observeQuickNotesGrid() {
  const grid = el.qnBody?.querySelector(".qn-grid");
  if (!grid || typeof ResizeObserver === "undefined") return;
  if (!qnCardResizeObserver) {
    // rAF-batched: one relayout per frame no matter how many cards report.
    let queued = false;
    qnCardResizeObserver = new ResizeObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; layoutQuickNotesGrid(); });
    });
  }
  qnCardResizeObserver.disconnect();
  for (const card of grid.children) qnCardResizeObserver.observe(card);
}

// The tab that is lit, how many are on each, and what the search box searches.
function paintQnTabs() {
  const words = qnBoard.cards.filter(isWordCard).length;
  const counts = { notes: qnBoard.cards.length - words, words };
  el.qnTabs?.querySelectorAll("[data-qn-tab]").forEach((tab) => {
    const on = tab.dataset.qnTab === qnBoard.tab;
    tab.classList.toggle("is-active", on);
    tab.setAttribute("aria-selected", String(on));
    tab.tabIndex = on ? 0 : -1;
    tab.querySelector(".qn-chip-count").textContent = qnBoard.loading ? "…" : counts[tab.dataset.qnTab];
  });
  const onWords = qnBoard.tab === "words";
  el.qnSearch.placeholder = onWords ? "Search or look up…" : "Search notes…";
  el.qnSearch.setAttribute("aria-label", onWords ? "Search your words, or look one up" : "Search quick notes");
  // Words have no categories: they are learnt, not filed.
  el.qnManageBtn.hidden = onWords;
}

// Notes ⇄ Words. The search goes with the list it was typed for.
export function setQuickNotesTab(tab) {
  if (qnBoard.tab === tab) return;
  closeQnCatMenu();
  qnBoard.tab = tab;
  qnBoard.query = "";
  if (el.qnSearch) el.qnSearch.value = "";
  renderQuickNotesBoard();
  el.qnBody.scrollTop = 0;
}

export function renderQuickNotesBoard() {
  const onWords = qnBoard.tab === "words";
  const matching = quickNotesMatchingQuery();
  paintQnTabs();
  if (onWords) renderWordsFilters();
  else renderQuickNotesFilters(matching);
  updateQnSummary(matching);

  if (qnBoard.loading) {
    el.qnBody.innerHTML = `<div class="qn-empty">Loading your quick notes&#8230;</div>`;
    return;
  }
  if (!qnBoard.cards.length && qnBoard.problem) {
    const { title, body } = QN_PROBLEMS[qnBoard.problem];
    el.qnBody.innerHTML = `<div class="qn-empty"><p class="qn-empty-title">${escapeHtml(title)}</p><p>${escapeHtml(body)}</p></div>`;
    return;
  }
  if (onWords) {
    renderWordsBody();
    return;
  }
  if (!pinnedNotes().length) {
    el.qnBody.innerHTML = `<div class="qn-empty"><p class="qn-empty-title">No quick notes yet</p><p>Select text anywhere in a file's notes and tap &#128204; to pin it here for a quick skim later.</p></div>`;
    return;
  }

  // One flat, newest-first grid — never grouped by category. Grouping meant a
  // card physically jumped to another section the moment you categorised it,
  // which loses your place; here it stays exactly where it is and only its
  // colour changes.
  const visible = matching.filter(quickNoteMatchesFilters);
  if (visible.length) {
    el.qnBody.innerHTML = `<div class="qn-grid">${visible.map(renderQnCard).join("")}</div>`;
    layoutQuickNotesGrid();
    observeQuickNotesGrid();
    return;
  }
  el.qnBody.innerHTML = qnBoard.query.trim()
    ? `<div class="qn-empty"><p class="qn-empty-title">No matches</p><p>Nothing here matches &ldquo;${escapeHtml(qnBoard.query.trim())}&rdquo;.</p></div>`
    : `<div class="qn-empty">No notes in the selected categories.</div>`;
}

// ── Quick Notes return state ─────────────────────────────────────
// The board's slice of a history location (filters/search/scroll, and the note
// you opened from it). Set by goToNavLocation from the recorded location, then
// consumed by the next board render. See currentNavLocation.
export let qnReturnState = null;

// Setter: an imported binding is read-only, and this is written both from the
// Quick Notes board below and from ui/nav-history.js when Back restores it.
export function setQnReturnState(value) {
  qnReturnState = value;
}

// Put the board back the way it was and mark the note you left from, so it's
// obvious where you were.
export function restoreQnReturnState() {
  if (!qnReturnState) return;
  const { cardId, scrollTop } = qnReturnState;
  setQnReturnState(null);
  el.qnBody.scrollTop = scrollTop || 0;
  // cardId is only set when the board was left by opening a note from it — a
  // board recorded any other way has no card to point at.
  if (!cardId) return;
  showBoardCard(cardId);
}

// Brings one note or word of a list into view and lights it for a moment. Returns it.
export function showCardIn(root, cardId) {
  const card = root.querySelector(`[data-qn-card="${CSS.escape(cardId)}"]`);
  if (!card) return null;
  card.scrollIntoView({ block: "nearest" });
  card.classList.add("is-returned");
  setTimeout(() => card.classList.remove("is-returned"), 1600);
  return card;
}

const showBoardCard = (cardId) => showCardIn(el.qnBody, cardId);

// `tab` opens it on Words; `showCard` finds one note or word on it, which is
// where "In your Words" on the dictionary card goes.
export async function openQuickNotesBoard({ restore = false, tab = "notes", showCard = "" } = {}) {
  if (!getQuickNotesDeckId()) {
    setStatus("Sign in to use quick notes.", "error");
    return;
  }
  // Already here: only the tab and the place change.
  if (!restore && showCard && !el.quickNotesBoard.hidden) {
    qnBoard.query = el.qnSearch.value = "";
    qnBoard.wordFilter = "all";
    qnBoard.wordFile = "";
    qnBoard.tab = tab;
    renderQuickNotesBoard();
    showBoardCard(showCard);
    return;
  }
  closeAllCardsPanel();
  // A navigation door — remember the deck the user is leaving behind.
  recordNavHistory();
  lockPageScroll();
  el.quickNotesBoard.hidden = false;
  refreshNavBack(); // arrived — now the button knows where "here" is
  const returning = restore && qnReturnState;
  if (returning) {
    // Coming back from a source jump — keep the view the user left behind.
    qnBoard.query = qnReturnState.query;
    qnBoard.filters = new Set(qnReturnState.filters);
    qnBoard.tab = qnReturnState.tab || "notes";
    qnBoard.wordFilter = qnReturnState.wordFilter || "all";
    qnBoard.wordFile = qnReturnState.wordFile || "";
  } else {
    // A fresh open starts clean — a stale search or chip selection from last
    // time would look like missing notes.
    qnBoard.query = "";
    qnBoard.filters.clear();
    qnBoard.tab = tab;
    qnBoard.wordFilter = "all";
    qnBoard.wordFile = "";
    setQnReturnState(null);
  }
  if (el.qnSearch) el.qnSearch.value = qnBoard.query;
  // Deck notes may have changed since the last open — rebuild the search index.
  setQnDeckNotesCache(null);
  qnBoard.loading = true;
  renderQuickNotesBoard();
  try {
    await loadQuickNotesData();
    wordsRead = Promise.resolve();
  } finally {
    qnBoard.loading = false;
    renderQuickNotesBoard();
    announceWords();
    if (returning) restoreQnReturnState();
    else if (showCard) showBoardCard(showCard);
  }
  // Deliberately not awaited: the board is already usable, and recovering the
  // missing source links repaints them a moment later.
  resolveMissingQuickNoteSources().catch((error) =>
    console.warn("Could not recover quick-note sources", error)
  );
}

export function closeQuickNotesBoard() {
  closeQnCatMenu();
  closeQnCatModal();
  el.quickNotesBoard.hidden = true;
  unlockPageScroll();
  // Closing changes where "here" is, which changes whether back has anywhere
  // to go (the deck below is usually the newest history entry).
  refreshNavBack();
}

// Jump from a board card to the notes spot it was pinned from (may live in a
// different deck), closing the board first. Mirrors jumpToNoteForCurrentCard.
// `placeKey` names one of a word's other places (./word-places.js).
export async function jumpToQuickNoteSource(cardId, placeKey = "") {
  const card = qnBoard.cards.find((c) => String(c.id) === String(cardId));
  const anchor = card && (card.places?.[placeKey] || card.noteAnchor);
  if (!anchor) {
    setStatus("This note isn't linked to a source spot.", "info");
    return;
  }
  // Record the board itself, WHILE it's still open and tagged with the note
  // being opened, so back returns to this exact card. The deck loads below are
  // part of this same navigation — they must not record on top of it.
  // Pressed in a file's own list of words, there is no board to leave or go back to.
  const fromBoard = !el.quickNotesBoard.hidden;
  if (fromBoard) {
    recordNavHistory({ cardId });
    closeQuickNotesBoard();
  }
  await openAnchorSource(anchor, fromBoard ? suppressNavRecording : undefined, landOnSource);
}

// The file is open: now the card, the right one of its PDFs, or the passage.
async function landOnSource(anchor) {
  if (anchor.cardId) {
    setViewMode("cards");
    // A card deleted since leaves the file's Cards open, which is as near as it gets.
    if (state.masterCards.some((card) => String(card.id) === anchor.cardId)) goToCard(anchor.cardId);
    return;
  }
  if (anchor.pdfId && deckPdfById(state.meta, anchor.pdfId) && activePdfId(state.meta) !== anchor.pdfId) {
    if (state.viewMode === "document") await switchToPdf(anchor.pdfId);
    else {
      state.meta = { ...state.meta, pdfActiveId: anchor.pdfId };
      scheduleDeckAutosave();
    }
  }
  // Only the file is known: a word looked up in an editor. It is open.
  if (!anchor.text && !anchor.source && !anchor.pdf && !Number.isFinite(anchor.pdfPage) && !Number.isFinite(anchor.offset)) return;
  scheduleNoteJump(anchor);
}

// Delete one note. Undo puts it back exactly as it was — same place, category
// and source link — whether or not a sync has carried the deletion meanwhile.
export async function deleteQuickNote(cardId) {
  const card = qnBoard.cards.find((c) => String(c.id) === String(cardId));
  if (!card) return;
  const removed = await deleteQuickNotes([card.id], [card]);
  if (!removed.length) {
    showToast(`Couldn't delete that ${isWordCard(card) ? "word" : "note"} — nothing was changed`, "error");
    return;
  }
  qnBoard.cards = qnBoard.cards.filter((c) => String(c.id) !== String(card.id));
  repaintQuickNotesBoard();
  if (isWordCard(card)) announceWords();
  // Named, so that deleting a second note gets a message (and an Undo) of its own:
  // two identical toasts are shown as one.
  const text = card.question.replace(/\s+/g, " ").trim();
  showToast(`Deleted “${text.length > 40 ? `${text.slice(0, 39)}…` : text}”`, "info", {
    action: {
      label: "Undo",
      onClick: async () => {
        if (!(await putBackQuickNotes(removed))) return;
        if (!qnBoard.cards.some((c) => String(c.id) === String(card.id))) qnBoard.cards = sortQuickNotes([...qnBoard.cards, card]);
        repaintQuickNotesBoard();
        if (isWordCard(card)) announceWords();
      }
    }
  });
}

// Copy a note's text straight to the clipboard — the most common thing to want
// from a board you're skimming.
export async function copyQuickNote(cardId, button) {
  const card = qnBoard.cards.find((c) => String(c.id) === String(cardId));
  if (!card) return;
  const text = [card.question, card.answer].filter((part) => String(part || "").trim()).join("\n\n");
  try {
    await navigator.clipboard.writeText(text);
    if (button) {
      button.classList.add("is-copied");
      setTimeout(() => button.classList.remove("is-copied"), 1000);
    }
    showToast("Note copied");
  } catch (error) {
    console.warn("Clipboard write failed", error);
    showToast("Couldn't copy the note", "error");
  }
}

// ── Floating category picker (assign a category to one card) ──────
export function closeQnCatMenu() {
  document.querySelectorAll(".qn-cat-menu").forEach((m) => m.remove());
  document.removeEventListener("click", qnCatMenuOutside, true);
  document.removeEventListener("keydown", qnCatMenuEsc, true);
}

export function qnCatMenuOutside(e) {
  if (!e.target.closest(".qn-cat-menu") && !e.target.closest("[data-qn-cat-btn]")) closeQnCatMenu();
}

export function qnCatMenuEsc(e) { if (e.key === "Escape") closeQnCatMenu(); }

export function openQnCatMenu(cardId, btn) {
  const already = document.querySelector(`.qn-cat-menu[data-card="${CSS.escape(String(cardId))}"]`);
  closeQnCatMenu();
  if (already) return; // second click on the same button closes it
  const card = qnBoard.cards.find((c) => String(c.id) === String(cardId));
  if (!card) return;

  const menu = document.createElement("div");
  menu.className = "qn-cat-menu";
  menu.dataset.card = String(cardId);
  const item = (id, name, color) => {
    const active = (card.category || "") === (id || "") ? " is-active" : "";
    const dot = color
      ? `<span class="qn-chip-dot" style="background:${color}"></span>`
      : `<span class="qn-chip-dot qn-dot-empty"></span>`;
    return `<button type="button" class="qn-cat-menu-item${active}" data-qn-set="${escapeHtml(id)}">${dot}<span>${escapeHtml(name)}</span></button>`;
  };
  let html = state.quickNoteCategories.map((c) => item(c.id, c.name, c.color)).join("");
  html += item("", "Uncategorized", null);
  html += `<button type="button" class="qn-cat-menu-item qn-cat-menu-manage" data-qn-manage="1">&#9881; Manage categories&#8230;</button>`;
  menu.innerHTML = html;
  document.body.appendChild(menu);

  const r = btn.getBoundingClientRect();
  menu.style.position = "fixed";
  const width = menu.offsetWidth || 200;
  menu.style.left = `${Math.min(r.left, window.innerWidth - width - 12)}px`;
  const spaceBelow = window.innerHeight - r.bottom;
  if (spaceBelow < menu.offsetHeight + 12) menu.style.top = `${Math.max(12, r.top - menu.offsetHeight - 6)}px`;
  else menu.style.top = `${r.bottom + 6}px`;

  setTimeout(() => {
    document.addEventListener("click", qnCatMenuOutside, true);
    document.addEventListener("keydown", qnCatMenuEsc, true);
  }, 0);
}

export async function assignQuickNoteCategory(cardId, categoryId) {
  const card = qnBoard.cards.find((c) => String(c.id) === String(cardId));
  if (card) card.category = categoryId || null;
  closeQnCatMenu();
  renderQuickNotesBoard();
  // A local write now — it rides the next sync rather than costing a round trip
  // per tap. Still say where it landed: silence here used to read as "your
  // change was lost" when a later sync reported "nothing to sync".
  const cat = categoryId ? findQuickNoteCategory(categoryId) : null;
  const label = cat ? `“${cat.name}”` : "Uncategorized";
  const ok = await setQuickNoteCardCategory(cardId, categoryId || null);
  if (!ok) {
    showToast(`Could not set ${label} — this note isn't saved on this device`, "error");
  } else {
    showToast(`Set to ${label} — saved here, syncs with everything else`, "success");
  }
}

// Floating palette used to recolour a category from the manage modal.
export function openQnRecolorMenu(catId, anchorEl) {
  closeQnCatMenu();
  const menu = document.createElement("div");
  menu.className = "qn-cat-menu qn-recolor-menu";
  menu.innerHTML = QUICK_NOTE_COLOR_PALETTE
    .map((color) => `<button type="button" class="qn-swatch" style="background:${color}" data-qn-pick="${color}" aria-label="Colour ${color}"></button>`)
    .join("");
  document.body.appendChild(menu);
  const r = anchorEl.getBoundingClientRect();
  menu.style.position = "fixed";
  menu.style.left = `${Math.min(r.left, window.innerWidth - menu.offsetWidth - 12)}px`;
  menu.style.top = `${r.bottom + 6}px`;
  menu.addEventListener("click", (event) => {
    const swatch = event.target.closest("[data-qn-pick]");
    if (!swatch) return;
    recolorQuickNoteCategory(catId, swatch.dataset.qnPick);
    closeQnCatMenu();
  });
  setTimeout(() => {
    document.addEventListener("click", qnCatMenuOutside, true);
    document.addEventListener("keydown", qnCatMenuEsc, true);
  }, 0);
}

// ── Manage categories modal ──────────────────────────────────────
export let qnNewColor = QUICK_NOTE_DEFAULT_COLOR;

// Setter: an imported binding is read-only, and the colour picker in main.js sets the pending colour.
export function setQnNewColor(value) {
  qnNewColor = value;
}

export function renderQnColorPicker(container, selected, attr) {
  container.innerHTML = QUICK_NOTE_COLOR_PALETTE.map((color) => {
    const active = color === selected ? " is-active" : "";
    return `<button type="button" class="qn-swatch${active}" style="background:${color}" data-${attr}="${color}" aria-label="Colour ${color}"></button>`;
  }).join("");
}

export function renderQnCatModal() {
  el.qnCatList.innerHTML = state.quickNoteCategories.length
    ? state.quickNoteCategories.map((c) => `
      <div class="qn-cat-row" data-cat="${escapeHtml(c.id)}">
        <button type="button" class="qn-cat-row-swatch" data-qn-recolor="${escapeHtml(c.id)}" style="background:${c.color}" title="Change colour" aria-label="Change colour"></button>
        <input type="text" class="qn-cat-row-name" data-qn-rename="${escapeHtml(c.id)}" value="${escapeHtml(c.name)}" maxlength="40" aria-label="Category name" />
        <button type="button" class="qn-cat-row-del" data-qn-del="${escapeHtml(c.id)}" title="Delete category" aria-label="Delete category">&#128465;</button>
      </div>`).join("")
    : `<p class="qn-cat-empty">No categories yet — add your first below.</p>`;
  renderQnColorPicker(el.qnCatColorPicker, qnNewColor, "qn-new-color");
}

export function openQnCatModal() {
  setQnNewColor(QUICK_NOTE_COLOR_PALETTE.find((c) => !state.quickNoteCategories.some((x) => x.color === c)) || QUICK_NOTE_DEFAULT_COLOR);
  renderQnCatModal();
  el.qnCatModal.hidden = false;
  setTimeout(() => el.qnCatNewName && el.qnCatNewName.focus(), 30);
}

export function closeQnCatModal() {
  if (el.qnCatModal) el.qnCatModal.hidden = true;
}

// `what` names the edit that was just made ("Added “Vocabulary”"), so the toast
// reports the specific action rather than a generic "saved".
export async function commitQuickNoteCategoryOps(ops, what = "Categories updated") {
  await applyQuickNoteCategoryOps(ops);
  renderQnCatModal();
  renderQuickNotesBoard();
  showToast(`${what} — saved here, syncs with everything else`, "success");
}

export async function addQuickNoteCategory() {
  const name = String(el.qnCatNewName.value || "").trim();
  if (!name) { el.qnCatNewName.focus(); return; }
  const cat = { id: generateCategoryId(), name, color: normalizeCategoryColor(qnNewColor) };
  el.qnCatNewName.value = "";
  await commitQuickNoteCategoryOps([categoryUpsertOp(cat, { name: cat.name, color: cat.color })], `Added “${name}”`);
}

export async function renameQuickNoteCategory(id, name) {
  const clean = String(name || "").trim();
  const previous = findQuickNoteCategory(id);
  // A blank rename is ignored, so report — and send — the name that stuck.
  const applied = clean || previous?.name || "Category";
  if (previous && applied === previous.name) return;
  // Only `name` travels: sending the whole category would revert a recolour
  // another device made while this one was offline.
  const cat = { ...(previous || { id }), name: applied };
  await commitQuickNoteCategoryOps([categoryUpsertOp(cat, { name: applied })], `Renamed to “${applied}”`);
}

export async function recolorQuickNoteCategory(id, color) {
  const previous = findQuickNoteCategory(id);
  const applied = normalizeCategoryColor(color);
  if (previous && previous.color === applied) return;
  const cat = { ...(previous || { id }), color: applied };
  await commitQuickNoteCategoryOps([categoryUpsertOp(cat, { color: applied })], `Recoloured “${previous ? previous.name : "category"}”`);
}

export function deleteQuickNoteCategory(id) {
  const cat = findQuickNoteCategory(id);
  const used = qnBoard.cards.filter((c) => c.category === id).length;
  const msg = used
    ? `Delete "${cat ? cat.name : "this category"}"? ${used} note${used === 1 ? "" : "s"} will become Uncategorized.`
    : `Delete "${cat ? cat.name : "this category"}"?`;
  showConfirmModal(msg, async () => {
    // Detach the category from any board cards + persist those clears.
    const affected = qnBoard.cards.filter((c) => c.category === id);
    for (const card of affected) { card.category = null; await setQuickNoteCardCategory(card.id, null); }
    // Drop the deleted category's chip from the selection, or the board would
    // keep filtering on an id that no longer exists and look empty.
    qnBoard.filters.delete(id);
    const freed = affected.length ? `, ${affected.length} note${affected.length === 1 ? "" : "s"} now Uncategorized` : "";
    await commitQuickNoteCategoryOps([categoryDeleteOp(id)], `Deleted “${cat ? cat.name : "category"}”${freed}`);
  }, { confirmLabel: "Delete", danger: true });
}

// Ensure the quick_notes web deck ROW exists for the current user, returning
// its id. No longer on the pin path — a pin is a pure local write now, and the
// reconcile push creates this row as a side effect of upserting the deck. Still
// used by the meta writers, which UPDATE a row that has to already exist.
export async function ensureQuickNotesDeck(userId) {
  const deckId = `quick-notes-${userId}`;

  const { data: existing, error: lookupError } = await supabaseClient
    .from("decks")
    .select("id")
    .eq("id", deckId)
    .maybeSingle();
  if (lookupError) throw lookupError;
  if (existing) return deckId;

  const now = new Date().toISOString();
  const { error: insertError } = await supabaseClient
    .from("decks")
    .upsert({
      id: deckId,
      title: QUICK_NOTES_DECK_TITLE,
      category: defaultDeckCategory,
      current_card_index: 0,
      updated_at: now,
      last_accessed_at: now
    });
  if (insertError) throw insertError;
  return deckId;
}

// Save the selected text as a new card (text becomes the question, answer left
// blank to fill in later) appended to the quick_notes deck.
//
// Entirely local. Pinning used to cost five sequential Supabase round trips —
// deck lookup, deck insert, card count, card insert, deck bump — plus a sixth
// read-merge-write for the source anchor, all before the toast appeared. On a
// phone that's most of a second per pin, and offline it simply failed, losing
// the selection. Now it's a localStorage write, and the whole batch of pins
// goes up with everything else on the next reconcile.
export async function saveQuickNote(rawText, button, sourceAnchor = null) {
  const text = String(rawText || "").trim();
  if (!text) {
    setStatus("Select some text first to save a quick note.", "error");
    return;
  }
  if (!(await keepQuickNote({ question: text }, sourceAnchor, "quick note"))) return;
  setStatus("Saved to quick_notes.");
  showToast(navigator.onLine ? "Saved to quick_notes" : "Saved to quick_notes — syncs when you're back online");
  if (button) {
    button.classList.add("quick-note-saved");
    setTimeout(() => button.classList.remove("quick-note-saved"), 1200);
  }
}

// The dictionary's Save word. A word is kept once, under its dictionary form: saved
// from a second file it is the one already there, listed in that file as well.
// Resolves with its card, or null.
export async function saveWord({ word, ipa, meanings, marked, sentence, anchor }) {
  const already = await savedWordHere(word);
  if (already) return addWordPlace(already, { anchor, sentence });
  const fields = { question: String(word || "").trim(), answer: wholeWordAnswer({ ipa, sentence, meanings, marked }), category: WORD_CATEGORY };
  const card = fields.question ? await keepQuickNote(fields, anchor, "word") : null;
  if (!card) return null;
  setStatus(`Saved “${card.question}” to your Words.`);
  // The card says that it is saved, and on a phone a message would be over the card.
  if (!navigator.onLine) showToast(`“${card.question}” is in your Words — syncs when you're back online`);
  repaintWords();
  return card;
}

// Marks which of a saved word's meanings fits its sentence: the one at `marked` in
// `meanings`, the dictionary's, or none when that is -1 (remarkedAnswer, ./words.js).
// Resolves with the word, or null if it could not be written.
export async function markWordMeaning(card, meanings, marked) {
  const answer = remarkedAnswer(card.answer, meanings, marked);
  if (!(await patchQuickNote(card.id, { answer }, card).catch(() => false))) {
    showToast("Couldn't save that change", "error");
    return null;
  }
  const kept = qnBoard.cards.find((c) => String(c.id) === String(card.id)) || card;
  kept.answer = answer;
  repaintWords();
  return kept;
}

// A saved word, whether or not the board has been opened since the app started.
export async function savedWordHere(word) {
  await ensureWordsRead().catch((error) => console.warn("Could not read the words", error));
  return findSavedWord(qnBoard.cards, word);
}

// Lists a saved word in one more file, with the sentence it was met in there.
// Resolves with the word, or null if it could not be written.
export async function addWordPlace(card, { anchor, sentence }) {
  const find = fileFinder();
  const place = trimNoteAnchor(anchor);
  const file = find(place);
  if (!file || placesWithFiles(card, find).some((p) => p.file?.key === file.key)) return card;
  const key = newPlaceKey(card.id);
  const added = { ...place, ...(sentence?.word ? { sentence } : {}) };
  if (!(await changeWordPlaces(card.id, { add: { [key]: added } }, card).catch(() => false))) {
    showToast(`Couldn't add “${card.question}” to this file — nothing was changed`, "error");
    return null;
  }
  const kept = qnBoard.cards.find((c) => String(c.id) === String(card.id)) || card;
  kept.places = { ...(kept.places || {}), [key]: added };
  setStatus(`“${card.question}” is in this file's Words too.`);
  repaintWords();
  return kept;
}

// Takes a word off one file's list, where it is on another's. Undo lists it again.
export async function removeWordPlace(cardId, placeKey) {
  const card = qnBoard.cards.find((c) => String(c.id) === String(cardId));
  const place = card && placesWithFiles(card).find((p) => p.key === placeKey);
  if (!place) return;
  const isFirst = placeKey === String(card.id);
  const stub = { [firstPlaceKey(card.id)]: { removed: true } };
  const change = isFirst ? { add: stub } : { remove: [placeKey] };
  if (!(await changeWordPlaces(card.id, change, card).catch(() => false))) {
    showToast(`Couldn't take “${card.question}” out of this file — nothing was changed`, "error");
    return;
  }
  card.places = { ...(card.places || {}), ...(isFirst ? stub : {}) };
  if (!isFirst) delete card.places[placeKey];
  repaintWords();
  showToast(`Took “${card.question}” out of this file. It is still in your Words`, "info", {
    action: { label: "Undo", onClick: () => addWordPlace(card, place) }
  });
}

// Writes one new card to the quick notes file, whatever kind it is, and says so
// if it could not. Resolves with the card as the board holds it, or null.
async function keepQuickNote({ question, answer = "", category = null }, sourceAnchor, what) {

  // cachedUserId reads the marker ensureLocalLibraryOwner wrote at sign-in, so
  // this stays synchronous and works offline — getCurrentUser() was a network
  // round trip that made pinning impossible with no connection.
  if (!cachedUserId()) {
    setStatus(`Sign in to save ${what}s.`, "error");
    showToast(`Sign in to save ${what}s`, "error");
    return null;
  }

  const local = await ensureLocalQuickNotesSnapshot();
  if (!local) {
    setStatus(`Could not save that ${what} — try signing in again.`, "error");
    showToast(`Couldn't save that ${what}`, "error");
    return null;
  }

  const now = new Date().toISOString();
  const cardId = `card-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  // The source location (deck + note offset) behind the card's "Go to notes"
  // jump. Kept on the card locally AND queued for the deck's cloud meta bag —
  // the cards table has no column for it, so the queue is the only way it
  // reaches another device.
  const anchor = trimNoteAnchor(sourceAnchor);
  const quickCard = { id: cardId, question, answer, status: null, category };
  if (anchor) quickCard.noteAnchor = anchor;

  // The only write that makes this pin real. It can now genuinely fail (an
  // IndexedDB read failure throws rather than silently reading as "no such
  // deck" — see readDeckSnapshot), and a pin that failed must NEVER report
  // success: the user has already moved on from the text they selected, and a
  // false "Saved" is how a note is lost without anyone noticing.
  try {
    await appendCardToLocalLibraryDeck(local.snapshot.deckId, quickCard, now);
  } catch (error) {
    console.error("Could not save quick note", error);
    setStatus(`Couldn't save that ${what} — reload the app and try again.`, "error");
    showToast(`Couldn't save that ${what} — nothing was written`, "error");
    return null;
  }
  if (anchor) queuePendingQuickNoteAnchors({ [cardId]: anchor });

  // Mirror into the open board so a pin shows up without a reload.
  const kept = boardCard({ ...quickCard, updatedAt: now }, anchor);
  if (Array.isArray(qnBoard.cards)) qnBoard.cards.unshift(kept);
  return kept;
}
