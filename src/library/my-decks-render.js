// Painting the My Decks library in whichever view is selected, and the render
// sequencing that keeps a slow cloud fetch from overwriting a newer paint.

import { fetchCloudDeckIndex } from "../cloud/deck-list.js?v=__BUILD__";
import { isSignedIn, supabaseClient } from "../cloud/supabase-client.js?v=__BUILD__";
import { defaultDeckCategory } from "../core/constants.js?v=__BUILD__";
import { el } from "../core/dom.js?v=__BUILD__";
import { state } from "../core/state.js?v=__BUILD__";
import { buildFolderTree, categoriesFromDecks, setKnownWebDeckCategories, webDeckCategories } from "./categories.js?v=__BUILD__";
import { buildCloudDeckRow, buildLocalDeckRow } from "./deck-rows.js?v=__BUILD__";
import { allFoldersExpanded, buildDeckTile, createFolder, buildFolderNavRow, buildFolderTile, buildRootDropRow, findTreeNode, makeDeckDraggable, myDecksLibrary, myDecksSortComparator, renderFolderChildren, renderFolderDecks, renderMyDecksBreadcrumb, setMyDecksLibrary, setMyDecksRendered, sortedFolderChildren } from "./folder-tree.js?v=__BUILD__";
import { isCategoryUnder, normalizeDeckCategory, readExpandedFolders, readKnownFolders } from "./folders.js?v=__BUILD__";
import { listLocalDecks } from "./local-library.js?v=__BUILD__";
import { deckSelOf } from "./my-decks-actions.js?v=__BUILD__";
import { hydrateMyDecksIcons, mdIcon } from "./my-decks-icons.js?v=__BUILD__";
import { setMyDecksCwd } from "./my-decks-prefs.js?v=__BUILD__";
import { libraryDeckMatches, parseLibraryQuery, scoreLibraryFolder } from "./library-search.js?v=__BUILD__";
import { myDecksSearchTerm, pruneMyDecksSelection, updateMyDecksBulkBar } from "./my-decks-selection.js?v=__BUILD__";
import { isDeckTombstoned } from "./tombstones.js?v=__BUILD__";

// ── Empty states ────────────────────────────────────────────────────────────
export function myDecksEmptyMessage(ctx) {
  if (ctx.search) return `No files or folders match “${ctx.rawSearch || ctx.search}”. Try fewer letters, or another word from the name or its folder.`;
  if (ctx.totalDecks === 0) return ctx.loading ? "Checking the cloud for your files…" : "No files yet. Make your first file, or import one.";
  if (!ctx.libraryComplete) return ctx.loading
    ? "Checking the cloud for this folder's files…"
    : "Nothing here on this device. Files that are only in the cloud show up when you are back online.";
  return "This folder is empty.";
}

// What an empty place offers: the three ways to put something in it, made
// right here (the location) — not only words telling you where ＋ New is.
function emptyActions(ctx) {
  if (ctx.search || (ctx.loading && ctx.totalDecks === 0)) return null;
  const where = state.myDecksCwd || "";
  const wrap = document.createElement("div");
  wrap.className = "my-decks-empty-actions";
  const mk = (label, icon, run) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "bulk-action-btn my-decks-empty-action";
    b.innerHTML = mdIcon(icon);
    const span = document.createElement("span");
    span.textContent = label;
    b.append(span);
    b.addEventListener("click", (event) => { event.stopPropagation(); run(); });
    return b;
  };
  wrap.append(
    mk(where ? "New file here" : "New file", "newDeck", async () => (await import("../cards/new-deck.js?v=__BUILD__")).newDeckInFolder(where)),
    mk(where ? "New folder here" : "New folder", "newFolder", () => createFolder(where)),
    mk(where ? "Import here…" : "Import…", "importDeck", async () => (await import("../ui/deck-header.js?v=__BUILD__")).openImportPanel({ folder: where }))
  );
  return wrap;
}

export function buildEmptyCard(message, ctx = null) {
  const div = document.createElement("div");
  div.className = "my-decks-empty-card";
  const text = document.createElement("p");
  text.className = "my-decks-empty-text";
  text.textContent = message;
  div.append(text);
  const actions = ctx ? emptyActions(ctx) : null;
  if (actions) div.append(actions);
  return div;
}

