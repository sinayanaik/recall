// The dictionary card: a word, what it means, and Save word.
//
// Beside the word on a screen with room, and a sheet at the bottom of a phone,
// where a card beside the word would be over the sentence being read. Built when
// first opened. Escape and the phone's Back close it through OVERLAY_LAYERS
// (src/ui/back-gesture.js), like every other layer.

import { escapeHtml } from "../core/text.js?v=__BUILD__";
import { openQuickNotesBoard, saveWord, savedWordHere } from "../quick-notes/board.js?v=__BUILD__";
import { isMastered } from "../quick-notes/words.js?v=__BUILD__";
import { prefersMobileStyleProfile } from "../ui/style-tokens.js?v=__BUILD__";
import { openWebSearchFor } from "../ui/web-search.js?v=__BUILD__";
import { lookUp } from "./lookup.js?v=__BUILD__";

const DICTIONARY_GAP = 10;
const DICTIONARY_EDGE = 8;

// What the open card is about. `lookupTurn` counts openings, so an answer that comes
// back after another word was opened is dropped.
let lookupTurn = 0;
let wordShown = null; // { asked, entries, from, problem, sentence, anchor, rect, chosen, saved, returnFocus }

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
  document.body.appendChild(node);
  return node;
}

// `rect` is where the word is on screen; `sentence` and `anchor` are what Save
// word keeps with it, taken while the selection was still there.
export async function openDictionary({ text, rect = null, sentence = null, anchor = null }) {
  const node = dictionaryCard() || buildDictionary();
  const mine = ++lookupTurn;
  const returnFocus = isDictionaryOpen() ? wordShown?.returnFocus : document.activeElement;
  wordShown = { asked: String(text || "").trim(), entries: null, from: "", problem: "", sentence, anchor, rect, chosen: null, saved: null, returnFocus };
  node.hidden = false;
  node.classList.toggle("is-sheet", prefersMobileStyleProfile());
  paintDictionary();
  document.addEventListener("pointerdown", closeFromOutside, true);
  node.focus({ preventScroll: true });
  const answer = await lookUp(text);
  if (mine !== lookupTurn) return;
  Object.assign(wordShown, answer, { asked: answer.asked || wordShown.asked });
  if (answer.entries.length) {
    wordShown.chosen = [0, 0];
    wordShown.saved = await savedWordHere(answer.entries[0].word);
    if (mine !== lookupTurn) return;
  }
  paintDictionary();
}

// Opens away from the line being read when it can: below the word, else above,
// else against the edge with the most room.
function placeDictionary(node) {
  node.style.removeProperty("top");
  node.style.removeProperty("left");
  if (node.classList.contains("is-sheet")) return;
  const { width, height } = node.getBoundingClientRect();
  const rect = wordShown.rect || { left: window.innerWidth / 2, right: window.innerWidth / 2, top: window.innerHeight / 3, bottom: window.innerHeight / 3 };
  const fitsBelow = rect.bottom + DICTIONARY_GAP + height <= window.innerHeight - DICTIONARY_EDGE;
  const top = fitsBelow || rect.top - DICTIONARY_GAP - height < DICTIONARY_EDGE ? rect.bottom + DICTIONARY_GAP : rect.top - DICTIONARY_GAP - height;
  node.style.top = `${Math.round(Math.max(DICTIONARY_EDGE, Math.min(top, window.innerHeight - height - DICTIONARY_EDGE)))}px`;
  node.style.left = `${Math.round(Math.max(DICTIONARY_EDGE, Math.min((rect.left + rect.right) / 2 - width / 2, window.innerWidth - width - DICTIONARY_EDGE)))}px`;
}

const sameSense = (a, b) => Boolean(a && b) && a[0] === b[0] && a[1] === b[1];

function senseHtml(sense, at) {
  const more = [
    sense.example ? `<span class="dict-example">&ldquo;${escapeHtml(sense.example)}&rdquo;</span>` : "",
    sense.synonyms ? `<span class="dict-also">Also: ${escapeHtml(sense.synonyms)}</span>` : ""
  ].join("");
  return `<button type="button" class="dict-sense" data-dict-sense="${at.join(":")}" aria-pressed="${sameSense(at, wordShown.chosen)}"><span class="dict-meaning">${escapeHtml(sense.meaning)}</span>${more}</button>`;
}

function entryHtml(entry, e) {
  let pos = null;
  const senses = entry.senses.map((sense, s) => {
    const head = sense.pos !== pos ? `<h3 class="dict-pos">${escapeHtml(sense.pos)}</h3>` : "";
    pos = sense.pos;
    return head + senseHtml(sense, [e, s]);
  }).join("");
  // The first entry's word is the card's heading already.
  return (e ? `<h2 class="dict-other">${escapeHtml(entry.word)}</h2>` : "") + senses;
}

