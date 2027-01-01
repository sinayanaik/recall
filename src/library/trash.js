// Recently deleted: every file deleted from My Files is kept here, whole, on
// this device for 30 days, so a delete can be undone.
//
// Why a COPY rather than a soft-delete flag. A deletion in this app is a
// tombstone that every device obeys (src/library/tombstones.js), and
// "un-deleting" means retiring that tombstone on every device in the right
// order, which no device can guarantee for another. So a delete stays exactly
// what it always was, and the safety net sits beside it: before anything is
// removed, the file's full snapshot is written here, and the delete is REFUSED
// if that write does not land. Restoring writes the copy back as a NEW file —
// new local id, no cloud id, fresh card ids — so sync treats it as something
// made today and nothing (a tombstone, a stale cloud row, another device) can
// fight it. Other files' [[links]] to it keep working: the restored file
// answers to its old ids through meta.linkIds.
//
// Its own IndexedDB database, not a key space in recall-decks: the deck store
// is swept for snapshots the index no longer names (pruneOrphanedDeckSnapshots)
// and a trashed file is, by definition, one the index no longer names.
//
// Per device, like the known-folder list's UI state: a copy kept for undo is
// not part of the library and is never synced.

import { CLOUD_TIMEOUT_MS, abortable, withTimeout } from "../cloud/net.js?v=__BUILD__";
import { isSignedIn, supabaseClient } from "../cloud/supabase-client.js?v=__BUILD__";
import { deckPayloadSnapshot, normalizeWebDeckPayload } from "../cloud/web-decks.js?v=__BUILD__";
import { defaultDeckCategory } from "../core/constants.js?v=__BUILD__";
import { state } from "../core/state.js?v=__BUILD__";
import { allLocalDocuments, deleteLocalDocument, putDocument } from "../documents/pdf-store.js?v=__BUILD__";
import { noteLinkAliasesFor } from "../render/note-links.js?v=__BUILD__";
import { deckWriteSettled, readDeckSnapshot, withDeckLock, writeDeckSnapshot } from "../storage/deck-store.js?v=__BUILD__";
import { NOTES_CONFLICT_SUFFIX } from "../storage/keys.js?v=__BUILD__";
import { flushWorkingDeck } from "../ui/edit-mode.js?v=__BUILD__";
import { addKnownFolder, normalizeDeckCategory } from "./folders.js?v=__BUILD__";
import { generateLocalDeckId, readLocalDeckIndex, writeLocalDeckIndex } from "./local-library.js?v=__BUILD__";
import { deleteDeckEverywhere, isQuickNotesHome } from "./tombstones.js?v=__BUILD__";
import { mergeQuickNotesFileBack } from "../quick-notes/store.js?v=__BUILD__";
import { anchorKeyFor, anchorOwner } from "../quick-notes/word-places.js?v=__BUILD__";
import { forgetReadingLogOf } from "../stats/reading-log-live.js?v=__BUILD__";

export const TRASH_DB = "recall-trash";
export const TRASH_STORE = "items";
export const TRASH_KEEP_DAYS = 30;
export const TRASH_KEEP_MS = TRASH_KEEP_DAYS * 24 * 60 * 60 * 1000;

// What a reader is told when a delete is declined because the copy could not be
// kept. One definition, because every delete path says it.
export const TRASH_REFUSED_MESSAGE =
  "Couldn't keep a copy in Recently deleted, so nothing was deleted.";

// ── The store ──────────────────────────────────────────────────────────────

function openTrash() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined" || !indexedDB) { reject(new Error("IndexedDB unavailable")); return; }
    const request = indexedDB.open(TRASH_DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(TRASH_STORE)) db.createObjectStore(TRASH_STORE, { keyPath: "trashId" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Resolves only once the TRANSACTION has committed — a request's onsuccess
// fires before the data is durable, and "the copy is on disk" is the whole
// promise this module makes before a delete is allowed to go ahead.
function trashRequest(mode, run) {
  return openTrash().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(TRASH_STORE, mode);
    let result;
    const request = run(tx.objectStore(TRASH_STORE));
    request.onsuccess = () => { result = request.result; };
    tx.oncomplete = () => { db.close(); resolve(result); };
    tx.onerror = () => { db.close(); reject(tx.error || request.error); };
    tx.onabort = () => { db.close(); reject(tx.error || new Error("Recently deleted: write aborted")); };
  }));
}

export async function listTrash() {
  try {
    const items = await trashRequest("readonly", (store) => store.getAll());
    return (items || []).sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0));
  } catch (error) {
    console.warn("Could not read Recently deleted", error);
    return [];
  }
}

