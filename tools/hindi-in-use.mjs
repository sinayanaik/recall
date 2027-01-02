// Is this a word of Hindi, or one that an AI made up?
//
// An AI asked for the Hindi of "address" wrote निवास-संकेत, and for "window" वातायन: put
// together from Sanskrit by rule, and said by nobody. Asked whether they were right, it
// said that they were. So it is not asked. A word that it wrote for the dictionary is
// shown only if people are known to write it: it is in tools/hindi-in-use.txt, or one of
// the dictionaries made by people has it.
//
// Used by tools/build-hindi.mjs, which drops the others, and by tools/dictionary-check.mjs.
// Nothing here ships to the browser.

import { readFileSync } from "node:fs";

// अंग्रेज़ी and अंग्रेजी, सम्बन्ध and संबंध, प्रकाश-संश्लेषण and प्रकाश संश्लेषण: one word.
export const sameWordKey = (term) => term.normalize("NFD").replace(/\u093c/g, "").replace(/[ङञणनम]\u094d(?=[क-म])/g, "\u0902").replace(/\u0901/g, "\u0902").replace(/[\s\-]/g, "");

const IN_USE = new Set(readFileSync(new URL("./hindi-in-use.txt", import.meta.url), "utf8").split("\n").filter((line) => line && !line.startsWith("#")).map(sameWordKey));

// What Hindi goes on making words with. On a word that is in use, the whole is one that a
// reader knows; the lists, which are of the commonest words, have few of them.
const LIVE_ENDINGS = ["पूर्वक", "ता", "संबंधी", "सम्बन्धी", "रहित", "हीन", "युक्त", "जनक", "वादी", "वाद"].map(sameWordKey);
const MAX_WORDS = 6;

// फली and फलियाँ, झल्लाना and झल्लाकर, मँगाना and मँगाया: what a word is without the ending
// that a sentence gives it. "" for a word too short to tell.
const ENDINGS = ["ियों", "ियाँ", "ाकर", "ाया", "ाये", "ाना", "ाने", "ाने", "ाए", "ाई", "ाओं", "ाएँ", "कर", "ना", "ने", "नी", "ता", "ते", "ती", "ों", "ें", "ा", "ी", "े", "ो"]
  .map(sameWordKey).sort((a, b) => b.length - a.length);
function stemKey(key) {
  const ending = ENDINGS.find((each) => key.endsWith(each));
  const stem = ending ? key.slice(0, -ending.length) : key;
  return stem.replace(/[^\u0904-\u0939]/g, "").length >= 2 ? stem : "";
}
const STEMS_IN_USE = new Set([...IN_USE].map(stemKey).filter(Boolean));

// `dictionaries` says whether those made by people have a word, asked with its sameWordKey:
// a Set, or anything with a has().
export function isInUse(term, dictionaries = new Set()) {
  const has = (text) => { const key = sameWordKey(text); return IN_USE.has(key) || dictionaries.has(key); };
  const isWord = (word) => has(word) || (!word.includes("-") && STEMS_IN_USE.has(stemKey(sameWordKey(word)))) || LIVE_ENDINGS.some((ending) => {
    const key = sameWordKey(word);
    return key.endsWith(ending) && key.length - ending.length >= 3 && has(key.slice(0, -ending.length));
  });
  if (has(term)) return true;
  // A hyphen is how the made-up ones are put together, so what has one has to be known as
  // it stands. Words with spaces between them say what they say.
  const words = term.replace(/[()/!]/g, " ").split(/\s+/).filter(Boolean);
  return words.length > 0 && words.length <= MAX_WORDS && words.every(isWord);
}
