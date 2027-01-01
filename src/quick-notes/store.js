// Every write to one quick note, in one place.
//
// A quick note is a card in the quick notes file on this device, and the board
// is a view of it. Changing a note used to be one function (its category) and
// everything else went through the file being open in Cards; now the board
// deletes, undoes, and marks words, so the rules a hand-made write has to keep
// live here once:
//
//   - under the file's lock, on a copy read inside it, so a sync running at the
//     same moment cannot compute the change away;
//   - stamped dirty with the time, or the next pull reads it as the cloud's;
//   - a deletion leaves BOTH its records: the tombstone every file has, and
//     meta.quickNotesDeleted, which is the only thing that lets another device
//     drop its copy (see QUICK_NOTES_DELETED_KEY in ./palette.js);
//   - and the same "an edit settled" signal a typed edit gives, so it reaches
//     the other devices in seconds rather than whenever the timer comes round.
//
// Nothing here paints. The caller owns the board.

import { state } from "../core/state.js?v=__BUILD__";
import { normalizeCardStatus } from "../export/markdown.js?v=__BUILD__";
import { announceDeckContentSaved, readLocalDeckIndex, reconcileOpenDeckWithStore, writeLocalDeckIndex } from "../library/local-library.js?v=__BUILD__";
import { deckWriteSettled, readDeckSnapshot, withDeckLock, writeDeckSnapshot } from "../storage/deck-store.js?v=__BUILD__";
import { dropTombstonesForLiveCards, recordDeletedCardIds } from "../sync/cards.js?v=__BUILD__";
import { nextSyncStamp } from "../sync/stats.js?v=__BUILD__";
import { dropPendingQuickNoteAnchors, noteAnchorsFromMeta, queuePendingQuickNoteAnchors, trimNoteAnchor } from "./anchors.js?v=__BUILD__";
import { adoptQuickNoteCategories, categoryUpsertOp, ensureLocalQuickNotesSnapshot, queuePendingQuickNoteCategoryOps, quickNoteCategoriesFromMeta, readCachedQuickNoteCategories } from "./categories.js?v=__BUILD__";
import { QUICK_NOTES_DELETED_KEY } from "./palette.js?v=__BUILD__";
import { extraPlacesByNote, withoutDeletedAnchors } from "./word-places.js?v=__BUILD__";

// Runs `change(snapshot, now)` on this device's quick notes file, under its
// lock, and writes the result back if it returned anything but false. Resolves
// with what `change` returned, or null when there is no file to change.
export async function changeQuickNotesFile(change) {
  const local = await ensureLocalQuickNotesSnapshot();
  if (!local) return null;
  const now = new Date().toISOString();
  const result = await withDeckLock(local.localId, async () => {
    const snapshot = (await readDeckSnapshot(local.localId)) || local.snapshot;
    snapshot.cards = Array.isArray(snapshot.cards) ? snapshot.cards : [];
    const outcome = change(snapshot, now);
    if (outcome === false) return false;
    snapshot.updatedAt = now;
    writeDeckSnapshot(local.localId, snapshot);
    // Read after the await, never before it: this replaces the whole list.
    const index = readLocalDeckIndex();
    const entry = index.find((e) => e.id === local.localId);
    if (entry) {
      // Past the last sync even where this device's clock runs slow: an edit
      // stamped before it reads as "nothing to send", and never leaves.
      entry.updatedAt = nextSyncStamp(now, entry.lastSyncedAt);
      entry.cardCount = snapshot.cards.length;
      writeLocalDeckIndex(index);
    }
    return outcome;
  });
  if (result === false) return false;
  announceDeckContentSaved();
  // The same file open in Cards is showing the old list, and would save it back.
  if (state.localDeckId && String(state.localDeckId) === String(local.localId)) {
    await reconcileOpenDeckWithStore().catch((error) => console.warn("Could not refresh the open quick notes file", error));
  }
  return result;
}

