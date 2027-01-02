// Words: what the dictionary saved, kept where the quick notes are.
//
// A word is a card in the quick notes file, like a pin: the question is the word
// and the answer is everything it means and the sentence it was met in. That is the
// whole storage. It syncs, is backed up, keeps its link to where it was found
// and can be deleted with Undo because a quick note can — no table of its own,
// and no SQL for anyone to run.
//
// Two fields say what it is:
//
//   category  WORD_CATEGORY, a name no category can have (theirs start qc_)
//   status    "known" once Mastered; anything else is still being learnt. The
//             same field a card's Known goes in, so a word studied in Cards and
//             one practised on the board agree.
//
// Text in, text out. Saving is saveQuickNote's (board.js) and changing one is
// patchQuickNote's (store.js).

export const WORD_CATEGORY = "qn:words";

export function isWordCard(card) {
  return String(card?.category || "") === WORD_CATEGORY;
}

export function isMastered(card) {
  return card?.status === "known";
}

// Saved under its dictionary form, so "ran", "running" and "run" are one word.
export function wordKey(text) {
  return String(text || "").trim().toLowerCase().replace(/\s+/g, " ");
}

export function findSavedWord(cards, word) {
  const key = wordKey(word);
  return key ? (cards || []).find((card) => isWordCard(card) && wordKey(card.question) === key) || null : null;
}

