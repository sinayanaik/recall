// The Hindi of a saved word.
//
// A word saved from the card has it in its answer (./words.js). One saved before
// there was any, or with the Hindi switched off, has it looked up when it is shown or
// exported; its card is not rewritten for it, because that would be an edit to send
// to every device for something each of them can look up.

import { hindiFor, hindiLineFor } from "../dictionary/hindi.js?v=__BUILD__";
import { meaningNumber } from "../dictionary/lookup.js?v=__BUILD__";
import { readWordAnswer, wordKey } from "./words.js?v=__BUILD__";

const lookedUp = new Map(); // the word, its part of speech and meaning → a line, or null
const LOOKUPS_AT_ONCE = 6;

const lookupKey = (card, { pos, meaning }) => `${wordKey(card.question)}\n${pos}\n${meaning}`;

// { formal, everyday, ai, from, formalOnly }; null when there is none; undefined when it has not
// been looked up yet, which readHindiOf does.
export function hindiOfWord(card) {
  const kept = readWordAnswer(card.answer);
  return kept.hindi || lookedUp.get(lookupKey(card, kept));
}

async function findHindi(card, { pos, meaning }) {
  let failed = false;
  const lines = await hindiFor(wordKey(card.question), () => { failed = true; });
  if (failed) return undefined;
  const { number, isMain } = await meaningNumber(card.question, pos, meaning).catch(() => ({ number: 0, isMain: false }));
  // No part of speech: a card rewritten by hand, or a word like "with".
  if (!pos) return lines[0] || null;
  // A meaning that is not one of the dictionary's was written by hand, or came from
  // the online one. The Hindi is given when there is only one thing it can be.
  const own = lines.filter((line) => line.pos === pos);
  return (!number && own.length === 1 ? own[0] : lines[hindiLineFor(lines, pos, number, isMain)]) || null;
}

// Looks up what hindiOfWord does not know yet. Resolves with whether it now knows
// more than it did, which is whether there is anything to paint again.
export async function readHindiOf(cards) {
  const wanted = new Map();
  for (const card of cards) {
    const kept = readWordAnswer(card.answer);
    const key = lookupKey(card, kept);
    if (!kept.hindi && !lookedUp.has(key)) wanted.set(key, [card, kept]);
  }
  const queue = [...wanted];
  let more = false;
  await Promise.all(Array.from({ length: LOOKUPS_AT_ONCE }, async () => {
    while (queue.length) {
      const [key, [card, kept]] = queue.shift();
      const line = await findHindi(card, kept);
      if (line === undefined) continue;
      lookedUp.set(key, line);
      if (line) more = true;
    }
  }));
  return more;
}
