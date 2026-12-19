// The folder tree: sorting, drag-and-drop between folders, and the rows,
// tiles and breadcrumb it renders into.
//
// Moving a deck between folders is a category rewrite — there is no folder
// table — so a rename has to rewrite every descendant path too.

import { newDeckInFolder } from "../cards/new-deck.js?v=__BUILD__";
import { deckSyncStatus, fetchCloudDeckIndex } from "../cloud/deck-list.js?v=__BUILD__";
import { isSignedIn, supabaseClient } from "../cloud/supabase-client.js?v=__BUILD__";
import { backUpDecks } from "../backup/share-dialog.js?v=__BUILD__";
import { exportMyDeck } from "../export/decks.js?v=__BUILD__";
import { defaultDeckCategory } from "../core/constants.js?v=__BUILD__";
import { el } from "../core/dom.js?v=__BUILD__";
import { state } from "../core/state.js?v=__BUILD__";
import { buildFolderTree } from "./categories.js?v=__BUILD__";
import { appendMarkedTitle, buildCloudDeckRow, buildDeckLoadButton, buildLocalDeckRow, deleteDeckEntry } from "./deck-rows.js?v=__BUILD__";
import { openFolderAsDeck } from "./folder-deck.js?v=__BUILD__";
import { FOLDER_SEP, addKnownFolder, folderCreatedTime, folderSegments, forgetFolderTree, isCategoryUnder, normalizeDeckCategory, readExpandedFolders, readKnownFolders, rewriteCategoryPrefix, writeExpandedFolders, writeKnownFolders } from "./folders.js?v=__BUILD__";
import { listLocalDecks } from "./local-library.js?v=__BUILD__";
import { deckCardInfo, deckSelOf, loadDeckEntry } from "./my-decks-actions.js?v=__BUILD__";
import { mdIcon } from "./my-decks-icons.js?v=__BUILD__";
import { setMyDecksCwd } from "./my-decks-prefs.js?v=__BUILD__";
import { flashMyFilesItem, renderMyDecksList, repaintMyDecks } from "./my-decks-render.js?v=__BUILD__";
import { createDeckSelectControl, createFolderSelectControl, isFileSelected, pruneMyDecksSelection, renameMyDeck, setFileSelected, setMyDeckCategory, updateMyDecksBulkBar } from "./my-decks-selection.js?v=__BUILD__";
import { isDeckTombstoned } from "./tombstones.js?v=__BUILD__";
import { showConfirmModal, showPromptModal, showToast } from "../ui/feedback.js?v=__BUILD__";
import { chooseAction, chooseDeckCategory } from "../ui/pickers.js?v=__BUILD__";

// ── Folder tree: drag-and-drop state & operations ──────────────────────────
// The deck currently being dragged, or a folder being re-parented. Held at
// module scope because dragstart (on the row) and drop (on a folder) are
// separate events on different elements.
export let myDecksDrag = null;

// Snapshot of the decks in the last render, so folder rename/move/delete can
// iterate every affected deck (including cloud-only ones) without re-fetching.
export let myDecksRendered = { local: [], cloudOnly: [] };

// Setter: an imported binding is read-only, and the paint pass in
// library/my-decks-render.js is what fills this in.
export function setMyDecksRendered(value) {
  myDecksRendered = value;
}

// The WHOLE library, as last read: every file on this device and every file
// only in the cloud, with no folder filter and no search applied. Folder
// rename / move / delete act on this, never on what happens to be drawn —
// they used to use myDecksRendered, which is narrowed by Grid/Tree's folder
// filter and holds no cloud-only file until the cloud fetch lands, so renaming
// a folder in the first second after opening My Files (or while scoped to one
// of its subfolders) moved only some of its files and split it in two.
// `complete`: the cloud-only half is known (signed out counts — there is none).
export let myDecksLibrary = { local: [], cloudOnly: [], complete: false };

export function setMyDecksLibrary(value) {
  myDecksLibrary = value;
}

const canReachCloud = () => Boolean(supabaseClient && isSignedIn && navigator.onLine);

// Makes sure myDecksLibrary holds every cloud-only file before a folder
// operation runs. Throws, with a message fit for a toast, when it can't — and
// the operation then changes nothing.
export async function ensureLibraryComplete() {
  const local = listLocalDecks();
  if (!supabaseClient || !isSignedIn) {
    myDecksLibrary = { local, cloudOnly: [], complete: true };
    return myDecksLibrary;
  }
  if (myDecksLibrary.complete && navigator.onLine) {
    myDecksLibrary = { ...myDecksLibrary, local };
    return myDecksLibrary;
  }
  if (!navigator.onLine) {
    throw new Error("You're offline. Folder changes wait for a connection, so files that are only in the cloud move too.");
  }
  let cloudDecks;
  try {
    cloudDecks = await fetchCloudDeckIndex();
  } catch (error) {
    console.warn("Could not read the cloud file list before a folder change", error);
    throw new Error("Couldn't reach the cloud to see every file in this folder — nothing was changed.");
  }
  const localCloudIds = new Set(local.map((d) => String(d.deckId)).filter((id) => id && id !== "null"));
  const cloudOnly = cloudDecks.filter((deck) => !localCloudIds.has(String(deck.id)) && !isDeckTombstoned(deck.id));
  myDecksLibrary = { local, cloudOnly, complete: true };
  return myDecksLibrary;
}

// Every file (local + cloud-only, whole library) whose folder is `path` or
// nested under it — what a folder rename/move/delete must touch.
export function decksUnderFolderEverywhere(path) {
  return entriesUnder(myDecksLibrary, path);
}

// Is there a folder at `path` — one somebody made, or one a file is filed in?
export function folderExists(path) {
  const target = normalizeDeckCategory(path);
  if (target === defaultDeckCategory) return true;
  if (readKnownFolders().includes(target)) return true;
  const all = [...(myDecksLibrary.local || []), ...(myDecksLibrary.cloudOnly || []), ...(myDecksRendered.local || []), ...(myDecksRendered.cloudOnly || [])];
  return all.some((deck) => isCategoryUnder(deck.category, target));
}

// The last folder name a person typed is checked here, so rename, move and
// drop all refuse the same things.
function folderNameProblem(name) {
  const clean = String(name || "").replace(/\s+/g, " ").trim();
  if (!clean) return "A folder needs a name";
  if (clean.includes(FOLDER_SEP)) return `A folder name can't contain "${FOLDER_SEP}" — it would make a folder inside a folder`;
  return "";
}

// When the destination already exists the two folders would merge, and a
// merge can't be split apart again. Asked, never done silently.
async function confirmMergeIfExists(nextPath, verb) {
  if (!folderExists(nextPath)) return true;
  const choice = await chooseAction({
    title: "That folder already exists",
    message: `There is already a folder "${nextPath}". ${verb} into it would put the two folders' files together, and they can't be told apart afterwards.`,
    choices: [{ value: "merge", label: `Merge into "${nextPath}"`, detail: "Every file and subfolder ends up in the one folder." }]
  });
  return choice === "merge";
}

