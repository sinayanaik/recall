// The word view: saved words read one at a time, with everything each of them means.
//
// A word pressed in a list (./words-tab.js) fills the screen, and a swipe goes to the next
// or the one before, in the order of the list it was pressed in. A swipe only turns the
// page: Learning or Mastered is a button, so reading never changes anything.
//
// The swipe is the browser's own. The words are pages side by side in a box that scrolls
// across and stops at each (CSS scroll-snap), so a long word still scrolls up and down,
// its text can still be selected, and nothing here follows a finger. Only the page on the
// screen and the ones beside it have anything in them, however many words there are.
//
// The order is taken when it opens. A word marked Mastered while the list is of the ones
// still Learning stays where it is until the view is closed; one deleted goes, the next
// takes its place, and Undo puts it back.

import { el } from "../core/dom.js?v=__BUILD__";
import { escapeHtml } from "../core/text.js?v=__BUILD__";
import { onDictionaryShowsChange } from "../dictionary/settings.js?v=__BUILD__";
import { sayHtml, speakerHtml, wordMeaningsHtml } from "../dictionary/show.js?v=__BUILD__";
import { onVoicesChange, stopSpeaking } from "../dictionary/speak.js?v=__BUILD__";
import { formatRelativeTime } from "../sync/indicator.js?v=__BUILD__";
import { lockPageScroll, unlockPageScroll } from "../ui/overlays.js?v=__BUILD__";
import { onWordsChange, qnBoard, renderQuickNotesBoard, showCardIn } from "./board.js?v=__BUILD__";
import { meaningsOfWord, readMeaningsOf } from "./word-meanings.js?v=__BUILD__";
import { isMastered, readWordAnswer } from "./words.js?v=__BUILD__";
import { NO_FILE, handleWordPress, placeIn, sentenceHtml, sentenceIn, wordFiles, wordsIn, wordsOnBoard } from "./words-tab.js?v=__BUILD__";

// Pages kept filled on each side of the one on the screen.
const FILLED_BESIDE = 2;

// What is open.
//   ids      the words, in the order of the list when it was opened
//   shown    those of them that are still there, which are the pages
//   at       the page on the screen
//   goingTo  the page a button or a key has sent it to, while it is on its way; or -1
//   file     the key of the file the list is of, or ""
//   title    that file's name; "" on the board, which has the menu of files instead
let wordView = null; // { ids, shown, at, goingTo, width, file, title, root, lookUpWord, beforeJump }
let listening = false;

const viewSheet = () => document.getElementById("qwView");
const viewPages = () => viewSheet().querySelector(".qw-pages");

export function isWordViewOpen() {
  return Boolean(viewSheet());
}

// `list` is wordsIn()'s, `cardId` the word to open at, and `root` where the list is, to go
// back to. `lookUpWord` is handleWordPress's; `beforeJump` puts away what would be over
// the file that ↪ goes to.
export function openWordView({ list, cardId, file = "", title = "", root, lookUpWord, beforeJump = () => {} }) {
  if (isWordViewOpen() || !list.length) return;
  const ids = list.map(({ card }) => String(card.id));
  wordView = { ids, shown: ids, at: Math.max(0, ids.indexOf(String(cardId))), goingTo: -1, width: 0, file, title, root, lookUpWord, beforeJump };
  const node = document.createElement("section");
  node.id = "qwView";
  node.className = "qw-view";
  node.setAttribute("role", "dialog");
  node.setAttribute("aria-modal", "true");
  node.setAttribute("aria-label", "Your words");
  node.innerHTML = `
    <div class="qw-view-card">
      <header class="qw-view-head">
        <span class="qw-count" aria-live="polite"></span>
        <span class="qw-view-list"></span>
        <button type="button" class="icon-button" data-qw-view-close aria-label="Back to the list">&#215;</button>
      </header>
      <div class="qw-pages"></div>
      <footer class="qw-view-nav">
        <button type="button" class="qw-answer-btn" data-qw-go="-1">&#8249; Previous</button>
        <button type="button" class="qw-answer-btn" data-qw-go="1">Next &#8250;</button>
      </footer>
    </div>`;
  node.addEventListener("click", onViewClick);
  node.addEventListener("keydown", onViewKey);
  node.addEventListener("change", (event) => { if ("qwViewFile" in event.target.dataset) showFile(event.target.value); });
  document.body.appendChild(node);
  const pages = viewPages();
  pages.addEventListener("scroll", onPagesScroll, { passive: true });
  // A finger, or a trackpad, takes over from a button.
  for (const taking of ["pointerdown", "wheel"]) pages.addEventListener(taking, () => { if (wordView) wordView.goingTo = -1; }, { passive: true });
  new ResizeObserver(() => { if (wordView && pages.isConnected && pages.clientWidth !== wordView.width) placePages(); }).observe(pages);
  listenForChanges();
  lockPageScroll();
  layPages();
  currentPage()?.focus({ preventScroll: true });
}

