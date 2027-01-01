// Where each quick note was pinned from, so it can jump back to its source.

import { CLOUD_TIMEOUT_MS, abortable, withTimeout } from "../cloud/net.js?v=__BUILD__";
import { isSignedIn, supabaseClient } from "../cloud/supabase-client.js?v=__BUILD__";
import { state } from "../core/state.js?v=__BUILD__";
import { readLocalDeckIndex } from "../library/local-library.js?v=__BUILD__";
import { notesAnchorPlainText } from "../notes/anchor-text.js?v=__BUILD__";
import { ensureQuickNotesDeck, qnBoard, renderQuickNotesBoard } from "./board.js?v=__BUILD__";
import { cachedUserId, getQuickNotesDeckId, isQuickNotesDeck } from "./categories.js?v=__BUILD__";
import { quickNotesDeletedIn } from "./palette.js?v=__BUILD__";
import { patchQuickNote } from "./store.js?v=__BUILD__";
import { withoutDeletedAnchors } from "./word-places.js?v=__BUILD__";
import { isWordCard } from "./words.js?v=__BUILD__";
import { forEachDeckSnapshot } from "../storage/deck-store.js?v=__BUILD__";

// Keep the stored anchor small — meta is one JSON blob for the whole deck, and
// only these fields are needed to find the spot again.
// Where in its file, for what is not found by searching the Notes: the page of a
// PDF or of the Canvas, or the card. The first lines are enough to land on.
function placeInFile(anchor) {
  const place = {};
  const page = Number(anchor.pdf?.page || (anchor.pdf && anchor.page));
  if (page) {
    place.pdf = { page };
    place.page = page;
    const quads = Array.isArray(anchor.quads) ? anchor.quads.slice(0, 4) : [];
    if (quads.length) place.quads = quads;
    if (anchor.doc) place.doc = String(anchor.doc);
    if (anchor.pdfId) place.pdfId = String(anchor.pdfId);
  }
  if (anchor.cardId) place.cardId = String(anchor.cardId);
  return place;
}

export function trimNoteAnchor(anchor) {
  if (!anchor || typeof anchor !== "object") return null;
  const text = String(anchor.text || "").slice(0, 300);
  const trimmed = {
    offset: Number.isFinite(anchor.offset) ? anchor.offset : null,
    source: String(anchor.source || "").slice(0, 120),
    text,
    deckId: anchor.deckId || null,
    deckLocalId: anchor.deckLocalId || null,
    deckTitle: String(anchor.deckTitle || "").slice(0, 120),
    // Set when the anchor was recovered by searching for the note's text rather
    // than captured at pin time — the UI says so, since it's a best guess.
    ...(anchor.guessed ? { guessed: true } : {}),
    ...placeInFile(anchor)
  };
  // Nothing to jump to without either a locator or a target deck.
  if (!trimmed.text && !trimmed.source && !trimmed.deckId && !trimmed.deckLocalId) return null;
  return trimmed;
}

export function noteAnchorsFromMeta(meta) {
  let bag = meta;
  if (typeof bag === "string") {
    try { bag = JSON.parse(bag); } catch { bag = null; }
  }
  const anchors = bag && typeof bag === "object" ? bag.noteAnchors : null;
  return anchors && typeof anchors === "object" && !Array.isArray(anchors) ? anchors : {};
}

// Merge anchor patches into the quick_notes deck's meta.noteAnchors. Read-merge
// -write so sibling meta keys (quickNoteCategories) are never clobbered.
//
// A patch only ever ADDS. There was a second instruction, `keepIds`: "these are
// all the notes there are, drop every other link". It was true when the board
// queued it and false by the time it was delivered, so a note pinned in between,
// here or on another device, lost its link to where it came from. What a link may
// be dropped for now is the same thing a note may be: a record that it was
// deleted (QUICK_NOTES_DELETED_KEY in ./palette.js).
// Anchor writes are read-merge-write, and two of them run per board open (the
// local backfill and the source recovery). Serialised through one chain so they
// can't interleave — overlapping reads would silently drop one side's anchors.
// EVERY writer of decks.meta must go through this chain. meta is a single JSON
// blob and each writer read-merge-writes the whole of it, so two overlapping
// writes race: the second one's read predates the first one's write, and its
// write puts the stale copy back. Anchors were already serialised here; the
// category writer was NOT, despite touching the same blob — so recolouring a
// category while the board's anchor backfill was in flight could drop either
// side's work. One chain, all writers.
export let qnMetaWriteChain = Promise.resolve();