export function appendEmptyRow(tbody, message, ctx = null) {
  const tr = document.createElement("tr");
  tr.className = "my-decks-empty-row";
  const td = document.createElement("td");
  td.colSpan = 7;
  td.className = "web-decks-empty";
  const text = document.createElement("p");
  text.className = "my-decks-empty-text";
  text.textContent = message;
  td.append(text);
  const actions = ctx ? emptyActions(ctx) : null;
  if (actions) td.append(actions);
  tr.append(td);
  tbody.appendChild(tr);
}

// ── The three views ─────────────────────────────────────────────────────────
export function renderDeckRowInto(tbody, entry, ctx, { draggable = false } = {}) {
  const opts = { ranges: entry.ranges || null };
  const tr = entry.kind === "local"
    ? buildLocalDeckRow(entry.deck, ctx.cloudById, ctx.categories, opts)
    : buildCloudDeckRow(entry.deck, ctx.categories, opts);
  if (draggable) makeDeckDraggable(tr, deckSelOf(entry.deck, entry.kind), entry.deck);
  tbody.appendChild(tr);
}

// Tree — the whole nested, collapsible hierarchy (always a list), with the
// location's row marked: it is where ＋ New puts things, and where Grid and
// Folder view will be when you switch to them.
export function renderMyDecksTreeView(entries, ctx) {
  const tbody = el.myDecksListTable;
  tbody.innerHTML = "";
  const knownFolders = ctx.search ? [] : readKnownFolders();
  const tree = buildFolderTree(entries, knownFolders);
  const rctx = { cloudById: ctx.cloudById, categories: ctx.categories, expanded: readExpandedFolders() };
  tbody.appendChild(buildRootDropRow());
  renderFolderChildren(tbody, tree, 0, rctx);
  renderFolderDecks(tbody, tree, 0, rctx); // loose (Uncategorized) decks at the root
  if (!tbody.querySelector(".my-deck-row, .deck-folder-row:not(.deck-root-row)")) {
    appendEmptyRow(tbody, myDecksEmptyMessage(ctx), ctx);
  }
  const here = state.myDecksCwd || "";
  tbody.querySelectorAll(".deck-folder-row").forEach((row) => {
    const isHere = row.classList.contains("deck-root-row") ? here === "" : row.dataset.folderPath === here;
    row.classList.toggle("is-location", isHere);
    if (isHere) row.setAttribute("aria-current", "location");
  });
}

// Grid — every file under the location, at any depth, in one flat list —
// after the location's own subfolders ("Folders here"), so a folder you just
// made, still empty, is on screen in Grid too and not only in the other views.
export function renderMyDecksGridView(entries, ctx) {
  const tree = buildFolderTree(entries, readKnownFolders());
  const node = findTreeNode(tree, state.myDecksCwd);
  const folders = node ? sortedFolderChildren(node) : [];
  const labelled = folders.length > 0 && entries.length > 0;
  const filesLabel = entries.length === 1 ? "1 file" : `${entries.length} files`;
  const foldersLabel = "Folders here";
  if (state.myDecksDisplay === "tiles") {
    const grid = el.myDecksGrid;
    grid.innerHTML = "";
    if (labelled) grid.appendChild(buildResultsLabel("div", foldersLabel));
    folders.forEach((child) => grid.appendChild(buildFolderTile(child)));
    if (labelled) grid.appendChild(buildResultsLabel("div", `${filesLabel}, in this folder and below`));
    entries.forEach((entry) => grid.appendChild(buildDeckTile(entry, ctx)));
    if (!entries.length && !folders.length) grid.appendChild(buildEmptyCard(myDecksEmptyMessage(ctx), ctx));
  } else {
    const tbody = el.myDecksListTable;
    tbody.innerHTML = "";
    if (labelled) tbody.appendChild(buildResultsLabel("tr", foldersLabel));
    folders.forEach((child) => tbody.appendChild(buildFolderNavRow(child)));
    if (labelled) tbody.appendChild(buildResultsLabel("tr", `${filesLabel}, in this folder and below`));
    entries.forEach((entry) => renderDeckRowInto(tbody, entry, ctx, { draggable: true }));
    if (!entries.length && !folders.length) appendEmptyRow(tbody, myDecksEmptyMessage(ctx), ctx);
  }
}

