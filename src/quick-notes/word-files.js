// Which file a word was met in, as this device knows that file now.
//
// A place (./word-places.js) has the file's ids and the name it had when the word
// was saved. The ids are what is asked, so a file that has been renamed keeps its
// words, and the name shown is today's. A file that is not on this device — deleted,
// or never opened here — is still a file with words in it, under the name it had.

import { readLocalDeckIndex } from "../library/local-library.js?v=__BUILD__";
import { openFileAnchor } from "../notes/anchors.js?v=__BUILD__";
import { noteLinkEntryMatchesId } from "../render/note-links.js?v=__BUILD__";
import { getQuickNotesDeckId } from "./categories.js?v=__BUILD__";
import { wordPlacesOf } from "./word-places.js?v=__BUILD__";
import { readWordAnswer } from "./words.js?v=__BUILD__";

// Finds files by a place, reading the list of them once for however many are asked.
// The quick notes file is not one: its words are in it already, whatever file they
// were met in.
export function fileFinder(index = readLocalDeckIndex()) {
  const found = new Map();
  const quickNotes = getQuickNotesDeckId();
  const quickNotesHere = quickNotes && index.find((entry) => entry.deckId === quickNotes)?.id;
  const look = ({ deckLocalId, deckId, deckTitle }) => {
    const answersTo = (entry, id) => Boolean(id) && noteLinkEntryMatchesId({ localId: entry.id, deckId: entry.deckId, aliasIds: entry.linkIds }, id);
    const entry = index.find((e) => deckLocalId && e.id === deckLocalId)
      || index.find((e) => deckId && e.deckId === deckId)
      || index.find((e) => answersTo(e, deckLocalId) || answersTo(e, deckId));
    if (entry) return { key: `here:${entry.id}`, title: entry.title || deckTitle || "Untitled file" };
    return { key: `away:${deckId || deckLocalId || deckTitle}`, title: deckTitle || "A file not on this device" };
  };
  // { key, title } of the file a place is in, or null for a word met outside any.
  return (anchor) => {
    if (!anchor || !(anchor.deckLocalId || anchor.deckId || anchor.deckTitle)) return null;
    if (quickNotes && (anchor.deckId === quickNotes || (quickNotesHere && anchor.deckLocalId === quickNotesHere))) return null;
    const asked = `${anchor.deckLocalId || ""}|${anchor.deckId || ""}|${anchor.deckTitle || ""}`;
    if (!found.has(asked)) found.set(asked, look(anchor));
    return found.get(asked);
  };
}

// The open file, in the same terms, or null.
export const openFile = (find = fileFinder()) => find(openFileAnchor());

// The places of a word, each with its file, and one for each file: two devices that
// were both offline can have added the same one. [{ key, anchor, sentence, file }]
export function placesWithFiles(card, find = fileFinder()) {
  const seen = new Set();
  return wordPlacesOf(card, readWordAnswer(card.answer).sentence)
    .map((place) => ({ ...place, file: find(place.anchor) }))
    .filter(({ file }) => !file || (!seen.has(file.key) && seen.add(file.key)));
}