export function serialiseQuickNoteMetaWrite(task) {
  qnMetaWriteChain = qnMetaWriteChain.catch(() => {}).then(task);
  return qnMetaWriteChain;
}

// ── Pending anchor writes ────────────────────────────────────────
// Anchors are queued rather than written when they're made, for the same two
// reasons the categories are: a pin shouldn't cost a read-merge-write round trip
// of its own, and offline the write simply vanished. The queue holds a PATCH
// ({ [cardId]: anchor }) — never the resolved map, which would say "these are all
// the anchors that exist" and delete whatever another device pinned while this
// one was offline.
export const PENDING_QN_ANCHORS_KEY = "recall:pendingQuickNoteAnchors";

export function readPendingQuickNoteAnchors() {
  try {
    const raw = JSON.parse(localStorage.getItem(PENDING_QN_ANCHORS_KEY) || "null");
    if (!raw || typeof raw !== "object") return null;
    const patch = raw.patch && typeof raw.patch === "object" ? raw.patch : {};
    // An older build may have left a `keepIds` here. It is not read: see above.
    if (!Object.keys(patch).length) return null;
    return { deckId: String(raw.deckId || ""), patch };
  } catch {
    return null;
  }
}

// Merges into whatever is already queued — several pins between two syncs must
// all be delivered, not just the last one.
export function queuePendingQuickNoteAnchors(patch) {
  const deckId = getQuickNotesDeckId() || "";
  const existing = readPendingQuickNoteAnchors();
  const sameDeck = existing && existing.deckId === deckId;
  const merged = { ...(sameDeck ? existing.patch : {}), ...(patch || {}) };
  if (!Object.keys(merged).length) return;
  try {
    localStorage.setItem(PENDING_QN_ANCHORS_KEY, JSON.stringify({
      deckId, patch: merged, savedAt: new Date().toISOString()
    }));
  } catch (_) { /* storage full — the anchor is still on the card locally */ }
}

// A note deleted before its link was ever delivered: the link goes with it.
export function dropPendingQuickNoteAnchors(ids) {
  const existing = readPendingQuickNoteAnchors();
  if (!existing) return;
  const patch = withoutDeletedAnchors(existing.patch, new Set((ids || []).map(String)));
  if (!Object.keys(patch).length) { clearPendingQuickNoteAnchors(); return; }
  try {
    localStorage.setItem(PENDING_QN_ANCHORS_KEY, JSON.stringify({
      deckId: existing.deckId, patch, savedAt: new Date().toISOString()
    }));
  } catch (_) { /* as above */ }
}

export function clearPendingQuickNoteAnchors() {
  try { localStorage.removeItem(PENDING_QN_ANCHORS_KEY); } catch (_) {}
}

// Kept as the queueing entry point so every existing caller keeps working — it
// just no longer touches the network.
export function saveQuickNoteAnchors(patch) {
  queuePendingQuickNoteAnchors(patch);
}

// Deliver queued anchors. Called from reconcileAllDecks (before the pull, so the
// cloud already agrees with us by the time it's read back). Returns true only
// when something actually landed, so the sync report can say so.
export async function flushPendingQuickNoteAnchors() {
  const pending = readPendingQuickNoteAnchors();
  if (!pending) return false;
  const deckId = getQuickNotesDeckId();
  if (!deckId) return false;
  // Queued against a different account's deck — not ours to deliver.
  if (pending.deckId && pending.deckId !== deckId) {
    clearPendingQuickNoteAnchors();
    return false;
  }
  const delivered = await serialiseQuickNoteMetaWrite(
    () => writeQuickNoteAnchors(deckId, pending.patch)
  );
  if (delivered) clearPendingQuickNoteAnchors();
  return delivered;
}

