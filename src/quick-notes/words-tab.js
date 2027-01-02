// Lists of saved words: the Words tab of the Quick Notes board, and the Words of one
// file in the drawer beside its text (src/panels/drawer-words.js).
//
// Both are wordsIn(), which decides what is in a list, and wordRowHtml(), which draws
// one word on one line, so the two cannot come to disagree; and what is read one at a
// time (./word-view.js), exported or practised is whatever wordsIn() gave, so that is
// always the list on the screen.
//
// The tab is drawn by renderQuickNotesBoard (board.js), which owns the board, its
// search box, its loading and its "couldn't read" states; this is only what is
// between them. A press on one of a word's buttons is handleWordPress, wherever it is.

import { el } from "../core/dom.js?v=__BUILD__";
import { escapeHtml } from "../core/text.js?v=__BUILD__";
import { dictionaryShows } from "../dictionary/settings.js?v=__BUILD__";
import { shortHindiHtml } from "../dictionary/show.js?v=__BUILD__";
import { speakWord } from "../dictionary/speak.js?v=__BUILD__";
import { showToast } from "../ui/feedback.js?v=__BUILD__";
import { deleteQuickNote, jumpToQuickNoteSource, qnBoard, removeWordPlace, repaintQuickNotesBoard, repaintWords } from "./board.js?v=__BUILD__";
import { patchQuickNote } from "./store.js?v=__BUILD__";
import { fileFinder, placesWithFiles } from "./word-files.js?v=__BUILD__";
import { hindiOfWord, readHindiOf } from "./word-meanings.js?v=__BUILD__";
import { isMastered, isWordCard, meaningsKept, readWordAnswer } from "./words.js?v=__BUILD__";

export const NO_FILE = "none";

export function savedWords() {
  return qnBoard.cards.filter(isWordCard);
}

// By the word, what it means in either language, and the sentence. Not by what only goes
// with a meaning: every other word has "light" among its synonyms.
function wordMatches(card, query) {
  const kept = readWordAnswer(card.answer);
  const { before = "", word = "", after = "" } = kept.sentence || {};
  const meanings = [{ hindi: hindiOfWord(card) }, ...meaningsKept(kept)].map(({ pos = "", hindi, meaning = "" }) => `${pos}\n${meaning}\n${hindi ? `${hindi.formal} ${hindi.everyday}` : ""}`);
  return [card.question, ...meanings, `${before}${word}${after}`].join("\n").toLowerCase().includes(query);
}

// The words of a list: [{ card, places }], the places being all of the word's, each
// with its file. `file` is a file's key, NO_FILE, or "" for every word.
export function wordsIn({ file = "", query = "", state = "all", sort = "new" } = {}, find = fileFinder()) {
  const q = query.trim().toLowerCase();
  const list = savedWords()
    .filter((card) => (state === "all" || isMastered(card) === (state === "mastered")) && (!q || wordMatches(card, q)))
    .map((card) => ({ card, places: placesWithFiles(card, find) }))
    .filter(({ places }) => !file || (file === NO_FILE ? !places.some((place) => place.file) : places.some((place) => place.file?.key === file)));
  // qnBoard.cards is newest first already.
  if (sort === "az") list.sort((a, b) => a.card.question.localeCompare(b.card.question, "en", { sensitivity: "base" }));
  // The word that was typed is before the ones that only mention it.
  const isNamed = ({ card }) => card.question.toLowerCase().includes(q);
  return q ? [...list.filter(isNamed), ...list.filter((entry) => !isNamed(entry))] : list;
}

// The files there are words from: [{ key, title, count }], by name.
export function wordFiles(find = fileFinder()) {
  const files = new Map();
  let none = 0;
  for (const { places } of wordsIn({}, find)) {
    const here = places.filter((place) => place.file);
    if (!here.length) none += 1;
    for (const { file } of here) files.set(file.key, { ...file, count: (files.get(file.key)?.count || 0) + 1 });
  }
  const list = [...files.values()].sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" }));
  return none ? [...list, { key: NO_FILE, title: "Not from a file", count: none }] : list;
}

// ── One word ────────────────────────────────────────────────────────────────

export function sentenceHtml(sentence) {
  if (!sentence) return "";
  return `${escapeHtml(sentence.before)}${sentence.word ? `<mark>${escapeHtml(sentence.word)}</mark>` : ""}${escapeHtml(sentence.after)}`;
}

// The place of a word that a list is about: the one in the list's own file (a key, or
// "" for a list of every file), else the first. And the sentence it was met in there.
export const placeIn = ({ places }, file = "") => (file && places.find((place) => place.file?.key === file)) || places[0] || null;