export function clearFolderDropHighlights() {
  el.myDecksListTable?.querySelectorAll(".drag-over").forEach((row) => row.classList.remove("drag-over"));
}

export function toggleFolderCollapsed(path) {
  const expanded = readExpandedFolders();
  const key = normalizeDeckCategory(path);
  if (expanded.has(key)) expanded.delete(key);
  else expanded.add(key);
  writeExpandedFolders(expanded);
  repaintMyDecks();
}

// Expands (or collapses) every folder currently in the tree at once.
export function setAllFoldersExpanded(expand) {
  if (!expand) { writeExpandedFolders(new Set()); repaintMyDecks(); return; }
  const paths = new Set();
  const walk = (node) => node.children.forEach((child) => { paths.add(child.path); walk(child); });
  const entries = [
    ...(myDecksRendered.local || []).map((deck) => ({ deck, kind: "local" })),
    ...(myDecksRendered.cloudOnly || []).map((deck) => ({ deck, kind: "cloud" })),
  ];
  walk(buildFolderTree(entries, readKnownFolders()));
  writeExpandedFolders(paths);
  repaintMyDecks();
}

// True when every folder in the current tree is already expanded (drives the
// Expand-all / Collapse-all toggle label).
export function allFoldersExpanded() {
  const expanded = readExpandedFolders();
  const entries = [
    ...(myDecksRendered.local || []).map((deck) => ({ deck, kind: "local" })),
    ...(myDecksRendered.cloudOnly || []).map((deck) => ({ deck, kind: "cloud" })),
  ];
  let total = 0, open = 0;
  const walk = (node) => node.children.forEach((child) => { total += 1; if (expanded.has(child.path)) open += 1; walk(child); });
  walk(buildFolderTree(entries, readKnownFolders()));
  return total > 0 && open === total;
}

export function folderTotalDeckCount(node) {
  let count = node.decks.length;
  node.children.forEach((child) => { count += folderTotalDeckCount(child); });
  return count;
}

// Most-recent "opened" time for one deck entry, local or cloud, as epoch ms
// (0 if never recorded) — the shared key everything in the My Decks
// navigation sorts by, so recently-used decks and folders surface first.
export function deckAccessTime(entry) {
  const deck = entry.deck;
  const raw = entry.kind === "local"
    ? (deck.accessedAt || deck.updatedAt)
    : (deck.last_accessed_at || deck.updated_at);
  const t = Date.parse(raw || "");
  return Number.isFinite(t) ? t : 0;
}

// A folder's own recency is the most recent access time among any deck it
// (or any of its descendants) contains — so a folder you touched five
// minutes ago outranks one you haven't opened in months, same as a deck would.
export function folderMostRecentAccess(node) {
  let max = 0;
  node.decks.forEach((entry) => { max = Math.max(max, deckAccessTime(entry)); });
  node.children.forEach((child) => { max = Math.max(max, folderMostRecentAccess(child)); });
  return max;
}

// Sort key builders for My Decks — each returns a comparable value for one
// entry ({ deck, kind }). deckAccessTime() above is the "recent" key; these
// cover the rest of MYDECKS_SORT_OPTIONS.
export function deckUpdatedTime(entry) {
  const deck = entry.deck;
  const raw = entry.kind === "local" ? deck.updatedAt : deck.updated_at;
  const t = Date.parse(raw || "");
  return Number.isFinite(t) ? t : 0;
}

// Local decks only started recording createdAt once this sort existed — a
// deck saved before that falls back to updatedAt, the closest thing on hand.
export function deckCreatedTime(entry) {
  const deck = entry.deck;
  const raw = entry.kind === "local" ? (deck.createdAt || deck.updatedAt) : (deck.created_at || deck.updated_at);
  const t = Date.parse(raw || "");
  return Number.isFinite(t) ? t : 0;
}

export function deckSizeValue(entry) {
  return deckCardInfo(entry.deck, entry.kind).count ?? 0;
}

export function deckTitleValue(entry) {
  return (entry.deck.title || "Untitled file").toLowerCase();
}

export function myDecksSortComparator(sort) {
  switch (sort) {
    case "title-asc": return (a, b) => deckTitleValue(a).localeCompare(deckTitleValue(b));
    case "title-desc": return (a, b) => deckTitleValue(b).localeCompare(deckTitleValue(a));
    case "updated-desc": return (a, b) => deckUpdatedTime(b) - deckUpdatedTime(a);
    case "created-desc": return (a, b) => deckCreatedTime(b) - deckCreatedTime(a);
    case "size-desc": return (a, b) => deckSizeValue(b) - deckSizeValue(a);
    default: return (a, b) => deckAccessTime(b) - deckAccessTime(a);
  }
}

// The newest file made in a folder, at any depth.
function folderNewestCreated(node) {
  let max = 0;
  node.decks.forEach((entry) => { max = Math.max(max, deckCreatedTime(entry)); });
  node.children.forEach((child) => { max = Math.max(max, folderNewestCreated(child)); });
  return max;
}

