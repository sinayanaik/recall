// The dictionary card: a word, how it is said, everything it means in Hindi and in
// English, and Save word.
//
// Beside the word on a screen with room, and a sheet at the bottom of a phone,
// where a card beside the word would be over the sentence being read. Built when
// first opened. Escape and the phone's Back close it through OVERLAY_LAYERS
// (src/ui/back-gesture.js), like every other layer.
//
// While it is open the word stays lit where it was met (./word-mark.js), and every
// way of closing it goes through closeDictionary, which lets the word go.
//
// Save word keeps all of it, and nothing has to be chosen first. A press on a meaning
// marks it as the one that fits the sentence: it is the first on the saved word, and
// another press takes the mark off. That can be done before the word is saved and after.
//
// What is shown is what is saved: one list (meaningsWithHindi, ./hindi.js), with each line
// of Hindi beside the meaning it was made for, and what goes with none of them by itself.

import { escapeHtml } from "../core/text.js?v=__BUILD__";
import { addWordPlace, markWordMeaning, openQuickNotesBoard, saveWord, savedWordHere } from "../quick-notes/board.js?v=__BUILD__";
import { fileFinder, placesWithFiles } from "../quick-notes/word-files.js?v=__BUILD__";
import { closeWordView } from "../quick-notes/word-view.js?v=__BUILD__";
import { findMeaning, isMastered, readWordAnswer, wordKey } from "../quick-notes/words.js?v=__BUILD__";
import { prefersMobileStyleProfile } from "../ui/style-tokens.js?v=__BUILD__";
import { openWebSearchFor } from "../ui/web-search.js?v=__BUILD__";
import { dictionaryProblemText } from "./files.js?v=__BUILD__";
import { hindiFor, hindiForText, meaningsWithHindi } from "./hindi.js?v=__BUILD__";
import { canAskOnline, lookUpHere, lookUpOnline } from "./lookup.js?v=__BUILD__";
import { DICTIONARY_PARTS, dictionaryShows, onDictionaryShowsChange, setDictionaryShows } from "./settings.js?v=__BUILD__";
import { FITS_MARK, meaningGroupsHtml, meaningHtml, sayHtml, speakerHtml } from "./show.js?v=__BUILD__";
import { canSpeak, onVoicesChange, speakWord, stopSpeaking } from "./speak.js?v=__BUILD__";
import { canPaintRanges, keepWordLit, letWordGo, litWordElement, litWordRect } from "./word-mark.js?v=__BUILD__";

const DICTIONARY_GAP = 10;
const DICTIONARY_EDGE = 8;
const DICTIONARY_MIN_HEIGHT = 260;
// The English does not wait for the Hindi, but it gives it this long: read off the
// device the two arrive together, and a card that grows as it is read is worse.
const HINDI_HEAD_START_MS = 150;

// What the open card is about. `lookupTurn` counts openings, so an answer that comes
// back after another word was opened is dropped.
//
//   entries  null while looking; then [{ word, ipa, senses, hindi, hindiProblem, saved, marked }],
//            `saved` being its card, if it is one of the saved words, and `marked` which of
//            its meanings (meaningsOf) is marked, or -1. More than one entry is more than
//            one word: "found", and find's past. Each is saved by itself
//   looking  the online dictionary has been asked for the English and has not answered
//   savedAs  the saved word this was opened from, where it was opened from one
let lookupTurn = 0;
let wordShown = null; // { asked, entries, looking, from, problem, sentence, anchor, rect, range, rects, savedAs, settings, returnFocus }

const dictionaryCard = () => document.getElementById("dictPop");

export function isDictionaryOpen() {
  return Boolean(dictionaryCard() && !dictionaryCard().hidden);
}

export function closeDictionary() {
  const node = dictionaryCard();
  if (!node || node.hidden) return;
  lookupTurn += 1;
  node.hidden = true;
  document.removeEventListener("pointerdown", closeFromOutside, true);
  letWordGo();
  stopSpeaking();
  const back = wordShown?.returnFocus;
  wordShown = null;
  if (back?.isConnected && node.contains(document.activeElement)) back.focus({ preventScroll: true });
}

function closeFromOutside(event) {
  if (!dictionaryCard()?.contains(event.target)) closeDictionary();
}