// The view of the board's list, which can go on to another file's words.
export function openWordOnBoard(cardId, lookUpWord) {
  openWordView({ list: wordsOnBoard(), cardId, file: boardFileKey(), root: el.qnBody, lookUpWord });
}

const boardFileKey = () => (qnBoard.wordFile === NO_FILE ? "" : qnBoard.wordFile);

export function closeWordView() {
  const node = viewSheet();
  if (!node) return;
  const { root, shown, at } = wordView;
  node.remove();
  wordView = null;
  stopSpeaking();
  unlockPageScroll();
  // Back at the word that was being read, which need not be the one that was pressed.
  if (shown[at] && root?.isConnected) showCardIn(root, shown[at])?.querySelector("[data-qw-open]")?.focus({ preventScroll: true });
}

function listenForChanges() {
  if (listening) return;
  listening = true;
  const refresh = () => { if (wordView) refreshPages(); };
  onWordsChange(refresh);
  onDictionaryShowsChange(refresh);
  onVoicesChange(refresh);
}

// Another file's words, from the menu: on the board too, so that closing this shows the
// list it was going through.
function showFile(key) {
  qnBoard.wordFile = key;
  qnBoard.query = el.qnSearch.value = "";
  // Its words can all be mastered, where the list was of the ones that are not.
  if (!wordsOnBoard().length) qnBoard.wordFilter = "all";
  renderQuickNotesBoard();
  wordView.ids = wordView.shown = wordsOnBoard().map(({ card }) => String(card.id));
  wordView.file = boardFileKey();
  wordView.at = 0;
  layPages();
}

// ── One word ────────────────────────────────────────────────────────────────

// The words there are now, by id: a list of one file's has only the ones still in it.
function wordsNow() {
  return new Map(wordsIn({ file: wordView.file }).map((entry) => [String(entry.card.id), entry]));
}

function wordPageHtml({ card, places }, file) {
  const { ipa } = readWordAnswer(card.answer);
  const id = escapeHtml(card.id);
  const word = escapeHtml(card.question);
  const mastered = isMastered(card);
  const when = formatRelativeTime(card.pinnedAt || card.updatedAt);
  const here = placeIn({ places }, file);
  const met = sentenceIn({ card, places }, file);
  const fromFiles = places.filter((place) => place.file);
  const jumps = fromFiles.map((place) => `<button type="button" class="qn-card-source" data-qn-jump="${id}" data-qn-place="${escapeHtml(place.key)}" title="Go to where you met it in ${escapeHtml(place.file.title)}">&#8618; ${place === here && file ? "Go to it" : escapeHtml(place.file.title)}</button>`);
  const inOthers = here?.file && fromFiles.length > 1;
  return `
    <div class="qw-page-top">
      <button type="button" class="qw-big" data-qw-lookup="${word}" title="Open it in the dictionary">${word}</button>
      ${speakerHtml(card.question)}
      <button type="button" class="qw-state" data-qw-state="${id}" aria-pressed="${mastered}" title="${mastered ? "Mastered. Press to learn it again" : "Learning. Press when you know it"}">${mastered ? "&#10003; Mastered" : "&#9675; Learning"}</button>
    </div>
    ${sayHtml(card.question, ipa)}
    <div class="qw-meanings">${wordMeaningsHtml(meaningsOfWord(card)) || `<p class="dict-none">No meaning was saved with this word.</p>`}</div>
    ${met ? `<p class="qw-sentence">${sentenceHtml(met)}</p>` : ""}
    <div class="qw-foot">
      ${jumps.join("")}
      ${when ? `<time class="qn-card-time" datetime="${escapeHtml(card.pinnedAt || card.updatedAt || "")}">${escapeHtml(when)}</time>` : ""}
      ${file && inOthers ? `<button type="button" class="qw-remove" data-qw-remove="${id}" data-qn-place="${escapeHtml(here.key)}" title="It stays in the other files it is from">Take out of this file</button>` : ""}
      <button type="button" class="qn-card-copy qn-card-delete" data-qn-delete="${id}" title="Delete this word${inOthers ? " from every file" : ""}" aria-label="Delete ${word}${inOthers ? " from every file" : ""}">&#128465;</button>
    </div>`;
}

// ── The pages ───────────────────────────────────────────────────────────────

const currentPage = () => viewPages().children[wordView.at];

// A page for each word, empty, and the ones about the current word filled.
function layPages() {
  viewPages().innerHTML = wordView.shown.map((id) => `<article class="qw-page" tabindex="-1" data-qn-card="${escapeHtml(id)}"></article>`).join("");
  paintList();
  placePages();
  fillPages();
}

