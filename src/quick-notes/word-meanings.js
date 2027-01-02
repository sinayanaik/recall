// Everything a saved word means.
//
// A word saved from the card has all of it in its answer (./words.js). One saved when
// only one meaning was kept, or before there was any Hindi, or with the Hindi switched
// off, has the rest looked up when it is shown or exported; its card is not rewritten for
// it, because that would be an edit to send to every device for something each of them
// can look up.

import { hindiFor, hindiLineFor, meaningsWithHindi } from "../dictionary/hindi.js?v=__BUILD__";
import { sensesOf } from "../dictionary/lookup.js?v=__BUILD__";
import { filledFrom, findMeaning, isSameHindi, meaningsKept, readWordAnswer, wordKey } from "./words.js?v=__BUILD__";

const lookedUp = new Map(); // the word → { senses, lines }, as the dictionary has it
const LOOKUPS_AT_ONCE = 6;

// The Hindi of the one meaning a card has. A meaning that is not one of the dictionary's
// was written by hand, or came from the online one: it is given Hindi when there is only
// one thing that can be.
function findHindi({ pos, meaning }, { senses, lines }) {
  // No part of speech: a card rewritten by hand, or a word like "with".
  if (!pos) return lines[0] || null;
  const at = senses.findIndex((sense) => sense.pos === pos && sense.meaning === meaning);
  const own = lines.filter((line) => line.pos === pos);
  if (at === -1 && own.length === 1) return own[0];
  return lines[hindiLineFor(lines, pos, at + 1, at !== -1 && at === senses.findIndex((sense) => sense.pos === pos))] || null;
}

// The Hindi of a word's first meaning: { formal, everyday, ai, from, formalOnly }; null when
// there is none; undefined when it has not been looked up yet, which readHindiOf does.
export function hindiOfWord(card) {
  const kept = readWordAnswer(card.answer);
  if (kept.hindi) return kept.hindi;
  const known = lookedUp.get(wordKey(card.question));
  return known && findHindi(kept, known);
}

// Every meaning of a word, the first first, as far as is known: what its card has, and what
// has been looked up for it (readMeaningsOf). `fits` on the first says that somebody
// chose it: marked it, or picked it when a word was kept with one meaning only.
export function meaningsOfWord(card) {
  const kept = readWordAnswer(card.answer);
  const mine = meaningsKept(kept);
  const known = lookedUp.get(wordKey(card.question));
  const all = known ? withDictionary(kept, mine, meaningsWithHindi(known.senses, known.lines), known) : mine;
  return all.map((each, i) => ({ ...each, fits: i === 0 && Boolean(kept.fits || each.fits) }));
}

function withDictionary(kept, mine, theirs, known) {
  // Saved with all of them: only the Hindi can be missing, if it was switched off then.
  if (kept.more.length) return mine.map((each) => (each.hindi ? each : { ...each, hindi: theirs[findMeaning(theirs, each)]?.hindi || null }));
  const [only] = mine;
  if (!only) return theirs;
  const first = { ...only, hindi: only.hindi || findHindi(only, known) };
  const at = findMeaning(theirs, first);
  // Somebody's own words: nothing is added to them.
  if (at === -1) return [first];
  // The Hindi it was kept with can be a line that is a meaning by itself there.
  const others = theirs.filter((other, i) => i !== at && (other.meaning || !isSameHindi(other.hindi, first.hindi)));
  return [{ ...filledFrom(first, theirs[at]), fits: at > 0 }, ...others];
}

async function readWords(cards, isWanted) {
  const wanted = new Set();
  for (const card of cards) {
    const word = wordKey(card.question);
    if (word && !lookedUp.has(word) && isWanted(readWordAnswer(card.answer))) wanted.add(word);
  }
  const queue = [...wanted];
  let more = false;
  await Promise.all(Array.from({ length: LOOKUPS_AT_ONCE }, async () => {
    while (queue.length) {
      const word = queue.shift();
      let failed = false;
      const [senses, lines] = await Promise.all([
        sensesOf(word).catch(() => { failed = true; return []; }),
        hindiFor(word, () => { failed = true; })
      ]);
      // Asked again the next time, and until then the card is what there is.
      if (failed) continue;
      lookedUp.set(word, { senses, lines });
      if (senses.length || lines.length) more = true;
    }
  }));
  return more;
}

// Looks up what hindiOfWord does not know yet. Resolves with whether there can be anything
// to paint again.
export const readHindiOf = (cards) => readWords(cards, (kept) => !kept.hindi);

// The same for meaningsOfWord.
export const readMeaningsOf = (cards) => readWords(cards, (kept) => !kept.more.length || meaningsKept(kept).some((each) => !each.hindi));
