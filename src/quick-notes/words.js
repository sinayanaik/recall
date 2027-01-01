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
export const escapeWordText = (text) => String(text || "").replace(/\s+/g, " ").trim().replace(/[\\`*_{}[\]<>$#|~=^]/g, "\\$&");
const unescapeWordText = (text) => String(text || "").replace(/\\([\\`*_{}[\]<>$#|~=^])/g, "$1");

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

// `sentence` is { before, word, after } (src/dictionary/context.js) or null;
// `hindi` is { formal, everyday, ai, from, formalOnly } or null.
export function wordAnswer({ pos = "", ipa = "", meaning = "", hindi = null, sentence = null }) {
  const head = [pos && `*${escapeWordText(pos)}*`, ipa && `/${escapeWordText(ipa)}/`].filter(Boolean).join(" · ");
  const parts = [head, hindi && escapeWordText(hindiLine(hindi)), escapeWordText(meaning)];
  if (sentence?.word) parts.push(`> ${sentenceMarkdown(sentence)}`);
  return parts.filter(Boolean).join("\n\n");
}

// The same, read back: { pos, ipa, hindi, meaning, sentence }. Lenient, because the
// card can be edited in Cards like any other: what is not recognised is meaning.
export function readWordAnswer(answer) {
  const out = { pos: "", ipa: "", hindi: null, meaning: "", sentence: null };
  const meaning = [];
  const quote = [];
  String(answer || "").split(/\r?\n/).forEach((line, i) => {
    const text = line.trim();
    if (!text) return;
    const head = i === 0 ? /^(?:\*((?:[^*\\]|\\.)+)\*)?(?:(?:^| · )\/(.+)\/)?$/.exec(text) : null;
    const hindi = out.hindi ? null : readHindiLine(unescapeWordText(text));
    if (head && (head[1] || head[2])) {
      out.pos = unescapeWordText(head[1]);
      out.ipa = unescapeWordText(head[2]);
    } else if (hindi) out.hindi = hindi;
    else if (/^>/.test(text)) quote.push(text.replace(/^>\s?/, ""));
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
