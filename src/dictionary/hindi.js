// The Hindi for an English word.
//
// From dictionary/hi-3/, which tools/build-hindi.mjs makes and describes. The
// formal, Sanskrit-derived words and the everyday ones are kept apart, and a line
// says so when it is not a dictionary's own answer: written by an AI, or borrowed
// from a word that means the same. It can be so of the formal words alone, beside
// everyday ones that are a dictionary's.
//
// Nothing waits for this. The English is shown as soon as it is found, and a Hindi
// file that cannot be had leaves the card as it would be without one.

import { dictionaryFolder } from "./files.js?v=__BUILD__";
import { baseFormsOf, cleanLookupText, spellingsOf } from "./lookup-text.js?v=__BUILD__";

// As for the English: sw.js and the folder's own index say the same, and
// tools/dictionary-check.mjs fails when they part ways.
export const HINDI_EDITION = "hi-3";
export const HINDI_CACHE_NAME = `recall-dictionary-${HINDI_EDITION}`;
export const hindiFiles = dictionaryFolder(HINDI_EDITION, HINDI_CACHE_NAME);

const HINDI_POS = { n: "noun", v: "verb", a: "adjective", r: "adverb" };

// One line of Hindi: { pos, formal, everyday, hint, sense, ai, from, formalOnly }.
//   sense       which of the English entry's meanings it is for, from 1; 0 = not known
//   from        the word it was borrowed from, or ""
//   formalOnly  `ai` and `from` are about the formal words, and not the everyday ones
export function readHindiRow(row) {
  return (Array.isArray(row) ? row : []).map(([pos, formal = "", everyday = "", hint = "", sense = 0, note = ""]) => ({
    pos: HINDI_POS[pos] || "", formal, everyday, hint, sense,
    ai: /^(?:f:)?ai/.test(note), from: note.split("=")[1] || "", formalOnly: note.startsWith("f:")
  }));
}

// The Hindi for a word as the dictionary spells it. [] when there is none, and when
// it could not be read — the second is for the caller to know, through
// `onProblem(why)` (files.js has the whys).
export async function hindiFor(word, onProblem = () => {}) {
  try {
    return readHindiRow(await hindiFiles.rowFor(String(word || "").toLowerCase()));
  } catch (error) {
    console.warn("Could not read the Hindi dictionary", error);
    onProblem(error.why || "failed");
    return [];
  }
}

// The Hindi for a selection no English entry was found for ("with", "Monday"):
// { word, lines } for the first spelling or form of it that has any, or null.
export async function hindiForText(text, onProblem) {
  const cleaned = cleanLookupText(text);
  for (const spelling of cleaned ? spellingsOf(cleaned) : []) {
    for (const word of [spelling, ...(spelling.includes(" ") ? [] : baseFormsOf(spelling))]) {
      const lines = await hindiFor(word, onProblem);
      if (lines.length) return { word, lines };
    }
  }
  return null;
}

// Which line goes with a meaning. The one made for it. Else, for a word's main meaning
// (`isMain`: the first of its part of speech), the main line for the word at large: two
// dictionaries divide "light" differently, and begin with the same thing. A line made
// for another meaning is taken only when there is no other. Else, where no line of that
// part of speech is tied to any meaning, the first of them.
// -1 when there is none of those, which is said rather than guessed at.
//
// The Hindi of "with" and "because" has no part of speech, and the online dictionary's
// English has one: those lines are for a preposition, a conjunction and the like. An
// adverb has them only when the word has no others, and a noun never: "with" is a twig too.
export function hindiLineFor(lines, pos, senseNumber, isMain = false) {
  const named = lines.filter((line) => line.pos === pos);
  const takesUnnamed = !named.length && !["noun", "verb", "adjective"].includes(pos) && (pos !== "adverb" || lines.every((line) => !line.pos));
  const own = takesUnnamed ? lines.filter((line) => !line.pos) : named;
  const line = own.find((each) => each.sense === senseNumber && senseNumber)
    || (isMain || own.every((each) => !each.sense) ? own.find((each) => !each.sense) || own[0] : null);
  return lines.indexOf(line);
}

// Every meaning of a word, each with its Hindi: [{ pos, hindi, meaning, example, synonyms }],
// the English dictionary's in its order, and after them the Hindi that goes with none of
// them, which is a meaning by itself. Every line is in it once. This is what the card
// shows and what Save word keeps (src/quick-notes/words.js).
//
// A line no source ties to a meaning goes with the first of its part of speech, if that
// has none of its own, and with no other: see hindiLineFor.
export function meaningsWithHindi(senses, lines) {
  const used = new Set();
  const said = ({ formal, everyday, ai, from, formalOnly }) => ({ formal, everyday, ai, from, formalOnly });
  const meanings = senses.map(({ pos, meaning, example = "", synonyms = "" }, s) => {
    const line = lines[hindiLineFor(lines, pos, s + 1, s === senses.findIndex((sense) => sense.pos === pos))];
    const isIts = line && !used.has(line) && (line.sense === s + 1 || !line.sense);
    if (isIts) used.add(line);
    return { pos, hindi: isIts && (line.formal || line.everyday) ? said(line) : null, meaning, example, synonyms };
  });
  const others = lines.filter((line) => !used.has(line)).map((line) => ({ pos: line.pos, hindi: said(line), meaning: line.hint, example: "", synonyms: "" }));
  return [...meanings, ...others];
}