// The answer is Markdown, because a card's is, but what goes in it is not: a
// sentence out of a PDF can hold $ and * and < and must come out as it went in.
// A dash is only anything at the start of a line, where it would begin a list.
export const escapeWordText = (text) => String(text || "").replace(/\s+/g, " ").trim().replace(/[\\`*_{}[\]<>$#|~=^]|^-/g, "\\$&");
const unescapeWordText = (text) => String(text || "").replace(/\\([\\`*_{}[\]<>$#|~=^-])/g, "$1");

// The Hindi has a line of its own, which reads as one in Cards and is taken apart
// again here: हिन्दी: उज्ज्वल · चमकीला (बोलचाल). The everyday words are the ones marked;
// in the brackets before the colon is what the card said of it — written by an AI,
// or borrowed from another word. Where that is so of the formal words only, the
// brackets are after those: हिन्दी: गुल्फ (AI) · टखना (बोलचाल).
export const hindiNote = (hindi) => [hindi?.ai && "AI", hindi?.from && `from ${hindi.from}`].filter(Boolean).join(", ");
const HINDI_LINE = /^हिन्दी(?: \(([^)]*)\))?: (.+)$/;
const EVERYDAY_MARK = " (बोलचाल)";

const FORMAL_NOTE = / \((AI|(?:AI, )?from [^()]+)\)$/;

function hindiLine({ formal = "", everyday = "", ai = false, from = "", formalOnly = false }) {
  const said = hindiNote({ ai, from });
  const note = said && ` (${said})`;
  const words = [formal && `${formal}${formalOnly ? note : ""}`, everyday && `${everyday}${EVERYDAY_MARK}`].filter(Boolean).join(" · ");
  return words && `हिन्दी${formalOnly ? "" : note}: ${words}`;
}

function readHindiLine(text) {
  const [, before = "", words] = HINDI_LINE.exec(text) || [];
  if (!words) return null;
  const parts = words.split(" · ");
  const isEveryday = (part) => part.endsWith(EVERYDAY_MARK);
  const formal = parts.filter((part) => !isEveryday(part)).join(", ");
  const after = before ? "" : FORMAL_NOTE.exec(formal)?.[1] || "";
  const note = before || after;
  return {
    formal: after ? formal.replace(FORMAL_NOTE, "") : formal,
    everyday: parts.filter(isEveryday).map((part) => part.slice(0, -EVERYDAY_MARK.length)).join(", "),
    ai: /^AI\b/.test(note),
    from: /(?:^|, )from (.+)$/.exec(note)?.[1] || "",
    formalOnly: Boolean(after)
  };
}

// The sentence as Markdown with its word in bold, and read back.
function sentenceMarkdown(sentence) {
  const space = (text, side) => (side.test(text) ? " " : "");
  return `${escapeWordText(sentence.before)}${space(sentence.before, /\s$/)}**${escapeWordText(sentence.word)}**${space(sentence.after, /^\s/)}${escapeWordText(sentence.after)}`;
}

// ── Every meaning ───────────────────────────────────────────────────────────
//
// A meaning is { pos, hindi, meaning, example, synonyms }. The first of a word's is at
// the head of its answer, as the only one used to be, and the others are a list under
// the sentence:
//
//   *noun* · /ˈdʒʌstɪs/
//   हिन्दी: न्याय
//   **the quality of being just or fair**
//   > He sought **justice** for all.
//   - *noun*
//     हिन्दी: न्यायाधीश
//     a public official who decides in a court
//     *“example”*
//     Also: judge, jurist
//
// Bold is the mark for "this is the one that fits the sentence", and the one marked is
// the one that is first. Nothing has to be marked.

const exampleLine = (example) => example && `*“${escapeWordText(example)}”*`;
const alsoLine = (synonyms) => synonyms && `Also: ${escapeWordText(synonyms)}`;

// A meaning's lines after its part of speech. Bold goes on the English, or on the Hindi
// where that is all there is.
function meaningLines({ hindi = null, meaning = "", example = "", synonyms = "" }, fits = false) {
  const marked = (text, isMarked) => (text && isMarked ? `**${text}**` : text);
  const english = escapeWordText(meaning);
  return [marked(hindi && escapeWordText(hindiLine(hindi)), fits && !english), marked(english, fits), exampleLine(example), alsoLine(synonyms)];
}

// `sentence` is { before, word, after } (src/dictionary/context.js) or null; `hindi` is
// { formal, everyday, ai, from, formalOnly } or null; `more` is the other meanings.
export function wordAnswer({ pos = "", ipa = "", sentence = null, fits = false, more = [], ...first }) {
  const head = [pos && `*${escapeWordText(pos)}*`, ipa && `/${escapeWordText(ipa)}/`].filter(Boolean).join(" · ");
  const parts = [head, ...meaningLines(first, fits)];
  if (sentence?.word) parts.push(`> ${sentenceMarkdown(sentence)}`);
  for (const other of more) {
    const lines = [other.pos && `*${escapeWordText(other.pos)}*`, ...meaningLines(other)].filter(Boolean);
    if (lines.length) parts.push(`- ${lines.join("\n\n  ")}`);
  }
  return parts.filter(Boolean).join("\n\n");
}

const WHOLLY_BOLD = /^\*\*((?:[^*\\]|\\.)+)\*\*$/;
const EXAMPLE_LINE = /^\*“((?:[^*\\]|\\.)*)”\*$/;
const POS_LINE = /^\*((?:[^*\\]|\\.)+)\*$/;

// The same, read back: the first meaning's own fields, with { ipa, sentence, fits, more }.
// Lenient, because the card can be edited in Cards like any other: what is not recognised
// is meaning.
export function readWordAnswer(answer) {
  const out = { pos: "", ipa: "", hindi: null, meaning: "", example: "", synonyms: "", sentence: null, fits: false, more: [] };
  const quote = [];
  let into = out;
  String(answer || "").split(/\r?\n/).forEach((line, i) => {
    let text = line.trim();
    if (!text) return;
    const head = i === 0 ? /^(?:\*((?:[^*\\]|\\.)+)\*)?(?:(?:^| · )\/(.+)\/)?$/.exec(text) : null;
    if (head && (head[1] || head[2])) {
      out.pos = unescapeWordText(head[1]);
      out.ipa = unescapeWordText(head[2]);
      return;
    }
    if (/^>/.test(text)) { quote.push(text.replace(/^>\s?/, "")); return; }
    let isNew = false;
    if (/^-\s/.test(text)) {
      text = text.replace(/^-\s+/, "");
      into = { pos: "", hindi: null, meaning: "", example: "", synonyms: "" };
      out.more.push(into);
      isNew = true;
    }
    const pos = isNew && !EXAMPLE_LINE.test(text) ? POS_LINE.exec(text) : null;
    if (pos) { into.pos = unescapeWordText(pos[1]); return; }
    const bold = WHOLLY_BOLD.exec(text);
    if (bold) {
      text = bold[1];
      if (into === out) out.fits = true;
    }
    const example = into.meaning && EXAMPLE_LINE.exec(text);
    const hindi = into.hindi ? null : readHindiLine(unescapeWordText(text));
    if (example) into.example = unescapeWordText(example[1]);
    else if (hindi) into.hindi = hindi;
    else if (into.meaning && /^Also: /.test(text)) into.synonyms = unescapeWordText(text.slice(6));
    else into.meaning = [into.meaning, unescapeWordText(text)].filter(Boolean).join(" ");
  });
  const sentence = quote.join(" ");
  if (sentence) {
    const marked = /^(.*?)\*\*((?:[^*\\]|\\.)+)\*\*(.*)$/.exec(sentence);
    out.sentence = marked
      ? { before: unescapeWordText(marked[1]), word: unescapeWordText(marked[2]), after: unescapeWordText(marked[3]) }
      : { before: unescapeWordText(sentence), word: "", after: "" };
  }
  return out;
}

// The meanings in an answer that was read, the first first.
export function meaningsKept({ pos, hindi, meaning, example, synonyms, more }) {
  return [{ pos, hindi, meaning, example, synonyms }, ...more].filter((each) => each.meaning || each.hindi);
}

export const isSameHindi = (a, b) => Boolean(a && b && a.formal === b.formal && a.everyday === b.everyday);

// Where one meaning is in a list of them, or -1. By the English, and the Hindi with it
// where the same English is there twice; and by the Hindi alone where there is no English.
export function findMeaning(meanings, { pos, meaning, hindi }) {
  const isIts = (each) => each.pos === pos && isSameHindi(each.hindi, hindi);
  const both = meanings.findIndex((each) => isIts(each) && each.meaning === meaning);
  if (both !== -1) return both;
  return meanings.findIndex(meaning ? (each) => each.pos === pos && each.meaning === meaning : isIts);
}

// What a card says of a meaning, and the dictionary where the card says nothing.
export const filledFrom = (own, theirs) => ({
  pos: own.pos, hindi: own.hindi || theirs.hindi, meaning: own.meaning || theirs.meaning, example: own.example || theirs.example, synonyms: own.synonyms || theirs.synonyms
});

// The answer a word is saved with: every one of `meanings`, and first the one at
// `marked`, if it is not -1.
export function wholeWordAnswer({ ipa = "", sentence = null, meanings, marked = -1 }) {
  const first = meanings[marked] || meanings[0] || {};
  return wordAnswer({ ...first, ipa, sentence, fits: Boolean(meanings[marked]), more: meanings.filter((each) => each !== first) });
}

// The answer of a saved word with another of its meanings marked: the one at `marked`
// in `meanings`, the dictionary's, or none when that is -1. What the card has and those
// have not is kept: in front of the rest where somebody wrote it, and after them where it
// is only Hindi, which is what the card shows none of with the Hindi switched off.
export function remarkedAnswer(answer, meanings, marked) {
  const kept = readWordAnswer(answer);
  const all = [...meanings];
  const own = [];
  for (const mine of meaningsKept(kept)) {
    const at = findMeaning(meanings, mine);
    if (at === -1) own.push(mine);
    else all[at] = filledFrom(mine, meanings[at]);
  }
  const written = own.filter((each) => each.meaning);
  const hindiOnly = own.filter((each) => !each.meaning);
  return wholeWordAnswer({ ipa: kept.ipa, sentence: kept.sentence, meanings: [...written, ...all, ...hindiOnly], marked: marked < 0 ? -1 : written.length + marked });
}

// What a practice round asks: words still being learnt, in no order, a round's
// worth at a time. `random` is a parameter so the check can hold it still.
export const PRACTICE_ROUND = 20;

export function practiceRound(cards, { skip = new Set(), random = Math.random } = {}) {
  const learning = (cards || []).filter((card) => isWordCard(card) && !isMastered(card) && !skip.has(card.id));
  for (let i = learning.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [learning[i], learning[j]] = [learning[j], learning[i]];
  }
  return learning.slice(0, PRACTICE_ROUND);
}
