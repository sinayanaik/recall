// One word, met in many files.
//
// A word is kept once, so that Learning or Mastered is one answer. But it is met
// again — in another chapter, another subject — and each file has to be able to
// list it. So a word has places: the one it was saved from, which is its note's own
// link and the sentence in its answer, and any number of others.
//
// The others are in the same bag as every note's link, meta.noteAnchors, which
// already syncs, is backed up and is merged key by key, so there is nothing for
// anyone to run on their database. A note's own link is under its id; another place
// is under its id, an @ and a few letters of its own:
//
//   card-17…-ab12           the link the word was saved with
//   card-17…-ab12@k3f9x2    one more: the same fields, and `sentence`
//   card-17…-ab12@0         { removed: true } — the first is not to be listed
//
// Two devices can add places to one word without either losing the other's. Taking
// one away is a record in meta.quickNotesDeleted under the same key, as a note's is,
// and a key is never used twice. The first place cannot go that way — an old record
// is thrown out in the end, and the link with it gone would be back — so it is
// marked instead, which is another thing that is only ever added.
//
// Whoever deletes, restores or renumbers notes has to take the @ keys along:
// anchorOwner says whose a key is. Plain data in, plain data out; imports nothing.

const PLACE_SEPARATOR = "@";
const FIRST_PLACE = "0";

// The id of the note a key in meta.noteAnchors belongs to.
export const anchorOwner = (key) => String(key).split(PLACE_SEPARATOR)[0];

// The same key under another note id, for a copy of the file whose notes get new ids.
export function anchorKeyFor(key, newId) {
  return `${newId}${String(key).slice(anchorOwner(key).length)}`;
}

export const newPlaceKey = (cardId) => `${cardId}${PLACE_SEPARATOR}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const firstPlaceKey = (cardId) => `${cardId}${PLACE_SEPARATOR}${FIRST_PLACE}`;

// Takes the links of deleted notes out of a bag of them: a deleted note's own and
// every place under it, or the one place whose own key is in the record.
export function withoutDeletedAnchors(anchors, deletedIds) {
  const deleted = deletedIds instanceof Set ? deletedIds : new Set(Object.keys(deletedIds || {}));
  if (!deleted.size) return anchors;
  return Object.fromEntries(Object.entries(anchors || {}).filter(([key]) => !deleted.has(key) && !deleted.has(anchorOwner(key))));
}

// The @ keys of a bag, by note: Map(id → { key: place }).
export function extraPlacesByNote(anchors) {
  const out = new Map();
  for (const [key, place] of Object.entries(anchors || {})) {
    const id = anchorOwner(key);
    if (id === key || !place || typeof place !== "object") continue;
    if (!out.has(id)) out.set(id, {});
    out.get(id)[key] = place;
  }
  return out;
}

// Every place of a word, the first first: [{ key, anchor, sentence }]. `card` is the
// board's (src/quick-notes/board.js); `firstSentence` is the one in its answer.
export function wordPlacesOf(card, firstSentence = null) {
  const extra = card?.places || {};
  const places = [];
  if (card?.noteAnchor && !extra[firstPlaceKey(card.id)]?.removed) places.push({ key: String(card.id), anchor: card.noteAnchor, sentence: firstSentence });
  for (const [key, place] of Object.entries(extra)) {
    if (!place.removed) places.push({ key, anchor: place, sentence: place.sentence || null });
  }
  return places;
}