export function sortedFolderChildren(node) {
  const children = Array.from(node.children.values());
  const sort = state.myDecksSort;
  const byName = (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  if (sort === "title-asc" || sort === "title-desc") {
    children.sort((a, b) => byName(a, b) * (sort === "title-desc" ? -1 : 1));
  } else if (sort === "size-desc") {
    children.sort((a, b) => folderTotalDeckCount(b) - folderTotalDeckCount(a) || byName(a, b));
  } else {
    // The recency sorts count the folder's own birth as well as what its
    // files did: a folder made a minute ago is recent even while it is empty.
    // Ranked by its files alone it scored 0 and sank to the bottom — the folder
    // you just made was the one you had to scroll to find.
    const key = sort === "created-desc"
      ? (child) => Math.max(folderCreatedTime(child.path), folderNewestCreated(child))
      : (child) => Math.max(folderCreatedTime(child.path), folderMostRecentAccess(child));
    const keys = new Map(children.map((child) => [child, key(child)]));
    children.sort((a, b) => keys.get(b) - keys.get(a) || byName(a, b));
  }
  return children;
}

// Every visible deck (local + cloud-only) whose category is `path` or nested
// under it, as { sel, category } — the unit folder rename/move/delete act on.
export function decksUnderFolder(path) {
  return entriesUnder(myDecksRendered, path);
}

function entriesUnder(set, path) {
  const out = [];
  (set.local || []).forEach((deck) => {
    if (isCategoryUnder(deck.category, path)) {
      out.push({ sel: { localId: deck.id, deckId: deck.deckId || null }, category: normalizeDeckCategory(deck.category), title: deck.title || "" });
    }
  });
  (set.cloudOnly || []).forEach((deck) => {
    if (isCategoryUnder(deck.category, path)) {
      out.push({ sel: { localId: null, deckId: String(deck.id) }, category: normalizeDeckCategory(deck.category), title: deck.title || "" });
    }
  });
  return out;
}

// Re-paths every deck under `fromPath` (and the known-folder + collapsed
// registries) so the `fromPath` prefix becomes `toPath`. Used by folder
// rename, move (re-parent), and delete-into-parent.
export async function rewriteFolderPaths(fromPath, toPath) {
  // The whole library, not the paint — see myDecksLibrary. Throws (and changes
  // nothing) when the cloud's half of it can't be read.
  await ensureLibraryComplete();
  const affected = decksUnderFolderEverywhere(fromPath);
  // Checked before anything moves: a file only in the cloud can only be moved
  // in the cloud, and half a folder moved is worse than none.
  if (affected.some((item) => !item.sel.localId) && !canReachCloud()) {
    throw new Error("You're offline, and some of this folder's files are only in the cloud — nothing was changed.");
  }
  // Per-file, not all-or-nothing: one file whose cloud row is gone (or belongs
  // to another account) must not abort the rest part-way. The ones that can't
  // move keep their old folder and are named.
  const stuck = [];
  for (const item of affected) {
    try {
      await setMyDeckCategory(item.sel, rewriteCategoryPrefix(item.category, fromPath, toPath));
    } catch (error) {
      console.warn(`Could not re-path file "${item.title}"`, error);
      stuck.push(item.title || "Untitled");
    }
  }
  if (stuck.length) {
    showToast(
      `${stuck.length} file${stuck.length === 1 ? "" : "s"} couldn't be moved and stayed in "${normalizeDeckCategory(fromPath)}": ${stuck.slice(0, 2).join(", ")}` +
      `${stuck.length > 2 ? ` and ${stuck.length - 2} more` : ""}`,
      "error"
    );
  }
  // The registries follow. When something stayed behind, the old folder is
  // still real (it holds those files), so both names are kept rather than the
  // old one forgotten.
  const known = readKnownFolders();
  const movedKnown = known.map((p) => rewriteCategoryPrefix(p, fromPath, toPath));
  writeKnownFolders(stuck.length ? [...known, ...movedKnown] : movedKnown);
  const nextExpanded = new Set();
  readExpandedFolders().forEach((p) => {
    if (stuck.length) nextExpanded.add(p);
    nextExpanded.add(rewriteCategoryPrefix(p, fromPath, toPath));
  });
  writeExpandedFolders(nextExpanded);
  // Keep the Folder-view cwd pointing at the renamed/moved folder if we were in it.
  if (!stuck.length && state.myDecksCwd && isCategoryUnder(state.myDecksCwd, fromPath)) {
    setMyDecksCwd(rewriteCategoryPrefix(state.myDecksCwd, fromPath, toPath));
  }
  return affected.length - stuck.length;
}

export function createFolder(parentPath = "") {
  showPromptModal("New folder", parentPath ? `Inside "${parentPath}"` : "", "", (rawName) => {
    // Empty field, "New folder" placeholder — falls back to that indicative name
    // if left blank, so there's nothing to clear before typing.
    const name = String(rawName || "").trim() || "New folder";
    const problem = folderNameProblem(name);
    if (problem) { showToast(problem, "error"); return; }
    const path = normalizeDeckCategory(parentPath ? `${parentPath}${FOLDER_SEP}${name}` : name);
    if (path === defaultDeckCategory) { showToast("That name is the top level — choose another", "error"); return; }
    if (folderExists(path)) {
      showToast(`"${path}" already exists — opened it`, "info");
      setMyDecksCwdAndRender(path);
      return;
    }
    addKnownFolder(path);
    if (parentPath) { const ex = readExpandedFolders(); ex.add(normalizeDeckCategory(parentPath)); writeExpandedFolders(ex); }
    // Made from a folder's ⋯ somewhere else? Go to where it was made, so it is
    // on screen — Grid and Folder view draw the location's subfolders only.
    // (Tree draws every folder; the parent was just opened above.)
    const parent = parentPath ? normalizeDeckCategory(parentPath) : "";
    if (state.myDecksView !== "tree" && parent !== (state.myDecksCwd || "")) setMyDecksCwd(parent);
    flashMyFilesItem({ folder: path });
    showToast(`Folder "${path}" created`);
    renderMyDecksList();
  }, { placeholder: "New folder" });
}

export function renameFolder(path) {
  const segments = folderSegments(path);
  const parent = segments.slice(0, -1).join(FOLDER_SEP);
  showPromptModal("Rename folder", "", segments[segments.length - 1] || "", async (name) => {
    const problem = folderNameProblem(name);
    if (problem) { showToast(problem, "error"); return; }
    const nextPath = normalizeDeckCategory(parent ? `${parent}${FOLDER_SEP}${name}` : name);
    if (nextPath === defaultDeckCategory) { showToast("That name is the top level — choose another", "error"); return; }
    if (nextPath === normalizeDeckCategory(path)) return;
    if (!(await confirmMergeIfExists(nextPath, "Renaming it"))) return;
    try {
      await rewriteFolderPaths(path, nextPath);
      showToast(`Renamed to "${nextPath}"`);
      renderMyDecksList();
    } catch (error) {
      console.error("Folder rename failed", error);
      showToast(error?.message || "Couldn't rename the folder — nothing was changed", "error");
    }
  }, { placeholder: "Folder name" });
}

// Re-parents `fromPath` under `newParentPath` (root when ""), keeping its own
// last segment. Refuses to drop a folder into itself or its own descendant.
export async function moveFolder(fromPath, newParentPath) {
  const from = normalizeDeckCategory(fromPath);
  const leaf = folderSegments(from).slice(-1)[0] || "";
  const nextPath = normalizeDeckCategory(newParentPath ? `${newParentPath}${FOLDER_SEP}${leaf}` : leaf);
  if (nextPath === from) return 0;
  if (isCategoryUnder(nextPath, from)) return 0; // would nest a folder inside itself
  return rewriteFolderPaths(from, nextPath);
}

function movedFolderPath(fromPath, newParentPath) {
  const leaf = folderSegments(fromPath).slice(-1)[0] || "";
  return normalizeDeckCategory(newParentPath ? `${newParentPath}${FOLDER_SEP}${leaf}` : leaf);
}

// "Delete" on a folder has two honest meanings, and they used to be split
// between two buttons: the folder's own menu moved its files up and kept them,
// while ticking the folder and pressing the bulk Delete deleted every file in
// it. Now the question is asked, by name, wherever the folder is deleted from.
export async function deleteFolder(path) {
  const segments = folderSegments(path);
  const leaf = segments[segments.length - 1] || path;
  const parent = segments.slice(0, -1).join(FOLDER_SEP);
  const parentName = parent || "the top level";
  try {
    await ensureLibraryComplete();
  } catch (error) {
    showToast(error.message, "error");
    return;
  }
  const entries = decksUnderFolderEverywhere(path);
  const total = entries.length;
  if (!total) {
    showConfirmModal(`Delete the empty folder "${leaf}"?`, () => {
      forgetFolderTree(path);
      showToast(`Folder "${leaf}" deleted`);
      renderMyDecksList();
    }, { confirmLabel: "Delete folder", danger: true });
    return;
  }
  const files = total === 1 ? "1 file" : `${total} files`;
  const choice = await chooseAction({
    title: `Delete folder "${leaf}"?`,
    message: `It holds ${files}, counting its subfolders.`,
    choices: [
      { value: "keep", label: `Remove the folder, keep the ${files}`, detail: `Its files and subfolders move up into ${parentName}. Nothing is deleted.` },
      { value: "delete", label: `Delete the folder and its ${files}`, detail: "They go to My Files → ⋯ → Recently deleted for 30 days, where you can restore them.", danger: true }
    ]
  });
  if (choice === "keep") {
    try {
      await rewriteFolderPaths(path, parent);
      showToast(`Folder "${leaf}" removed — its files are in ${parentName}`);
      renderMyDecksList();
    } catch (error) {
      console.error("Folder delete failed", error);
      showToast(error?.message || "Couldn't remove the folder — nothing was changed", "error");
    }
  } else if (choice === "delete") {
    const { deleteFilesToTrash } = await import("./my-decks-actions.js?v=__BUILD__");
    await deleteFilesToTrash(entries.map((entry) => entry.sel), { label: `folder "${leaf}" and its ${files}`, folders: [path] });
  }
}

// Resolves a completed drop onto `folderPath` ("" = root/Uncategorized).
export async function handleDropOnFolder(folderPath) {
  const drag = myDecksDrag;
  myDecksDrag = null;
  clearFolderDropHighlights();
  if (!drag) return;
  try {
    if (drag.type === "deck") {
      if (normalizeDeckCategory(drag.category) === normalizeDeckCategory(folderPath)) return;
      await setMyDeckCategory(drag.sel, folderPath);
      showToast(normalizeDeckCategory(folderPath) === defaultDeckCategory ? "Moved to the top level" : `Moved to "${normalizeDeckCategory(folderPath)}"`);
      renderMyDecksList();
    } else if (drag.type === "folder") {
      if (folderPath === drag.path || isCategoryUnder(folderPath, drag.path)) return;
      const nextPath = movedFolderPath(drag.path, folderPath);
      if (nextPath === normalizeDeckCategory(drag.path)) return;
      if (!(await confirmMergeIfExists(nextPath, "Moving it"))) return;
      await moveFolder(drag.path, folderPath);
      showToast("Folder moved");
      renderMyDecksList();
    }
  } catch (error) {
    console.error("Drop failed", error);
    showToast(error?.message || "Couldn't move — offline?", "error");
  }
}

// Wires an element as a drop target for `folderPath`; rejects illegal folder
// drops (onto self/descendant) so the cursor shows "no-drop".
export function attachFolderDropTarget(row, folderPath) {
  row.addEventListener("dragover", (e) => {
    if (!myDecksDrag) return;
    if (myDecksDrag.type === "folder" && (folderPath === myDecksDrag.path || isCategoryUnder(folderPath, myDecksDrag.path))) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    row.classList.add("drag-over");
  });
  row.addEventListener("dragleave", () => row.classList.remove("drag-over"));
  row.addEventListener("drop", (e) => { e.preventDefault(); handleDropOnFolder(folderPath); });
}

// One collapsible folder header row (spans all columns).
export function buildFolderRow(node, depth, isCollapsed) {
  const tr = document.createElement("tr");
  tr.className = "deck-folder-row";
  tr.dataset.folderPath = node.path;
  tr.style.setProperty("--folder-depth", String(depth));
  tr.draggable = true;

  const td = document.createElement("td");
  td.colSpan = 7;
  const wrap = document.createElement("div");
  wrap.className = "deck-folder-wrap";
  wrap.appendChild(createFolderSelectControl(node.path, node.name));

  const twisty = document.createElement("button");
  twisty.type = "button";
  twisty.className = "deck-folder-twisty";
  twisty.setAttribute("aria-label", isCollapsed ? "Expand folder" : "Collapse folder");
  // One chevron for both states — CSS rotates it 90° when open, so the change
  // reads as a movement rather than as two unrelated glyphs swapping places.
  twisty.setAttribute("aria-expanded", String(!isCollapsed));
  twisty.innerHTML = mdIcon("chevron");
  twisty.addEventListener("click", () => toggleFolderCollapsed(node.path));

  const label = document.createElement("button");
  label.type = "button";
  label.className = "deck-folder-label";
  label.innerHTML = `<span class="deck-folder-icon">${mdIcon("folderFilled")}</span><span class="deck-folder-name"></span>`;
  label.querySelector(".deck-folder-name").textContent = node.name;
  // The name goes there — it becomes the location, the place ＋ New puts
  // things and Grid and Folder view open on — and opens it. The chevron beside
  // it is the fold; pressing the name of where you already are folds it too.
  label.title = `Go to ${node.name}`;
  label.addEventListener("click", () => {
    if ((state.myDecksCwd || "") === node.path) toggleFolderCollapsed(node.path);
    else setMyDecksCwdAndRender(node.path);
  });

  const total = folderTotalDeckCount(node);
  const count = document.createElement("span");
  count.className = "deck-folder-count";
  // data-count is the bare number; the phone layout swaps to it, because
  // "12 decks" costs a third of the room the folder's own name needs.
  count.dataset.count = String(total);
  count.textContent = total === 1 ? "1 file" : `${total} files`;

  // Shared with the Folder-view nav rows, so a folder offers the same four
  // actions wherever it appears. (Tree rows used to build their own three-button
  // cluster and were missing "New deck in this folder" entirely.)
  const actions = buildFolderActionCluster(node.path);

  wrap.append(twisty, label, count, actions);
  td.append(wrap);
  tr.append(td);

  attachFolderDropTarget(tr, node.path);
  tr.addEventListener("dragstart", (e) => {
    if (e.target.closest(".deck-folder-action, .deck-folder-twisty, input")) { e.preventDefault(); return; }
    myDecksDrag = { type: "folder", path: node.path };
    tr.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", node.path); } catch (_) {}
  });
  tr.addEventListener("dragend", () => { tr.classList.remove("dragging"); myDecksDrag = null; clearFolderDropHighlights(); });
  return tr;
}

// The always-present root drop target — drag a deck or folder here to lift it
// out of any folder (back to Uncategorized / top level).
export function buildRootDropRow() {
  const tr = document.createElement("tr");
  tr.className = "deck-folder-row deck-root-row";
  const td = document.createElement("td");
  td.colSpan = 7;
  td.innerHTML = `<div class="deck-folder-wrap"><span class="deck-folder-icon">${mdIcon("home")}</span><span class="deck-folder-name">All files</span><span class="deck-root-hint">drop here to remove from a folder</span></div>`;
  tr.append(td);
  attachFolderDropTarget(tr, "");
  return tr;
}

// Makes any deck element (table row or grid tile) a drag source for filing into a
// folder. Dragging is suppressed when it starts on an interactive control so the
// checkbox, buttons, and inline category editor stay usable.
export function makeDeckDraggable(el, sel, deck) {
  el.dataset.folder = normalizeDeckCategory(deck.category);
  el.draggable = true;
  el.addEventListener("dragstart", (e) => {
    if (e.target.closest("input, select, textarea, button, a, .web-deck-category-editor")) { e.preventDefault(); return; }
    myDecksDrag = { type: "deck", sel, category: normalizeDeckCategory(deck.category), title: deck.title || "" };
    el.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", deck.title || "deck"); } catch (_) {}
  });
  el.addEventListener("dragend", () => { el.classList.remove("dragging"); myDecksDrag = null; clearFolderDropHighlights(); });
}

// Table-row variant: adds the tree indent (the row class comes from the row
// builders), then shared drag behaviour.
export function decorateDeckRow(tr, sel, deck, indentLevel) {
  tr.style.setProperty("--folder-depth", String(indentLevel));
  makeDeckDraggable(tr, sel, deck);
}

export function renderFolderDecks(tbody, node, depth, ctx) {
  node.decks.forEach((entry) => {
    const tr = entry.kind === "local"
      ? buildLocalDeckRow(entry.deck, ctx.cloudById, ctx.categories)
      : buildCloudDeckRow(entry.deck, ctx.categories);
    const sel = entry.kind === "local"
      ? { localId: entry.deck.id, deckId: entry.deck.deckId || null }
      : { localId: null, deckId: String(entry.deck.id) };
    decorateDeckRow(tr, sel, entry.deck, depth);
    tbody.appendChild(tr);
  });
}

export function renderFolderChildren(tbody, node, depth, ctx) {
  sortedFolderChildren(node).forEach((child) => {
    const isCollapsed = !ctx.expanded.has(child.path);
    tbody.appendChild(buildFolderRow(child, depth, isCollapsed));
    if (!isCollapsed) {
      renderFolderChildren(tbody, child, depth + 1, ctx);
      renderFolderDecks(tbody, child, depth + 1, ctx);
    }
  });
}

// The unified library view rendered as a nested folder tree: folders (from deck
// category paths plus any empty "known" folders) with their decks nested
// beneath, and Uncategorized decks loose at the root. `cloudById` (a Map, or
// null before/without a cloud fetch) drives the per-deck Sync column.
// ── Moving the location ─────────────────────────────────────────────────────
//
// The one way to go somewhere in My Files, in any view. Every view has an
// "inside a folder" now (the location bar), so going to a folder keeps the view
// you are in. Opening a folder from search results is a request to see the
// folder, so it ends the search — otherwise the repaint would just draw the
// same results again and the click would look dead.
export function setMyDecksCwdAndRender(path) {
  if (String(state.myDecksSearch || "").trim()) {
    state.myDecksSearch = "";
    if (el.myDecksSearch) el.myDecksSearch.value = "";
  }
  setMyDecksCwd(path);
  revealLocationInTree();
  repaintMyDecks();
}

// "Show" on a toast after a move or a restore: go to the folder it is in now
// and point at it there.
export function goToAndShow(folderPath, target) {
  const path = normalizeDeckCategory(folderPath) === defaultDeckCategory ? "" : normalizeDeckCategory(folderPath);
  flashMyFilesItem(target);
  setMyDecksCwdAndRender(path);
}

// Tree view: open every folder on the way to the location, and the location
// itself, so the row the location bar names is on screen. Written to the
// expanded set (not forced at paint), so folding one again afterwards sticks.
export function revealLocationInTree() {
  const segs = folderSegments(state.myDecksCwd || "");
  if (!segs.length) return;
  const expanded = readExpandedFolders();
  let acc = "";
  let changed = false;
  segs.forEach((seg) => {
    acc = acc ? acc + FOLDER_SEP + seg : seg;
    const key = normalizeDeckCategory(acc);
    if (!expanded.has(key)) { expanded.add(key); changed = true; }
  });
  if (changed) writeExpandedFolders(expanded);
}

// Walks the built tree to the node for `path` (root when ""), or null if the path
// no longer exists (e.g. the folder was just deleted out from under the cwd).
export function findTreeNode(tree, path) {
  if (!path) return tree;
  let node = tree;
  for (const seg of folderSegments(path)) {
    node = node.children.get(seg);
    if (!node) return null;
  }
  return node;
}

// The location bar: where you are, in every view. "↑" goes up a level; each
// crumb goes straight there and takes a dropped file or folder. Deep paths
// fold their middle levels into "…" (one press shows them all), so the folder
// you are in is never the part that scrolls out of sight. While searching it
// says the search covers every folder, with the way back to where you were.
let breadcrumbExpanded = false;
let breadcrumbExpandedFor = null;

export function renderMyDecksBreadcrumb({ searching = false } = {}) {
  const nav = el.myDecksBreadcrumb;
  if (!nav) return;
  nav.innerHTML = "";
  const cwd = state.myDecksCwd || "";
  const segs = folderSegments(cwd);
  if (breadcrumbExpandedFor !== cwd) { breadcrumbExpanded = false; breadcrumbExpandedFor = cwd; }

  if (searching) {
    const note = document.createElement("span");
    note.className = "breadcrumb-search-note";
    note.textContent = "Searching all folders";
    const back = document.createElement("button");
    back.type = "button";
    back.className = "breadcrumb-crumb breadcrumb-back";
    back.innerHTML = mdIcon(cwd ? "folder" : "home");
    back.append(cwd ? `Back to ${segs[segs.length - 1]}` : "Back to All files");
    back.title = "Clear the search";
    back.addEventListener("click", () => setMyDecksCwdAndRender(cwd));
    nav.append(note, back);
    return;
  }

  const up = document.createElement("button");
  up.type = "button";
  up.className = "breadcrumb-up";
  up.innerHTML = mdIcon("chevron");
  up.disabled = !cwd;
  up.title = cwd ? "Up one level" : "This is the top level";
  up.setAttribute("aria-label", "Up one level");
  up.addEventListener("click", () => { if (cwd) setMyDecksCwdAndRender(segs.slice(0, -1).join(FOLDER_SEP)); });
  // ↑ stays put; only the trail of crumbs scrolls sideways, so a deep path on
  // a phone cannot push the way up off the screen.
  const trail = document.createElement("span");
  trail.className = "breadcrumb-trail";
  nav.append(up, trail);

  const mk = (label, path, isCurrent, icon) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "breadcrumb-crumb";
    if (icon) b.innerHTML = mdIcon(icon);
    b.append(label);
    if (isCurrent) b.setAttribute("aria-current", "location");
    b.title = isCurrent ? "You are here" : `Go to ${path || "All files"}`;
    b.addEventListener("click", () => setMyDecksCwdAndRender(path));
    attachFolderDropTarget(b, path); // drop a file or folder on a crumb to move it here
    return b;
  };
  const sep = () => {
    const span = document.createElement("span");
    span.className = "breadcrumb-sep";
    span.textContent = "›";
    span.setAttribute("aria-hidden", "true");
    return span;
  };
  trail.appendChild(mk("All files", "", cwd === "", "home"));
  // All files › first › … › parent › here, past three levels deep.
  const fold = segs.length > 3 && !breadcrumbExpanded;
  let acc = "";
  segs.forEach((seg, i) => {
    acc = acc ? acc + FOLDER_SEP + seg : seg;
    if (fold && i > 0 && i < segs.length - 2) {
      if (i === 1) {
        trail.appendChild(sep());
        const more = document.createElement("button");
        more.type = "button";
        more.className = "breadcrumb-crumb breadcrumb-more";
        more.textContent = "…";
        const hidden = segs.slice(1, segs.length - 2);
        more.title = `Show ${hidden.join(" › ")}`;
        more.setAttribute("aria-label", `Show the ${hidden.length} folder${hidden.length === 1 ? "" : "s"} in between`);
        more.addEventListener("click", () => { breadcrumbExpanded = true; renderMyDecksBreadcrumb(); });
        trail.appendChild(more);
      }
      return;
    }
    trail.appendChild(sep());
    trail.appendChild(mk(seg, acc, i === segs.length - 1));
  });
  // The deepest crumb in view, whatever the width.
  trail.scrollLeft = trail.scrollWidth;
}