// Every snapshot Recently deleted holds: each deleted file, plus a stashed
// notes-conflict copy when it had one. THROWS when the store cannot be read —
// the storage panel's unused-image sweep reads this (collectReferencedStoragePaths),
// and a picture only a deleted file still shows must not read as unused and be
// deleted out from under a restore. A partial answer there is a delete.
export async function forEachTrashSnapshot(visit) {
  const items = await trashRequest("readonly", (store) => store.getAll());
  for (const item of items || []) {
    if (item?.snapshot) visit(item.snapshot);
    if (item?.conflictStash) visit(item.conflictStash);
  }
}

export async function trashCount() {
  try {
    return await trashRequest("readonly", (store) => store.count());
  } catch {
    return 0;
  }
}

function readTrashItem(trashId) {
  return trashRequest("readonly", (store) => store.get(String(trashId)));
}

function removeTrashItem(trashId) {
  return trashRequest("readwrite", (store) => store.delete(String(trashId)));
}

// ── Keeping a copy ─────────────────────────────────────────────────────────

function newTrashId() {
  return `tr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

const CARD_PAGE = 500;

// The whole file as a snapshot, from wherever it lives. Throws when it cannot
// be read — the caller turns that into a refused delete.
async function snapshotForDelete({ localId = null, deckId = null }) {
  if (localId) {
    // Unsaved edits to the file on screen reach the store first, or the copy
    // would be missing exactly the last thing the reader did.
    if (state.localDeckId === localId) {
      try { flushWorkingDeck(); } catch (error) { console.warn("Could not save the open file before deleting it", error); }
      await deckWriteSettled(localId).catch(() => {});
    }
    const snapshot = await readDeckSnapshot(localId);
    if (!snapshot) throw new Error("This file's saved copy could not be read");
    let conflictStash = null;
    try { conflictStash = await readDeckSnapshot(localId + NOTES_CONFLICT_SUFFIX); } catch { conflictStash = null; }
    return { snapshot, conflictStash };
  }
  if (deckId) {
    if (!supabaseClient || !isSignedIn || !navigator.onLine) throw new Error("Offline — a file that is only in the cloud can't be copied right now");
    const { data: deckData, error: deckError } = await withTimeout(
      abortable((signal) => supabaseClient.from("decks").select("*").eq("id", deckId).abortSignal(signal).single()),
      CLOUD_TIMEOUT_MS, "copy file before deleting"
    );
    if (deckError) throw deckError;
    // Paged: one response is capped (1000 rows by default), and a copy missing
    // the cards past the cap would be a delete that quietly lost them. Ordered
    // by position, then id, so a page boundary can never skip or repeat a row.
    const cardsData = [];
    for (let from = 0; ; from += CARD_PAGE) {
      const { data, error } = await withTimeout(
        abortable((signal) => supabaseClient.from("cards").select("*").eq("deck_id", deckId)
          .order("position", { ascending: true }).order("id", { ascending: true })
          .range(from, from + CARD_PAGE - 1).abortSignal(signal)),
        CLOUD_TIMEOUT_MS, "copy cards before deleting"
      );
      if (error) throw error;
      cardsData.push(...(data || []));
      if (!data || data.length < CARD_PAGE) break;
    }
    return { snapshot: deckPayloadSnapshot(normalizeWebDeckPayload(deckData, cardsData)), conflictStash: null };
  }
  throw new Error("Nothing to copy");
}

// Writes the copy and resolves with its trash id once it is on disk. Throws
// when it is not — and a caller that deletes anyway defeats the module.
export async function keepCopyBeforeDelete(sel, { origin = "user" } = {}) {
  const localId = sel?.localId || null;
  let deckId = sel?.deckId || null;
  const entry = localId ? readLocalDeckIndex().find((m) => m.id === localId) : null;
  if (!deckId && entry?.deckId) deckId = entry.deckId;
  const { snapshot, conflictStash } = await snapshotForDelete({ localId, deckId });
  const item = {
    trashId: newTrashId(),
    title: snapshot.deckTitle || entry?.title || "Untitled file",
    category: normalizeDeckCategory(snapshot.deckCategory || entry?.category),
    deletedAt: Date.now(),
    fromLocalId: localId,
    fromDeckId: deckId ? String(deckId) : null,
    origin,
    cardCount: (snapshot.cards || []).length,
    hasNotes: Boolean(String(snapshot.notes || "").trim()),
    pageCount: Number(snapshot.meta?.notebook?.pages) || 0,
    snapshot,
    ...(conflictStash ? { conflictStash } : {})
  };
  await trashRequest("readwrite", (store) => store.put(item));
  return item.trashId;
}

// The one way My Files deletes a file: keep the copy, then delete it
// everywhere. Returns what deleteDeckEverywhere does, plus `trashId`, or
// `{ kept: false }` (and deletes nothing) when the copy could not be kept.
export async function trashAndDelete(sel) {
  const entry = sel?.localId ? readLocalDeckIndex().find((m) => m.id === sel.localId) : null;
  // Asked before the copy is made: a refusal should leave nothing behind.
  if (isQuickNotesHome(sel?.deckId || entry?.deckId)) {
    return { kept: true, trashId: null, cloudError: null, refused: true, quickNotes: true };
  }
  let trashId;
  try {
    trashId = await keepCopyBeforeDelete(sel);
  } catch (error) {
    console.warn("Could not keep a copy before deleting — not deleting", error);
    return { kept: false, error };
  }
  const result = await deleteDeckEverywhere({ localId: sel.localId || null, deckId: sel.deckId || null });
  if (result.refused) {
    // The file is still there, so the copy is a duplicate nobody asked for.
    await removeTrashItem(trashId).catch(() => {});
    return { kept: true, trashId: null, ...result };
  }
  return { kept: true, trashId, ...result };
}

// ── Bringing a file back ───────────────────────────────────────────────────

const LINK_PATTERN = /\[\[([^\]|]*)\|qn:([^\]#]+)((?:#[^\]]*)?)\]\]/g;

function remapQuickNoteLinks(text, cardIds) {
  const source = String(text || "");
  if (!source.includes("|qn:")) return source;
  return source.replace(LINK_PATTERN, (match, label, id, tail) => {
    const next = cardIds.get(id);
    return next ? `[[${label}|qn:${next}${tail || ""}]]` : match;
  });
}

function newCardId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// The kept snapshot, made into a brand-new file of this library. Pure apart
// from the ids it mints, so the check can run it on its own.
export function snapshotForRestore(item, newLocalId, now = new Date().toISOString()) {
  const source = item.snapshot || {};
  const cardIds = new Map();
  (source.cards || []).forEach((card) => cardIds.set(String(card.id), newCardId()));
  const meta = source.meta && typeof source.meta === "object" ? { ...source.meta } : {};
  if (meta.noteAnchors && typeof meta.noteAnchors === "object") {
    const anchors = {};
    for (const [key, anchor] of Object.entries(meta.noteAnchors)) {
      const id = cardIds.get(anchorOwner(key));
      anchors[id ? anchorKeyFor(key, id) : key] = anchor;
    }
    meta.noteAnchors = anchors;
  }
  if (Array.isArray(meta.pdfBlocks)) {
    meta.pdfBlocks = meta.pdfBlocks.map((block) => (block && typeof block.md === "string"
      ? { ...block, md: remapQuickNoteLinks(block.md, cardIds) }
      : block));
  }
  // Answer to every id the file had, so [[links]] other files hold to it —
  // written with its old cloud id or old local id — still open it.
  meta.linkIds = noteLinkAliasesFor({ linkIds: [...(Array.isArray(meta.linkIds) ? meta.linkIds : []), item.fromDeckId, item.fromLocalId] }, newLocalId);
  // Its reading log is rows filed under the cloud id it had; once it has a new
  // one, they are moved across (src/stats/reading-log-live.js).
  if (item.fromDeckId) {
    const from = Array.isArray(meta.readingLogFrom) ? meta.readingLogFrom : [];
    meta.readingLogFrom = [...new Set([...from, String(item.fromDeckId)])];
  }
  const title = source.deckTitle || item.title || "Untitled file";
  const snapshot = {
    ...source,
    exportedAt: now,
    deckTitle: title,
    sourceTitle: source.sourceTitle || title,
    importTitleHint: source.importTitleHint || title,
    deckCategory: normalizeDeckCategory(source.deckCategory || item.category),
    notes: remapQuickNoteLinks(source.notes, cardIds),
    deckId: null,
    localDeckId: newLocalId,
    meta,
    cards: (source.cards || []).map((card) => ({
      ...card,
      id: cardIds.get(String(card.id)),
      question: remapQuickNoteLinks(card.question, cardIds),
      answer: remapQuickNoteLinks(card.answer, cardIds),
      // Owed to the cloud — see backupDeckToSnapshot for what a clean card
      // with no cloud row is taken to mean on the next pull.
      dirty: true,
      updatedAt: now
    }))
  };
  // Those were the deleted file's record of ITS deleted cards; the new file has
  // none.
  delete snapshot.deletedCardIds;
  delete snapshot.updatedAt;
  return snapshot;
}

// A file's PDFs and Canvas pages kept on this device sit in recall-documents
// under its local id (plus "#…" for the second slot and the extra papers). Not
// removed by a delete, so a restore can take them along.
function documentRowsOf(localId, rows) {
  if (!localId) return [];
  return rows.filter((row) => row.deckLocalId === localId || String(row.deckLocalId).startsWith(`${localId}#`));
}

