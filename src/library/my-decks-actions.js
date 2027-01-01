// The per-file and bulk actions on the My Files list: open, move, delete.

import { loadWebDeck, touchLocalDeckAccess } from "../cloud/web-decks.js?v=__BUILD__";
import { defaultDeckCategory } from "../core/constants.js?v=__BUILD__";
import { openSelectionAsOneDeck } from "./folder-deck.js?v=__BUILD__";
import { decksUnderFolder, goToAndShow } from "./folder-tree.js?v=__BUILD__";
import { forgetFolderTree, normalizeDeckCategory } from "./folders.js?v=__BUILD__";
import { loadDeckFromLibrary } from "./local-library.js?v=__BUILD__";
import { flashMyFilesItem, renderMyDecksList } from "./my-decks-render.js?v=__BUILD__";
import { clearMyDecksSelection, describeSelection, myDeckSelKey, setMyDeckCategory } from "./my-decks-selection.js?v=__BUILD__";
import { listTrash, restoreFromTrash, trashAndDelete } from "./trash.js?v=__BUILD__";
import { QUICK_NOTES_DELETE_MESSAGE } from "./tombstones.js?v=__BUILD__";
import { closeMyDecksPanel } from "../ui/deck-header.js?v=__BUILD__";
import { flushWorkingDeck } from "../ui/edit-mode.js?v=__BUILD__";
import { setStatus, showConfirmModal, showToast } from "../ui/feedback.js?v=__BUILD__";
import { chooseDeckCategory } from "../ui/pickers.js?v=__BUILD__";

export async function loadSelectedMyDecks(selections) {
  if (!selections.length) return;

  if (selections.length === 1) {
    const sel = selections[0];
    // Persist the outgoing deck before its in-memory state is replaced (see
    // the per-row Load handler for why the flush matters).
    flushWorkingDeck();
    if (sel.localId) {
      if (await loadDeckFromLibrary(sel.localId)) {
        touchLocalDeckAccess(sel.localId);
        closeMyDecksPanel();
        showToast("File opened");
      }
    } else if (sel.deckId) {
      closeMyDecksPanel();
      loadWebDeck(sel.deckId);
    }
    return;
  }

  // Two or more decks are read as ONE document, exactly as a folder is
  // (src/library/folder-deck.js): every deck's notes under its own `# Title`
  // heading, its cards merged into one run, and every edit — a highlight, a
  // renamed section, a card marked known — written back into the deck it
  // belongs to.
  //
  // This used to build the merged deck here, from the cards alone: `state.notes
  // = ""` threw every selected deck's notes away, so the Notes tab of a
  // "Combined: …" deck was empty however much writing was in the decks behind
  // it. And because it detached from the library (localDeckId = null) while
  // resolveSaveTarget reads a null id as "mint one", the first autosave — which
  // marking a single card known is enough to schedule — wrote the whole
  // selection out as a BRAND-NEW deck and the next sync pushed it to every
  // device. Merging the notes in without changing that would have made the
  // duplicate a copy of every deck's writing as well.
  try {
    await openSelectionAsOneDeck(selections);
  } catch (error) {
    console.error("Failed to load selected decks", error);
    setStatus("Failed to load selected files.", "error");
    showToast("Couldn't load selected files", "error");
  }
}

export async function categorizeSelectedMyDecks(selections) {
  if (!selections.length) return;
  const category = await chooseDeckCategory(defaultDeckCategory, {
    heading: `Move ${selections.length} file${selections.length === 1 ? "" : "s"} to folder`
  });
  if (category === null) return;

  const n = selections.length;
  setStatus(`Moving ${n} file${n === 1 ? "" : "s"}...`);
  let failed = 0;
  for (const sel of selections) {
    try {
      await setMyDeckCategory(sel, category);
    } catch (error) {
      failed += 1;
      console.error("Failed to move file", sel, error);
    }
  }
  renderMyDecksList();
  const where = normalizeDeckCategory(category) === defaultDeckCategory ? "the top level" : `"${normalizeDeckCategory(category)}"`;
  if (failed) {
    setStatus(`Moved, but ${failed} file${failed === 1 ? "" : "s"} could not be.`, "error");
    showToast(`${failed} of ${n} file${n === 1 ? "" : "s"} couldn't be moved — offline? The rest are in ${where}.`, "error");
  } else {
    clearMyDecksSelection();
    setStatus(`Moved to ${where}.`);
    const first = selections.find((sel) => sel.localId);
    showToast(`Moved ${n} file${n === 1 ? "" : "s"} to ${where}`, "success", {
      action: { label: "Show", onClick: () => goToAndShow(category, first ? { localId: first.localId } : null) }, sticky: false
    });
  }
}

