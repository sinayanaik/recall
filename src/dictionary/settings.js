// What the dictionary shows: the ⚙ on its card.
//
// Per device, like Search prefix (src/ui/web-search.js), and carried in a library
// backup (BACKED_UP_SETTINGS_KEYS in src/backup/archive-format.js). Kept as what was
// changed rather than as all of it, so a part added later arrives switched the way
// it is meant to be. Imports nothing.

export const DICTIONARY_SHOW_KEY = "recall:dictionaryShow-v1";

// [name, what the switch says, on to begin with]
export const DICTIONARY_PARTS = [
  ["hindi", "Hindi meaning", true],
  ["hindiSound", "How to say it, in Hindi", true],
  ["englishSound", "How to say it, in English", true],
  ["symbols", "Phonetic symbols", false],
  ["marks", "Underline saved words in files", true]
];

const showListeners = new Set();
let unsavedShow = null; // where storage refuses to keep it, until the page closes

function changedShow() {
  if (unsavedShow) return unsavedShow;
  try {
    const kept = JSON.parse(localStorage.getItem(DICTIONARY_SHOW_KEY) || "null");
    return kept && typeof kept === "object" ? kept : {};
  } catch {
    return {};
  }
}

export function dictionaryShows(part) {
  const changed = changedShow()[part];
  return typeof changed === "boolean" ? changed : Boolean(DICTIONARY_PARTS.find(([name]) => name === part)?.[2]);
}

export function setDictionaryShows(part, on) {
  const next = { ...changedShow(), [part]: Boolean(on) };
  try {
    localStorage.setItem(DICTIONARY_SHOW_KEY, JSON.stringify(next));
    unsavedShow = null;
  } catch {
    unsavedShow = next;
  }
  for (const listener of showListeners) listener(part, Boolean(on));
}

export function onDictionaryShowsChange(listener) {
  showListeners.add(listener);
}
