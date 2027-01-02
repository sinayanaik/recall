// Export words: how, and with what in it.
//
// What is exported is the list that was on the screen — one file's words, or what a
// search or Learning left — and the dialog says which that is and how many. What goes
// with each word starts as the dictionary's ⚙ has it, and is asked here because a file
// for someone else can want different things from the card.

import { FONT_CDN_BASE } from "../core/lib-loader.js?v=__BUILD__";
import { escapeHtml } from "../core/text.js?v=__BUILD__";
import { downloadTextFile } from "../cloud/web-decks.js?v=__BUILD__";
import { sayIt } from "../dictionary/say.js?v=__BUILD__";
import { dictionaryShows } from "../dictionary/settings.js?v=__BUILD__";
import { facePath } from "../documents/md-pdf/fonts-core.js?v=__BUILD__";
import { slugifyFileName } from "../export/markdown.js?v=__BUILD__";
import { printViaHiddenIframe } from "../export/run.js?v=__BUILD__";
import { setStatus, showToast } from "../ui/feedback.js?v=__BUILD__";
import { lockPageScroll, unlockPageScroll } from "../ui/overlays.js?v=__BUILD__";
import { meaningsOfWord, readMeaningsOf } from "./word-meanings.js?v=__BUILD__";
import { wordsAnki, wordsCsv, wordsMarkdown, wordsPrintHtml } from "./words-export.js?v=__BUILD__";
import { placeIn, sentenceIn } from "./words-tab.js?v=__BUILD__";
import { isMastered, readWordAnswer } from "./words.js?v=__BUILD__";

const EXPORT_PARTS = [
  ["meanings", "Every meaning"],
  ["hindi", "Hindi meaning"],
  ["hindiSound", "How to say it, in Hindi"],
  ["englishSound", "How to say it, in English"],
  ["symbols", "Phonetic symbols"],
  ["sentence", "The sentence it was met in"],
  ["files", "The file it is from"]
];

let wordsExport = null; // { list, file, title, returnFocus }

const exportDialog = () => document.getElementById("wordsExportModal");

export function isWordsExportOpen() {
  return Boolean(exportDialog());
}

export function closeWordsExport() {
  const node = exportDialog();
  if (!node) return;
  const back = wordsExport?.returnFocus;
  node.remove();
  wordsExport = null;
  unlockPageScroll();
  if (back?.isConnected) back.focus({ preventScroll: true });
}

// `list` is wordsIn()'s (./words-tab.js), `file` the one it is of ({ key, title }) or
// null, and `only` what else narrowed it: "still learning", "matching “light”".
export function openWordsExport({ list, file = null, only = [] }) {
  if (isWordsExportOpen() || !list.length) return;
  const title = file ? `Words from ${file.title}` : "My words";
  wordsExport = { list, file, title, only, returnFocus: document.activeElement };
  const count = `${list.length} word${list.length === 1 ? "" : "s"}`;
  const which = `${count}${file ? ` from ${file.title}` : " from all your files"}${only.length ? `, ${only.join(", ")}` : ""}.`;
  wordsExport.which = which;
  const starts = { meanings: true, sentence: true, files: !file };
  const node = document.createElement("section");
  node.id = "wordsExportModal";
  node.className = "confirm-modal words-export";
  node.setAttribute("role", "dialog");
  node.setAttribute("aria-modal", "true");
  node.setAttribute("aria-labelledby", "wordsExportTitle");
  node.innerHTML = `<div class="confirm-modal-content words-export-content">
    <h3 class="prompt-modal-title" id="wordsExportTitle">Export words</h3>
    <p class="words-export-which">${escapeHtml(which)}</p>
    <fieldset class="dict-settings"><legend>With each word and its first meaning</legend>
      ${EXPORT_PARTS.map(([part, label]) => `<label class="dict-switch"><input type="checkbox" data-export-part="${part}"${(starts[part] ?? dictionaryShows(part)) ? " checked" : ""}> ${label}</label>`).join("")}
    </fieldset>
    <div class="words-export-formats">
      <button type="button" class="sync-modal-btn" data-export-words="pdf"><strong>PDF / print</strong><span>To read or print</span></button>
      <button type="button" class="sync-modal-btn" data-export-words="csv"><strong>Excel (CSV)</strong><span>A row for each word</span></button>
      <button type="button" class="sync-modal-btn" data-export-words="markdown"><strong>Markdown</strong><span>For another notes app</span></button>
      <button type="button" class="sync-modal-btn" data-export-words="anki"><strong>Anki</strong><span>In Anki: File, then Import</span></button>
    </div>
    <div class="sync-modal-actions"><button type="button" class="sync-modal-btn" data-export-cancel>Cancel</button></div>
  </div>`;
  node.addEventListener("click", (event) => {
    const format = event.target.closest("[data-export-words]")?.dataset.exportWords;
    if (format) exportWords(format);
    else if (event.target === node || event.target.closest("[data-export-cancel]")) closeWordsExport();
  });
  document.body.appendChild(node);
  lockPageScroll();
  node.querySelector("[data-export-words]").focus({ preventScroll: true });
}

