// A paper's annotations, merged the way a deck's cards already are.
//
// src/sync/cards.js gave a CARD four things, and between them they are why two
// devices can edit one deck all day and lose nothing: a per-row timestamp, a
// merge on the pull (mergeCloudCardsIntoSnapshot), a reconcile against the
// cloud's real rows before the push (reconcileCardsBeforePush), and a tombstone
// that makes a deletion stick.
//
// A DOCUMENT's annotations had almost none of it, and the failure was
// deterministic rather than a race:
//
//   • a highlight is a record in meta.pdfHighlights, and the pull did merge
//     those by id — but the push sent `meta` whole, so a device that pushed
//     without having pulled overwrote the cloud's highlights with its own;
//   • a highlight's NOTE is worse: its text lives in the fenced block at the end
//     of `notes`, and `notes` was last-write-wins on BOTH sides. Nothing merged
//     it at all;
//   • a deletion was recorded nowhere, so the only thing that made a deleted
//     highlight stay deleted was that same clobber.
//
// Device A annotates and pushes. Device B has a local edit stamped later, so the
// reconcile's pull gate (cloud.updated_at > local.updatedAt) skips B's pull
// entirely and B pushes its whole `notes` and `meta` over A's. On A's next sync
// the highlights come back — the pull merges those — but the note text does not:
// A's fenced block is replaced by B's, syncTextChanged fires, and because on a
// PDF deck the notes body is essentially ONLY that block, every sync between two
// annotating devices tripped the conflict stash as well.
//
// This module is the missing half. It is the document's reconcileCardsBeforePush
// and the document's tombstone bag, written in the same idioms and reusing the
// same helpers rather than paralleling them.
//
// The reader's OWN notes body is deliberately not merged here and stays
// last-write-wins with the existing stash and resolver: merging free prose
// written on two devices is a different problem, and src/sync/notes-conflict.js
// already answers it. What changes is that the fenced highlight-note block stops
// counting as a body difference at all.

import {
  joinHighlightNotesTail,
  splitHighlightNotesTail
} from "../format/notes-fence.js?v=__BUILD__";
import { LEGACY_NOTEBOOK_KEYS } from "../documents/notebook-migrate.js?v=__BUILD__";
import { deckPdfs, LEGACY_LOCATOR_FIELDS, PDF_PRIMARY_ID } from "../documents/pdf-multi.js?v=__BUILD__";
import { mergeHighlightNoteTails } from "../format/highlight-notes-merge.js?v=__BUILD__";
import { CARD_TOMBSTONE_MAX_AGE_MS } from "./cards.js?v=__BUILD__";
import { mergePdfHighlights, mergeRecordsById, syncTextChanged, syncTextFingerprint } from "./diff.js?v=__BUILD__";
import { mergeNoteBodies } from "./notes-merge3.js?v=__BUILD__";
import { tsMs } from "./stats.js?v=__BUILD__";
import { mergeReadingLogs } from "../stats/reading-log.js?v=__BUILD__";
import { QUICK_NOTES_DELETED_KEY } from "../quick-notes/palette.js?v=__BUILD__";
import { withoutDeletedAnchors } from "../quick-notes/word-places.js?v=__BUILD__";

// ── Deleted-highlight tombstones ────────────────────────────────────────────
//
// meta.deletedHighlightIds = { [id]: iso }, mirroring snapshot.deletedCardIds
// exactly — same shape, same age cap, same "a record that is PRESENT is not
// deleted" invariant. It rides in the deck's meta bag rather than at the top of
// the snapshot because that is where the highlights it is about already live,
// and because meta is what the push actually sends.
//
// Smaller count cap than the cards': these ride inside a JSONB column that is
// re-sent whole on every push, and a reader who deletes two thousand highlights
// from one paper is not a case worth carrying a kilobyte for on every sync.
export const HIGHLIGHT_TOMBSTONE_MAX = 500;

// Always a fresh plain object, so callers can mutate it without touching the
// meta bag they read it from.
export function readHighlightTombstones(meta) {
  const raw = meta?.deletedHighlightIds;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  for (const [id, iso] of Object.entries(raw)) {
    if (id) out[String(id)] = typeof iso === "string" ? iso : new Date(0).toISOString();
  }
  return out;
}

// Age + count cap, so a paper annotated for years can't grow an unbounded map
// inside a meta bag that has to fit in localStorage AND in every push. Oldest go
// first when over the count cap. Shares the cards' horizon: a device that has
// been offline longer than that has bigger problems than one stale highlight.
export function pruneHighlightTombstones(map) {
  const cutoff = Date.now() - CARD_TOMBSTONE_MAX_AGE_MS;
  let entries = Object.entries(map).filter(([, iso]) => tsMs(iso) >= cutoff);
  if (entries.length > HIGHLIGHT_TOMBSTONE_MAX) {
    entries.sort((a, b) => tsMs(b[1]) - tsMs(a[1]));
    entries = entries.slice(0, HIGHLIGHT_TOMBSTONE_MAX);
  }
  return Object.fromEntries(entries);
}

// The write path, called from removeDocumentHighlight. Returns the new map
// rather than mutating `meta`, because every writer of state.meta in this app
// replaces the bag rather than editing it in place.
export function recordDeletedHighlightId(meta, id, stampIso = new Date().toISOString()) {
  const map = readHighlightTombstones(meta);
  if (id) map[String(id)] = stampIso;
  return pruneHighlightTombstones(map);
}