// ── Folder + deck cluster builders (shared by tiles and folder-nav rows) ────

// Everything you can do to a folder, in one place, so the row and the tile
// cannot offer different sets of actions. Named actions rather than a row of
// six unlabelled icons: "what does the pencil do to a folder" is a question
// nobody should have to answer by hovering.
export function folderActions(path) {
  return [
    ["Open", () => setMyDecksCwdAndRender(path)],
    ["Read all as one document", () => openFolderAsDeck(path)],
    ["New file here", () => newDeckInFolder(path)],
    ["New folder inside", () => createFolder(path)],
    ["Rename…", () => renameFolder(path)],
    ["Move to…", () => moveFolderViaMenu(path)],
    ["Back up this folder…", () => backUpFolder(path)],
    ["Save web pictures into these files", () => keepFolderWebPictures(path)],
    ["Delete folder…", () => deleteFolder(path), "danger"],
  ];
}

// The folder and everything under it, as one .recall file with its offline
// viewer — src/backup/share-dialog.js. Loaded when asked for, like the rest of
// the backup code.
async function backUpFolder(path) {
  const entries = decksUnderFolder(path);
  if (!entries.length) { showToast("This folder has no files to back up", "info"); return; }
  const { backUpDecks } = await import("../backup/share-dialog.js?v=__BUILD__");
  const name = folderSegments(path).pop() || path;
  backUpDecks(entries.map((entry) => entry.sel), entries.map((entry) => entry.title), { scope: "folder", folder: name });
}