// The cloud half. Always call through serialiseQuickNoteMetaWrite — decks.meta
// is one JSON blob and every writer read-merge-writes the whole of it.
export async function writeQuickNoteAnchors(deckId, patch) {
  if (!deckId) return false;
  if (!patch || !Object.keys(patch).length) return false;
  if (!supabaseClient || !isSignedIn || !navigator.onLine) return false;
  try {
    // BOUNDED, like every other cloud call — and this one more than most: it
    // runs from flushPendingQuickNoteAnchors, which reconcileAllDecks awaits
    // BEFORE it reads the deck list. Unbounded, a stalled connection here hung
    // the entire sync before a single deck had been looked at, with the button
    // still showing its first label.
    const { data: existing } = await withTimeout(
      abortable((signal) => supabaseClient.from("decks").select("meta").eq("id", deckId).maybeSingle().abortSignal(signal)),
      CLOUD_TIMEOUT_MS,
      "read quick-note anchors"
    );
    const base = existing?.meta && typeof existing.meta === "object" ? existing.meta : {};
    const anchors = { ...withoutDeletedAnchors(noteAnchorsFromMeta(base), quickNotesDeletedIn(base)), ...patch };
    const meta = { ...base, noteAnchors: anchors };
    // `.select()` because an UPDATE matching no row is not an error — it just
    // does nothing, which is exactly what happens on an account whose
    // quick_notes deck row doesn't exist yet. Same trap the category writer hit.
    let { data: updated, error } = await withTimeout(
      abortable((signal) => supabaseClient.from("decks").update({ meta }).eq("id", deckId).select("id").abortSignal(signal)),
      CLOUD_TIMEOUT_MS,
      "write quick-note anchors"
    );
    if (error) throw error;
    if (!updated || !updated.length) {
      const userId = cachedUserId();
      if (!userId) return false;
      await ensureQuickNotesDeck(userId);
      ({ data: updated, error } = await withTimeout(
        abortable((signal) => supabaseClient.from("decks").update({ meta }).eq("id", deckId).select("id").abortSignal(signal)),
        CLOUD_TIMEOUT_MS,
        "write quick-note anchors"
      ));
      if (error) throw error;
      if (!updated || !updated.length) return false;
    }
    return true;
  } catch (error) {
    console.warn("Could not sync quick-note source anchors to cloud", error);
    return false;
  }
}

// Deck notes indexed for searching, built once per board open (notes can be
// large; one pass beats re-fetching per card).
export let qnDeckNotesCache = null;

// Setter: an imported binding is read-only, and the board invalidates the cached deck notes when it reloads.
export function setQnDeckNotesCache(value) {
  qnDeckNotesCache = value;
}

