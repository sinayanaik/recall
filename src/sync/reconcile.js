// The whole two-way sync: pull each cloud deck in, push each local deck up,
// and decide what to do when both sides changed.
//
// The deletion rules here are the highest-consequence code in the app. An
// empty cloud read is never treated as "everything was deleted"; a deletion is
// never inferred from a single absence; and a large removal always asks first.

import { LAST_USER_STORAGE_KEY } from "../boot.js?v=__BUILD__";
import { hasActiveDeck } from "../cards/card-status.js?v=__BUILD__";
import { showCard } from "../cards/card-view.js?v=__BUILD__";
import { SESSION_EXPIRED_MESSAGE, isSessionExpiredError, refreshSessionOnce, verifiedCloudUserId } from "../cloud/auth.js?v=__BUILD__";
import { CARD_FETCH_DECK_CHUNK, DECK_SYNC_INDEX_COLUMNS, deckTombstoneTableMissing, fetchCardsForDecks, fetchCloudDeckIndex, fetchCloudDeckRows, fetchDeletedDeckIds, isMissingNotesColumnError, isMissingRelationError } from "../cloud/deck-list.js?v=__BUILD__";
import { CLOUD_TIMEOUT_MS, abortable, isTransientCloudError, mapWithConcurrency, withRetry, withTimeout } from "../cloud/net.js?v=__BUILD__";
import { syncS3ConfigWithCloud } from "../cloud/s3-config-sync.js?v=__BUILD__";
import { syncCalloutTypesWithCloud } from "../cloud/callout-sync.js?v=__BUILD__";
import { syncFoldersWithCloud } from "../cloud/folder-sync.js?v=__BUILD__";
import { syncReadingStatsWithCloud } from "../stats/stats-sync.js?v=__BUILD__";
import { syncReadingLogWithCloud } from "../stats/reading-log-sync.js?v=__BUILD__";
import { flushPendingStyleSync } from "../cloud/style-sync.js?v=__BUILD__";
import { isSignedIn, supabaseClient } from "../cloud/supabase-client.js?v=__BUILD__";
import { laterIsoTimestamp } from "../cloud/web-decks.js?v=__BUILD__";
import { el } from "../core/dom.js?v=__BUILD__";
import { state } from "../core/state.js?v=__BUILD__";
import { normalizeCardStatus, slugifyFileName } from "../export/markdown.js?v=__BUILD__";
import { flushPendingImageUploads } from "../images/outbox.js?v=__BUILD__";
import { joinHighlightNotesTail, splitHighlightNotesTail } from "../format/notes-fence.js?v=__BUILD__";
import { normalizeDeckCategory } from "../library/folders.js?v=__BUILD__";
import { beginIndexBatch, deleteDeckFromLibrary, endIndexBatch, loadDeckFromLibrary, readLocalDeckIndex, saveDeckToLibrary, writeLocalDeckIndex } from "../library/local-library.js?v=__BUILD__";
import { renderMyDecksList } from "../library/my-decks-render.js?v=__BUILD__";
import { TOMBSTONE_ORIGIN_INFERRED, TOMBSTONE_ORIGIN_USER, clearDeckTombstone, deckTombstoneOrigin, flushPendingUntombstones, isDeckTombstoned, queuePendingUntombstones, readDeckTombstones, removeDecksMissingFromCloud, resetActiveDeckAfterDelete, tombstoneDeck } from "../library/tombstones.js?v=__BUILD__";
import { captureBookmarkForSync } from "../notes/bookmark.js?v=__BUILD__";
import { renderNotesViewPinned } from "../notes/notes-view.js?v=__BUILD__";
import { warmDeckImageCache } from "../pwa/service-worker-client.js?v=__BUILD__";
import { flushPendingQuickNoteAnchors } from "../quick-notes/anchors.js?v=__BUILD__";
import { refreshQuickNotesBoardAfterSync } from "../quick-notes/board.js?v=__BUILD__";
import { flushPendingQuickNoteCategories } from "../quick-notes/categories.js?v=__BUILD__";
import { QUICK_NOTES_DECK_TITLE, QUICK_NOTES_DELETED_KEY, QUICK_NOTES_ID_PREFIX, isQuickNotesFileId, quickNotesDeletedIn } from "../quick-notes/palette.js?v=__BUILD__";
import { noteLinkAliasesFor } from "../render/note-links.js?v=__BUILD__";
import { deckStoreUnreadable, deleteDeckSnapshot, holdDeckLock, readDeckSnapshot, readDeckSnapshotFresh, withDeckLock, writeDeckSnapshot } from "../storage/deck-store.js?v=__BUILD__";
import { scheduleDocumentBackfill } from "../storage/document-migration.js?v=__BUILD__";
import { describeSignedOutProblem } from "../storage/health.js?v=__BUILD__";
import { ADOPT_DELETION_MAX_FRACTION, ADOPT_DELETION_MIN_CAP, LAST_GLOBAL_SYNC_ERROR_KEY, LAST_GLOBAL_SYNC_KEY, MISSING_DECK_MIN_AGE_MS, MISSING_DECK_MIN_SIGHTINGS, NOTES_CONFLICT_SUFFIX, clearBackgroundSyncProblem, clearMissingDeckWatch, readMissingDeckWatch, reportBackgroundSyncProblem, writeMissingDeckWatch } from "../storage/keys.js?v=__BUILD__";
import { deckAutosaveTimer, describeSyncError, isQuotaExceededError, persistWorkingDeck, setDeckAutosaveTimer } from "../storage/quota.js?v=__BUILD__";
import { rearmAutoSync } from "./auto-sync.js?v=__BUILD__";
import { cardIsDirty, cardSyncBase, cardSyncSignature, mergeCloudCardsIntoSnapshot, readCardTombstones, reconcileCardsBeforePush } from "./cards.js?v=__BUILD__";
import { calculateSyncDiff, syncTextChanged, syncTextFingerprint } from "./diff.js?v=__BUILD__";
import { documentLocatorsAhead, mergeDeckMeta, mergeDocumentAnnotations, reconcileDeckBeforePush } from "./document-sync.js?v=__BUILD__";
import { mergeNoteBodies } from "./notes-merge3.js?v=__BUILD__";
import { cardConflictHunks, stashConflictHunks, stashLosingNotes } from "./conflict-stash.js?v=__BUILD__";
import { refreshSyncIndicatorBaseline, renderDeckEmptyState, setSyncIndicator, updateDeckEmptyStatus } from "./indicator.js?v=__BUILD__";
import { pushDeckRowsToCloud } from "./push.js?v=__BUILD__";
import { showSyncReport } from "./report.js?v=__BUILD__";
import { clockSkewedAhead, cloudMovedSince, cloudPushInFlight, deckHasLocalEdits, describeSyncStats, documentSlotsChanged, emptySyncStats, isNoOpStats, metaRecordDelta, metaSentDelta, nextSyncStamp, quickNoteCategoriesDiffer, totalSyncStats, tsMs } from "./stats.js?v=__BUILD__";
import { repairSnapshotText } from "./text-repair.js?v=__BUILD__";
import { commitEditIfActive } from "../ui/edit-mode.js?v=__BUILD__";
import { setButtonLoading, setStatus, showConfirmModal, showToast } from "../ui/feedback.js?v=__BUILD__";
import { setStyleStatus } from "../ui/style-settings.js?v=__BUILD__";

// Pulls one cloud deck (metadata already in hand) plus its cards into the local
// library, WITHOUT disturbing the active in-memory deck. Stamps the local copy
// with the cloud's `updated_at` so they read as in sync afterwards.
// `prefetchedCards`: this deck's cloud rows in position order if the caller
// already batch-fetched them (see fetchCardsForDecks), else null to fetch here.
export async function pullCloudDeckToLibrary(cloud, prefetchedCards = null) {
  let cards = prefetchedCards;
  if (!cards) {
    const { data, error } = await supabaseClient
      .from("cards")
      .select("*")
      .eq("deck_id", cloud.id)
      .order("position", { ascending: true });
    if (error) throw error;
    cards = data;
  }
  // Everything below merges this device's copy with the cloud's and writes the
  // result, so it must not interleave with another writer for the same deck —
  // an autosave or a quick-note pin landing mid-merge would be computed away.
  // The network fetch above is deliberately OUTSIDE the lock: it can take
  // seconds, and holding a deck lock across it would stall editing.
  // The lock id matches the localId resolved inside (both fall back to the
  // same deterministic `ld_cloud_<id>`), so they can't diverge.
  const lockId = readLocalDeckIndex().find((m) => String(m.deckId) === String(cloud.id))?.id || `ld_cloud_${cloud.id}`;
  return withDeckLock(lockId, () => pullCloudDeckIntoLibraryLocked(cloud, cards));
}