// Folder — Finder-style, one level of the tree at `state.myDecksCwd`.
export function renderMyDecksFolderView(entries, ctx) {
  const knownFolders = ctx.search ? [] : readKnownFolders();
  const tree = buildFolderTree(entries, knownFolders);
  // Not there (yet): while the cloud is still being read the location is kept
  // and shown empty; paintMyDecks drops it once the library is complete.
  const node = findTreeNode(tree, state.myDecksCwd) || (state.myDecksCwd ? { children: new Map(), decks: [] } : tree);
  const childFolders = sortedFolderChildren(node);
  const decks = node.decks;

  if (state.myDecksDisplay === "tiles") {
    const grid = el.myDecksGrid;
    grid.innerHTML = "";
    childFolders.forEach((child) => grid.appendChild(buildFolderTile(child)));
    decks.forEach((entry) => grid.appendChild(buildDeckTile(entry, ctx)));
    if (!childFolders.length && !decks.length) grid.appendChild(buildEmptyCard(myDecksEmptyMessage(ctx), ctx));
  } else {
    const tbody = el.myDecksListTable;
    tbody.innerHTML = "";
    // No root drop row here — the breadcrumb's "🏠 All" crumb is the drop-to-root
    // target, so a second "All decks" row would just be a confusing duplicate.
    childFolders.forEach((child) => tbody.appendChild(buildFolderNavRow(child)));
    decks.forEach((entry) => renderDeckRowInto(tbody, entry, ctx, { draggable: true }));
    if (!childFolders.length && !decks.length) appendEmptyRow(tbody, myDecksEmptyMessage(ctx), ctx);
  }
}

// Search results — the same in all three views. While something is typed the
// library is a ranked list of the FILES that match, from every folder, each
// showing which folder it is in (the Folder column in a row, the chip on a
// tile), with the letters that matched highlighted. Folders whose own name
// matches come after, as a short group you can open.
//
// This replaced handing the matches to the active view as if nothing had been
// typed: Folder view (the default) then showed one level of a tree built from
// them, so a match two folders down appeared as the folder it was in — search
// for a file, get a folder. Tree view hid them behind collapsed folders.
export function renderMyDecksSearchResults(entries, folders, ctx) {
  const tiles = state.myDecksView !== "tree" && state.myDecksDisplay === "tiles";
  const labelled = folders.length > 0 && entries.length > 0;
  if (tiles) {
    const grid = el.myDecksGrid;
    grid.innerHTML = "";
    if (labelled) grid.appendChild(buildResultsLabel("div", entries.length === 1 ? "1 file" : `${entries.length} files`));
    entries.forEach((entry) => grid.appendChild(buildDeckTile(entry, ctx)));
    if (labelled) grid.appendChild(buildResultsLabel("div", folders.length === 1 ? "1 folder" : `${folders.length} folders`));
    folders.forEach((node) => grid.appendChild(buildFolderTile(node)));
    if (!entries.length && !folders.length) grid.appendChild(buildEmptyCard(myDecksEmptyMessage(ctx)));
  } else {
    const tbody = el.myDecksListTable;
    tbody.innerHTML = "";
    if (labelled) tbody.appendChild(buildResultsLabel("tr", entries.length === 1 ? "1 file" : `${entries.length} files`));
    entries.forEach((entry) => {
      renderDeckRowInto(tbody, entry, ctx, { draggable: true });
      addResultFolderLine(tbody.lastElementChild, entry.deck);
    });
    if (labelled) tbody.appendChild(buildResultsLabel("tr", folders.length === 1 ? "1 folder" : `${folders.length} folders`));
    folders.forEach((node) => tbody.appendChild(buildFolderNavRow(node)));
    if (!entries.length && !folders.length) appendEmptyRow(tbody, myDecksEmptyMessage(ctx));
  }
}

// Which folder a result is in, under its title. The list already has a Folder
// column, so this only shows on a phone, where that column is hidden and a
// result from "every folder" would otherwise not say which.
function addResultFolderLine(tr, deck) {
  const td = tr?.querySelector?.('td[data-label="Title"]');
  if (!td) return;
  tr.classList.add("is-search-result");
  const path = normalizeDeckCategory(deck.category);
  if (path === defaultDeckCategory) return;
  const line = document.createElement("span");
  line.className = "deck-result-path";
  line.textContent = path.split("/").join(" › ");
  td.append(line);
}