export async function loadDeckNotesForSearch() {
  if (qnDeckNotesCache) return qnDeckNotesCache;
  const qid = getQuickNotesDeckId();
  const decks = [];
  const seen = new Set();

  // Local snapshots first: free, offline, and they carry the localId that makes
  // the jump instant. Streamed via a cursor (see forEachDeckSnapshot) rather
  // than reading each by id — the index is only consulted for its title
  // fallback, not to drive the loop, so a stashed notes-conflict entry
  // (which isn't in the index) is simply skipped by the `if (!indexEntry)`
  // below instead of needing to be filtered out explicitly.
  const indexById = new Map(readLocalDeckIndex().map((entry) => [String(entry.id), entry]));
  await forEachDeckSnapshot((id, snapshot) => {
    const indexEntry = indexById.get(String(id));
    if (!indexEntry) return;
    if (snapshot.deckId && snapshot.deckId === qid) return; // never match the board itself
    const plain = notesAnchorPlainText(snapshot.notes || "");
    if (!plain) return;
    if (snapshot.deckId) seen.add(String(snapshot.deckId));
    decks.push({
      localId: indexEntry.id,
      deckId: snapshot.deckId || null,
      title: snapshot.deckTitle || indexEntry.title || "source",
      plain
    });
  });

  // Then any cloud deck this device has no local copy of.
  if (supabaseClient && isSignedIn && navigator.onLine) {
    try {
      const { data, error } = await withTimeout(
        abortable((signal) => supabaseClient.from("decks").select("id, title, notes").abortSignal(signal)),
        CLOUD_TIMEOUT_MS,
        "read file notes"
      );
      if (error) throw error;
      for (const deck of data || []) {
        if (!deck || String(deck.id) === qid || seen.has(String(deck.id))) continue;
        const plain = notesAnchorPlainText(deck.notes || "");
        if (!plain) continue;
        decks.push({ localId: null, deckId: String(deck.id), title: deck.title || "source", plain });
      }
    } catch (error) {
      console.warn("Could not load deck notes to recover quick-note sources", error);
    }
  }

  setQnDeckNotesCache(decks);
  return decks;
}

// Find and persist source anchors for every note that lacks one. Runs in the
// background after the board paints, then re-renders so the buttons appear.
export async function resolveMissingQuickNoteSources() {
  // Not a word: one word is in half the library, and a guess would be wrong.
  const missing = qnBoard.cards.filter((c) => !c.noteAnchor && !isWordCard(c));
  if (!missing.length) return;
  const decks = await loadDeckNotesForSearch();
  if (!decks.length) return;

  const patch = {};
  for (const card of missing) {
    const needle = notesAnchorPlainText(card.question);
    // Very short snippets match half the library; a wrong jump is worse than
    // no button.
    if (needle.length < 6) continue;
    const hit = decks.find((d) => d.plain.includes(needle));
    if (!hit) continue;
    const anchor = trimNoteAnchor({
      offset: null,
      source: "",
      text: needle,
      deckId: hit.deckId,
      deckLocalId: hit.localId,
      deckTitle: hit.title,
      guessed: true
    });
    if (!anchor) continue;
    card.noteAnchor = anchor;
    patch[String(card.id)] = anchor;
  }

  if (!Object.keys(patch).length) return;
  renderQuickNotesBoard();
  // One write for the whole batch, so this never runs again for these notes.
  saveQuickNoteAnchors(patch);
}

// Assign (or clear, when categoryId is falsy) a card's subject category.
// Local-only: patches the snapshot, marks the card dirty, and bumps updatedAt
// so the next reconcile carries it up with everything else. It used to fire an
// immediate `cards` UPDATE per tap, which on a phone meant a round trip for
// every chip you touched — and did nothing at all offline.
export async function setQuickNoteCardCategory(cardId, categoryId) {
  if (!cardId) return false;
  const value = categoryId ? String(categoryId) : null;
  const patched = await patchQuickNoteCardCategory(cardId, value);

  // Keep the active study deck in step if the quick_notes deck is open.
  // Outside the lock: this is pure in-memory UI state, no storage involved.
  if (isQuickNotesDeck(state.deckId, state.deckTitle)) {
    if (value) state.categoryById[cardId] = value;
    else delete state.categoryById[cardId];
    // The card's own field has to be cleared too. quickNoteCategoryForCard
    // falls back to it when categoryById has no entry, so leaving a stale value
    // behind made "Uncategorized" spring back to the old label on the next save.
    for (const list of [state.masterCards, state.cards]) {
      const card = Array.isArray(list) ? list.find((c) => String(c.id) === String(cardId)) : null;
      if (card) card.category = value;
    }
  }

  return patched;
}

// The storage half of setQuickNoteCardCategory: one field of one note, written
// under the file's lock (see patchQuickNote in ./store.js).
export function patchQuickNoteCardCategory(cardId, value) {
  return patchQuickNote(cardId, { category: value }, qnBoard.cards.find((c) => String(c.id) === String(cardId)) || null);
}
