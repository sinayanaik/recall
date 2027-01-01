// What counts as a word to look up, and which spellings of it to try.
//
// Text in, text out: no DOM and no network, so the selection bar can ask "is
// this a word?" on every selection for nothing, and tools/dictionary-check.mjs
// can run it in Node. Imports nothing.

// "give up", "hot dog", "in spite of". Past three words it is a sentence, and
// the button would be offering something no dictionary has.
export const LOOKUP_MAX_WORDS = 3;
const LOOKUP_MAX_CHARS = 48;

// The selection as a dictionary would spell it, or "" when it is not a word or a
// short phrase. A selection is never clean: it brings the full stop after it, a
// bracket before it, a curly apostrophe, and — out of a PDF — the hyphen and the
// line break the printer put in the middle of it.
export function cleanLookupText(text) {
  const words = String(text || "")
    .normalize("NFKC") // ﬁ → fi: PDFs set the two letters as one character
    .replace(/\u00ad/g, "") // a soft hyphen says where a word MAY break
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/[\u2010\u2011]/g, "-")
    .replace(/(\p{L})-[ \t]*\r?\n\s*(\p{Ll})/gu, "$1$2")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((word) => word.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ""))
    .filter(Boolean);
  const cleaned = words.join(" ");
  if (!words.length || words.length > LOOKUP_MAX_WORDS || cleaned.length > LOOKUP_MAX_CHARS) return "";
  // A formula, an address, a file name: letters with something else among them.
  if (!words.every((word) => /^\p{L}[\p{L}\p{M}'’.-]*$/u.test(word))) return "";
  // "a", "I", the x of a formula.
  return cleaned.length > 1 ? cleaned : "";
}

// Is the book icon worth showing for this selection?
export function isLookupText(text) {
  const raw = String(text || "");
  // Tested before it is cleaned: this runs on every selection, and a chapter
  // selected whole should cost one length comparison.
  return raw.length <= LOOKUP_MAX_CHARS * 2 && Boolean(cleanLookupText(raw));
}

const VOWEL = /[aeiouy]/;

// What a word may be an inflection of, likeliest first. Guesses, by rule: the
// dictionary says which are words, and the irregular ones ("ran") come from its
// own list (lookup.js).
export function baseFormsOf(word) {
  const forms = [];
  const add = (form) => {
    if (form && form.length > 1 && form !== word && VOWEL.test(form) && !forms.includes(form)) forms.push(form);
  };
  const stem = (ending, { doubled = true, silentE = true } = {}) => {
    const cut = word.slice(0, -ending.length);
    if (cut.length < 2) return;
    // "stopped" → "stop", tried before "stopp"; "falling" keeps both of its own.
    if (doubled && /([b-df-hj-np-tv-z])\1$/.test(cut)) { add(cut); add(cut.slice(0, -1)); }
    else if (silentE && /[^aeiou][aeiouy][^aeiouywx]$|[cgsuvz]$/.test(cut)) { add(`${cut}e`); add(cut); }
    else { add(cut); if (silentE) add(`${cut}e`); }
  };
  if (/'s?$/.test(word)) add(word.replace(/'s?$/, ""));
  if (/ies$/.test(word)) { add(`${word.slice(0, -3)}y`); add(word.slice(0, -1)); }
  else if (/ves$/.test(word)) { add(word.slice(0, -1)); add(`${word.slice(0, -3)}f`); add(`${word.slice(0, -3)}fe`); }
  else if (/(?:[sxz]|[cs]h|o)es$/.test(word)) { add(word.slice(0, -2)); add(word.slice(0, -1)); }
  else if (/[^s']s$/.test(word)) add(word.slice(0, -1));
  if (/ied$/.test(word)) add(`${word.slice(0, -3)}y`);
  else if (/ed$/.test(word)) stem("ed");
  if (/ying$/.test(word)) add(`${word.slice(0, -4)}ie`);
  if (/ing$/.test(word)) stem("ing");
  if (/ier$/.test(word)) add(`${word.slice(0, -3)}y`);
  else if (/er$/.test(word)) stem("er");
  if (/iest$/.test(word)) add(`${word.slice(0, -4)}y`);
  else if (/est$/.test(word)) stem("est");
  return forms;
}

// The spellings of a cleaned selection that are still the same word.
export function spellingsOf(cleaned) {
  const word = String(cleaned || "").toLowerCase();
  const out = [word];
  const add = (form) => { if (form && !out.includes(form)) out.push(form); };
  // "exam-ple": a line-break hyphen that came through with its line break lost.
  // Only after the hyphenated spelling, which "well-being" needs.
  if (word.includes("-")) { add(word.replace(/-/g, "")); add(word.replace(/-/g, " ")); }
  // "naïve", "café": WordNet spells them without.
  add(word.normalize("NFD").replace(/\p{M}/gu, ""));
  return out;
}

// Which file of a dictionary a word is in, as "part-07": by its first two letters.
// Each part begins at the letters listed here and runs up to the next, which makes
// them of a size. "" for what has no letters in it. tools/dictionary-files.mjs files
// the words by this same rule, so a change here is a rebuild of both dictionaries.
const PART_STARTS = "a_ am at bi br ca ch co cp de di du eu fi fr go he ib in ja le ma mi na ol pa pi pr qu re ri sc sh so st su te tr un ve wi".split(" ");

export function dictionaryPartOf(word) {
  const letters = String(word || "").toLowerCase().replace(/[^a-z]/g, "");
  if (!letters) return "";
  const pair = letters.slice(0, 2).padEnd(2, "_");
  const after = PART_STARTS.findIndex((start) => start > pair);
  return `part-${String(after === -1 ? PART_STARTS.length : after).padStart(2, "0")}`;
}