function buildDictionary() {
  const node = document.createElement("section");
  node.id = "dictPop";
  node.className = "dict-pop";
  node.hidden = true;
  node.tabIndex = -1;
  node.setAttribute("role", "dialog");
  node.setAttribute("aria-label", "Dictionary");
  node.addEventListener("click", onDictionaryClick);
  node.addEventListener("change", (event) => {
    const part = event.target.dataset.dictShow;
    if (part) setDictionaryShows(part, event.target.checked);
  });
  const paintAgain = () => { if (isDictionaryOpen()) paintDictionary(); };
  onDictionaryShowsChange(paintAgain);
  onVoicesChange(paintAgain);
  document.body.appendChild(node);
  return node;
}

// `rect` is where the word is on screen, and `range` or `rects` what to keep lit
// there (./word-mark.js); `sentence` and `anchor` are what Save word keeps with it.
// All taken while the selection was still there.
export async function openDictionary({ text, rect = null, range = null, rects = null, sentence = null, anchor = null, savedAs = "" }) {
  const node = dictionaryCard() || buildDictionary();
  const mine = ++lookupTurn;
  const returnFocus = isDictionaryOpen() ? wordShown?.returnFocus : document.activeElement;
  const settings = Boolean(isDictionaryOpen() && wordShown?.settings);
  wordShown = { asked: String(text || "").trim(), entries: null, looking: false, from: "", problem: "", sentence, anchor, rect, range, rects, savedAs, settings, returnFocus };
  node.hidden = false;
  node.classList.toggle("is-sheet", prefersMobileStyleProfile());
  node.classList.remove("is-top");
  keepWordLit({ range, rects });
  paintDictionary();
  document.addEventListener("pointerdown", closeFromOutside, true);
  node.focus({ preventScroll: true });

  const here = await lookUpHere(text);
  if (mine !== lookupTurn) return;
  if (here.entries.length) { await showAnswer(here, mine); return; }
  // No English on this device. There can be Hindi: "with" and "Monday" have some.
  const hindi = await hindiForText(here.asked, (why) => { here.problem ||= why; });
  if (mine !== lookupTurn) return;
  const hindiOnly = hindi && { word: hindi.word, ipa: "", senses: [], hindi: hindi.lines };
  const asking = canAskOnline(here);
  if (hindiOnly) await showAnswer({ ...here, entries: [hindiOnly], looking: asking }, mine);
  const answer = await lookUpOnline(here);
  if (mine !== lookupTurn) return;
  if (answer.entries.length) await showAnswer(answer, mine);
  else if (hindiOnly) { wordShown.looking = false; wordShown.problem = answer.problem; paintDictionary(); }
  else { Object.assign(wordShown, answer, { asked: answer.asked || wordShown.asked }); paintDictionary(); }
}

// Two words spelt the same are one word here, as they are in Words: the online dictionary
// has an entry for each.
function oneForEachWord(entries) {
  const words = new Map();
  for (const entry of entries) {
    const same = words.get(wordKey(entry.word));
    if (same) same.senses = [...same.senses, ...entry.senses];
    else words.set(wordKey(entry.word), { ...entry, marked: -1 });
  }
  return [...words.values()];
}

async function showAnswer(answer, mine) {
  const entries = oneForEachWord(answer.entries);
  const reading = Promise.all(entries.map(async (entry) => {
    entry.hindi ||= await hindiFor(entry.word, (why) => { entry.hindiProblem = why; });
  }));
  const saves = Promise.all(entries.map(async (entry) => { entry.saved = await savedWordHere(entry.word); }));
  let late = false;
  await Promise.race([reading, new Promise((resolve) => { setTimeout(() => { late = true; resolve(); }, HINDI_HEAD_START_MS); })]);
  await saves;
  if (mine !== lookupTurn) return;
  // Opened from a saved word, that one is the card's.
  const { savedAs } = wordShown;
  if (savedAs) entries.sort((a, b) => (wordKey(b.word) === wordKey(savedAs)) - (wordKey(a.word) === wordKey(savedAs)));
  Object.assign(wordShown, { looking: false, problem: "" }, answer, { entries, asked: answer.asked || wordShown.asked });
  entries.forEach(readMark);
  paintDictionary();
  if (!late) return;
  await reading;
  if (mine !== lookupTurn) return;
  entries.forEach(readMark);
  paintDictionary();
}

// Everything a word means, as it is shown and as it will be kept.
const meaningsOf = (entry) => meaningsWithHindi(entry.senses, hindiOf(entry));

// The meaning a saved word has marked. One kept when only one was kept has the meaning
// that was picked then, which is a mark if it is not just the first there is.
function readMark(entry) {
  if (!entry.saved) return;
  const kept = readWordAnswer(entry.saved.answer);
  const at = findMeaning(meaningsOf(entry), kept);
  entry.marked = kept.fits || (at > 0 && !kept.more.length) ? at : -1;
}

