// Reading and writing the deck rows in the user's Supabase project, and the
// payload shape both sides of the sync agree on.

import { closeAllCardsPanel } from "../cards/all-cards-edit.js?v=__BUILD__";
import { updateMeta } from "../cards/card-status.js?v=__BUILD__";
import { showCard } from "../cards/card-view.js?v=__BUILD__";
import { resetStudyDeck, syncResults } from "../cards/study.js?v=__BUILD__";
import { CLOUD_TIMEOUT_MS, abortable, withTimeout } from "./net.js?v=__BUILD__";
import { supabaseClient } from "./supabase-client.js?v=__BUILD__";
import { el } from "../core/dom.js?v=__BUILD__";
import { state } from "../core/state.js?v=__BUILD__";
import { formatCardList, normalizeCardStatus } from "../export/markdown.js?v=__BUILD__";
import { revokeLocalImageUrls } from "../images/outbox.js?v=__BUILD__";
import { notesExportBlock } from "../import/parse-cards.js?v=__BUILD__";
import { setKnownWebDeckCategories, webDeckCategories } from "../library/categories.js?v=__BUILD__";
import { normalizeDeckCategory } from "../library/folders.js?v=__BUILD__";
import { readLocalDeckIndex, saveDeckToLibrary, syncLocalLibraryMetaForDeck, writeLocalDeckIndex } from "../library/local-library.js?v=__BUILD__";
import { resumeOpenedDeck } from "../notes/anchors.js?v=__BUILD__";
import { bookmarkResumeSettled } from "../notes/bookmark.js?v=__BUILD__";
import { resumePositionForOpen } from "../notes/reading-position.js?v=__BUILD__";
import { currentDeckKey } from "../notes/scroll-anchor.js?v=__BUILD__";
import { discardNotesEditingForDeckSwap, runDeckSwapHooks } from "../notes/notes-view.js?v=__BUILD__";
import { isQuickNotesDeck, quickNoteCategoriesFromMeta, readCachedQuickNoteCategories, writeCachedQuickNoteCategories } from "../quick-notes/categories.js?v=__BUILD__";
import { flushPendingDeckAutosave } from "../storage/deck-store.js?v=__BUILD__";
import { refreshSyncIndicatorBaseline } from "../sync/indicator.js?v=__BUILD__";
import { closeImportPanel } from "../ui/deck-header.js?v=__BUILD__";
import { setStatus, showToast } from "../ui/feedback.js?v=__BUILD__";
import { recordNavHistory, refreshNavBack } from "../ui/nav-history.js?v=__BUILD__";
import { unlockPageScroll } from "../ui/overlays.js?v=__BUILD__";
import { setViewMode } from "../ui/view-mode.js?v=__BUILD__";
import { documentTabForOpenDeck } from "../documents/doc-slot.js?v=__BUILD__";
import { deckTabKey } from "../storage/deck-tab.js?v=__BUILD__";
import { hideHome } from "../ui/home-state.js?v=__BUILD__";

// Whichever of two ISO timestamps (either may be null/undefined) is later,
// or null if neither parses.
export function laterIsoTimestamp(a, b) {
  const ta = Date.parse(a || "");
  const tb = Date.parse(b || "");
  if (!Number.isFinite(ta)) return Number.isFinite(tb) ? b : null;
  if (!Number.isFinite(tb)) return a;
  return tb > ta ? b : a;
}

// Local counterpart of touchWebDeckAccess: bumps a deck's "last opened" time
// without touching updatedAt, so background reconcile reloads (which also call
// loadDeckFromLibrary) don't masquerade as a real visit — only the explicit
// open-from-My-Decks call sites invoke this.
export function touchLocalDeckAccess(id) {
  if (!id) return;
  const index = readLocalDeckIndex();
  const entry = index.find((e) => e.id === id);
  if (!entry) return;
  entry.accessedAt = new Date().toISOString();
  writeLocalDeckIndex(index);
}

