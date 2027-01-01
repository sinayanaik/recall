// "Is everything in the cloud yet?" — asked before anything that cannot be
// undone here: Shut down closes the app, Sign out removes the files from this
// device. One sync that waits its turn, and one list of what it left behind.

import { readLocalDeckIndex } from "../library/local-library.js?v=__BUILD__";
import { readPendingQuickNoteCategories, readLocalSnapshotByDeckId } from "../quick-notes/categories.js?v=__BUILD__";
import { isQuickNotesFileId } from "../quick-notes/palette.js?v=__BUILD__";
import { cardIsDirty } from "./cards.js?v=__BUILD__";
import { lastReconcileOutcome, reconcileAllDecks, reconcileInFlight, reconcilePromise } from "./reconcile.js?v=__BUILD__";
import { deckHasLocalEdits } from "./stats.js?v=__BUILD__";

// Runs one whole sync and resolves with how it ended. A background run that
// finds another in flight returns without doing anything, so that one is waited
// out first; a few rounds at most, and the run that follows is ours.
export async function syncToTheEnd() {
  for (let round = 0; round < 3; round++) {
    if (reconcileInFlight && reconcilePromise) {
      try { await reconcilePromise; } catch (_) { /* reported by its own run */ }
      continue;
    }
    // `wait`: another window's sync in progress is waited for, not skipped —
    // "it is in the cloud" is only said about a sync that actually ran.
    await reconcileAllDecks({ explicit: false, wait: true });
    break;
  }
  return lastReconcileOutcome;
}

// What this device holds that the cloud does not: { notes, files }, where `notes`
// counts quick notes and `files` names every other file with something unsent.
export async function unsyncedWork() {
  const files = [];
  let notes = 0;
  for (const entry of readLocalDeckIndex()) {
    const unsent = !entry.deckId || !entry.lastSyncedAt || deckHasLocalEdits(entry);
    if (!isQuickNotesFileId(entry.deckId)) {
      if (unsent) files.push(entry.title || "Untitled file");
      continue;
    }
    // Counted note by note: "quick_notes has changes" says nothing to somebody
    // deciding whether they can afford to lose them.
    const local = await readLocalSnapshotByDeckId(entry.deckId).catch(() => null);
    const dirty = (local?.snapshot?.cards || []).filter(cardIsDirty).length;
    const other = unsent || Object.keys(local?.snapshot?.deletedCardIds || {}).length || readPendingQuickNoteCategories();
    notes += dirty;
    if (!dirty && other) files.push("Quick Notes (changes to notes already synced)");
  }
  return { notes, files };
}

// "2 quick notes and 3 files (Biology, Physics, and 1 more)", or "" for nothing.
export function describeUnsyncedWork({ notes, files }) {
  const parts = [];
  if (notes) parts.push(`${notes} quick note${notes === 1 ? "" : "s"}`);
  if (files.length) {
    const named = files.slice(0, 3).join(", ") + (files.length > 3 ? `, and ${files.length - 3} more` : "");
    parts.push(`${files.length} file${files.length === 1 ? "" : "s"} with changes (${named})`);
  }
  return parts.join(" and ");
}