// Changes some fields of one note: category, status, question, answer.
// `known` is the board's own copy, for a note the board has read from the cloud
// and this device has not pulled yet: it is taken in rather than the edit lost.
export async function patchQuickNote(cardId, fields, known = null) {
  const id = String(cardId || "");
  if (!id) return false;
  const patched = await changeQuickNotesFile((snapshot, now) => {
    let card = snapshot.cards.find((c) => String(c.id) === id);
    if (!card) {
      if (!known) return false;
      card = {
        id,
        question: known.question || "",
        answer: known.answer || "",
        status: normalizeCardStatus(known.status),
        category: known.category || null,
        ...(known.noteAnchor ? { noteAnchor: known.noteAnchor } : {})
      };
      if (known.places) snapshot.meta = { ...(snapshot.meta || {}), noteAnchors: { ...known.places, ...noteAnchorsFromMeta(snapshot.meta) } };
      snapshot.cards.push(card);
      // A card that is here is not deleted — or the push would send it up while
      // the pull skipped it, and the edit would be lost between the two.
      dropTombstonesForLiveCards(snapshot);
    }
    Object.assign(card, fields);
    card.updatedAt = now;
    card.dirty = true;
    return true;
  });
  return patched === true;
}

// Deletes notes for good (until Undo). Resolves with what was removed, each as
// { card, index }, which is exactly what putBackQuickNotes takes; `card.places` are
// the other files a word was in (./word-places.js).
export async function deleteQuickNotes(ids, known = []) {
  const wanted = new Set((ids || []).map(String).filter(Boolean));
  if (!wanted.size) return [];
  const removed = await changeQuickNotesFile((snapshot, now) => {
    const before = { cards: snapshot.cards, deletedCardIds: snapshot.deletedCardIds };
    const anchors = noteAnchorsFromMeta(snapshot.meta);
    const places = extraPlacesByNote(anchors);
    const gone = [];
    snapshot.cards.forEach((card, index) => {
      if (!wanted.has(String(card.id))) return;
      const anchor = card.noteAnchor || anchors[String(card.id)] || null;
      const extra = places.get(String(card.id));
      gone.push({ card: { ...card, ...(anchor ? { noteAnchor: anchor } : {}), ...(extra ? { places: extra } : {}) }, index });
    });
    // On the board but never pulled to this device: deleted all the same.
    for (const card of known) {
      const id = String(card?.id || "");
      if (!wanted.has(id) || gone.some((entry) => String(entry.card.id) === id)) continue;
      gone.push({ card: { ...card }, index: snapshot.cards.length });
    }
    if (!gone.length) return false;
    snapshot.cards = snapshot.cards.filter((card) => !wanted.has(String(card.id)));
    recordDeletedCardIds(snapshot, before, now);
    const tombstones = { ...(snapshot.deletedCardIds || {}) };
    const deleted = { ...(snapshot.meta?.[QUICK_NOTES_DELETED_KEY] || {}) };
    for (const { card } of gone) {
      const id = String(card.id);
      tombstones[id] = now;
      deleted[id] = now;
    }
    snapshot.deletedCardIds = tombstones;
    snapshot.meta = { ...(snapshot.meta || {}), [QUICK_NOTES_DELETED_KEY]: deleted, noteAnchors: withoutDeletedAnchors(anchors, new Set(gone.map(({ card }) => String(card.id)))) };
    return gone;
  });
  if (!Array.isArray(removed)) return [];
  dropPendingQuickNoteAnchors(removed.map((entry) => entry.card.id));
  return removed;
}