// The invariant every writer has to keep: a highlight that is PRESENT is not
// deleted. Without this an id that comes back — an undo, a re-import of the same
// annotated file — would keep a tombstone that quietly blocks it from ever
// syncing again. Returns the map, or null when there is nothing left to store.
export function dropHighlightTombstonesForLiveIds(meta, records) {
  const map = readHighlightTombstones(meta);
  if (!Object.keys(map).length) return null;
  for (const record of records || []) delete map[String(record?.id)];
  return Object.keys(map).length ? map : null;
}

// The two sides' tombstones as one { id: ms } map, newest kept. `ms` rather than
// iso because everything downstream compares it against a record's `at`, which
// is a Date.now().
export function highlightTombstoneMs(...metas) {
  const out = {};
  for (const meta of metas) {
    for (const [id, iso] of Object.entries(readHighlightTombstones(meta))) {
      const ms = tsMs(iso);
      if (ms > (out[id] || 0)) out[id] = ms;
    }
  }
  return out;
}

// The union again, but back in the { id: iso } form that gets stored and pushed.
export function mergeHighlightTombstones(...metas) {
  const out = {};
  for (const meta of metas) {
    for (const [id, iso] of Object.entries(readHighlightTombstones(meta))) {
      if (!out[id] || tsMs(iso) > tsMs(out[id])) out[id] = iso;
    }
  }
  return pruneHighlightTombstones(out);
}

// Every record's note stamp, for mergeHighlightNoteTails. A record with no
// noteAt contributes nothing, which is what makes it read as older.
export function highlightNoteStamps(records) {
  const out = {};
  for (const record of Array.isArray(records) ? records : []) {
    if (record?.id && record.noteAt) out[String(record.id)] = Number(record.noteAt);
  }
  return out;
}

// ── The merge both directions share ─────────────────────────────────────────
//
// `body` says whose reader-prose wins, and it is the ONLY thing that differs
// between the two callers: the pull takes the cloud's body (unchanged
// behaviour — the stash catches what that replaces), the push takes this
// device's, because that is what it is about to send. The annotations are merged
// identically either way.
//
// `extraTails` is for the conflict stash: a device that has been diverging for a
// while has annotations stranded in it, and folding it in as one more source is
// what recovers them.
export function mergeDocumentAnnotations({
  cloudNotes = "",
  cloudMeta = null,
  localNotes = "",
  localMeta = null,
  body = "cloud",
  extraTails = []
} = {}) {
  const cloudRecords = Array.isArray(cloudMeta?.pdfHighlights) ? cloudMeta.pdfHighlights : null;
  const localRecords = Array.isArray(localMeta?.pdfHighlights) ? localMeta.pdfHighlights : null;
  const tombstoneMs = highlightTombstoneMs(cloudMeta, localMeta);
  const pdfHighlights = mergePdfHighlights(cloudRecords, localRecords, { tombstones: tombstoneMs });

  const cloudSplit = splitHighlightNotesTail(String(cloudNotes || ""));
  const localSplit = splitHighlightNotesTail(String(localNotes || ""));
  const stamps = { cloud: highlightNoteStamps(cloudRecords), local: highlightNoteStamps(localRecords) };

  // The stash is folded in FIRST, against this device's own tail, so the pair
  // that reaches the cloud/local merge already holds everything this device has
  // ever had. Its entries carry no stamp of their own, so a genuine difference
  // keeps both texts rather than picking one — which is the only safe answer for
  // text that was stashed precisely because nothing could choose.
  let localTail = localSplit.tail;
  for (const extra of extraTails) {
    if (!String(extra || "").trim()) continue;
    localTail = mergeHighlightNoteTails(localTail, String(extra), {
      stamps: { cloud: stamps.local, local: {} },
      tombstones: tombstoneMs
    }).tail;
  }

  const tail = mergeHighlightNoteTails(cloudSplit.tail, localTail, { stamps, tombstones: tombstoneMs });
  const chosenBody = body === "local" ? localSplit.body : cloudSplit.body;
  const notes = joinHighlightNotesTail(chosenBody, tail.tail);

  const localIds = new Set((localRecords || []).map((record) => String(record?.id)));
  const highlightsAdopted = (pdfHighlights || []).filter((record) => !localIds.has(String(record.id))).length;
  const highlightsRemoved = Math.max(0, (localRecords || []).length - (pdfHighlights || []).filter((record) => localIds.has(String(record.id))).length);

  return {
    notes,
    body: chosenBody,
    tail: tail.tail,
    pdfHighlights,
    deletedHighlightIds: mergeHighlightTombstones(cloudMeta, localMeta),
    highlightsAdopted,
    highlightsRemoved,
    highlightNotesMerged: tail.merged,
    highlightNotesAdopted: tail.adopted
  };
}

// ── Handwriting: the pages of a notebook, and the boxes on them ────────────
//
// meta.pdfBlocks are the markdown blocks dropped onto a page — id'd records
// with their own `at`, exactly like the highlights beside them, so they merge
// through the same function and keep the same invariant. That is why
// mergeRecordsById exists under that name in src/sync/diff.js rather than being
// copied here.
//
// The PAGES are not in this table, and that is the point of the rewrite behind
// it: a notebook's pages are pages of a real PDF now (src/documents/notebook.js),
// so they are carried by meta.notebook and the file itself like any other
// document's, and there is nothing left here for them to be a second opinion
// about.
//
// Nor is there a second table for the notebook's blocks. A deck's two documents
// share these arrays and each record says which paper it is on
// (src/documents/doc-slot.js), so mergeRecordsById — which merges by id and
// carries fields it does not know about straight through — was already right.
//
// The tombstone bag is the half a union of live records alone cannot do: a block
// deleted on one device is, to the other, simply a block it still has, and every
// sync would put it back. Same shape as deletedHighlightIds ({ id: iso }), same
// cap, same "a record that is PRESENT is not deleted".
export const HANDWRITING_META_KEYS = [
  { records: "pdfBlocks", tombstones: "deletedBlockIds" }
];