// Deletes files the one safe way: each is copied into Recently deleted first
// (src/library/trash.js) and a file whose copy could not be kept is left where
// it is. `folders` are folder paths to forget once this empties them.
// Resolves with the counts, after the toast — with Undo — is up.
export async function deleteFilesToTrash(selections, { label = "", folders = [] } = {}) {
  const n = selections.length;
  const what = label || describeSelection(n, folders.length);
  setStatus(`Deleting ${what}...`);
  const trashIds = [];
  const doneKeys = new Set();
  let notKept = 0;
  let refused = 0;
  let quickNotes = 0;
  let cloudFailures = 0;
  // Which folders this delete may forget is decided BEFORE anything goes: a
  // folder is forgotten only if every file in it is one of these AND actually
  // went. Under a search a folder keeps files the filter hid, and those still
  // imply the folder.
  const folderMembers = folders.map((path) => ({ path, keys: decksUnderFolder(path).map((entry) => myDeckSelKey(entry.sel)) }));
  for (const sel of selections) {
    const result = await trashAndDelete(sel);
    if (!result.kept) { notKept += 1; continue; }
    if (result.quickNotes) { quickNotes += 1; continue; }
    if (result.refused) { refused += 1; continue; }
    doneKeys.add(myDeckSelKey(sel));
    if (result.trashId) trashIds.push(result.trashId);
    if (result.cloudError) cloudFailures += 1;
  }
  folderMembers
    .filter(({ keys }) => keys.every((key) => doneKeys.has(key)))
    .forEach(({ path }) => forgetFolderTree(path));

  clearMyDecksSelection();
  renderMyDecksList();
  const deleted = doneKeys.size;
  // A file whose copy or tombstone could not be written was LEFT IN PLACE —
  // saying "deleted" would report something that did not happen.
  if (notKept || refused) {
    const left = notKept + refused;
    const why = notKept ? "a copy couldn't be kept in Recently deleted (offline, or storage full)" : "storage is full";
    showToast(`${left} file${left === 1 ? " was" : "s were"} not deleted — ${why}.${deleted ? ` ${deleted} deleted.` : ""}`, "error");
  }
  if (quickNotes) showToast(QUICK_NOTES_DELETE_MESSAGE, "info");
  if (deleted) {
    // Says where it went, so Undo is not the only way back anyone knows of.
    const message = `Moved ${deleted === n && label ? label : `${deleted} file${deleted === 1 ? "" : "s"}`} to Recently deleted${cloudFailures ? " — the cloud copy goes on the next sync" : ""}`;
    showToast(message, "info", {
      action: trashIds.length ? { label: "Undo", onClick: () => { restoreTrashItems(trashIds); } } : null
    });
  } else if (!notKept && !refused && !quickNotes && folders.length) {
    showToast(`Deleted ${what}`, "info");
  }
  setStatus(deleted ? `Deleted ${deleted} file${deleted === 1 ? "" : "s"}.` : "Nothing was deleted.");
  return { deleted, notKept, refused, trashIds };
}