// Puts notes back where they were, under their own ids: an Undo, or a copy of
// the whole file coming back out of Recently deleted. Keeping the id keeps
// everything that hangs on it — when it was pinned, its source link, and any
// [[link]] another file makes to it. A note that is already here is left alone.
export async function putBackQuickNotes(entries) {
  const list = (entries || []).filter((entry) => entry?.card?.id);
  if (!list.length) return 0;
  const anchorPatch = {};
  const back = await changeQuickNotesFile((snapshot, now) => {
    const here = new Set(snapshot.cards.map((card) => String(card.id)));
    let count = 0;
    for (const { card, index } of [...list].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))) {
      const id = String(card.id);
      if (here.has(id)) continue;
      here.add(id);
      const { syncBase: _base, pinnedAt: _pinned, places, ...rest } = card;
      const at = Number.isInteger(index) ? Math.min(index, snapshot.cards.length) : snapshot.cards.length;
      snapshot.cards.splice(at, 0, { ...rest, id, dirty: true, updatedAt: now });
      const anchor = trimNoteAnchor(card.noteAnchor);
      if (anchor) anchorPatch[id] = anchor;
      Object.assign(anchorPatch, places || {});
      count += 1;
    }
    if (!count) return false;
    dropTombstonesForLiveCards(snapshot);
    const deleted = { ...(snapshot.meta?.[QUICK_NOTES_DELETED_KEY] || {}) };
    for (const id of here) delete deleted[id];
    snapshot.meta = {
      ...(snapshot.meta || {}),
      [QUICK_NOTES_DELETED_KEY]: deleted,
      noteAnchors: { ...noteAnchorsFromMeta(snapshot.meta), ...anchorPatch }
    };
    return count;
  });
  if (!back) return 0;
  if (Object.keys(anchorPatch).length) queuePendingQuickNoteAnchors(anchorPatch);
  return back;
}

// Adds to or takes from the files a word is listed in (./word-places.js). `add` is
// { key: place }; `remove` is the keys of places that are gone. Resolves with whether
// it was written. `known` is the board's own copy, as for patchQuickNote.
export async function changeWordPlaces(cardId, { add = {}, remove = [] }, known = null) {
  const id = String(cardId || "");
  const changed = await changeQuickNotesFile((snapshot, now) => {
    if (!snapshot.cards.some((card) => String(card.id) === id) && !known) return false;
    const deleted = { ...(snapshot.meta?.[QUICK_NOTES_DELETED_KEY] || {}) };
    for (const key of remove) deleted[key] = now;
    snapshot.meta = {
      ...(snapshot.meta || {}),
      [QUICK_NOTES_DELETED_KEY]: deleted,
      noteAnchors: withoutDeletedAnchors({ ...noteAnchorsFromMeta(snapshot.meta), ...add }, new Set(remove))
    };
    return true;
  });
  if (changed !== true) return false;
  if (remove.length) dropPendingQuickNoteAnchors(remove);
  if (Object.keys(add).length) queuePendingQuickNoteAnchors(add);
  return true;
}

// A whole quick notes file, merged into the one that is there: what Restore does
// with a copy in Recently deleted. Written back as a file of its own it would be
// a second "quick_notes" the board never reads.
export async function mergeQuickNotesFileBack(copy) {
  const anchors = noteAnchorsFromMeta(copy?.meta);
  const places = extraPlacesByNote(anchors);
  const count = await putBackQuickNotes((copy?.cards || []).map((card, index) => ({
    card: { ...card, noteAnchor: card.noteAnchor || anchors[String(card.id)] || undefined, places: places.get(String(card.id)) },
    index
  })));
  const mine = readCachedQuickNoteCategories();
  const missing = quickNoteCategoriesFromMeta(copy?.meta).filter((cat) => !mine.some((c) => c.id === cat.id));
  if (missing.length) {
    await adoptQuickNoteCategories([...mine, ...missing]);
    queuePendingQuickNoteCategoryOps(
      (await ensureLocalQuickNotesSnapshot())?.snapshot?.deckId,
      missing.map((cat) => categoryUpsertOp(cat, { name: cat.name, color: cat.color }))
    );
  }
  // On disk before the caller forgets the copy it came from.
  const local = await ensureLocalQuickNotesSnapshot();
  if (local) await deckWriteSettled(local.localId);
  return { count, localId: local?.localId || null };
}