// Read / prune / record / drop, for any { id: iso } bag on the meta. The
// highlight functions above are these with the key filled in; keeping one
// implementation is what stops the pages' bag growing a subtly different cap or
// a subtly different age rule six months from now.
export function readMetaTombstones(meta, key) {
  const raw = meta?.[key];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  for (const [id, iso] of Object.entries(raw)) {
    if (id) out[String(id)] = typeof iso === "string" ? iso : new Date(0).toISOString();
  }
  return out;
}

export function recordDeletedMetaId(meta, key, id, stampIso = new Date().toISOString()) {
  const map = readMetaTombstones(meta, key);
  if (id) map[String(id)] = stampIso;
  return pruneHighlightTombstones(map);
}

export function dropMetaTombstonesForLiveIds(meta, key, records) {
  const map = readMetaTombstones(meta, key);
  if (!Object.keys(map).length) return null;
  for (const record of records || []) delete map[String(record?.id)];
  return Object.keys(map).length ? map : null;
}

function metaTombstoneMs(key, ...metas) {
  const out = {};
  for (const meta of metas) {
    for (const [id, iso] of Object.entries(readMetaTombstones(meta, key))) {
      const ms = tsMs(iso);
      if (ms > (out[id] || 0)) out[id] = ms;
    }
  }
  return out;
}

function mergeMetaTombstones(key, ...metas) {
  const merged = {};
  for (const meta of metas) {
    for (const [id, iso] of Object.entries(readMetaTombstones(meta, key))) {
      if (tsMs(iso) > tsMs(merged[id] || 0)) merged[id] = iso;
    }
  }
  const pruned = pruneHighlightTombstones(merged);
  return Object.keys(pruned).length ? pruned : null;
}

// ── The rest of the meta bag ────────────────────────────────────────────────
//
// decks.meta is ONE JSONB column shared by six unrelated features, and
// pushDeckRowsToCloud sends it whole. So a push overwrites every key in it with
// whatever this device happens to hold — and this device pushes precisely
// BECAUSE its updated_at is newer, which is the case where it may not have
// pulled the others' work yet.
//
// The app already knows this is dangerous and already works around it where it
// noticed: serialiseQuickNoteMetaWrite (src/quick-notes/anchors.js) is a narrow
// read-merge-write of exactly one key, written that way so a category cannot
// clobber its neighbours. A whole-column deck push then undoes the careful thing
// it did. (There was a second such writer, pushBookmarkNow, for the same reason
// — removed once the bookmark stopped being a button of its own and became
// something the sync itself captures, at which point the run that wrote it was
// always the run about to push it. See src/notes/bookmark.js.)
//
// What that costs, key by key, on the ordinary "two devices, one deck" story:
//
//   • pdf        — attach a paper on the laptop, and the next push from the
//                  phone deletes meta.pdf from the cloud. The HIGHLIGHTS survive,
//                  because those are merged; the document they are positions in
//                  does not, so every device that pulls afterwards has a paper's
//                  worth of annotations and no paper. This is the worst of them.
//   • bookmark   — the place you kept, replaced by the place this device kept.
//   • quickNoteCategories, noteAnchors — a subject renamed or a note pinned on
//                  the other device, gone.
//   • linkIds    — the pull UNIONS these (see noteLinkAliasesFor in
//                  src/sync/reconcile.js); the push sends this device's alone, so
//                  the cloud's union shrinks and [[links]] written elsewhere stop
//                  resolving.
//   • readingPosition — settled by whoever pushed last rather than by its own
//                  `at`, which is the stamp it carries for exactly this purpose.
//
// The full cloud row is already in hand on both sides — fetchCloudDeckRows does
// select("*") and both pullCloudDeckIntoLibraryLocked and pushLibraryDeckToCloud
// are handed the result — so this costs no extra request.
//
// `prefer` is the side that wins a key nobody has a rule for, and it is the ONLY
// thing that differs between the two callers: "local" on the push (this device
// is the one sending), "cloud" on the pull (the cloud row is the newer one).
// Keeping the default that way preserves each direction's existing behaviour for
// every key not named below; the rules ARE the exceptions, where "whoever synced
// last" is the wrong answer.
//
// The pull needs it as much as the push does. Its meta was `{ ...cloudMeta }`
// with linkIds unioned back on — so a bookmark set on this device while offline,
// or a paper attached here and not yet pushed, was destroyed by the next pull
// exactly as the push destroyed the other device's.
//
// Deliberately implemented here rather than by importing the canonical helpers:
// noteLinkAliasesFor pulls in src/notes/link-picker.js and the category
// normaliser pulls in the whole cloud/board subtree, and this module is
// string-and-object work by design so tools/document-sync-check.mjs can drive it
// straight from Node with no browser. The shapes are named beside each rule.
// Key-sorted, because the only thing this is ever used for is "did anything
// actually move" — and a plain JSON.stringify answers that with the KEY ORDER as
// well as the content. The two bags being compared come from different places (a
// JSONB column parsed out of a network response, and a snapshot read back from
// IndexedDB) and the merge rebuilds one of them by spreading, so identical
// content in a different order is the ordinary case, not the exotic one. Getting
// it wrong means `changed` is true on every sync and every deck's snapshot is
// rewritten for nothing — pure quota churn on the device where quota is already
// the binding constraint.
function stableJson(value) {
  return JSON.stringify(value, (_key, val) => (
    val && typeof val === "object" && !Array.isArray(val)
      ? Object.fromEntries(Object.keys(val).sort().map((k) => [k, val[k]]))
      : val
  ));
}

