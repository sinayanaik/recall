// Practise: the words still being learnt, one at a time.
//
// A word; press to see what it means and the sentence it came from; then Still
// learning or Mastered. A mastered word is not asked again, here or next time.
// Twenty to a round, so a round has an end. Each answer is written as it is
// given: closing halfway loses nothing.

import { escapeHtml } from "../core/text.js?v=__BUILD__";
import { lockPageScroll, unlockPageScroll } from "../ui/overlays.js?v=__BUILD__";
import { repaintQuickNotesBoard, qnBoard } from "./board.js?v=__BUILD__";
import { practiceRound, readWordAnswer } from "./words.js?v=__BUILD__";
import { sentenceHtml, setWordMastered } from "./words-tab.js?v=__BUILD__";

let practising = null; // { words, at, shown, mastered, learning, asked: Set }

const practiseSheet = () => document.getElementById("qwPractise");

export function isPractiseOpen() {
  return Boolean(practiseSheet());
}

export function openPractise() {
  if (isPractiseOpen()) return;
  if (!startRound(new Set())) return;
  const node = document.createElement("section");
  node.id = "qwPractise";
  node.className = "qw-practise";
  node.tabIndex = -1;
  node.setAttribute("role", "dialog");
  node.setAttribute("aria-modal", "true");
  node.setAttribute("aria-label", "Practise words");
  node.addEventListener("click", onPractiseClick);
  node.addEventListener("keydown", onPractiseKey);
  document.body.appendChild(node);
  lockPageScroll();
  paintPractise();
}

export function closePractise() {
  const node = practiseSheet();
  if (!node) return;
  node.remove();
  practising = null;
  unlockPageScroll();
  repaintQuickNotesBoard();
  document.querySelector("#qnFilters [data-qw-practise]")?.focus({ preventScroll: true });
}

function startRound(asked) {
  const words = practiceRound(qnBoard.cards, { skip: asked });
  if (!words.length) return false;
  for (const word of words) asked.add(word.id);
  practising = { words, at: 0, shown: false, mastered: 0, learning: 0, asked };
  return true;
}

function practiseQuestionHtml() {
  const card = practising.words[practising.at];
  const { pos, ipa, meaning, sentence } = readWordAnswer(card.answer);
  const answer = practising.shown ? `
    <div class="qw-answer">
      ${pos ? `<p class="qw-pos">${escapeHtml(pos)}</p>` : ""}
      <p class="qw-meaning">${escapeHtml(meaning || "No meaning was saved with this word.")}</p>
      ${sentence ? `<p class="qw-sentence">${sentenceHtml(sentence)}</p>` : ""}
    </div>` : `<p class="qw-tap">Tap to see what it means</p>`;
  return `
    <div class="qw-face" data-qw-show>
      <p class="qw-big">${escapeHtml(card.question)}</p>
      ${ipa ? `<p class="qw-ipa">/${escapeHtml(ipa)}/</p>` : ""}
      ${answer}
    </div>
    <div class="qw-answers">
      ${practising.shown
    ? `<button type="button" class="qw-answer-btn" data-qw-answer="learning">Still learning <kbd>1</kbd></button>
       <button type="button" class="qw-answer-btn is-mastered" data-qw-answer="mastered">Mastered <kbd>2</kbd></button>`
    : `<button type="button" class="qw-answer-btn" data-qw-show>Show meaning <kbd>Space</kbd></button>`}
    </div>`;
}

function practiseEndHtml() {
  const left = practiceRound(qnBoard.cards, { skip: practising.asked }).length;
  const again = practiceRound(qnBoard.cards).length;
  const next = left
    ? `<button type="button" class="qw-answer-btn is-mastered" data-qw-next>Next ${left === 1 ? "word" : `${left} words`}</button>`
    : again ? `<button type="button" class="qw-answer-btn" data-qw-again>Practise ${again === 1 ? "it" : `the ${again}`} again</button>` : "";
  return `
    <div class="qw-face">
      <p class="qw-big">${again ? "Done" : "All mastered"}</p>
      <p class="qw-tap">${practising.mastered} mastered, ${practising.learning} still learning.</p>
    </div>
    <div class="qw-answers">${next}<button type="button" class="qw-answer-btn" data-qw-close>Close</button></div>`;
}

function paintPractise() {
  const node = practiseSheet();
  const total = practising.words.length;
  const ended = practising.at >= total;
  node.innerHTML = `
    <div class="qw-practise-card">
      <header class="qw-practise-head">
        <span class="qw-count">${ended ? `${total} of ${total}` : `${practising.at + 1} of ${total}`}</span>
        <progress class="qw-progress" max="${total}" value="${practising.at}" aria-label="How far through"></progress>
        <button type="button" class="icon-button" data-qw-close aria-label="Stop practising">&#215;</button>
      </header>
      ${ended ? practiseEndHtml() : practiseQuestionHtml()}
    </div>`;
  // The sheet rather than a button: Space on a focused button presses it, and
  // the answer to the last word would be given to the next one.
  node.focus({ preventScroll: true });
}

function answerPractise(mastered) {
  setWordMastered(practising.words[practising.at].id, mastered);
  if (mastered) practising.mastered += 1;
  else practising.learning += 1;
  practising.at += 1;
  practising.shown = false;
  paintPractise();
}

function onPractiseClick(event) {
  if (event.target.closest("[data-qw-close]")) return closePractise();
  const given = event.target.closest("[data-qw-answer]");
  if (given) return answerPractise(given.dataset.qwAnswer === "mastered");
  if (event.target.closest("[data-qw-next]")) { if (startRound(practising.asked)) paintPractise(); return; }
  if (event.target.closest("[data-qw-again]")) { if (startRound(new Set())) paintPractise(); return; }
  if (event.target.closest("[data-qw-show]") && !practising.shown) { practising.shown = true; paintPractise(); }
}

function onPractiseKey(event) {
  if (event.ctrlKey || event.metaKey || event.altKey || !practising || practising.at >= practising.words.length) return;
  // A button reached with Tab answers to its own Space and Enter.
  if (event.target.closest("button") && (event.key === " " || event.key === "Enter")) return;
  if (!practising.shown) {
    if (event.key !== " " && event.key !== "Enter") return;
    practising.shown = true;
    paintPractise();
  } else if (event.key === "1" || event.key === "ArrowLeft") answerPractise(false);
  else if (event.key === "2" || event.key === "ArrowRight") answerPractise(true);
  else return;
  event.preventDefault();
  event.stopPropagation();
}
