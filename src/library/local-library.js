// The device's own deck library: the index, saving, loading, renaming.
//
// A save is guarded by a load token — a slow load of a big note could
// otherwise resolve after a faster later one and overwrite it, so the last
// deck REQUESTED always wins, not the last one to arrive.

import { activeDeckLoadToken, nextDeckLoadToken } from "../cloud/web-decks.js?v=__BUILD__";
import { defaultDeckCategory } from "../core/constants.js?v=__BUILD__";
import { state } from "../core/state.js?v=__BUILD__";
import { setPendingImportFolder } from "../import/staging.js?v=__BUILD__";
import { isFolderDeckActive, saveFolderDeck, saveFolderDeckSync } from "./folder-deck.js?v=__BUILD__";
import { normalizeDeckCategory } from "./folders.js?v=__BUILD__";
import { invalidateNoteLinkIndex } from "../notes/note-links.js?v=__BUILD__";
import { repairEscapedMathMarkdown } from "../render/math.js?v=__BUILD__";
import { noteLinkAliasesFor } from "../render/note-links.js?v=__BUILD__";
import { deckPayloadHasContent, deckSnapshot, loadDeckSnapshot } from "../storage/deck-snapshot.js?v=__BUILD__";
import { allDeckSnapshotIds, cloneSnapshot, deckAutosaveState, deckSnapshotCache, deckStoreUnreadable, deleteDeckSnapshot, flushPendingDeckAutosave, forEachDeckSnapshot, indexedDbUnavailable, readDeckSnapshot, readDeckSnapshotFresh, rewriteDeckSnapshot, withDeckLock, writeDeckSnapshot } from "../storage/deck-store.js?v=__BUILD__";
import { openDeckBase, revisionContent, setOpenDeckBase } from "../storage/open-deck-base.js?v=__BUILD__";
import { stashConflictHunks, stashLosingNotes } from "../sync/conflict-stash.js?v=__BUILD__";
import { mergeOpenDeckSnapshots, sameDeckContent } from "../sync/local-merge.js?v=__BUILD__";
import { splitHighlightNotesTail } from "../format/notes-fence.js?v=__BUILD__";
import { LOCAL_DECKS_INDEX_KEY, LOCAL_DECK_PREFIX, NOTES_CONFLICT_SUFFIX } from "../storage/keys.js?v=__BUILD__";
import { handleDeckStorageQuotaError, persistWorkingDeck, setDeckAutosaveStorageFailed, setLastSaveErrorWasQuota } from "../storage/quota.js?v=__BUILD__";
import { cardSyncSignature, dropTombstonesForLiveCards, recordDeletedCardIds, stampCardSyncState } from "../sync/cards.js?v=__BUILD__";
import { normalizeSyncText } from "../sync/diff.js?v=__BUILD__";
import { repairSnapshotText } from "../sync/text-repair.js?v=__BUILD__";
import { readingLogSignature } from "../stats/reading-log.js?v=__BUILD__";
// Closes a cycle (stats → quick-notes/categories → back here), which is the
// case module-symbols allows for hoisted function declarations: nextSyncStamp
// is one, and the tolerance constant beside it is only read when it is called,
// so neither is touched at module-evaluation time in either order.
import { nextSyncStamp } from "../sync/stats.js?v=__BUILD__";
import { refreshSyncIndicatorBaseline } from "../sync/indicator.js?v=__BUILD__";
import { setStatus } from "../ui/feedback.js?v=__BUILD__";
import { scheduleHomeRender } from "../ui/home-state.js?v=__BUILD__";
import { recordNavHistory, refreshNavBack } from "../ui/nav-history.js?v=__BUILD__";

// ── Batched index writes ────────────────────────────────────────────────────
//
// The deck index is one localStorage key holding the whole library, and every
// deck a sync touches rewrites all of it. That is fine for one deck and
// quadratic for a library: a sync that pulls 700 decks called
// localStorage.setItem 700 times with a ~200KB string each time — a synchronous
// disk write per deck, on the main thread, on a phone. Measured against a
// restored library it was the largest single cost in a sync, larger than the
// network, and it presented as the app freezing rather than as sync being slow.
//
// So the reconcile passes open a batch. Writes go to a string held in memory,
// and reach localStorage on a checkpoint and at the end.
//
// What is deliberately NOT changed: readLocalDeckIndex still returns a FRESH
// PARSE on every call, exactly as before — it just reads the pending string
// when there is one. Handing callers a live shared array would have been faster
// still and is not worth it: there are 48 call sites, some of which mutate what
// they get, and a mutation that silently became visible to everyone else is
// precisely the class of bug this file cannot afford.
let pendingIndexJson = null;
let indexBatchDepth = 0;
let writesSinceCheckpoint = 0;

// How many deck writes may accumulate before the batch touches localStorage.
// This is the crash budget, not a tuning knob: a tab killed mid-sync loses at
// most this many index entries — and even then the deck BODIES are already in
// IndexedDB, so what is lost is the listing, which the next sync rebuilds from
// the cloud. 25 keeps the setItem count down by more than an order of magnitude
// while keeping that window small enough to be uninteresting.
export const INDEX_CHECKPOINT_EVERY = 25;

// Reentrant, because the pull pass calls into functions that open their own
// batches; only the outermost flush actually ends it.
// ── ...and a batch must not erase another window's writes ─────────────────
//
// The index is shared by every window of the app. A batch holds a copy for the
// length of a sync — minutes, on a large library — and used to write that copy
// back WHOLE, so a deck saved in a second window during the sync had its entry
// (its updatedAt, which is what says "this deck has an edit to push") reverted
// to the batch's older copy. So the batch remembers the entries it started
// from, and a flush writes only the entries THIS batch changed over whatever is
// in localStorage now.
let indexBatchBaseById = null;

function indexEntriesById(list) {
  const map = new Map();
  for (const entry of Array.isArray(list) ? list : []) {
    if (entry && entry.id !== undefined) map.set(String(entry.id), JSON.stringify(entry));
  }
  return map;
}

