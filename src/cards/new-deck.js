// Creating a deck, in the library or in a folder.

import { closeAllCardsPanel } from "./all-cards-edit.js?v=__BUILD__";
import { hasActiveDeck } from "./card-status.js?v=__BUILD__";
import { showCard } from "./card-view.js?v=__BUILD__";
import { resetStudyDeck } from "./study.js?v=__BUILD__";
import { defaultDeckCategory } from "../core/constants.js?v=__BUILD__";
import { state } from "../core/state.js?v=__BUILD__";
import { normalizeDeckCategory } from "../library/folders.js?v=__BUILD__";
import { saveDeckToLibrary } from "../library/local-library.js?v=__BUILD__";
import { deckStoreUnreadable, flushPendingDeckAutosaveSync, scheduleDeckAutosave } from "../storage/deck-store.js?v=__BUILD__";
import { deckAutosaveStorageFailed, setDeckAutosaveStorageFailed } from "../storage/quota.js?v=__BUILD__";
import { closeImportPanel, closeMyDecksPanel } from "../ui/deck-header.js?v=__BUILD__";
import { setStatus, showConfirmModal, showPromptModal, showToast } from "../ui/feedback.js?v=__BUILD__";
import { commitEditIfActive } from "../ui/edit-mode.js?v=__BUILD__";
import { setViewMode } from "../ui/view-mode.js?v=__BUILD__";
import { hideHome } from "../ui/home-state.js?v=__BUILD__";

// The open file's last edit, written down before the file is replaced. An
// autosave waits 400ms after an edit (and 15s after a change of reading
// position), and doCreate below empties `state` — so whatever was still waiting
// used to be dropped, and the timer then fired on the new file instead.
//
// Synchronous on purpose: createNewDeck finishes in the tick it is called in,
// and its callers go straight on to fill the new file.
function saveOpenDeckBeforeReplacing() {
  // A card still in its raw editor has its text only in the textarea.
  if (commitEditIfActive()) scheduleDeckAutosave();
  flushPendingDeckAutosaveSync();
}

// What New File asks when a file is open. It says the open file is saved only
// when that is so, and warns only when it is not.
function newDeckQuestion() {
  const open = state.deckTitle ? `"${state.deckTitle}"` : "the open file";
  if (deckAutosaveStorageFailed || deckStoreUnreadable) {
    return `Create a new file? This device could not save your latest changes to ${open}, so they will be lost.`;
  }
  if (!state.localDeckId && !state.folderDeck) return "Create a new file?";
  return `Create a new file? ${open[0].toUpperCase()}${open.slice(1)} is saved, and stays in My Files.`;
}

export function createNewDeck({ title = "New File", category = defaultDeckCategory, notesMode = false } = {}) {
  const name = String(title || "New File").trim() || "New File";
  const cat = normalizeDeckCategory(category);
  const doCreate = () => {
    saveOpenDeckBeforeReplacing();
    setDeckAutosaveStorageFailed(false);
    state.deckId = null;
    // Detach from any previously-loaded library entry so this new deck saves as
    // its own entry rather than overwriting the deck that was just open.
    state.localDeckId = null;
    // …and out of folder-as-one-deck mode, or this deck's first save would be
    // routed into the member decks of the folder that was being read.
    state.folderDeck = null;
    state.deckTitle = name;
    state.deckCategory = cat;
    state.notes = "";
    state.sourceTitle = name;
    state.importTitleHint = name;
    state.masterCards = [];
    resetStudyDeck(state.masterCards);
    setViewMode(notesMode ? "notes" : "cards");
    closeImportPanel();
    closeAllCardsPanel();
    // The new deck is what goes on screen, even over a home screen that was
    // opened on purpose.
    hideHome();
    showCard();
    setStatus("Created new file.");
    // Into the library NOW, empty as it is. It used to wait for the first card
    // or line of notes, so a file made and left empty (to fill in later, or on
    // another device) vanished on reload and never reached the cloud. The save
    // starts the usual post-edit sync, which pushes it like any other file.
    saveDeckToLibrary({ silent: true, allowEmpty: true }).catch((error) => {
      console.warn("Could not save the new file", error);
    });
  };
  if (hasActiveDeck()) {
    showConfirmModal(newDeckQuestion(), doCreate, { confirmLabel: "Create New" });
  } else {
    doCreate();
  }
}

// Creates a deck inside a folder from the My Decks library: prompts for a title,
// files it under `folderPath`, closes the panel, and drops the user into the new
// deck in notes mode ready to write. The deck is filed under `folderPath` (set on
// state.deckCategory) and saved to the library at once, empty, by
// createNewDeck — and from there synced like any other file.
export function newDeckInFolder(folderPath = "") {
  const cat = normalizeDeckCategory(folderPath);
  const where = cat === defaultDeckCategory ? "" : ` in "${cat}"`;
  showPromptModal("New file", `Name your new file${where}. Start adding notes and cards right away.`, "", (title) => {
    // Empty field, "New Deck" placeholder — falls back to that indicative name
    // if left blank, so the field never needs clearing before typing.
    const name = String(title || "").trim() || "New File";
    createNewDeck({ title: name, category: cat, notesMode: true });
    closeMyDecksPanel();
    showToast(`New file "${name}"${where} created`);
  }, { placeholder: "New File" });
}