// Where a document's bytes can be fetched from — the three backends a record
// can name. See getDocument in src/documents/pdf-store.js.
const DOCUMENT_LOCATOR_FIELDS = ["s3Key", "driveId", "path"];

// A document record, with any locator it lacks filled in from the OTHER side's
// record of the SAME bytes.
//
// The merges below take a document record whole from one side, and that is
// right for everything a record says about the paper — its name, its label,
// whether it was offloaded. It is wrong for where the paper is: a device that
// never saw the upload finish holds a record with no s3Key, and when its copy
// won, the key the other device had just recorded was simply dropped. Both
// records describe the same file (the hashes match), so a locator either one
// knows is true of both. Records with different hashes are different files,
// and are left exactly as the merge chose them.
//
// ── Two more things carried, for the move into the bucket ─────────────────
//
// `retiredLocators` (see LEGACY_LOCATOR_FIELDS in documents/pdf-multi.js) is
// what says an old Drive or Supabase copy has been dealt with. It is carried
// the same way and for the same reason: a device that never saw the move still
// holds the record without it, and if that copy wins the merge the paper would
// be offered for moving again — harmlessly, but for ever. Unioned per field; a
// marker only ever means something while it names the value the field holds,
// so carrying one onto a record naming different bytes could not retire them.
//
// And the same-file test is widened by exactly one case. A record written
// before this app hashed papers has no sha256, and the move is what gives it
// one. If a stale device's copy of that record — still hashless — wins the
// merge whole (the single-PDF regime below takes the preferred side whole), the
// new hash and key were simply dropped, and once the old copy is deleted that
// record names nothing any device can open. So two records that share an old
// locator VALUE are the same file too: a Supabase path or a Drive id names one
// immutable object, and so both records describe the same bytes. In that case
// the hash is carried as well. Two records with DIFFERENT hashes are still
// different files, whatever else they share.
//
// Two guards on that second case. A notebook is never matched by locator: its
// pages are rewritten in place and an older build may have left the previous
// pages' path on the record. And two records that both state a size must agree
// on it — a cheap, independent check that they really are one file.
function sameDocumentFile(record, other) {
  const a = String(record.sha256 || "");
  const b = String(other.sha256 || "");
  if (a && b) return a === b;
  if (record.notebook || other.notebook) return false;
  const sizeA = Number(record.size || 0);
  const sizeB = Number(other.size || 0);
  if (sizeA && sizeB && sizeA !== sizeB) return false;
  return LEGACY_LOCATOR_FIELDS.some((field) => record[field] && record[field] === other[field]);
}

export function withCarriedLocators(record, other) {
  if (!record || typeof record !== "object" || !other || typeof other !== "object") return record;
  if (!sameDocumentFile(record, other)) return record;
  let next = record;
  const fill = (field, value) => {
    if (next === record) next = { ...record };
    next[field] = value;
  };
  for (const field of DOCUMENT_LOCATOR_FIELDS) {
    if (!record[field] && other[field]) fill(field, other[field]);
  }
  if (!record.sha256 && other.sha256) fill("sha256", other.sha256);
  const theirs = other.retiredLocators && typeof other.retiredLocators === "object" ? other.retiredLocators : null;
  if (theirs) {
    const ours = record.retiredLocators && typeof record.retiredLocators === "object" ? record.retiredLocators : {};
    const added = Object.keys(theirs).filter((field) => LEGACY_LOCATOR_FIELDS.includes(field) && theirs[field] && !ours[field]);
    if (added.length) {
      const merged = { ...ours };
      for (const field of added) merged[field] = theirs[field];
      fill("retiredLocators", merged);
    }
  }
  return next;
}

// Does the merged meta know something about WHERE a paper is that the cloud's
// copy does not — a bucket key, the hash the key is made of, an old location
// retired? Only ever true because withCarriedLocators put it there from this
// device's side, and when it is, the deck owes the cloud a push: otherwise a
// device whose stale copy of a record overwrote the cloud's (an older build,
// a rename made before it pulled) would leave the cloud short of the one fact
// every other device needs to find the paper in the bucket, until somebody
// happened to edit that deck again. Read by the pull (sync/reconcile.js).
export function documentLocatorsAhead(mergedMeta, cloudMeta) {
  const records = (meta) => {
    const out = new Map();
    if (!meta || typeof meta !== "object") return out;
    deckPdfs(meta).forEach((entry) => out.set(`pdf:${entry.id || PDF_PRIMARY_ID}`, entry));
    if (meta.notebook && typeof meta.notebook === "object") out.set("notebook", meta.notebook);
    return out;
  };
  const theirs = records(cloudMeta);
  for (const [key, entry] of records(mergedMeta)) {
    const other = theirs.get(key);
    if (!other) continue;
    if (entry.sha256 && other.sha256 && entry.sha256 !== other.sha256) continue;
    if (entry.sha256 && !other.sha256) return true;
    if (entry.s3Key && !other.s3Key) return true;
    for (const field of LEGACY_LOCATOR_FIELDS) {
      if (entry.retiredLocators?.[field] && !other.retiredLocators?.[field]) return true;
    }
  }
  return false;
}