// A group heading inside the results: a full-width row in the list, a
// full-width cell in the tile grid.
function buildResultsLabel(kind, text) {
  if (kind === "tr") {
    const tr = document.createElement("tr");
    tr.className = "my-decks-results-label";
    const td = document.createElement("td");
    td.colSpan = 7;
    td.textContent = text;
    tr.append(td);
    return tr;
  }
  const div = document.createElement("div");
  div.className = "my-decks-results-label";
  div.textContent = text;
  return div;
}

// Folders whose own name matches, best first, as tree nodes built from the
// matching files — so a folder's "N files" counts what the results show, and
// ticking it selects exactly those (selectedMyDecks filters the same way).
// Empty folders the user made are included so they can be found too.
export const MY_DECKS_FOLDER_RESULTS_LIMIT = 12;
function matchingFolderNodes(entries, ctx) {
  const known = readKnownFolders().filter((path) => !ctx.scope || isCategoryUnder(path, ctx.scope));
  const tree = buildFolderTree(entries, known);
  const query = parseLibraryQuery(ctx.search);
  const hits = [];
  const walk = (node) => node.children.forEach((child) => {
    if (!ctx.scope || isCategoryUnder(child.path, ctx.scope)) {
      const hit = scoreLibraryFolder(child.path, query);
      if (hit) hits.push({ node: child, score: hit.score });
    }
    walk(child);
  });
  walk(tree);
  return hits
    .sort((a, b) => b.score - a.score || a.node.path.localeCompare(b.node.path))
    .slice(0, MY_DECKS_FOLDER_RESULTS_LIMIT)
    .map((hit) => hit.node);
}

// ── Chrome (view switch / display toggle / breadcrumb / host) ───────────────
export function setMyDecksHost(useTiles) {
  if (el.myDecksTableWrap) el.myDecksTableWrap.hidden = useTiles;
  if (el.myDecksGrid) el.myDecksGrid.hidden = !useTiles;
  // Clear the inactive host so stale nodes — and crucially their selection
  // checkboxes, which the bulk bar counts across the whole body — don't linger.
  // Runs before the active renderer repopulates its own host.
  if (useTiles) { if (el.myDecksListTable) el.myDecksListTable.innerHTML = ""; }
  else if (el.myDecksGrid) el.myDecksGrid.innerHTML = "";
}