async function keepFolderWebPictures(path) {
  const entries = decksUnderFolder(path);
  if (!entries.length) { showToast("This folder has no files", "info"); return; }
  const { keepWebImagesWithFeedback } = await import("../images/keep-web-images.js?v=__BUILD__");
  keepWebImagesWithFeedback(entries.map((entry) => entry.sel));
}

// The same ⋯ control the deck tiles use, for a folder. Deliberately the same
// CSS class as theirs (.deck-tile-overflow*) so closeAllDeckTileMenus, the
// click-outside dismissal and the OVERLAY_LAYERS entry all keep working without
// learning about a second kind of menu.
export function buildFolderOverflowMenu(path, name) {
  const overflow = document.createElement("div");
  overflow.className = "deck-tile-overflow";

  const ovBtn = document.createElement("button");
  ovBtn.type = "button";
  ovBtn.className = "deck-tile-overflow-btn";
  ovBtn.setAttribute("aria-haspopup", "true");
  ovBtn.setAttribute("aria-expanded", "false");
  ovBtn.title = "Folder actions";
  ovBtn.setAttribute("aria-label", `Actions for folder ${name || path}`);
  ovBtn.innerHTML = mdIcon("more");

  const menu = document.createElement("div");
  menu.className = "deck-tile-overflow-menu";
  menu.hidden = true;
  folderActions(path).forEach(([label, handler, tone]) => {
    const item = document.createElement("button");
    item.type = "button";
    item.textContent = label;
    if (tone === "danger") item.classList.add("is-danger");
    item.addEventListener("click", (e) => {
      e.stopPropagation();
      menu.hidden = true;
      ovBtn.setAttribute("aria-expanded", "false");
      handler();
    });
    menu.appendChild(item);
  });

  ovBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const willOpen = menu.hidden;
    closeAllDeckTileMenus(menu);
    menu.hidden = !willOpen;
    ovBtn.setAttribute("aria-expanded", String(willOpen));
    if (willOpen) positionOverflowMenu(ovBtn, menu);
  });

  overflow.append(ovBtn, menu);
  return overflow;
}