export function mergeDeckMeta(cloudMeta, localMeta, { prefer = "local" } = {}) {
  const cloud = cloudMeta && typeof cloudMeta === "object" ? cloudMeta : {};
  const local = localMeta && typeof localMeta === "object" ? localMeta : {};
  const winner = prefer === "cloud" ? cloud : local;
  const loser = prefer === "cloud" ? local : cloud;
  const next = { ...loser, ...winner };

  // meta.notebook — only ever written, never deleted: "Remove from cloud" sets
  // offloaded:true and leaves the record (see offloadCurrentDocument), because
  // the highlights are coordinates into that exact file and the deck has to
  // keep knowing which file. So a side that has one always beats a side that
  // has none, and the preferred side wins when both do. A device that has not
  // opened the Write tab since the notebook moved out of meta.pdf still sends a
  // meta with no `notebook` key at all, and an absent key must never delete a
  // paper full of somebody's handwriting.
  if (!winner.notebook && loser.notebook) next.notebook = loser.notebook;
  else if (winner.notebook && loser.notebook) next.notebook = withCarriedLocators(winner.notebook, loser.notebook);

  // meta.pdf / meta.pdfs — the deck's own paper(s). Two regimes:
  //
  //   • neither side has ever written meta.pdfs nor removed a paper (still the
  //     ordinary, single-PDF deck): the OLD rule, unchanged and untouched by
  //     any of the multi-PDF machinery below — a side that has one always
  //     beats a side that has none. Nothing here legitimately needs to
  //     disappear: a removal always writes a tombstone, which is the other
  //     regime's way in.
  //   • either side HAS meta.pdfs (a second PDF was attached on some device,
  //     ever) or a deletedPdfIds bag (a paper was removed — the deck's first,
  //     or its only one, which leaves no list behind on an older build's copy):
  //     the collection merges by id, exactly as pdfBlocks does just
  //     above — an add on either side is a genuine add, and a removal is
  //     honoured through its own tombstone bag rather than by "whoever has
  //     none loses", which is what makes removing a PDF possible at all.
  //     deckPdfs synthesizes a one-entry list for a side that still carries
  //     only the bare meta.pdf, under the fixed PDF_PRIMARY_ID every device
  //     agrees on, so a deck mid-migration merges correctly with one that has
  //     already written meta.pdfs.
  const pdfsRemoved = Object.keys(readMetaTombstones(cloud, "deletedPdfIds")).length > 0
    || Object.keys(readMetaTombstones(local, "deletedPdfIds")).length > 0;
  if (Array.isArray(cloud.pdfs) || Array.isArray(local.pdfs) || pdfsRemoved) {
    const cloudPdfs = deckPdfs(cloud);
    const localPdfs = deckPdfs(local);
    const counterpart = (list, id) => list.find((entry) => entry.id === id) || null;
    const mergedPdfs = (mergeRecordsById(cloudPdfs, localPdfs, {
      tombstones: metaTombstoneMs("deletedPdfIds", cloud, local)
    }) || []).map((entry) => withCarriedLocators(
      withCarriedLocators(entry, counterpart(cloudPdfs, entry.id)),
      counterpart(localPdfs, entry.id)
    ));
    // Kept as an empty list when a removal emptied it, so the next merge comes
    // back through this branch rather than the old one (see withDeckPdfs).
    if (mergedPdfs.length || pdfsRemoved) next.pdfs = mergedPdfs;
    else delete next.pdfs;
    // The mirror every old-cached client still reads as "this deck's PDF" —
    // see pdf-multi.js's own header for why this id is fixed rather than
    // minted.
    const primary = mergedPdfs.find((entry) => entry.id === PDF_PRIMARY_ID);
    if (primary) {
      const { id: _drop, ...rest } = primary;
      next.pdf = rest;
    } else {
      delete next.pdf;
    }
    // A stale pointer at a PDF removed on another device must fall back to
    // something the deck still has (see activePdfId) rather than name nothing
    // — dropped here so every reader downstream can trust it or ignore it.
    if (!mergedPdfs.some((entry) => entry.id === next.pdfActiveId)) delete next.pdfActiveId;
    // The reader's arrangement (pdf-switcher.js) — one stamped value for the
    // whole list, so the arrangement made last wins outright, whichever side
    // the merge otherwise prefers. Kept apart from the entries so a rename on
    // one device does not carry an older order along with it.
    const cloudOrderAt = Number(cloud.pdfOrder?.at) || 0;
    const localOrderAt = Number(local.pdfOrder?.at) || 0;
    const newerOrder = cloudOrderAt > localOrderAt ? cloud.pdfOrder
      : localOrderAt > cloudOrderAt ? local.pdfOrder
        : winner.pdfOrder || loser.pdfOrder;
    if (newerOrder) next.pdfOrder = newerOrder;
    else delete next.pdfOrder;
    const pdfTombstones = mergeMetaTombstones("deletedPdfIds", cloud, local);
    if (pdfTombstones) next.deletedPdfIds = pdfTombstones;
    else delete next.deletedPdfIds;
  } else if (!winner.pdf && loser.pdf) {
    next.pdf = loser.pdf;
  } else if (winner.pdf && loser.pdf) {
    next.pdf = withCarriedLocators(winner.pdf, loser.pdf);
  }

  // meta.bookmark and meta.readingPosition — { offset, source, text, at }, or
  // the document shape { offset, pdfPage, ratio, text, at }. Both carry their
  // own `at` precisely so cross-device ordering is settled by when the reader
  // was there, not by which device synced first — and neither rule below looks
  // inside the anchor, which is what let the bookmark grow a second shape for
  // the Document view without a line changing here. Same rule
  // betterReadingPosition applies between the meta and the local store: a record
  // with no stamp reads as older than one that has one.
  //
  // The two per-slot positions settle by the identical rule and are listed here
  // rather than left to the spread above, which is NOT optional: a key with no
  // rule falls to `prefer`, which on the push is "local" — so the pushing device
  // would always win, which is the exact fault this loop exists to fix. See
  // docSlotReadingPositionKey for why a deck's two documents need one each.
  for (const key of ["bookmark", "readingPosition", "readingPositionPdf", "readingPositionNotebook"]) {
    const a = cloud[key];
    const b = local[key];
    if (a && b) next[key] = (Number(b.at) || 0) >= (Number(a.at) || 0) ? b : a;
    else next[key] = b || a || undefined;
    if (!next[key]) delete next[key];
  }

  // meta.pdfReadingPositions — { [pdfId]: {offset,pdfPage,ratio,text,at} },
  // one entry per PDF beyond the primary (whose position stays in the flat
  // readingPositionPdf key above, unchanged). A plain key union, each entry
  // settled by its own `at` — the identical rule the flat keys just above
  // apply, one level deeper because there can now be more than one document
  // on this shelf.
  if ((cloud.pdfReadingPositions && typeof cloud.pdfReadingPositions === "object")
      || (local.pdfReadingPositions && typeof local.pdfReadingPositions === "object")) {
    const merged = {};
    new Set([
      ...Object.keys(cloud.pdfReadingPositions || {}),
      ...Object.keys(local.pdfReadingPositions || {})
    ]).forEach((id) => {
      const a = cloud.pdfReadingPositions?.[id];
      const b = local.pdfReadingPositions?.[id];
      const picked = a && b ? ((Number(b.at) || 0) >= (Number(a.at) || 0) ? b : a) : (b || a);
      if (picked) merged[id] = picked;
    });
    if (Object.keys(merged).length) next.pdfReadingPositions = merged;
    else delete next.pdfReadingPositions;
  }

  // meta.readingLog — the reading log as it was kept in the file before it
  // moved to the reading_sessions table (src/stats/reading-log.js): one entry
  // per device per chapter, and `moved`, the entries already moved out. Still
  // merged, because an older build or a device not yet updated can push
  // entries the table does not have yet: the union loses nobody's minutes, and
  // an entry noted as moved stays out. One side alone is kept as it is.
  if (cloud.readingLog && local.readingLog) next.readingLog = mergeReadingLogs(cloud.readingLog, local.readingLog);
  else if (cloud.readingLog || local.readingLog) next.readingLog = local.readingLog || cloud.readingLog;

  // meta.pdfUserToc — { [pdfId]: { at, pages, entries } | { at, reset } }, the
  // reader's own contents for each PDF (src/documents/pdf-toc.js). The same
  // per-id union settled by `at` as the positions above: an arrangement is one
  // value, so the one made last wins whole, and a reset is a stamped value too
  // so it can win against an older arrangement on another device.
  if ((cloud.pdfUserToc && typeof cloud.pdfUserToc === "object")
      || (local.pdfUserToc && typeof local.pdfUserToc === "object")) {
    const merged = {};
    new Set([
      ...Object.keys(cloud.pdfUserToc || {}),
      ...Object.keys(local.pdfUserToc || {})
    ]).forEach((id) => {
      const a = cloud.pdfUserToc?.[id];
      const b = local.pdfUserToc?.[id];
      const picked = a && b ? ((Number(b.at) || 0) >= (Number(a.at) || 0) ? b : a) : (b || a);
      if (picked) merged[id] = picked;
    });
    if (Object.keys(merged).length) next.pdfUserToc = merged;
    else delete next.pdfUserToc;
  }

  // meta.linkIds — a sorted array of the ids this deck answers to, one minted per
  // device. Every device holds a piece of the truth, so a union is the only
  // correct answer, exactly as the pull side takes one. Not capped here:
  // noteLinkAliasesFor caps it on the way back in, and duplicating its limit is a
  // constant to keep in step for no gain.
  const linkIds = [...new Set([
    ...(Array.isArray(cloud.linkIds) ? cloud.linkIds : []),
    ...(Array.isArray(local.linkIds) ? local.linkIds : [])
  ].map((id) => String(id || "").trim()).filter(Boolean))].sort();
  if (linkIds.length) next.linkIds = linkIds;

  // meta.quickNoteCategories — [{ id, name, color }]. Union by id, with the
  // preferred side winning a genuine conflict, which is what
  // applyCategoryOpsToList arrives at for the same pair. A category ADDED on the
  // other device is the case that was being lost; a rename on both is a coin
  // toss either way.
  if (Array.isArray(cloud.quickNoteCategories) || Array.isArray(local.quickNoteCategories)) {
    const byId = new Map();
    for (const entry of Array.isArray(loser.quickNoteCategories) ? loser.quickNoteCategories : []) {
      if (entry?.id) byId.set(String(entry.id), entry);
    }
    for (const entry of Array.isArray(winner.quickNoteCategories) ? winner.quickNoteCategories : []) {
      if (entry?.id) byId.set(String(entry.id), entry);
    }
    next.quickNoteCategories = [...byId.values()];
  }

  // meta.quickNotesDeleted — the notes and categories deleted on purpose
  // (QUICK_NOTES_DELETED_KEY, src/quick-notes/palette.js). Unioned first, then
  // applied to the two unions around it: a category one device deleted used to
  // come back from every other device that still listed it.
  const quickNotesDeleted = mergeMetaTombstones(QUICK_NOTES_DELETED_KEY, cloud, local);
  if (quickNotesDeleted) {
    next[QUICK_NOTES_DELETED_KEY] = quickNotesDeleted;
    if (next.quickNoteCategories) {
      next.quickNoteCategories = next.quickNoteCategories.filter((entry) => !quickNotesDeleted[String(entry?.id)]);
    }
  } else {
    delete next[QUICK_NOTES_DELETED_KEY];
  }

  // meta.noteAnchors — { [cardId]: anchor }, one entry per pinned note. A plain
  // key union: the anchors are per-card and two devices pinning different notes
  // is the ordinary case, not a conflict. A word met in more than one file has more
  // than one key (src/quick-notes/word-places.js), and they go when it does.
  if ((cloud.noteAnchors && typeof cloud.noteAnchors === "object")
      || (local.noteAnchors && typeof local.noteAnchors === "object")) {
    next.noteAnchors = withoutDeletedAnchors({ ...(loser.noteAnchors || {}), ...(winner.noteAnchors || {}) }, quickNotesDeleted);
  }

  // meta.pdfBlocks — the markdown blocks on a paper's pages. Merged by id on
  // `at`, exactly as the highlights beside them are, because a block typed here
  // and a block typed there are an ADD each and not a conflict — and because the
  // whole-column push means last-write-wins would throw one of them away.
  for (const { records, tombstones } of HANDWRITING_META_KEYS) {
    const merged = mergeRecordsById(cloud[records], local[records], {
      tombstones: metaTombstoneMs(tombstones, cloud, local)
    });
    if (merged) next[records] = merged;
    else delete next[records];
    const bag = mergeMetaTombstones(tombstones, cloud, local);
    if (bag) next[tombstones] = bag;
    else delete next[tombstones];
  }

  // ── An older notebook, once it is not one any more ──────────────────────
  //
  // The legacy keys merge by the default rule, which is a spread — so a side
  // that still HAS them puts them back onto a side that has migrated, because
  // an absent key overrides nothing. Two devices, one migrated and one not, and
  // they would travel back and forth indefinitely.
  //
  // A deck whose paper is a generated PDF has its pages IN that document, so
  // these describe something that no longer exists and cannot be true at the
  // same time. Dropped on the merged result rather than on either input: the
  // question is what the deck is now, and that is not answerable until both
  // sides have been read.
  if (next.notebook || next.pdf?.notebook) {
    for (const key of LEGACY_NOTEBOOK_KEYS) delete next[key];
  }

  return next;
}

