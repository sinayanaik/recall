// Words: what the dictionary saved, kept where the quick notes are.
//
// A word is a card in the quick notes file, like a pin: the question is the word
// and the answer is what it means and the sentence it was met in. That is the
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
const escapeWordText = (text) => String(text || "").replace(/\s+/g, " ").trim().replace(/[\\`*_{}[\]<>$#|~=^]/g, "\\$&");
const unescapeWordText = (text) => String(text || "").replace(/\\([\\`*_{}[\]<>$#|~=^])/g, "$1");

// `sentence` is { before, word, after } (src/dictionary/context.js) or null.
export function wordAnswer({ pos = "", ipa = "", meaning = "", sentence = null }) {
  const head = [pos && `*${escapeWordText(pos)}*`, ipa && `/${escapeWordText(ipa)}/`].filter(Boolean).join(" · ");
  const parts = [head, escapeWordText(meaning)];
  if (sentence?.word) {
    const space = (text, side) => (side.test(text) ? " " : "");
    parts.push(`> ${escapeWordText(sentence.before)}${space(sentence.before, /\s$/)}**${escapeWordText(sentence.word)}**${space(sentence.after, /^\s/)}${escapeWordText(sentence.after)}`);
  }
  return parts.filter(Boolean).join("\n\n");
}

// The same, read back: { pos, ipa, meaning, sentence }. Lenient, because the
// card can be edited in Cards like any other: what is not recognised is meaning.
export function readWordAnswer(answer) {
  const out = { pos: "", ipa: "", meaning: "", sentence: null };
  const meaning = [];
  const quote = [];
  String(answer || "").split(/\r?\n/).forEach((line, i) => {
    const text = line.trim();
    if (!text) return;
    const head = i === 0 ? /^(?:\*((?:[^*\\]|\\.)+)\*)?(?:(?:^| · )\/(.+)\/)?$/.exec(text) : null;
    if (head && (head[1] || head[2])) {
      out.pos = unescapeWordText(head[1]);
      out.ipa = unescapeWordText(head[2]);
    } else if (/^>/.test(text)) quote.push(text.replace(/^>\s?/, ""));
    else meaning.push(unescapeWordText(text));
  });
  out.meaning = meaning.join(" ");
  const sentence = quote.join(" ");
  if (sentence) {
    const marked = /^(.*?)\*\*((?:[^*\\]|\\.)+)\*\*(.*)$/.exec(sentence);
    out.sentence = marked
      ? { before: unescapeWordText(marked[1]), word: unescapeWordText(marked[2]), after: unescapeWordText(marked[3]) }
      : { before: unescapeWordText(sentence), word: "", after: "" };
  }
  return out;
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
