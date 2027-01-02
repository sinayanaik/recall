// The dictionary card: a word, how it is said, what it means in Hindi and in English,
// and Save word.
//
// Beside the word on a screen with room, and a sheet at the bottom of a phone,
// where a card beside the word would be over the sentence being read. Built when
// first opened. Escape and the phone's Back close it through OVERLAY_LAYERS
// (src/ui/back-gesture.js), like every other layer.
//
// While it is open the word stays lit where it was met (./word-mark.js), and every
// way of closing it goes through closeDictionary, which lets the word go.
//
// A Hindi line made for one meaning is shown with that meaning, in one button, so
// there is no guessing which goes with which. Those that no source ties to a meaning
// are by themselves and can be chosen so: above the meanings when they are all the
// Hindi there is, and after them when they are more of it. What Save word will keep
// is written out under the meanings.

import { escapeHtml } from "../core/text.js?v=__BUILD__";
import { addWordPlace, openQuickNotesBoard, saveWord, savedWordHere } from "../quick-notes/board.js?v=__BUILD__";
import { fileFinder, placesWithFiles } from "../quick-notes/word-files.js?v=__BUILD__";
import { isMastered, readWordAnswer, wordKey } from "../quick-notes/words.js?v=__BUILD__";
import { prefersMobileStyleProfile } from "../ui/style-tokens.js?v=__BUILD__";
import { openWebSearchFor } from "../ui/web-search.js?v=__BUILD__";
import { dictionaryProblemText } from "./files.js?v=__BUILD__";
import { hindiFor, hindiForText, hindiLineFor, hindiWordsOf } from "./hindi.js?v=__BUILD__";
import { canAskOnline, lookUpHere, lookUpOnline } from "./lookup.js?v=__BUILD__";
import { DICTIONARY_PARTS, dictionaryShows, onDictionaryShowsChange, setDictionaryShows } from "./settings.js?v=__BUILD__";
import { hindiLineHtml, sayHtml, speakerHtml } from "./show.js?v=__BUILD__";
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
//   entries  null while looking; then [{ word, ipa, senses, hindi, hindiProblem, saved }],
//            `saved` being its card, if it is one of the saved words. More than one
//            entry is more than one word: "found", and find's past
//   looking  the online dictionary has been asked for the English and has not answered
//   chosen   [entry, sense, line]: what Save word will keep. A sense or a line of -1
//            is none: a word like "with" has Hindi here and no English entry
//   savedAs  the saved word this was opened from, where it was opened from one
let lookupTurn = 0;
let wordShown = null; // { asked, entries, looking, from, problem, sentence, anchor, rect, range, rects, savedAs, chosen, settings, returnFocus }

const entryShown = () => wordShown.entries[wordShown.chosen[0]];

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
  wordShown = { asked: String(text || "").trim(), entries: null, looking: false, from: "", problem: "", sentence, anchor, rect, range, rects, savedAs, chosen: null, settings, returnFocus };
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

async function showAnswer(answer, mine) {
  const reading = Promise.all(answer.entries.map(async (entry) => {
    entry.hindi ||= await hindiFor(entry.word, (why) => { entry.hindiProblem = why; });
  }));
  const saves = Promise.all(answer.entries.map(async (entry) => { entry.saved = await savedWordHere(entry.word); }));
  let late = false;
  await Promise.race([reading, new Promise((resolve) => { setTimeout(() => { late = true; resolve(); }, HINDI_HEAD_START_MS); })]);
  await saves;
  if (mine !== lookupTurn) return;
  Object.assign(wordShown, { looking: false, problem: "" }, answer, { asked: answer.asked || wordShown.asked });
  // Opened at the word that is saved already, when one of them is.
  const { entries, savedAs } = wordShown;
  const at = Math.max(0, savedAs ? entries.findIndex((entry) => entry.saved && wordKey(entry.word) === wordKey(savedAs)) : entries.findIndex((entry) => entry.saved));
  chooseEntry(at);
  paintDictionary();
  if (!late) return;
  await reading;
  if (mine !== lookupTurn) return;
  chooseMeaning(wordShown.chosen[0], wordShown.chosen[1]);
  paintDictionary();
}

