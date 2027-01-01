// Saved words, underlined in the file they were saved from.
//
// A thin dotted line under each of them in Notes and in a PDF, and a tap on one opens
// its card again. Painted with the CSS Custom Highlight API, so nothing goes into the
// note: no mark to sync, none to take out, and nothing for a copy, an export or a
// highlight to trip over. Where there is no such API there are no lines.
//
// A word is looked for as it was saved and as it was met ("ran", for "run"), and not
// in every form it could take: a guess like "news" under "new" would be a line under
// the wrong word.
//
// Only what is on the screen, or nearly, is read, and only when things are quiet: a
// book is half a million words, and the reader is looking at two hundred.

import { el } from "../core/dom.js?v=__BUILD__";
import { documentStages } from "../documents/doc-scrollers.js?v=__BUILD__";
import { isInkArmed } from "../documents/pdf-ink.js?v=__BUILD__";
import { ensureWordsRead, onWordsChange } from "../quick-notes/board.js?v=__BUILD__";
import { openFile } from "../quick-notes/word-files.js?v=__BUILD__";
import { savedWords, wordsIn } from "../quick-notes/words-tab.js?v=__BUILD__";
import { wordKey } from "../quick-notes/words.js?v=__BUILD__";
import { sentenceAroundRange } from "./context.js?v=__BUILD__";
import { isDictionaryOpen, openDictionary } from "./popup.js?v=__BUILD__";
import { dictionaryShows, onDictionaryShowsChange } from "./settings.js?v=__BUILD__";
import { canPaintRanges } from "./word-mark.js?v=__BUILD__";

const SAVED_MARK = "recall-saved-words";
const SCAN_AFTER_MS = 250;
const SCAN_MARGIN = 300; // px round the screen, so that a short scroll finds them there
const MARKS_MAX = 2000;
// A mouse that clicks twice is selecting the word, not asking about it.
const SECOND_CLICK_MS = 240;

// Not read: what is not prose, and what is hidden on purpose — a line under a blank
// would give the blank away.
const UNMARKED = ".cloze, .katex, .math, pre, code, svg, script, style, button, textarea, input, .diagram-shell, .notes-fold-twisty";
// What a tap on a saved word is for first.
const HAS_ITS_OWN_TAP = "a, button, input, textarea, select, label, summary, mark, .cloze, [role='button'], [contenteditable='true'], .pdf-shape-editor, .dict-pop, .mark-menu";

let savedRanges = []; // [{ range, word }]
let scanTimer = 0;
let scanTurn = 0;
let pressWasFree = false;
let openTimer = 0;

function takeMarksOff() {
  savedRanges = [];
  CSS.highlights.delete(SAVED_MARK);
}

// The words of the open file, by each form they were met in: Map(form → the word).
function formsInFile() {
  const file = openFile();
  const forms = new Map();
  for (const { card, places } of file ? wordsIn({ file: file.key }) : []) {
    const met = places.filter((place) => place.file?.key === file.key).map((place) => place.sentence?.word);
    for (const form of [...met, card.question]) if (wordKey(form)) forms.set(wordKey(form), card.question);
  }
  return forms;
}

