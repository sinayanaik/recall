// Words: the third part of the drawer beside the text, after Contents and Highlights.
//
// The words saved from the open file, and no others. The rows are the board's
// (src/quick-notes/words-tab.js), and a press on one opens the word view there as it does
// here, with the sentence the word was met in here. "Go to it" stays in the file, so the
// drawer is put away first where it would be over the text.

import { state } from "../core/state.js?v=__BUILD__";
import { openDictionary } from "../dictionary/popup.js?v=__BUILD__";
import { onDictionaryShowsChange } from "../dictionary/settings.js?v=__BUILD__";
import { onVoicesChange } from "../dictionary/speak.js?v=__BUILD__";
import { ensureWordsRead, onWordsChange, openQuickNotesBoard } from "../quick-notes/board.js?v=__BUILD__";
import { openPractise } from "../quick-notes/practise.js?v=__BUILD__";
import { openFile } from "../quick-notes/word-files.js?v=__BUILD__";
import { readHindiOf } from "../quick-notes/word-meanings.js?v=__BUILD__";
import { openWordView } from "../quick-notes/word-view.js?v=__BUILD__";
import { openWordsExport } from "../quick-notes/words-export-dialog.js?v=__BUILD__";
import { handleWordPress, wordRowHtml, wordsIn } from "../quick-notes/words-tab.js?v=__BUILD__";
import { isMastered } from "../quick-notes/words.js?v=__BUILD__";

const wordPanes = new Set();
let listeningForWords = false;
let fileWatch = 0;
let fileListed = "";

const listedFileKey = () => `${state.localDeckId || ""}|${state.deckId || ""}`;

// Another file can be opened with the drawer still out, by half a dozen ways that
// have nothing in common but that the open file is then another. So that is what is
// looked at, twice a second and only while a list is on the screen: another file's
// words under this one's name is the one thing it must never show.
function watchFile() {
  fileWatch ||= setInterval(() => {
    const shown = [...wordPanes].filter((pane) => pane.offsetParent);
    if (!shown.length) { clearInterval(fileWatch); fileWatch = 0; }
    else if (listedFileKey() !== fileListed) shown.forEach(renderDrawerWords);
  }, 500);
}

function listenForWords() {
  if (listeningForWords) return;
  listeningForWords = true;
  const paintShown = () => { for (const pane of wordPanes) if (pane.offsetParent) renderDrawerWords(pane); };
  onWordsChange(paintShown);
  onDictionaryShowsChange(paintShown);
  onVoicesChange(paintShown);
}

const wordsOfFile = () => {
  const file = openFile();
  return { file, list: file ? wordsIn({ file: file.key }) : [] };
};

const lookUpFromDrawer = (text, rect) => openDictionary({ text, rect, savedAs: text });

// The pane, empty until renderDrawerWords is asked for it. `closeForJump` puts the
// drawer away.
export function buildDrawerWords(closeForJump) {
  const pane = document.createElement("div");
  pane.className = "drawer-words notes-toc-scroll";
  pane.addEventListener("click", (event) => {
    const pressedOn = (name) => event.target.closest(`[data-drawer-words="${name}"]`);
    if (pressedOn("practise")) openPractise(() => wordsOfFile().list.map(({ card }) => card), pressedOn("practise"));
    else if (pressedOn("export")) {
      const { file, list } = wordsOfFile();
      openWordsExport({ list, file });
    } else if (pressedOn("all")) {
      closeForJump();
      openQuickNotesBoard({ tab: "words" });
    } else if (event.target.closest("[data-qw-open]")) {
      const { file, list } = wordsOfFile();
      const cardId = event.target.closest("[data-qw-open]").dataset.qwOpen;
      openWordView({ list, cardId, file: file?.key, title: file?.title, root: pane, lookUpWord: lookUpFromDrawer, beforeJump: closeForJump });
    } else handleWordPress(event, lookUpFromDrawer);
  });
  wordPanes.add(pane);
  listenForWords();
  return pane;
}

export async function renderDrawerWords(pane) {
  try { await ensureWordsRead(); } catch {
    pane.innerHTML = `<p class="notes-toc-empty">Couldn't read your words. Close this and open it again.</p>`;
    return;
  }
  fileListed = listedFileKey();
  watchFile();
  const { file, list } = wordsOfFile();
  const learning = list.filter(({ card }) => !isMastered(card)).length;
  const scroll = pane.scrollTop;
  pane.innerHTML = `${list.length ? `
    <p class="drawer-words-count">${list.length} word${list.length === 1 ? "" : "s"} from this file, ${learning ? `${learning} still to learn` : "all mastered"}</p>` : `
    <p class="notes-toc-empty">No words from this file yet. Select a word, press the book on the bar, then <strong>Save word</strong>.</p>`}
    <div class="drawer-words-actions">
      ${list.length ? `<button type="button" class="drawer-side-by-side" data-drawer-words="practise"${learning ? "" : " disabled"}>Practise</button>
      <button type="button" class="drawer-side-by-side" data-drawer-words="export">Export</button>` : ""}
      <button type="button" class="drawer-side-by-side" data-drawer-words="all" title="The words of every file, in Quick Notes">All words</button>
    </div>
    ${list.map(wordRowHtml).join("")}`;
  pane.scrollTop = scroll;
  if (await readHindiOf(list.map(({ card }) => card)) && pane.offsetParent) renderDrawerWords(pane);
}