// Promote an overflow menu to viewport-fixed coordinates computed from its
// button. The grid/table it lives in scrolls, and near the bottom of a long
// list the menu would otherwise be clipped by that scroll container.
export function positionOverflowMenu(button, menu) {
  const r = button.getBoundingClientRect();
  menu.style.position = "fixed";
  // The default CSS anchors with `right: 0`, which would stretch the box once
  // `left` is also set explicitly below.
  menu.style.right = "auto";
  menu.style.left = "0px";
  menu.style.top = "0px";
  menu.style.maxHeight = `${Math.max(160, window.innerHeight - 16)}px`;
  const menuW = menu.offsetWidth;
  const menuH = menu.offsetHeight;
  menu.style.left = `${Math.max(4, Math.min(r.right - menuW, window.innerWidth - menuW - 4))}px`;
  // Below the button when it fits, above when that fits, else pinned inside the
  // viewport — a long menu near the middle of a phone screen used to run off
  // the top edge, taking Delete with it.
  let top = r.bottom + 4;
  if (top + menuH > window.innerHeight - 4) top = r.top - menuH - 4;
  if (top < 4) top = Math.max(4, window.innerHeight - menuH - 4);
  menu.style.top = `${top}px`;
}

// Re-parents a folder by picking its NEW PARENT from the same category picker
// the deck move uses. Seeded with the folder's current parent, not the folder
// itself — "move to" means "which folder should hold this one".
export async function moveFolderViaMenu(path) {
  const from = normalizeDeckCategory(path);
  const leaf = folderSegments(from).slice(-1)[0] || from;
  const currentParent = folderSegments(from).slice(0, -1).join(FOLDER_SEP);
  const parent = await chooseDeckCategory(currentParent || defaultDeckCategory, { heading: `Move folder "${leaf}" into…`, hint: "Pick the folder it should go inside. Uncategorized is the top level." });
  if (parent === null) return;
  // "Uncategorized" is how the picker spells the root; a folder moved there is
  // a top-level folder, not one nested inside a folder literally called that.
  const parentPath = normalizeDeckCategory(parent) === defaultDeckCategory ? "" : normalizeDeckCategory(parent);
  if (isCategoryUnder(parentPath, from)) {
    showToast("A folder can't be moved inside itself", "error");
    return;
  }
  const nextPath = movedFolderPath(from, parentPath);
  if (nextPath === from) { showToast("That folder is already there", "info"); return; }
  if (!(await confirmMergeIfExists(nextPath, "Moving it"))) return;
  try {
    await moveFolder(from, parentPath);
    showToast(`Moved "${leaf}" to ${parentPath || "the top level"}`, "success", {
      action: { label: "Show", onClick: () => goToAndShow(parentPath, { folder: nextPath }) }, sticky: false
    });
    renderMyDecksList();
  } catch (error) {
    console.error("Folder move failed", error);
    showToast(error?.message || "Couldn't move the folder — nothing was changed", "error");
  }
}

