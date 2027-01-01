// The Words tab of the Quick Notes board: the words the dictionary saved, as a
// list to read down, with Learning / Mastered beside each and Practise over it.
//
// Drawn by renderQuickNotesBoard (board.js), which owns the board, its search
// box, its loading and its "couldn't read" states; this is only what is between
// them. Jumping to a word's source and deleting it are the board's own buttons
// (data-qn-jump, data-qn-delete), because a word is a quick note.

import { el } from "../core/dom.js?v=__BUILD__";
import { escapeHtml } from "../core/text.js?v=__BUILD__";
import { formatRelativeTime } from "../sync/indicator.js?v=__BUILD__";
import { showToast } from "../ui/feedback.js?v=__BUILD__";
import { qnBoard, repaintQuickNotesBoard } from "./board.js?v=__BUILD__";
import { patchQuickNote } from "./store.js?v=__BUILD__";
import { isMastered, isWordCard, readWordAnswer } from "./words.js?v=__BUILD__";

export function savedWords() {
  return qnBoard.cards.filter(isWordCard);
}

function wordsMatchingQuery() {
  const q = qnBoard.query.trim().toLowerCase();
  const words = savedWords();
  return q ? words.filter((c) => `${c.question}\n${c.answer}`.toLowerCase().includes(q)) : words;
}

export function renderWordsFilters() {
  const words = wordsMatchingQuery();
  const mastered = words.filter(isMastered).length;
  const chip = (key, label, count) => `<button type="button" class="qn-chip${qnBoard.wordFilter === key ? " is-active" : ""}" data-qw-filter="${key}" aria-pressed="${qnBoard.wordFilter === key}">${label} <span class="qn-chip-count">${count}</span></button>`;
  const learning = savedWords().some((c) => !isMastered(c));
  el.qnFilters.innerHTML = chip("all", "All", words.length)
    + chip("learning", "Learning", words.length - mastered)
    + chip("mastered", "Mastered", mastered)
    + `<button type="button" class="qw-practise-btn" data-qw-practise${learning ? "" : " disabled"} title="${learning ? "Go through the words you are still learning" : "Nothing left to learn"}">&#9654; Practise</button>`;
}

export function wordsSummary() {
  const words = savedWords();
  if (!words.length) return "Words you looked up and kept.";
  if (qnBoard.query.trim()) return `${wordsMatchingQuery().length} of ${words.length} word${words.length === 1 ? "" : "s"} match your search.`;
  const learning = words.filter((c) => !isMastered(c)).length;
  return learning ? `${words.length} word${words.length === 1 ? "" : "s"}, ${learning} still to learn.` : `${words.length} word${words.length === 1 ? "" : "s"}, all mastered.`;
}

export function sentenceHtml(sentence) {
  if (!sentence) return "";
  return `${escapeHtml(sentence.before)}${sentence.word ? `<mark>${escapeHtml(sentence.word)}</mark>` : ""}${escapeHtml(sentence.after)}`;
}

function wordRowHtml(card) {
  const { pos, ipa, meaning, sentence } = readWordAnswer(card.answer);
  const id = escapeHtml(card.id);
  const anchor = card.noteAnchor;
  const mastered = isMastered(card);
  const when = formatRelativeTime(card.pinnedAt || card.updatedAt);
  return `<article class="qw-row${mastered ? " is-mastered" : ""}" data-qn-card="${id}">
    <div class="qw-top">
      <strong class="qw-word">${escapeHtml(card.question)}</strong>
      ${ipa ? `<span class="qw-ipa">/${escapeHtml(ipa)}/</span>` : ""}
      ${pos ? `<span class="qw-pos">${escapeHtml(pos)}</span>` : ""}
      <button type="button" class="qw-state" data-qw-state="${id}" aria-pressed="${mastered}" title="${mastered ? "Mastered. Press to learn it again" : "Learning. Press when you know it"}">${mastered ? "&#10003; Mastered" : "&#9675; Learning"}</button>
    </div>
    ${meaning ? `<p class="qw-meaning">${escapeHtml(meaning)}</p>` : ""}
    ${sentence ? `<p class="qw-sentence">${sentenceHtml(sentence)}</p>` : ""}
    <div class="qw-foot">
      ${anchor && (anchor.deckTitle || anchor.deckId || anchor.deckLocalId) ? `<button type="button" class="qn-card-source" data-qn-jump="${id}" title="Go to where you met it">&#8618; ${escapeHtml(anchor.deckTitle || "source")}</button>` : ""}
      ${when ? `<time class="qn-card-time" datetime="${escapeHtml(card.pinnedAt || card.updatedAt || "")}">${escapeHtml(when)}</time>` : ""}
      <button type="button" class="qn-card-copy qn-card-delete" data-qn-delete="${id}" title="Delete this word" aria-label="Delete ${escapeHtml(card.question)}">&#128465;</button>
    </div>
  </article>`;
}

export function renderWordsBody() {
  const query = qnBoard.query.trim();
  const words = wordsMatchingQuery();
  const visible = words.filter((c) => qnBoard.wordFilter === "all" || isMastered(c) === (qnBoard.wordFilter === "mastered"));
  if (visible.length) {
    el.qnBody.innerHTML = `<div class="qw-list">${visible.map(wordRowHtml).join("")}</div>`;
    return;
  }
  if (query && !words.length) {
    el.qnBody.innerHTML = `<div class="qn-empty"><p class="qn-empty-title">Not one of your words</p><p><button type="button" class="qw-lookup-btn" data-qw-lookup="${escapeHtml(query)}">Look up &ldquo;${escapeHtml(query)}&rdquo;</button></p></div>`;
    return;
  }
  if (savedWords().length) {
    el.qnBody.innerHTML = `<div class="qn-empty">${qnBoard.wordFilter === "mastered" ? "None mastered yet." : "Nothing left to learn here."}</div>`;
    return;
  }
  el.qnBody.innerHTML = `<div class="qn-empty"><p class="qn-empty-title">No words yet</p><p>Select a word while you read, press the book on the bar, then <strong>Save word</strong>. Or type one in the search box here to look it up.</p></div>`;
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
  repaintQuickNotesBoard();
  if (!(await done)) repaintQuickNotesBoard();
}