export function syncMyDecksChrome({ searching = false } = {}) {
  const view = state.myDecksView;
  // Tree view is a list-only view, and its results are too.
  const display = view === "tree" ? "list" : state.myDecksDisplay;
  el.myDecksViewSwitch?.querySelectorAll("[data-mydecks-view]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mydecksView === view)));
  el.myDecksDisplayToggle?.querySelectorAll("[data-mydecks-display]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mydecksDisplay === display)));
  if (el.myDecksSort && el.myDecksSort.value !== state.myDecksSort) el.myDecksSort.value = state.myDecksSort;
  if (el.myDecksDisplayToggle) el.myDecksDisplayToggle.hidden = (view === "tree");
  if (el.myDecksTreeToggleAll) {
    el.myDecksTreeToggleAll.hidden = (view !== "tree");
    if (view === "tree") {
      const allOpen = allFoldersExpanded();
      // Rewrite the label span and swap the icon in place — assigning
      // textContent on the button itself would take its <svg> with it.
      const labelEl = el.myDecksTreeToggleAll.querySelector("span");
      if (labelEl) labelEl.textContent = allOpen ? "Collapse all" : "Expand all";
      el.myDecksTreeToggleAll.dataset.mdIcon = allOpen ? "collapse" : "expand";
      el.myDecksTreeToggleAll.querySelector("svg.md-ico")?.remove();
      hydrateMyDecksIcons(el.myDecksTreeToggleAll.parentElement || document);
      el.myDecksTreeToggleAll.dataset.expandAll = allOpen ? "0" : "1";
    }
  }
  // The location bar, in every view: one "where am I" that Grid, Folder and
  // Tree all share (state.myDecksCwd). Grid and Tree used to answer it with a
  // separate "In folder" picker nobody remembered, so switching view lost your
  // place and ＋ New put things somewhere other than where the breadcrumb said.
  if (el.myDecksBreadcrumb) {
    el.myDecksBreadcrumb.hidden = false;
    renderMyDecksBreadcrumb({ searching });
  }
  setMyDecksHost(display === "tiles");
}

// Last painted data set, so pure presentation changes (switching view/display,
// searching, drilling into a folder, expand/collapse) can repaint instantly from
// memory instead of re-hitting the cloud.
export let myDecksCache = null;

// Repaints the current view from the cached data set — no network. Falls back to a
// full (re)load if nothing has been painted yet.
export function repaintMyDecks() {
  if (!myDecksCache) { renderMyDecksList(); return; }
  const c = myDecksCache;
  paintMyDecks(c.localDecks, c.cloudById, { cloudOnly: c.cloudOnly, categories: c.categories, loading: c.loading });
}

// The best match of the search now on screen, for Enter in the search box.
export let myDecksSearchTop = null;

// Renders whichever view is active from an already-scoped deck set, applying the
// title search first. `loading` marks a first paint still awaiting the cloud.
export function paintMyDecks(allLocal, cloudById, { cloudOnly: allCloudOnly = [], categories = webDeckCategories, loading = false } = {}) {
  myDecksCache = { localDecks: allLocal, cloudById, cloudOnly: allCloudOnly, categories, loading };
  const search = myDecksSearchTerm();
  // A location that no longer exists (its folder deleted or renamed on another
  // device) falls back to the top — but only once the cloud has answered: on
  // the first, on-device-only paint a folder holding only cloud files is not
  // known yet, and resetting then is what used to lose your place on reopen.
  // (Signed in but offline counts as not answered: cloudById is null then.)
  const libraryComplete = !loading && (Boolean(cloudById) || !(supabaseClient && isSignedIn));
  if (state.myDecksCwd && libraryComplete && !locationExists(state.myDecksCwd, allLocal, allCloudOnly)) setMyDecksCwd("");
  // Where you are (the location bar) narrows Grid to everything under it.
  // Folder view narrows itself one level at a time; Tree shows the whole tree
  // with the location highlighted; a search looks in every folder.
  const scope = !search && state.myDecksView === "grid" ? (state.myDecksCwd || "") : "";
  const inScope = (deck) => !scope || isCategoryUnder(deck.category, scope);
  const localDecks = scope ? allLocal.filter(inScope) : allLocal;
  const cloudOnly = scope ? allCloudOnly.filter(inScope) : allCloudOnly;
  setMyDecksRendered({ local: localDecks, cloudOnly });
  // Sorted per state.myDecksSort (default: most-recently-accessed first),
  // local and cloud-only decks interleaved on the same timeline. Under a
  // search, best match first and that order only breaks ties.
  const byChosenSort = myDecksSortComparator(state.myDecksSort);
  const all = [
    ...localDecks.map((deck) => ({ deck, kind: "local" })),
    ...cloudOnly.map((deck) => ({ deck, kind: "cloud" })),
  ];
  let entries;
  if (search) {
    entries = [];
    for (const entry of all) {
      const hit = libraryDeckMatches(entry.deck, search);
      if (hit) entries.push({ ...entry, ranges: hit.ranges, score: hit.score });
    }
    entries.sort((a, b) => b.score - a.score || byChosenSort(a, b));
  } else {
    entries = all.sort(byChosenSort);
  }
  myDecksSearchTop = search ? (entries[0] || null) : null;
  const rawSearch = String(state.myDecksSearch || "").trim();
  const ctx = { cloudById, categories, scope, search, rawSearch, loading, libraryComplete, totalDecks: allLocal.length + allCloudOnly.length };
  // The header count replaces the descriptive paragraph that used to sit there:
  // same vertical space, but it says something that changes.
  if (el.myDecksCount) {
    el.myDecksCount.textContent = search
      ? `${entries.length} of ${ctx.totalDecks} ${ctx.totalDecks === 1 ? "file" : "files"}`
      : (ctx.totalDecks === 1 ? "1 file" : `${ctx.totalDecks} files`);
    el.myDecksCount.hidden = false;
  }
  syncMyDecksChrome({ searching: Boolean(search) });
  // For the stylesheet: which view is on screen, so e.g. the Folder column can
  // stand down inside Folder view, where every row would say the same thing.
  if (el.myDecksPanel) {
    el.myDecksPanel.dataset.view = state.myDecksView;
    el.myDecksPanel.dataset.searching = search ? "true" : "false";
  }
  if (search) renderMyDecksSearchResults(entries, matchingFolderNodes(entries, ctx), ctx);
  else if (state.myDecksView === "grid") renderMyDecksGridView(entries, ctx);
  else if (state.myDecksView === "folder") renderMyDecksFolderView(entries, ctx);
  else renderMyDecksTreeView(entries, ctx);
  // The rows were just rebuilt; put the ticks back on what is still drawn.
  pruneMyDecksSelection();
  updateMyDecksBulkBar();
  finishPaint({ loading, search });
}

// True when `path` is a folder: some file is in it (or below it), or it is a
// known folder, empty or not.
export function locationExists(path, localDecks, cloudOnly) {
  const under = (category) => isCategoryUnder(category, path);
  return localDecks.some((deck) => under(deck.category))
    || cloudOnly.some((deck) => under(deck.category))
    || readKnownFolders().some(under);
}

// ── Coming back to where you were ────────────────────────────────────────────
//
// How far down each place was scrolled, per view, display and location, so
// reopening My Files — after reading a file, or a reload — lands where you
// left it, and going back up to a folder lands where you were in it. Kept
// small: the most recent MY_FILES_SCROLL_LIMIT places.
export const MY_FILES_SCROLL_KEY = "recall:myFilesScroll-v1";
export const MY_FILES_SCROLL_LIMIT = 40;

function readScrollMap() {
  try {
    const map = JSON.parse(localStorage.getItem(MY_FILES_SCROLL_KEY) || "{}");
    return map && typeof map === "object" && !Array.isArray(map) ? map : {};
  } catch (_) {
    return {};
  }
}

function writeScrollPosition(key, top) {
  const map = readScrollMap();
  delete map[key]; // re-inserted last, so the oldest place is the first key
  if (top > 0) map[key] = Math.round(top);
  const keys = Object.keys(map);
  keys.slice(0, Math.max(0, keys.length - MY_FILES_SCROLL_LIMIT)).forEach((k) => { delete map[k]; });
  try { localStorage.setItem(MY_FILES_SCROLL_KEY, JSON.stringify(map)); } catch (_) {}
}

function myFilesScrollHost() {
  const tiles = state.myDecksView !== "tree" && state.myDecksDisplay === "tiles";
  return tiles ? el.myDecksGrid : el.myDecksTableWrap;
}

function myFilesPlaceKey() {
  const display = state.myDecksView === "tree" ? "list" : state.myDecksDisplay;
  return `${state.myDecksView}|${display}|${state.myDecksCwd || ""}`;
}

let scrollRestorePending = true;
let lastPlaceKey = null;
let lastRestore = null; // { key, top } the last restore left the host at

// The next paint puts the scroll back where it was for its place: on opening
// the panel and on switching view or display.
export function restoreMyFilesScrollOnNextPaint() {
  scrollRestorePending = true;
}

let scrollSaveTimer = null;
// A scroll this module makes itself (a restore, a clamped one included) is not
// the person scrolling: saving it would write a clamped place over the real one.
let ignoreScrollUntil = 0;
function setHostScroll(host, top) {
  ignoreScrollUntil = performance.now() + 250;
  host.scrollTop = top;
}
function onMyFilesScroll(event) {
  if (performance.now() < ignoreScrollUntil) return;
  if (myDecksSearchTerm() || el.myDecksPanel?.hidden) return;
  if (event.currentTarget !== myFilesScrollHost()) return;
  const key = myFilesPlaceKey();
  const top = event.currentTarget.scrollTop;
  clearTimeout(scrollSaveTimer);
  scrollSaveTimer = setTimeout(() => writeScrollPosition(key, top), 150);
}
let scrollListening = false;
function listenForScroll() {
  if (scrollListening) return;
  scrollListening = true;
  el.myDecksGrid?.addEventListener("scroll", onMyFilesScroll, { passive: true });
  el.myDecksTableWrap?.addEventListener("scroll", onMyFilesScroll, { passive: true });
}

// ── Pointing at what was just made ───────────────────────────────────────────
//
// A folder made, a file restored or moved: after the next paint that draws it,
// it is scrolled into view and lit for a moment, so the eye finds it without
// hunting. One request at a time; it waits out a paint that has not drawn the
// item yet (the on-device paint before the cloud answers).
let pendingFlash = null;

export function flashMyFilesItem(target) {
  pendingFlash = target && (target.folder || target.localId) ? { ...target } : null;
}

function findFlashTarget(target) {
  const body = el.myDecksBody;
  if (!body) return null;
  if (target.folder) {
    return Array.from(body.querySelectorAll(".folder-tile[data-folder-path], .deck-folder-row[data-folder-path]"))
      .find((node) => node.dataset.folderPath === target.folder && node.offsetParent !== null) || null;
  }
  const box = Array.from(body.querySelectorAll(".my-deck-row-checkbox"))
    .find((cb) => cb.dataset.localId === target.localId && cb.closest(".my-deck-row, .deck-tile")?.offsetParent !== null);
  return box?.closest(".my-deck-row, .deck-tile") || null;
}

function finishPaint({ loading, search }) {
  listenForScroll();
  const host = myFilesScrollHost();
  const key = myFilesPlaceKey();
  if (pendingFlash) {
    const node = findFlashTarget(pendingFlash);
    if (node) {
      pendingFlash = null;
      scrollRestorePending = false;
      lastPlaceKey = key;
      lastRestore = null;
      node.scrollIntoView({ block: "nearest" });
      node.classList.add("is-new");
      setTimeout(() => node.classList.remove("is-new"), 2400);
      return;
    }
    if (!loading) pendingFlash = null;
  }
  if (search || !host) return;
  if (scrollRestorePending || key !== lastPlaceKey) {
    const saved = Number(readScrollMap()[key]) || 0;
    setHostScroll(host, saved);
    lastRestore = { key, top: host.scrollTop, want: saved };
    scrollRestorePending = false;
    lastPlaceKey = key;
    // Tree: a new location is a row somewhere down the tree; show it.
    if (state.myDecksView === "tree" && !saved) host.querySelector("tr.is-location:not(.deck-root-row)")?.scrollIntoView({ block: "nearest" });
    return;
  }
  // The on-device paint came first and the saved place was further down than
  // it could reach; the cloud's files are here now. Untouched since? Finish it.
  if (lastRestore && lastRestore.key === key && lastRestore.top < lastRestore.want && host.scrollTop === lastRestore.top) {
    setHostScroll(host, lastRestore.want);
    lastRestore = { key, top: host.scrollTop, want: lastRestore.want };
  }
}

// Guards against a stale cloud fetch overwriting a newer render.
export let myDecksRenderSeq = 0;

export async function renderMyDecksList() {
  if (!el.myDecksBody) return;
  const seq = ++myDecksRenderSeq;

  const localDecks = listLocalDecks();
  const localCloudIds = new Set(localDecks.map((d) => String(d.deckId)).filter((id) => id && id !== "null"));
  const canCloud = Boolean(supabaseClient && isSignedIn);

  // Every folder name the library knows, empty "known" folders included — the
  // folder pickers (Move to folder…) read webDeckCategories.
  let categories = categoriesFromDecks(localDecks, [...webDeckCategories, ...readKnownFolders()]);

  // The whole library, for folder operations (see myDecksLibrary). The
  // cloud-only half from an earlier read is kept until this one replaces it;
  // `complete` says whether it can be trusted as all of it.
  setMyDecksLibrary({
    local: localDecks,
    cloudOnly: canCloud ? (myDecksLibrary.cloudOnly || []).filter((deck) => !localCloudIds.has(String(deck.id)) && !isDeckTombstoned(deck.id)) : [],
    complete: !canCloud
  });

  // Paint on-device decks immediately (tentative Sync column) so the library never
  // waits on the network; the cloud fetch below repaints with real sync state.
  paintMyDecks(localDecks, null, { categories, loading: canCloud && navigator.onLine });

  if (!(canCloud && navigator.onLine)) return;

  try {
    const cloudDecks = await fetchCloudDeckIndex();
    if (seq !== myDecksRenderSeq) return; // a newer render superseded this one
    const cloudById = new Map(cloudDecks.map((d) => [String(d.id), d]));
    const cloudOnly = cloudDecks.filter((deck) => !localCloudIds.has(String(deck.id)) && !isDeckTombstoned(deck.id));
    setMyDecksLibrary({ local: localDecks, cloudOnly, complete: true });
    categories = categoriesFromDecks([...localDecks, ...cloudOnly], [...webDeckCategories, ...readKnownFolders()]);
    setKnownWebDeckCategories(categoriesFromDecks([...localDecks, ...cloudOnly], webDeckCategories));
    paintMyDecks(localDecks, cloudById, { cloudOnly, categories, loading: false });
  } catch (error) {
    if (seq !== myDecksRenderSeq) return;
    console.warn("Could not fetch cloud files for My Files", error);
    // The on-device paint already stands; nothing more to show.
  }
}