// ── The push side ───────────────────────────────────────────────────────────
//
// The half that closes the window rather than repairing after it, and the exact
// counterpart of reconcileCardsBeforePush: pushLibraryDeckToCloud is already
// handed the deck's full cloud row (fetchCloudDeckRows does select("*")), so
// `cloudDeck.notes` and `cloudDeck.meta` are in hand for free, and it already
// runs the card reconcile against `webCards` for precisely this reason.
//
// Writes the merged result back into the snapshot as well as sending it. Without
// that, a device that pushes never picks up the other's work: its own push makes
// it the newest, so the next sync takes the push branch again and it stays
// behind forever while the cloud is correct.
//
// It used to return null for a deck with nothing document-shaped on either side,
// which meant an ordinary deck's `meta` went up whole and unmerged — see
// mergeDeckMeta for what that costs. It runs for every deck now and
// returns null only when the cloud row cannot be read from, in which case the
// caller must not push the column at all.
//
// ── ...and which side's BODY it sends ──────────────────────────────────────
//
// It used to send this device's, always, because a push is by definition the
// newer copy of the deck. That is true of the DECK and false of the note. A
// device pushes because its updatedAt moved, and deckContentMatches moves that
// for a card, a status, a title, a highlight, an ink stroke or a page — so the
// commonest push in a two-device library is one whose notes body has not been
// touched at all, and sending it whole put an untouched older body over the
// other device's edit and stashed their text here, where its author could never
// see it. "Constantly notes conflict", with a lost paragraph behind it.
//
// `notesBaseline` is the fingerprint of the body this device and the cloud last
// agreed on (src/sync/diff.js). With it the three cases separate cleanly:
//
//   this device did not edit the body  →  take the cloud's. Nothing to stash,
//                                         nothing to ask, and the other device's
//                                         edit survives.
//   the cloud has not moved            →  send this device's, as always.
//   both moved                         →  send this device's and stash the
//                                         cloud's, which is the genuine conflict
//                                         and the only one worth a question.
//
// Without a baseline — a deck last synced by a build from before this existed —
// the answer is the old one, unconditionally. Guessing "unedited" about a deck
// we know nothing about would hand the reader's own writing to whichever device
// synced last, which is the fault, not the fix.
export function reconcileDeckBeforePush(snapshot, cloudDeck, { notesBaseline = null, notesBase = null } = {}) {
  if (!snapshot || !cloudDeck) return null;
  // A row that arrived without a notes column tells us nothing about the cloud's
  // annotations, and merging against "" would delete every one of them. Same
  // discriminator, and the same refusal, as the pull side uses.
  if (!Object.prototype.hasOwnProperty.call(cloudDeck, "notes")) return null;
  const cloudMeta = cloudDeck.meta && typeof cloudDeck.meta === "object" ? cloudDeck.meta : {};
  const localMeta = snapshot.meta && typeof snapshot.meta === "object" ? snapshot.meta : {};
  const hasAnnotations = Array.isArray(cloudMeta.pdfHighlights) || Array.isArray(localMeta.pdfHighlights)
    || splitHighlightNotesTail(String(cloudDeck.notes || "")).tail
    || splitHighlightNotesTail(String(snapshot.notes || "")).tail;

  // Every key the two sides both have an opinion about, settled key by key.
  // Runs whether or not this is a paper: linkIds, the bookmark and the quick-note
  // categories belong to ordinary decks and were being lost on ordinary syncs.
  const nextMeta = mergeDeckMeta(cloudMeta, localMeta, { prefer: "local" });

  // Asked of the BODY, never of the whole string: the fenced highlight-note
  // block below it is merged entry by entry a few lines down, so an annotation
  // arriving from another device must not read as this reader rewriting their
  // own prose.
  const cloudBody = splitHighlightNotesTail(String(cloudDeck.notes || "")).body;
  const localBody = splitHighlightNotesTail(String(snapshot.notes || "")).body;
  const localBodyEdited = notesBaseline ? syncTextFingerprint(localBody) !== notesBaseline : true;
  const cloudBodyMoved = notesBaseline ? syncTextFingerprint(cloudBody) !== notesBaseline : false;
  // The only case that changes: this device has not touched the note and the
  // cloud has. Take theirs. Everything else keeps the behaviour it had.
  const bodySide = (!localBodyEdited && cloudBodyMoved) ? "cloud" : "local";

  // ── Both of them typed ────────────────────────────────────────────────────
  //
  // The case the gates above finally isolate, and the one where "keep mine and
  // file theirs under a question" is a poor answer: two edits three paragraphs
  // apart are two independent changes to a common ancestor, and applying both is
  // the only reading that loses nothing. Only where they touched the SAME lines
  // is there anything to ask, and there this declines and the caller's stash and
  // resolver are exactly what happens.
  //
  // Attempted only when there is a base to reason from. Without one — a deck
  // last synced by an older build — mergeNoteBodies says so and nothing changes.
  const bothMovedTheBody = localBodyEdited && cloudBodyMoved && syncTextChanged(cloudBody, localBody);
  const threeWay = bothMovedTheBody ? mergeNoteBodies(notesBase, localBody, cloudBody) : null;
  // Every mergeable change from both sides — a region the two changed
  // differently keeps this device's text, and the cloud's version of just that
  // region is handed back in conflictHunks for the caller to stash.
  const mergedBody = threeWay?.ok ? threeWay.merged : null;
  const conflictHunks = threeWay?.ok ? (threeWay.conflictHunks || []) : [];

  const merged = hasAnnotations
    ? mergeDocumentAnnotations({
      cloudNotes: String(cloudDeck.notes || ""),
      cloudMeta,
      localNotes: String(snapshot.notes || ""),
      localMeta,
      body: bodySide
    })
    : null;

  if (merged?.pdfHighlights) nextMeta.pdfHighlights = merged.pdfHighlights;
  if (merged && Object.keys(merged.deletedHighlightIds).length) nextMeta.deletedHighlightIds = merged.deletedHighlightIds;
  else if (merged) delete nextMeta.deletedHighlightIds;

  // Ids this push is about to remove from the cloud on a tombstone's say-so.
  // Once it lands they have served their purpose and are retired — off the
  // RE-READ snapshot, one id at a time, so a highlight deleted while the push
  // was in flight keeps its own fresh tombstone.
  const cloudIds = new Set((cloudMeta.pdfHighlights || []).map((record) => String(record?.id)));
  const tombstonesBeingPruned = merged
    ? Object.keys(merged.deletedHighlightIds).filter((id) => cloudIds.has(id))
    : [];

  // The no-annotations path has to make the same choice. A plain deck's notes
  // are all body, so "send mine regardless" is the whole fault here rather than
  // a corner of it.
  // Which body actually goes up, in one place. mergeDocumentAnnotations chose
  // between the two whole strings; a merged body is neither of them, so the tail
  // it built is re-joined to the text this decided on.
  const finalBody = bodySide === "cloud" ? cloudBody : (mergedBody ?? localBody);
  const notes = merged
    ? joinHighlightNotesTail(finalBody, merged.tail)
    : finalBody;

  return {
    notes,
    meta: nextMeta,
    tombstonesBeingPruned,
    // Whether the body going up is the cloud's rather than this device's, so the
    // caller knows there is nothing here to stash and nothing to ask about.
    adoptedCloudBody: bodySide === "cloud",
    // ...and whether the two were put together rather than one being chosen,
    // which the report has a sentence for: a merge nobody was told about is
    // indistinguishable from a sync that did nothing, until the reader notices a
    // sentence they did not write.
    notesMerged: Boolean(mergedBody) && !conflictHunks.length,
    // The regions both devices changed differently, one entry each, with the
    // cloud's text in `remote`. The body above holds this device's text there.
    conflictHunks,
    // ...and whether the two really did diverge in a way nothing could settle,
    // which is the only case that is a conflict at all. A clean three-way merge
    // is emphatically not one.
    bodyConflicted: bothMovedTheBody && (!mergedBody || conflictHunks.length > 0),
    highlightsAdopted: merged?.highlightsAdopted || 0,
    highlightsRemoved: merged?.highlightsRemoved || 0,
    highlightNotesMerged: merged?.highlightNotesMerged || 0,
    highlightNotesAdopted: merged?.highlightNotesAdopted || 0,
    // Only when something actually moved. Most syncs change nothing here, and
    // rewriting every deck's snapshot on every sync is pure quota churn on the
    // device where quota is already the binding constraint — the same rule
    // reconcileCardsBeforePush follows. Compared over the WHOLE bag now, not
    // three of its keys, because the merge above can move any of them — and
    // key-sorted, or the spread that rebuilt the bag would report every deck as
    // changed on every sync purely for reordering its own keys.
    changed: notes !== String(snapshot.notes || "")
      || stableJson(nextMeta) !== stableJson(localMeta)
  };
}