// The merge itself. Only ever called while holding this deck's lock, so it may
// assume nothing else rewrites this deck's snapshot or index entry between its
// read and its write. Must not call any other locked operation (deadlock).
export async function pullCloudDeckIntoLibraryLocked(cloud, cards) {
  const existing = readLocalDeckIndex().find((m) => String(m.deckId) === String(cloud.id));
  // Derived from cloud.id rather than a random generateLocalDeckId() when no
  // local entry exists yet: this "find existing, else create" isn't atomic
  // (read the index, then write it back), so two overlapping reconciles for
  // the SAME cloud deck — most commonly two tabs of the app open at once,
  // each with its own independent in-memory reconcile guard — can both miss
  // seeing each other's in-progress write and each mint a DIFFERENT random
  // id. Whichever's index write lands last "wins"; the other's snapshot is
  // never referenced by the index again and leaks in localStorage forever.
  // A deterministic id means both racing calls converge on the same key —
  // one just overwrites the other with equivalent data, no orphan created.
  const localId = existing?.id || `ld_cloud_${cloud.id}`;

  // Read whatever this device already holds BEFORE building the new snapshot —
  // it's both the merge base and the diff base for the sync report. Note this
  // now genuinely throws (not returns null) on a real read failure, and that
  // is deliberately allowed to abort this deck's pull (via this function's own
  // caller, which already catches per-deck) rather than treated as "no local
  // copy" — pretending a read failure means the deck never existed here would
  // merge the cloud copy in as if this device had nothing local to protect,
  // discarding any of THIS device's dirty cards for the deck in the process.
  const oldSnapshot = existing ? await readDeckSnapshotFresh(localId) : null;

  // Distinguish "the cloud says these notes are empty" from "this row never
  // carried a notes column". Both look like a falsy `cloud.notes`, and the
  // second one used to be written as an empty string — silently destroying
  // every note in the deck. `in` is the discriminator that works: a real deck
  // row from select("*") always HAS the key (null if the user cleared it),
  // while a slim index row (DECK_INDEX_COLUMNS) has no such key at all.
  // Deliberately not a throw: keeping what this device already holds is always
  // the safe outcome, and the deck's cards can still merge normally.
  const cloudCarriesBody = Object.prototype.hasOwnProperty.call(cloud, "notes");
  if (!cloudCarriesBody) {
    console.warn(`Deck ${cloud.id} arrived without a notes column — keeping this device's notes and meta instead of blanking them.`);
  }
  const cloudNotes = cloudCarriesBody ? String(cloud.notes || "") : String(oldSnapshot?.notes || "");
  const cloudMeta = cloudCarriesBody
    ? (cloud.meta && typeof cloud.meta === "object" ? cloud.meta : {})
    : (oldSnapshot?.meta && typeof oldSnapshot.meta === "object" ? oldSnapshot.meta : {});
  // The meta bag stays cloud-wins for any key without a rule of its own — the
  // cloud row is the newer one, which is why we are pulling it. What it is NOT
  // is authoritative about the keys where every device holds a piece of the
  // truth, and taking those whole destroyed this device's copy exactly as the
  // push destroyed the other device's. linkIds was the one key that had been
  // noticed; mergeDeckMeta settles the rest of them (the paper, the bookmark, the
  // reader's place, the quick-note categories and anchors) on the same terms as
  // the push, with the preference the other way round.
  //
  // linkIds still goes through noteLinkAliasesFor afterwards, because the merge
  // cannot do the half that matters most here: adding the localId being resolved
  // right now, and sorting and capping so all devices converge on one array.
  const incomingMeta = mergeDeckMeta(cloudMeta, oldSnapshot?.meta, { prefer: "cloud" });
  incomingMeta.linkIds = noteLinkAliasesFor(incomingMeta, localId);
  const locatorsAhead = cloudCarriesBody && documentLocatorsAhead(incomingMeta, cloudMeta);
  // ── The document's annotations ──────────────────────────────────────────
  //
  // The second place where every device holds part of the truth. Highlighting a
  // paper on a phone in the morning and on a laptop in the afternoon writes two
  // different sets, and cloud-wins would silently throw one of them away — an
  // afternoon of reading, gone with no error and no way to tell.
  //
  // Both halves are merged, not just the records: a highlight is a record in
  // meta.pdfHighlights, but its NOTE is an entry in the fenced block at the end
  // of `notes`, and merging one without the other is what left every reader with
  // their highlights intact and the words they wrote about them replaced. See
  // src/sync/document-sync.js.
  //
  // The reader's own prose — the body above the block — is untouched by this and
  // stays cloud-wins, with the stash below catching whatever it replaces.
  //
  // The stash is read only for a deck that is actually advertising a conflict. The flag is
  // recomputed and written on every pull, so it is a reliable index of "there is
  // a stash worth looking at" — and an unconditional read here would be one more
  // IndexedDB round trip per deck per sync, on a library that can be hundreds.
  const stashed = existing?.notesConflicted ? await readDeckSnapshot(localId + NOTES_CONFLICT_SUFFIX) : null;
  const documentMerge = mergeDocumentAnnotations({
    cloudNotes,
    cloudMeta,
    localNotes: String(oldSnapshot?.notes || ""),
    localMeta: oldSnapshot?.meta,
    body: "cloud",
    // Repair, not just prevention. A device that has been diverging since before
    // this existed has annotations stranded in its conflict stash; folding the
    // stash in as one more source is what brings them back. The stash itself is
    // only cleared below, and only when its BODY turns out to match — a stash
    // holding genuinely different prose is left exactly as it is, for its
    // existing resolver in src/sync/notes-conflict.js.
    extraTails: stashed?.notes ? [splitHighlightNotesTail(String(stashed.notes)).tail] : []
  });
  // ── Both devices typed: put the two together rather than choosing ─────────
  //
  // documentMerge took the cloud's body, which is right when only the cloud
  // moved and is a coin toss when both did. With the body they last agreed on,
  // both edits can be applied — and only where the two touched the SAME lines is
  // there a question left for the resolver below.
  //
  // The tail is untouched by any of this: it is merged entry by entry above, and
  // is simply re-joined to whichever body wins.
  // The body this device and the cloud last agreed on. Absent on a deck that
  // has not synced since this existed, and mergeNoteBodies declines on that
  // rather than guessing an ancestor.
  const notesBase = typeof oldSnapshot?.syncedNotesBase === "string" ? oldSnapshot.syncedNotesBase : null;
  const cloudBodyForMerge = splitHighlightNotesTail(cloudNotes).body;
  const localBodyForMerge = splitHighlightNotesTail(String(oldSnapshot?.notes || "")).body;
  const threeWay = (oldSnapshot && syncTextChanged(cloudBodyForMerge, localBodyForMerge))
    ? mergeNoteBodies(notesBase, localBodyForMerge, cloudBodyForMerge)
    : null;
  // Everything mergeable is merged — down to the word inside a paragraph both
  // devices touched. A region the two changed in genuinely different ways keeps
  // THIS device's text in the body and the cloud's text in `pullConflictHunks`,
  // which is stashed below for the per-region resolver: nothing is dropped, and
  // only the clashing paragraph is ever asked about.
  const mergedBody = threeWay?.ok && threeWay.merged !== cloudBodyForMerge
    ? threeWay.merged
    : null;
  const pullConflictHunks = mergedBody && threeWay.conflictHunks?.length ? threeWay.conflictHunks : [];
  const notesWereMerged = Boolean(mergedBody);
  const incomingNotes = mergedBody
    ? joinHighlightNotesTail(mergedBody, splitHighlightNotesTail(documentMerge.notes).tail)
    : documentMerge.notes;
  if (documentMerge.pdfHighlights) incomingMeta.pdfHighlights = documentMerge.pdfHighlights;
  if (Object.keys(documentMerge.deletedHighlightIds).length) incomingMeta.deletedHighlightIds = documentMerge.deletedHighlightIds;
  else delete incomingMeta.deletedHighlightIds;

  const cloudIso = cloud.updated_at || new Date().toISOString();
  // The merge — not a replacement. See mergeCloudCardsIntoSnapshot: cards this
  // device changed and hasn't pushed yet survive the pull instead of being
  // silently destroyed by the cloud copy.
  let cardsConflictStashed = false;
  const { cards: mergedCards, keptLocal, blockedResurrections, deletedCardIds, conflictedCards, lostCardText } =
    mergeCloudCardsIntoSnapshot(oldSnapshot, cards, cloudIso, {
      // The quick notes: a note is dropped only when it was deleted on purpose.
      deletedOnPurpose: isQuickNotesFileId(cloud.id) ? quickNotesDeletedIn(incomingMeta) : null
    });
  if (lostCardText?.length) {
    // A card field both devices changed in ways the word merge cannot settle:
    // this device's text stays on the card, and the other's waits in the
    // conflict stash for the reader to choose — nothing is silently dropped.
    await stashConflictHunks(localId, oldSnapshot?.deckTitle || cloud.title || "", cardConflictHunks(lostCardText, mergedCards), { otherFrom: cloud.last_device || "another device" });
    cardsConflictStashed = true;
  }

  // A rename (or folder move) made here and not yet pushed survives a pull that
  // brings no rename of its own — the same three-way rule as the push side.
  const titleKeptLocal = Boolean(oldSnapshot) && typeof existing?.syncedTitle === "string"
    && (oldSnapshot.deckTitle || "") !== existing.syncedTitle && (cloud.title || "") === existing.syncedTitle;
  const categoryKeptLocal = Boolean(oldSnapshot) && typeof existing?.syncedCategory === "string"
    && normalizeDeckCategory(oldSnapshot.deckCategory) !== existing.syncedCategory
    && normalizeDeckCategory(cloud.category) === existing.syncedCategory;
  const snapshot = {
    app: "recall",
    version: 1,
    exportedAt: new Date().toISOString(),
    deckTitle: titleKeptLocal ? oldSnapshot.deckTitle : (cloud.title || ""),
    deckCategory: categoryKeptLocal ? normalizeDeckCategory(oldSnapshot.deckCategory) : normalizeDeckCategory(cloud.category),
    notes: incomingNotes,
    sourceTitle: cloud.title || "",
    importTitleHint: cloud.title || "",
    deckId: cloud.id,
    current: Number.isFinite(cloud.current_card_index) ? cloud.current_card_index : 0,
    // Deck-level bag (quick_notes' managed category set) — a pull that dropped
    // it left every pulled note pointing at categories this device no longer
    // knew the name or colour of.
    meta: incomingMeta,
    cards: mergedCards,
    localDeckId: localId,
    // See the fingerprint on the index entry below: the CLOUD's body, which is
    // both what the cloud is known to hold and the right common ancestor for the
    // next merge — a merged body is that body plus this device's own edits.
    syncedNotesBase: cloudBodyForMerge
  };
  // Deletions this device made and the cloud hasn't honoured yet. Dropping them
  // here would let the very next pull adopt the cards straight back.
  if (Object.keys(deletedCardIds).length) snapshot.deletedCardIds = deletedCardIds;

  // Deck notes are free markdown, so the card-level merge has nothing to say
  // about them and they stay last-write-wins. But losing an edit outright is
  // what this whole change exists to stop: if this device changed the notes
  // since its last confirmed sync and the cloud's copy differs, keep the losing
  // text under a sibling key so it's recoverable, and flag it in the report.
  //
  // ── Asked of the BODY only ──────────────────────────────────────────────
  //
  // A note's string is two things joined: what the reader wrote, and the fenced
  // block of highlight notes at the end of it (src/format/notes-fence.js). The
  // block is merged entry by entry above, so it is never "replaced" and there is
  // nothing to rescue — but it IS a difference, and testing the whole string
  // meant a sync whose only news was "your annotations merged" stashed a copy
  // and raised a conflict. On a PDF deck, whose body is empty because the paper
  // is the document, that is EVERY sync between two devices being read on: the
  // reported bug, exactly. So the question is put to the body.
  //
  // Through splitHighlightNotesTail rather than readerNotesBody, which is the
  // same answer by a different route: readerNotesBody memoizes ONE input, and
  // that memo belongs to the render path, where two surfaces use the returned
  // string's IDENTITY to decide "is this the same document I last painted?" on
  // every repaint of a book-sized note. A sync walking hundreds of decks through
  // it would evict that entry on every one of them.
  const oldBody = splitHighlightNotesTail(String(oldSnapshot?.notes || "")).body;
  const newBody = splitHighlightNotesTail(snapshot.notes).body;
  let notesConflicted = false;
  if (pullConflictHunks.length) {
    notesConflicted = true;
    await stashConflictHunks(localId, oldSnapshot?.deckTitle || cloud.title || "", pullConflictHunks, {
      otherFrom: cloud.last_device || "another device"
    });
  }
  // A clean three-way merge is not a conflict, and must not stash: nothing was
  // replaced, both edits are in the body below, and asking about it would be the
  // resolver firing on a merge that had nothing to resolve.
  if (oldSnapshot && !notesWereMerged && syncTextChanged(oldBody, newBody)) {
    // ── Did THIS device edit the note, or did something else about the deck
    //    move? ──────────────────────────────────────────────────────────────
    //
    // This used to be `updatedAt > lastSyncedAt`, which is a question about the
    // DECK. deckContentMatches bumps updatedAt for a card, a status, a title, a
    // highlight, an ink stroke, a page — so a reader who had only drawn on the
    // paper read as a reader who had rewritten the note, and every arriving edit
    // from the other device stashed their untouched body and raised a conflict
    // they did not cause. Two devices with one note open therefore conflicted on
    // every single sync.
    //
    // The fingerprint answers the question that was actually meant. Of the BODY
    // alone, because the fenced highlight-note block below it is merged entry by
    // entry (mergeHighlightNoteTails) and an annotation arriving must never read
    // as the reader rewriting their own prose.
    //
    // No fingerprint means a deck that has not synced since this landed, and
    // there the old test stands: guessing "unchanged" for a deck we know nothing
    // about would discard a real edit. It retires itself — the write below
    // stamps one on this very sync.
    const baseline = existing?.syncedNotesFingerprint;
    const localNotesEdited = baseline
      ? syncTextFingerprint(oldBody) !== baseline
      : tsMs(existing?.updatedAt) > tsMs(existing?.lastSyncedAt);
    // The same refusal as the push's, and the more important of the two: this is
    // the gate a device with a slow clock hits on every single sync, and it is
    // false for exactly the reason the edit is at risk — the deck's baseline was
    // stamped in this device's future by whoever pushed it, so a real local edit
    // reads as older than the deck it edits.
    const unorderableClocks = clockSkewedAhead(cloudIso);
    // Notes going from "something" to "nothing" is the destructive case, and it
    // used to be stashed only when this device had unsynced edits — so the
    // ordinary path (notes fully synced, then wiped by a bad pull) left no copy
    // at all. Whatever emptied them, a deck's entire notes body disappearing is
    // worth one recoverable copy.
    const notesBeingEmptied = oldBody.trim() && !newBody.trim();
    if ((localNotesEdited || notesBeingEmptied || unorderableClocks) && oldBody.trim()) {
      notesConflicted = true;
      // There is one stash slot per deck, and this used to write straight over
      // it — so a second conflict arriving before the first was answered
      // silently destroyed the copy the first one had rescued, which is the one
      // thing this whole mechanism exists to prevent. An unanswered stash is
      // kept and the new losing copy appended below it, so the slot only ever
      // grows until the reader resolves it.
      // `stashed` above is only read when the flag was already set; a stash can
      // outlive its flag (the resolver that accepts the synced copy clears one
      // without deleting the other), and writing over one unseen is the single
      // thing this whole mechanism exists to prevent. So look again here, where
      // the extra read is worth it and rare.
      await stashLosingNotes(localId, oldSnapshot.deckTitle || "", String(oldSnapshot.notes || ""));
    }
  } else if (stashed && !stashed.hunks?.length && !cardsConflictStashed && !syncTextChanged(splitHighlightNotesTail(String(stashed.notes || "")).body, newBody)) {
    // ── The repair ────────────────────────────────────────────────────────
    //
    // A stash whose BODY matches what this device now holds was never a conflict
    // about prose — it is annotations, stranded by the last-write-wins this
    // change removes, and they have just been folded back in above (see
    // extraTails). So the slot is emptied and the flag cleared, which is what
    // takes a deck that has been raising a conflict on every single sync back to
    // a clean one. A stash whose body genuinely differs falls into neither
    // branch and is left exactly where it is.
    deleteDeckSnapshot(localId + NOTES_CONFLICT_SUFFIX);
  }

  // A stash of clashing paragraphs from an earlier sync that nobody has answered
  // yet still needs answering — this pull recomputing the flag must not hide it.
  if (!notesConflicted && (stashed?.hunks?.length || cardsConflictStashed)) notesConflicted = true;

  // Diff the merged result against whatever was on this device before, for the
  // detailed sync report — a brand-new-to-this-device deck just reports its
  // total card count instead of an add/edit/delete breakdown.
  let stats;
  if (oldSnapshot) {
    const oldStatusById = Object.fromEntries((oldSnapshot.cards || []).map((c) => [String(c.id), c.status]));
    // calculateSyncDiff(local, web) reports "added" as local-only and
    // "deleted" as web-only. Here "local"=old snapshot (the outgoing side) and
    // "web"=the merged result (what this device now holds), so from the pull's
    // point of view those two are swapped: merged-only cards are what just
    // arrived, and old-only cards are what's now gone. `position` is supplied
    // because the merged cards carry none of their own — the array order IS
    // the position, and without it no reorder would ever be reported.
    const mergedForDiff = mergedCards.map((card, index) => ({ ...card, position: index }));
    const diff = calculateSyncDiff(oldSnapshot.cards || [], mergedForDiff, oldStatusById, { fuzzy: false });
    // calculateSyncDiff already separates edits from restacks, moves and
    // recategorisations — keep them apart rather than summing them into one
    // "updated" count the report can't explain.
    stats = {
      ...emptySyncStats(),
      cardsAdded: diff.deleted,
      cardsDeleted: diff.added,
      cardsEdited: diff.edited,
      cardsMoved: diff.moved,
      statusChanges: diff.statusChanges,
      categoryChanges: diff.categoryChanges,
      cardsKeptLocal: keptLocal,
      cardConflicts: conflictedCards || 0,
      // The BODY, separately from the annotations below it. "Your notes were
      // replaced" and "your highlights merged" are not the same news, and
      // reporting them as one line meant a sync that only moved annotations read
      // as an edit to the reader's own writing.
      notesChanged: syncTextChanged(oldBody, newBody),
      highlightsMerged: documentMerge.highlightsAdopted,
      highlightsRemovedHere: documentMerge.highlightsRemoved,
      highlightNotesMerged: documentMerge.highlightNotesMerged + documentMerge.highlightNotesAdopted,
      notesConflicted,
      notesMerged: notesWereMerged,
      titleChanged: syncTextChanged(oldSnapshot.deckTitle || "", snapshot.deckTitle || ""),
      deckCategoryChanged: normalizeDeckCategory(oldSnapshot.deckCategory) !== normalizeDeckCategory(snapshot.deckCategory),
      // The quick-note category DEFINITIONS live in decks.meta, so a rename or
      // recolour on another device arrives here and nowhere else.
      noteCategoriesChanged: quickNoteCategoriesDiffer(oldSnapshot.meta, snapshot.meta),
      // Symmetric with the push side's readingPositionSynced (see
      // pushLibraryDeckToCloud): another device's reading position can be the
      // ONLY thing that moved, and it touches neither a card nor the notes
      // text, so none of the diffs above would ever notice it on their own.
      // Compared by offset, not `at` — `at` is a fresh timestamp on every
      // capture even when the position didn't actually move.
      readingPositionSynced: Boolean(snapshot.meta?.readingPosition)
        && snapshot.meta.readingPosition.offset !== oldSnapshot.meta?.readingPosition?.offset,
      // The typed blocks and the paper itself. Neither touches a card, the notes
      // body or a highlight, so none of the diffs above can see either — and a
      // pull whose only news was one of them scored all-zero, which isNoOpStats
      // reads as "nothing happened". The deck was then reported as already
      // matching the cloud and the open copy was never reloaded, over a snapshot
      // this function had just rewritten.
      ...(() => {
        const blocks = metaRecordDelta(oldSnapshot.meta, snapshot.meta, "pdfBlocks");
        const docs = documentSlotsChanged(oldSnapshot.meta, snapshot.meta);
        return {
          blocksMerged: blocks.adopted,
          blocksRemovedHere: blocks.removed,
          documentAttached: docs.attached,
          documentPagesChanged: docs.pagesChanged,
          documentRemovedHere: docs.removed
        };
      })()
    };
  } else {
    stats = { ...emptySyncStats(), cardsAdded: snapshot.cards.length, notesChanged: Boolean(newBody.trim()) };
  }

  // Derived from the copy it replaces (see parentRev in writeDeckSnapshot).
  if (oldSnapshot?.rev) snapshot.rev = oldSnapshot.rev;
  writeDeckSnapshot(localId, snapshot);

  const meta = {
    id: localId,
    title: snapshot.deckTitle || "Untitled file",
    category: snapshot.deckCategory,
    cardCount: snapshot.cards.length,
    hasNotes: Boolean(snapshot.notes.trim()),
    // Kept in step with finishSaveDeckToLibrary's copy of this entry.
    pageCount: Number(snapshot.meta?.notebook?.pages) || 0,
    // Persisted (not just in the one-off sync report) so the "Synced" pill and
    // the My Decks table keep reflecting it after the report modal is closed.
    // A pull recomputes notesConflicted authoritatively, but it says nothing
    // about whether this device's notes ever reached the cloud — only a push
    // can establish or clear that, so carry it rather than dropping it.
    notesConflicted,
    notesSyncFailed: existing?.notesSyncFailed || false,
    // Normally the cloud's timestamp, so the two read as in sync. But when the
    // merge KEPT local cards, this deck still owes the cloud a push — stamping
    // it with the cloud's time would make the push pass skip it and those
    // rescued cards would sit here forever, never reaching the other devices.
    // Same for a blocked resurrection: the cloud still holds a card this device
    // deleted, and only a push will remove it there.
    // ...and a merged notes body is the third: the text this pull produced is in
    // neither the cloud's copy nor the one this device had, so the deck still
    // owes the cloud a push. Stamping it aligned would leave the merge sitting
    // on one device for ever, which is what two assertions in
    // tools/sync-reconcile-check.mjs said before this clause existed.
    // And a fourth: the merge carried a paper's bucket key, hash or retired
    // old location back from this device's copy (documentLocatorsAhead). The
    // cloud lacks it, and every other device needs it to find the paper.
    updatedAt: (keptLocal || blockedResurrections || notesWereMerged || locatorsAhead || titleKeptLocal || categoryKeptLocal) ? new Date().toISOString() : cloudIso,
    createdAt: cloud.created_at || existing?.createdAt || cloudIso,
    // Distinct from updatedAt (which also bumps on plain local edits) — this
    // specifically means "last confirmed match with the cloud", surfaced in
    // the sync indicator pill.
    lastSyncedAt: cloudIso,
    // The body this device and the cloud now agree on, so the next sync can ask
    // which of them moved rather than guessing from the deck's timestamp. See
    // syncTextFingerprint. Written on every pull and every push, and of the body
    // alone — the fenced highlight-note block is merged per entry and is not an
    // edit to the reader's prose.
    // ── The CLOUD's body, not the one this device now holds ─────────────────
    //
    // The baseline means "the body the cloud is known to hold", and after a
    // three-way merge those are two different strings: the merged text lives
    // only here until it is pushed. Recording the merged text would make the
    // next push read as "this device did not edit the note" — because its body
    // would match its own baseline — and adopt the cloud's copy straight back
    // over the merge. Two assertions in tools/sync-reconcile-check.mjs said so.
    //
    // The merged text is a descendant of the cloud's body (it is that body plus
    // this device's own edits), so the cloud's copy is also the right common
    // ancestor for the next merge. When nothing was merged the two are the same
    // string anyway — the pull takes the cloud's body.
    syncedNotesFingerprint: syncTextFingerprint(cloudBodyForMerge),
    // ...and the card position the cloud holds, for the same reason and read by
    // the same kind of gate: a device that has not moved its own place in the
    // cards must not push it over the place another device set. Without a
    // baseline the only test available is "mine differs from theirs", which is
    // true on the device that never moved as often as on the one that did.
    syncedCurrentIndex: Number.isFinite(cloud.current_card_index) ? cloud.current_card_index : 0,
    // The title and folder the cloud holds — what the next merge of each reads.
    syncedTitle: cloud.title || "",
    syncedCategory: normalizeDeckCategory(cloud.category),
    // Who wrote what this device just took, for the report and the pill.
    lastSyncedFrom: cloud.last_device || existing?.lastSyncedFrom || null,
    // Take whichever "last opened" is more recent — this device's own record,
    // or the cloud's (another device may have opened it more recently).
    accessedAt: laterIsoTimestamp(existing?.accessedAt, cloud.last_accessed_at),
    deckId: String(cloud.id),
    // The merged alias set computed above — see incomingMeta. Mirrored onto the
    // index for the same reason the save path does it: the link index reads
    // this, not snapshots.
    linkIds: incomingMeta.linkIds,
  };
  writeLocalDeckIndex([meta, ...readLocalDeckIndex().filter((m) => m.id !== localId)]);
  // A deck pulled on wifi should be fully readable on the train — including its
  // images, which live on the Storage origin and are otherwise only cached once
  // they've actually been displayed.
  warmDeckImageCache(snapshot);
  return { localId, meta, stats };
}