// The word is never under its own card. The card opens below it, else above it, else on
// the roomier of the two and no taller than the room there; and in a window too low for
// that, beside it. A sheet is where it is, so there it is
// the text that moves, by as little as shows the word; and where the text can go no
// further the sheet keeps to one side of it, the top or the bottom, whichever is
// roomier.
function placeDictionary(node) {
  node.style.removeProperty("top");
  node.style.removeProperty("left");
  node.style.removeProperty("max-height");
  if (node.classList.contains("is-sheet")) { uncoverWord(node); return; }
  const { width, height } = node.getBoundingClientRect();
  const rect = litWordRect() || wordShown.rect || { left: window.innerWidth / 2, right: window.innerWidth / 2, top: window.innerHeight / 3, bottom: window.innerHeight / 3 };
  const inside = (at, size, whole) => `${Math.round(Math.max(DICTIONARY_EDGE, Math.min(at, whole - size - DICTIONARY_EDGE)))}px`;
  const below = window.innerHeight - rect.bottom - DICTIONARY_GAP - DICTIONARY_EDGE;
  const above = rect.top - DICTIONARY_GAP - DICTIONARY_EDGE;
  const isBelow = height <= below || (height > above && below >= above);
  const tall = Math.min(height, Math.max(isBelow ? below : above, DICTIONARY_MIN_HEIGHT));
  const toRight = rect.right + DICTIONARY_GAP;
  const isBeside = tall > (isBelow ? below : above);
  const beside = toRight + width <= window.innerWidth - DICTIONARY_EDGE ? toRight : rect.left - DICTIONARY_GAP - width;
  if (tall < height) node.style.maxHeight = `${Math.floor(isBeside ? window.innerHeight - 2 * DICTIONARY_EDGE : tall)}px`;
  const size = node.getBoundingClientRect().height;
  node.style.top = inside(isBelow ? rect.bottom + DICTIONARY_GAP : rect.top - DICTIONARY_GAP - size, size, window.innerHeight);
  node.style.left = inside(isBeside ? beside : (rect.left + rect.right) / 2 - width / 2, width, window.innerWidth);
}

function uncoverWord(node) {
  if (node.classList.contains("is-top")) { keepToSide(node); return; }
  const covered = () => {
    const rect = litWordRect();
    return rect ? Math.ceil(rect.bottom + DICTIONARY_GAP - node.getBoundingClientRect().top) : 0;
  };
  let by = covered();
  if (by <= 0) return;
  for (let box = litWordElement(); box && by > 0; box = box.parentElement) {
    if (box.scrollHeight <= box.clientHeight + 1 || !/auto|scroll/.test(getComputedStyle(box).overflowY)) continue;
    box.scrollBy({ top: by, behavior: "instant" });
    by = covered();
  }
  if (by <= 0) return;
  const { top, bottom } = litWordRect();
  node.classList.toggle("is-top", top > window.innerHeight - bottom);
  keepToSide(node);
}

function keepToSide(node) {
  const rect = litWordRect();
  if (!rect) return;
  const room = node.classList.contains("is-top") ? rect.top : window.innerHeight - rect.bottom;
  node.style.maxHeight = `min(64vh, ${Math.round(Math.max(DICTIONARY_MIN_HEIGHT, room - DICTIONARY_GAP))}px)`;
}

// ── What is in it ───────────────────────────────────────────────────────────

const hindiOf = (entry) => (dictionaryShows("hindi") ? entry.hindi || [] : []);

function entryHtml(entry, e) {
  const groups = meaningGroupsHtml(meaningsOf(entry), (meaning, at, number) => {
    const isMarked = entry.marked === at;
    return `<button type="button" class="dict-sense${number ? " is-numbered" : ""}" data-dict-sense="${e}:${at}" aria-pressed="${isMarked}" title="${isMarked ? "Marked as the meaning that fits. Press to take the mark off" : "Press if this is the meaning that fits: it will be first"}">${number ? `<span class="dict-number">${number}</span>` : ""}${isMarked ? FITS_MARK : ""}${meaningHtml(meaning)}</button>`;
  });
  const said = !dictionaryShows("hindi") || !entry.hindi || entry.hindi.length ? "" : `<p class="dict-none">${entry.hindiProblem ? `<strong>The Hindi isn't here yet.</strong> ${problemHtml(entry.hindiProblem)}` : "No Hindi for this word yet."}</p>`;
  // The first entry's word is the card's heading already.
  const head = e ? `<h2 class="dict-other">${escapeHtml(entry.word)} ${speakerHtml(entry.word)}</h2>${sayHtml(entry.word, entry.ipa)}` : "";
  return head + said + groups;
}

