// Words: looked up, kept with their Hindi, and found again in the file they are from.
//
//   node tools/words-check.mjs
//   node tools/words-check.mjs --only=lit      (cases whose name matches)
//
// tools/dictionary-check.mjs asks whether the dictionary is right and
// tools/quick-notes-check.mjs whether what is saved survives. This is what is between
// them, in the real app: the word that has to stay lit while its card is open and to go
// dark however the card is closed; the Hindi that goes with each meaning; every meaning
// kept with one press, and read again a word at a time, a swipe apart; one word met in two
// files, which is one word and in both of their lists; the drawer and
// the lines under saved words, which are only ever the open file's; and a list exported
// four ways and read back. And the dictionary itself: on a network that refuses
// compressed files, on one that refuses it altogether, and fetched without being asked.

import { MS, iso, quickNotesCloud, runCases } from "./quick-notes-harness.mjs";

const ONLY = (process.argv.find((a) => a.startsWith("--only=")) || "").slice(7);

const BIOLOGY = "# Cells\n\nThe colony showed an ephemeral response to heat. [An ephemeral link](https://example.com) and a {{ephemeral}} blank.\n\nIt ran with great speed.\n";
const HISTORY = "# Empires\n\nTheir ephemeral empire left no laws behind. Justice was slow.\n\nThe people waited.\n";

// Two files, and a word saved before there was any Hindi, unless `words` says otherwise.
function twoFiles({ words = [], notes = 0 } = {}) {
  const seed = quickNotesCloud({ notes, words, sourceNotes: BIOLOGY });
  seed.decks.push({ ...seed.decks[1], id: "d-hist", title: "History", notes: HISTORY });
  return seed;
}

// What a page has painted under a name: the text of each range.
const PAGE_HELPERS = `
  const t = window.__t;
  const V = "?v=__BUILD__";
  const $ = (s) => document.querySelector(s);
  const text = (s) => $(s)?.textContent.trim() || "";
  const painted = (name) => [...(CSS.highlights.get(name) || [])].map((r) => r.toString());
  const lit = () => painted("recall-dict-word");
  const marked = () => painted("recall-saved-words");
  const { dictionaryShows } = await import("/src/dictionary/settings.js" + V);
  // With its Hindi, which a busy machine brings a moment after the English, or with what
  // is said where there is none.
  const ready = () => t.until(() => $("#dictPop [data-dict-save], #dictPop .is-saved") && ($("#dictPop .dict-hindi, #dictPop .dict-none") || !dictionaryShows("hindi")));
  const saveIt = async () => { t.press("#dictPop [data-dict-save]"); await t.until(() => $("#dictPop .is-saved")); };
  const choose = (selector, value) => { const s = $(selector); s.value = value; s.dispatchEvent(new Event("change", { bubbles: true })); };
  const fileOption = (title) => [...document.querySelectorAll("[data-qw-file] option")].find((o) => o.textContent.startsWith(title))?.value;
  const escape = () => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await t.signIn();
  await t.sync();
`;
const inPage = (body) => `async (pdf) => {${PAGE_HELPERS}${body}}`;

