// One row of the My Files list: its buttons, its card count, its notes marker.

import { deckSyncStatus, deckSyncStatusCell } from "../cloud/deck-list.js?v=__BUILD__";
import { state } from "../core/state.js?v=__BUILD__";
import { webDeckCategories } from "./categories.js?v=__BUILD__";
import { buildDeckOverflowMenu } from "./folder-tree.js?v=__BUILD__";
import { deckCardInfo, deckSelOf, deleteFilesToTrash, loadDeckEntry } from "./my-decks-actions.js?v=__BUILD__";
import { mdIcon } from "./my-decks-icons.js?v=__BUILD__";
import { normalizeDeckCategory } from "./folders.js?v=__BUILD__";
import { createDeckSelectCell, formatLocalDeckSavedDate, formatLocalDeckSavedDateShort } from "./my-decks-selection.js?v=__BUILD__";
import { defaultDeckCategory } from "../core/constants.js?v=__BUILD__";
import { showConfirmModal } from "../ui/feedback.js?v=__BUILD__";

// Tile and row actions carry an icon plus a label the phone layout drops, so a
// tile stays usable at the ~130px track width two columns leave on a 360px
// screen.
export function buildDeckLoadButton(deck, kind) {
  const loadBtn = document.createElement("button");
  loadBtn.type = "button";
  loadBtn.className = "bulk-action-btn bulk-load my-deck-open-btn";
  loadBtn.innerHTML = mdIcon("play");
  const label = document.createElement("span");
  label.className = "md-btn-label";
  label.textContent = "Open";
  loadBtn.append(label);
  loadBtn.title = kind === "cloud" ? "Open — downloads it onto this device" : "Open file";
  loadBtn.setAttribute("aria-label", `Open ${deck.title || "Untitled file"}`);
  loadBtn.addEventListener("click", (event) => { event.stopPropagation(); loadDeckEntry(deck, kind); });
  return loadBtn;
}

// Confirms and deletes one file. It goes to Recently deleted first (see
// src/library/trash.js), so the confirm can say what is true: it can be
// brought back.
export function deleteDeckEntry(deck, kind) {
  const title = deck.title || "this file";
  const where = kind === "cloud" || deck.deckId ? "from this device and the cloud" : "from this device";
  showConfirmModal(
    `Delete "${title}" ${where}? It stays in My Files → ⋯ → Recently deleted for 30 days, where you can restore it.`,
    () => { deleteFilesToTrash([deckSelOf(deck, kind)], { label: `"${title}"` }); },
    { confirmLabel: "Delete", danger: true }
  );
}

// The Title cell: a page icon, then the name as a button that opens the file.
// The icon is what tells a file from a folder down a long list, and it adds no
// text, so the cell's textContent is still the title.
function deckTitleCell(deck, kind, ranges = null) {
  const td = document.createElement("td");
  td.dataset.label = "Title";
  const icon = document.createElement("span");
  icon.className = "deck-file-icon";
  icon.innerHTML = mdIcon("file");
  const name = document.createElement("button");
  name.type = "button";
  name.className = "my-deck-name";
  name.title = deck.title ? `Open ${deck.title}` : "Open";
  appendMarkedTitle(name, deck.title, ranges);
  name.addEventListener("click", (event) => { event.stopPropagation(); loadDeckEntry(deck, kind); });
  td.append(icon, name);
  return td;
}

// The action cluster for list rows: Open, and everything else under one ⋯.
// It used to be four icons (play, download, pencil, trash) on wide rows and a
// different set on narrow ones, with both sets built into every row and CSS
// hiding one; a single trash can one press from every title was also the
// easiest way in the app to delete the wrong thing.
export function buildDeckActions(deck, kind) {
  const sel = deckSelOf(deck, kind);
  const wrap = document.createElement("div");
  wrap.className = "my-deck-actions";
  wrap.append(buildDeckLoadButton(deck, kind), buildDeckOverflowMenu(deck, kind, sel));
  return wrap;
}

// The Folder cell: where the file is, as text. It used to be a <select> that
// MOVED the file the instant it changed — a stray scroll wheel or keypress over
// a row was enough to misfile something. Moving is "Move to folder…" now.
function deckFolderCell(deck) {
  const td = document.createElement("td");
  td.dataset.label = "Category";
  td.className = "my-deck-folder";
  const path = normalizeDeckCategory(deck.category);
  const isTop = path === defaultDeckCategory;
  td.textContent = isTop ? "—" : path.split("/").join(" › ");
  td.title = isTop ? "Not in a folder" : path;
  return td;
}

// The Cards cell: a bare number, plus an optional "has notes" marker after it.
export function deckCardCountSpan(count) {
  const span = document.createElement("span");
  span.className = "deck-card-count-n";
  span.textContent = String(count ?? "—");
  return span;
}

export function deckNotesMarker() {
  const span = document.createElement("span");
  span.className = "deck-has-notes";
  span.textContent = "📝";
  span.title = "This file has notes";
  return span;
}

// A notebook wears its page count where a deck of cards wears its card count.
// Written as a marker beside the number rather than instead of it, because a
// deck can be both — handwriting is a surface any deck can have, not a kind of
// deck you commit to.
export function deckPagesMarker(pages) {
  const span = document.createElement("span");
  span.className = "deck-has-pages";
  span.textContent = `\u270e ${pages}`;
  span.title = `Canvas — ${pages} page${pages === 1 ? "" : "s"}`;
  return span;
}