// Why it could not be found out, and the way to ask again — except of a page that is
// older than the dictionary, which would be told the same.
function problemHtml(problem) {
  const text = problem === "online-unreachable" ? "It isn't in the dictionary that comes with the app, and the online one couldn't be reached." : dictionaryProblemText(problem);
  return `${escapeHtml(text)}${problem === "outdated" ? "" : ` <button type="button" class="dict-link" data-dict-again>Try again</button>`}`;
}

function missingHtml() {
  const { asked, problem } = wordShown;
  const words = asked.split(" ");
  // A phrase nobody lists is usually words that somebody does.
  const each = words.length > 1
    ? `<p class="dict-each">Look up ${words.map((w) => `<button type="button" class="dict-link" data-dict-word="${escapeHtml(w)}">${escapeHtml(w)}</button>`).join(" ")}</p>`
    : "";
  return `<p class="dict-missing">${problem ? problemHtml(problem) : escapeHtml(`No entry for “${asked}”.`)}</p>${each}`;
}

// Hindi and no English: why, or that it is being looked for.
function noEnglishHtml() {
  const { entries, looking, problem } = wordShown;
  if (entries.some((entry) => entry.senses.length)) return "";
  return `<p class="dict-none"${looking ? ` role="status"` : ""}>${looking ? "Looking for the English meaning…" : problem && problem !== "online-unreachable" ? problemHtml(problem) : "No English meaning for this one."}</p>`;
}

function settingsHtml() {
  // The underlines are painted in a way not every browser has.
  const switches = DICTIONARY_PARTS.filter(([part]) => part !== "marks" || canPaintRanges()).map(([part, label]) => `<label class="dict-switch"><input type="checkbox" data-dict-show="${part}"${dictionaryShows(part) ? " checked" : ""}> ${escapeHtml(label)}</label>`).join("");
  return `<fieldset class="dict-settings" id="dictSettings"><legend>Show in the dictionary</legend>${switches}${canSpeak() ? "" : `<p class="dict-none">This device has no English voice, so there is no button to hear a word.</p>`}</fieldset>`;
}

// That all of it is kept, said once and quietly. Nothing is asked.
function savingHtml() {
  const { entries } = wordShown;
  const counts = entries.map((entry) => meaningsOf(entry).length);
  if (!counts.some((count) => count > 1)) return "";
  const isMarked = entries.some((entry) => entry.marked !== -1);
  const isSaved = entries.every((entry) => entry.saved);
  const all = entries.length > 1 ? "every meaning" : counts[0] === 2 ? "both meanings" : `all ${counts[0]} meanings`;
  const said = [!isSaved && `Saves ${all}${isMarked ? ", the marked one first" : ""}.`, !isMarked && "Tap one to put it first."].filter(Boolean).join(" ");
  return said && `<p class="dict-hint">${said}</p>`;
}

// The file the word was met in, when its saved card is not listed there yet.
function fileToAdd({ saved }) {
  const find = fileFinder();
  const file = saved && find(wordShown.anchor);
  return file && !placesWithFiles(saved, find).some((place) => place.file?.key === file.key) ? file : null;
}

// Two words found are two to save, and each button says which it is for.
function saveHtml(entry, e) {
  const { saved } = entry;
  const isOneOf = wordShown.entries.length > 1;
  const word = escapeHtml(entry.word);
  if (!saved) return `<button type="button" class="dict-save" data-dict-save="${e}">&#43; Save ${isOneOf ? word : "word"}</button>`;
  const file = fileToAdd(entry);
  return `<button type="button" class="dict-save is-saved" data-dict-words="${e}">&#10003; ${isOneOf ? `${word} is in` : "In"} your Words &middot; ${isMastered(saved) ? "Mastered" : "Learning"}</button>`
    + (file ? `<button type="button" class="dict-save" data-dict-add="${e}" title="It is in your Words from another file. Add it to the words of ${escapeHtml(file.title)}">&#43; Add ${isOneOf ? `${word} ` : ""}to this file</button>` : "");
}