// One ⋯ per folder, carrying every folder action by name. The row or tile
// itself opens the folder (Folder view) or folds it (Tree view); "Read all as
// one document" is the first thing in the menu after Open.
export function buildFolderActionCluster(path) {
  const wrap = document.createElement("div");
  wrap.className = "deck-folder-actions";
  wrap.append(buildFolderOverflowMenu(path, folderSegments(path).slice(-1)[0] || path));
  return wrap;
}

// A folder as a grid tile (Folder view, Tiles display). A press or Enter opens
// it; it is a drop target and is itself draggable for re-parenting. Every
// folder action — Read all as one document included — is in its ⋯, the same
// menu the folder's list row carries.
export function buildFolderTile(node) {
  const tile = document.createElement("div");
  tile.className = "folder-tile";
  tile.tabIndex = 0;
  tile.dataset.folderPath = node.path;
  tile.title = `Open ${node.name}`;
  tile.setAttribute("role", "button");
  const total = folderTotalDeckCount(node);
  const subfolders = node.children.size;

  // Same absolutely-positioned wrapper the file tiles use (.deck-tile-select),
  // for identical placement AND because it's what keeps the global
  // `input { width: 100% }` text-field rule from stretching the checkbox.
  const selWrap = document.createElement("label");
  selWrap.className = "deck-tile-select";
  selWrap.title = "Select folder";
  selWrap.appendChild(createFolderSelectControl(node.path, node.name));
  // The whole tile opens the folder; ticking its box must not also drill in.
  selWrap.addEventListener("click", (e) => e.stopPropagation());

  const main = document.createElement("div");
  main.className = "folder-tile-main";
  main.innerHTML = `<span class="folder-tile-icon">${mdIcon("folderFilled")}</span><span class="folder-tile-name"></span>`;
  main.querySelector(".folder-tile-name").textContent = node.name;

  const foot = document.createElement("div");
  foot.className = "folder-tile-foot";
  const count = document.createElement("span");
  count.className = "folder-tile-count";
  count.textContent = [
    total === 1 ? "1 file" : `${total} files`,
    subfolders ? (subfolders === 1 ? "1 folder" : `${subfolders} folders`) : ""
  ].filter(Boolean).join(" · ");
  const overflow = buildFolderOverflowMenu(node.path, node.name);
  overflow.addEventListener("click", (e) => e.stopPropagation());
  overflow.addEventListener("dblclick", (e) => e.stopPropagation());
  foot.append(count, overflow);
  tile.append(selWrap, main, foot);

  const enter = () => setMyDecksCwdAndRender(node.path);
  tile.addEventListener("click", (e) => { if (e.target.closest("button, input, label, .deck-tile-overflow")) return; enter(); });
  tile.addEventListener("keydown", (e) => { if (e.target !== tile) return; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); enter(); } });
  attachFolderDropTarget(tile, node.path);
  tile.draggable = true;
  tile.addEventListener("dragstart", (e) => {
    if (e.target.closest("input")) { e.preventDefault(); return; }
    myDecksDrag = { type: "folder", path: node.path };
    tile.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", node.path); } catch (_) {}
  });
  tile.addEventListener("dragend", () => { tile.classList.remove("dragging"); myDecksDrag = null; clearFolderDropHighlights(); });
  return tile;
}

// A folder as a table row for Folder view (List display) — single level, click to
// enter (unlike the Tree view's expand-in-place row).
export function buildFolderNavRow(node) {
  const tr = document.createElement("tr");
  tr.className = "deck-folder-row deck-folder-nav";
  tr.dataset.folderPath = node.path;
  const td = document.createElement("td");
  td.colSpan = 7;
  const wrap = document.createElement("div");
  wrap.className = "deck-folder-wrap";
  wrap.appendChild(createFolderSelectControl(node.path, node.name));
  const label = document.createElement("button");
  label.type = "button";
  label.className = "deck-folder-label";
  label.innerHTML = `<span class="deck-folder-icon">${mdIcon("folderFilled")}</span><span class="deck-folder-name"></span>`;
  label.querySelector(".deck-folder-name").textContent = node.name;
  label.addEventListener("click", (e) => { e.stopPropagation(); setMyDecksCwdAndRender(node.path); });
  const total = folderTotalDeckCount(node);
  const count = document.createElement("span");
  count.className = "deck-folder-count";
  // data-count is the bare number; the phone layout swaps to it, because
  // "12 files" costs a third of the room the folder's own name needs.
  count.dataset.count = String(total);
  count.textContent = total === 1 ? "1 file" : `${total} files`;
  wrap.append(label, count, buildFolderActionCluster(node.path));
  td.append(wrap);
  tr.append(td);
  // The whole bar opens the folder, not just its name.
  tr.addEventListener("click", (e) => {
    if (e.target.closest("button, input, label, .deck-tile-overflow")) return;
    setMyDecksCwdAndRender(node.path);
  });
  attachFolderDropTarget(tr, node.path);
  tr.draggable = true;
  tr.addEventListener("dragstart", (e) => {
    if (e.target.closest("button, input")) { e.preventDefault(); return; }
    myDecksDrag = { type: "folder", path: node.path };
    tr.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", node.path); } catch (_) {}
  });
  tr.addEventListener("dragend", () => { tr.classList.remove("dragging"); myDecksDrag = null; clearFolderDropHighlights(); });
  return tr;
}

// The per-file "⋯" menu, shared by tiles and list rows, so both offer exactly
// the same actions: everything except Open, which sits beside it.
const FILE_EXPORT_FORMATS = [
  ["pdf", "Cornell PDF"],
  ["html", "Standalone HTML"],
  ["doc", "Word (.docx)"],
  ["markdown", "Markdown + pictures (.zip)"],
  ["json", "JSON"],
  ["sql", "SQL"]
];