export function sentenceIn(entry, file = "") {
  const here = placeIn(entry, file);
  return here ? here.sentence : readWordAnswer(entry.card.answer).sentence;
}

// One line: the word, its Hindi, and as much of the English as there is room for
// (styles/b9-words.css). The rest of it is a press away (./word-view.js).
export function wordRowHtml({ card }) {
  const { fits, meaning, more } = readWordAnswer(card.answer);
  const id = escapeHtml(card.id);
  const word = escapeHtml(card.question);
  const mastered = isMastered(card);
  // The Hindi of the meaning that is first; and, unless that one was chosen, of the next
  // that has any.
  const hindi = dictionaryShows("hindi") ? shortHindiHtml(hindiOfWord(card) || (!fits && more.find((each) => each.hindi)?.hindi)) : "";
  return `<article class="qw-row${mastered ? " is-mastered" : ""}${hindi ? " has-hindi" : ""}" data-qn-card="${id}">
    <button type="button" class="qw-open" data-qw-open="${id}" title="Read everything about it">
      <span class="qw-word">${word}</span>
      ${hindi ? `<span class="qw-hindi">${hindi}</span>` : ""}
      ${meaning ? `<span class="qw-meaning">${escapeHtml(meaning)}</span>` : ""}
    </button>
    <button type="button" class="qw-state" data-qw-state="${id}" aria-pressed="${mastered}" aria-label="${word}: ${mastered ? "Mastered" : "Learning"}" title="${mastered ? "Mastered. Press to learn it again" : "Learning. Press when you know it"}">${mastered ? "&#10003;" : "&#9675;"}</button>
  </article>`;
}

// A press on a button of a word, in a list or in the word view. True when it was one.
// `lookUpWord` opens the dictionary card: main.js's business on the board, and the
// drawer's own there.
export function handleWordPress(event, lookUpWord) {
  const pressedOn = (name) => event.target.closest(`[data-${name}]`);
  const speak = pressedOn("dict-speak");
  const state = pressedOn("qw-state");
  const look = pressedOn("qw-lookup");
  const jump = pressedOn("qn-jump");
  const remove = pressedOn("qw-remove");
  const gone = pressedOn("qn-delete");
  if (speak) speakWord(speak.dataset.dictSpeak);
  else if (state) toggleWordMastered(state.dataset.qwState);
  else if (look) lookUpWord(look.dataset.qwLookup, look.getBoundingClientRect());
  else if (jump) jumpToQuickNoteSource(jump.dataset.qnJump, jump.dataset.qnPlace);
  else if (remove) removeWordPlace(remove.dataset.qwRemove, remove.dataset.qnPlace);
  else if (gone) deleteQuickNote(gone.dataset.qnDelete);
  else return false;
  return true;
}

// ── The tab ─────────────────────────────────────────────────────────────────

function boardList(state = qnBoard.wordFilter) {
  return { file: qnBoard.wordFile, query: qnBoard.query, state, sort: qnBoard.wordSort };
}

// What the board is showing, in its order: what Export and Practise are given.
export function wordsOnBoard() {
  return wordsIn(boardList());
}

// The file the board is filtered to, or null.
const boardFile = () => (qnBoard.wordFile && wordFiles().find((file) => file.key === qnBoard.wordFile)) || null;

// The same, as Export asks for it (./words-export-dialog.js).
export function boardExport() {
  const query = qnBoard.query.trim();
  const file = boardFile();
  const only = [
    file?.key === NO_FILE && "not from a file",
    qnBoard.wordFilter !== "all" && (qnBoard.wordFilter === "mastered" ? "mastered" : "still learning"),
    query && `matching “${query}”`
  ].filter(Boolean);
  return { list: wordsOnBoard(), file: file?.key === NO_FILE ? null : file, only };
}