// A file's title as text nodes, with the letters a search matched wrapped in
// <mark>. `ranges` are [start, end) offsets into the title (library-search.js);
// none, or no title, is just the plain name. Built from nodes, not HTML, so a
// title is never parsed as markup — and the element's textContent is still
// exactly the title, which the checks and the phone layout both read.
export function appendMarkedTitle(parent, title, ranges = null) {
  const text = String(title || "");
  if (!text) { parent.append(document.createTextNode("Untitled file")); return; }
  let at = 0;
  for (const [start, end] of ranges || []) {
    if (start < at || end <= start || end > text.length) continue;
    if (start > at) parent.append(document.createTextNode(text.slice(at, start)));
    const mark = document.createElement("mark");
    mark.className = "my-decks-match";
    mark.textContent = text.slice(start, end);
    parent.append(mark);
    at = end;
  }
  if (at < text.length) parent.append(document.createTextNode(text.slice(at)));
}

// One row for a file stored in the on-device library. `cloudById` (Map or null)
// drives the Sync column — null renders a tentative state before the cloud
// fetch resolves. `ranges`: where a search matched the title, to highlight
// (search results only).
export function buildLocalDeckRow(deck, cloudById = null, categories = webDeckCategories, { ranges = null } = {}) {
  const tr = document.createElement("tr");
  // Tagged here rather than in decorateDeckRow, which only the Tree renderer
  // calls — Grid and Folder view go through renderDeckRowInto and were leaving
  // their rows unclassed, so every `tr.my-deck-row` rule (row hover, the drag
  // cursor, the whole phone layout) silently skipped the default view.
  tr.classList.add("my-deck-row");
  if (deck.id === state.localDeckId) tr.classList.add("is-current-local-deck");
  const sel = deckSelOf(deck, "local");
  const { count, hasNotes } = deckCardInfo(deck, "local");

  const tdTitle = deckTitleCell(deck, "local", ranges);
  const tdCategory = deckFolderCell(deck);

  const tdCount = document.createElement("td");
  tdCount.dataset.label = "Cards";
  // The number lives in its own span so the phone layout can append " cards"
  // to it via ::after and still leave the notes marker last, rather than
  // rendering "24 📝 cards".
  tdCount.append(deckCardCountSpan(count));
  if (hasNotes) {
    tdCount.append(deckNotesMarker());
    tdCount.title = "This file has notes";
  }
  if (deck.pageCount > 0) tdCount.append(deckPagesMarker(deck.pageCount));

  const tdSaved = document.createElement("td");
  tdSaved.dataset.label = "Saved";
  tdSaved.dataset.short = formatLocalDeckSavedDateShort(deck.updatedAt);
  tdSaved.textContent = formatLocalDeckSavedDate(deck.updatedAt);

  const tdActions = document.createElement("td");
  tdActions.dataset.label = "Actions";
  // The flex layout goes on an inner wrapper, not the <td> itself — a table
  // cell with display:flex stops participating in the table's column-track
  // sizing (it gets sized by its flex content instead), which was squeezing
  // this column down to a sliver regardless of its CSS width.
  tdActions.append(buildDeckActions(deck, "local"));

  tr.append(createDeckSelectCell({ ...sel, title: deck.title }), tdTitle, tdCategory, tdCount, tdSaved, deckSyncStatusCell(deck, cloudById), tdActions);
  return tr;
}

// One row for a deck that only exists in the cloud (not yet on this device).
export function buildCloudDeckRow(deck, categories = webDeckCategories, { ranges = null } = {}) {
  const tr = document.createElement("tr");
  tr.classList.add("my-deck-row", "is-cloud-only-deck");
  const sel = deckSelOf(deck, "cloud");
  const { count, hasNotes } = deckCardInfo(deck, "cloud");

  const tdTitle = deckTitleCell(deck, "cloud", ranges);
  const tdCategory = deckFolderCell(deck);

  const tdCount = document.createElement("td");
  tdCount.dataset.label = "Cards";
  tdCount.append(deckCardCountSpan(count));
  if (hasNotes) tdCount.append(deckNotesMarker());
  if (deck.pageCount > 0) tdCount.append(deckPagesMarker(deck.pageCount));

  const tdSaved = document.createElement("td");
  tdSaved.dataset.label = "Saved";
  tdSaved.className = "my-deck-cloud-tag";
  tdSaved.textContent = "☁ Cloud";
  // The phone layout shows data-short in place of the full text.
  tdSaved.dataset.short = "☁ Cloud";
  tdSaved.title = "Only in the cloud — Open downloads it onto this device";

  const status = deckSyncStatus(deck, null, true);
  const tdSync = document.createElement("td");
  tdSync.dataset.label = "Sync";
  tdSync.classList.add("my-deck-sync", status.cls);
  const syncPill = document.createElement("span");
  syncPill.textContent = status.label;
  tdSync.append(syncPill);
  tdSync.title = status.title;

  const tdActions = document.createElement("td");
  tdActions.dataset.label = "Actions";
  tdActions.append(buildDeckActions(deck, "cloud"));

  tr.append(createDeckSelectCell({ ...sel, title: deck.title }), tdTitle, tdCategory, tdCount, tdSaved, tdSync, tdActions);
  return tr;
}