const CASES = [
  {
    name: "lit: the word stays lit while its card is open, and goes dark however it is closed",
    seed: twoFiles,
    run: inPage(`
      await t.openSource();
      const open = async () => { await t.lookUpInNotes("ephemeral"); await ready(); return lit(); };
      const out = { open: await open(), selection: getSelection().toString() };
      const closers = {
        cross: () => t.press("[data-dict-close]"),
        escape,
        outside: () => document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })),
        file: () => t.openFile("d-hist"),
        signout: () => t.signOut()
      };
      out.after = {};
      for (const [name, close] of Object.entries(closers)) {
        const was = await open();
        await close();
        out.after[name] = { was: was.length, now: lit().length, hidden: $("#dictPop").hidden };
        if (name === "file") await t.openSource();
      }
      return out;`),
    expect: (o) => [
      [JSON.stringify(o.open) === '["ephemeral"]' && !o.selection, "the word is lit, with the selection let go", o],
      ...["cross", "escape", "outside", "file", "signout"].map((how) => [
        o.after?.[how]?.was === 1 && o.after[how].now === 0 && o.after[how].hidden, `...and dark again after ${{ cross: "×", escape: "Escape", outside: "a tap elsewhere", file: "another file opening", signout: "signing out" }[how]}`, o.after?.[how]])
    ]
  },
  {
    name: "lit-elsewhere: in the Markdown editor and in a PDF",
    pdf: [["Page one."], ["The colony showed an ephemeral response."]],
    seed: twoFiles,
    run: inPage(`
      const { setViewMode } = await import("/src/ui/view-mode.js" + V);
      await t.openSource();
      $("#editNotesBtn").click();
      const box = $("#notesEdit");
      await t.until(() => $(".cm-content"), 4000);
      await t.wait(200);
      const at = box.value.indexOf("ephemeral");
      box.focus();
      box.setSelectionRange(at, at + 9);
      box.dispatchEvent(new Event("select", { bubbles: true }));
      await t.pressBook();
      await ready();
      const spot = $("#dictWordBoxes > span")?.getBoundingClientRect();
      const under = spot && document.elementsFromPoint(spot.left + spot.width / 2, spot.top + spot.height / 2).some((n) => n.closest(".cm-content, #notesEdit"));
      await saveIt();
      t.press("[data-dict-close]");
      const editor = { boxed: Boolean(spot && spot.width > 20), under, gone: !$("#dictWordBoxes") };
      $("#editNotesBtn").click();
      const [imports, view] = await Promise.all([import("/src/import/pdf.js" + V), import("/src/documents/pdf-view.js" + V)]);
      await imports.importPdfFile(new File([new Uint8Array(pdf)], "Heat.pdf", { type: "application/pdf" }), null);
      const entry = await t.until(() => t.lib.readLocalDeckIndex().find((e) => e.title === "Heat"));
      await t.lib.loadDeckFromLibrary(entry.id);
      (await import("/src/ui/deck-header.js" + V)).closeMyDecksPanel();
      setViewMode("document");
      await view.openDocumentView({ force: true });
      await view.whenDocumentPageReady(1);
      view.scrollToDocumentPage(2, 0, { smooth: false });
      await view.whenDocumentPageReady(2);
      const layer = await t.until(() => { const l = $('.pdf-page[data-page-number="2"] .pdf-text-layer'); return l && /ephemeral/.test(l.textContent) && l; }, 8000);
      await t.wait(700);
      const before = marked();
      t.select(layer, "ephemeral");
      await t.pressBook();
      await ready();
      const paper = { lit: lit(), before, add: text("[data-dict-add]") };
      t.press("[data-dict-add]");
      await t.until(() => !$("[data-dict-add]"));
      t.press("[data-dict-close]");
      paper.after = lit().length;
      await t.until(() => marked().length, 3000);
      paper.marked = marked();
      return { editor, paper };`),
    expect: (o) => [
      [o.editor?.boxed && o.editor.under && o.editor.gone, "in the editor a box is over the word, and goes with the card", o.editor],
      [JSON.stringify(o.paper?.lit) === '["ephemeral"]' && o.paper.after === 0, "in a PDF the word is lit, and dark after", o.paper],
      [/Add to this file/.test(o.paper?.add || "") && !o.paper.before.length && JSON.stringify(o.paper.marked) === '["ephemeral"]', "saved from another file it has no line here until it is added here", o.paper]
    ]
  },
  {
    name: "blocked: a network that refuses compressed files, and one that refuses the dictionary",
    seed: twoFiles,
    network: (url) => (/\.(gz|zip|br|bin|json)(\?|$)/.test(url) ? 403 : 0),
    run: inPage(`
      await t.openSource();
      const real = window.fetch.bind(window);
      const refused = new Set();
      const asked = [];
      let refuse = "";
      window.fetch = (url, options) => {
        if (!String(url).includes("/dictionary/")) return real(url, options);
        asked.push(String(url));
        if (refuse && String(url).includes(refuse)) { refused.add(String(url)); return Promise.resolve(new Response("<html>Blocked by your administrator</html>", { status: 403 })); }
        return real(url, options);
      };
      const card = () => ({ hindi: text("#dictPop .dict-hindi"), english: text("#dictPop .dict-meaning"), said: text("#dictPop .dict-none"), missing: text("#dictPop .dict-missing"), again: Boolean($("#dictPop [data-dict-again]")) });
      await t.lookUpInNotes("ephemeral");
      await t.until(() => $("#dictPop .dict-hindi"));
      const through = card();
      t.press("[data-dict-close]");

      refuse = "/dictionary/hi-";
      await t.lookUpInNotes("speed");
      await t.until(() => $("#dictPop .dict-none"));
      const noHindi = card();
      refuse = "";
      t.press("#dictPop [data-dict-again]");
      await t.until(() => $("#dictPop .dict-hindi"), 5000);
      const again = card();
      const word = text("#dictPop .dict-word");
      const stillLit = lit();
      t.press("[data-dict-close]");
      return { through, noHindi, again, word, stillLit, refused: refused.size, asked: asked.map((url) => url.split("/dictionary/")[1]) };`),
    expect: (o) => [
      [/[\u0900-\u097f]/.test(o.through?.hindi) && o.through.english && !o.through.said, "where compressed files are refused the card has its Hindi and its English", o.through],
      [o.asked?.length && o.asked.every((url) => /\.js$/.test(url)), "...because nothing but .js files are asked for", o.asked],
      [/The Hindi isn't here yet\..*refused to fetch/.test(o.noHindi?.said) && o.noHindi.again && o.noHindi.english && o.refused, "Hindi that is refused is said to be, beside the English, with a way to ask again", [o.noHindi, o.refused]],
      [/[\u0900-\u097f]/.test(o.again?.hindi) && !o.again.again && o.word === "speed" && JSON.stringify(o.stillLit) === '["speed"]', "...and Try again brings it, for the same word, still lit", [o.again, o.word, o.stillLit]]
    ]
  },
  {
    name: "itself: the dictionary downloads by itself, unless the device is saving data",
    seed: twoFiles,
    run: inPage(`
      const download = await import("/src/dictionary/download.js" + V);
      const row = async () => { await download.refreshDictionaryRow(); return { text: text("#dictionaryBtn"), disabled: $("#dictionaryBtn").disabled }; };
      const before = await download.dictionaryOnThisDevice();
      // A second copy of the module has its own clock, and a device that saves data.
      const wait = window.setTimeout;
      Object.defineProperty(navigator, "connection", { configurable: true, value: { saveData: true, effectiveType: "4g" } });
      window.setTimeout = (fn, ms, ...rest) => wait(fn, Math.min(ms || 0, 50), ...rest);
      const saver = await import("/src/dictionary/download.js?saver=1");
      saver.startDictionaryDownload();
      await new Promise((resolve) => wait(resolve, 1500));
      const saving = await download.dictionaryOnThisDevice();
      Object.defineProperty(navigator, "connection", { configurable: true, value: { saveData: false, effectiveType: "4g" } });
      const workers = [];
      const RealWorker = window.Worker;
      window.Worker = class extends RealWorker { constructor(url, options) { super(url, options); workers.push(options?.name); } };
      const keen = await import("/src/dictionary/download.js?keen=1");
      keen.startDictionaryDownload();
      await new Promise((resolve) => wait(resolve, 300));
      window.setTimeout = wait;
      let after = null;
      for (let i = 0; i < 150; i++) { after = await download.dictionaryOnThisDevice(); if (!after.missing) break; await t.wait(200); }
      const found = { row: await row(), toast: text(".toast") };
      // ...and where a browser will not run the worker.
      for (const name of await caches.keys()) if (/^recall-dictionary-/.test(name)) await caches.delete(name);
      window.Worker = class { constructor() { throw new Error("no workers here"); } };
      const problems = await download.downloadDictionary();
      window.Worker = RealWorker;
      return { before, saving, after, ...found, workers, without: { problems, left: (await download.dictionaryOnThisDevice()).missing } };`),
    expect: (o) => [
      [o.before?.missing > 60 && o.saving?.missing === o.before.missing, "nothing is fetched on a device set to save data", [o.before, o.saving]],
      [o.after?.missing === 0, "otherwise all of it is fetched without being asked for", o.after],
      [o.workers?.includes("recall-dictionary"), "...away from the page's own thread, where it would make a phone stutter", o.workers],
      [o.without?.left === 0 && !o.without.problems.length, "...and on it where a browser will not run the worker", o.without],
      [/is on this device/.test(o.row?.text) && o.row.disabled && !/dictionary/i.test(o.toast || ""), "...saying nothing but what the row in the menu says", [o.row, o.toast]]
    ]
  },
  {
    name: "phone: the sheet does not cover the word",
    viewport: { width: 390, height: 780, isMobile: true, hasTouch: true },
    seed: () => {
      const seed = twoFiles();
      seed.decks[2].notes = `# Empires\n\n${"One line.\n\n".repeat(5)}Justice was slow.\n`;
      seed.decks[1].notes = `# Cells\n\n${"A line to push the rest down the page.\n\n".repeat(14)}The ephemeral one.\n\nAnd the quixotic one at the very end.`;
      return seed;
    },
    run: inPage(`
      await t.openSource();
      const look = async (word) => {
        t.select($("#notesView"), word);
        const range = getSelection().getRangeAt(0);
        range.startContainer.parentElement.scrollIntoView({ block: "end" });
        await t.wait(200);
        await t.pressBook();
        await ready();
        await t.wait(300);
        const word_ = [...CSS.highlights.get("recall-dict-word")][0].getBoundingClientRect();
        const sheet = $("#dictPop").getBoundingClientRect();
        const seen = { sheet: [Math.round(sheet.top), Math.round(sheet.bottom)], word: [Math.round(word_.top), Math.round(word_.bottom)], wide: Math.round(sheet.width),
          clear: word_.top >= 0 && word_.bottom <= innerHeight && (word_.bottom <= sheet.top || word_.top >= sheet.bottom), isSheet: $("#dictPop").classList.contains("is-sheet"),
          fits: $("#dictPop").scrollWidth <= $("#dictPop").clientWidth + 1 };
        t.press("[data-dict-close]");
        return seen;
      };
      const long = { middle: await look("ephemeral"), end: await look("quixotic") };
      // A short note: nothing to scroll, and the word half way down the screen.
      await t.openFile("d-hist");
      return { ...long, short: await look("slow") };`),
    expect: (o) => [
      [o.middle?.isSheet && o.middle.wide === 390 && o.middle.fits, "on a phone the card is a sheet the width of the screen", o.middle],
      [o.middle?.clear, "a word low on the screen is moved clear of it", o.middle],
      [o.end?.clear, "...and so is one on the last line, which cannot be scrolled any further", o.end],
      [o.short?.clear, "...and one half way down a note too short to scroll", o.short]
    ]
  },
  ...[["computer", { width: 1200, height: 800 }], ["low", { width: 860, height: 390 }]].map(([name, viewport]) => ({
    name: `${name}: the card does not cover the word`,
    viewport,
    seed: () => {
      const seed = twoFiles();
      seed.decks[1].notes = `# Cells\n\n${"One more line of it, and the light is here with a light of its own.\n\n".repeat(30)}`;
      return seed;
    },
    run: inPage(`
      await t.openSource();
      const lines = [...document.querySelectorAll("#notesView p")];
      const seen = [];
      for (let at = 0; at < lines.length; at += 2) {
        const box = lines[at].getBoundingClientRect();
        if (box.bottom > innerHeight - 4) break;
        t.select(lines[at], "light");
        await t.pressBook();
        await ready();
        await t.wait(60);
        const word = [...CSS.highlights.get("recall-dict-word")][0].getBoundingClientRect();
        const card = $("#dictPop").getBoundingClientRect();
        seen.push({
          at: Math.round(word.top), card: [card.left, card.top, card.right, card.bottom].map(Math.round),
          clear: word.bottom <= card.top || word.top >= card.bottom || word.right <= card.left || word.left >= card.right,
          inside: card.top >= 0 && card.left >= 0 && card.bottom <= innerHeight && card.right <= innerWidth,
          reaches: $("#dictPop [data-dict-save]").getBoundingClientRect().bottom <= card.bottom
        });
        t.press("[data-dict-close]");
      }
      return seen;`),
    expect: (o) => [
      [o.length >= 3 && o.every((each) => each.clear), "wherever the word is on the screen, it can be seen beside its card", o],
      [o.length >= 3 && o.every((each) => each.inside && each.reaches), "...and the whole card is on the screen, Save word with it", o]
    ]
  })),
  {
    name: "hindi: each meaning has its own, and what is shown is what is saved",
    seed: () => twoFiles({ words: ["ephemeral"] }),
    run: inPage(`
      await t.openFile("d-hist");
      await t.lookUpInNotes("Justice");
      await ready();
      const senses = [...document.querySelectorAll("#dictPop [data-dict-sense]")].map((n) => [n.querySelector(".dict-hindi")?.textContent || "", n.querySelector(".dict-meaning").textContent]);
      await saveIt();
      const savedAnswer = (await t.local()).find((c) => c.question === "justice").answer;
      // A dictionary's everyday word and an AI's formal one: the label is the formal word's.
      await t.openFile("d-hist");
      await t.lookUpInNotes("people");
      await ready();
      const halfAi = text("#dictPop [data-dict-sense] .dict-hindi");
      await saveIt();
      const halfAnswer = (await t.local()).find((c) => c.question === "people").answer;
      // The ⚙: off goes the Hindi, here and from what is saved.
      t.press("[data-dict-settings]");
      const switches = [...document.querySelectorAll("[data-dict-show]")].map((n) => [n.dataset.dictShow, n.checked]);
      $('[data-dict-show="symbols"]').click();
      const symbols = text("#dictPop .dict-ipa");
      $('[data-dict-show="hindi"]').click();
      const hindiOff = document.querySelectorAll("#dictPop .dict-hindi").length;
      await t.openSource();
      await t.lookUpInNotes("speed");
      await ready();
      await saveIt();
      const withoutHindi = (await t.local()).find((c) => c.question === "speed").answer;
      t.press("[data-dict-settings]");
      if (!$('[data-dict-show="hindi"]')) t.press("[data-dict-settings]");
      $('[data-dict-show="hindi"]').click();
      // A word with Hindi and no English entry: with the online dictionary out of reach, and
      // answering. It is played here, so the same is checked wherever this runs.
      const real = window.fetch.bind(window);
      let online = null;
      window.fetch = (url, options) => (!String(url).includes("dictionaryapi.dev") ? real(url, options) : online ? Promise.resolve(new Response(JSON.stringify(online))) : Promise.reject(new TypeError("Failed to fetch")));
      await t.lookUpInNotes("with");
      const withWord = await t.until(() => $("#dictPop .dict-hindi") && $("#dictPop").innerText);
      await t.until(() => !/Looking for/.test(text("#dictPop .dict-body")));
      await saveIt();
      const withAnswer = (await t.local()).find((c) => c.question === "with").answer;
      const entry = (...meanings) => ({ word: "and", meanings: meanings.map(([partOfSpeech, ...said]) => ({ partOfSpeech, definitions: said.map((definition) => ({ definition })) })) });
      online = [entry(["conjunction", "As well as.", "And then."]), entry(["noun", "A word spelt the same."])];
      await t.lookUpInNotes("and");
      await t.until(() => $("#dictPop [data-dict-sense]"));
      await ready();
      const andCard = { first: $("#dictPop .dict-sense").textContent, twin: [...document.querySelectorAll("#dictPop .dict-sense")].find((n) => /spelt the same/.test(n.textContent)).textContent, buttons: document.querySelectorAll("#dictPop [data-dict-save]").length };
      await saveIt();
      andCard.answer = (await t.local()).find((c) => c.question === "and").answer;
      window.fetch = real;
      t.press("#dictPop [data-dict-words]");
      const older = await t.until(() => [...document.querySelectorAll(".qw-row")].find((n) => text("#qnBody") && n.querySelector(".qw-word").textContent === "ephemeral" && n.querySelector(".qw-hindi")), 5000);
      const olderCard = (await t.local()).find((c) => c.question === "ephemeral").answer;
      const search = $("#qnSearch");
      search.value = "क्षणभंगुर";
      search.dispatchEvent(new Event("input", { bubbles: true }));
      return { senses, savedAnswer, halfAi, halfAnswer, switches, symbols, hindiOff, withoutHindi, withWord, withAnswer, andCard, older: older?.querySelector(".qw-hindi").textContent, olderCard, found: t.rows() };`),
    expect: (o) => [
      [/न्याय/.test(o.senses?.[0]?.[0]) && o.senses.some(([h, e]) => /न्यायाधीश/.test(h) && /court/.test(e)), "the Hindi made for a meaning is with that meaning", o.senses],
      [o.senses?.length >= 4 && o.senses.every(([h, e]) => o.savedAnswer.includes(e.split(" (")[0].split("$")[0]) && (!h || o.savedAnswer.includes(h.split(/ Everyday| AI/)[0]))), "...and every one of them is saved, with its Hindi, by one press", o.savedAnswer],
      [/जनता[^A-Z]*AI\s*Everyday\s*लोग\s*$/.test(o.halfAi || "") && /हिन्दी: [^\n]*जनता[^\n]* \(AI\) · लोग \(बोलचाल\)/.test(o.halfAnswer || ""), "where only the formal word is an AI's, the label stands with it, on the card and in what is saved", [o.halfAi, o.halfAnswer]],
      [JSON.stringify(o.switches) === '[["hindi",true],["hindiSound",true],["englishSound",true],["symbols",false],["marks",true]]', "the ⚙ has a switch for each part, symbols off", o.switches],
      [/^\/.+\/$/.test(o.symbols || "") && o.hindiOff === 0 && !/हिन्दी/.test(o.withoutHindi || "x हिन्दी"), "a switch is obeyed at once, and by what is saved", o],
      [/के साथ/.test(o.withWord || "") && /के साथ/.test(o.withAnswer || ""), "a word with no English entry still has its Hindi, and can be saved", [o.withWord, o.withAnswer]],
      [/एवं[^]*As well as/.test(o.andCard?.first || "") && /एवं[^\n]*\n\nAs well as/.test(o.andCard.answer) && /And then/.test(o.andCard.answer), "...and with its English from the online dictionary it has both, the Hindi first, and both are saved", o.andCard],
      [o.andCard?.buttons === 1 && !/[\u0900-\u097F]/.test(o.andCard.twin) && /spelt the same/.test(o.andCard.answer), "...another word spelt the same is saved with it, and is given none of its Hindi", o.andCard],
      [/क्षणभंगुर/.test(o.older || "") && !/हिन्दी/.test(o.olderCard || ""), "a word saved before this is shown with Hindi, its card left as it is", [o.older, o.olderCard]],
      [JSON.stringify(o.found) === '["ephemeral"]', "and the search box finds it by it", o.found]
    ]
  },
  {
    // "found" is a word and find's past; "light" has nineteen meanings and three more
    // lines of Hindi; and "abate" was saved
    // when a word was kept with one, and that one not its first.
    name: "every: one press keeps every meaning, and a mark puts one first",
    seed: () => {
      const seed = twoFiles();
      seed.decks[1].notes = "# Cells\n\nThe light was soft. They found a cell.\n";
      seed.cards.push({ id: "card-1767950000000-old", deck_id: "quick-notes-user-1", user_id: "user-1", position: 9, status: null, category: "qn:words", updated_at: iso(MS),
        question: "abate", answer: "*verb* · /əˈbeɪt/\n\nbecome less in amount or intensity\n\n> The storm **abated**." });
      seed.cards.push({ id: "card-1767950000001-own", deck_id: "quick-notes-user-1", user_id: "user-1", position: 10, status: null, category: "qn:words", updated_at: iso(MS),
        question: "justice", answer: "*noun* · /x/\n\nwhat I think it is\n\n- what my teacher says" });
      return seed;
    },
    run: inPage(`
      const { readWordAnswer, meaningsKept } = await import("/src/quick-notes/words.js" + V);
      const answer = async (word) => (await t.local()).find((c) => c.question === word)?.answer || "";
      const kept = async (word) => meaningsKept(readWordAnswer(await answer(word))).map((each) => each.meaning);
      const senses = () => [...document.querySelectorAll("#dictPop [data-dict-sense]")];
      const pressed = () => senses().filter((n) => n.getAttribute("aria-pressed") === "true").map((n) => n.querySelector(".dict-meaning").textContent);
      await t.openSource();
      await t.lookUpInNotes("light");
      await ready();
      const before = { pressed: pressed().length, hint: text(".dict-hint"), senses: senses().length };
      await saveIt();
      const plain = { kept: await kept("light"), fits: readWordAnswer(await answer("light")).fits };
      // Marked after it is saved; another instead; and the mark taken off.
      const mark = async (at, fits = true) => { senses()[at].click(); await t.until(() => readWordAnswer($("#dictPop") && board("light").answer).fits === fits); await t.wait(60); return { kept: await kept("light"), pressed: pressed() }; };
      const { qnBoard } = await import("/src/quick-notes/board.js" + V);
      const board = (word) => qnBoard.cards.find((c) => c.question === word);
      const third = await mark(2);
      const sentence = readWordAnswer(await answer("light")).sentence;
      senses()[1].click();
      await t.until(() => /any device/.test(board("light").answer.split("**")[1]));
      const second = { kept: await kept("light"), pressed: pressed() };
      const none = await mark(1, false);
      t.press("[data-dict-close]");
      // Two words, and each is saved by itself. The second with a mark made first.
      await t.lookUpInNotes("found");
      await ready();
      const found = { buttons: [...document.querySelectorAll("#dictPop [data-dict-save]")].map((n) => n.textContent.trim()) };
      const at = senses().findIndex((n) => /basis|base/.test(n.textContent) && n.dataset.dictSense.startsWith("1:"));
      senses()[at].click();
      const wanted = pressed()[0];
      t.press('#dictPop [data-dict-save="1"]');
      await t.until(() => $("#dictPop .is-saved"));
      found.after = [...document.querySelectorAll("#dictPop .dict-foot button")].map((n) => n.textContent.trim());
      found.words = (await t.local()).map((c) => c.question).filter((q) => /^f/.test(q));
      found.first = (await kept("found"))[0] === wanted;
      t.press("[data-dict-close]");
      // The old one, read: everything, its own meaning first; and as it was in the store.
      const old = await answer("abate");
      await t.openBoard();
      t.tab("words");
      t.openWord("abate");
      await t.until(() => t.page().querySelectorAll(".dict-read").length > 1);
      const abate = { fit: t.page().querySelector(".is-fit .dict-meaning")?.textContent, all: [...t.page().querySelectorAll(".dict-read")].map((n) => n.textContent), hindi: t.page().querySelectorAll(".dict-hindi").length, same: old === await answer("abate") };
      t.closeWord();
      const own = [...t.openWord("justice").querySelectorAll(".dict-meaning")].map((n) => n.textContent);
      await t.wait(200);
      own.push([...t.page().querySelectorAll(".dict-meaning")].length);
      t.closeWord();
      // All of it on another device.
      await t.sync();
      await t.useDevice("B");
      await t.sync();
      const onB = await kept("light");
      return { before, plain, third, sentence, second, none, found, abate, own, onB };`),
    expect: (o) => {
      const all = o.plain?.kept || [];
      const firstIs = (seen, at) => seen?.kept[0] === all[at] && seen.kept.length === all.length && new Set([...seen.kept, ...all]).size === new Set(all).size;
      return [
        [o.before?.pressed === 0 && /^Saves all 22 meanings\. Tap one to put it first\.$/.test(o.before.hint) && o.before.senses === 22, "nothing is chosen, and nothing has to be: it says it saves all of them", o.before],
        [all.length === 22 && o.plain.fits === false, "one press saves every one", o.plain],
        [firstIs(o.third, 2) && o.third.pressed.join() === all[2], "one pressed after that is marked and first, and the rest are still there", o.third],
        [o.sentence?.word === "light" && /was soft/.test(o.sentence.after), "...the sentence too", o.sentence],
        [firstIs(o.second, 1) && o.second.pressed.join() === all[1], "another pressed is marked instead", o.second],
        [JSON.stringify(o.none?.kept) === JSON.stringify(all) && !o.none.pressed.length, "pressed again the mark is off, and they are in their order", o.none],
        [JSON.stringify(o.found?.buttons) === '["+ Save find","+ Save found"]', "two words found are two to save", o.found],
        [JSON.stringify(o.found?.words) === '["found"]' && o.found.first && /found is in your Words/.test(o.found.after?.join()) && o.found.after.includes("+ Save find"), "...and the one saved is saved with its mark, the other still to save", o.found],
        [/^become less/.test(o.abate?.fit || "") && o.abate.all.length === 3 && o.abate.all.some((each) => /make less active/.test(each)) && o.abate.hindi === 3, "a word kept with one meaning shows all of them, that one first", o.abate],
        [o.abate?.same === true, "...and its card is left as it is", o.abate],
        [JSON.stringify(o.own) === '["what I think it is","what my teacher says",2]', "somebody's own words are shown as they are, and nothing is added", o.own],
        [JSON.stringify(o.onB) === JSON.stringify(all), "another device has all of it", o.onB?.length]
      ];
    }
  },
  {
    name: "view: a word at a time, a swipe to the next",
    viewport: { width: 390, height: 844, isMobile: true, hasTouch: true },
    seed: () => {
      const seed = twoFiles({ words: ["ebb", "dune", "colt", "bark", "apex"] });
      seed.cards.at(-1).answer = "*noun* · /x/\n\nthe highest point of something\n\n> The **apex**.";
      seed.cards.push({ id: "card-1767950000000-none", deck_id: "quick-notes-user-1", user_id: "user-1", position: 9, status: null, category: "qn:words", updated_at: iso(MS), question: "fen", answer: "a marsh" });
      return seed;
    },
    run: inPage(`
      await t.openBoard();
      t.tab("words");
      choose("[data-qw-sort]", "az");
      const list = t.rows();
      const fits = [...document.querySelectorAll(".qw-row")].every((n) => n.scrollWidth <= n.clientWidth + 1 && n.offsetHeight < 60);
      const where = () => [text("#qwView .qw-count"), t.page().querySelector(".qw-big").textContent];
      const at = (n) => t.until(() => text("#qwView .qw-count").startsWith(n + " of") && Math.abs(pages().scrollLeft - (n - 1) * pages().clientWidth) < 2, 3000);
      const pages = () => $("#qwView .qw-pages");
      t.openWord("bark");
      const opened = where();
      const box = $("#qwView .qw-view-card").getBoundingClientRect();
      const whole = box.width === innerWidth && box.height === innerHeight && pages().scrollLeft === pages().clientWidth;
      const style = [getComputedStyle(pages()).scrollSnapType, getComputedStyle(t.page()).scrollSnapStop];
      // What a swipe comes to, once the finger has done its part.
      pages().scrollBy({ left: pages().clientWidth, behavior: "smooth" });
      await at(3);
      const swiped = where();
      pages().scrollBy({ left: -pages().clientWidth, behavior: "smooth" });
      await at(2);
      const back = where();
      for (let i = 0; i < 3; i++) $('[data-qw-go="1"]').click();
      await at(5);
      const pressed = where();
      const key = (k) => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
      t.page().focus();
      key("ArrowRight");
      await at(6);
      const last = [where(), $('[data-qw-go="1"]').disabled];
      key("ArrowRight");
      key("ArrowLeft");
      await at(5);
      const keyed = where();
      // A trackpad, while a button's turn is still on its way.
      $('[data-qw-go="1"]').click();
      pages().dispatchEvent(new WheelEvent("wheel", { deltaX: -40, bubbles: true }));
      pages().scrollTo({ left: 3 * pages().clientWidth, behavior: "instant" });
      await at(4);
      const taken = where();
      $('[data-qw-go="1"]').click();
      await at(5);
      const states = async () => Object.fromEntries((await t.local()).filter((c) => c.category === "qn:words").map((c) => [c.question, c.status]));
      const untouched = Object.values(await states()).every((s) => s !== "known");
      t.closeWord();
      const returned = document.activeElement.textContent.includes(keyed[1]);
      // Mastered while the list is of the ones still Learning: it is not taken away.
      $('[data-qw-filter="learning"]').click();
      t.openWord("colt");
      t.page().querySelector("[data-qw-state]").click();
      await t.wait(120);
      const mastered = [where(), t.page().querySelector("[data-qw-state]").getAttribute("aria-pressed"), (await states()).colt, t.rows().includes("colt")];
      // Deleted, the next is in its place; and Undo puts it back, there.
      t.page().querySelector("[data-qn-delete]").click();
      await t.until(() => /of 5/.test(text("#qwView .qw-count")));
      const deleted = where();
      t.toastAction("Undo");
      await t.until(() => /of 6/.test(text("#qwView .qw-count")));
      const undone = where();
      // The dictionary over it: Escape closes one and then the other.
      t.page().querySelector("[data-qw-lookup]").click();
      await ready();
      escape();
      const layers = [[$("#dictPop").hidden, Boolean($("#qwView"))]];
      escape();
      layers.push([Boolean($("#qwView")), $("#quickNotesBoard").hidden]);
      // Another file's words, from the menu in it.
      $('[data-qw-filter="all"]').click();
      t.openWord("bark");
      choose("[data-qw-view-file]", "none");
      const other = [where(), $("[data-qw-file]").value];
      t.closeWord();
      const noHindi = $('.qw-row.has-hindi .qw-meaning') ? getComputedStyle($('.qw-row.has-hindi .qw-meaning')).display : "";
      return { list, fits, opened, whole, style, swiped, back, pressed, last, keyed, taken, untouched, returned, mastered, deleted, undone, layers, other, noHindi };`),
    expect: (o) => [
      [o.fits && o.list?.length === 6, "a line to a word in the list", o.list],
      [o.opened?.join() === "2 of 6,bark" && o.whole, "a word pressed fills the phone, at its place in the list", [o.opened, o.whole]],
      [o.style?.join() === "x mandatory,always", "a flick turns one page", o.style],
      [o.swiped?.join() === "3 of 6,colt" && o.back?.join() === "2 of 6,bark", "a swipe goes on, and back", [o.swiped, o.back]],
      [o.pressed?.join() === "5 of 6,ebb", "Next pressed three times is three words on, without waiting for it", o.pressed],
      [o.last?.[0].join() === "6 of 6,fen" && o.last[1] === true && o.keyed?.join() === "5 of 6,ebb", "the arrow keys do the same, and stop at the end", [o.last, o.keyed]],
      [o.taken?.join() === "4 of 6,dune", "a trackpad takes over from a button", o.taken],
      [o.untouched === true, "and none of it changes a word", o.untouched],
      [o.returned === true, "closed, the list is at the word that was being read", o.returned],
      [JSON.stringify(o.mastered) === '[["3 of 6","colt"],"true","known",false]', "marked Mastered it stays to be read, though its list is of the others", o.mastered],
      [o.deleted?.join() === "3 of 5,dune" && o.undone?.join() === "3 of 6,colt", "deleted, the next takes its place; Undo brings it back to it", [o.deleted, o.undone]],
      [JSON.stringify(o.layers) === "[[true,true],[false,false]]", "Escape closes the dictionary, then the word, and not the board", o.layers],
      [o.other?.join() === "1 of 1,fen,none", "the menu in it goes to another file's words, and the board with it", o.other]
    ]
  },
  {
    name: "files: one word met in two files is one word, in both of their lists",
    // And a note, so that the file is not empty once the word is deleted: an empty one is
    // taken for a failed read, and what the other device has is kept.
    seed: () => twoFiles({ notes: 1 }),
    run: inPage(`
      await t.openSource();
      await t.lookUpInNotes("ephemeral");
      await ready();
      await saveIt();
      const sameFile = Boolean($("[data-dict-add]"));
      await t.openFile("d-hist");
      await t.lookUpInNotes("ephemeral");
      await ready();
      const offered = [text("#dictPop .is-saved"), text("[data-dict-add]")];
      t.press("[data-dict-add]");
      await t.until(() => !$("[data-dict-add]"));
      t.press("#dictPop [data-dict-words]");
      await t.until(() => t.words().length);
      const jumps = () => t.words().flatMap((w) => w.sources);
      const filter = (title) => { choose("[data-qw-file]", title ? fileOption(title) : ""); return t.words().map((w) => [w.word, w.sentence]); };
      const all = { rows: t.words().length, jumps: jumps(), files: [...document.querySelectorAll("[data-qw-file] option")].map((o) => o.textContent) };
      const biology = filter("Biology");
      const history = filter("History");
      // Renamed: the same file, by its new name.
      await (await import("/src/library/tombstones.js" + V)).renameDeckInLibrary(t.lib.readLocalDeckIndex().find((e) => e.deckId === "d-hist").id, "Old Empires");
      filter("");
      const renamed = filter("Old Empires");
      // ↪ in each goes to its own.
      const { state } = await import("/src/core/state.js" + V);
      const went = [];
      for (const title of ["Biology", "Old Empires"]) {
        await t.openBoard();
        t.tab("words");
        filter("");
        [...t.openWord("ephemeral").querySelectorAll("[data-qn-jump]")].find((n) => n.textContent.includes(title)).click();
        await t.until(() => $("#quickNotesBoard").hidden);
        await t.wait(500);
        went.push(state.deckId);
      }
      // Both devices, and after signing out.
      await t.sync();
      await t.useDevice("B");
      await t.sync();
      await t.openBoard();
      t.tab("words");
      const onB = jumps();
      // Taken out of the file it was first saved from: still in the other, on both.
      filter("Biology");
      t.openWord("ephemeral").querySelector("[data-qw-remove]").click();
      await t.until(() => !fileOption("Biology"));
      filter("");
      const removed = jumps();
      t.toastAction("Undo");
      await t.until(() => fileOption("Biology"));
      filter("");
      const undone = jumps();
      filter("Biology");
      t.openWord("ephemeral").querySelector("[data-qw-remove]").click();
      await t.until(() => !fileOption("Biology"));
      await t.sync();
      await t.useDevice("A");
      await t.sync();
      await t.openBoard();
      t.tab("words");
      filter("");
      const onA = jumps();
      // Deleted and put back: with the file it was in.
      t.openWord("ephemeral").querySelector("[data-qn-delete]").click();
      await t.until(() => !t.words().length);
      const metaGone = Object.keys((await t.cats.readLocalSnapshotByDeckId(t.QN)).snapshot.meta.noteAnchors || {});
      t.toastAction("Undo");
      await t.until(() => t.words().length);
      const back = jumps();
      await t.signOut();
      await t.signIn();
      await t.sync();
      await t.openBoard();
      t.tab("words");
      const again = jumps();
      t.openWord("ephemeral").querySelector("[data-qn-delete]").click();
      await t.until(() => !t.words().length);
      await t.sync();
      await t.useDevice("B");
      await t.sync();
      const left = { cards: t.cloudCards().map((c) => c.question), anchors: Object.keys(t.cloud.__db().decks.find((d) => d.id === t.QN).meta.noteAnchors || {}) };
      return { sameFile, offered, all, biology, history, renamed, went, onB, removed, undone, onA, metaGone, back, again, left };`),
    expect: (o) => [
      [o.sameFile === false && /In your Words/.test(o.offered?.[0] || "") && /Add to this file/.test(o.offered?.[1] || ""), "met again in another file, it says it is kept and offers to add it", o],
      [o.all?.rows === 1 && JSON.stringify(o.all.jumps) === '["Biology","History"]', "it is one word, with a way back to each", o.all],
      [JSON.stringify(o.all?.files) === '["All files (1)","Biology (1)","History (1)"]', "both files are in the menu, counted", o.all],
      [/response to heat/.test(o.biology?.[0]?.[1] || "") && /left no laws/.test(o.history?.[0]?.[1] || ""), "each list has the sentence from its own file", [o.biology, o.history]],
      [o.renamed?.length === 1, "a file renamed keeps its words, under the new name", o.renamed],
      [JSON.stringify(o.went) === '["d-src","d-hist"]', "each ↪ goes to its own file", o.went],
      [o.onB?.length === 2, "another device has both", o.onB],
      [JSON.stringify(o.removed) === '["Old Empires"]', "taken out of one file, it stays in the other", o.removed],
      [o.undone?.length === 2, "...Undo lists it again", o.undone],
      [o.onA?.length === 1 && !/Biology/.test(o.onA[0]), "...and taken out, it is out on every device", o.onA],
      [o.metaGone?.length === 1 && o.back?.length === 1, "deleted, its links go with it; Undo brings them back", [o.metaGone, o.back]],
      [JSON.stringify(o.again) === JSON.stringify(o.back), "all of it survives signing out", [o.back, o.again]],
      [o.left?.cards.join() === "Old pin 0" && o.left.anchors.length === 1 && !/@/.test(o.left.anchors[0]), "and a deleted word leaves nothing behind in the cloud", o.left]
    ]
  },
  {
    // Which file is open is what says whose word it is. The old file's autosave has just
    // gone off, and is waiting its turn behind a sync, when another file is opened.
    name: "switch: a file opened while the last one is still being saved is the open file",
    seed: twoFiles,
    run: inPage(`
      await t.openSource();
      await t.wait(300);
      const { state } = await import("/src/core/state.js" + V);
      const store = await import("/src/storage/deck-store.js" + V);
      const id = (deckId) => t.lib.readLocalDeckIndex().find((e) => e.deckId === deckId).id;
      const notes = async (deckId) => (await t.cats.readLocalSnapshotByDeckId(deckId)).snapshot.notes;
      await store.flushPendingDeckAutosave();
      state.notes += "\\n\\nOne more line.";
      store.withDeckLock(id("d-src"), () => t.wait(250));
      await Promise.all([t.lib.loadDeckFromLibrary(id("d-hist")), t.lib.saveDeckToLibrary({ silent: true })]);
      const open = state.localDeckId === id("d-hist");
      state.notes += "\\n\\nA line for History.";
      store.scheduleDeckAutosave();
      await t.wait(900);
      return { open, biology: await notes("d-src"), history: await notes("d-hist") };`),
    expect: (o) => [
      [o.open, "the file just opened is the open one", o],
      [/One more line/.test(o.biology || "") && !/Empires/.test(o.biology), "what was typed in the last one is in it, and nothing of the new one's", o.biology],
      [/Empires/.test(o.history || "") && /line for History/.test(o.history), "and what is typed next is in the new one", o.history]
    ]
  },
  {
    name: "drawer: a file's own words, beside its text",
    seed: twoFiles,
    run: inPage(`
      await t.openSource();
      for (const word of ["ephemeral", "speed"]) { await t.lookUpInNotes(word); await ready(); await saveIt(); t.press("[data-dict-close]"); }
      await t.openFile("d-hist");
      await t.lookUpInNotes("empire"); await ready(); await saveIt(); t.press("[data-dict-close]");
      const drawer = $("#notesTocDrawer");
      const rows = () => t.rows(drawer);
      $("#notesTocBtn").click();
      const tabs = [...drawer.querySelectorAll("[data-drawer-tab]")].map((n) => n.textContent);
      drawer.querySelector('[data-drawer-tab="words"]').click();
      await t.until(() => rows().length);
      const history = rows();
      await t.openSource();
      // Still open from before: it has to notice by itself.
      await t.until(() => rows().includes("speed"), 4000);
      const biology = rows();
      const count = text("#notesTocDrawer .drawer-words-count");
      const narrow = [...drawer.querySelectorAll("[data-drawer-tab]")].every((n) => n.scrollWidth <= n.clientWidth + 1);
      // Mastered here: said here, and Practise asks only the other.
      drawer.querySelector("[data-qw-state]").click();
      await t.until(() => drawer.querySelector(".is-mastered"));
      drawer.querySelector('[data-drawer-words="practise"]').click();
      const asked = text("#qwPractise .qw-count");
      t.press("[data-qw-close]");
      drawer.querySelector('[data-drawer-words="export"]').click();
      const exporting = text(".words-export-which");
      escape();
      const layers = [Boolean($("#wordsExportModal")), drawer.classList.contains("is-open")];
      // Read there: the file's own list, by its name, with the sentence from this file.
      const page = t.openWord(rows()[0], drawer);
      const reading = { list: text("#qwView .qw-view-list"), count: text("#qwView .qw-count"), jump: page.querySelector("[data-qn-jump]").textContent, sentence: page.querySelector(".qw-sentence").textContent };
      page.querySelector("[data-qn-delete]").click();
      await t.until(() => rows().length === 1);
      const afterDelete = rows();
      reading.next = [text("#qwView .qw-count"), t.page().querySelector(".qw-big").textContent];
      escape();
      reading.closed = [Boolean($("#qwView")), drawer.classList.contains("is-open")];
      const markedAfter = await t.until(() => marked().length === 2 || marked().length === 1 ? marked() : null, 3000);
      return { tabs, history, biology, count, narrow, asked, exporting, layers, reading, afterDelete, markedAfter };`),
    expect: (o) => [
      [JSON.stringify(o.tabs) === '["Contents","Highlights","Words"]' && o.narrow, "Words is the drawer's third tab, and all three fit", [o.tabs, o.narrow]],
      [JSON.stringify(o.history) === '["empire"]' && JSON.stringify([...(o.biology || [])].sort()) === '["ephemeral","speed"]', "each file lists its own and no others", [o.history, o.biology]],
      [/^2 words from this file, 2 still to learn$/.test(o.count || ""), "counted", o.count],
      [o.asked === "1 of 1", "Practise there asks this file's words, and not the mastered one", o.asked],
      [/^2 words from Biology\.$/.test(o.exporting || ""), "Export there says it is this file's", o.exporting],
      [JSON.stringify(o.layers) === "[false,true]", "Escape closes Export and not the drawer", o.layers],
      [o.reading?.list === "Biology" && o.reading.count === "1 of 2" && /Go to it/.test(o.reading.jump) && o.reading.sentence, "a word pressed there is read there, in this file's list", o.reading],
      [o.afterDelete?.length === 1 && o.reading?.next.join() === `1 of 1,${o.afterDelete[0]}`, "a word deleted there is gone there, and the next is in its place", [o.afterDelete, o.reading]],
      [JSON.stringify(o.reading?.closed) === "[false,true]", "Escape goes back to the list", o.reading]
    ]
  },
  {
    name: "marks: a line under the file's saved words, and a tap opens one",
    seed: twoFiles,
    run: inPage(`
      await t.openSource();
      await t.wait(600);
      const none = marked().length;
      await t.lookUpInNotes("ephemeral"); await ready(); await saveIt(); t.press("[data-dict-close]");
      await t.lookUpInNotes("ran"); await ready(); await saveIt(); t.press("[data-dict-close]");
      await t.until(() => marked().length >= 3, 3000);
      const lines = marked();
      const source = (await import("/src/core/state.js" + V)).state.notes;
      const at = (word, nth = 0) => [...CSS.highlights.get("recall-saved-words")].filter((r) => r.toString() === word)[nth];
      const tap = async (range, kind = "touch") => {
        const box = range.getBoundingClientRect();
        const where = { bubbles: true, cancelable: true, composed: true, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, pointerType: kind, button: 0 };
        const node = range.startContainer.parentElement;
        node.dispatchEvent(new PointerEvent("pointerdown", where));
        node.dispatchEvent(new PointerEvent("pointerup", where));
        const click = new PointerEvent("click", { ...where, detail: 1 });
        node.addEventListener("click", (e) => { if (e.target.closest("a")) e.preventDefault(); }, { once: true });
        node.dispatchEvent(click);
        await t.wait(450);
        return Boolean($("#dictPop") && !$("#dictPop").hidden);
      };
      const opened = await tap(at("ran"));
      await ready();
      const card = { word: text("#dictPop .dict-word"), saved: Boolean($("#dictPop .is-saved")), add: Boolean($("[data-dict-add]")), lit: lit() };
      const closes = await tap(at("ran"));
      const mouse = await tap(at("ephemeral"), "mouse");
      t.press("[data-dict-close]");
      const onLink = await tap(at("ephemeral", 1));
      await t.openFile("d-hist");
      await t.wait(900);
      const other = marked();
      await t.openSource();
      await t.until(() => marked().length >= 3, 3000);
      const { setDictionaryShows } = await import("/src/dictionary/settings.js" + V);
      setDictionaryShows("marks", false);
      await t.until(() => !marked().length, 3000);
      const off = marked().length;
      return { none, lines, unchanged: source.includes("an ephemeral response"), opened, card, closes, mouse, onLink, other, off };`),
    expect: (o) => [
      [o.none === 0 && JSON.stringify(o.lines) === '["ephemeral","ephemeral","ran"]', "saved words have a line, as they were met, and a blank is not given away", [o.none, o.lines]],
      [o.opened && o.card?.word === "run" && o.card.saved && !o.card.add && o.card.lit.join() === "ran", "a tap opens the word's card, with the word lit", o.card],
      [o.closes === false, "a tap that puts the card away is only that", o.closes],
      [o.mouse === true, "a click does too", o.mouse],
      [o.onLink === false, "a link is still a link", o.onLink],
      [o.other?.length === 0, "another file has none, though the same word is in it", o.other],
      [o.off === 0, "and the switch takes them all off", o.off]
    ]
  },
  {
    name: "export: the list on the screen, four ways, read back",
    seed: () => {
      const seed = twoFiles({ words: ["ephemeral", "justice"] });
      seed.cards.push({ id: "card-1767950000000-risk", deck_id: "quick-notes-user-1", user_id: "user-1", position: 9, status: "known", category: "qn:words", updated_at: iso(MS),
        question: "sum", answer: '*noun* · /ˈsəm/\n\nहिन्दी: योग (AI) · जोड़ (बोलचाल)\n\n=HYPERLINK("x"), a \\*total\\*\n\n> The **sum**, "five", is <b>.' });
      return seed;
    },
    run: inPage(`
      const files = [];
      URL.createObjectURL = (blob) => { files.push(blob); return "blob:none"; };
      HTMLAnchorElement.prototype.click = new Proxy(HTMLAnchorElement.prototype.click, { apply(run, self, args) { if (self.download) files.at(-1).saved = self.download; else Reflect.apply(run, self, args); } });
      await t.openBoard();
      t.tab("words");
      await t.until(() => $(".qw-row .qw-hindi"));
      const press = async (format) => {
        $("[data-qw-export]").click();
        const which = text(".words-export-which");
        $('[data-export-words="' + format + '"]').click();
        await t.until(() => !$("#wordsExportModal"));
        return which;
      };
      const out = { which: await press("csv") };
      const bytes = new Uint8Array(await files[0].arrayBuffer());
      out.bom = [...bytes.slice(0, 3)];
      out.csv = new TextDecoder().decode(bytes);
      out.csvName = files[0].saved;
      await press("markdown");
      out.markdown = await files[1].text();
      await press("anki");
      out.anki = await files[2].text();
      window.print = () => {};
      await press("pdf");
      const frame = $("#recallPrintFrame").contentWindow;
      frame.print = () => { frame.printed = true; };
      await t.until(() => frame.printed, 6000);
      out.pdf = { printed: Boolean(frame.printed), words: [...frame.document.querySelectorAll("h2")].map((n) => n.textContent), hindi: frame.document.body.innerText.includes("क्षणभंगुर"), title: frame.document.title, tags: frame.document.querySelectorAll("article b b, article script").length };
      // Narrowed, the export is too.
      $('[data-qw-filter="mastered"]').click();
      out.narrowed = await press("csv");
      out.narrowedRows = (await files.at(-1).text()).trim().split("\\r\\n").length - 1;
      $('[data-qw-filter="all"]').click();
      choose("[data-qw-sort]", "az");
      out.az = t.words().map((w) => w.word);
      choose("[data-qw-file]", fileOption("Not from"));
      out.noFile = t.words().map((w) => w.word);
      return out;`),
    expect: (o) => {
      const rows = parseCsv((o.csv || "").slice(0));
      const sum = Object.fromEntries((rows[0] || []).map((name, i) => [name.replace("\uFEFF", ""), rows.find((r) => r[0] === "sum")?.[i]]));
      const anki = (o.anki || "").split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split("\t"));
      return [
        [/^3 words from all your files\.$/.test(o.which || ""), "the dialog says how many, and from where", o.which],
        [JSON.stringify(o.bom) === "[239,187,191]" && o.csvName === "My words.csv", "the spreadsheet is marked as UTF-8, which is how Excel reads Hindi", [o.bom, o.csvName]],
        [rows.length === 4 && rows.every((r) => r.length === rows[0].length) && /क्षणभंगुर/.test(o.csv || ""), "a row for each word, an older one's Hindi with it", rows.slice(0, 2)],
        [sum.Hindi === "योग" && sum["Hindi (everyday)"] === "जोड़" && sum["Hindi note"] === "AI; not the everyday words" && sum.Status === "Mastered" && sum.Sentence === 'The sum, "five", is <b>.', "every part of a word in its own column, quotes and all", sum],
        [sum.Meaning === `'=HYPERLINK("x"), a *total*`, "a cell that looks like a formula is kept as text", sum.Meaning],
        [/^# My words\n/.test(o.markdown || "") && /## ephemeral/.test(o.markdown || "") && /\*\*क्षणभंगुर/.test(o.markdown || "") && /a \\\*total\\\*/.test(o.markdown || "") && /योग\*\* \(AI\) · Everyday: जोड़/.test(o.markdown || ""), "the Markdown reads as it should", (o.markdown || "").slice(0, 500)],
        [/^#separator:tab\n#html:true\n/.test(o.anki || "") && anki.length === 3 && anki.every((r) => r.length === 3) && anki.some((r) => r[0] === "ephemeral" && /क्षणभंगुर/.test(r[1]) && r[2] === "Biology") && anki.some((r) => /&lt;b&gt;/.test(r[1])), "Anki gets a front, a back and the file as a tag", anki],
        [o.pdf?.printed && o.pdf.words.length === 3 && o.pdf.hindi && o.pdf.title === "My words" && !o.pdf.tags, "the printed page has them all, in Hindi too", o.pdf],
        [/^1 word from all your files, mastered\.$/.test(o.narrowed || "") && o.narrowedRows === 1, "filtered, only what is shown is exported, and it says so", [o.narrowed, o.narrowedRows]],
        [JSON.stringify(o.az) === '["ephemeral","justice","sum"]', "A to Z", o.az],
        [JSON.stringify(o.noFile) === '["sum"]', "and the ones from no file can be asked for", o.noFile]
      ];
    }
  }
];

function parseCsv(text) {
  const rows = [[]];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { rows.at(-1).push(cell); cell = ""; } else if (c === "\r") { /* with the \n */ } else if (c === "\n") { rows.at(-1).push(cell); cell = ""; rows.push([]); } else cell += c;
  }
  return rows.filter((row) => row.length > 1);
}

await runCases(CASES, { only: ONLY, bad: "problem(s) with words.", good: "Words verified: lit, in Hindi, in their own files, and out again." });