// Pushes one library deck (by its local metadata) to the cloud, WITHOUT
// disturbing the active in-memory deck. Mints a stable cloud id if the deck has
// never been synced, then records it locally and aligns the timestamp.
// ── The invariant every one of the merges above rests on ──────────────────
//
// A deck is one cloud row plus its cards, and one deck-level `updatedAt` decides
// the direction — so a device NEVER pushes and pulls the same deck in one run.
// Any device with a local change of any kind takes the push branch, which means:
//
//     A PUSH IS A MERGE OF EVERY CLASS OF CONTENT, NEVER A REPLACE.
//
// A push from a device that did not touch class C must leave the cloud's copy of
// C exactly as it found it — for C in: the cards, the notes body, the fenced
// highlight-note tail, the highlights and ink, the typed blocks, the notebook's
// pages, the attached paper, the reading position, the bookmark, the link ids,
// the quick-note categories and the note anchors.
//
// That sentence is what "different panels of one deck, edited on different
// devices" means in practice — cards on the laptop, the notebook on the phone,
// the paper's margins on the tablet — and every one of those classes has a
// mechanism behind it: reconcileCardsBeforePush, mergeDeckMeta key by key,
// mergeRecordsById for the id'd records, mergeHighlightNoteTails for the fenced
// block, and mergeNoteBodies for the prose. The notes body was the one class
// where it was NOT true, which is what made it worth writing down.
//
// tools/sync-reconcile-check.mjs asserts it once per class, so the next key
// somebody adds to the meta bag without a rule fails there rather than in
// somebody's library.
//
// Convergence takes TWO rounds, by construction and not by accident: a push
// adopts the other device's work into the local copy and sends the union, and
// the other device adopts that union on its next sync.
//
// ── Losing the race, and doing the whole merge again ──────────────────────
//
// pushDeckRowsToCloud writes the deck row only if the cloud still holds the row
// the merge was computed against, and raises DeckRowMovedError when it does not.
// The answer to that is NOT to write again: the notes, the meta bag and the card
// list this push is holding were all merged against a row that no longer exists,
// so re-sending them is the overwrite the compare-and-swap exists to refuse.
//
// So the retry is of the merge, not of the write. Re-read the deck's real row
// and its real cards, hand them back to pushLibraryDeckToCloud, and let it
// reconcile against what is actually there now. The second attempt sees the
// other device's work and sends the union.
//
// Bounded at three, and the third failure is reported as a failed deck like any
// other. A deck that cannot win a race in three tries has something else wrong
// with it — a device in a tight sync loop, a clock that makes every stamp
// unorderable — and an unbounded retry against that is a sync that never ends
// and never says why. A retry is not an error and is not logged as one: it is
// counted, and only the exhaustion is reported.
export const PUSH_RACE_MAX_ATTEMPTS = 3;

export async function pushLibraryDeckToCloud(localMeta, options = {}) {
  let attempt = 0;
  let attemptOptions = options;
  for (;;) {
    try {
      const result = await pushLibraryDeckToCloudOnce(localMeta, attemptOptions);
      if (attempt) result.stats.pushRetried = attempt;
      return result;
    } catch (error) {
      attempt += 1;
      if (!error?.deckRowMoved || attempt >= PUSH_RACE_MAX_ATTEMPTS) throw error;
      console.warn(`Deck ${localMeta.deckId} was written by another device mid-push — re-merging (attempt ${attempt + 1} of ${PUSH_RACE_MAX_ATTEMPTS})`);
      // The row AND the cards, because the other device may have added, edited
      // or deleted either. Read together, so the pair the next attempt merges
      // against is one moment's worth of cloud rather than two.
      const [rows, cardsByDeck] = await withSessionRetry("re-read a file after a push race", () => Promise.all([
        withRetry(() => fetchCloudDeckRows([localMeta.deckId]), { label: "file body" }),
        withRetry(() => fetchCardsForDecks([localMeta.deckId]), { label: "file cards" })
      ]));
      const freshDeck = rows.get(String(localMeta.deckId));
      // Gone entirely, between our read and now: another device deleted the
      // deck. Not a race to retry — the next reconcile's tombstone pass is what
      // answers a deletion, and re-creating the row here would resurrect it.
      if (!freshDeck) throw error;
      attemptOptions = {
        ...attemptOptions,
        cloudExists: true,
        cloudDeck: freshDeck,
        webCards: cardsByDeck.get(String(localMeta.deckId)) || []
      };
      // The local index entry moved too — the previous attempt's own writes to
      // it are what the next merge's baselines read.
      localMeta = readLocalDeckIndex().find((entry) => entry.id === localMeta.id) || localMeta;
    }
  }
}

// ── Held across the read-merge-write, released before the network ──────────
//
// Everything from reading the local copy to writing the merged one back used
// to rely on having no `await` in between, which made it atomic in this tab and
// in no other: a second window saving the same deck in that gap had its edit
// written over by this push's older copy. So the deck's lock (every window's)
// is held for that stretch and dropped before the upload, and taken again for
// the write-back after it.
async function pushLibraryDeckToCloudOnce(localMeta, options = {}) {
  let release = await holdDeckLock(localMeta.id);
  const unlock = () => {
    if (!release) return;
    const done = release;
    release = null;
    done();
  };
  try {
    return await pushLibraryDeckToCloudHeld(localMeta, options, unlock);
  } finally {
    unlock();
  }
}