function readStoredIndexList() {
  try {
    const list = JSON.parse(localStorage.getItem(LOCAL_DECKS_INDEX_KEY) ?? "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return null;
  }
}

export function beginIndexBatch() {
  if (indexBatchDepth === 0) {
    const stored = readStoredIndexList();
    indexBatchBaseById = stored ? indexEntriesById(stored) : null;
  }
  indexBatchDepth++;
}

export function endIndexBatch() {
  if (indexBatchDepth === 0) return;
  indexBatchDepth--;
  if (indexBatchDepth === 0) {
    try {
      flushIndexBatch();
    } finally {
      indexBatchBaseById = null;
    }
  }
}

// Push whatever is pending to localStorage. Safe to call at any time, including
// when no batch is open.
export function flushIndexBatch() {
  if (pendingIndexJson === null) return;
  let json = pendingIndexJson;
  // Per entry, over what is on disk NOW — see indexBatchBaseById.
  const stored = indexBatchBaseById ? readStoredIndexList() : null;
  if (stored && indexBatchBaseById) {
    try {
      const pending = JSON.parse(json);
      const pendingById = indexEntriesById(pending);
      const storedById = new Map(stored.map((entry) => [String(entry?.id), entry]));
      const out = [];
      for (const entry of pending) {
        const id = String(entry?.id);
        const changedHere = pendingById.get(id) !== indexBatchBaseById.get(id);
        const onDisk = storedById.get(id);
        // Untouched by this batch: whatever the disk holds now is at least as new.
        if (!changedHere && onDisk) { out.push(onDisk); continue; }
        // Changed by BOTH (this sync, and a save in another window): the batch's
        // entry, but never with an older updatedAt than the other window wrote —
        // that stamp is what says the deck has an edit still to push.
        const changedThere = onDisk && JSON.stringify(onDisk) !== indexBatchBaseById.get(id);
        if (changedThere && Date.parse(onDisk.updatedAt || 0) > Date.parse(entry.updatedAt || 0)) {
          out.push({ ...entry, updatedAt: onDisk.updatedAt });
        } else {
          out.push(entry);
        }
      }
      for (const entry of stored) {
        const id = String(entry?.id);
        if (pendingById.has(id)) continue;
        // In the base and gone from the batch → this batch removed it. Not in
        // the base → another window added it while the batch was open: keep it.
        if (!indexBatchBaseById.has(id)) out.push(entry);
      }
      json = JSON.stringify(out);
      indexBatchBaseById = indexEntriesById(out);
    } catch (error) {
      console.warn("Could not merge the deck index with other windows' changes", error);
    }
  }
  // Cleared BEFORE the write, not after. If setItem throws (a full quota is the
  // realistic case), leaving the pending copy in place would mean every
  // subsequent read kept returning an index that is not on disk and never will
  // be — the app would look correct and persist nothing.
  pendingIndexJson = null;
  writesSinceCheckpoint = 0;
  try {
    localStorage.setItem(LOCAL_DECKS_INDEX_KEY, json);
  } catch (error) {
    console.warn("Could not save the local deck index", error);
    throw error;
  }
}

// Throw the batch away without writing it. For the one caller that deletes the
// key outright (resetLocalLibrary, on an account switch or a sign-out): a
// pending copy would otherwise be flushed straight back over the removal and
// restore the previous account's library, which is the exact thing that reset
// exists to prevent.
export function discardIndexBatch() {
  pendingIndexJson = null;
  writesSinceCheckpoint = 0;
  indexBatchDepth = 0;
}

export function readLocalDeckIndex() {
  try {
    const raw = pendingIndexJson ?? localStorage.getItem(LOCAL_DECKS_INDEX_KEY) ?? "[]";
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

// Rethrows on failure (unlike most small localStorage writers in this file,
// which swallow-and-warn) so saveDeckToLibrary's caller-facing "could not
// save" messaging actually fires instead of the error going uncaught.
export function writeLocalDeckIndex(list) {
  try {
    const json = JSON.stringify(list);
    if (indexBatchDepth > 0) {
      pendingIndexJson = json;
      // Still invalidated on every write, batched or not: it is an in-memory
      // cache of "what decks exist and what are they called", and a reader
      // during the batch must see the same answer readLocalDeckIndex would give.
      invalidateNoteLinkIndex();
      if (++writesSinceCheckpoint >= INDEX_CHECKPOINT_EVERY) flushIndexBatch();
      return;
    }
    localStorage.setItem(LOCAL_DECKS_INDEX_KEY, json);
    // The one choke point for "what decks exist and what are they called", so
    // it is also the one place the [[note]] link index can be invalidated
    // without having to find every rename, delete, import and sync by hand.
    invalidateNoteLinkIndex();
    // ...and for the same reason, the one place the home screen's recent decks
    // learn that the library changed under them.
    scheduleHomeRender();
  } catch (error) {
    console.warn("Could not save the local deck index", error);
    throw error;
  }
}

// Set once the stored-text repair below has run on this device.
export const MATH_ESCAPE_REPAIR_KEY = "flashcards_math_escape_repair_v1";

// Every note captured before htmlToMarkdown learned to protect math is sitting
// in storage with the damage baked into its text — "x_k" saved as "x\_k",
// "\int" saved as "\\int". Repair the saved markdown itself, once per device,
// so the ✎ raw view, exports, backups and the cloud copy all come good; a fix
// that only ran at render time would leave every one of those still wrong.
//
// Cheap on a clean library: decks that need nothing are never rewritten, and
// repairEscapedMathMarkdown returns its input by identity when it found no
// damage, so "did this change?" costs no comparison.
export async function repairEscapedMathInLibrary() {
  try {
    if (localStorage.getItem(MATH_ESCAPE_REPAIR_KEY)) return 0;
  } catch {
    return 0;
  }

  const stampIso = new Date().toISOString();

  // CURSOR-STREAMED, and that is load-bearing rather than tidy: this runs at
  // BOOT, and reading every deck by id would pull the entire library into the
  // cache — undoing the whole reason the cache is lazy, with a first-launch
  // memory spike proportional to library size on the one boot that can least
  // afford it. Streaming touches one record at a time and leaves the cache
  // empty for decks that need nothing (the overwhelming majority).
  //
  // Repairs are collected and applied AFTER the scan: the cursor runs inside a
  // readonly transaction, so writing back mid-iteration isn't allowed. The
  // held set is bounded by how much damage there actually is, not by library
  // size — and every deck in it has to be rewritten anyway.
  // The repair itself, applied to whichever copy of the deck it is handed.
  // Returns the snapshot when it changed anything and null when it did not,
  // which is exactly the contract rewriteDeckSnapshot's `mutate` wants.
  const repairSnapshot = (snapshot) => {
    let changed = false;

    const notes = repairEscapedMathMarkdown(snapshot.notes || "");
    if (notes !== (snapshot.notes || "")) {
      snapshot.notes = notes;
      changed = true;
    }

    for (const card of snapshot.cards || []) {
      const question = repairEscapedMathMarkdown(card.question || "");
      const answer = repairEscapedMathMarkdown(card.answer || "");
      if (question === (card.question || "") && answer === (card.answer || "")) continue;
      card.question = question;
      card.answer = answer;
      // The repair is a real content edit, so it has to travel: leave the card
      // clean and the next pull hands the damaged cloud copy straight back.
      card.dirty = true;
      card.updatedAt = stampIso;
      changed = true;
    }

    return changed ? snapshot : null;
  };

  const damaged = [];
  await forEachDeckSnapshot((id, snapshot) => {
    // Never repair a notes-conflict stash in place: it isn't a deck, it has no
    // index entry, and the sibling deck's own repair is what matters.
    if (String(id).endsWith(NOTES_CONFLICT_SUFFIX)) return;
    // Only asking WHICH decks need repairing. What is written back comes from a
    // fresh read under the deck's own lock (rewriteDeckSnapshot): the cursor
    // reads the object store directly, so a deck with a write in flight is
    // handed back at its previous durable value, and writing that copy back
    // would replace the newer save. This runs at boot, which is not a quiet
    // moment.
    if (repairSnapshot(cloneSnapshot(snapshot) || snapshot)) damaged.push(String(id));
  });

  const repairedIds = new Set();
  for (const id of damaged) {
    if (await rewriteDeckSnapshot(id, repairSnapshot)) repairedIds.add(id);
  }
  const repaired = repairedIds.size;

  try {
    if (repaired) {
      // Deck notes are deck-level, not per-card, so this timestamp is what
      // carries a notes-only repair to the cloud. Read the index HERE, after
      // the scan, so nothing that changed during it is reverted.
      writeLocalDeckIndex(readLocalDeckIndex().map(
        (entry) => (repairedIds.has(String(entry.id)) ? { ...entry, updatedAt: stampIso } : entry)
      ));
    }
    localStorage.setItem(MATH_ESCAPE_REPAIR_KEY, stampIso);
  } catch (error) {
    console.warn("Could not record math-escape repair", error);
  }
  return repaired;
}

// Repair math that older builds saved with Markdown escapes still in it.
// Called from bootApp the moment the deck cache is loaded, so it lands before
// any deck can be opened — the deck a user picks must already hold repaired
// text, not get repaired underneath them.
export async function runEscapedMathRepair() {
  // The repair stamps itself as done even when it finds nothing, so running it
  // against an unreadable store would permanently skip it for this device.
  if (deckStoreUnreadable) return;
  try {
    const repaired = await repairEscapedMathInLibrary();
    if (repaired) console.info(`Repaired escaped math in ${repaired} deck(s)`);
  } catch (error) {
    // A library that cannot be repaired is still a library worth opening.
    console.warn("Escaped-math repair failed", error);
  }
}

export function generateLocalDeckId() {
  return `ld_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

// Mirrors a card that was appended straight to a cloud deck (currently only
// saveQuickNote) into the matching local library entry, if one exists. Without
// this the local quick_notes snapshot's updatedAt stays behind the cloud's, so
// the next reconcile treats the cloud as newer and pulls it over any
// not-yet-synced local edit to that same deck — silently dropping it (see
// commit b72c48a for the conflict this is a partial, additive-only fix for).
export async function appendCardToLocalLibraryDeck(deckId, card, now) {
  if (!deckId) return;
  const localId = readLocalDeckIndex().find((e) => e.deckId === deckId)?.id;
  if (!localId) return;
  const resolvedNow = now || new Date().toISOString();
  // Serialised per deck — pinning is the single most common thing to do while
  // a background sync is running, which is exactly the collision this prevents.
  return withDeckLock(localId, async () => {
    const snapshot = await readDeckSnapshot(localId);
    if (!snapshot) return;
    snapshot.cards = Array.isArray(snapshot.cards) ? snapshot.cards : [];
    // Written straight into the snapshot, so it never passes through
    // saveDeckToLibrary's stamping — mark it here or the next pull would treat
    // this brand-new card as "clean and absent from the cloud" and delete it.
    snapshot.cards.push({ ...card, dirty: true, updatedAt: resolvedNow });
    dropTombstonesForLiveCards(snapshot);
    writeDeckSnapshot(localId, snapshot);

    // Re-read the index HERE, after the await — never write back an array
    // captured before it. writeLocalDeckIndex replaces the WHOLE list, so a
    // stale copy doesn't just lose this entry's newer fields, it silently
    // deletes any deck a concurrent reconcile added in the meantime and reverts
    // every deckId/lastSyncedAt that pass recorded.
    const index = readLocalDeckIndex();
    const entry = index.find((e) => e.id === localId);
    if (!entry) return; // deck was deleted during the await — nothing to update
    // Counted from the snapshot rather than incremented, so this can never
    // drift out of step with what the deck actually holds (a concurrent pull
    // adding cards used to leave cardCount and the snapshot disagreeing).
    entry.cardCount = snapshot.cards.length;
    // Past the last sync even where this device's clock runs slow (or the other
    // one's runs fast): a pin stamped before it reads as "nothing to send", and
    // the file is then never pushed.
    entry.updatedAt = nextSyncStamp(resolvedNow, entry.lastSyncedAt);
    writeLocalDeckIndex(index);
    announceDeckContentSaved();
  });
}

// Keeps the local library mirror in step with a deck-metadata write that went
// straight to Supabase (a title/category edit from the active-deck menu, a
// list-row rename, or a bulk category change) — without this, the local
// copy's updatedAt stays behind the cloud's, so the next reconcile sees the
// cloud as "newer" and pulls it over any not-yet-synced local card edits,
// silently discarding them. Only patches title/category + updatedAt; leaves
// card content alone so it doesn't clobber other pending local edits.
export async function syncLocalLibraryMetaForDeck(deckId, { title, category, now } = {}) {
  if (!deckId) return;
  const localId = readLocalDeckIndex().find((e) => e.deckId === deckId)?.id;
  if (!localId) return;
  const resolvedNow = now || new Date().toISOString();
  return withDeckLock(localId, async () => {
    const index = readLocalDeckIndex();
    const entry = index.find((e) => e.id === localId);
    if (!entry) return;
    if (title !== undefined) entry.title = title;
    if (category !== undefined) entry.category = category;
    entry.updatedAt = resolvedNow;
    writeLocalDeckIndex(index);

    const snapshot = await readDeckSnapshot(localId);
    if (snapshot) {
      if (title !== undefined) {
        snapshot.deckTitle = title;
        // Keep the title mirrors in step so a later loadDeckFromLibrary (which
        // reads sourceTitle first) can't resurrect the old name.
        snapshot.sourceTitle = title;
        snapshot.importTitleHint = title;
      }
      if (category !== undefined) snapshot.deckCategory = category;
      writeDeckSnapshot(localId, snapshot);
    }
  });
}

// Newest first.
export function listLocalDecks() {
  return readLocalDeckIndex()
    .slice()
    .sort((a, b) => String(b.accessedAt || b.updatedAt || "").localeCompare(String(a.accessedAt || a.updatedAt || "")));
}

// A content fingerprint of everything that counts as a real edit — title,
// category, notes, and each card's id/question/answer/status in order — but NOT
// the current-card position or the export timestamp. `updatedAt` (the field the
// whole two-way sync compares on) must bump ONLY when this changes; otherwise
// merely viewing or paging through a deck would make it read as "newer" than the
// cloud and overwrite a genuinely newer cloud edit on the next reconcile.
// Compares two snapshots on that fingerprint WITHOUT building it. The previous
// version rendered each snapshot to one big JSON string and compared the
// strings — which on a large deck means two full serializations of every note
// and every card (plus an intermediate array of per-card signature strings)
// every time anything is saved, i.e. continuously while typing, just to answer
// a question that is almost always "no, nothing changed". Field by field with
// an early exit answers it with no allocation at all, and bails on the first
// difference when the answer is "yes".
//
// Per-card fields come from cardSyncSignature so "what counts as a card edit"
// is defined in exactly one place. `category` used to be missing here, which
// meant a card recategorisation never bumped the deck's updatedAt and so was
// never pushed — it only reached the cloud because setQuickNoteCardCategory
// bumped the index entry by hand.
// The PAPER a notebook is written on, and what is dropped onto it.
//
// Two things, and they fail differently. A markdown block is an id and a stamp,
// like a card; adding a page rewrites the PDF itself, and the only trace of that
// in the snapshot is the document's own page count and hash. Neither is looked
// at anywhere else here — so without this an afternoon of handwriting leaves
// updatedAt untouched and the deck never pushes, which is the same fault
// `category` had before it was added to this function.
//
// What it does NOT see is the marks themselves: those are records in
// meta.pdfHighlights and they are annotationsMatch's job, immediately below.
// This comment used to claim otherwise, and the claim cost a feature — see the
// header on that function.
//
// A signature rather than deep equality, for the reason the bookmark is compared
// on its `at` alone: this runs on every save, and blocks come in handfuls.
function handwritingSignature(meta) {
  const blocks = (Array.isArray(meta?.pdfBlocks) ? meta.pdfBlocks : [])
    .map((record) => `${record?.id || ""}:${record?.at || 0}`)
    .join(",");
  // Both documents: adding a page rewrites the notebook, and a deck can carry a
  // notebook and a paper of its own at the same time.
  const stamp = (record) => (record ? `${record.pages || 0}:${record.sha256 || ""}` : "");
  const paper = `${stamp(meta?.pdf)}/${stamp(meta?.notebook)}`;
  return blocks || paper.length > 1 ? `${paper}|${blocks}` : "";
}

// The marks on a document — and the only thing in this comparison that a stroke
// can move.
//
// meta.pdfHighlights was not read anywhere in deckContentMatches, so a save that
// touched only that array left updatedAt exactly where it was — and a deck whose
// updatedAt has not moved is a deck the push gate never fires for. Everything
// stored on the device, nothing sent: "there's a sync issue even if I'm drawing
// something in device A and sync the same is not being reflected in multi
// device", reported in those words.
//
// Ink is what made it visible, because ink is the one annotation with nothing
// else to ride on. A text highlight usually drags the reader's note into
// `notes`, which IS compared above, so it reached the cloud for a reason that
// had nothing to do with it being a highlight. A stroke has no words by
// definition (documentHighlightLabel) — and neither has a region drawn round a
// photograph, a recolour, or a highlight deleted before anything was ever
// written about it. All four were silently local-only.
//
// ── Why this is not another line of handwritingSignature ──────────────────
//
// Because of the volume. Blocks come in handfuls and strokes come in thousands:
// one mark per stroke, on every page. Folding these into that string would build
// and throw away a key tens of kilobytes long, twice, on every save, to answer a
// question whose answer is almost always "no" — which is the exact cost the note
// at the top of this section exists to avoid. Field by field with an early exit
// allocates nothing and stops at the first difference.
//
// `at` and `noteAt` are the two stamps mergePdfHighlights resolves independently
// (src/sync/diff.js), so between them they date every change a record can carry:
// drawn, moved, recoloured, re-paged, or written about. An ink mark nobody
// touched is returned BY REFERENCE with its original `at`
// (src/documents/pdf-ink.js), so a commit that rebuilds a page without changing
// it does not read as a change here either.
//
// Positional, exactly as the card loop below is. Writing on the notebook rather
// than on the deck's own paper reorders the array — wholeHighlightArray puts the
// surface being written on last — so moving between the two reads as a change
// and costs one extra push. That is the safe direction: a push too many spends
// bandwidth, and a missed one loses an afternoon.
//
// The tombstone bag is deliberately not compared. Deleting a highlight takes the
// record out of this array, which is already a change, and the push that follows
// sends the whole meta bag with the tombstone inside it.
function annotationsMatch(a, b) {
  const left = Array.isArray(a?.meta?.pdfHighlights) ? a.meta.pdfHighlights : [];
  const right = Array.isArray(b?.meta?.pdfHighlights) ? b.meta.pdfHighlights : [];
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (String(left[i]?.id) !== String(right[i]?.id)) return false;
    if ((left[i]?.at || 0) !== (right[i]?.at || 0)) return false;
    if ((left[i]?.noteAt || 0) !== (right[i]?.noteAt || 0)) return false;
  }
  return true;
}

// Which documents the deck holds, and where each one is — the part of a PDF
// record handwritingSignature does not look at.
//
// That one stamps meta.pdf and meta.notebook by page count and hash, because
// what it was written for was pages being added. Everything else about a
// document record was invisible here, so every change that touched nothing
// else never moved updatedAt and never reached the cloud:
//
//   • a SECOND PDF attached to a deck (meta.pdfs grows; meta.pdf is untouched),
//     unless the file happened to carry annotations of its own — so the other
//     device never heard the deck had it, and "the pdfs are not syncing"
//   • the bucket key recorded once an upload lands, which is the one fact a
//     device without that key would otherwise have to derive
//   • "Remove from cloud", a PDF removed from a deck, or one renamed
//   • an old Drive or Supabase copy retired after the move into the bucket
//     (retiredLocators, documents/pdf-multi.js) — which every other device has
//     to hear about, or it offers the same paper for moving again
//
// Every one of those stamps the entry's `at` or changes a field listed here.
// Cheap for the same reason the handwriting signature is: a deck carries a
// handful of documents at most.
function documentLocatorSignature(meta) {
  const stamp = (entry) => (entry && typeof entry === "object"
    ? `${entry.id || ""}:${entry.at || 0}:${entry.sha256 || ""}:${entry.s3Key || ""}:${entry.offloaded ? 1 : 0}:${entry.label || ""}:${entry.retiredLocators?.path || ""}:${entry.retiredLocators?.driveId || ""}`
    : "");
  const list = Array.isArray(meta?.pdfs) ? meta.pdfs.map(stamp).join(",") : "";
  // The arrangement is its own stamp (pdf-multi.js's withPdfOrder): a reorder
  // touches no entry, so without it a drag would never reach the cloud.
  const order = Number(meta?.pdfOrder?.at) || 0;
  return `${list}|${order}|${stamp(meta?.pdf)}|${stamp(meta?.notebook)}`;
}

// The reader's own contents for each PDF (src/documents/pdf-toc.js). Every
// edit to one stamps its `at`, so the stamps alone say whether anything moved.
function userContentsSignature(meta) {
  const bag = meta?.pdfUserToc;
  if (!bag || typeof bag !== "object") return "";
  return Object.keys(bag).sort().map((id) => `${id}:${Number(bag[id]?.at) || 0}`).join(",");
}

export function deckContentMatches(a, b) {
  if (!a || !b) return false;
  if (normalizeSyncText(a.deckTitle) !== normalizeSyncText(b.deckTitle)) return false;
  if (normalizeDeckCategory(a.deckCategory) !== normalizeDeckCategory(b.deckCategory)) return false;
  if (normalizeSyncText(a.notes) !== normalizeSyncText(b.notes)) return false;
  // Unlike meta.readingPosition (deliberately ignored here — see
  // reading-position.js), a bookmark is a deliberate user action and should
  // count as real content: compared on its own `.at` (not deep-equality) so
  // it changes exactly once per bookmark click, the same way readingPosition
  // is compared by offset elsewhere to avoid a fresh timestamp alone reading
  // as a change.
  if ((a.meta?.bookmark?.at || null) !== (b.meta?.bookmark?.at || null)) return false;
  // The handwriting stack, in two halves. Same argument as `category` above,
  // which was missing here and so was never pushed: nothing else in this
  // comparison can see a mark on a page, so without these two lines an afternoon
  // in a notebook leaves updatedAt untouched and the deck never syncs.
  //
  // The marks first, because it is the cheaper question — a length that differs
  // answers it without touching a record — and because it is the half that was
  // missing entirely.
  if (!annotationsMatch(a, b)) return false;
  if (handwritingSignature(a.meta) !== handwritingSignature(b.meta)) return false;
  if (documentLocatorSignature(a.meta) !== documentLocatorSignature(b.meta)) return false;
  if (userContentsSignature(a.meta) !== userContentsSignature(b.meta)) return false;
  // The reading log as it used to be kept in the file (src/stats/reading-log.js).
  // Reading itself is rows in the reader's own project now and never changes
  // the file; this moves only when the old log's entries are taken out of the
  // file (or an older copy brings some in), so that one change is saved and
  // synced.
  if (readingLogSignature(a.meta?.readingLog) !== readingLogSignature(b.meta?.readingLog)) return false;
  const aCards = a.cards || [];
  const bCards = b.cards || [];
  if (aCards.length !== bCards.length) return false;
  for (let i = 0; i < aCards.length; i += 1) {
    if (String(aCards[i].id) !== String(bCards[i].id)) return false;
    if (cardSyncSignature(aCards[i]) !== cardSyncSignature(bCards[i])) return false;
  }
  return true;
}

// Save the current deck into the local library. Re-saving the same deck (matched
// by local id, or by cloud deckId for decks pulled from the web) updates in place
// rather than creating a duplicate. Returns the stored metadata, or null on failure.
// `updatedAt` may be overridden to align the local copy's timestamp with the
// cloud's after a successful push (so two-way reconcile sees them in sync).
// `synced: true` means the snapshot being saved is known to already match the
// cloud (mirroring a deck just loaded from the web), so its cards are stamped
// clean instead of dirty and the next reconcile has nothing to re-push.
// Resolves localId the same way every save has always: an explicit override,
// else the deck already open, else an existing library entry matching this
// deck's cloud id, else a brand-new id. Split out because it has to run
// BEFORE either flavour of previousSnapshot lookup below can even ask "for
// which id?".
export function resolveSaveTarget(id) {
  const snapshot = deckSnapshot();
  let localId = id || state.localDeckId;
  if (!localId && snapshot.deckId) {
    const existing = readLocalDeckIndex().find((entry) => entry.deckId === snapshot.deckId);
    if (existing) localId = existing.id;
  }
  localId = localId || generateLocalDeckId();
  snapshot.localDeckId = localId;
  // Record the id THIS device knows the deck by, inside the deck's own meta bag
  // so it syncs with everything else in there. Links written on this device
  // carry this id (older ones certainly do — see the note-reference header), and
  // no other device can resolve it without being told. Done here rather than in
  // deckSnapshot() because this is where `localId` is authoritative: a
  // first-ever save mints it a line above, and state.localDeckId is still null.
  const aliases = noteLinkAliasesFor(snapshot.meta, localId);
  snapshot.meta = { ...(snapshot.meta && typeof snapshot.meta === "object" ? snapshot.meta : {}), linkIds: aliases };
  // Deliberately does NOT return the index entry: the async save awaits a read
  // after this, and anything captured here would be stale by the time the
  // entry is rebuilt. finishSaveDeckToLibrary re-reads it instead.
  return { snapshot, localId };
}

// Everything from here on is synchronous once previousSnapshot is in hand —
// shared by the normal async save and the sync emergency-flush save below, so
// the two can never drift into different behaviour. Returns the new index
// entry, or null on a genuine failure.
// `loadToken` is the value activeDeckLoadToken held when the caller decided
// which deck it was saving. Omit it when the caller is fully synchronous (see
// saveDeckToLibrarySync) — with no await in between there is nothing that could
// have moved the user, and the check would only cost a comparison.
// ── Did somebody else write this deck since this window last agreed? ──────
//
// Another window with the same deck open, a sync pulling another device's work
// in, a quick note pinned from elsewhere — anything that wrote the deck after
// this window loaded or last saved it. `base` is that agreement (see
// src/storage/open-deck-base.js). The revision answers it; a snapshot from before
// revisions existed is compared by content instead.
export function deckMovedSinceBase(base, previousSnapshot) {
  if (!base || !previousSnapshot) return false;
  if (base.rev && previousSnapshot.rev) return base.rev !== previousSnapshot.rev;
  if (!base.loaded) return false;
  return !sameDeckContent(base.loaded, previousSnapshot);
}

// Put a merged copy of the open deck on screen, without moving the reader. The
// raw editor keeps its caret (refreshNotesEditorInPlace), the All Cards panel
// stays open, and the surfaces repaint through the same hook a sync uses.
function adoptIntoOpenDeck(snapshot, localId) {
  // ── What did the other copy actually change? ─────────────────────────────
  //
  // Every record of the meta bag on disk is a NEW object, read and parsed from
  // the store — so an adopt used to hand the Canvas a fresh copy of every ink
  // stroke, Block and shape, and everything that keys its work on identity
  // (the ink layer redecoding and redrawing a page whose strokes are "new",
  // every Block put back where its record says) redid all of it. With the same
  // file open in a second window, that was the Canvas "reset" on every save of
  // the Notes being typed there. A record the disk copy did not change is the
  // record already on screen; only what changed is new.
  const before = state.meta && typeof state.meta === "object" ? state.meta : {};
  if (snapshot?.meta && typeof snapshot.meta === "object") {
    snapshot = { ...snapshot, meta: shareUnchanged(snapshot.meta, before, 0) };
    // ...and when all it changed is where somebody was reading — the other
    // window's scroll, written down with its every save — there is nothing to
    // show. The positions are taken into the meta as they are, and nothing on
    // screen is reloaded: no Block being typed in is put down, no page repainted.
    const moved = [...new Set([...Object.keys(before), ...Object.keys(snapshot.meta)])]
      .filter((key) => before[key] !== snapshot.meta[key]);
    if (moved.every((key) => READING_PLACE_META_KEYS.has(key))) {
      const onScreen = deckSnapshot();
      if (sameDeckContent({ ...snapshot, meta: {} }, { ...onScreen, meta: {} })) {
        state.meta = snapshot.meta;
        state.localDeckId = localId;
        persistWorkingDeck();
        lastAdoptedMetaKeys = new Set(moved);
        return;
      }
    }
  }
  // Never allowed to fail the save it follows: the write has already landed,
  // and a deck the other window emptied (loadDeckSnapshot refuses a deck with
  // no content) is still correct on disk — the screen simply keeps what it had
  // until the next open.
  try {
    loadDeckSnapshot(snapshot, snapshot.sourceTitle || snapshot.deckTitle || "", false, { keepPlace: true, deckKey: localId, allowEmpty: true });
  } catch (error) {
    console.warn("Could not show the merged copy of the open deck", error);
  }
  const after = state.meta && typeof state.meta === "object" ? state.meta : {};
  lastAdoptedMetaKeys = new Set([...Object.keys(before), ...Object.keys(after)].filter((key) => before[key] !== after[key]));
  state.localDeckId = localId;
  persistWorkingDeck();
  try { deckReloadedInPlace?.(); } catch (error) { console.warn("Could not repaint the open deck", error); }
}

// Where the reader was, per surface: bookkeeping about a deck, not its content.
// Each window writes its own with a fresh `at` on every save.
export const READING_PLACE_META_KEYS = new Set([
  "readingPosition", "readingPositionNotebook", "readingPositionPdf", "pdfReadingPositions"
]);

// The meta keys the last in-place adopt changed — what the reload hook in
// src/main.js asks before repainting the pages of a paper.
let lastAdoptedMetaKeys = null;

export function lastAdoptedMetaChanges() {
  return lastAdoptedMetaKeys;
}

function sameJson(a, b) {
  if (a === b) return true;
  try { return JSON.stringify(a) === JSON.stringify(b); } catch (_) { return false; }
}

function isPlainMetaObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

// `next`, with every part equal to the same part of `prev` replaced by prev's
// own object — so an unchanged record keeps its identity. Arrays are matched
// record by record on `id` where the records have one (meta.pdfHighlights,
// meta.pdfBlocks), by position otherwise; objects key by key, two levels down
// (meta → meta.notebook → its pages). Returns `prev` itself when nothing at all
// differs.
function shareUnchanged(next, prev, depth) {
  if (next === prev) return prev;
  if (Array.isArray(next) && Array.isArray(prev)) {
    const byId = new Map();
    prev.forEach((item) => { if (isPlainMetaObject(item) && item.id != null) byId.set(String(item.id), item); });
    let same = next.length === prev.length;
    const out = next.map((item, index) => {
      const old = isPlainMetaObject(item) && item.id != null ? byId.get(String(item.id)) : prev[index];
      const kept = old !== undefined && sameJson(item, old) ? old : item;
      if (kept !== prev[index]) same = false;
      return kept;
    });
    return same ? prev : out;
  }
  if (isPlainMetaObject(next) && isPlainMetaObject(prev) && depth < 3) {
    const keys = Object.keys(next);
    let same = keys.length === Object.keys(prev).length;
    const out = {};
    keys.forEach((key) => {
      const kept = Object.prototype.hasOwnProperty.call(prev, key) ? shareUnchanged(next[key], prev[key], depth + 1) : next[key];
      if (kept !== prev[key]) same = false;
      out[key] = kept;
    });
    return same ? prev : out;
  }
  return sameJson(next, prev) ? prev : next;
}

export function finishSaveDeckToLibrary({ snapshot, localId, previousSnapshot, silent, updatedAt, lastSyncedAt, synced, loadToken, openId, base = null }) {
  // What this window's state said, before any merge — the copy its edits are in.
  const mine = snapshot;
  // Still the open file: nothing else was asked for, and what is open is what was open
  // then, or (for one that had no id yet) what this or another save has made of it.
  const stillOpen = loadToken === undefined
    || (loadToken === activeDeckLoadToken && (state.localDeckId === openId || state.localDeckId === localId));
  const forOpenDeck = Boolean(base) && stillOpen && String(base.localId) === String(localId);

  // ── Merge, never overwrite ────────────────────────────────────────────────
  //
  // This used to write `mine` straight over whatever was on disk. When somebody
  // else had written in between, that undid their work and — because every
  // card they added was missing from `mine` — tombstoned those cards, so the
  // next sync deleted them from the cloud as well. Now the disk copy is the
  // "theirs" of a three-way merge against this window's base: what this window
  // did not touch takes theirs, what it changed is kept, what both changed is
  // merged (and only a genuine clash in the notes is set aside, per region).
  let localMerge = null;
  if (forOpenDeck && deckMovedSinceBase(base, previousSnapshot)) {
    // The common ancestor: this window's base — unless the copy on disk was
    // written from an older revision this window also knew, in which case that
    // revision is the ancestor and this window's own last save is one of ITS
    // changes, not something the other copy undid.
    const parent = previousSnapshot.parentRev;
    const ancestor = (parent && parent !== base.rev && revisionContent(parent)) || base.snapshot;
    localMerge = mergeOpenDeckSnapshots(ancestor, mine, previousSnapshot);
    snapshot = {
      ...localMerge.snapshot,
      app: mine.app,
      version: mine.version,
      exportedAt: mine.exportedAt,
      localDeckId: localId
    };
    // Nothing of this window's is missing from disk: there is nothing to write.
    // Only the screen is behind — bring it up to date and agree with the disk.
    if (sameDeckContent(snapshot, previousSnapshot)) {
      const entry = readLocalDeckIndex().find((e) => e.id === localId) || null;
      if (entry) {
        adoptIntoOpenDeck(previousSnapshot, localId);
        setOpenDeckBase(localId, { rev: previousSnapshot.rev || null, loaded: previousSnapshot, snapshot: deckSnapshot() });
        return entry;
      }
    }
  }

  // Read the index entry HERE, not before the caller's await. Everything from
  // this line to writeLocalDeckIndex below is synchronous, so this is the only
  // point at which "what the index currently says" can be trusted to still be
  // true when the new entry is written. Capturing it earlier (as this used to)
  // meant a sync or a second save landing during the await would be silently
  // reverted by the fields carried over below — regressing lastSyncedAt, and
  // re-clearing the very notesSyncFailed/notesConflicted warnings that are
  // deliberately carried rather than recomputed.
  const previousEntry = readLocalDeckIndex().find((entry) => entry.id === localId);
  if (!snapshot.deckId) snapshot.deckId = previousSnapshot?.deckId || previousEntry?.deckId || null;

  // Take out what the cloud cannot store, BEFORE contentChanged is computed
  // below — and here rather than only in the sync, because this is the one
  // chokepoint every save funnels through. The deck that hit this is a PDF the
  // reader has OPEN, so `state` still holds the NUL in memory: a repair made
  // only on the push path would be undone by the next 400ms autosave, and the
  // deck would flip corrupt → clean → corrupt forever. Running before
  // deckContentMatches means the first save after this lands bumps updatedAt
  // once and pushes once; every save after that compares repaired against
  // repaired and is the no-op it should be. See repairSnapshotText.
  repairSnapshotText(snapshot);

  // Only advance updatedAt when the content actually changed (or on an explicit
  // caller-supplied timestamp, e.g. aligning to the cloud after a push). A pure
  // navigation/position save keeps the deck's existing updatedAt so it stays in
  // sync with the cloud instead of falsely winning last-write-wins.
  const nowIso = new Date().toISOString();
  const contentChanged = !previousSnapshot
    || !deckContentMatches(previousSnapshot, snapshot);
  // MONOTONIC when the content really changed, not merely "the clock says now".
  // Every timestamp the sync decides on is written by the client, so a deck
  // pulled from a device whose clock runs fast carries a baseline stamped in
  // THIS device's future — and a real edit stamped with the true time then reads
  // as older than the deck it is editing. The push gate never fires, the pull
  // gate does, and the pull replaces the edit; worse, the stash gate is
  // `updatedAt > lastSyncedAt`, false for the same reason, so nothing is kept
  // and no conflict is raised. See nextSyncStamp.
  //
  // A caller-supplied `updatedAt` is left exactly as given: it means "align this
  // deck to a stamp the sync has already decided on", and second-guessing it
  // here would undo the alignment.
  const resolvedUpdatedAt = updatedAt
    || (contentChanged
      ? nextSyncStamp(nowIso, previousEntry?.updatedAt)
      : (previousEntry?.updatedAt || nowIso));

  // ── The notes body the cloud is known to hold ────────────────────────────
  //
  // Carried forward from the copy being replaced, for exactly the reason
  // notesConflicted is carried on the index entry: deckSnapshot() rebuilds this
  // object from `state` on every autosave and names only what the app is
  // editing, so a field the SYNC wrote would be gone 400ms after the next
  // keystroke — and with it the common ancestor that lets two devices' edits
  // merge instead of raising a question (src/sync/notes-merge3.js).
  //
  // On the snapshot rather than in a row of its own, which was the first
  // attempt: a sibling key doubles the deck store and every sweep that walks it
  // then has to learn to skip one more suffix. tools/reconcile-parity.mjs caught
  // that immediately, reporting the base rows as extra decks on the device.
  //
  // Deliberately not added to deckSnapshot() itself, which is also the EXPORT
  // shape — a reader's .json of their own deck should not carry a copy of an
  // older revision of its notes.
  if (previousSnapshot?.syncedNotesBase !== undefined) snapshot.syncedNotesBase = previousSnapshot.syncedNotesBase;

  // Mark exactly the cards this save changed, so a later pull can tell "I edited
  // this and haven't pushed it" apart from "this is just what the cloud gave me"
  // and merge instead of overwrite. Must run AFTER contentChanged is computed —
  // it mutates snapshot.cards, and deckContentMatches ignores these fields but
  // there's no reason to depend on that.
  stampCardSyncState(snapshot, previousSnapshot, updatedAt || nowIso, { synced });
  // Every local card deletion funnels through here (the delete handlers mutate
  // state and let the autosave persist it), so this diff is where a deletion
  // becomes a durable fact rather than just an absence the next push can't
  // distinguish from "never had it". See recordDeletedCardIds.
  recordDeletedCardIds(snapshot, previousSnapshot, updatedAt || nowIso);

  // Updates the in-memory cache synchronously — everything below sees this
  // deck as saved — and persists to IndexedDB in the background. A genuine
  // quota error surfaces asynchronously via handleDeckStorageQuotaError
  // rather than failing this call; see the block comment on writeDeckSnapshot.
  setLastSaveErrorWasQuota(false);
  // Derived from the copy it replaces — recorded on the write (parentRev).
  snapshot.rev = previousSnapshot?.rev || null;
  const writtenRev = writeDeckSnapshot(localId, snapshot, { origin: forOpenDeck || stillOpen ? "open-deck-save" : "save" });

  // A clash the merge could not settle: this window's text stays in the note,
  // and the other window's text for just those regions is kept for the resolver.
  const localConflict = Boolean(localMerge?.bodyHunks?.length || localMerge?.bodyDeclined);
  if (localMerge?.bodyHunks?.length) {
    stashConflictHunks(localId, snapshot.deckTitle || "", localMerge.bodyHunks, { otherFrom: "another window" })
      .catch((error) => console.warn("Could not keep the other window's version of a clashing paragraph", error));
  } else if (localMerge?.bodyDeclined) {
    stashLosingNotes(localId, snapshot.deckTitle || "", localMerge.theirsNotes)
      .catch((error) => console.warn("Could not keep the other window's notes", error));
  }

  const meta = {
    id: localId,
    title: snapshot.deckTitle || "Untitled file",
    category: snapshot.deckCategory || defaultDeckCategory,
    cardCount: snapshot.cards.length,
    hasNotes: Boolean(String(snapshot.notes || "").trim()),
    // Mirrored out of meta for the same reason linkIds is: My Decks draws a
    // row per deck and must not read a snapshot per row to do it. A notebook
    // has no cards and an empty note, so without this its row says "0 cards"
    // and nothing else — indistinguishable from a deck someone made and
    // abandoned. Only for paper this app GENERATED: the page count of somebody
    // else's PDF is a fact about their document, not a thing this deck is.
    pageCount: Number(snapshot.meta?.notebook?.pages) || 0,
    updatedAt: resolvedUpdatedAt,
    createdAt: previousEntry?.createdAt || new Date().toISOString(),
    lastSyncedAt: lastSyncedAt !== undefined ? lastSyncedAt : (previousEntry?.lastSyncedAt || null),
    // Preserved as-is here — only touchLocalDeckAccess (called on a genuine
    // open, not on every autosave) advances this.
    accessedAt: previousEntry?.accessedAt || null,
    // Carried over, NOT recomputed. These say "the cloud copy of this deck's
    // notes is wrong/contested", which only a sync can establish or clear
    // (pullCloudDeckToLibrary and pushLibraryDeckToCloud each rewrite them
    // authoritatively). Dropping them here meant the very next autosave — 400ms
    // after the user typed one character — silently cleared the warning while
    // the notes were still missing from the cloud.
    notesConflicted: previousEntry?.notesConflicted || localConflict || false,
    notesSyncFailed: previousEntry?.notesSyncFailed || false,
    // Carried over for exactly the reason those two are, and it matters more:
    // this is the body the cloud is known to hold (src/sync/diff.js,
    // syncTextFingerprint), and the two conflict gates read it to tell "I edited
    // the note" from "the other device did". Only a sync can establish it.
    // Dropping it here would send both gates back to their old deck-level
    // timestamp fallback 400ms after every keystroke, which is the fault it
    // exists to fix.
    syncedNotesFingerprint: previousEntry?.syncedNotesFingerprint || null,
    // The rest of what only a sync establishes, carried for the same reason:
    // the title and folder the cloud holds (what a rename here is merged
    // against) and the device the last pulled change came from.
    ...(typeof previousEntry?.syncedTitle === "string" ? { syncedTitle: previousEntry.syncedTitle } : {}),
    ...(typeof previousEntry?.syncedCategory === "string" ? { syncedCategory: previousEntry.syncedCategory } : {}),
    ...(previousEntry?.lastSyncedFrom ? { lastSyncedFrom: previousEntry.lastSyncedFrom } : {}),
    // Carried for the same reason, and it is a number that can legitimately be
    // 0 — so `??` and not `||`, or every deck the reader has never paged past
    // the first card of reads as having no baseline at all.
    syncedCurrentIndex: previousEntry?.syncedCurrentIndex ?? null,
    deckId: snapshot.deckId || null,
    // Mirrored out of the snapshot's meta bag purely so the link index can see
    // it: loadNoteLinkIndex is built from this index (localStorage) and never
    // reads snapshots, and making it read one per deck would turn opening the
    // "[[" picker into a full library scan. See noteLinkEntryMatchesId.
    linkIds: Array.isArray(snapshot.meta?.linkIds) ? snapshot.meta.linkIds : [],
  };
  try {
    writeLocalDeckIndex([meta, ...readLocalDeckIndex().filter((entry) => entry.id !== localId)]);
  } catch (error) {
    console.warn("Could not save deck index", error);
    const isQuota = handleDeckStorageQuotaError(error);
    if (!silent) {
      setStatus(
        isQuota
          ? "Could not save file — device storage is full. Delete some old files to free space."
          : `Could not save file: ${error?.message || error?.name || "unknown error"}`,
        "error"
      );
    }
    return null;
  }
  // "The deck just saved is the deck now open" — true for an ordinary autosave,
  // and false for a save that resolved after the user navigated. localId was
  // captured before this call's caller awaited (a queued withDeckLock, a cold
  // readDeckSnapshot), so assigning it unconditionally used to YANK the active
  // deck id back to the note being left while the screen showed the new one —
  // after which every autosave wrote the new note's body into the old note's
  // record. loadWebDeck already guards its own call to this effect with the
  // same token; the assignment itself was the hole.
  if (stillOpen) {
    state.localDeckId = localId;
    persistWorkingDeck();
    // ── This window now agrees with the disk ────────────────────────────────
    //
    // If the merge brought in somebody else's change, the screen is shown it —
    // on top of anything typed while this save was waiting for the disk, which
    // is in `state` but not in `mine`. Then the new agreement is recorded, so the
    // next save is measured from here.
    if (localMerge && !sameDeckContent(snapshot, mine)) {
      const current = deckSnapshot();
      const typedMeanwhile = !sameDeckContent(current, mine);
      const onScreen = typedMeanwhile ? mergeOpenDeckSnapshots(mine, current, snapshot).snapshot : snapshot;
      adoptIntoOpenDeck(onScreen, localId);
      setOpenDeckBase(localId, { rev: writtenRev, loaded: snapshot, snapshot: typedMeanwhile ? snapshot : deckSnapshot() });
    } else {
      setOpenDeckBase(localId, { rev: writtenRev, loaded: snapshot, snapshot: localMerge ? snapshot : mine });
    }
  }
  // ── An edit that settled ─────────────────────────────────────────────────
  //
  // Only when the CONTENT changed: a navigation or a position save is not work
  // anybody else is waiting for, and arming on those would mean a sync every
  // time the reader scrolled. deckContentMatches has already answered exactly
  // that question a few lines up.
  //
  // A hook rather than a call, because src/sync/auto-sync.js reaches
  // reconcileAllDecks, which imports THIS module — and unlike the function
  // declarations this codebase happily cycles through, that path runs real work
  // at module scope. main.js registers it, as it does for every other crossing
  // of this kind.
  if (contentChanged) announceDeckContentSaved();
  return meta;
}

// See the call above. Registered from src/main.js.
let deckContentSaved = null;

export function setDeckContentSavedHook(fn) {
  deckContentSaved = typeof fn === "function" ? fn : null;
}

// For an edit written straight into a file's snapshot rather than through
// saveDeckToLibrary — a pin, a change made on the Quick Notes board. It is work
// another device is waiting for exactly as much as a typed edit is, and until it
// said so a pin could sit here for minutes, or for good with Auto-sync off.
export function announceDeckContentSaved() {
  deckContentSaved?.();
}

// Whether there is genuinely nothing here to write.
//
// Shares deckPayloadHasContent with the LOAD side rather than restating it —
// see that function for what happened when the two disagreed. meta.pdf is the
// discriminator, not meta.pdfHighlights: a paper nobody has highlighted yet is
// still a deck worth having.
export function deckHasNothingToSave() {
  return !deckPayloadHasContent({ cards: state.masterCards, notes: state.notes, meta: state.meta });
}

// allowEmpty: the one save that may write a file with nothing in it yet — a
// file the reader has just CREATED (src/cards/new-deck.js). Until then a new
// file lived only in memory until its first card or line of notes, so a file
// made and left empty was gone on reload and never reached another device.
// Every other save keeps the gate: autosave must never write an emptied
// screen over a file whose real contents are on disk.
export async function saveDeckToLibrary({ id = null, silent = false, updatedAt = null, lastSyncedAt = undefined, synced = false, allowEmpty = false } = {}) {
  // A whole folder is open as one document. There is no such deck, and
  // resolveSaveTarget below would happily invent one — mint a local id, write
  // every deck in the folder glued together into IndexedDB, and let the next
  // reconcile push that to every device. The edits belong to the decks the
  // document was built from; saveFolderDeck puts them there.
  if (!id && isFolderDeckActive()) return saveFolderDeck({ silent });
  if (!allowEmpty && deckHasNothingToSave()) {
    if (!silent) setStatus("Add some cards or notes before saving a file.", "error");
    return null;
  }
  // The deck bodies on this device couldn't be read this session (see
  // deckStoreUnreadable). Writing now would persist whatever partial state the
  // app managed to assemble over a deck whose real contents are intact but
  // invisible — the one way a read failure becomes a write failure. Refuse,
  // and say so; a reload restores normal operation.
  if (deckStoreUnreadable) {
    if (!silent) setStatus("Couldn't read this device's files — reload the app before editing. Nothing was changed.", "error");
    return null;
  }
  const { snapshot, localId } = resolveSaveTarget(id);
  // Captured together with localId, before either await below. The snapshot and
  // the id are a matched pair describing the deck open RIGHT NOW; this records
  // which "right now" that was, so finishSaveDeckToLibrary can tell whether the
  // user has since opened something else.
  const loadToken = activeDeckLoadToken;
  // The token says which open was asked for, which is not yet the one that has
  // happened: loadDeckFromLibrary takes its token and then reads the disk, and an
  // autosave that fires during that read has the NEW token and the OLD file. An
  // import takes no token at all. So which file this was is remembered too.
  const openId = state.localDeckId;
  // The agreement this window's state was built on — captured with the snapshot,
  // before any await, because both describe the same moment.
  const base = openDeckBase(localId);
  // Serialised per deck: read-then-write, and a pull merging cloud cards into
  // the same deck must not land in between (see withDeckLock) — across every
  // window of the app, where the browser supports it.
  return withDeckLock(localId, async () => {
    // Read the copy we're about to replace, BEFORE writing — from disk, not this
    // tab's cache, since another window may have written it a moment ago.
    const previousSnapshot = await readDeckSnapshotFresh(localId);
    return finishSaveDeckToLibrary({ snapshot, localId, previousSnapshot, silent, updatedAt, lastSyncedAt, synced, loadToken, openId, base });
  });
}

// Synchronous, cache-only version of readDeckSnapshot: never touches
// IndexedDB, returns null if this id isn't currently resident. Exists for
// exactly one caller — the emergency flush below — where there is no reliable
// guarantee a real IndexedDB round trip (a task-queue turn, not just a
// microtask) completes before the page is torn down; an OS killing a
// backgrounded phone app doesn't wait for pending disk I/O the way the JS
// engine lets queued microtasks drain first. Safe specifically because the
// ACTIVE deck (the only thing this flush ever saves) is already
// cache-resident by construction: state.localDeckId is only ever set by
// loadDeckFromLibrary or saveDeckToLibrary itself, and both warm the cache for
// that id before returning. A miss here means "this deck has never been
// saved before", which is the correct previousSnapshot for that case anyway.
export function cachedDeckSnapshotSync(id) {
  if (!id) return null;
  if (indexedDbUnavailable) {
    try {
      const raw = localStorage.getItem(LOCAL_DECK_PREFIX + String(id));
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }
  const entry = deckSnapshotCache.get(String(id));
  return entry === undefined ? null : cloneSnapshot(entry);
}

// The emergency-flush twin of saveDeckToLibrary — see flushWorkingDeck. Fully
// synchronous, start to finish, so a pagehide handler can call it and be
// certain the write (and therefore journalPendingDeckWrites right after it)
// has actually happened before the function returns, with no dependency on
// the event loop getting another turn. Must stay behaviourally identical to
// the async path for anything already cache-resident — that's the entire
// reason finishSaveDeckToLibrary is shared rather than duplicated.
export function saveDeckToLibrarySync({ id = null, silent = true } = {}) {
  // Same gate as the async twin, and the load-bearing one of the two:
  // flushWorkingDeck() calls THIS from pagehide/visibilitychange, so without it
  // simply switching tabs while reading a folder would mint the merged deck.
  if (!id && isFolderDeckActive()) return saveFolderDeckSync();
  if (deckHasNothingToSave()) return null;
  if (deckStoreUnreadable) return null;
  const { snapshot, localId } = resolveSaveTarget(id);
  const previousSnapshot = cachedDeckSnapshotSync(localId);
  return finishSaveDeckToLibrary({ snapshot, localId, previousSnapshot, silent, updatedAt: null, lastSyncedAt: undefined, synced: false, base: openDeckBase(localId) });
}

// ── Reloading a deck the reader is still standing in ───────────────────────
//
// `keepPlace` is the sync's door into this function, and everything it changes
// it changes by NOT doing something. A background sync that rewrote the deck on
// disk has to get the new content into `state` — otherwise the next autosave
// writes the pre-merge copy back over it — but the reader did not ask to go
// anywhere, and every one of the three steps below would move them:
//
//   recordNavHistory      a sync is not a navigation, and leaving a door behind
//                         means Back walks into the deck the reader is already in
//   setViewMode(default)  loadDeckSnapshot's own, which answers "notes" for any
//                         deck without a paper. This is the reported "when sync
//                         is happening i am being moved to always Notes panel"
//   the resume jump       scrolls to wherever the deck's saved position is,
//                         which is not where the reader is now
//
// The hook at the end is how the surfaces hear about it. A hook and not an
// import because src/documents/notebook.js already imports THIS module, so a
// library/ → documents/ edge would close that circle; src/main.js is where this
// codebase composes crossings like it (setDocumentPagePaintedHook,
// setDocumentOpenedHook, setInkChangedHandler).
let deckReloadedInPlace = null;

// Told when the reader opens a deck from the library — src/main.js asks the
// cloud there and then whether another device has changed it (live-sync.js).
let deckOpened = null;
export function setDeckOpenedHook(fn) {
  deckOpened = typeof fn === "function" ? fn : null;
}

export function setDeckReloadedInPlaceHook(fn) {
  deckReloadedInPlace = typeof fn === "function" ? fn : null;
}

// ── The open deck, brought up to date with the disk ───────────────────────
//
// For anything that rewrote the deck this window is showing: a sync, another
// window's save, a pin from elsewhere. It is a save — the merge in
// finishSaveDeckToLibrary is what makes that safe — so anything this window has
// typed since its last save is kept and goes on top, and anything the disk has
// that this window lacks comes onto the screen. A window with nothing new and
// nothing behind does nothing at all.
export async function reconcileOpenDeckWithStore() {
  const id = state.localDeckId;
  if (!id || isFolderDeckActive() || deckStoreUnreadable) return false;
  const base = openDeckBase(id);
  if (!base) return false;
  const cached = cachedDeckSnapshotSync(id);
  if (cached?.rev && base.rev && cached.rev === base.rev && !deckAutosaveState().armed) return false;
  // An armed autosave is about to write this same state; doing it now (through
  // the merge) instead of later is the same save, earlier.
  if (deckAutosaveState().armed) {
    await flushPendingDeckAutosave();
    return true;
  }
  if (deckHasNothingToSave()) return false;
  try {
    return Boolean(await saveDeckToLibrary({ silent: true }));
  } catch (error) {
    console.warn("Could not bring the open deck up to date", error);
    return false;
  }
}

export async function loadDeckFromLibrary(id, { keepPlace = false } = {}) {
  // The deck on screen, rewritten underneath the reader: merge it in place
  // rather than re-open it. Re-opening read the disk copy and THEN flushed the
  // armed autosave over it — so the screen showed the new copy while the disk
  // held the old one, stamped as a fresh edit, and the next sync pushed it.
  if (keepPlace && id && String(id) === String(state.localDeckId) && openDeckBase(id)) {
    await reconcileOpenDeckWithStore();
    return true;
  }
  // Opening a saved deck is never an import, so it must not adopt a folder left
  // over from an "Import here" whose file picker was dismissed — that would
  // silently refile an existing deck.
  setPendingImportFolder(null);
  // Shares the counter with loadWebDeck: whichever deck the user opened MOST
  // RECENTLY wins, regardless of which one's read/fetch happens to resolve
  // first. A big note can take a moment to come off IndexedDB (cold read) or
  // still be mid-fetch from the web — without this, that slower response
  // lands after a faster subsequent open and silently overwrites it.
  const loadToken = nextDeckLoadToken();
  // The READ is caught separately from everything after it, because the two
  // failures mean opposite things and only one is the user's problem. A throw
  // here is IndexedDB failing to answer — the deck is fine, this attempt
  // wasn't — and telling someone their deck is "corrupted" for a transient
  // read error is how a good library gets deleted and re-imported for no
  // reason. Only a throw from parsing/loading the payload below is real damage.
  let payload;
  try {
    payload = await readDeckSnapshot(id);
  } catch (error) {
    console.warn("Could not read saved deck from storage", id, error);
    setStatus("Couldn't read that file from this device's storage — reload the app and try again. Nothing was changed.", "error");
    return false;
  }
  if (!payload) {
    setStatus("That saved file could not be found.", "error");
    return false;
  }
  // A newer deck open (local or web) has taken over the view since this read
  // started — applying this one now would yank the screen back to it.
  if (loadToken !== activeDeckLoadToken) return false;
  // The deck we're about to leave may have unsaved keystrokes sitting in the
  // 400ms debounce. Flush them HERE, while `state` still describes that deck —
  // once loadDeckSnapshot runs there is no longer anywhere to save them to.
  await flushPendingDeckAutosave();
  // The flush is an await, so re-check: the user may have opened something else
  // while it was writing.
  if (loadToken !== activeDeckLoadToken) return false;
  try {
    // A navigation door: remember where the user was before this deck replaces
    // it. Recorded only once the deck is known to exist — a failed open doesn't
    // move anyone.
    if (!keepPlace) recordNavHistory();
    // allowEmpty: a file in the library may be empty — one just created and
    // not written in yet. Only imports still refuse a payload with nothing in it.
    loadDeckSnapshot(payload, payload.sourceTitle || payload.deckTitle || "", false, { keepPlace, deckKey: id, allowEmpty: true });
    state.localDeckId = id;
    // The agreement every later save of this window is measured from.
    setOpenDeckBase(id, { rev: payload.rev || null, loaded: payload, snapshot: deckSnapshot() });
    persistWorkingDeck();
    refreshSyncIndicatorBaseline();
    refreshNavBack(); // arrived — now the button knows where "here" is
    // The pages on screen were painted from arrays that have just been replaced.
    // Only the surface knows what it is showing, so it is told rather than asked.
    if (keepPlace) deckReloadedInPlace?.();
    else deckOpened?.(id);
    return true;
  } catch (error) {
    console.warn("Could not load saved deck", error);
    setStatus("That saved file is corrupted and could not be loaded.", "error");
    return false;
  }
}

export function deleteDeckFromLibrary(id) {
  deleteDeckSnapshot(id);
  // The deck is gone, so its stashed notes conflict has nothing left to be
  // recovered into — and leaving it behind would keep eating quota invisibly.
  deleteDeckSnapshot(id + NOTES_CONFLICT_SUFFIX);
  writeLocalDeckIndex(readLocalDeckIndex().filter((entry) => entry.id !== id));
  if (state.localDeckId === id) state.localDeckId = null;
  // Deleting a deck is the natural "free up space" action after a quota
  // failure latched autosave off — give the next edit a chance to retry
  // instead of requiring a full new-deck/page reload to recover.
  setDeckAutosaveStorageFailed(false);
}

// One-time cleanup for snapshots orphaned by the race in pullCloudDeckToLibrary
// (see its comment) — a deck snapshot written under some id but never
// referenced by the index again after a losing race, so it sits in the deck
// store forever, invisible in My Decks, silently eating quota. Removes any
// snapshot id that isn't in the current index. Safe: a snapshot only ever
// exists there if it was written alongside a matching index entry, so "not
// in the index" means nothing currently references it.
export async function pruneOrphanedDeckSnapshots() {
  const validIds = new Set(readLocalDeckIndex().map((entry) => String(entry.id)));
  // readLocalDeckIndex() returns [] both when the library is genuinely empty
  // AND when the index key is corrupt/unparseable (its own catch-and-return-[]).
  // Treating the latter as "nothing is valid" would delete every real
  // snapshot on the device. If the index is legitimately empty there's
  // nothing to prune anyway, so skipping costs nothing either way.
  if (!validIds.size) return 0;
  let removed = 0;
  for (const key of await allDeckSnapshotIds()) {
    let id = key;
    // A stashed notes conflict is a sibling entry on the same namespace, so it
    // has to be resolved back to its owning deck id — otherwise this sweep
    // would read it as an orphan and throw away the one copy of the user's
    // replaced notes on the very next boot.
    if (id.endsWith(NOTES_CONFLICT_SUFFIX)) id = id.slice(0, -NOTES_CONFLICT_SUFFIX.length);
    if (!validIds.has(id)) {
      deleteDeckSnapshot(key);
      removed++;
    }
  }
  if (removed) console.log(`Cleaned up ${removed} orphaned local deck snapshot(s).`);
  return removed;
}
