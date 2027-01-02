// The parts of a word that the card, the lists of words, the word view and Practise all
// show: how it is said, the Hindi, and every meaning. HTML out, for what the ⚙ has
// switched on (./settings.js).

import { escapeHtml } from "../core/text.js?v=__BUILD__";
import { sayIt } from "./say.js?v=__BUILD__";
import { dictionaryShows } from "./settings.js?v=__BUILD__";
import { canSpeak } from "./speak.js?v=__BUILD__";

export function speakerHtml(word) {
  return canSpeak()
    ? `<button type="button" class="dict-speak" data-dict-speak="${escapeHtml(word)}" title="Hear it" aria-label="Hear ${escapeHtml(word)}">&#128266;</button>`
    : "";
}

// इफ़ेमरल · ih-FEM-er-uhl · /ɪˈfɛmɚəl/ — whichever of the three are on, or "".
export function sayHtml(word, ipa) {
  if (!ipa) return "";
  const said = sayIt(word, ipa);
  const parts = [
    said && dictionaryShows("hindiSound") && `<span class="dict-say-hindi" lang="hi">${escapeHtml(said.hindi)}</span>`,
    said && dictionaryShows("englishSound") && `<span class="dict-say-english">${escapeHtml(said.english)}</span>`,
    // With symbols nothing here can read, the symbols are what there is.
    (dictionaryShows("symbols") || (!said && dictionaryShows("englishSound"))) && `<span class="dict-ipa">/${escapeHtml(ipa)}/</span>`
  ].filter(Boolean);
  return parts.length ? `<span class="dict-say">${parts.join('<span class="dict-say-dot" aria-hidden="true">·</span>')}</span>` : "";
}

// One line of Hindi: the formal words, the everyday ones after them, and what there
// is to say about where they are from, which stands next to the words it is about.
// `line` as src/dictionary/hindi.js reads it.
export function hindiLineHtml(line) {
  if (!line || (!line.formal && !line.everyday)) return "";
  const note = [
    line.ai && `<span class="dict-ai" title="Written by an AI: no dictionary here has ${line.everyday && line.formalOnly ? "a formal Hindi word for this" : "this word"}. Check it before you rely on it">AI</span>`,
    line.from && `<span class="dict-borrowed">from <i>${escapeHtml(line.from)}</i></span>`
  ].filter(Boolean).join(" ");
  return [
    line.formal && `<span class="dict-hindi-formal" lang="hi">${escapeHtml(line.formal)}</span>`,
    line.formalOnly && note,
    line.everyday && (line.formal
      ? `<span class="dict-hindi-everyday"><span class="dict-hindi-label">Everyday</span> <span lang="hi">${escapeHtml(line.everyday)}</span></span>`
      : `<span class="dict-hindi-formal is-everyday" lang="hi">${escapeHtml(line.everyday)}</span>`),
    !line.formalOnly && note
  ].filter(Boolean).join(" ");
}

// The same in a line of a list: the formal words, or the everyday where there are none.
export function shortHindiHtml(line) {
  const words = line?.formal || line?.everyday;
  return words ? `<span class="qw-hindi-words" lang="hi">${escapeHtml(words)}</span>${line.ai && (line.formal || !line.formalOnly) ? ` <span class="dict-ai" title="Written by an AI. Check it before you rely on it">AI</span>` : ""}` : "";
}

// ── Every meaning ───────────────────────────────────────────────────────────

export const FITS_MARK = `<span class="dict-fits">&#10003; Fits here</span>`;

// One meaning, { pos, hindi, meaning, example, synonyms }: its Hindi, its English, and what
// goes with that.
export function meaningHtml({ hindi, meaning, example, synonyms }) {
  const said = dictionaryShows("hindi") ? hindiLineHtml(hindi) : "";
  return [
    said && `<span class="dict-hindi">${said}</span>`,
    meaning && `<span class="dict-meaning">${escapeHtml(meaning)}</span>`,
    example && `<span class="dict-example">&ldquo;${escapeHtml(example)}&rdquo;</span>`,
    synonyms && `<span class="dict-also">Also: ${escapeHtml(synonyms)}</span>`
  ].filter(Boolean).join("");
}

// Meanings under their parts of speech, in the order they are in, and numbered in each.
// `drawOne(meaning, at, number)` draws one; `at` is its place in the list given, and
// `number` is 0 where there is nothing to tell it from. Hindi that goes with none of the
// English is after it, and headed so.
export function meaningGroupsHtml(meanings, drawOne) {
  const shown = meanings.map((each, at) => ({ each, at })).filter(({ each }) => each.meaning || (dictionaryShows("hindi") && each.hindi));
  const more = `<p class="dict-more">More Hindi for this word</p>`;
  return [...new Set(shown.map(({ each }) => each.pos))].map((pos, p) => {
    const own = shown.filter(({ each }) => each.pos === pos);
    const withEnglish = own.filter(({ each }) => each.meaning);
    const hindiOnly = own.filter(({ each }) => !each.meaning);
    return (pos ? `<h3 class="dict-pos">${escapeHtml(pos)}</h3>` : p ? more : "")
      + withEnglish.map(({ each, at }, i) => drawOne(each, at, withEnglish.length > 1 ? i + 1 : 0)).join("")
      + (hindiOnly.length && withEnglish.length && pos ? more : "")
      + hindiOnly.map(({ each, at }) => drawOne(each, at, 0)).join("");
  }).join("");
}

// All of a saved word's meanings, to be read: the one that fits the sentence by itself at
// the top, where there is one, and then the rest.
export function wordMeaningsHtml(meanings) {
  const [first] = meanings;
  const drawOne = (each, at, number) => `<div class="dict-read${number ? " is-numbered" : ""}">${number ? `<span class="dict-number">${number}</span>` : ""}${meaningHtml(each)}</div>`;
  if (!first?.fits || meanings.length < 2) return meaningGroupsHtml(meanings, drawOne);
  return `<div class="dict-read is-fit">${FITS_MARK}${first.pos ? `<span class="dict-fit-pos">${escapeHtml(first.pos)}</span>` : ""}${meaningHtml(first)}</div>${meaningGroupsHtml(meanings.slice(1), drawOne)}`;
}
