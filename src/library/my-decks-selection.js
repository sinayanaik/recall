// The My Decks list: which decks are selected, what they are called, and what
// category they are in.

import { updateMeta } from "../cards/card-status.js?v=__BUILD__";
import { isSignedIn, supabaseClient } from "../cloud/supabase-client.js?v=__BUILD__";
import { applyWebDeckCategory, fetchWebDeckPayload, normalizeWebDeckPayload, updateWebDeckTitle } from "../cloud/web-decks.js?v=__BUILD__";
import { el } from "../core/dom.js?v=__BUILD__";
import { state } from "../core/state.js?v=__BUILD__";
import { escapeHtml } from "../core/text.js?v=__BUILD__";
import { setKnownWebDeckCategories, webDeckCategories } from "./categories.js?v=__BUILD__";
import { decksUnderFolder } from "./folder-tree.js?v=__BUILD__";
import { normalizeDeckCategory } from "./folders.js?v=__BUILD__";
import { libraryDeckMatches } from "./library-search.js?v=__BUILD__";
import { readLocalDeckIndex, writeLocalDeckIndex } from "./local-library.js?v=__BUILD__";
import { renderMyDecksList } from "./my-decks-render.js?v=__BUILD__";
import { renameDeckInLibrary } from "./tombstones.js?v=__BUILD__";
import { readDeckSnapshot, withDeckLock, writeDeckSnapshot } from "../storage/deck-store.js?v=__BUILD__";
import { setStatus, showPromptModal, showToast } from "../ui/feedback.js?v=__BUILD__";

export function formatLocalDeckSavedDate(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const datePart = date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  const timePart = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return `${datePart}, ${timePart}`;
}

