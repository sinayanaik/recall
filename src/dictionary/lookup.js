// Looking a word up.
//
// The dictionary comes with the app: WordNet 3.1 for the meanings, CMUdict for
// how a word is said, in the files of dictionary/en-2/ (tools/build-dictionary.mjs
// makes them; files.js fetches and keeps them). The Hindi beside it is hindi.js.
//
// Only a word that is not in there is asked for online, from dictionaryapi.dev
// (Wiktionary's words, no key). That word is all that is sent: not the
// sentence it was in, and nothing about the file.

import { dictionaryFolder } from "./files.js?v=__BUILD__";
import { baseFormsOf, cleanLookupText, spellingsOf } from "./lookup-text.js?v=__BUILD__";

// The edition of the files: the name of their folder and, with that, of their cache.
// A rebuilt dictionary is a new name, and the old one's files go with the old name.
// sw.js and the folder's own index say the same; tools/dictionary-check.mjs fails when
// the three part ways.
export const DICTIONARY_EDITION = "en-2";
export const DICTIONARY_CACHE_NAME = `recall-dictionary-${DICTIONARY_EDITION}`;
// Asked only for a word that is not in the files above. "" turns it off.
export const ONLINE_DICTIONARY = "https://api.dictionaryapi.dev/api/v2/entries/en/";

const ONLINE_TIMEOUT_MS = 7000;

const POS_NAMES = { n: "noun", v: "verb", a: "adjective", r: "adverb" };

export const englishFiles = dictionaryFolder(DICTIONARY_EDITION, DICTIONARY_CACHE_NAME);

// As it will be kept: a saved meaning is found again here by its words.
const tidySense = (text) => String(text || "").replace(/\s+/g, " ").trim();

function readEntry(word, row) {
  const [ipa, ...rest] = row;
  return {
    word,
    ipa: ipa || "",
    senses: rest.filter(Array.isArray).map(([pos, meaning, example, synonyms]) => ({
      pos: POS_NAMES[pos] || "", meaning: tidySense(meaning), example: tidySense(example), synonyms: tidySense(synonyms)
    }))
  };
}

// The entries for one exact spelling: its own, and the one it is an irregular
// form of. "found" is a verb of its own and also find's past — and in a book it
// is nearly always the second.
async function wordEntriesFor(word) {
  const row = await englishFiles.rowFor(word);
  if (row === undefined) return [];
  const bases = typeof row === "string" ? [row] : row.filter((part, i) => i > 0 && typeof part === "string");
  const entries = [];
  for (const base of bases) {
    const baseRow = await englishFiles.rowFor(base);
    if (Array.isArray(baseRow)) entries.push(readEntry(base, baseRow));
  }
  if (Array.isArray(row)) entries.push(readEntry(word, row));
  return entries;
}

async function findHere(cleaned) {
  for (const spelling of spellingsOf(cleaned)) {
    const exact = await wordEntriesFor(spelling);
    if (exact.length) return exact;
    const words = spelling.split(" ");
    // In a phrase it is the first word that is conjugated ("gave up") and the
    // last that is counted ("hot dogs").
    for (const at of words.length > 1 ? [0, words.length - 1] : [0]) {
      const forms = baseFormsOf(words[at]);
      if (words.length > 1) for (const entry of await wordEntriesFor(words[at])) if (entry.word !== words[at]) forms.unshift(entry.word);
      for (const form of forms) {
        const found = await wordEntriesFor(words.map((w, i) => (i === at ? form : w)).join(" "));
        if (found.length) return found;
      }
    }
  }
  return [];
}

// The meanings of a word as the dictionary spells it, for one that is saved already: [] when
// it is not in the files. Nothing is asked online.
export async function sensesOf(word) {
  const row = await englishFiles.rowFor(String(word || "").toLowerCase());
  return Array.isArray(row) ? readEntry(word, row).senses : [];
}

async function findOnline(cleaned) {
  const response = await fetch(ONLINE_DICTIONARY + encodeURIComponent(cleaned.toLowerCase()), {
    signal: AbortSignal.timeout(ONLINE_TIMEOUT_MS),
    credentials: "omit",
    referrerPolicy: "no-referrer"
  });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(`online dictionary: ${response.status}`);
  const answer = await response.json();
  if (!Array.isArray(answer)) return [];
  return answer.map((entry) => ({
    word: String(entry?.word || cleaned),
    ipa: String(entry?.phonetic || entry?.phonetics?.find((p) => p?.text)?.text || "").replace(/^[/[]+|[\]/]+$/g, ""),
    senses: (Array.isArray(entry?.meanings) ? entry.meanings : []).flatMap((group) => (Array.isArray(group?.definitions) ? group.definitions : [])
      .slice(0, 4)
      .filter((d) => d?.definition)
      .map((d) => ({
        pos: tidySense(group.partOfSpeech),
        meaning: tidySense(d.definition),
        example: tidySense(d.example),
        synonyms: tidySense((Array.isArray(d.synonyms) ? d.synonyms : []).slice(0, 4).join(", "))
      })))
  })).filter((entry) => entry.senses.length);
}

// { asked, entries, from: "here" | "online" | "",
//   problem: "" | why this device's own could not be read (files.js) | "online-unreachable" }
//
// No entries and no problem means nobody has the word. A problem means it could
// not be found out — those are different things to tell someone.
//
// In two steps, because the second can take seconds and the card has something to
// show meanwhile: what this device has, and then, where that is nothing, what the
// online dictionary has.
export async function lookUpHere(text) {
  const asked = cleanLookupText(text);
  const answer = { asked, entries: [], from: "", problem: "" };
  if (!asked) return answer;
  try {
    answer.entries = await findHere(asked);
    if (answer.entries.length) answer.from = "here";
  } catch (error) {
    console.warn("Could not read the dictionary", error);
    answer.problem = error.why || "failed";
  }
  return answer;
}

// Whether lookUpOnline could add anything to what lookUpHere found.
export const canAskOnline = ({ asked, entries }) => Boolean(asked && !entries.length && ONLINE_DICTIONARY && navigator.onLine);

export async function lookUpOnline(here) {
  const answer = { ...here };
  if (!here.asked || here.entries.length || !ONLINE_DICTIONARY) return answer;
  if (!navigator.onLine) return { ...answer, problem: here.problem || "online-unreachable" };
  try {
    answer.entries = await findOnline(here.asked);
    return answer.entries.length ? { ...answer, from: "online", problem: "" } : answer;
  } catch (error) {
    console.warn("Could not ask the online dictionary", error);
    return { ...answer, problem: here.problem || "online-unreachable" };
  }
}

export const lookUp = async (text) => lookUpOnline(await lookUpHere(text));
