// The parts of a word that the card, the lists of words and Practise all show: how it
// is said, and the Hindi. HTML out, for what the ⚙ has switched on (./settings.js).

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
