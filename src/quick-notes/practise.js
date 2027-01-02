// Practise: the words still being learnt, one at a time.
//
// The words of whatever list it was opened from — all of them, or one file's.
//
// A word; press to see what it means and the sentence it came from; then Still
// learning or Mastered. A mastered word is not asked again, here or next time.
// Twenty to a round, so a round has an end. Each answer is written as it is
// given: closing halfway loses nothing.

import { escapeHtml } from "../core/text.js?v=__BUILD__";
import { sayHtml, speakerHtml, wordMeaningsHtml } from "../dictionary/show.js?v=__BUILD__";
import { speakWord } from "../dictionary/speak.js?v=__BUILD__";
import { lockPageScroll, unlockPageScroll } from "../ui/overlays.js?v=__BUILD__";
import { repaintWords } from "./board.js?v=__BUILD__";
import { meaningsOfWord, readMeaningsOf } from "./word-meanings.js?v=__BUILD__";
import { practiceRound, readWordAnswer } from "./words.js?v=__BUILD__";
import { sentenceHtml, setWordMastered } from "./words-tab.js?v=__BUILD__";

let practising = null; // { words, at, shown, mastered, learning, asked: Set }
let practiceWords = () => []; // the cards to take a round from, as they are now
let practiceOpener = null;

const practiseSheet = () => document.getElementById("qwPractise");

export function isPractiseOpen() {
  return Boolean(practiseSheet());
}

// `words` is a function, asked again at the end of a round: a word mastered in this
// one is not in the next.
export function openPractise(words, opener = null) {
  if (isPractiseOpen()) return;
  practiceWords = words;
  practiceOpener = opener;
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
  repaintWords();
  // The list was painted again, and the button that opened this with it.
  (practiceOpener?.isConnected ? practiceOpener : document.querySelector("#qnFilters [data-qw-practise]"))?.focus({ preventScroll: true });
}

function startRound(asked) {
  const words = practiceRound(practiceWords(), { skip: asked });
  if (!words.length) return false;
  for (const word of words) asked.add(word.id);
  const round = { words, at: 0, shown: false, mastered: 0, learning: 0, asked };
  practising = round;
  // Words saved with one meaning have the rest looked up. It is nearly always done before
  // the first answer is asked for.
  readMeaningsOf(words).then((more) => { if (more && practising === round && round.shown) paintPractise(); });
  return true;
}

function practiseQuestionHtml() {
  const card = practising.words[practising.at];
  const { ipa, sentence } = readWordAnswer(card.answer);
  const meanings = meaningsOfWord(card);
  const answer = practising.shown ? `
    <div class="qw-answer${meanings.length > 1 ? " has-many" : ""}">
      <div class="qw-meanings">${wordMeaningsHtml(meanings) || `<p class="dict-none">No meaning was saved with this word.</p>`}</div>
      ${sentence ? `<p class="qw-sentence">${sentenceHtml(sentence)}</p>` : ""}
    </div>` : `<p class="qw-tap">Tap to see what it means</p>`;
  return `
    <div class="qw-face" data-qw-show>
      <p class="qw-big">${escapeHtml(card.question)}</p>
      <div class="qw-said">${speakerHtml(card.question)}${sayHtml(card.question, ipa)}</div>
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
  const left = practiceRound(practiceWords(), { skip: practising.asked }).length;
  const again = practiceRound(practiceWords()).length;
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
  const speak = event.target.closest("[data-dict-speak]");
  if (speak) { speakWord(speak.dataset.dictSpeak); return; }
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