// A button that is replaced by painting, found again by what it does.
function pressedControl(node) {
  const held = document.activeElement;
  if (!node.contains(held)) return null;
  const name = held.getAttributeNames().find((attribute) => attribute.startsWith("data-dict-"));
  return { selector: name ? `[${name}="${CSS.escape(held.getAttribute(name))}"]` : "" };
}

function paintDictionary() {
  const node = dictionaryCard();
  const { entries, asked, from, sentence, settings } = wordShown;
  const first = entries?.[0];
  const body = !entries
    ? `<p class="dict-missing" role="status">Looking it up…</p>`
    : first ? noEnglishHtml() + entries.map(entryHtml).join("") : missingHtml();
  const scroll = node.querySelector(".dict-body")?.scrollTop || 0;
  const held = pressedControl(node);
  node.innerHTML = `
    <header class="dict-head">
      <strong class="dict-word">${escapeHtml(first?.word || asked)}</strong>
      ${first ? speakerHtml(first.word) + sayHtml(first.word, first.ipa) : ""}
      <button type="button" class="icon-button dict-gear" data-dict-settings aria-expanded="${settings}" aria-label="What the dictionary shows" title="What the dictionary shows">&#9881;</button>
      <button type="button" class="icon-button dict-close" data-dict-close aria-label="Close the dictionary">&#215;</button>
    </header>
    <div class="dict-body">${settings ? settingsHtml() : ""}${body}</div>
    ${first && sentence ? `<p class="dict-sentence">${escapeHtml(sentence.before)}<mark>${escapeHtml(sentence.word)}</mark>${escapeHtml(sentence.after)}</p>` : ""}
    ${first ? savingHtml() : ""}
    <footer class="dict-foot">
      ${first ? entries.map(saveHtml).join("") : ""}
      <button type="button" class="dict-web" data-dict-web>Search the web</button>
      ${from === "online" ? `<span class="dict-from">English from Wiktionary, online</span>` : ""}
    </footer>`;
  node.querySelector(".dict-body").scrollTop = scroll;
  if (held) ((held.selector && node.querySelector(held.selector)) || node).focus({ preventScroll: true });
  placeDictionary(node);
}

// ── What is pressed in it ───────────────────────────────────────────────────

async function keepShownWord(entry, write) {
  const mine = lookupTurn;
  const saved = await write();
  if (mine !== lookupTurn || !saved) return false;
  entry.saved = saved;
  paintDictionary();
  return true;
}

// Marks a meaning, or takes its mark off. On a word that is saved it is written at once,
// and put back if it could not be.
async function markShown(e, at) {
  const entry = wordShown.entries[e];
  const before = entry.marked;
  entry.marked = before === at ? -1 : at;
  paintDictionary();
  if (!entry.saved || await keepShownWord(entry, () => markWordMeaning(entry.saved, meaningsOf(entry), entry.marked))) return;
  entry.marked = before;
  if (wordShown?.entries?.includes(entry)) paintDictionary();
}

function onDictionaryClick(event) {
  const target = event.target.closest("button");
  if (!target || !wordShown) return;
  const asks = target.dataset;
  const { sentence, anchor } = wordShown;
  if ("dictClose" in asks) closeDictionary();
  else if ("dictWeb" in asks) openWebSearchFor(wordShown.entries?.[0]?.word || wordShown.asked);
  else if ("dictSpeak" in asks) speakWord(asks.dictSpeak);
  else if ("dictSettings" in asks) {
    wordShown.settings = !wordShown.settings;
    paintDictionary();
    if (wordShown.settings) dictionaryCard().querySelector(".dict-body").scrollTop = 0;
  } else if (asks.dictWord) openDictionary({ ...wordShown, text: asks.dictWord });
  else if ("dictAgain" in asks) openDictionary({ ...wordShown, text: wordShown.asked });
  else if ("dictWords" in asks) {
    const { id } = wordShown.entries[asks.dictWords].saved;
    closeDictionary();
    closeWordView();
    openQuickNotesBoard({ tab: "words", showCard: id });
  } else if ("dictSave" in asks || "dictAdd" in asks) {
    target.disabled = true;
    const entry = wordShown.entries[asks.dictSave ?? asks.dictAdd];
    const { word, ipa, marked } = entry;
    keepShownWord(entry, () => ("dictAdd" in asks ? addWordPlace(entry.saved, { anchor, sentence }) : saveWord({ word, ipa, meanings: meaningsOf(entry), marked, sentence, anchor })))
      .finally(() => { target.disabled = false; });
  } else if (asks.dictSense) markShown(...asks.dictSense.split(":").map(Number));
}