// A word's first meaning; or, kept already, the meaning it was kept with, if that is
// one of these.
function chooseEntry(e) {
  const { senses, saved } = wordShown.entries[e];
  const kept = saved ? readWordAnswer(saved.answer) : null;
  const at = kept ? senses.findIndex((sense) => sense.pos === kept.pos && sense.meaning === kept.meaning) : 0;
  chooseMeaning(e, senses.length ? Math.max(0, at) : -1);
}

// A meaning brings the Hindi that goes with it; with no meaning, the first there is.
function chooseMeaning(e, s) {
  const { senses, hindi = [] } = wordShown.entries[e];
  const line = s === -1 ? (hindi.length ? 0 : -1) : lineOfMeaning(senses, hindi, s);
  wordShown.chosen = [e, s, line];
}

function lineOfMeaning(senses, lines, s) {
  const { pos } = senses[s];
  return hindiLineFor(lines, pos, s + 1, s === senses.findIndex((sense) => sense.pos === pos));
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

const isChosen = (e, s, l) => {
  const chosen = wordShown.chosen || [];
  return chosen[0] === e && (s === null ? chosen[2] === l : chosen[1] === s);
};

const hindiOf = (entry) => (dictionaryShows("hindi") ? entry.hindi || [] : []);

function senseHtml(sense, e, s, line) {
  const more = [
    sense.example ? `<span class="dict-example">&ldquo;${escapeHtml(sense.example)}&rdquo;</span>` : "",
    sense.synonyms ? `<span class="dict-also">Also: ${escapeHtml(sense.synonyms)}</span>` : ""
  ].join("");
  return `<button type="button" class="dict-sense" data-dict-sense="${e}:${s}" aria-pressed="${isChosen(e, s)}">${line ? `<span class="dict-hindi">${hindiLineHtml(line)}</span>` : ""}<span class="dict-meaning">${escapeHtml(sense.meaning)}</span>${more}</button>`;
}

// A line no meaning is known for. Its hint is in the source's own English.
function looseLineHtml(line, e, l) {
  return `<button type="button" class="dict-sense is-hindi" data-dict-hindi="${e}:${l}" aria-pressed="${isChosen(e, null, l)}"><span class="dict-hindi">${hindiLineHtml(line)}</span>${line.hint ? `<span class="dict-hint-en">${escapeHtml(line.hint)}</span>` : ""}</button>`;
}

function entryHtml(entry, e) {
  // Hindi of no part of speech is the word's own, so it comes first, and not again under
  // another entry of the same spelling.
  const isRepeat = wordShown.entries.slice(0, e).some((other) => other.word === entry.word);
  const lines = hindiOf(entry);
  const parts = [...new Set([...(isRepeat ? [] : [""]), ...entry.senses.map((sense) => sense.pos), ...lines.map((line) => line.pos).filter(Boolean)])];
  const groups = parts.map((pos) => {
    const senses = entry.senses.map((sense, s) => {
      if (sense.pos !== pos) return "";
      const line = lines[lineOfMeaning(entry.senses, lines, s)];
      return senseHtml(sense, e, s, line?.sense ? line : null);
    }).join("");
    const loose = lines.map((line, l) => (line.pos === pos && !line.sense ? looseLineHtml(line, e, l) : "")).join("");
    const isMore = loose && lines.some((line) => line.pos === pos && line.sense);
    return `${pos ? `<h3 class="dict-pos">${escapeHtml(pos)}</h3>` : ""}${isMore ? `${senses}<p class="dict-more">More Hindi for this word</p>${loose}` : loose + senses}`;
  }).join("");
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

// What the chosen meaning comes to, as it will be kept.
function chosenWord() {
  const [e, s, l] = wordShown.chosen;
  const entry = wordShown.entries[e];
  const sense = entry.senses[s];
  const line = hindiOf(entry)[l];
  return {
    word: entry.word, ipa: entry.ipa, pos: sense?.pos || line?.pos || "", meaning: sense?.meaning || "",
    hindi: line ? { formal: line.formal, everyday: line.everyday, ai: line.ai, from: line.from, formalOnly: line.formalOnly } : null
  };
}

function savingHtml() {
  const { entries, chosen } = wordShown;
  const choices = entries.reduce((n, entry) => n + entry.senses.length + hindiOf(entry).length, 0);
  if (entryShown().saved || choices < 2) return "";
  const { hindi, meaning, word } = chosenWord();
  const kept = [hindi && `<span lang="hi">${escapeHtml(hindiWordsOf(hindi))}</span>`, escapeHtml(meaning)].filter(Boolean).join(" · ");
  const noHindi = !hindi && hindiOf(entryShown()).length ? " (no Hindi is known for this meaning)" : "";
  return `<p class="dict-hint">Tap the meaning that fits. <span class="dict-saving">Saving${chosen[0] ? ` <strong>${escapeHtml(word)}</strong>` : ""}: ${kept}${noHindi}</span></p>`;
}

// The file the word was met in, when its saved card is not listed there yet.
function fileToAdd() {
  const { saved } = entryShown();
  const find = fileFinder();
  const file = saved && find(wordShown.anchor);
  return file && !placesWithFiles(saved, find).some((place) => place.file?.key === file.key) ? file : null;
}

function saveHtml() {
  const { saved } = entryShown();
  if (!saved) return `<button type="button" class="dict-save" data-dict-save>&#43; Save word</button>`;
  const file = fileToAdd();
  return `<button type="button" class="dict-save is-saved" data-dict-words>&#10003; In your Words &middot; ${isMastered(saved) ? "Mastered" : "Learning"}</button>`
    + (file ? `<button type="button" class="dict-save" data-dict-add title="It is in your Words from another file. Add it to the words of ${escapeHtml(file.title)}">&#43; Add to this file</button>` : "");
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
      ${first ? saveHtml() : ""}
      <button type="button" class="dict-web" data-dict-web>Search the web</button>
      ${from === "online" ? `<span class="dict-from">English from Wiktionary, online</span>` : ""}
    </footer>`;
  node.querySelector(".dict-body").scrollTop = scroll;
  if (held) ((held.selector && node.querySelector(held.selector)) || node).focus({ preventScroll: true });
  placeDictionary(node);
}

// ── What is pressed in it ───────────────────────────────────────────────────

async function keepShownWord(write) {
  const mine = lookupTurn;
  const entry = entryShown();
  const saved = await write();
  if (mine !== lookupTurn || !saved) return;
  entry.saved = saved;
  paintDictionary();
}

// A word that is kept is kept with the meaning it has; another word in the same card
// can still be gone to.
function chooseShown(e, s, l) {
  const entry = wordShown.entries[e];
  const same = wordShown.chosen[0] === e;
  if (entry.saved) {
    if (same) return;
    chooseEntry(e);
  } else if (l === undefined) chooseMeaning(e, s);
  else {
    // A line of Hindi by itself keeps the meaning that is chosen, unless that is
    // another word's, or another part of speech.
    const { pos } = entry.hindi[l];
    const keep = same && entry.senses[wordShown.chosen[1]]?.pos === pos;
    wordShown.chosen = [e, keep ? wordShown.chosen[1] : entry.senses.findIndex((sense) => sense.pos === pos), l];
  }
  paintDictionary();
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
    const { id } = entryShown().saved;
    closeDictionary();
    openQuickNotesBoard({ tab: "words", showCard: id });
  } else if ("dictSave" in asks || "dictAdd" in asks) {
    target.disabled = true;
    keepShownWord(() => ("dictAdd" in asks ? addWordPlace(entryShown().saved, { anchor, sentence }) : saveWord({ ...chosenWord(), sentence, anchor })))
      .finally(() => { target.disabled = false; });
  } else if (asks.dictSense) chooseShown(...asks.dictSense.split(":").map(Number));
  else if (asks.dictHindi) {
    const [e, l] = asks.dictHindi.split(":").map(Number);
    chooseShown(e, null, l);
  }
}