async function pushLibraryDeckToCloudHeld(localMeta, { cloudExists = false, cloudDeck = null, webCards = null } = {}, unlock = () => {}) {
  const snapshot = await readDeckSnapshotFresh(localMeta.id);
  if (!snapshot) throw new Error("Local file snapshot missing");

  // Before anything reads this deck's text, take out what Postgres refuses (a
  // NUL from a PDF's own title or glyph mapping — see repairSnapshotText). Here
  // as well as in finishSaveDeckToLibrary, because a deck can be imported,
  // synced and never opened again, and because a snapshot restored from an old
  // archive lands on disk without passing through a save at all.
  //
  // At the TOP so the repaired text is what the merges below, `pushedCards` and
  // `pushedSignatureById` all see: that is what leaves this device and the cloud
  // holding the same string, and therefore what stops every card in the book
  // reading as edited on every subsequent sync.
  //
  // Persisted through the conditional writes that already exist rather than a
  // write of its own — a clean deck (which is every other deck) must not cost an
  // extra snapshot write per sync.
  const titleBeforeRepair = snapshot.deckTitle;
  let snapshotNeedsWrite = repairSnapshotText(snapshot) > 0;
  const titleWasRepaired = snapshot.deckTitle !== titleBeforeRepair;

  let deckId = snapshot.deckId || localMeta.deckId || null;
  let isNewDeck = !cloudExists;
  if (!deckId) {
    const base = slugifyFileName(snapshot.deckTitle || "deck") || "deck";
    deckId = `${base}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    isNewDeck = true;
  }

  // MONOTONIC past the cloud row this push is about to replace. The stamp is
  // written by this device's clock, and it is what every other device compares
  // against — so a device running slow wrote `updated_at` BACKWARDS, and the
  // faster device then read its own older copy as the newer one and pushed
  // straight back over this one's work, with the stash gate (which is another
  // comparison of the same two clocks) staying quiet throughout. Bumping past
  // the row we merged against costs a millisecond and makes the write mean what
  // it says: this copy supersedes that one. See nextSyncStamp.
  const now = nextSyncStamp(new Date().toISOString(), cloudDeck?.updated_at);
  // ── The title and folder are merged, not sent ────────────────────────────
  //
  // Both used to go up as this device held them, so a deck pushed for any reason
  // put back a rename (or a move to another folder) made on another device.
  // With the values the two last agreed on, a side that did not change one
  // takes the other's.
  let titleAdoptedHere = false;
  let categoryAdoptedHere = false;
  if (cloudExists && cloudDeck) {
    if (typeof localMeta.syncedTitle === "string"
        && (snapshot.deckTitle || "") === localMeta.syncedTitle
        && typeof cloudDeck.title === "string" && cloudDeck.title !== localMeta.syncedTitle) {
      snapshot.deckTitle = cloudDeck.title;
      titleAdoptedHere = true;
    }
    if (typeof localMeta.syncedCategory === "string"
        && normalizeDeckCategory(snapshot.deckCategory) === localMeta.syncedCategory
        && cloudDeck.category && normalizeDeckCategory(cloudDeck.category) !== localMeta.syncedCategory) {
      snapshot.deckCategory = normalizeDeckCategory(cloudDeck.category);
      categoryAdoptedHere = true;
    }
    if (titleAdoptedHere || categoryAdoptedHere) snapshotNeedsWrite = true;
  }
  const title = snapshot.deckTitle || "Untitled File";
  const deckCategory = normalizeDeckCategory(snapshot.deckCategory);

  // Reconcile against the deck's actual cloud rows BEFORE sending anything. The
  // push is authoritative — it prunes every cloud card missing from what we send
  // — but the copy we hold may be stale, and a stale copy pushed as-is both
  // resurrects cards other devices deleted and deletes cards they added. The
  // reconcile is only possible when we genuinely know the cloud's card list:
  // `webCards` is null for a deck the cloud doesn't have yet (nothing to
  // reconcile against) and fetchCardsForDecks now count-verifies its read and
  // throws on a short/shifted one rather than returning it, so an array here
  // is always complete. See reconcileCardsBeforePush.
  let cardsRemovedHere = 0;
  let cardsAdoptedHere = 0;
  let cardsUpdatedHere = 0;
  let cardConflicts = 0;
  let cardHunksToStash = null;
  // Ids this push is about to delete from the cloud on a tombstone's say-so.
  // Once the push lands they've served their purpose and are retired below.
  let tombstonesBeingPruned = [];
  // The quick notes file says what was deleted in words the other devices can
  // read, rather than leaving them to infer it from a row that is not there: the
  // notes this device deleted join meta.quickNotesDeleted, which goes up with
  // the rest of the bag below. See src/quick-notes/palette.js.
  const isQuickNotesFile = isQuickNotesFileId(deckId);
  if (isQuickNotesFile) {
    const deletedHere = readCardTombstones(snapshot);
    if (Object.keys(deletedHere).length) {
      snapshot.meta = {
        ...(snapshot.meta || {}),
        [QUICK_NOTES_DELETED_KEY]: quickNotesDeletedIn(snapshot.meta, { [QUICK_NOTES_DELETED_KEY]: deletedHere })
      };
      snapshotNeedsWrite = true;
    }
  }
  // A note that is here is not deleted — an Undo, or an edit made on one device
  // after another had deleted it. Its record goes, or the next device to miss
  // the note would believe it.
  const forgetDeletionsOfLiveNotes = () => {
    const record = isQuickNotesFile ? snapshot.meta?.[QUICK_NOTES_DELETED_KEY] : null;
    if (!record || !(snapshot.cards || []).some((card) => record[String(card.id)])) return;
    const left = { ...record };
    for (const card of snapshot.cards || []) delete left[String(card.id)];
    snapshot.meta = { ...snapshot.meta, [QUICK_NOTES_DELETED_KEY]: left };
  };
  if (!cloudExists) forgetDeletionsOfLiveNotes();
  if (cloudExists && Array.isArray(webCards)) {
    const reconciled = reconcileCardsBeforePush(snapshot, webCards, {
      deletedOnPurpose: isQuickNotesFile ? quickNotesDeletedIn(snapshot.meta, cloudDeck?.meta) : null
    });
    cardsRemovedHere = reconciled.dropped;
    cardsAdoptedHere = reconciled.adopted;
    // Cards another device edited since this one last pulled, now taken (or
    // merged in) instead of being sent back over that edit.
    cardsUpdatedHere = reconciled.refreshed || 0;
    cardConflicts = reconciled.conflictedCards || 0;
    if (reconciled.lostCardText?.length) cardHunksToStash = cardConflictHunks(reconciled.lostCardText, reconciled.cards);
    tombstonesBeingPruned = Object.keys(reconciled.deletedCardIds);
    const tombstonesRetired = Object.keys(readCardTombstones(snapshot)).length !== tombstonesBeingPruned.length;
    snapshot.cards = reconciled.cards;
    if (tombstonesBeingPruned.length) snapshot.deletedCardIds = reconciled.deletedCardIds;
    else delete snapshot.deletedCardIds;
    // Persist it now, not after the push: the merged list is the truth about
    // this device from this moment on, and a push that fails halfway must not
    // leave the resurrections it was about to re-upload sitting in the snapshot.
    // Only when something actually moved, though — most syncs change nothing
    // here, and rewriting every deck's snapshot on every sync is pure quota
    // churn on the device where quota is already the binding constraint.
    if (cardsRemovedHere || cardsAdoptedHere || cardsUpdatedHere || tombstonesRetired || snapshotNeedsWrite) {
      writeDeckSnapshot(localMeta.id, snapshot);
      snapshotNeedsWrite = false;
    }
  }

  // ── And the same for `notes` and `meta` ─────────────────────────────────
  //
  // The half that was missing. Both columns were sent WHOLE, so a device that
  // pushed without having pulled overwrote the cloud's highlights, every word
  // written about them, and every other key in the shared meta bag — which,
  // because the pull gate is a timestamp comparison, is exactly what a device
  // with any local edit at all does. See reconcileDeckBeforePush and
  // mergeDeckMeta.
  //
  // The merged result is written back into the snapshot too, not just sent: a
  // device that only ever pushes would otherwise never hold the other's work,
  // since its own push makes it the newest and the next sync pushes again.
  // The body this device and the cloud last agreed on, for the three-way merge.
  // Read before the await-free critical section below rather than inside it, and
  // absent for a deck that has not synced since this existed — mergeNoteBodies
  // declines on a null base and everything falls back to what it did before.
  const notesBase = typeof snapshot.syncedNotesBase === "string" ? snapshot.syncedNotesBase : null;
  const documentPush = cloudExists
    ? reconcileDeckBeforePush(snapshot, cloudDeck, {
      notesBaseline: localMeta.syncedNotesFingerprint || null,
      notesBase
    })
    : null;
  // ── A cloud row we cannot read from is not a cloud row we may write over ──
  //
  // reconcileDeckBeforePush returns null for a `cloudDeck` with no `notes` key,
  // which is the slim index row (DECK_SYNC_INDEX_COLUMNS carries neither notes
  // nor meta) that the push loop falls back to when fetchCloudDeckRows had no
  // body for this deck. It refuses correctly — merging against a column it has
  // never seen would delete it — and the push then sent both columns whole
  // anyway, which is the exact outcome the refusal exists to prevent.
  //
  // The pull side has answered this since fetchCloudDeckRows was chunked: a deck
  // whose body is missing is SKIPPED rather than written from what we do not
  // know (see the `No cloud body for deck` warning below). This is the same
  // answer on the same terms. Nothing is lost — the local copy is untouched and
  // still stamped as needing a push, so the next sync carries it.
  if (cloudExists && !documentPush) {
    throw new Error("No cloud body for this file — skipping the push rather than sending notes and meta blind");
  }
  let documentTombstonesBeingPruned = [];
  // ── The push's own stash ────────────────────────────────────────────────
  //
  // The pull has rescued a notes body it was about to replace since the day the
  // stash existed; the push had no equivalent, and it needed one for the same
  // reason with the devices the other way round.
  //
  // A push happens because this device's updatedAt is NEWER than the cloud row's.
  // That does not mean the cloud row is stale — it means both sides were edited
  // and this one was edited last. The notes body is free prose and stays
  // last-write-wins (merging two people's writing is a different problem, and
  // src/sync/notes-conflict.js is the answer to it), so this push is about to
  // replace whatever the other device wrote with whatever this one wrote, and
  // nothing anywhere kept a copy.
  //
  // Gated on the cloud row having moved since this device last confirmed a sync.
  // Without that gate every push of a deck whose body this device had legitimately
  // edited would stash the copy it is correctly superseding — a conflict raised on
  // every ordinary edit, which is the failure the pull side spent three rounds
  // learning to avoid. The BODY only, for the same reason the pull asks about the
  // body: the fenced highlight-note block is merged entry by entry above, so it is
  // never replaced and there is nothing there to rescue.
  //
  // DECIDED here, WRITTEN below — because the decision is synchronous and the
  // write is not. Everything from the `readDeckSnapshot` at the top of this
  // function down to the two writeDeckSnapshot calls is deliberately free of
  // `await`, which is what makes that read-modify-write atomic under JS's single
  // thread and is why this function does not take the deck lock (see the note on
  // the re-read further down). Awaiting the stash here would open that window,
  // and a save landing in it would be overwritten by the stale `snapshot` on the
  // very next line. The stash lives under a different key, so it is just as
  // correct a moment later.
  let notesToStash = null;
  let hunksToStash = null;
  if (documentPush && cloudDeck) {
    const cloudBody = splitHighlightNotesTail(String(cloudDeck.notes || "")).body;
    const pushedBody = splitHighlightNotesTail(String(documentPush.notes || "")).body;
    // ── Whose body is going up, and is there anything to rescue ────────────
    //
    // reconcileDeckBeforePush has already answered the first half: handed the
    // fingerprint of the body this device and the cloud last agreed on, it takes
    // the CLOUD's body when this device never touched the note. That is the
    // commonest push in a two-device library — a deck pushes because a card, a
    // status, a highlight or an ink stroke moved its updatedAt, not because the
    // note did — and it used to put an untouched older body over the other
    // device's edit while stashing their text here, where its author could never
    // find it. There is nothing to stash on that path, by construction.
    //
    // What remains is the genuine conflict: both sides moved the body since they
    // last agreed, and they moved it to different text.
    const unorderable = clockSkewedAhead(cloudDeck.updated_at);
    // ...or the two clocks cannot order the two edits at all. Every gate here is
    // a comparison between this device's clock and another's, so a row stamped
    // well beyond our own present makes all of them meaningless — and this one
    // fails CLOSED, silently replacing a body with nothing kept. When nothing
    // can say which edit came last, keeping a copy is the only safe answer. It
    // is also the fallback for a deck with no fingerprint yet: bodyConflicted is
    // false without one, and the timestamp test below is what covers that deck
    // for the one sync it takes to earn one.
    const noBaseline = !localMeta.syncedNotesFingerprint;
    const cloudMovedByTheClock = tsMs(cloudDeck.updated_at) > tsMs(localMeta.lastSyncedAt);
    const worthKeeping = documentPush.bodyConflicted
      || (unorderable || (noBaseline && cloudMovedByTheClock));
    // A partial merge already applied everything mergeable; only the clashing
    // regions are rescued, one by one, rather than the cloud's whole body.
    if (documentPush.conflictHunks?.length) {
      hunksToStash = documentPush.conflictHunks;
    } else if (!documentPush.adoptedCloudBody && cloudBody.trim() && worthKeeping
        && syncTextChanged(cloudBody, pushedBody)) {
      notesToStash = String(cloudDeck.notes || "");
    }
  }
  // The bag as it was before the merge overwrote it, for the stats at the foot of
  // this function. mergeDeckMeta builds a NEW object rather than mutating either
  // input, so holding the old reference across the assignment below is safe.
  const metaBeforePush = snapshot.meta;
  if (documentPush) {
    snapshot.notes = documentPush.notes;
    snapshot.meta = documentPush.meta;
    forgetDeletionsOfLiveNotes();
    documentTombstonesBeingPruned = documentPush.tombstonesBeingPruned;
    // Same quota rule as the cards above: only when something actually moved.
    if (documentPush.changed || snapshotNeedsWrite) {
      writeDeckSnapshot(localMeta.id, snapshot);
      snapshotNeedsWrite = false;
    }
  }
  // A repair with no merge to ride along on — a document deck the cloud does not
  // have yet, or a plain deck. Still inside the await-free critical section, and
  // still exactly one write in every path.
  if (snapshotNeedsWrite) {
    writeDeckSnapshot(localMeta.id, snapshot);
    snapshotNeedsWrite = false;
  }
  // Out of the critical section, and before the network write rather than after
  // it: a push that fails partway must still leave the copy it was going to
  // replace recoverable.
  // The local copy is written; nothing below reads-then-writes it until the
  // re-read after the upload. Let the other windows (and this one's own saves)
  // have the deck while the network does its part.
  unlock();
  const notesStashed = Boolean(notesToStash) || Boolean(hunksToStash?.length) || Boolean(cardHunksToStash?.length);
  if (notesToStash !== null) {
    await stashLosingNotes(localMeta.id, cloudDeck.title || snapshot.deckTitle || "", notesToStash);
  }
  if (hunksToStash?.length) {
    await stashConflictHunks(localMeta.id, cloudDeck.title || snapshot.deckTitle || "", hunksToStash, {
      otherFrom: cloudDeck.last_device || "another device"
    });
  }
  if (cardHunksToStash?.length) {
    await stashConflictHunks(localMeta.id, cloudDeck?.title || snapshot.deckTitle || "", cardHunksToStash, {
      otherFrom: cloudDeck?.last_device || "another device"
    });
  }

  // What we're about to put in the cloud, captured before the await so the
  // write-back below can tell "still the same card" from "edited during the
  // push" without trusting the snapshot object we're holding.
  const pushedCards = (snapshot.cards || []).map((c) => ({
    id: c.id, question: c.question, answer: c.answer, status: normalizeCardStatus(c.status), category: c.category || null
  }));
  const pushedSignatureById = new Map(pushedCards.map((c) => [String(c.id), cardSyncSignature(c)]));

  const pushStats = await pushDeckRowsToCloud({
    deckId,
    title,
    category: deckCategory,
    notes: snapshot.notes || "",
    meta: snapshot.meta,
    currentIndex: snapshot.current,
    cards: pushedCards,
    isNewDeck,
    overwrite: false,
    now,
    webCards,
    // The row every merge above was computed against. pushDeckRowsToCloud writes
    // only if the cloud still holds it, and raises DeckRowMovedError if another
    // device got there first — see the retry loop in pushLibraryDeckToCloudSafely.
    expectedUpdatedAt: cloudExists ? (cloudDeck?.updated_at || null) : null,
    // Where the reader is in the CARDS is this device's position, not the deck's
    // content, so a device that did not move it must not push its own over
    // somebody else's. Sent when the cloud has no opinion yet, or when ours
    // differs from what the cloud holds AND we are the device that moved it —
    // which, for a value with no stamp of its own, is as close as this can get
    // without giving it one.
    sendCurrentIndex: !cloudExists
      || !Number.isFinite(cloudDeck?.current_card_index)
      || Number(snapshot.current || 0) !== Number(localMeta.syncedCurrentIndex ?? cloudDeck.current_card_index)
  });

  // Re-read rather than writing back the copy captured before the push. The
  // push is a multi-second network round trip and the user keeps editing during
  // it; persisting the stale in-memory snapshot silently discarded every edit
  // made in that window. Patch only what the push actually establishes. A
  // genuine read failure here throws (propagating out of this whole push) —
  // silently falling back to the pre-push `snapshot` would reintroduce exactly
  // that lost-update bug the re-read exists to prevent.
  //
  // Deliberately NOT wrapped in withDeckLock, unlike every other
  // read-modify-write of a snapshot — and that is safe, precisely because
  // there is no `await` between this read and the writes below: nothing else
  // can interleave inside the critical section. Taking the lock here would
  // mean holding it across the network call above, stalling every edit and pin
  // for the duration of a sync, which is the behaviour this app most needs to
  // avoid. The worst a concurrent locked writer can do is overwrite the
  // dirty-flag clearing below, which costs one redundant re-push and loses
  // nothing. Do not "fix" this by wrapping the whole function.
  // Anything still waiting in the conflict stash — a paragraph or a card field
  // the reader has not chosen for yet — keeps the deck flagged, whatever this
  // push found; clearing the flag over it would hide the question for good.
  const pendingConflict = await readDeckSnapshot(localMeta.id + NOTES_CONFLICT_SUFFIX);
  const conflictStillPending = Boolean(pendingConflict?.hunks?.length || String(pendingConflict?.notes || "").trim());
  const releaseAfterPush = await holdDeckLock(localMeta.id);
  try {
  const liveSnapshot = (await readDeckSnapshotFresh(localMeta.id)) || snapshot;
  liveSnapshot.deckId = deckId;
  // The cloud now holds exactly `pushedCards`, so every card still matching what
  // we sent is confirmed clean. A card whose signature changed mid-push stays
  // dirty and gets picked up by the next sync — that's the point of re-reading.
  let stillDirty = false;
  for (const card of liveSnapshot.cards || []) {
    const pushedSignature = pushedSignatureById.get(String(card.id));
    if (pushedSignature !== undefined && pushedSignature === cardSyncSignature(card)) {
      card.dirty = false;
      // The cloud now holds exactly this, so it is the base the next merge of
      // this card reasons from.
      card.syncBase = cardSyncBase(card);
    } else if (cardIsDirty(card)) {
      stillDirty = true;
    }
  }
  // The push deleted these rows from the cloud, so the tombstones that asked for
  // it are spent. Retired one id at a time, off the RE-READ map: a card deleted
  // while this push was in flight has its own fresh tombstone that must survive.
  if (tombstonesBeingPruned.length && liveSnapshot.deletedCardIds) {
    for (const id of tombstonesBeingPruned) delete liveSnapshot.deletedCardIds[id];
    if (!Object.keys(liveSnapshot.deletedCardIds).length) delete liveSnapshot.deletedCardIds;
  }
  // The document's tombstones, retired on exactly the same terms: the meta bag
  // this push sent no longer carries those highlights, so the ids that asked for
  // it are spent. One at a time, off the re-read snapshot, so a highlight deleted
  // while the push was in flight keeps its own fresh tombstone.
  if (documentTombstonesBeingPruned.length && liveSnapshot.meta?.deletedHighlightIds) {
    for (const id of documentTombstonesBeingPruned) delete liveSnapshot.meta.deletedHighlightIds[id];
    if (!Object.keys(liveSnapshot.meta.deletedHighlightIds).length) delete liveSnapshot.meta.deletedHighlightIds;
  }
  // The body the cloud now holds, which is what this push just sent — and
  // therefore the ancestor the next merge reasons from. Onto the RE-READ
  // snapshot with everything else, so an edit made while the push was in flight
  // keeps its own text and only this field is patched.
  liveSnapshot.syncedNotesBase = splitHighlightNotesTail(String(snapshot.notes || "")).body;
  writeDeckSnapshot(localMeta.id, liveSnapshot);

  const index = readLocalDeckIndex();
  const entry = index.find((m) => m.id === localMeta.id);
  if (entry) {
    entry.deckId = deckId;
    // The index carries its own copy of the title, written by whichever save
    // last touched this deck. A deck repaired here may never have been opened
    // since, so heal that copy too — but ONLY when the repair actually changed
    // the title: writing it unconditionally would revert a rename made while
    // this push was in flight, exactly like the updatedAt guard below.
    if (titleWasRepaired) entry.title = title;
    // Only claim "this deck now matches the cloud" if nothing changed while the
    // push was in flight. `localMeta.updatedAt` is the value the sync decided to
    // push from, so an entry that still carries it saw no edit in between.
    // Overwriting a newer stamp with `now` would make an in-flight edit read as
    // already synced, and it would never be pushed at all.
    const untouchedDuringPush = entry.updatedAt === localMeta.updatedAt;
    if (!stillDirty && untouchedDuringPush) entry.updatedAt = now;
    // ...and only claim it. An edit takes its stamp before it waits for the deck's
    // lock, so one made as this push began can be stamped BEFORE `now` and still not
    // be in what was sent. Left behind lastSyncedAt it reads as nothing to send, and
    // stays on this device until the next edit; moved past it, the next sync sends it.
    else entry.updatedAt = nextSyncStamp(entry.updatedAt, now);
    entry.lastSyncedAt = now;
    // See the pull's copy of this line. `snapshot.notes` is what the push
    // actually sent, so this is the body the cloud holds — which is what the
    // next sync's gate has to compare against, not what this device held before
    // the merge.
    entry.syncedNotesFingerprint = syncTextFingerprint(splitHighlightNotesTail(String(snapshot.notes || "")).body);
    // Only when this push actually sent it. A push that omitted the column left
    // the cloud's value alone, so the baseline is still whatever the last device
    // to move it wrote, and claiming ours would make the next sync think we had
    // agreed to a number we never saw.
    if (pushStats.currentIndexSent) entry.syncedCurrentIndex = Number(snapshot.current) || 0;
    // Persisted onto the index (not just the one-off sync report) so the
    // "Synced" pill and the My Decks table still reflect it the next time
    // this deck is opened or listed, long after the toast is gone.
    entry.notesSyncFailed = pushStats.notesSyncFailed || false;
    // ...and the same for a body this push replaced in the cloud. The flag is
    // what src/sync/notes-conflict.js reads to offer the copy back, and it is
    // what makes the pull's `stashed` read above happen at all — a stash written
    // here with the flag left false would sit in the slot unmentioned and
    // unreachable. Only ever set, never cleared here: the pull recomputes it
    // authoritatively and the resolver clears it when the reader answers.
    if (notesStashed) entry.notesConflicted = true;
    // ...and cleared when this push established there is nothing contested. It
    // used to be "only ever set, never cleared here: the pull recomputes it
    // authoritatively" — but a deck that pushes every sync (which is any deck
    // being edited) is never pulled, so a flag set once stayed up for good. That
    // has already cost this app one permanently stuck warning; see the header on
    // resolveNotesConflict.
    //
    // Only on the evidence this push actually has: the cloud's body is the one
    // we last agreed on, so nobody else has moved it and there is nothing to
    // rescue. Without a fingerprint the push still knows nothing and says
    // nothing, exactly as before.
    else if (!conflictStillPending && localMeta.syncedNotesFingerprint && !documentPush?.bodyConflicted
             && syncTextFingerprint(splitHighlightNotesTail(String(cloudDeck?.notes || "")).body) === localMeta.syncedNotesFingerprint) {
      entry.notesConflicted = false;
    }
    // The push wrote every card in the snapshot, so the count is authoritative
    // — and a quick note pinned into a stub deck would otherwise keep the 0 it
    // was created with.
    entry.cardCount = (liveSnapshot.cards || []).length;
    // What the title and folder now are in the cloud — the agreement the next
    // push and pull merge them against (see the top of this function).
    entry.syncedTitle = title;
    entry.syncedCategory = deckCategory;
    if (titleAdoptedHere) entry.title = title;
    if (categoryAdoptedHere) entry.category = deckCategory;
    writeLocalDeckIndex(index);
  }
  } finally {
    releaseAfterPush();
  }
  // If we just pushed the active deck (first sync), adopt its new cloud id.
  if (state.localDeckId === localMeta.id && !state.deckId) state.deckId = deckId;
  // Deck-level changes ride along on the same upsert as the cards, so they'd
  // otherwise go unreported — a rename or a notes edit on its own looked
  // identical to "nothing happened".
  const stats = { ...pushStats };
  // What the pre-push reconcile changed on THIS device, as opposed to in the
  // cloud — a deletion or an addition made on another device, landing here.
  stats.cardsRemovedHere = cardsRemovedHere;
  stats.cardsAdoptedHere = cardsAdoptedHere;
  stats.cardsUpdatedHere = cardsUpdatedHere;
  stats.titleAdoptedHere = titleAdoptedHere;
  stats.categoryAdoptedHere = categoryAdoptedHere;
  stats.cardConflicts = cardConflicts;
  // What the pre-push document merge picked up from the cloud — annotations made
  // on another device that this device did not have, and would have deleted by
  // sending its own copy whole.
  stats.highlightsMerged = documentPush?.highlightsAdopted || 0;
  stats.highlightsRemovedHere = documentPush?.highlightsRemoved || 0;
  stats.highlightNotesMerged = (documentPush?.highlightNotesMerged || 0) + (documentPush?.highlightNotesAdopted || 0);
  // A body this push replaced in the cloud, kept in the stash. Reported by the
  // same line the pull's is (describeSyncStats), and with the same offer to put
  // it back — the reader has just overwritten something another device wrote,
  // which is worth being told about whichever direction the sync was going.
  stats.notesConflicted = notesStashed;
  stats.notesMerged = Boolean(documentPush?.notesMerged);
  if (isNewDeck) {
    stats.notesChanged = Boolean(splitHighlightNotesTail(String(snapshot.notes || "")).body.trim());
    stats.readingPositionSynced = Boolean(snapshot.meta?.readingPosition);
  } else {
    // The reader's own body, not the fenced highlight-note block below it — the
    // block is merged rather than replaced, and counting it here made every sync
    // of a paper being read on two devices claim the notes had been edited.
    stats.notesChanged = syncTextChanged(splitHighlightNotesTail(snapshot.notes).body, splitHighlightNotesTail(String(cloudDeck?.notes || "")).body);
    stats.titleChanged = syncTextChanged(title, cloudDeck?.title || "");
    stats.deckCategoryChanged = normalizeDeckCategory(cloudDeck?.category) !== deckCategory;
    // The reader's place moved — a change no card/notes diff above would ever
    // catch, since it touches neither. Compared by offset, not by `at`: `at`
    // is a fresh Date.now() on every capture even when the reader hasn't
    // scrolled at all, which would make this true on every push.
    const localPosition = snapshot.meta?.readingPosition;
    const cloudPosition = cloudDeck?.meta?.readingPosition;
    stats.readingPositionSynced = Boolean(localPosition)
      && localPosition.offset !== cloudPosition?.offset;
    // What the pre-push merge ADOPTED from the cloud, by the same reading the
    // pull takes of the same two bags. A push is a merge and not a replace (see
    // reconcileDeckBeforePush), so a block typed on the other device arrives on
    // this one down THIS path far more often than down the pull's — an open,
    // edited deck has the newer updatedAt and therefore always pushes.
    // ...and what this device SENT, against the row it replaced: a deck pushed
    // for a highlight says so, rather than reporting nothing (or its reading
    // position) as the reason it went up.
    const sent = metaSentDelta(cloudDeck?.meta, snapshot.meta);
    stats.highlightsSent = sent.highlights;
    stats.blocksSent = sent.blocks;
    stats.bookmarkSent = sent.bookmark;
    stats.documentSent = sent.document;
    const blocks = metaRecordDelta(metaBeforePush, snapshot.meta, "pdfBlocks");
    const docs = documentSlotsChanged(metaBeforePush, snapshot.meta);
    stats.blocksMerged = blocks.adopted;
    stats.blocksRemovedHere = blocks.removed;
    stats.documentAttached = docs.attached;
    stats.documentPagesChanged = docs.pagesChanged;
    stats.documentRemovedHere = docs.removed;
  }
  // ── Did this push move the copy on disk under the reader? ────────────────
  //
  // `localCardsChanged` has always meant the card list moved — the pre-push
  // reconcile adopted cards another device added, or dropped ones it deleted, so
  // the in-memory copy is now the stale one and the next autosave would write it
  // straight back.
  //
  // reconcileDeckBeforePush does exactly the same thing to the notes and to
  // every key of the meta bag — the highlights, the ink, the blocks, the paper,
  // the bookmark, the reader's place, the link ids, the categories, the anchors —
  // and NONE of it reached the caller. So the open deck was never reloaded, the
  // adopted annotations were never shown, and the next autosave wrote state.meta
  // back over the merge and pushed it: the other device's afternoon, undone by a
  // sync that reported success.
  //
  // And this is the common path, not a corner: a deck being edited has the newer
  // updatedAt, so the deck on screen almost always PUSHES rather than pulls.
  //
  // One flag is enough for all of it. documentPush.changed is a key-sorted
  // stableJson compare over the whole merged bag, so it already covers every key
  // above; a second "highlights adopted" test beside it would be the same
  // question asked less well.
  return {
    now,
    stats,
    localId: localMeta.id,
    localCardsChanged: cardsRemovedHere > 0 || cardsAdoptedHere > 0 || cardsUpdatedHere > 0 || titleAdoptedHere || categoryAdoptedHere,
    localDocumentChanged: Boolean(documentPush?.changed)
  };
}

export let reconcileInFlight = false;

// How the most recent run ended, for a caller that has to decide something on
// it — Shut down (src/ui/shutdown.js) closes the app only once everything is in
// the cloud, and says plainly when it is not. One of:
//   "synced"    every deck matched or was carried
//   "partial"   the run finished but some decks failed
//   "signin"    not signed in: nothing to sync to, everything is on this device
//   "offline" | "signedout" | "error"   the run stopped; decks are safe locally
// null while a run is under way (or before the first).
export let lastReconcileOutcome = null;

// Most recent background (non-explicit) sync's report, or null once nothing's
// left to show — rendered inline on the welcome screen, never as a modal.
export let lastStartupSyncReport = null;

// The promise of the sync currently running, so an explicit "Sync Now" that
// lands during a background sync can wait for it and then run, instead of
// hitting the in-flight guard and silently doing nothing at all.
export let reconcilePromise = null;

// One ordinary, quiet sync, run to completion — waiting first for any sync
// already in flight, which reconcileAllDecks({ explicit: false }) would
// otherwise return straight past. For a caller whose next step depends on this
// device's decks having reached the cloud: the Cloud bucket panel's paper move,
// which asks the cloud afterwards whether they did, and deletes nothing unless
// they have. Never throws; the proof is in that later read, not in this.
export async function syncAllDecksAndWait() {
  for (let spins = 0; reconcileInFlight && spins < 5; spins++) {
    try { await reconcilePromise; } catch (_) { /* its own handler reported it */ }
  }
  try {
    await reconcileAllDecks({ explicit: false, wait: true });
  } catch (error) {
    console.warn("The sync did not finish", error);
  }
  if (reconcileInFlight) {
    try { await reconcilePromise; } catch (_) { /* as above */ }
  }
}

// The full bidirectional sync. Pulls every cloud deck that's missing locally or
// newer in the cloud; pushes every local deck that's new or newer locally.
// Run a READ phase, and if it fails only because the sign-in lapsed, get a new
// token and run it once more.
//
// isTransientCloudError deliberately refuses to retry a coded PostgREST error,
// and it is right to — replaying the same request with the same dead token just
// fails again, twice as slowly. But the answer to THIS error was never to
// replay it, it was to refresh first, and nothing did. So an access token
// expiring partway through a long sync (they last about an hour; a large
// library takes minutes, and a Restore takes longer) aborted the whole run —
// and then the next run, and the one after, because each started from the same
// expired token until something happened to reload the page.
//
// READS ONLY, and deliberately. A push that fails leaves its deck stamped
// PENDING_TS (see pushDeckRowsToCloud) and is re-pushed by the next sync, which
// is the safer of the two recoveries; re-running a half-finished write pass
// after a token refresh is not something worth being clever about.
async function withSessionRetry(label, run) {
  try {
    return await run();
  } catch (error) {
    if (!isSessionExpiredError(error)) throw error;
    console.warn(`Sign-in expired during "${label}" — refreshing and retrying once`);
    if (!(await refreshSessionOnce())) throw error;
    return run();
  }
}

// ── One sync at a time, across every window ───────────────────────────────
//
// reconcileInFlight is per window, so two windows of the app (or two tabs) used
// to sync the same library at the same moment: both read the same cloud rows,
// both merged, both pushed, and the compare-and-swap was left to sort out which
// of them had been working from a copy that no longer existed. Where the browser
// has Web Locks, a sync holds one lock for the whole run. A background sync that
// finds another window already syncing simply stands down — that sync covers
// this device's decks too, since they share one library. Sync Now waits its
// turn and then runs, so its report covers everything up to the moment it ran.
export const SYNC_LOCK_NAME = "recall-sync";

// `wait` is for a caller whose next step depends on this run happening — Shut
// down, the bucket move — which must not stand down for another window's sync:
// it waits its turn, quietly, and then runs.
export async function reconcileAllDecks({ explicit = false, wait = false } = {}) {
  const locks = typeof navigator !== "undefined" && navigator.locks?.request ? navigator.locks : null;
  if (!locks) return reconcileAllDecksHeld({ explicit });
  if (!explicit && wait) return locks.request(SYNC_LOCK_NAME, () => reconcileAllDecksHeld({ explicit }));
  if (!explicit) {
    return locks.request(SYNC_LOCK_NAME, { ifAvailable: true }, async (lock) => {
      if (!lock) return undefined;
      return reconcileAllDecksHeld({ explicit });
    });
  }
  const free = await locks.request(SYNC_LOCK_NAME, { ifAvailable: true }, async (lock) => {
    if (!lock) return false;
    await reconcileAllDecksHeld({ explicit });
    return true;
  });
  if (free) return undefined;
  showToast(reconcileInFlight
    ? "Sync already running — finishing that first"
    : "Another window is syncing — this one will run right after it", "info");
  return locks.request(SYNC_LOCK_NAME, () => reconcileAllDecksHeld({ explicit }));
}

async function reconcileAllDecksHeld({ explicit = false } = {}) {
  // ── Where the reader is, written down first ─────────────────────────────
  //
  // Before the guards, deliberately. "Save where I am" and "sync" used to be
  // two presses; they are one now, and the Bookmark button is gone — so every
  // path out of this function has to have recorded the spot, including the
  // three below that return without syncing anything. A reader who presses
  // Sync on a train would otherwise have no way to keep their place at all.
  //
  // It writes into state.meta and schedules the local save; whichever run
  // succeeds next carries it to the cloud. When THIS run proceeds, the flush
  // further down (see commitEditIfActive) is still downstream of this line, so
  // the bookmark lands in the snapshot this very run pushes.
  //
  // captureBookmarkForSync declines on its own when the resume has not settled
  // or the reader has not moved — see the notes on both in bookmark.js.
  captureBookmarkForSync({ announce: explicit });
  if (!supabaseClient || !isSignedIn) {
    lastReconcileOutcome = "signin";
    if (explicit) showToast("Sign in to sync with the cloud", "info");
    return;
  }
  if (!navigator.onLine) {
    if (explicit) showToast("Offline — your files are safe on this device", "info");
    setSyncIndicator(lastReconcileOutcome = "offline");
    updateDeckEmptyStatus();
    return;
  }
  if (reconcileInFlight) {
    // A background sync was already running. Tapping the button used to return
    // right here, before any UI feedback at all — so the button didn't even
    // flicker and the sync looked broken. Wait for the run in progress, then do
    // the user's one, which is the only way to be sure it covers edits made
    // since that run started reading.
    if (!explicit) return;
    showToast("Sync already running — finishing that first", "info");
    try {
      await reconcilePromise;
    } catch (_) { /* its own handler already reported it */ }
    if (reconcileInFlight) return; // a third caller beat us to the re-run
    return reconcileAllDecksHeld({ explicit });
  }
  reconcileInFlight = true;
  lastReconcileOutcome = null;
  let settleReconcile;
  reconcilePromise = new Promise((resolve) => { settleReconcile = resolve; });

  if (el.syncNowBtn) setButtonLoading(el.syncNowBtn, true, "Syncing…");
  setSyncIndicator("saving");
  updateDeckEmptyStatus();

  // Says what the sync is doing RIGHT NOW, not just that it's doing something.
  // On a slow connection the old single "Syncing all decks…" sat there for the
  // whole run, so a sync that was working through 12 decks was indistinguishable
  // from one that had hung. Writes the button text directly rather than calling
  // setButtonLoading again, which would capture "Syncing…" as the label to
  // restore and leave the button stuck on it.
  //
  // The BUTTON is written on every run, background ones included. It used to be
  // explicit-only, which meant setButtonLoading's bare "Syncing…" was the first
  // and last thing a background sync ever said — and on a large library (a
  // restore leaves every deck needing a pull, then a push) that one word sat
  // there for many minutes, indistinguishable from a sync that had hung. It is
  // the only thing on screen reporting the job, so it has to report it.
  //
  // The STATUS LINE stays explicit-only: it is the app's reply to something the
  // user just did, and a background job writing over it would erase the answer
  // to whatever they were actually working on.
  // Wall clock per phase, attributed by the progress() call that opened it.
  //
  // Free — one Date.now() per phase change, of which there are about a dozen —
  // and it is the difference between "sync is slow" being a complaint and being
  // a bug report. The phases are the ones the user already sees in the button,
  // so a line in the report always corresponds to something they watched happen.
  const timings = [];
  let phaseLabel = null;
  let phaseStartedAt = Date.now();
  // Idempotent: it clears phaseLabel, so calling it before the report is built
  // AND again in the finally cannot double-count the last phase.
  const closePhase = () => {
    if (!phaseLabel) return;
    const ms = Date.now() - phaseStartedAt;
    // Same phase re-announced with a changed counter ("… (7 of 40)") is one
    // phase, not forty — accumulate rather than appending a row per deck.
    const existing = timings.find(([label]) => label === phaseLabel);
    if (existing) existing[1] += ms;
    else timings.push([phaseLabel, ms]);
    phaseLabel = null;
  };

  const progress = (message, phase = message) => {
    if (el.syncNowBtn) el.syncNowBtn.textContent = message;
    if (phase !== phaseLabel) {
      closePhase();
      phaseLabel = phase;
      phaseStartedAt = Date.now();
    }
    if (!explicit) return;
    setStatus(message);
  };
  progress("Checking the cloud…");

  // Commit any open card editor into state first. Card edit text lives only in
  // the textarea (there's no live input listener, unlike the notes editor) until
  // a blur/commit event — and a background reconcile (the auto-sync when
  // connectivity returns) fires with no such event. Left uncommitted, the edit
  // isn't in state, so the flush below can't save it: if the cloud copy then
  // reads as "newer", the pull would reload the active deck and silently drop
  // the in-progress edit. Committing lands it in state so the flush persists it
  // and it wins the last-write-wins comparison. (Mirrors flushWorkingDeck, which
  // already does this on pagehide/visibilitychange for the same reason.)
  let committedActiveEdit = false;
  try {
    committedActiveEdit = commitEditIfActive();
  } catch (error) {
    console.warn("Could not commit active edit before sync", error);
  }

  // Flush any pending debounced autosave. Without this, an edit made in the last
  // ~400ms lives only in memory (deckAutosaveTimer hasn't fired), so the library
  // copy's `updatedAt` is stale — a cloud copy could then read as "newer" and
  // the pull below would overwrite and reload the deck, silently discarding that
  // in-flight edit. Flushing writes it out and bumps the timestamp so local
  // edits correctly win the last-write-wins comparison. Also runs when we just
  // committed an editor edit above, which schedules no timer of its own.
  if (deckAutosaveTimer || committedActiveEdit) {
    if (deckAutosaveTimer) {
      clearTimeout(deckAutosaveTimer);
      setDeckAutosaveTimer(null);
    }
    persistWorkingDeck();
    await saveDeckToLibrary({ silent: true });
  }
  // commitEditIfActive updates state but doesn't re-render the card (it's
  // display-agnostic), so re-render the current card to show the committed text
  // rather than the stale pre-edit render left behind when the editor closed.
  // Local now wins last-write-wins, so the active deck won't be pulled/reloaded.
  if (committedActiveEdit) showCard();

  // A brand-new deck that's only in memory (never auto-saved) still belongs in
  // the mirror — add it so it gets pushed. Decks already in the library keep
  // their accurate timestamps and are left untouched here.
  if ((state.masterCards.length || state.notes.trim()) && !state.localDeckId) {
    await saveDeckToLibrary({ silent: true });
  }

  const activeDeckId = state.deckId;
  // The open deck's copy on disk moved under the reader — pulled, or merged into
  // by its own push. Named for the fact and not for the direction: the deck on
  // screen almost always pushes (its updatedAt is the newest thing anywhere), so
  // "pulled" described the rarer half of the cases it now covers.
  let activeDeckMovedLocalId = null;
  let pulled = 0, pushed = 0, failed = 0;
  // Decks whose timestamp said "newer" but whose content already matched the
  // cloud. Not nothing: it's what a live write (e.g. recategorising a quick
  // note, which saves to the cloud the moment you tap it) looks like by the
  // time the sync runs — so the summary can say the changes are already safe
  // instead of the bare, alarming "nothing to sync".
  const alreadyMatched = [];
  // Decks this run deliberately left for the next one (the cloud's copy could
  // not be read in full). Said out loud, so "up to date" is never claimed over
  // a deck that was not actually looked at.
  const skippedForRetry = [];
  // Per-deck breakdown for the detailed sync report — every deck actually
  // touched (or that failed) gets an entry naming it, its direction, and
  // exactly what changed (cards added/updated/deleted, notes).
  const deckLog = [];

  try {
    // Local integrity before anything else: if this device's deck bodies could
    // not be read (see deckStoreUnreadable), every deck looks empty here while
    // the real contents sit intact on disk. Syncing on that reading is how a
    // one-off read failure becomes permanent loss — the push would send empty
    // decks and prune the cloud's cards to match. Same rule the cloud side
    // already follows: absence that can't be trusted is not a fact.
    if (deckStoreUnreadable) {
      console.warn("Sync skipped — this device's deck contents could not be read this session.");
      setSyncIndicator(lastReconcileOutcome = "error");
      if (explicit) {
        setStatus("Couldn't read this device's files — reload the app before syncing. Nothing was changed.", "error");
        showToast("Couldn't read this device's files — reload before syncing", "error");
      }
      return;
    }

    // Identity next, before a single byte is read or written. Every table is
    // RLS-scoped to auth.uid(), so a query made without a valid user token comes
    // back EMPTY AND SUCCESSFUL — and the deletion rules further down read an
    // empty cloud as "deleted on another device". Sync as nobody, lose the
    // library. See verifiedCloudUserId.
    progress("Checking your sign-in…");
    const cloudUserId = await verifiedCloudUserId();
    if (!cloudUserId) {
      // Not an error state to shout about: a lapsed token on a phone that's been
      // in a pocket for a week is routine. It is, however, an absolute bar on
      // syncing — treat it exactly like being offline, which is the one state
      // this app already handles by leaving every local deck alone.
      console.warn("Sync skipped — no verified session; refusing to sync as an unauthenticated user.");
      // "signedout", not "offline". Refusing to sync here is correct and stays;
      // what was wrong was reporting it as a network problem, which left the
      // user with nothing to act on and no reason to think signing in would
      // help. See the labels in setSyncIndicator.
      setSyncIndicator(lastReconcileOutcome = "signedout");
      if (explicit) {
        setStatus("Couldn't confirm you're signed in — sign in again to sync. Your files are safe on this device.", "error");
        showToast("Couldn't confirm your sign-in — your files are safe on this device", "error");
      } else {
        // Background runs used to say nothing at all here, so a session that
        // lapsed while the app was closed simply stopped syncing, silently,
        // until the user happened to press Sign Now. Reported once per lapse.
        // Which sentence depends on WHY there is no session — a lapse the
        // reader can fix by signing in, or a browser that will not keep the
        // sign-in at all. See describeSignedOutProblem.
        const problem = describeSignedOutProblem();
        reportBackgroundSyncProblem(problem.kind, problem.message);
      }
      return;
    }
    // The local library mirrors exactly one account. If the verified user isn't
    // the one this library belongs to, every comparison below is meaningless:
    // the other account's (correctly empty-for-us) deck list would read as a
    // mass deletion. ensureLocalLibraryOwner normally resets the library on an
    // account switch; this is the backstop for when it didn't run.
    const libraryOwner = (() => {
      try { return localStorage.getItem(LAST_USER_STORAGE_KEY); } catch { return null; }
    })();
    if (libraryOwner && libraryOwner !== cloudUserId) {
      console.warn("Sync skipped — the signed-in account doesn't own this device's deck library.");
      setSyncIndicator(lastReconcileOutcome = "error");
      if (explicit) {
        setStatus("This device's files belong to a different account — sign out and back in to sync them.", "error");
        showToast("Signed-in account doesn't match this device's files", "error");
      }
      return;
    }

    // Deliver every queued decks.meta edit — quick-note categories and source
    // anchors — BEFORE reading the deck list. Order is the whole point: the pull
    // below replaces the local snapshot's meta with the cloud's copy, so
    // flushing afterwards would be racing the very thing that erases the edit.
    // Flushing first also means the pull reads a cloud that already agrees with
    // us, and so reports no spurious category change. Sequential, not parallel:
    // both read-merge-write the same JSON blob (serialiseQuickNoteMetaWrite
    // enforces it anyway, but pretending they're independent here would be
    // misleading).
    progress("Sending queued note changes…");
    const noteCategoriesFlushed = await flushPendingQuickNoteCategories();
    const noteAnchorsFlushed = await flushPendingQuickNoteAnchors();
    // Retire the delete tombstones of any deck a restore explicitly brought
    // back. Ordering is load-bearing: this MUST land before the tombstone list
    // is read below, or the passes that act on it would re-delete the very deck
    // the user just restored. See flushPendingUntombstones.
    //
    // The quick notes file first: it can never BE deleted (its id is the same for
    // the life of the account, see QUICK_NOTES_ID_PREFIX), so anything here that
    // says it was is an old mistake. A tombstone for it is forgotten before the
    // passes below can act on it or publish it.
    const quickNotesFileId = `${QUICK_NOTES_ID_PREFIX}${cloudUserId}`;
    if (isDeckTombstoned(quickNotesFileId)) clearDeckTombstone(quickNotesFileId);
    clearMissingDeckWatch(quickNotesFileId);
    await flushPendingUntombstones();
    // Independent of the deck data and of the meta blob, so these don't need to
    // hold up the deck list — just don't let a failure sink the whole sync.
    const styleFlush = flushPendingStyleSync().catch((error) => {
      console.warn("Could not deliver the queued style", error);
      return false;
    });
    // The keys to the reader's PDF bucket, which used to stay on whichever
    // device they were typed into — so a second device had every paper's record
    // and no way to fetch a single one. Independent of the deck data, like the
    // style, and the backfill below waits on it: a device that has just been
    // handed the keys may be holding papers that never went up.
    const bucketKeysSync = syncS3ConfigWithCloud(cloudUserId).catch((error) => {
      console.warn("Could not sync the bucket keys", error);
      return null;
    });
    // Reading progress and the time log: this device's row up, the others'
    // down (src/stats/stats-sync.js). Nothing below waits on it, and it never
    // fails a sync — a project without the table just keeps its stats per device.
    syncReadingStatsWithCloud(cloudUserId).catch((error) => {
      console.warn("Could not sync reading stats", error);
    });
    // The reading log: this device's rows up, the open file's chapters down
    // (src/stats/reading-log-sync.js). Never fails a sync either — without the
    // tables (supabase_setup.sql, section 4f) the log stays on the device.
    syncReadingLogWithCloud(cloudUserId).catch((error) => {
      console.warn("Could not sync the reading log", error);
    });
    // The reader's own callouts (New callout… in the / menu), so a callout made
    // on one device is drawn the same on the others (src/cloud/callout-sync.js).
    // Never fails a sync: without the table they stay on each device.
    syncCalloutTypesWithCloud(cloudUserId).catch((error) => {
      console.warn("Could not sync custom callouts", error);
    });
    // The folders of My Files, so one made empty on this device is on the
    // others too (src/cloud/folder-sync.js). Never fails a sync either.
    syncFoldersWithCloud(cloudUserId).catch((error) => {
      console.warn("Could not sync folders", error);
    });
    // Images queued while offline. Awaited BEFORE the deck list is read: each
    // upload rewrites its recall-img: placeholder in the owning deck's snapshot
    // and bumps that deck's updatedAt, and the push pass below is what carries
    // the rewritten markdown up. Flushing later would miss this run entirely.
    //
    // Counted WHILE it runs, not just afterwards. A backlog here is real
    // uploading — potentially hundreds of megabytes of it — happening before a
    // single deck has been looked at, and reporting it only on completion is
    // what made a working sync read as a stuck one.
    let imagesUploaded = 0;
    try {
      imagesUploaded = await flushPendingImageUploads((done, total) => {
        progress(`Uploading queued images… (${done} of ${total})`, "Uploading queued images");
      });
      if (imagesUploaded) {
        progress(`Uploaded ${imagesUploaded} queued image${imagesUploaded === 1 ? "" : "s"}…`);
        // The rewrite touched state as well as the snapshots, so repaint — the
        // on-screen copy is otherwise still pointing at the blob placeholder.
        showCard();
        renderNotesViewPinned();
      }
    } catch (error) {
      console.warn("Could not deliver queued images", error);
    }

    // The deck index and the deletion tombstones don't depend on each other, so
    // fetch them together — serially they cost two full round trips before any
    // real work could start. The INDEX, not the full list: this pass only
    // compares timestamps, and pulling every deck's notes body to do that was
    // the single largest thing a sync transferred (see fetchCloudDeckIndex).
    // This pair is also the reachability probe. navigator.onLine only reports
    // whether there's a network interface, so on a phone it reads `true` on a
    // dead cell or behind a captive portal — and the sync would then grind
    // through a 20-second timeout per deck before giving up. If the very first
    // request can't get out, treat the cloud as unreachable and stop here.
    progress("Reading the file list…");
    let cloudDecks, remoteDeletedIds;
    try {
      [cloudDecks, remoteDeletedIds] = await withSessionRetry("file list", () => Promise.all([
        withRetry(() => fetchCloudDeckIndex(DECK_SYNC_INDEX_COLUMNS), { label: "file index" }),
        withRetry(() => fetchDeletedDeckIds(), { label: "tombstones" })
      ]));
    } catch (error) {
      if (!isTransientCloudError(error)) throw error;
      setSyncIndicator(lastReconcileOutcome = "offline");
      if (explicit) {
        setStatus("Couldn't reach the cloud — your files are safe on this device.", "error");
        showToast("Couldn't reach the cloud — check your connection", "error");
      }
      return;
    }
    const cloudById = new Map(cloudDecks.map((d) => [String(d.id), d]));
    const cloudIdSet = new Set(cloudDecks.map((d) => String(d.id)));

    // ── A record saying the quick notes were deleted ────────────────────────
    //
    // deleted_decks is never pruned, which is right for a file that had an id of
    // its own and wrong for the one file whose id comes back. A single such row —
    // from deleting quick_notes in My Files once, or from an older build that
    // published its guesses — stood for ever, and this device's answer to it was
    // remembered only until the next sign-out. So the first sync after every
    // sign-in obeyed it afresh: it removed the quick notes here and deleted them
    // from the cloud, and whatever was pinned next started an empty board.
    //
    // Ignored here whatever happens next, and taken out of the cloud so that it
    // cannot do the same on a device that has not updated yet.
    if (remoteDeletedIds.some((id) => String(id) === quickNotesFileId)) {
      console.warn("The cloud has the quick notes file down as deleted — keeping it, and clearing that record.");
      remoteDeletedIds = remoteDeletedIds.filter((id) => String(id) !== quickNotesFileId);
      queuePendingUntombstones([quickNotesFileId]);
      await flushPendingUntombstones();
    }

    // ── Another device's clock is wrong ─────────────────────────────────────
    //
    // Worth saying out loud, because it is the one sync problem no merge rule
    // can fix. Every timestamp this function decides on is written by a client
    // (see the note in supabase_setup.sql on why there is no trigger), so a deck
    // stamped well beyond this device's own present means one of the two clocks
    // is simply wrong — and until it is corrected, the gates below cannot order
    // two edits at all. The stashes are skew-aware now, so nothing is lost while
    // that lasts; the deck still syncs sluggishly and confusingly, and only the
    // user can fix the cause.
    const skewedAhead = cloudDecks.filter((d) => clockSkewedAhead(d.updated_at));
    if (skewedAhead.length) {
      console.warn(
        `${skewedAhead.length} cloud deck(s) are stamped ahead of this device's clock — ` +
        "another device's date/time is wrong, so sync cannot reliably order edits."
      );
      const message = "Another device's clock is wrong, so edits can't be ordered reliably. " +
        "Check the date and time on your devices — nothing has been lost.";
      if (explicit) showToast(message, "error");
      else reportBackgroundSyncProblem("clock-skew", message);
    }

    // Without the tombstone table, deleting a deck is a one-device-only event:
    // every other device still holding it pushes it back on its next sync and
    // the deck reappears everywhere. The user can't diagnose that from the app,
    // so say it — once per explicit sync, with the fix.
    // A missing table is not a transient fault — it is permanent until somebody
    // runs the SQL, so a background sync staying quiet about it meant the user
    // could go on deleting decks that silently came back forever. Reported on
    // background runs too, once, via the same per-kind gate.
    if (deckTombstoneTableMissing) {
      if (explicit) {
        showToast("File deletions can't sync — run supabase_setup.sql in Supabase", "error");
      } else {
        reportBackgroundSyncProblem(
          "tombstones-missing",
          "File deletions can't sync — run supabase_setup.sql in Supabase"
        );
      }
    }

    // Cross-device delete: a deck this device never tombstoned locally, but
    // that another device deleted (and recorded in the shared deleted_decks
    // table). Adopt the tombstone and remove the stale local copy now, before
    // the push loop below would otherwise see "no cloud row, so mine must be
    // newer" and re-create it.
    const remoteDeletedSet = new Set(remoteDeletedIds.map(String));
    // The cap applies here too, and not out of theoretical tidiness: the bug this
    // guard replaced PUBLISHED its bad guesses to deleted_decks, so a project can
    // still be carrying real tombstones for decks nobody ever deleted. Those rows
    // outlive the code that wrote them, and a device that still holds the only
    // surviving copies would otherwise honour them on its very next sync — losing
    // the data a second time, from the one place it survived. A handful of
    // tombstones is an ordinary cross-device delete and still applies instantly;
    // a mass one is a question for the user.
    const localIndexBeforeDeletes = readLocalDeckIndex();
    const syncedLocalCount = localIndexBeforeDeletes.filter((m) => m.deckId && m.lastSyncedAt).length;
    const removalCap = Math.max(ADOPT_DELETION_MIN_CAP, Math.floor(syncedLocalCount * ADOPT_DELETION_MAX_FRACTION));

    const remoteTombstoneRemovals = [];
    for (const deckId of remoteDeletedIds) {
      if (isDeckTombstoned(deckId)) continue;
      const staleLocal = localIndexBeforeDeletes.find((m) => String(m.deckId) === String(deckId));
      remoteTombstoneRemovals.push({
        deckId: String(deckId),
        meta: staleLocal || null,
        title: staleLocal?.title || "Untitled file",
        origin: TOMBSTONE_ORIGIN_USER
      });
    }
    // Only removals that actually cost the user a deck count toward the cap —
    // a tombstone for a deck this device never had is free to adopt.
    const remoteTombstoneWithLocalCopy = remoteTombstoneRemovals.filter((entry) => entry.meta);
    // Decks whose removal is deferred to the confirmation prompt; the passes
    // below must leave them completely alone in the meantime.
    let deferredRemoteRemovals = [];
    if (remoteTombstoneWithLocalCopy.length > removalCap) {
      deferredRemoteRemovals = remoteTombstoneWithLocalCopy;
      console.warn(
        `${deferredRemoteRemovals.length} decks are tombstoned in the cloud (cap ${removalCap}) — ` +
        "held on this device pending confirmation. Nothing was removed."
      );
    }
    const deferredRemoteIds = new Set(deferredRemoteRemovals.map((entry) => entry.deckId));
    for (const entry of remoteTombstoneRemovals) {
      if (deferredRemoteIds.has(entry.deckId)) continue;
      // A shared record is positive evidence that a human deleted this deck, so
      // the tombstone is "user"-grade: it's echoing a real deletion, not guessing.
      tombstoneDeck(entry.deckId, TOMBSTONE_ORIGIN_USER);
      if (entry.meta) {
        const wasActive = state.deckId && String(state.deckId) === entry.deckId;
        deleteDeckFromLibrary(entry.meta.id);
        if (wasActive) resetActiveDeckAfterDelete();
      }
    }

    // ── Decks missing from the cloud ────────────────────────────────────────
    // A deck this device confirmed in the cloud (deckId + lastSyncedAt) that is
    // no longer in the cloud's list was PROBABLY deleted on another device —
    // and acting on "probably" is what cost this app a library.
    //
    // The rule used to be one-shot: absent once, deleted forever, local copy
    // removed and a permanent shared tombstone published for every device. That
    // is only sound if a missing deck can ONLY mean a deletion, and it can't. An
    // unauthenticated read (RLS returns zero rows, no error), a half-delivered
    // page, a project whose rows lost their user_id — every one of them looks
    // identical to "the user deleted everything", and the damage is unbounded
    // and unrecoverable.
    //
    // So absence is now treated as evidence to be corroborated, not a fact:
    //
    //   1. an empty cloud list is never evidence of anything (see below);
    //   2. a deck must be seen missing by two separate syncs, minutes apart,
    //      before its absence counts — one bad read can no longer delete;
    //   3. removals above the blast-radius cap need the user to say yes;
    //   4. nothing derived this way is ever published to deleted_decks.
    //
    // Until a deck's absence is corroborated it is HELD: not deleted, and not
    // pushed either (the push pass skips heldDeckIds). Holding rather than
    // pushing is what stops a genuine cross-device delete from bouncing back
    // during the wait, so the slower rule costs correctness nothing.
    const localIndexNow = readLocalDeckIndex();
    const syncedLocalDecks = localIndexNow.filter((m) => m.deckId && m.lastSyncedAt);
    const missingFromCloud = syncedLocalDecks.filter(
      (m) => !cloudIdSet.has(String(m.deckId)) &&
             !isDeckTombstoned(m.deckId) &&
             // Never "probably deleted elsewhere": the push below puts it back.
             // Safe on a blank read too — a file the list does not have goes up
             // as an INSERT, which the database refuses if the row is there
             // after all (see DeckRowMovedError in push.js).
             String(m.deckId) !== quickNotesFileId &&
             // Already awaiting the user's decision on the tombstone pass above.
             // They're missing from the cloud too (that's what a tombstone means),
             // so without this they'd be counted a second time here.
             !deferredRemoteIds.has(String(m.deckId))
    );

    // An empty deck list from a device that is holding synced decks is the exact
    // signature of the bug this guard exists for. It is technically also what
    // "the user deleted every last deck elsewhere" looks like — but that is rare,
    // recoverable (the decks are still here, and get re-pushed), and explicitly
    // recorded in deleted_decks when it really happens, which the pass above
    // already honours. Guessing wrong the other way is unrecoverable. Never
    // delete a library on a zero-row read.
    const cloudListLooksBlank = cloudDecks.length === 0 && syncedLocalDecks.length > 0;
    if (cloudListLooksBlank) {
      console.warn(
        `Cloud returned 0 decks while this device holds ${syncedLocalDecks.length} synced deck(s) — ` +
        "refusing to treat that as deletions. Nothing was removed."
      );
    }

    // Watchlist of "seen missing, not yet acted on", persisted so the two
    // observations can span app launches — the common case is a phone that syncs
    // once on open and is put away again.
    const missingWatch = readMissingDeckWatch();
    const nowMs = Date.now();
    const heldDeckIds = new Set();      // don't delete, and don't push, this run
    const qualifiedForRemoval = [];     // absence corroborated; eligible to act on

    if (cloudListLooksBlank) {
      // Hold everything, and keep the watchlist untouched: a blank read is not an
      // observation, and must not count as one of the two sightings.
      for (const meta of missingFromCloud) heldDeckIds.add(String(meta.deckId));
    } else {
      for (const meta of missingFromCloud) {
        const deckId = String(meta.deckId);
        const seen = missingWatch[deckId];
        const firstMissingAt = seen?.firstMissingAt ? tsMs(seen.firstMissingAt) : nowMs;
        const sightings = (seen?.sightings || 0) + 1;
        missingWatch[deckId] = {
          firstMissingAt: seen?.firstMissingAt || new Date(nowMs).toISOString(),
          sightings,
          title: meta.title || "Untitled file"
        };
        const corroborated =
          sightings >= MISSING_DECK_MIN_SIGHTINGS &&
          nowMs - firstMissingAt >= MISSING_DECK_MIN_AGE_MS;
        if (corroborated) qualifiedForRemoval.push({ title: meta.title || "Untitled file", deckId, id: meta.id });
        else heldDeckIds.add(deckId);
      }
      // Anything present again (or already gone from the library) leaves the
      // watchlist, so a deck has to be missing on CONSECUTIVE syncs to count.
      const stillMissing = new Set(missingFromCloud.map((m) => String(m.deckId)));
      for (const deckId of Object.keys(missingWatch)) {
        if (!stillMissing.has(deckId)) delete missingWatch[deckId];
      }
    }
    writeMissingDeckWatch(missingWatch);

    // Blast-radius cap. Losing a deck to a wrong guess is bad; losing a library
    // to one is the reported disaster. Past the cap this stops being a routine
    // sync outcome and becomes something a human should look at, so the decks
    // are held intact and the user is asked. Small removals (the everyday "I
    // deleted a deck on my laptop") still just work.
    let removalNeedsConfirmation = deferredRemoteRemovals.length ? deferredRemoteRemovals.slice() : null;
    for (const entry of deferredRemoteRemovals) heldDeckIds.add(entry.deckId);
    if (qualifiedForRemoval.length > removalCap) {
      console.warn(
        `${qualifiedForRemoval.length} decks are missing from the cloud (cap ${removalCap}) — ` +
        "held on this device pending confirmation. Nothing was removed."
      );
      for (const entry of qualifiedForRemoval) heldDeckIds.add(entry.deckId);
      removalNeedsConfirmation = (removalNeedsConfirmation || []).concat(qualifiedForRemoval);
      qualifiedForRemoval.length = 0;
    }

    const adoptedDeletions = [];
    for (const entry of qualifiedForRemoval) {
      adoptedDeletions.push({ title: entry.title, deckId: entry.deckId });
      // Local-only tombstone: it stops THIS device re-pushing the deck, without
      // publishing a guess that no device could ever undo. See tombstoneDeck.
      tombstoneDeck(entry.deckId, TOMBSTONE_ORIGIN_INFERRED);
      const wasActive = state.deckId && String(state.deckId) === entry.deckId;
      deleteDeckFromLibrary(entry.id);
      if (wasActive) resetActiveDeckAfterDelete();
      delete missingWatch[entry.deckId];
    }
    if (adoptedDeletions.length) {
      writeMissingDeckWatch(missingWatch);
      // Named in the report rather than counted silently — decks vanishing is
      // the correct outcome here, but it must never be a surprise.
      for (const entry of adoptedDeletions) {
        deckLog.push({ title: entry.title, direction: "removed", ...emptySyncStats(), deckRemovedHere: true });
      }
    }

    // Reconcile local tombstones against the cloud. A tombstone may only be
    // forgotten once the deck row is gone AND its durable cross-device record
    // (deleted_decks) is in place. Pruning on "row is gone" alone is unsafe:
    // if the original delete's deleted_decks write failed, another device that
    // still holds a copy would re-push it and resurrect the deck. When the row
    // is gone but that shared record is missing, re-assert it here and keep the
    // local tombstone until it lands.
    const tombstonesToReassert = [];
    for (const tid of Object.keys(readDeckTombstones())) {
      // Deck row still present (or re-pushed by another device) — the pull loop
      // below re-deletes it; keep blocking so it can't be adopted back locally.
      if (cloudIdSet.has(String(tid))) continue;
      if (remoteDeletedSet.has(String(tid))) {
        clearDeckTombstone(tid); // fully propagated — safe to forget
      } else if (deckTombstoneOrigin(tid) === TOMBSTONE_ORIGIN_INFERRED) {
        // Nobody deleted this deck here — this device only concluded it was
        // gone. Publishing that conclusion is what turned one device's bad read
        // into a permanent, cross-device deletion, so an inferred tombstone
        // stays local. It keeps doing its real job (never re-push this deck)
        // and every other device can observe the same absence for itself.
        continue;
      } else {
        tombstonesToReassert.push({ deck_id: tid });
      }
    }
    if (tombstonesToReassert.length) {
      // One upsert for every outstanding tombstone rather than a round trip
      // each. supabase-js reports failures via the returned `error`, not by
      // throwing — check it, or a failed write looks like success.
      const { error: retryError } = await withTimeout(abortable((signal) => supabaseClient.from("deleted_decks").upsert(tombstonesToReassert).abortSignal(signal)), CLOUD_TIMEOUT_MS, "reassert tombstones");
      if (retryError) console.warn("Retry of cross-device delete tombstones failed", retryError);
    }

    // 1) Cloud → local: pull anything missing locally or newer in the cloud.
    //    Decide the whole list up front so the cards for every deck being
    //    pulled can be fetched in one request instead of one per deck.
    const localByDeckId = new Map(
      readLocalDeckIndex().filter((m) => m.deckId).map((m) => [String(m.deckId), m])
    );
    const toPull = [];
    const tombstonedInCloud = [];
    for (const cloud of cloudDecks) {
      // A deck deleted here but still (or again) present in the cloud — e.g. a
      // race with an in-flight sync, or another device that re-pushed it. Don't
      // pull it back; re-assert the deletion in the cloud instead.
      if (isDeckTombstoned(cloud.id)) {
        // ...unless the tombstone was only ever a guess. This device concluded
        // the deck was deleted because the cloud didn't list it; the cloud is
        // now listing it, which means the conclusion was wrong (or another
        // device has a copy it believes in). Letting a guess reach the delete
        // below would destroy the cloud row — the guess would come true. Retract
        // it instead and let the deck be pulled back. If it really was deleted,
        // the device that deleted it holds a real tombstone and will re-delete
        // it; a deck that bounces once is recoverable, a deleted one is not.
        if (deckTombstoneOrigin(cloud.id) === TOMBSTONE_ORIGIN_INFERRED) {
          console.warn(`Deck ${cloud.id} is back in the cloud — retracting this device's inferred deletion.`);
          clearDeckTombstone(cloud.id);
          clearMissingDeckWatch(cloud.id);
        } else {
          tombstonedInCloud.push(cloud.id);
          continue;
        }
      }
      const localMeta = localByDeckId.get(String(cloud.id));
      if (!localMeta) {
        toPull.push(cloud);
        continue;
      }
      // Never pushed and never pulled, yet the cloud already has this id. The
      // local copy is a stub someone started here (a quick note pinned on a
      // device that had never synced quick_notes, say) — pushing it FIRST would
      // treat its handful of cards as the complete deck and prune every cloud
      // card missing from it. Pull-and-merge first; the merge keeps the local
      // additions, bumps updatedAt, and the push pass below then sends the union.
      if (!localMeta.lastSyncedAt) {
        toPull.push(cloud);
        continue;
      }
      // Another device is mid-upload on this deck — next run.
      if (cloudPushInFlight(cloud)) continue;
      // Pulled only when the cloud moved AND this device has nothing of its own
      // to send. With an edit here, the push below merges the cloud's change in
      // first (cards, notes, highlights, title) and sends the union — so the
      // deck converges in one run, and a stale copy is never pushed as newer.
      if (cloudMovedSince(cloud, localMeta) && !deckHasLocalEdits(localMeta)) toPull.push(cloud);
    }
    if (tombstonedInCloud.length) {
      // Record the durable cross-device tombstones BEFORE deleting the rows,
      // and for every id — not just the ones the loop above found missing from
      // the cloud. A deck deleted while offline reaches this branch with its
      // row still present and no deleted_decks entry, so skipping the write
      // here left a whole sync cycle in which another device holding a copy
      // would see a live-looking deck and push it straight back.
      const missingRecords = tombstonedInCloud
        .filter((id) => !remoteDeletedSet.has(String(id)))
        .map((id) => ({ deck_id: id }));
      if (missingRecords.length) {
        const { error: recordError } = await withTimeout(abortable((signal) => supabaseClient.from("deleted_decks").upsert(missingRecords).abortSignal(signal)), CLOUD_TIMEOUT_MS, "record delete tombstones");
        if (recordError) console.warn("Could not record cross-device delete tombstones", recordError);
        else for (const row of missingRecords) remoteDeletedSet.add(String(row.deck_id));
      }
      // CHUNKED, for the reason CARD_FETCH_DECK_CHUNK spells out at length: an
      // `.in()` list becomes part of the request URL, a uuid costs ~46
      // characters percent-encoded, and past a few hundred ids the request line
      // crosses the 8KB ceiling nginx and most proxies ship with. The server
      // answers 414 and this silently stops working — at a library size the
      // developer is unlikely to have, and which one Restore reaches in a single
      // step. Sequential: these are deletes, and there is no hurry.
      for (let i = 0; i < tombstonedInCloud.length; i += CARD_FETCH_DECK_CHUNK) {
        const chunk = tombstonedInCloud.slice(i, i + CARD_FETCH_DECK_CHUNK);
        const { error: redeleteError } = await withTimeout(abortable((signal) => supabaseClient.from("decks").delete().in("id", chunk).abortSignal(signal)), CLOUD_TIMEOUT_MS, "re-delete files");
        if (redeleteError) console.warn("Tombstone re-delete failed", chunk, redeleteError);
      }
    }

    if (toPull.length) progress(`Downloading ${toPull.length} file${toPull.length === 1 ? "" : "s"} from the cloud…`, "Downloading files");
    // Cards and deck BODIES together: the index rows above carry no notes or
    // meta, and the pull needs both. Two requests in parallel, for only the
    // decks actually being pulled, instead of every deck's notes up front.
    const [pullCardsByDeck, pullBodyById] = toPull.length
      ? await withSessionRetry("download files", () => Promise.all([
          withRetry(() => fetchCardsForDecks(toPull.map((d) => d.id)), { label: "file cards" }),
          withRetry(() => fetchCloudDeckRows(toPull.map((d) => d.id)), { label: "file bodies" })
        ]))
      : [new Map(), new Map()];

    // Counted as well as announced. The one-line "Downloading 721 decks…" above
    // covers the two batched requests; the merge loop below is per deck, awaits
    // a lock and a snapshot read/write each time, and on a restored library is
    // by far the longer half of the two. The original note here said the loop
    // never yields so a counter could not paint — it awaits pullCloudDeckToLibrary
    // on every iteration, so it does, and without the counter this is exactly
    // where a long sync looks stopped.
    // Batch the deck-index writes for the length of this loop. Each iteration
    // rewrites the WHOLE index — one localStorage.setItem of the entire library
    // per deck — so a 700-deck pull did 700 synchronous ~200KB disk writes on
    // the main thread. That, not the network, is what made a large sync feel
    // like the app had locked up. endIndexBatch is in the finally below.
    beginIndexBatch();
    let pullDone = 0;
    for (const indexRow of toPull) {
      progress(`Saving files from the cloud… (${++pullDone} of ${toPull.length})`, "Saving files from the cloud");
      // The full row, and ONLY the full row. This used to fall back to the index
      // row when the body was missing, so that a deck deleted between the two
      // requests still pulled "what we know" instead of throwing. But
      // DECK_INDEX_COLUMNS selects no `notes` and no `meta`, so what we knew was
      // a deck with no notes — and the pull wrote that over the real ones,
      // destroying every note in the deck (and the quick-note category
      // definitions with them). Skipping is the only safe reading of a missing
      // body: nothing is written, the local copy stands, and the deck pulls
      // normally on the next sync if it does still exist.
      const cloud = pullBodyById.get(String(indexRow.id));
      if (!cloud) {
        console.warn(`No cloud body for deck ${indexRow.id} — skipping the pull rather than writing a deck with no notes.`);
        skippedForRetry.push(indexRow.title || "Untitled file");
        continue;
      }
      try {
        const res = await pullCloudDeckToLibrary(cloud, pullCardsByDeck.get(String(cloud.id)) || []);
        if (!isNoOpStats(res.stats)) {
          pulled++;
          // localId rides along so the report's "Restore my notes" button knows
          // which deck's stash to put back.
          deckLog.push({ title: cloud.title || "Untitled file", direction: "pulled", localId: res.localId, fromDevice: cloud.last_device || null, ...res.stats });
          // Only reload the on-screen deck when the pull actually changed its
          // content. A no-op pull (cloud read "newer" purely from a timestamp
          // artifact, with identical cards/notes) must NOT reload — doing so
          // would reset the user's live study position to the cloud's index
          // for no real reason.
          if (activeDeckId && String(cloud.id) === String(activeDeckId)) activeDeckMovedLocalId = res.localId;
        } else {
          alreadyMatched.push(cloud.title || "Untitled file");
        }
      } catch (e) {
        failed++;
        deckLog.push({ title: cloud.title || "Untitled file", direction: "failed", error: describeSyncError(e) });
        console.warn("Reconcile pull failed", cloud.id, e);
      }
    }

    // 2) Local → cloud: push anything not in the cloud or newer locally.
    //    Re-read the index because the pull pass may have rewritten it, and
    //    again decide the whole list up front so every deck's existing cloud
    //    rows (which the push diffs against) come back in one request.
    const toPush = [];
    for (const localMeta of readLocalDeckIndex()) {
      // Never re-upload a deck that was deleted here (a stray local copy that
      // outlived the delete) — that's exactly how a deleted deck comes back.
      if (isDeckTombstoned(localMeta.deckId)) continue;
      // Missing from the cloud, but not yet believed to be deleted (see the
      // missing-decks block above). Sit this run out entirely: pushing would
      // resurrect a deck another device may genuinely have deleted, and would
      // also erase the very evidence being gathered — the deck would be present
      // again next sync, resetting the count forever. Held, not lost: the local
      // copy is untouched and it pushes as normal the moment it's cleared.
      if (localMeta.deckId && heldDeckIds.has(String(localMeta.deckId))) continue;
      const cloud = localMeta.deckId ? cloudById.get(String(localMeta.deckId)) : null;
      if (cloud && cloudPushInFlight(cloud)) continue;
      if (!cloud || deckHasLocalEdits(localMeta)) toPush.push({ localMeta, cloud });
    }

    // Only decks that already exist in the cloud have rows to diff against; a
    // brand-new deck's push writes every card regardless. Bodies are fetched
    // alongside the cards because pushLibraryDeckToCloud compares against
    // cloudDeck.notes/title/category to report what changed — the slim index
    // rows have no notes, so without this every push would claim "notes edited".
    const pushDiffIds = toPush.filter((e) => e.cloud).map((e) => e.localMeta.deckId);
    const [pushCardsByDeck, pushBodyById] = pushDiffIds.length
      ? await withSessionRetry("read files to diff", () => Promise.all([
          withRetry(() => fetchCardsForDecks(pushDiffIds, "id, deck_id, question, answer, position, status, category"), { label: "push diff cards" }),
          withRetry(() => fetchCloudDeckRows(pushDiffIds), { label: "push diff bodies" })
        ]))
      : [new Map(), new Map()];

    // Bounded concurrency, not one deck at a time. Each push is ≥3 sequential
    // round trips, so a 20-deck sync used to spend almost all of its wall clock
    // waiting on a phone's latency rather than transferring anything. Three at a
    // time keeps well inside the browser's per-host connection limit while
    // cutting the total wait by roughly the same factor.
    //
    // Safe to parallelise because the read-modify-write of the shared deck index
    // inside pushLibraryDeckToCloud contains no `await` between its read and its
    // write, so it is atomic under JS's single thread. Do not add one.
    // Same for the push pass, which rewrites the index once per deck too.
    // Reentrant with the pull batch above, and the flush is in the same finally.
    beginIndexBatch();

    // Re-confirm the sign-in before writing anything.
    //
    // verifiedCloudUserId ran once at the top, and everything since then — the
    // image uploads, the deck list, the pull of every changed deck — can take
    // minutes on a large library. An access token lasts about an hour, so on a
    // Restore it can genuinely lapse in between, and the writes about to start
    // are the half where running as nobody is expensive: an RLS-scoped write
    // that matches nothing succeeds and does nothing, so a push would report
    // success, stamp every deck as synced, and have uploaded none of it.
    //
    // Free when the token is live (getSession reads local storage), and it
    // refreshes when it can rather than giving up.
    if (toPush.length) {
      let stillSignedIn = await verifiedCloudUserId();
      if (!stillSignedIn && await refreshSessionOnce()) stillSignedIn = await verifiedCloudUserId();
      if (!stillSignedIn) {
        // Not a failure of the pull that already succeeded — say what happened
        // and stop, leaving every local deck exactly as it is. Everything still
        // needing a push is still marked as needing one, so the next sync after
        // a sign-in carries it.
        console.warn("Sync stopped before pushing — the sign-in lapsed mid-run.");
        setSyncIndicator(lastReconcileOutcome = "signedout");
        if (explicit) {
          setStatus(SESSION_EXPIRED_MESSAGE, "error");
          showToast("Your sign-in expired — sign in again", "error");
        } else {
          reportBackgroundSyncProblem("signed-out", SESSION_EXPIRED_MESSAGE);
        }
        return;
      }
    }

    let pushDone = 0;
    await mapWithConcurrency(toPush, 3, async ({ localMeta, cloud }) => {
      try {
        // The full row, and ONLY the full row — the same rule, and the same
        // reason, as the pull loop above. This used to fall back to the slim
        // index row (`|| cloud`), and DECK_SYNC_INDEX_COLUMNS selects neither
        // `notes` nor `meta`: the pre-push merge cannot run against a row that
        // carries neither, so it correctly refused, and the push then sent both
        // columns whole — overwriting the cloud's highlights, the words written
        // about them and every other key in the shared meta bag with whatever
        // this device happened to hold. Skipping is the only safe reading of a
        // missing body: nothing is sent, the local copy is untouched and still
        // stamped as needing a push, and the deck goes up on the next sync.
        const cloudBody = cloud ? pushBodyById.get(String(localMeta.deckId)) : null;
        if (cloud && !cloudBody) {
          console.warn(`No cloud body for deck ${localMeta.deckId} — skipping the push rather than sending its notes and meta blind.`);
          skippedForRetry.push(localMeta.title || "Untitled file");
          pushDone++;
          progress(`Uploading files… (${pushDone} of ${toPush.length})`, "Uploading files");
          return;
        }
        const res = await pushLibraryDeckToCloud(localMeta, {
          cloudExists: Boolean(cloud),
          cloudDeck: cloudBody,
          webCards: cloud ? (pushCardsByDeck.get(String(localMeta.deckId)) || []) : null
        });
        if (!isNoOpStats(res.stats)) {
          pushed++;
          // localId rides along for the same reason it does on the pull rows: a
          // push can stash a cloud body it replaced now, and the report's
          // "Restore my notes" button needs to know whose stash to put back.
          deckLog.push({ title: localMeta.title || "Untitled file", direction: "pushed", localId: res.localId, fromDevice: cloudBody?.last_device || null, ...res.stats });
        } else {
          alreadyMatched.push(localMeta.title || "Untitled file");
        }
        // The pre-push merge rewrote this deck's card list on this device. If
        // it's the deck on screen, the in-memory copy is now the stale one — and
        // the next autosave would write it straight back, undoing the merge. Same
        // reload a pull does, for the same reason.
        if ((res.localCardsChanged || res.localDocumentChanged)
            && state.localDeckId && res.localId === state.localDeckId) {
          activeDeckMovedLocalId = res.localId;
        }
      } catch (e) {
        failed++;
        deckLog.push({ title: localMeta.title || "Untitled file", direction: "failed", error: describeSyncError(e) });
        console.warn("Reconcile push failed", localMeta.id, e);
      }
      // Counted as decks finish rather than as they start — with three in flight
      // a "3 of 12" that meant "started" would race ahead of what's actually done.
      pushDone++;
      progress(`Uploading files… (${pushDone} of ${toPush.length})`, "Uploading files");
    });

    // Papers this device holds that the bucket does not — imported before the
    // bucket was set up, or while an upload could not get through. Started, not
    // awaited: one paper can be a hundred megabytes, and the deck sync must not
    // sit behind it. It records each key onto its deck and bumps that deck, so
    // the next sync carries the record up; the other devices do not wait for
    // that, because the key is derived from the id and hash they already have.
    await bucketKeysSync;
    scheduleDocumentBackfill();

    // A flushed meta edit (categories or source anchors) is real sync work and
    // has to show up in the report. Fold it into the quick_notes deck's own row
    // if the loops above already logged one, so a single deck never appears
    // twice. Anchors have no stat of their own — they're invisible plumbing
    // behind the "Go to notes" button — so they only get a row when nothing
    // else about the deck moved, purely so the sync doesn't claim it did
    // nothing.
    if (await styleFlush) setStyleStatus("Style synced");

    if (noteCategoriesFlushed || noteAnchorsFlushed) {
      const row = deckLog.find((e) => e.direction !== "failed" && e.title === QUICK_NOTES_DECK_TITLE);
      if (row) {
        if (noteCategoriesFlushed) row.noteCategoriesChanged = true;
      } else if (noteCategoriesFlushed) {
        deckLog.push({ title: QUICK_NOTES_DECK_TITLE, direction: "pushed", ...emptySyncStats(), noteCategoriesChanged: true });
        pushed++;
      } else {
        alreadyMatched.push(QUICK_NOTES_DECK_TITLE);
      }
    }

    // ── The on-screen deck's copy on disk moved: show it, and stay put ──────
    //
    // keepPlace is the whole of the difference from a plain open. The reader did
    // not ask to go anywhere: they are mid-page on the Write tab, or half way
    // down a note. A bare loadDeckFromLibrary would record a nav-history door,
    // reset the chrome, jump to the deck's saved reading position and — through
    // loadDeckSnapshot's own setViewMode(documentTabForOpenDeck()) — put them on
    // the Notes tab, which is what "when sync is happening i am being moved to
    // always Notes panel" is.
    //
    // What it still does, and what this is FOR, is re-seed state.notes,
    // state.meta and the cards from the snapshot the sync just wrote. Without
    // that the next autosave writes the pre-merge copy back over the merge.
    if (activeDeckMovedLocalId) {
      await loadDeckFromLibrary(activeDeckMovedLocalId, { keepPlace: true });
    } else {
      refreshSyncIndicatorBaseline();
    }
    if (el.myDecksPanel && !el.myDecksPanel.hidden) renderMyDecksList();
    localStorage.setItem(LAST_GLOBAL_SYNC_KEY, new Date().toISOString());
    localStorage.removeItem(LAST_GLOBAL_SYNC_ERROR_KEY);
    clearBackgroundSyncProblem();

    // ── The summary, in words that say what happened ─────────────────────────
    //
    // Which decks went which way, by name, then what changed. "Up to date" is
    // only said when every deck was actually compared and nothing moved — never
    // over a deck that was skipped, and never over a change that was merely of
    // a kind this report has no word for.
    const listNames = (titles) => {
      const unique = [...new Set(titles)];
      return unique.slice(0, 3).join(", ") + (unique.length > 3 ? ` and ${unique.length - 3} more` : "");
    };
    const sentTitles = deckLog.filter((e) => e.direction === "pushed").map((e) => e.title);
    const receivedRows = deckLog.filter((e) => e.direction === "pulled");
    const devices = [...new Set(receivedRows.map((e) => e.fromDevice).filter(Boolean))];
    const parts = [];
    if (pushed) parts.push(`sent your changes in ${pushed} file${pushed === 1 ? "" : "s"} (${listNames(sentTitles)})`);
    if (pulled) {
      parts.push(`received changes in ${pulled} file${pulled === 1 ? "" : "s"} (${listNames(receivedRows.map((e) => e.title))})` +
        (devices.length ? ` from ${listNames(devices)}` : ""));
    }
    // Deliberately its own clause rather than folded into the change detail:
    // decks disappearing from this device is the one sync outcome the user most
    // needs to see stated plainly.
    if (adoptedDeletions.length) {
      parts.push(`${adoptedDeletions.length} file${adoptedDeletions.length === 1 ? "" : "s"} removed here (deleted on another device)`);
    }
    // Decks the sync deliberately left alone. Worth saying out loud: the user
    // asked for a sync and some of their decks were skipped, and the old silent
    // behaviour here — delete first, explain never — is what made the failure so
    // expensive. "Kept" is the message; nothing was lost.
    if (heldDeckIds.size && !removalNeedsConfirmation) {
      parts.push(`${heldDeckIds.size} file${heldDeckIds.size === 1 ? "" : "s"} missing from the cloud kept here for now`);
    }
    // Before the report reads `timings`: the finally below also closes the open
    // phase, but that runs after this, so without this call the last (often
    // largest) phase would be missing from every successful run's report.
    closePhase();
    if (imagesUploaded) parts.push(`${imagesUploaded} image${imagesUploaded === 1 ? "" : "s"} uploaded`);
    const changes = describeSyncStats(totalSyncStats(deckLog), { asTotals: true });
    const detail = changes.length ? ` — ${changes.join(", ")}` : "";
    // Name the decks that failed. "See console" asked the user to open devtools
    // to learn WHICH of their decks didn't make it — on a phone, where this app
    // mostly runs, that's not an option at all.
    const failedTitles = deckLog.filter((e) => e.direction === "failed").map((e) => e.title);
    const failedNote = failed
      ? `${failed} file${failed === 1 ? "" : "s"} failed and will be retried: ${listNames(failedTitles)}`
      : "";
    const skippedNote = skippedForRetry.length
      ? `${skippedForRetry.length} file${skippedForRetry.length === 1 ? "" : "s"} couldn't be read from the cloud and will be tried again next sync (${listNames(skippedForRetry)})`
      : "";
    const checkedCount = readLocalDeckIndex().length;
    const nothingMoved = `Up to date — nothing new to send or receive (${checkedCount} file${checkedCount === 1 ? "" : "s"} checked)`;
    const tail = [failedNote, skippedNote].filter(Boolean).join(". ");
    const summary = parts.length
      ? `Synced — ${parts.join("; ")}${detail}${tail ? `. ${tail}` : ""}`
      : tail
        ? `Sync incomplete — ${tail}`
        : nothingMoved;
    lastReconcileOutcome = failed || skippedForRetry.length ? "partial" : "synced";
    if (explicit) {
      setStatus(summary);
      showToast(summary, failed ? "error" : skippedForRetry.length ? "info" : "success");
      // Detailed report modal — only for the explicit "Sync Now" click, and
      // only when there's actually something to report.
      if (deckLog.length) showSyncReport(deckLog, { pulled, pushed, failed, timings });
    } else {
      // Silent startup/reconnect sync never pops a modal — its report is
      // rendered inline on the welcome screen instead (see
      // renderWelcomeSyncReport), so it's only ever seen if that screen is
      // already what the user is looking at.
      lastStartupSyncReport = deckLog.length ? { deckLog, pulled, pushed, failed, timings } : null;
      if (el.deckEmptyState && !el.deckEmptyState.hidden) renderDeckEmptyState(hasActiveDeck() ? "active" : "none");
    }

    // A removal too large to make on this app's own authority. The decks are all
    // still here — this asks whether they should go. Deliberately last, after
    // the summary and the report, so it never pre-empts them; and deliberately a
    // question, because the honest answer to "were these deleted elsewhere?" is
    // that only the user knows. Declining costs nothing: they stay, and the next
    // sync asks again.
    if (removalNeedsConfirmation) {
      const names = removalNeedsConfirmation.slice(0, 3).map((entry) => entry.title).join(", ");
      const more = removalNeedsConfirmation.length > 3 ? ` and ${removalNeedsConfirmation.length - 3} more` : "";
      const count = `${removalNeedsConfirmation.length} file${removalNeedsConfirmation.length === 1 ? "" : "s"}`;
      if (explicit) {
        showConfirmModal(
          `${count} on this device are no longer in the cloud: ${names}${more}.\n\n` +
          "If you deleted them on another device, remove them here too. If not — this can also happen " +
          "when the cloud can't be read properly — keep them, and they'll be uploaded again on the next sync.",
          async () => {
            // Each one is copied into Recently deleted first, and one whose copy
            // could not be kept stays put — exactly what declining does, so the
            // next sync asks about it again.
            const { keepCopyBeforeDelete } = await import("../library/trash.js?v=__BUILD__");
            const kept = [];
            for (const entry of removalNeedsConfirmation) {
              const meta = readLocalDeckIndex().find((m) => String(m.deckId) === String(entry.deckId || ""));
              if (!meta) { kept.push(entry); continue; }
              try {
                await keepCopyBeforeDelete({ localId: meta.id, deckId: null }, { origin: "sync" });
                kept.push(entry);
              } catch (error) {
                console.warn("Could not keep a copy of a file missing from the cloud — leaving it here", error);
              }
            }
            const removed = removeDecksMissingFromCloud(kept);
            const skipped = removalNeedsConfirmation.length - kept.length;
            showToast(
              `${removed} file${removed === 1 ? "" : "s"} removed from this device — kept in My Files → ⋯ → Recently deleted for 30 days` +
              (skipped ? `. ${skipped} could not be copied and ${skipped === 1 ? "was" : "were"} left in place.` : ""),
              skipped ? "info" : "success"
            );
            if (el.myDecksPanel && !el.myDecksPanel.hidden) renderMyDecksList();
            updateDeckEmptyStatus();
          },
          { confirmLabel: "Remove them here", danger: true }
        );
      } else {
        showToast(`${count} missing from the cloud — kept on this device. Tap Sync Now to review.`, "info");
      }
    }
  } catch (error) {
    console.error("Reconcile failed", error);
    // A lapsed sign-in is not a broken sync, and reporting it as one is what
    // put the provider's own words on screen — "Sync failed — JWT expired",
    // which names nothing anybody can act on and reads like the app is
    // defective. It gets the pill that says what to do about it instead.
    const sessionLapsed = isSessionExpiredError(error);
    setSyncIndicator(lastReconcileOutcome = sessionLapsed ? "signedout" : "error");
    localStorage.setItem(LAST_GLOBAL_SYNC_ERROR_KEY, "1");
    const offlineNow = !navigator.onLine || /failed to fetch|networkerror|load failed/i.test(error?.message || "");
    if (!explicit) {
      // A background failure used to leave nothing but a console line and a pill
      // the user may not have on screen — so a sync that had been broken for
      // weeks looked exactly like one that had never needed to do anything.
      // Classified so a persistent schema fault reports once, not hourly.
      if (sessionLapsed) {
        reportBackgroundSyncProblem("signed-out", SESSION_EXPIRED_MESSAGE);
      } else if (!offlineNow) {
        reportBackgroundSyncProblem(
          isMissingRelationError(error) || isMissingNotesColumnError(error) ? "schema" : "failed",
          `Sync failed — ${isQuotaExceededError(error) ? describeSyncError(error) : (error?.message || "unknown error")}. Your files are safe on this device.`
        );
      }
    }
    if (explicit) {
      if (sessionLapsed) {
        setStatus(SESSION_EXPIRED_MESSAGE, "error");
        showToast("Your sign-in expired — sign in again", "error");
      } else {
        // A dropped connection mid-sync is by far the most common failure, and
        // the raw error for it ("Failed to fetch") reads like a bug rather than
        // "your network went away" — say so in words the user can act on.
        const reason = offlineNow
          ? "Couldn't reach the cloud — check your connection"
          : (isQuotaExceededError(error) ? describeSyncError(error) : error?.message || "Unknown error");
        setStatus(`Sync failed — ${reason}. Your files are safe on this device.`, "error");
        showToast(`Sync failed — ${reason}`, "error");
      }
    }
  } finally {
    // Unconditionally, before anything else in here: the batches above are
    // opened inside the try, so a throw anywhere between them and here would
    // otherwise leave one open for the life of the page — and every subsequent
    // deck save would then live in memory and never reach disk. endIndexBatch
    // is reentrant and a no-op when nothing is open, and the outermost call
    // flushes what is pending.
    //
    // Twice, matching the two beginIndexBatch calls. A count that drifts is the
    // one way this can go wrong, so they are paired here rather than each being
    // closed at the end of its own pass — where an early `return` or a throw
    // between the two would skip one.
    try {
      endIndexBatch();
      endIndexBatch();
    } catch (error) {
      console.warn("Could not flush the deck index after syncing", error);
    }
    // Close whatever phase was open, so the last one (and a run that ended in
    // an error) is measured too rather than silently missing from the report.
    closePhase();
    reconcileInFlight = false;
    // Release anyone waiting on this run before they re-run. Resolved, never
    // rejected — the catch above has already reported whatever went wrong, and
    // an unhandled rejection here would be noise on top of it.
    if (settleReconcile) settleReconcile();
    reconcilePromise = null;
    if (el.syncNowBtn) setButtonLoading(el.syncNowBtn, false);
    updateDeckEmptyStatus();
    if (lastReconcileOutcome === "synced" || lastReconcileOutcome === "partial") {
      refreshQuickNotesBoardAfterSync().catch((error) => console.warn("Could not refresh the Quick Notes board", error));
    }
    // The next auto-sync is a full interval from the end of THIS one, whoever
    // started it — so an explicit Sync Now isn't followed seconds later by a
    // scheduled one, and the pill's countdown always reads from the last sync
    // that actually happened.
    rearmAutoSync();
  }
}