// Puts the current page on the screen, at once.
function placePages() {
  const pages = viewPages();
  wordView.width = pages.clientWidth;
  wordView.goingTo = -1;
  pages.scrollTo({ left: wordView.at * wordView.width, behavior: "instant" });
}

// Fills the pages about the current one, empties the rest, and says which it is.
function fillPages(words = wordsNow()) {
  const { shown, at, file } = wordView;
  const near = [];
  [...viewPages().children].forEach((page, i) => {
    const entry = Math.abs(i - at) <= FILLED_BESIDE ? words.get(shown[i]) : null;
    if (entry) near.push(entry.card);
    paintPage(page, entry ? wordPageHtml(entry, file) : "");
  });
  paintCount();
  readMeaningsOf(near).then((more) => { if (more && wordView) fillPages(); });
}

// Only when it says something else, and with its place and its focus as they were.
function paintPage(page, html) {
  if (page.painted === html || (!html && !page.painted)) return;
  const { scrollTop } = page;
  const held = page.contains(document.activeElement) && document.activeElement !== page
    ? document.activeElement.getAttributeNames().find((name) => name.startsWith("data-")) : "";
  page.innerHTML = page.painted = html;
  page.scrollTop = scrollTop;
  if (held) (page.querySelector(`[${held}]`) || page).focus({ preventScroll: true });
}

function paintCount() {
  const { shown, at } = wordView;
  const node = viewSheet();
  node.querySelector(".qw-count").textContent = `${at + 1} of ${shown.length}`;
  for (const button of node.querySelectorAll("[data-qw-go]")) button.disabled = !shown[at + Number(button.dataset.qwGo)];
}

// Whose words these are: the board's menu of files, or the one file's name.
function paintList() {
  const option = (key, label) => `<option value="${escapeHtml(key)}"${key === qnBoard.wordFile ? " selected" : ""}>${escapeHtml(label)}</option>`;
  viewSheet().querySelector(".qw-view-list").innerHTML = wordView.title
    ? escapeHtml(wordView.title)
    : `<select class="qw-select" data-qw-view-file aria-label="Which file's words">${option("", "All files")}${wordFiles().map((file) => option(file.key, file.title)).join("")}</select>`;
}

// Something about the words changed: here, on the card over this, or in a sync.
function refreshPages() {
  const words = wordsNow();
  const { ids, shown, at } = wordView;
  const left = ids.filter((id) => words.has(id));
  if (!left.length) { closeWordView(); return; }
  if (left.join() === shown.join()) { fillPages(words); return; }
  // One that is back is the one to show. One that is gone leaves its place to the next.
  const back = left.find((id) => !shown.includes(id));
  const showing = left.indexOf(back ?? shown[at]);
  wordView.shown = left;
  wordView.at = showing === -1 ? Math.min(at, left.length - 1) : showing;
  layPages();
  currentPage().focus({ preventScroll: true });
}

// ── Turning them ────────────────────────────────────────────────────────────

function onPagesScroll(event) {
  const pages = event.currentTarget;
  // The last of them can come after the view is closed. And turned round, the page is put
  // back where it was first (the ResizeObserver).
  if (!wordView || !pages.isConnected || pages.clientWidth !== wordView.width) return;
  const at = Math.max(0, Math.min(wordView.shown.length - 1, Math.round(pages.scrollLeft / wordView.width)));
  if (wordView.goingTo !== -1) {
    if (at !== wordView.goingTo) return;
    wordView.goingTo = -1;
  }
  if (at === wordView.at) return;
  wordView.at = at;
  fillPages();
}

function turnPage(by) {
  const at = wordView.at + by;
  if (!wordView.shown[at]) return;
  const pages = viewPages();
  wordView.at = at;
  wordView.goingTo = at;
  fillPages();
  currentPage().scrollTop = 0;
  pages.scrollTo({ left: at * wordView.width, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
}

function onViewClick(event) {
  if (event.target === viewSheet() || event.target.closest("[data-qw-view-close]")) { closeWordView(); return; }
  const go = event.target.closest("[data-qw-go]");
  if (go) { turnPage(Number(go.dataset.qwGo)); return; }
  const { lookUpWord, beforeJump } = wordView;
  if (event.target.closest("[data-qn-jump]")) {
    closeWordView();
    beforeJump();
  }
  handleWordPress(event, lookUpWord);
}

function onViewKey(event) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.target.closest("select")) return;
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  event.preventDefault();
  event.stopPropagation();
  turnPage(event.key === "ArrowLeft" ? -1 : 1);
  // The page, so that the up and down keys scroll it.
  currentPage().focus({ preventScroll: true });
}