export function renderWordsFilters() {
  const find = fileFinder();
  const files = wordFiles(find);
  // The last word of a file has been deleted: back to all of them, not to nothing.
  if (qnBoard.wordFile && !files.some((file) => file.key === qnBoard.wordFile)) qnBoard.wordFile = "";
  const words = wordsIn(boardList("all"), find);
  const mastered = words.filter(({ card }) => isMastered(card)).length;
  const learning = words.length - mastered;
  const shown = { all: words.length, learning, mastered }[qnBoard.wordFilter];
  const chip = (key, label, count) => `<button type="button" class="qn-chip${qnBoard.wordFilter === key ? " is-active" : ""}" data-qw-filter="${key}" aria-pressed="${qnBoard.wordFilter === key}">${label} <span class="qn-chip-count">${count}</span></button>`;
  const option = (value, label, chosen) => `<option value="${escapeHtml(value)}"${value === chosen ? " selected" : ""}>${escapeHtml(label)}</option>`;
  el.qnFilters.innerHTML = `<select class="qw-select" data-qw-file aria-label="Which file's words" title="Show the words of one file">${option("", `All files (${savedWords().length})`, qnBoard.wordFile)}${files.map((file) => option(file.key, `${file.title} (${file.count})`, qnBoard.wordFile)).join("")}</select>`
    + chip("all", "All", words.length)
    + chip("learning", "Learning", learning)
    + chip("mastered", "Mastered", mastered)
    + `<select class="qw-select" data-qw-sort aria-label="Order">${option("new", "Newest first", qnBoard.wordSort)}${option("az", "A to Z", qnBoard.wordSort)}</select>`
    + `<span class="qw-actions"><button type="button" class="qw-export-btn" data-qw-export${shown ? "" : " disabled"} title="Save or print the words shown here">Export</button>`
    + `<button type="button" class="qw-practise-btn" data-qw-practise${learning ? "" : " disabled"} title="${learning ? "Go through the words you are still learning" : "Nothing left to learn"}">&#9654; Practise</button></span>`;
}

export function wordsSummary() {
  const words = savedWords();
  const plural = (n) => `${n} word${n === 1 ? "" : "s"}`;
  if (!words.length) return "Words you looked up and kept.";
  if (qnBoard.query.trim()) return `${wordsIn(boardList("all")).length} of ${plural(words.length)} match your search.`;
  const shown = wordsIn(boardList("all"));
  const learning = shown.filter(({ card }) => !isMastered(card)).length;
  const file = boardFile();
  const from = !file ? "" : file.key === NO_FILE ? " not from a file" : ` from ${file.title}`;
  return `${plural(shown.length)}${from}, ${learning ? `${learning} still to learn` : "all mastered"}.`;
}

export function renderWordsBody() {
  const query = qnBoard.query.trim();
  const list = wordsOnBoard();
  if (list.length) {
    el.qnBody.innerHTML = `<div class="qw-list">${list.map(wordRowHtml).join("")}</div>`;
  } else if (query && !wordsIn(boardList("all")).length) {
    el.qnBody.innerHTML = `<div class="qn-empty"><p class="qn-empty-title">Not one of ${qnBoard.wordFile ? "this file's" : "your"} words</p><p><button type="button" class="qw-lookup-btn" data-qw-lookup="${escapeHtml(query)}">Look up &ldquo;${escapeHtml(query)}&rdquo;</button></p></div>`;
  } else if (savedWords().length) {
    el.qnBody.innerHTML = `<div class="qn-empty">${qnBoard.wordFilter === "mastered" ? "None mastered yet." : "Nothing left to learn here."}</div>`;
  } else {
    el.qnBody.innerHTML = `<div class="qn-empty"><p class="qn-empty-title">No words yet</p><p>Select a word while you read, press the book on the bar, then <strong>Save word</strong>. Or type one in the search box here to look it up.</p></div>`;
  }
  // Older words have their Hindi looked up: painted again once, if that found any.
  // All of them and not only the ones shown, or a search in Hindi would miss some.
  if (dictionaryShows("hindi")) {
    readHindiOf(savedWords()).then((more) => {
      if (more && qnBoard.tab === "words" && !el.quickNotesBoard.hidden && !qnBoard.loading) repaintQuickNotesBoard();
    });
  }
}

// Learning ⇄ Mastered. Shown at once; written behind it, and put back if the
// write did not happen.
export async function setWordMastered(cardId, mastered) {
  const card = qnBoard.cards.find((c) => String(c.id) === String(cardId));
  if (!card) return false;
  const before = card.status;
  card.status = mastered ? "known" : "review";
  const ok = await patchQuickNote(card.id, { status: card.status }, card).catch((error) => {
    console.warn("Could not change a word", error);
    return false;
  });
  if (!ok) {
    card.status = before;
    showToast("Couldn't save that change", "error");
  }
  return Boolean(ok);
}

export async function toggleWordMastered(cardId) {
  const card = qnBoard.cards.find((c) => String(c.id) === String(cardId));
  if (!card) return;
  const done = setWordMastered(cardId, !isMastered(card));
  repaintWords();
  if (!(await done)) repaintWords();
}