// A PostgREST UPDATE that matches NO rows is not an error — it is a successful
// request that changed nothing. Under RLS that is the normal shape of "this row
// isn't yours" and of "this row no longer exists", so these three writers
// reported success for both. `.select("id")` makes the server return what it
// actually touched, which is the only way to tell the difference. The decks.meta
// writers already do this; these did not.
export async function updatedDeckRow(builder, label) {
  const { data, error } = await builder.select("id");
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new Error(
      `Couldn't ${label} in the cloud — that file isn't there, or it belongs to another account.`
    );
  }
  return true;
}

export async function touchWebDeckAccess(deckId) {
  if (!deckId || !supabaseClient) return false;

  // The one exception: this is a background bookkeeping touch fired whenever a
  // deck is opened or exported. A deck that only exists locally has no cloud row
  // to touch, which is ordinary rather than a fault, so a zero-row result here
  // stays quiet — nothing downstream depends on it having landed.
  const { error } = await supabaseClient
    .from("decks")
    .update({
      last_accessed_at: new Date().toISOString()
    })
    .eq("id", deckId);

  if (error) throw error;
  return true;
}

export async function updateWebDeckTitle(deckId, title) {
  if (!deckId || !supabaseClient) return false;

  const now = new Date().toISOString();
  await updatedDeckRow(
    supabaseClient.from("decks").update({ title, updated_at: now }).eq("id", deckId),
    "rename that file"
  );
  await syncLocalLibraryMetaForDeck(deckId, { title, now });
  return true;
}

export async function updateWebDeckCategory(deckId, category) {
  if (!deckId || !supabaseClient) return false;

  const normalized = normalizeDeckCategory(category);
  const now = new Date().toISOString();
  await updatedDeckRow(
    supabaseClient.from("decks").update({ category: normalized, updated_at: now }).eq("id", deckId),
    "move that file"
  );
  await syncLocalLibraryMetaForDeck(deckId, { category: normalized, now });
  return true;
}

export async function applyWebDeckCategory(deckId, category) {
  const normalized = normalizeDeckCategory(category);
  setKnownWebDeckCategories([...webDeckCategories, normalized]);
  await updateWebDeckCategory(deckId, normalized);

  if (state.deckId === deckId) {
    state.deckCategory = normalized;
    updateMeta();
  }

  return normalized;
}

// The export menus that have been opened and not closed through here. Kept
// rather than found: closeWebDeckExportMenus runs on EVERY click in the app (the
// document click handler in src/main.js), and finding them was a
// document.querySelectorAll over the whole page — ~9ms a click on desktop and
// ~36ms on a phone once a book and its Highlights pane are open. The two
// places that open one (createDeckExportControl and the bulk ⇓) say so with
// markWebDeckExportMenuOpen. A menu one of its own rows hid is still in here,
// which costs nothing: hiding a hidden menu changes nothing.
const openExportMenus = new Set();

export function markWebDeckExportMenuOpen(menu) {
  if (menu) openExportMenus.add(menu);
}

export function isAnyWebDeckExportMenuOpen() {
  for (const menu of openExportMenus) if (menu.isConnected && !menu.hidden) return true;
  return false;
}

export function closeWebDeckExportMenus(exceptMenu = null) {
  for (const menu of [...openExportMenus]) {
    if (menu === exceptMenu) continue;
    openExportMenus.delete(menu);
    if (!menu.isConnected) continue;
    menu.hidden = true;
    const trigger = menu.previousElementSibling;
    if (trigger?.matches("[aria-expanded]")) trigger.setAttribute("aria-expanded", "false");
  }
}