// A phone row can't spare 120px for "Jul 25, 2026, 10:11 PM". The compact form
// rides along on the cell as data-short and the ≤720px CSS swaps to it, so the
// full timestamp is still what's rendered (and read out) at every other width.
export function formatLocalDeckSavedDateShort(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const days = Math.floor((Date.now() - date.getTime()) / 86400000);
  if (days <= 0) return "today";
  if (days === 1) return "1d ago";
  if (days < 30) return `${days}d ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

export function myDecksEmptyRow(message) {
  return `<tr><td colspan="7" class="web-decks-empty">${escapeHtml(message)}</td></tr>`;
}

export async function localDeckPayload(localId) {
  try {
    const snapshot = await readDeckSnapshot(localId);
    if (!snapshot) return null;
    const meta = readLocalDeckIndex().find((m) => m.id === localId) || {};
    return normalizeWebDeckPayload({
      id: snapshot.deckId || localId,
      title: snapshot.deckTitle || meta.title || "Untitled",
      category: snapshot.deckCategory || meta.category,
      notes: snapshot.notes || "",
      // The deck-level bag — the quick_notes managed category set, plus the
      // pinned-from source anchors. myDeckPayload PREFERS this local path, so
      // dropping it here is what made every backup/export write `meta: {}` and
      // lose the names and colours each note's label resolves against.
      meta: snapshot.meta,
      current_card_index: snapshot.current || 0,
      created_at: meta.createdAt || null,
      updated_at: meta.updatedAt || null,
      last_accessed_at: meta.accessedAt || meta.updatedAt || null
    }, (snapshot.cards || []).map((card, index) => ({
      id: card.id,
      deck_id: snapshot.deckId || localId,
      question: card.question,
      answer: card.answer,
      position: index,
      status: card.status,
      // Quick-note subject label — same reason as `meta` above. Without it a
      // backup restores every note as Uncategorized, and an exported .sql
      // (whose UPDATE sets category = EXCLUDED.category) would clear the
      // labels outright if it were ever run against a live database.
      category: card.category || null,
      updated_at: card.updatedAt || null,
      noteAnchor: card.noteAnchor || null
    })));
  } catch (error) {
    console.warn("Could not read local deck snapshot", localId, error);
    return null;
  }
}

export async function myDeckPayload({ localId = null, deckId = null } = {}) {
  if (localId) {
    const payload = await localDeckPayload(localId);
    if (payload) return payload;
  }
  if (deckId && supabaseClient && isSignedIn && navigator.onLine) {
    return fetchWebDeckPayload(deckId);
  }
  throw new Error("File data unavailable — cloud-only files need a connection");
}

// The single source of truth for the title search, shared by the renderer
// (paintMyDecks) and by folder selection below. They MUST agree: the folder
// tree, its "N decks" label, and what checking that folder selects are all
// derived from this — if selection saw decks the render had filtered out, a
// folder Delete would destroy decks the user could neither see nor count.
export function myDecksSearchTerm() {
  return (state.myDecksSearch || "").trim().toLowerCase();
}

// Title words in any order, the folder path, typos — see library-search.js.
export function myDeckMatchesSearch(deck) {
  const search = myDecksSearchTerm();
  if (!search) return true;
  return libraryDeckMatches(deck, search) !== null;
}

// ── What is selected ─────────────────────────────────────────────────────
//
// Held here, not read back off the checkboxes. Every repaint rebuilds the rows
// — the cloud fetch landing a second after the panel opens, a sync, the search
// debounce — and a selection that lived only in the DOM was silently wiped by
// each of them, so ticking three files and pressing Delete could act on none,
// or (worse) the bulk bar could vanish under the pointer.
//
// Keys: a file is "d:" + myDeckSelKey(sel), a folder "f:" + its path. After a
// paint, anything no longer drawn is dropped (pruneMyDecksSelection) — you only
// ever act on what you can see.
const selectedFiles = new Map(); // key -> { localId, deckId }
const selectedFolders = new Set(); // paths

function selectedFileKey(sel) { return `d:${myDeckSelKey(sel)}`; }

export function myDecksHasSelection() { return selectedFiles.size + selectedFolders.size > 0; }

export function isFileSelected(sel) { return selectedFiles.has(selectedFileKey(sel)); }
export function isFolderSelected(path) { return selectedFolders.has(String(path)); }

export function setFileSelected(sel, on) {
  const key = selectedFileKey(sel);
  if (on) selectedFiles.set(key, { localId: sel.localId || null, deckId: sel.deckId || null });
  else selectedFiles.delete(key);
}

export function setFolderSelected(path, on) {
  if (on) selectedFolders.add(String(path));
  else selectedFolders.delete(String(path));
}

export function clearMyDecksSelection() {
  selectedFiles.clear();
  selectedFolders.clear();
  const host = el.myDecksBody;
  host?.querySelectorAll(".my-deck-row-checkbox:checked, .my-folder-row-checkbox:checked").forEach((cb) => { cb.checked = false; });
  host?.querySelectorAll(".is-selected").forEach((node) => node.classList.remove("is-selected"));
  updateMyDecksBulkBar();
}

// Ticks everything drawn right now — the files and folders on screen, never
// what a search or a collapsed folder is hiding.
export function selectAllShownMyDecks(on = true) {
  const host = el.myDecksBody;
  host?.querySelectorAll(".my-deck-row-checkbox, .my-folder-row-checkbox").forEach((cb) => {
    if (cb.closest("[hidden]")) return;
    cb.checked = on;
    applyCheckbox(cb);
  });
  updateMyDecksBulkBar();
}

// After a paint: tick the boxes of what is still selected and forget what is
// no longer drawn.
export function pruneMyDecksSelection() {
  const host = el.myDecksBody;
  const seenFiles = new Set();
  const seenFolders = new Set();
  host?.querySelectorAll(".my-deck-row-checkbox").forEach((cb) => {
    const key = selectedFileKey({ localId: cb.dataset.localId || null, deckId: cb.dataset.deckId || null });
    seenFiles.add(key);
    cb.checked = selectedFiles.has(key);
    markSelected(cb);
  });
  host?.querySelectorAll(".my-folder-row-checkbox").forEach((cb) => {
    seenFolders.add(cb.dataset.folderPath);
    cb.checked = selectedFolders.has(cb.dataset.folderPath);
    markSelected(cb);
  });
  [...selectedFiles.keys()].forEach((key) => { if (!seenFiles.has(key)) selectedFiles.delete(key); });
  [...selectedFolders].forEach((path) => { if (!seenFolders.has(path)) selectedFolders.delete(path); });
}

function markSelected(cb) {
  cb.closest(".my-deck-row, .deck-tile, .folder-tile, .deck-folder-row")?.classList.toggle("is-selected", cb.checked);
}

function applyCheckbox(cb) {
  if (cb.classList.contains("my-folder-row-checkbox")) setFolderSelected(cb.dataset.folderPath, cb.checked);
  else setFileSelected({ localId: cb.dataset.localId || null, deckId: cb.dataset.deckId || null }, cb.checked);
  markSelected(cb);
}

// Checking a folder is equivalent to checking every file inside it (recursively,
// via decksUnderFolder), so the bulk actions act on folders without knowing they
// exist. Deduped so a file both ticked itself AND covered by a ticked folder is
// not acted on twice.
export function selectedMyDecks() {
  const direct = [...selectedFiles.values()];
  const fromFolders = [...selectedFolders]
    // Search-filtered to match the folder row the user actually clicked: while a
    // search is active that row is built from — and counts — only the matching
    // files, so selecting it must not reach the ones hiding behind the filter.
    .flatMap((path) => decksUnderFolder(path).filter(myDeckMatchesSearch).map((entry) => entry.sel));
  const seen = new Set();
  const merged = [];
  [...direct, ...fromFolders].forEach((sel) => {
    const key = myDeckSelKey(sel);
    if (seen.has(key)) return;
    seen.add(key);
    merged.push(sel);
  });
  return merged;
}

// The ticked folders themselves. selectedMyDecks() flattens them away into
// files, which is all Export/Open/Move need — but Delete also has to remove the
// folder, so it needs the paths that selection came from.
export function selectedMyFolders() {
  return [...selectedFolders];
}

export function myDeckSelKey(sel) {
  return `${sel.localId || ""}\u0000${sel.deckId || ""}`;
}

export function describeSelection(fileCount, folderCount) {
  const bits = [];
  if (folderCount) bits.push(`${folderCount} folder${folderCount === 1 ? "" : "s"}`);
  if (fileCount || !folderCount) bits.push(`${fileCount} file${fileCount === 1 ? "" : "s"}`);
  return bits.join(" · ");
}

export function updateMyDecksBulkBar() {
  const host = el.myDecksBody;
  const shown = host?.querySelectorAll(".my-deck-row-checkbox, .my-folder-row-checkbox") || [];
  const anyTicked = selectedFiles.size + selectedFolders.size > 0;
  // Counts what a bulk action will actually touch — a ticked folder stands in
  // for the files inside it. Folders are named separately: an empty folder adds
  // no files but is still deletable.
  const fileCount = anyTicked ? selectedMyDecks().length : 0;
  if (el.myDecksSelectedCount) el.myDecksSelectedCount.textContent = describeSelection(fileCount, selectedFolders.size);
  if (el.myDecksBulkActions) el.myDecksBulkActions.hidden = !anyTicked;
  el.myDecksPanel?.classList.toggle("has-selection", anyTicked);
  // Open and Move need files; a lone empty folder can still be deleted.
  ["myDecksBulkLoadBtn", "myDecksBulkCategoryBtn", "myDecksBulkExportBtn"].forEach((id) => {
    const b = document.getElementById(id);
    if (b && !b.dataset.busy) b.disabled = fileCount === 0;
  });
  if (el.myDecksSelectAllCheckbox) {
    let ticked = 0;
    shown.forEach((cb) => { if (cb.checked) ticked += 1; });
    el.myDecksSelectAllCheckbox.checked = shown.length > 0 && ticked === shown.length;
    el.myDecksSelectAllCheckbox.indeterminate = ticked > 0 && ticked < shown.length;
  }
}

// The bare selection checkbox, shared by table rows (wrapped in a <td>) and grid
// tiles. Both keep the same `.my-deck-row-checkbox` class + data-* so bulk
// selection works identically regardless of how the file is drawn.
export function createDeckSelectControl({ localId = null, deckId = null, title = "" } = {}) {
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.className = "my-deck-row-checkbox web-deck-row-checkbox";
  if (localId) checkbox.dataset.localId = localId;
  if (deckId) checkbox.dataset.deckId = deckId;
  checkbox.checked = isFileSelected({ localId, deckId });
  checkbox.setAttribute("aria-label", `Select ${title || "Untitled file"}`);
  checkbox.addEventListener("click", (e) => e.stopPropagation());
  checkbox.addEventListener("change", () => { applyCheckbox(checkbox); updateMyDecksBulkBar(); });
  return checkbox;
}

export function createDeckSelectCell({ localId = null, deckId = null, title = "" } = {}) {
  const td = document.createElement("td");
  td.dataset.label = "Select";
  td.className = "web-deck-select-cell";
  td.appendChild(createDeckSelectControl({ localId, deckId, title }));
  return td;
}

// Folder counterpart to createDeckSelectControl — same class family (so
// select-all and the bulk bar see it) plus data-folder-path instead of a file
// id, which selectedMyDecks() expands via decksUnderFolder().
export function createFolderSelectControl(path, name = "") {
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.className = "my-folder-row-checkbox web-deck-row-checkbox";
  checkbox.dataset.folderPath = path;
  checkbox.checked = isFolderSelected(path);
  checkbox.setAttribute("aria-label", `Select folder ${name || path}`);
  // Stop click/dragstart from bubbling to the row/tile's own handlers (enter
  // folder, start a re-parent drag) — checking the box should only check it.
  checkbox.addEventListener("click", (e) => e.stopPropagation());
  checkbox.addEventListener("change", () => { applyCheckbox(checkbox); updateMyDecksBulkBar(); });
  return checkbox;
}

// Offline / not-yet-uploaded path: update the local library only. Bumping
// updatedAt counts as an edit, so the next reconcile pushes the new category.
export async function setLocalDeckCategory(localId, category) {
  const normalized = normalizeDeckCategory(category);
  return withDeckLock(localId, async () => {
    const index = readLocalDeckIndex();
    const entry = index.find((e) => e.id === localId);
    if (!entry) return;
    entry.category = normalized;
    entry.updatedAt = new Date().toISOString();
    writeLocalDeckIndex(index);
    const snapshot = await readDeckSnapshot(localId);
    if (snapshot) {
      snapshot.deckCategory = normalized;
      writeDeckSnapshot(localId, snapshot);
    }
  });
}

export async function setMyDeckCategory({ localId = null, deckId = null } = {}, category) {
  const normalized = normalizeDeckCategory(category);
  setKnownWebDeckCategories([...webDeckCategories, normalized]);
  if (deckId && supabaseClient && isSignedIn && navigator.onLine) {
    // Updates the cloud row and keeps the local mirror's meta/timestamp aligned.
    await applyWebDeckCategory(deckId, normalized);
  } else if (localId) {
    await setLocalDeckCategory(localId, normalized);
    if (state.localDeckId === localId) {
      state.deckCategory = normalized;
      updateMeta();
    }
  } else {
    throw new Error("Offline — a cloud-only file can't be categorized right now");
  }
  return normalized;
}

export function renameMyDeck({ localId = null, deckId = null } = {}, currentTitle = "") {
  const canCloud = Boolean(supabaseClient && isSignedIn && navigator.onLine);
  // A file that is only in the cloud has no copy here to rename: say so now,
  // rather than take a name, change nothing and report "Renamed".
  if (!localId && !canCloud) {
    showToast("Offline — a file that is only in the cloud can't be renamed right now", "error");
    return;
  }
  showPromptModal("Rename file", "", currentTitle || "Untitled", async (nextTitle) => {
    const title = nextTitle.trim();
    if (!title) {
      showToast("A file needs a name", "error");
      return;
    }
    if (title === String(currentTitle || "").trim()) return;
    try {
      if (localId) await renameDeckInLibrary(localId, title);
      if (deckId && canCloud && navigator.onLine) {
        try {
          await updateWebDeckTitle(deckId, title);
        } catch (error) {
          // With a copy here, the local rename (whose updatedAt was just
          // bumped) is pushed by the next sync anyway. Without one, nothing
          // was renamed, and that is what has to be said.
          if (!localId) throw error;
          console.warn("Cloud rename failed — the next sync will push it", error);
        }
      }
      if ((localId && state.localDeckId === localId) || (deckId && state.deckId && String(state.deckId) === String(deckId))) {
        state.deckTitle = title;
        state.sourceTitle = title;
        updateMeta();
      }
      renderMyDecksList();
      setStatus("File renamed.");
      showToast(`Renamed to "${title}"`);
    } catch (error) {
      console.error("Failed to rename file", error);
      setStatus("Failed to rename file.", "error");
      showToast("Couldn't rename the file — nothing was changed", "error");
    }
  }, { placeholder: "File name" });
}