async function moveLocalDocuments(fromLocalId, toLocalId) {
  if (!fromLocalId) return;
  let rows;
  try { rows = documentRowsOf(fromLocalId, await allLocalDocuments()); } catch { return; }
  for (const row of rows) {
    const key = toLocalId + String(row.deckLocalId).slice(fromLocalId.length);
    await putDocument({ ...row, deckLocalId: key });
    await deleteLocalDocument(row.deckLocalId).catch(() => {});
  }
}

async function dropLocalDocuments(localId) {
  if (!localId) return;
  // Only when nothing in the library still answers to that id.
  if (readLocalDeckIndex().some((entry) => entry.id === localId)) return;
  try {
    for (const row of documentRowsOf(localId, await allLocalDocuments())) await deleteLocalDocument(row.deckLocalId).catch(() => {});
  } catch (error) {
    console.warn("Could not free the deleted file's PDFs", error);
  }
}

// Restores one item as a new file. Resolves with its new local id. The item
// leaves Recently deleted only once the file is on disk and in the index.
export async function restoreFromTrash(trashId) {
  const item = await readTrashItem(trashId);
  if (!item) throw new Error("That file is no longer in Recently deleted");
  // The quick notes go back onto the board they came from, under their own ids.
  // As a new file they would be a second "quick_notes" the board never reads.
  if (isQuickNotesHome(item.fromDeckId)) {
    const { count, localId } = await mergeQuickNotesFileBack(item.snapshot);
    if (!localId) throw new Error("Sign in to put the quick notes back");
    await removeTrashItem(trashId).catch(() => {});
    return { localId, title: item.title, category: item.category, quickNotes: count };
  }
  const newLocalId = generateLocalDeckId();
  const now = new Date().toISOString();
  const snapshot = snapshotForRestore(item, newLocalId, now);
  await withDeckLock(newLocalId, async () => {
    writeDeckSnapshot(newLocalId, snapshot);
    await deckWriteSettled(newLocalId);
    if (item.conflictStash) {
      writeDeckSnapshot(newLocalId + NOTES_CONFLICT_SUFFIX, item.conflictStash);
      await deckWriteSettled(newLocalId + NOTES_CONFLICT_SUFFIX).catch(() => {});
    }
  });
  const check = await readDeckSnapshot(newLocalId);
  if (!check) throw new Error("The restored file could not be written — device storage may be full");
  const indexEntry = {
    id: newLocalId,
    title: snapshot.deckTitle,
    category: snapshot.deckCategory || defaultDeckCategory,
    cardCount: snapshot.cards.length,
    hasNotes: Boolean(String(snapshot.notes || "").trim()),
    pageCount: Number(snapshot.meta?.notebook?.pages) || 0,
    updatedAt: now,
    createdAt: now,
    lastSyncedAt: null,
    accessedAt: now,
    deckId: null,
    linkIds: snapshot.meta.linkIds
  };
  writeLocalDeckIndex([indexEntry, ...readLocalDeckIndex().filter((entry) => entry.id !== newLocalId)]);
  if (!readLocalDeckIndex().some((entry) => entry.id === newLocalId)) {
    throw new Error("The restored file could not be added to My Files — device storage may be full");
  }
  if (snapshot.deckCategory && snapshot.deckCategory !== defaultDeckCategory) addKnownFolder(snapshot.deckCategory);
  await moveLocalDocuments(item.fromLocalId, newLocalId).catch((error) => console.warn("Could not move the file's PDFs back", error));
  await removeTrashItem(trashId).catch(() => {});
  return { localId: newLocalId, title: snapshot.deckTitle, category: snapshot.deckCategory };
}

export async function eraseForever(trashId) {
  const item = await readTrashItem(trashId);
  await removeTrashItem(trashId);
  if (item?.fromLocalId) await dropLocalDocuments(item.fromLocalId);
  // Gone for good: so is its reading log, here and in the tables.
  if (item?.fromDeckId) forgetReadingLogOf(item.fromDeckId);
  if (item?.fromLocalId) forgetReadingLogOf(`local:${item.fromLocalId}`);
}

export async function emptyTrash() {
  const items = await listTrash();
  for (const item of items) await eraseForever(item.trashId);
  return items.length;
}

// Items past their 30 days. Run when My Files opens; cheap when there is none.
export async function purgeExpiredTrash(now = Date.now()) {
  const items = await listTrash();
  let removed = 0;
  for (const item of items) {
    if (now - (item.deletedAt || 0) > TRASH_KEEP_MS) {
      await eraseForever(item.trashId).catch(() => {});
      removed += 1;
    }
  }
  return removed;
}

export function trashDaysLeft(item, now = Date.now()) {
  return Math.max(0, Math.ceil((TRASH_KEEP_MS - (now - (item.deletedAt || 0))) / (24 * 60 * 60 * 1000)));
}