// Brings items back out of Recently deleted, as new files. Used by Undo and by
// the Recently deleted list.
export async function restoreTrashItems(trashIds) {
  let restored = 0;
  let failed = 0;
  let notesBack = null;
  // Undo on a toast after the same file was already restored from the list (or
  // deleted forever there) finds nothing to bring back — that is not a failure.
  const present = new Set((await listTrash()).map((item) => item.trashId));
  const ids = trashIds.filter((id) => present.has(id));
  if (!ids.length) { showToast("Already restored or deleted forever", "info"); return { restored, failed }; }
  for (const id of ids) {
    try {
      const back = await restoreFromTrash(id);
      if (back.quickNotes !== undefined) { notesBack = (notesBack || 0) + back.quickNotes; continue; }
      if (!restored) flashMyFilesItem({ localId: back.localId });
      restored += 1;
    } catch (error) {
      failed += 1;
      console.error("Could not restore a deleted file", error);
    }
  }
  renderMyDecksList();
  if (failed) showToast(`${failed} file${failed === 1 ? "" : "s"} could not be restored — still in Recently deleted`, "error");
  if (notesBack !== null) {
    showToast(notesBack
      ? `${notesBack} note${notesBack === 1 ? "" : "s"} put back on the Quick Notes board`
      : "Every note in that copy is already on the Quick Notes board");
  }
  if (restored) showToast(`Restored ${restored} file${restored === 1 ? "" : "s"}`);
  return { restored, failed };
}

// The bulk Delete. `folders` are the ticked folder paths (see
// selectedMyFolders): their files are already flattened into `selections`, and
// the paths are needed on top so the folder itself goes too instead of
// lingering as an empty shell. An empty folder is a valid delete on its own.
export function deleteSelectedMyDecks(selections, folders = []) {
  if (!selections.length && !folders.length) return;
  const what = describeSelection(selections.length, folders.length);
  const inCloud = selections.some((sel) => sel.deckId);
  const nested = folders.length && selections.length
    ? ` That includes every file inside the ticked folder${folders.length === 1 ? "" : "s"}, at every level.`
    : "";
  showConfirmModal(
    `Delete ${what} ${inCloud ? "from this device and the cloud" : "from this device"}?${nested}` +
    (selections.length ? " Files stay in My Files → ⋯ → Recently deleted for 30 days, where you can restore them." : ""),
    () => { deleteFilesToTrash(selections, { folders }); },
    { confirmLabel: selections.length > 1 || folders.length ? `Delete ${what}` : "Delete", danger: true }
  );
}

// Shared deck helpers used by both the table rows and the grid tiles, so the two
// presentations stay in lock-step. `kind` is "local" | "cloud".
export function deckSelOf(deck, kind) {
  return kind === "cloud"
    ? { localId: null, deckId: String(deck.id) }
    : { localId: deck.id, deckId: deck.deckId || null };
}

export function deckCardInfo(deck, kind) {
  const count = kind === "cloud"
    ? (Array.isArray(deck.cards) ? deck.cards[0]?.count : deck.cardCount)
    : deck.cardCount;
  const hasNotes = kind === "cloud" ? Boolean(String(deck.notes || "").trim()) : Boolean(deck.hasNotes);
  return { count: count ?? null, hasNotes };
}

// Loads a deck into the study view. Persists the outgoing deck first — the
// autosave debounce resets on every edit, so a pending timer can hold all
// edits/marks since the last pause; without this flush, switching decks before it
// fires would drop them.
export async function loadDeckEntry(deck, kind) {
  flushWorkingDeck();
  // Closed BEFORE the load in both branches. The cloud branch always did; the
  // local one — the common path — closed it only after `await
  // loadDeckFromLibrary`, which itself awaits an IndexedDB read and an
  // autosave flush. So pressing Load on a local deck left the panel sitting
  // there, unchanged, for the whole load: the press looked ignored right up
  // until the deck appeared. Nothing about the load needs the panel open, and
  // the failure path below re-reports through the same toast either way.
  closeMyDecksPanel();
  if (kind === "cloud") {
    loadWebDeck(deck.id);
  } else if (await loadDeckFromLibrary(deck.id)) {
    touchLocalDeckAccess(deck.id);
    showToast(`Opened "${deck.title || "Untitled file"}"`);
  }
}