export function downloadTextFile(content, filename, type = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function normalizeWebDeckPayload(deckData, cardsData = []) {
  const deck = {
    id: String(deckData.id || ""),
    title: String(deckData.title || "Untitled"),
    category: normalizeDeckCategory(deckData.category),
    notes: String(deckData.notes || ""),
    meta: deckData.meta && typeof deckData.meta === "object" ? deckData.meta : {},
    current_card_index: Number(deckData.current_card_index) || 0,
    created_at: deckData.created_at || null,
    updated_at: deckData.updated_at || null,
    last_accessed_at: deckData.last_accessed_at || null
  };

  const cards = (cardsData || []).map((card, index) => ({
    id: String(card.id || `${deck.id}-${index}`),
    deck_id: String(card.deck_id || deck.id),
    question: String(card.question || ""),
    answer: String(card.answer || ""),
    position: Number.isFinite(Number(card.position)) ? Number(card.position) : index,
    status: normalizeCardStatus(card.status),
    // Free subject label for quick_notes cards; null on regular study cards.
    category: card.category ? String(card.category) : null,
    created_at: card.created_at || null,
    updated_at: card.updated_at || null,
    // Where a quick note was pinned from. Local only — the cards table has no
    // column for it — so it is only ever here for a deck read off this device,
    // and a backup that went through this function without it lost every
    // anchor not yet folded into meta.noteAnchors.
    ...(card.noteAnchor && typeof card.noteAnchor === "object" ? { noteAnchor: card.noteAnchor } : {})
  }));

  return { deck, cards };
}

export function deckPayloadSnapshot(payload) {
  return {
    app: "recall", // informational only — imports never read this field, so old "markdown-flashcards" exports still load
    version: 1,
    exportedAt: new Date().toISOString(),
    // The deck's REAL last-edited time (distinct from exportedAt, the moment the
    // archive was written). Restore compares this to decide newest-wins, so it
    // must survive the round-trip; falls back to null for older exports.
    updatedAt: payload.deck.updated_at || null,
    deckTitle: payload.deck.title,
    deckCategory: payload.deck.category,
    notes: payload.deck.notes || "",
    // Deck-level bag — carries the quick_notes managed category set through
    // backup/restore so restored notes still resolve their labels.
    meta: payload.deck.meta && typeof payload.deck.meta === "object" ? payload.deck.meta : {},
    sourceTitle: payload.deck.title,
    importTitleHint: payload.deck.title,
    deckId: payload.deck.id,
    current: payload.deck.current_card_index || 0,
    cards: payload.cards.map((card) => ({
      id: card.id,
      question: card.question,
      answer: card.answer,
      status: card.status,
      // Quick-note subject label carried through backup/restore + reconcile.
      category: card.category || null,
      // Per-card last-edited time when known, so card-level conflicts can also
      // resolve newest-wins instead of blindly overwriting a newer local edit.
      updatedAt: card.updated_at || null,
      ...(card.noteAnchor ? { noteAnchor: card.noteAnchor } : {})
    }))
  };
}

export function statusByIdFromCards(cards = []) {
  return cards.reduce((statusById, card) => {
    const status = normalizeCardStatus(card.status);
    if (status) statusById[card.id] = status;
    return statusById;
  }, {});
}

// Quick-note subject label for a card: state.categoryById is authoritative
// while a deck is open (the board writes there), with the card's own field as
// the fallback for cards that never went through a deck load.
export function quickNoteCategoryForCard(card) {
  if (!card || !card.id) return null;
  const assigned = state.categoryById[card.id];
  if (assigned) return String(assigned);
  return card.category ? String(card.category) : null;
}

// Apply a loaded deck's meta bag to the in-memory category set. Only the
// quick_notes deck owns this set: loading an ordinary deck must leave it alone,
// or its (empty) meta would blank the categories the board still needs. Falls
// back to the local cache so an offline/pre-migration load still has labels.
export function applyDeckMetaCategories(meta, deckId, title) {
  if (!isQuickNotesDeck(deckId, title)) return;
  const fromMeta = quickNoteCategoriesFromMeta(meta);
  if (fromMeta.length) {
    state.quickNoteCategories = fromMeta;
    writeCachedQuickNoteCategories(fromMeta);
  } else {
    state.quickNoteCategories = readCachedQuickNoteCategories();
  }
}

export async function fetchWebDeckPayload(deckId) {
  const { data: deckData, error: deckError } = await supabaseClient
    .from("decks")
    .select("*")
    .eq("id", deckId)
    .single();

  if (deckError) throw deckError;

  const { data: cardsData, error: cardsError } = await supabaseClient
    .from("cards")
    .select("*")
    .eq("deck_id", deckId)
    .order("position", { ascending: true });

  if (cardsError) throw cardsError;
  return normalizeWebDeckPayload(deckData, cardsData || []);
}

export function webDeckPayloadMarkdown(payload) {
  const notesBlock = notesExportBlock(payload.deck.notes);
  return [
    `# ${payload.deck.title}`,
    "",
    `Category: ${payload.deck.category}`,
    `File ID: ${payload.deck.id}`,
    `Exported: ${new Date().toISOString()}`,
    "",
    formatCardList("Cards", payload.cards),
    notesBlock ? "" : null,
    notesBlock || null
  ].filter((line) => line !== null).join("\n");
}

// Bumped by every deck-open attempt (web or local), so an in-flight one can
// tell whether it's still the load the user actually wants applied. A big
// note's web fetch can take long enough that the user opens a different deck
// from My Decks before it resolves — without this, the slower response lands
// LAST and silently overwrites whatever the user navigated to with the deck
// they left. See the checks in loadWebDeck and loadDeckFromLibrary below.
export let activeDeckLoadToken = 0;

// Claim the next token, and hand it back.
//
// loadDeckFromLibrary needs to bump this too, and it lives in another module —
// where `++activeDeckLoadToken` is an assignment to an IMPORTED binding, which
// throws. It threw before the deck was ever applied, so opening a saved deck
// from My Decks did nothing at all and its notes never appeared.
export function nextDeckLoadToken() {
  return ++activeDeckLoadToken;
}

export async function loadWebDeck(deckId) {
  if (!deckId || !supabaseClient) return;
  if (!navigator.onLine) {
    setStatus("Offline — can't load web files. Try “My Files” for device copies.", "error");
    showToast("Offline — can't load web file", "info");
    return;
  }

  setStatus("Loading file from web...");
  // A navigation door — see recordNavHistory. Recorded synchronously, before
  // the await below can let anything else move the user.
  recordNavHistory();
  const loadToken = ++activeDeckLoadToken;

  try {
    const [deckResult, cardsResult] = await Promise.all([
      withTimeout(abortable((signal) => supabaseClient.from("decks").select("*").eq("id", deckId).single().abortSignal(signal)), CLOUD_TIMEOUT_MS, "load file"),
      withTimeout(abortable((signal) => supabaseClient.from("cards").select("*").eq("deck_id", deckId).order("position", { ascending: true }).abortSignal(signal)), CLOUD_TIMEOUT_MS, "load cards")
    ]);

    const { data: deckData, error: deckError } = deckResult;
    if (deckError) throw deckError;

    const { data: cardsData, error: cardsError } = cardsResult;
    if (cardsError) throw cardsError;

    // The user opened a different deck (local or web) while this fetch was in
    // flight — that newer load already owns the view. Applying this response
    // now would yank the screen back to the deck the user left.
    if (loadToken !== activeDeckLoadToken) return;
    // Flush the outgoing deck's debounced keystrokes while `state` still
    // describes it — see flushPendingDeckAutosave — then re-check the token,
    // because that flush is another await.
    await flushPendingDeckAutosave();
    if (loadToken !== activeDeckLoadToken) return;

    const statusById = {};
    const categoryById = {};
    const cards = cardsData.map((rawCard, index) => {
      const id = String(rawCard.id || `${index}-${rawCard.question.slice(0, 32)}`);
      const status = normalizeCardStatus(rawCard.status);
      if (status) {
        statusById[id] = status;
      }
      if (rawCard.category) categoryById[id] = String(rawCard.category);
      return { id, question: rawCard.question, answer: rawCard.answer };
    });

    state.deckId = deckData.id;
    state.masterCards = cards.slice();
    resetStudyDeck(state.masterCards);
    state.statusById = statusById;
    state.categoryById = categoryById;
    // Managed category set lives on the deck's meta bag (quick_notes only).
    applyDeckMetaCategories(deckData.meta, deckData.id, deckData.title);
    // Carry the whole meta bag forward (not just the quick_notes categories
    // pulled out above) so per-deck fields like a synced reading position
    // survive the next autosave instead of being silently dropped.
    state.meta = deckData.meta && typeof deckData.meta === "object" ? deckData.meta : {};
    state.current = 0; // always start from the first card on fresh load
    state.deckTitle = deckData.title || "";
    state.deckCategory = normalizeDeckCategory(deckData.category);
    // MUST come before state.notes is replaced — the loadDeckSnapshot sibling
    // of this line explains why an open raw editor outlives a deck swap and
    // what it overwrites when it does.
    runDeckSwapHooks();
    discardNotesEditingForDeckSwap();
    // A deck opened from the cloud replaces whatever was on screen — home too.
    hideHome();
    // The deck being left is the last thing that needed its queued images'
    // blob URLs. See revokeLocalImageUrls for why the session can't wait for
    // pagehide to release them.
    revokeLocalImageUrls();
    // Pre-migration databases have no notes column; select("*") just omits it.
    state.notes = String(deckData.notes || "");
    state.sourceTitle = deckData.title || "";
    state.importTitleHint = deckData.title || "";
    // A PDF deck opens on its PDF tab, a notebook on Write, one with cards and
    // no notes on Cards, everything else on Notes — or, if this device has
    // opened this deck before, the tab it was left on. The same one answer loadDeckSnapshot uses, so the two routes into
    // a deck cannot land on different surfaces. deckTabKey rather than
    // currentDeckKey(): state.localDeckId is not assigned until saveDeckToLibrary
    // runs further down, so a composite key here would still carry the
    // PREVIOUS deck's local id. See its own comment.
    setViewMode(documentTabForOpenDeck(state.meta, deckTabKey(state.deckId, null), { cardCount: state.masterCards.length, notes: state.notes }));
    syncResults();
    touchWebDeckAccess(deckData.id).catch((error) => console.error("Failed to touch deck access", error));
    closeAllCardsPanel();
    setStatus(`Loaded ${cards.length} cards from web successfully.`);
    showToast(`Loaded "${state.deckTitle || "deck"}" · ${cards.length} cards`);
    if (el.myDecksPanel) el.myDecksPanel.hidden = true;
    unlockPageScroll();
    closeImportPanel();
    showCard();
    // Mirror the freshly-loaded web deck into the on-device library (deduped by
    // cloud id) so it stays readable offline without an extra manual save. Align
    // its timestamps to the cloud copy so it reads as already in-sync — otherwise
    // it would look "newer" and trigger a redundant re-push on the next reconcile.
    // Skipped entirely once superseded: saveDeckToLibrary assigns state.localDeckId
    // as a side effect, and running that for a deck the user has since navigated
    // away from would yank state.localDeckId back to it out from under whatever
    // deck is actually on screen now.
    if (loadToken === activeDeckLoadToken) {
      state.localDeckId = null;
      // allowEmpty: a file in the cloud with nothing in it yet is still a file,
      // and this is the copy that keeps it on this device.
      const mirroredMeta = await saveDeckToLibrary({ silent: true, updatedAt: deckData.updated_at, lastSyncedAt: deckData.updated_at, synced: true, allowEmpty: true });
      if (loadToken === activeDeckLoadToken) {
        if (mirroredMeta) touchLocalDeckAccess(mirroredMeta.id);
        refreshSyncIndicatorBaseline();
        refreshNavBack(); // arrived — now the button knows where "here" is
      }
    }
    // Cross-device resume: this deck's meta may carry a reading position
    // synced from another device, and this device has its own copy of wherever
    // it last got to (see src/notes/reading-position.js). The newer of the two
    // wins. Ambient landing, not a deliberate jump — no flash, no animated
    // scroll.
    //
    // HERE, after the mirror, and not where the tab is chosen above. The local
    // store is keyed [deckId, localDeckId, folder], and state.localDeckId is
    // only this deck's once saveDeckToLibrary has assigned it — asked any
    // earlier, it still named the PREVIOUS deck, so the lookup missed on every
    // deck opened from the cloud and the resume fell back to whatever the cloud
    // copy said, however stale. Same rule as loadDeckSnapshot: resumeOpenedDeck.
    //
    // Even if the reader touched the screen while the mirror was saving. That
    // used to skip the resume altogether, and a tap in those moments (on the
    // app bar, on the "Loaded" toast) left a book open at its contents. What
    // they could have read in that time was the top of the file, not their
    // place; the resume itself stands down once it has landed and they move.
    if (loadToken === activeDeckLoadToken) {
      const resumeAt = resumePositionForOpen(state.meta, currentDeckKey());
      resumeOpenedDeck(resumeAt, () => bookmarkResumeSettled());
    }
  } catch (error) {
    setStatus("Failed to load file from web.", "error");
    showToast("Couldn't load file", "error");
    console.error(error);
  }
}