function patternFor(forms) {
  const words = [...forms.keys()].sort((a, b) => b.length - a.length)
    .map((form) => form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+"));
  return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${words.join("|")})(?![\\p{L}\\p{M}\\p{N}])`, "giu");
}

function isNearScreen(node) {
  const rect = node.getBoundingClientRect();
  return (rect.width > 0 || rect.height > 0)
    && rect.bottom > -SCAN_MARGIN && rect.top < window.innerHeight + SCAN_MARGIN
    && rect.right > -SCAN_MARGIN && rect.left < window.innerWidth + SCAN_MARGIN;
}

function textOnScreen() {
  const notes = el.notesView && isNearScreen(el.notesView) ? [...el.notesView.children] : [];
  const pages = documentStages().filter(isNearScreen).flatMap((stage) => [...stage.querySelectorAll(".pdf-text-layer")]);
  return [...notes, ...pages].filter(isNearScreen);
}

function rangesIn(root, pattern, forms, out) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, (node) => {
    if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
    return node.matches(UNMARKED) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
  });
  for (let node = walker.nextNode(); node && out.length < MARKS_MAX; node = walker.nextNode()) {
    for (const match of node.data.matchAll(pattern)) {
      const range = document.createRange();
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      out.push({ range, word: forms.get(wordKey(match[0])) });
    }
  }
}

async function markSavedWords() {
  const mine = ++scanTurn;
  if (!dictionaryShows("marks")) { takeMarksOff(); return; }
  try { await ensureWordsRead(); } catch { return; }
  if (mine !== scanTurn) return;
  const forms = savedWords().length ? formsInFile() : new Map();
  if (!forms.size) { takeMarksOff(); return; }
  const pattern = patternFor(forms);
  const found = [];
  for (const root of textOnScreen()) rangesIn(root, pattern, forms, found);
  savedRanges = found;
  const painted = new Highlight(...found.map(({ range }) => range));
  // Under the selection, the word being looked up, and everything else painted so.
  painted.priority = -1;
  CSS.highlights.set(SAVED_MARK, painted);
}

function markSoon() {
  clearTimeout(scanTimer);
  scanTimer = setTimeout(() => {
    if (typeof requestIdleCallback === "function") requestIdleCallback(() => markSavedWords(), { timeout: 1000 });
    else markSavedWords();
  }, SCAN_AFTER_MS);
}

// Something on the page changed or moved. With no words saved there is nothing to
// look for, and this is every scroll and every block of a book arriving.
function markSoonIfAny() {
  if (savedWords().length && dictionaryShows("marks")) markSoon();
}

// ── A tap on one ────────────────────────────────────────────────────────────

function savedWordAt(x, y) {
  return savedRanges.find(({ range }) => range.startContainer.isConnected
    && [...range.getClientRects()].some((rect) => x >= rect.left - 2 && x <= rect.right + 2 && y >= rect.top - 2 && y <= rect.bottom + 4)) || null;
}

const hasSelection = () => {
  const selection = window.getSelection();
  return Boolean(selection && !selection.isCollapsed && selection.rangeCount && selection.getRangeAt(0).toString().trim());
};

function onSavedMarkPress() {
  clearTimeout(openTimer);
  // A tap that puts a selection or the card away is only that.
  pressWasFree = !isDictionaryOpen() && !hasSelection();
}

function onSavedMarkTap(event) {
  if (!savedRanges.length || event.defaultPrevented || event.button !== 0 || event.detail > 1 || !pressWasFree) return;
  const target = event.target instanceof Element ? event.target : null;
  if (!target || target.closest(HAS_ITS_OWN_TAP) || hasSelection() || isInkArmed()) return;
  if (!el.notesView?.contains(target) && !documentStages().some((stage) => stage.contains(target))) return;
  const hit = savedWordAt(event.clientX, event.clientY);
  if (!hit) return;
  const open = () => {
    if (hasSelection()) return;
    const range = hit.range.cloneRange();
    openDictionary({ text: hit.word, savedAs: hit.word, range, rect: range.getBoundingClientRect(), sentence: sentenceAroundRange(range) });
  };
  if (event.pointerType === "mouse") openTimer = setTimeout(open, SECOND_CLICK_MS);
  else open();
}

export function initSavedMarks() {
  if (!canPaintRanges()) return;
  onWordsChange(markSoon);
  onDictionaryShowsChange((part) => { if (part === "marks") markSoon(); });
  const observer = new MutationObserver(markSoonIfAny);
  for (const root of [el.notesView, ...documentStages()].filter(Boolean)) observer.observe(root, { childList: true, subtree: true });
  document.addEventListener("scroll", markSoonIfAny, { capture: true, passive: true });
  window.addEventListener("resize", markSoonIfAny, { passive: true });
  document.addEventListener("pointerdown", onSavedMarkPress, { capture: true, passive: true });
  document.addEventListener("click", onSavedMarkTap);
  markSoon();
}