function exportRow({ card, places }, file, parts) {
  const { ipa } = readWordAnswer(card.answer);
  const [first, ...others] = meaningsOfWord(card).map(({ pos, hindi, meaning }) => ({ pos, hindi: (parts.hindi && hindi) || null, meaning }));
  const { pos = "", hindi = null, meaning = "" } = first || {};
  const said = ipa ? sayIt(card.question, ipa) : null;
  const here = placeIn({ places }, file?.key || "");
  const titles = file ? [here?.file?.title] : places.map((place) => place.file?.title);
  return {
    word: card.question, pos, hindi, meaning,
    more: parts.meanings ? others.filter((each) => each.hindi || each.meaning) : [],
    sayHindi: (parts.hindiSound && said?.hindi) || "",
    sayEnglish: (parts.englishSound && said?.english) || "",
    symbols: parts.symbols ? ipa : "",
    sentence: parts.sentence ? sentenceIn({ card, places }, file?.key || "") : null,
    files: parts.files ? titles.filter(Boolean) : [],
    mastered: isMastered(card),
    saved: String(card.pinnedAt || card.updatedAt || "").slice(0, 10)
  };
}

const hindiFontFaces = () => [400, 700].map((weight) => `@font-face { font-family: "Words Hindi"; font-weight: ${weight}; src: url("${FONT_CDN_BASE}${facePath(`deva|devanagari|${weight}|normal`)}") format("woff"); unicode-range: U+0900-097F, U+200C-200D, U+25CC, U+A8E0-A8FF; }`).join("\n");

async function exportWords(format) {
  const { list, file, title, which } = wordsExport;
  const parts = Object.fromEntries([...exportDialog().querySelectorAll("[data-export-part]")].map((box) => [box.dataset.exportPart, box.checked]));
  exportDialog().querySelectorAll("button").forEach((button) => { button.disabled = true; });
  try {
    if (parts.hindi || parts.meanings) await readMeaningsOf(list.map(({ card }) => card));
    const rows = list.map((entry) => exportRow(entry, file, parts));
    const name = slugifyFileName(title, "words");
    if (format === "pdf") {
      if (!printViaHiddenIframe(wordsPrintHtml(rows, { title, note: which, fontFaces: parts.hindi || parts.hindiSound ? hindiFontFaces() : "" }))) throw new Error("no print frame");
      setStatus("Choose Save as PDF in the print window, or your printer.");
    } else if (format === "csv") downloadTextFile(wordsCsv(rows, parts), `${name}.csv`, "text/csv;charset=utf-8");
    else if (format === "markdown") downloadTextFile(wordsMarkdown(rows, title), `${name}.md`, "text/markdown;charset=utf-8");
    else downloadTextFile(wordsAnki(rows), `${name}-anki.txt`);
    if (format !== "pdf") showToast(`Exported ${rows.length} word${rows.length === 1 ? "" : "s"}`);
  } catch (error) {
    console.warn("Could not export the words", error);
    showToast("Couldn't export the words", "error");
  }
  closeWordsExport();
}