const LOOKUP_PROBLEMS = {
  offline: "You're offline, and this part of the dictionary isn't on this device yet. To have all of it with you, go online and press Download the dictionary, under App in the ☰ menu.",
  unreachable: "Couldn't reach the dictionary. Check the connection and try again.",
  "online-unreachable": "It isn't in the dictionary that comes with the app, and the online one couldn't be reached."
};

function missingHtml() {
  const { asked, problem } = wordShown;
  const words = asked.split(" ");
  // A phrase nobody lists is usually words that somebody does.
  const each = words.length > 1
    ? `<p class="dict-each">Look up ${words.map((w) => `<button type="button" class="dict-link" data-dict-word="${escapeHtml(w)}">${escapeHtml(w)}</button>`).join(" ")}</p>`
    : "";
  return `<p class="dict-missing">${escapeHtml(problem ? LOOKUP_PROBLEMS[problem] : `No entry for “${asked}”.`)}</p>${each}`;
}

function paintDictionary() {
  const node = dictionaryCard();
  const { entries, asked, from, saved, sentence } = wordShown;
  const first = entries?.[0];
  const many = entries && entries.reduce((n, entry) => n + entry.senses.length, 0) > 1;
  const body = !entries
    ? `<p class="dict-missing" role="status">Looking it up…</p>`
    : first ? entries.map(entryHtml).join("") : missingHtml();
  const save = !first ? "" : saved
    ? `<button type="button" class="dict-save is-saved" data-dict-words>&#10003; In your Words &middot; ${isMastered(saved) ? "Mastered" : "Learning"}</button>`
    : `<button type="button" class="dict-save" data-dict-save>&#43; Save word</button>`;
  const scroll = node.querySelector(".dict-body")?.scrollTop || 0;
  const held = node.contains(document.activeElement);
  node.innerHTML = `
    <header class="dict-head">
      <strong class="dict-word">${escapeHtml(first?.word || asked)}</strong>
      ${first?.ipa ? `<span class="dict-ipa">/${escapeHtml(first.ipa)}/</span>` : ""}
      <button type="button" class="icon-button dict-close" data-dict-close aria-label="Close the dictionary">&#215;</button>
    </header>
    <div class="dict-body">${body}</div>
    ${first && sentence ? `<p class="dict-sentence">${escapeHtml(sentence.before)}<mark>${escapeHtml(sentence.word)}</mark>${escapeHtml(sentence.after)}</p>` : ""}
    ${first && many && !saved ? `<p class="dict-hint">Tap the meaning that fits. That is the one saved.</p>` : ""}
    <footer class="dict-foot">
      ${save}
      <button type="button" class="dict-web" data-dict-web>Search the web</button>
      ${from === "online" ? `<span class="dict-from">From Wiktionary, online</span>` : ""}
    </footer>`;
  node.querySelector(".dict-body").scrollTop = scroll;
  // The button that was pressed has just been replaced: keep the keyboard here.
  if (held) node.focus({ preventScroll: true });
  placeDictionary(node);
}

async function saveShownWord() {
  const { entries, chosen, sentence, anchor } = wordShown;
  const [e, s] = chosen;
  const sense = entries[e].senses[s];
  const mine = lookupTurn;
  const saved = await saveWord({
    word: entries[e].word, ipa: entries[e].ipa, pos: sense.pos, meaning: sense.meaning, sentence, anchor
  });
  if (mine !== lookupTurn || !saved) return;
  wordShown.saved = saved;
  paintDictionary();
}

function onDictionaryClick(event) {
  const target = event.target.closest("button");
  if (!target || !wordShown) return;
  if ("dictClose" in target.dataset) return closeDictionary();
  if ("dictWeb" in target.dataset) return openWebSearchFor(wordShown.entries?.[0]?.word || wordShown.asked);
  if (target.dataset.dictWord) {
    openDictionary({ ...wordShown, text: target.dataset.dictWord });
    return;
  }
  if ("dictWords" in target.dataset) {
    const id = wordShown.saved.id;
    closeDictionary();
    openQuickNotesBoard({ tab: "words", showCard: id });
    return;
  }
  if ("dictSave" in target.dataset) {
    target.disabled = true;
    saveShownWord().finally(() => { target.disabled = false; });
    return;
  }
  if (target.dataset.dictSense && !wordShown.saved) {
    wordShown.chosen = target.dataset.dictSense.split(":").map(Number);
    dictionaryCard().querySelectorAll("[data-dict-sense]").forEach((node) =>
      node.setAttribute("aria-pressed", String(node === target)));
    // Two entries are two words ("found", and find's past): which one is being
    // saved decides whether it is already kept.
    const entry = wordShown.entries[wordShown.chosen[0]];
    const mine = lookupTurn;
    savedWordHere(entry.word).then((saved) => {
      if (mine !== lookupTurn || !saved) return;
      wordShown.saved = saved;
      paintDictionary();
    });
  }
}