export function buildDeckOverflowMenu(deck, kind, sel) {
  const overflow = document.createElement("div");
  overflow.className = "deck-tile-overflow";

  const ovBtn = document.createElement("button");
  ovBtn.type = "button";
  ovBtn.className = "deck-tile-overflow-btn";
  ovBtn.setAttribute("aria-haspopup", "true");
  ovBtn.setAttribute("aria-expanded", "false");
  ovBtn.title = "More actions";
  ovBtn.setAttribute("aria-label", `More actions for ${deck.title || "Untitled file"}`);
  ovBtn.innerHTML = mdIcon("more");

  const menu = document.createElement("div");
  menu.className = "deck-tile-overflow-menu";
  menu.setAttribute("role", "menu");
  menu.hidden = true;
  const close = () => { menu.hidden = true; ovBtn.setAttribute("aria-expanded", "false"); };
  const mkItem = (text, handler, tone = "") => {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "menuitem");
    b.textContent = text;
    if (tone) b.classList.add(`is-${tone}`);
    b.addEventListener("click", (e) => { e.stopPropagation(); close(); handler(); });
    return b;
  };
  const group = (text) => {
    const g = document.createElement("div");
    g.className = "deck-tile-overflow-group";
    g.textContent = text;
    return g;
  };
  // Ticks the file — the way to start a selection on a phone, where the list's
  // checkboxes only appear once something is selected.
  const selectItem = mkItem("Select", () => {
    setFileSelected(sel, !isFileSelected(sel));
    pruneMyDecksSelection();
    updateMyDecksBulkBar();
  });
  menu.append(
    mkItem("Open", () => loadDeckEntry(deck, kind)),
    mkItem("Rename…", () => renameMyDeck(sel, deck.title || "")),
    mkItem("Move to folder…", () => moveDeckViaMenu(deck, kind)),
    selectItem,
    group("Export"),
    mkItem("Back up or share (.recall — everything)", () => backUpDecks([sel], [deck.title])),
    ...FILE_EXPORT_FORMATS.map(([format, label]) => mkItem(label, () => exportMyDeck(sel, format), "sub")),
    mkItem("Save web pictures into this file", async () => {
      const { keepWebImagesWithFeedback } = await import("../images/keep-web-images.js?v=__BUILD__");
      keepWebImagesWithFeedback([sel]);
    }),
    group(""),
    mkItem("Delete…", () => deleteDeckEntry(deck, kind), "danger"),
  );

  ovBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const willOpen = menu.hidden;
    closeAllDeckTileMenus(menu);
    selectItem.textContent = isFileSelected(sel) ? "Unselect" : "Select";
    menu.hidden = !willOpen;
    ovBtn.setAttribute("aria-expanded", String(willOpen));
    if (willOpen) positionOverflowMenu(ovBtn, menu);
  });

  overflow.append(ovBtn, menu);
  return overflow;
}

// Closes any open deck overflow menus (one-at-a-time behaviour). Scoped to the
// whole panel body, not just the tile grid — list rows carry the same menu now.
export function closeAllDeckTileMenus(except) {
  (el.myDecksBody || document).querySelectorAll(".deck-tile-overflow-menu:not([hidden])").forEach((menu) => {
    if (menu !== except) {
      menu.hidden = true;
      menu.style.position = "";
      menu.style.right = "";
      menu.style.left = "";
      menu.style.top = "";
      menu.previousElementSibling?.setAttribute("aria-expanded", "false");
    }
  });
}

// A file as a grid tile. Reuses the shared select control, sync status and
// actions so tiles behave exactly like rows. One press opens it — it used to
// take a double-click, with nothing on the tile saying so.
export function buildDeckTile(entry, ctx) {
  const { deck, kind } = entry;
  const sel = deckSelOf(deck, kind);
  const { count, hasNotes } = deckCardInfo(deck, kind);
  const status = deckSyncStatus(deck, ctx.cloudById, kind === "cloud");

  const tile = document.createElement("div");
  tile.className = "deck-tile";
  tile.tabIndex = 0;
  tile.setAttribute("role", "button");
  tile.title = `Open ${deck.title || "Untitled file"}`;
  if (kind === "local" && deck.id === state.localDeckId) tile.classList.add("is-current-local-deck");
  if (kind === "cloud") tile.classList.add("is-cloud-only-deck");

  const selWrap = document.createElement("label");
  selWrap.className = "deck-tile-select";
  selWrap.title = "Select";
  selWrap.appendChild(createDeckSelectControl({ ...sel, title: deck.title }));
  selWrap.addEventListener("click", (e) => e.stopPropagation());

  const title = document.createElement("div");
  title.className = "deck-tile-title";
  // A page icon before the name, as in the list's rows: what tells a file
  // tile from a folder tile at a glance. No text, so textContent is the title.
  const titleIcon = document.createElement("span");
  titleIcon.className = "deck-file-icon";
  titleIcon.innerHTML = mdIcon("file");
  title.append(titleIcon);
  appendMarkedTitle(title, deck.title, entry.ranges);

  tile.append(selWrap, title);
  // Which folder — only where that isn't already obvious: Grid shows every file
  // at once and search results come from every folder. Inside a folder the
  // breadcrumb says it, and a chip on every tile was just noise.
  const path = normalizeDeckCategory(deck.category);
  if ((ctx.search || state.myDecksView === "grid") && path !== defaultDeckCategory) {
    const chip = document.createElement("span");
    chip.className = "deck-tile-chip";
    chip.textContent = path.split(FOLDER_SEP).join(" › ");
    chip.title = path;
    tile.append(chip);
  }

  const meta = document.createElement("div");
  meta.className = "deck-tile-meta";
  const countEl = document.createElement("span");
  countEl.className = "deck-tile-count";
  const facts = [`${count ?? "—"} ${count === 1 ? "card" : "cards"}`];
  if (hasNotes) facts.push("📝");
  if (deck.pageCount > 0) facts.push(`✎ ${deck.pageCount}`);
  countEl.textContent = facts.join(" · ");
  if (hasNotes) countEl.title = "This file has notes";
  const badge = document.createElement("span");
  badge.className = `deck-tile-sync ${status.cls}`;
  badge.textContent = status.label;
  badge.title = status.title;
  meta.append(countEl, badge);

  const actions = document.createElement("div");
  actions.className = "deck-tile-actions";
  actions.append(buildDeckLoadButton(deck, kind), buildDeckOverflowMenu(deck, kind, sel));

  tile.append(meta, actions);

  tile.addEventListener("click", (e) => {
    if (e.target.closest("button, input, label, .deck-tile-overflow, a")) return;
    loadDeckEntry(deck, kind);
  });
  tile.addEventListener("keydown", (e) => { if (e.target !== tile) return; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); loadDeckEntry(deck, kind); } });
  makeDeckDraggable(tile, sel, deck);
  return tile;
}

export async function moveDeckViaMenu(deck, kind) {
  const sel = deckSelOf(deck, kind);
  const category = await chooseDeckCategory(normalizeDeckCategory(deck.category), { heading: `Move "${deck.title || "Untitled file"}" to folder` });
  if (category === null) return;
  if (normalizeDeckCategory(category) === normalizeDeckCategory(deck.category)) return;
  try {
    await setMyDeckCategory(sel, category);
    const where = normalizeDeckCategory(category) === defaultDeckCategory ? "the top level" : `"${normalizeDeckCategory(category)}"`;
    showToast(`Moved to ${where}`, "success", sel.localId
      ? { action: { label: "Show", onClick: () => goToAndShow(category, { localId: sel.localId }) }, sticky: false }
      : {});
    renderMyDecksList();
  } catch (error) {
    console.error("Move via menu failed", error);
    showToast(error?.message || "Couldn't move — offline?", "error");
  }
}
