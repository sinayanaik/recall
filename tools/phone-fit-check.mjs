// Does Recall fit a small phone, and does New File keep what you just did?
//
//   node tools/phone-fit-check.mjs [folder to serve]
//
// What it guards, in a real browser emulating a phone:
//
//   - The Cards screen is no wider than the phone at 320, 360 and 390px. The
//     panel is a grid, and its one column used to grow to the width of the
//     button row under the card, so on a 360px phone Known was cut off and
//     Export could not be pressed at all.
//   - New File saves the open file first. An autosave waits 400ms after an edit
//     (15s for the reading position), and a new file used to be made without
//     asking whether one was waiting — so the last card marked and the last
//     words typed were dropped. And the question it asks says so: the old one
//     warned of losing work that was already saved.
//   - A file with cards and nothing in its Notes opens on Cards the first time
//     a device sees it, not on an empty page. A tab this device remembers for
//     the file still wins, and so do Notes with something in them.
//   - No field an iPhone would zoom in on: Safari zooms the whole page when a
//     field with text under 16px takes the focus. The rules are iPhone-only
//     (@supports -webkit-touch-callout), which Chrome does not match, so they
//     are read out of styles/c0-phone-fit.css and applied here unwrapped. That
//     proves the rules reach every field; it does not prove Safari stops
//     zooming, which takes an iPhone.

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { connect, emulatePhone, findChrome, launchChrome, openPage } from "./cdp.mjs";

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = process.argv[2] ? path.resolve(process.argv[2]) : HERE;

function serveOn(dir) {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [path.join(HERE, "tools/static-server.mjs"), dir, "0"],
      { stdio: ["ignore", "pipe", "ignore"] });
    let buf = "";
    proc.stdout.on("data", (chunk) => {
      buf += chunk;
      const nl = buf.indexOf("\n");
      if (nl === -1) return;
      resolve({ proc, base: `http://127.0.0.1:${buf.slice(0, nl).trim()}` });
    });
    proc.on("error", reject);
    setTimeout(() => reject(new Error("static server did not start")), 10000);
  });
}

// Signs past the setup screen and hangs the modules this check drives on
// window.__recall.
const BOOT_SRC = `async () => {
  const settle = (ms) => new Promise((r) => setTimeout(r, ms));
  const paths = ["/src/core/state.js", "/src/ui/boot-screens.js", "/src/ui/home-state.js", "/src/ui/view-mode.js",
    "/src/cards/new-deck.js", "/src/cards/study.js", "/src/cards/card-view.js", "/src/storage/deck-store.js",
    "/src/storage/quota.js", "/src/library/local-library.js", "/src/documents/doc-slot.js", "/src/boot.js"];
  const api = {};
  for (const module of await Promise.all(paths.map((p) => import(p + "?v=__BUILD__")))) {
    for (const key of Object.keys(module)) if (!(key in api)) Object.defineProperty(api, key, { get: () => module[key] });
  }
  for (let i = 0; i < 80 && document.getElementById("setupOverlay")?.hidden !== false; i += 1) await settle(50);
  api.showAuthenticatedUI();
  api.initAppForUser();
  await settle(500);
  // Presses the confirm modal's OK and says what it asked.
  const confirm = async () => {
    for (let i = 0; i < 40; i += 1) {
      const modal = document.getElementById("confirmModal");
      if (modal && !modal.hidden) {
        const text = document.getElementById("confirmModalMessage")?.textContent || "";
        document.getElementById("confirmModalOkBtn").click();
        return text;
      }
      await settle(25);
    }
    return null;
  };
  // A file of its own in the library, open or not: written as a snapshot plus
  // its row in the index, the way a sync delivers one.
  const plant = async (id, title, { cards = [], notes = "", meta = {} } = {}) => {
    api.writeDeckSnapshot(id, { deckTitle: title, sourceTitle: title, deckCategory: "Uncategorized", notes,
      deckId: null, localDeckId: id, current: 0, meta: { linkIds: [id], ...meta }, cards });
    await api.deckWriteSettled(id);
    const now = new Date().toISOString();
    api.writeLocalDeckIndex([...api.readLocalDeckIndex(), { id, title, category: "Uncategorized", cardCount: cards.length,
      hasNotes: Boolean(notes), updatedAt: now, createdAt: now, accessedAt: now, lastSyncedAt: null, deckId: null, linkIds: [id] }]);
  };
  window.__recall = { api, settle, confirm, plant };
  return Boolean(document.getElementById("setupOverlay")?.hidden);
}`;

const CARDS = `[
  { id: "c1", question: "What does an enzyme do?", answer: "Speeds up a reaction.", status: "new" },
  { id: "c2", question: "Where does the substrate bind?", answer: "The active site.", status: "new" },
  { id: "c3", question: "What is a cofactor?", answer: "A helper molecule.", status: "new" }
]`;

const chrome = findChrome();
if (!chrome) { console.log("phone-fit-check: no Chrome on this machine — skipping."); process.exit(0); }

const server = await serveOn(ROOT);
const launched = await launchChrome(chrome);
const client = await connect(launched.wsUrl);
const page = await openPage(client);

let failures = 0;
let ran = 0;
function check(name, ok, detail = "") {
  ran += 1;
  if (!ok) failures += 1;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${name}${ok || !detail ? "" : `  ${detail}`}`);
}
const settle = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  await emulatePhone(page, { width: 360, height: 740 });
  await page.goto(`${server.base}/index.html`);
  await settle(900);
  check("the app opens", await page.evaluate(BOOT_SRC));

  // ── 1. Cards fits the phone ──────────────────────────────────────────────
  await page.evaluate(`async () => {
    const { api, settle, plant } = window.__recall;
    await plant("ld_fit", "Enzymes", { cards: ${CARDS}, notes: "# Enzymes" });
    await api.loadDeckFromLibrary("ld_fit");
    await settle(400);
    api.setViewMode("cards");
    await settle(400);
  }`);
  for (const [width, height] of [[320, 640], [360, 740], [390, 844]]) {
    await emulatePhone(page, { width, height });
    await settle(500);
    const fit = await page.evaluate(`() => {
      const label = (node) => node.id || node.getAttribute("aria-label") || node.textContent.trim().slice(0, 20) || node.className;
      const shown = [...document.querySelectorAll(".app-header button, .quiz-panel button, .quiz-panel select, .quiz-panel input")]
        .filter((node) => {
          const box = node.getBoundingClientRect();
          // A strip that scrolls sideways may hold more than it shows.
          for (let up = node.parentElement; up && up !== document.body; up = up.parentElement) {
            if (up.scrollWidth > up.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(up).overflowX)) return false;
          }
          return box.width > 0 && box.height > 0 && getComputedStyle(node).visibility !== "hidden" && getComputedStyle(node).opacity !== "0";
        });
      const cut = shown.filter((node) => {
        const box = node.getBoundingClientRect();
        return box.left < -0.5 || box.right > window.innerWidth + 0.5;
      }).map((node) => label(node) + " " + Math.round(node.getBoundingClientRect().left) + "–" + Math.round(node.getBoundingClientRect().right));
      const panel = document.querySelector(".quiz-panel");
      const column = parseFloat(getComputedStyle(panel).gridTemplateColumns);
      const pressable = {};
      for (const id of ["reviewBtn", "prevCardBtn", "addCardBtn", "nextCardBtn", "knownBtn"]) {
        const node = document.getElementById(id);
        const box = node.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        pressable[id] = box.width > 0 && node.contains(hit);
      }
      return { count: shown.length, cut, column, panel: Math.round(panel.getBoundingClientRect().width), page: document.documentElement.scrollWidth, pressable };
    }`);
    check(`${width}px: nothing on Cards is cut off at the side`, fit.count > 10 && !fit.cut.length, `${fit.count} controls, cut: ${fit.cut.join("; ")}`);
    check(`${width}px: ...the panel's column is no wider than the panel`, fit.column <= fit.panel, `${fit.column}px in ${fit.panel}px`);
    check(`${width}px: ...and the buttons under the card can be pressed`, Object.values(fit.pressable).every(Boolean), JSON.stringify(fit.pressable));
  }
  await emulatePhone(page, { width: 360, height: 740 });

  // ── 2. New File keeps the open one ───────────────────────────────────────
  const kept = await page.evaluate(`async () => {
    const { api, settle, confirm } = window.__recall;
    const settled = async () => { for (let i = 0; i < 80 && api.deckAutosaveState().armed; i += 1) await settle(50); await settle(150); };
    const read = async (id) => { await api.deckWriteSettled(id); return api.readDeckSnapshot(id); };
    await settled();
    // Notes typed and a card marked, then New File at once.
    api.state.notes += "\\n\\nThe last words typed.";
    api.scheduleDeckAutosave();
    document.getElementById("knownBtn").click();
    const armed = api.deckAutosaveState().armed;
    api.createNewDeck({ title: "Second" });
    const asked = await confirm();
    await settle(900);
    const first = await read("ld_fit");
    const index = api.readLocalDeckIndex();
    const second = index.find((entry) => entry.title === "Second");
    const secondFile = second ? await read(second.id) : null;
    // A card open in its raw editor: its text is only in the text box.
    await api.loadDeckFromLibrary("ld_fit");
    await settle(400);
    api.setViewMode("cards");
    await settle(300);
    const openCard = api.state.cards[api.state.current]?.id;
    document.getElementById("editQuestionBtn").click();
    await settle(150);
    const box = document.getElementById("questionEdit");
    const editing = !box.hidden;
    box.value = "Rewritten just now?";
    api.createNewDeck({ title: "Another" });
    await confirm();
    await settle(900);
    const rewritten = (await read("ld_fit"))?.cards.find((card) => card.id === openCard)?.question;
    await api.loadDeckFromLibrary("ld_fit");
    await settle(400);
    return {
      editing, rewritten,
      armed, asked,
      typed: /The last words typed\\.$/.test(first?.notes || ""),
      marked: (first?.cards || []).filter((card) => card.status === "known").length,
      now: secondFile && { notes: secondFile.notes || "", cards: (secondFile.cards || []).length },
      files: index.map((entry) => entry.title)
    };
  }`);
  check("(an edit is waiting to be saved when New File is pressed)", kept.armed);
  check("the words typed just before New File are saved", kept.typed);
  check("...and so is the card marked just before it", kept.marked === 1, `${kept.marked} known`);
  check("...and a card still open in its editor", kept.editing && kept.rewritten === "Rewritten just now?", `editing: ${kept.editing}, saved: ${kept.rewritten}`);
  check("...in the file they belong to, not the new one", Boolean(kept.now) && !kept.now.notes && !kept.now.cards, JSON.stringify(kept.now));
  check("...with no file made twice", new Set(kept.files).size === kept.files.length, kept.files.join(", "));
  check("New File does not warn of losing work that is saved", Boolean(kept.asked) && !/lost/i.test(kept.asked), `it asked: ${kept.asked}`);

  const place = await page.evaluate(`async () => {
    const { api, settle, confirm } = window.__recall;
    for (let i = 0; i < 80 && api.deckAutosaveState().armed; i += 1) await settle(50);
    // The reading position's own, slower save.
    api.state.current = 2;
    api.scheduleDeckAutosave({ lazy: true });
    const { lazy } = api.deckAutosaveState();
    api.createNewDeck({ title: "Third" });
    await confirm();
    await settle(600);
    await api.deckWriteSettled("ld_fit");
    const saved = await api.readDeckSnapshot("ld_fit");
    return { lazy, current: saved?.current };
  }`);
  check("the place in a file is kept too, though its save waits longer", place.lazy && place.current === 2, JSON.stringify(place));

  const full = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.setDeckAutosaveStorageFailed(true);
    api.state.notes = "Something";
    api.createNewDeck({ title: "Fourth" });
    await settle(150);
    const asked = document.getElementById("confirmModalMessage")?.textContent || "";
    document.getElementById("confirmModalCancelBtn")?.click();
    await settle(150);
    api.setDeckAutosaveStorageFailed(false);
    return { asked, title: api.state.deckTitle };
  }`);
  check("...but New File does warn when the device could not save", /lost/i.test(full.asked) && full.title === "Third", JSON.stringify(full));

  // ── 3. A file of cards opens on its cards ────────────────────────────────
  const tabs = await page.evaluate(`async () => {
    const { api, settle, plant } = window.__recall;
    const open = async (id) => { await api.loadDeckFromLibrary(id); await settle(450); return api.state.viewMode; };
    await plant("ld_cards", "Cards only", { cards: ${CARDS} });
    await plant("ld_blank", "Cards, blank Notes", { cards: ${CARDS}, notes: "\\n  \\n" });
    await plant("ld_notes", "Notes and cards", { cards: ${CARDS}, notes: "# Something to read" });
    await plant("ld_empty", "Nothing yet");
    const out = { cards: await open("ld_cards"), blank: await open("ld_blank"), notes: await open("ld_notes"), empty: await open("ld_empty") };
    // The reader leaves the first one on Notes; this device remembers.
    await open("ld_cards");
    api.setViewMode("notes");
    await settle(300);
    await open("ld_notes");
    out.remembered = await open("ld_cards");
    return out;
  }`);
  check("a file with cards and no Notes opens on Cards", tabs.cards === "cards", tabs.cards);
  check("...blank lines are not Notes", tabs.blank === "cards", tabs.blank);
  check("...a file with Notes still opens on Notes", tabs.notes === "notes", tabs.notes);
  check("...and so does one with nothing in it", tabs.empty === "notes", tabs.empty);
  check("...and the tab this device left it on wins", tabs.remembered === "notes", tabs.remembered);

  // ── 4. No field an iPhone zooms in on ────────────────────────────────────
  const sheetPath = path.join(ROOT, "styles/c0-phone-fit.css");
  const sheet = existsSync(sheetPath) ? readFileSync(sheetPath, "utf8") : "";
  const open = sheet.indexOf("@supports (-webkit-touch-callout: none)");
  let rules = "";
  if (open !== -1) {
    const start = sheet.indexOf("{", open) + 1;
    let depth = 1;
    let end = start;
    for (; end < sheet.length && depth; end += 1) depth += sheet[end] === "{" ? 1 : sheet[end] === "}" ? -1 : 0;
    rules = sheet.slice(start, end - 1);
  }
  const fields = await page.evaluate(`async (rules) => {
    const read = () => [...document.querySelectorAll("input, select, textarea")]
      .filter((node) => !/^(checkbox|radio|range|color|file|hidden)$/.test(node.type || ""))
      .map((node) => ({ name: node.id || node.className || node.tagName, size: parseFloat(getComputedStyle(node).fontSize) }));
    // One that only exists while its dialog is open.
    const extra = document.createElement("div");
    extra.innerHTML = '<textarea class="prompt-modal-input"></textarea><input type="text" class="qn-cat-row-name"><input type="number" class="prompt-modal-input"><select class="prompt-modal-input"></select>';
    document.body.append(extra);
    const android = read();
    const style = document.createElement("style");
    style.textContent = rules;
    document.head.append(style);
    const iphone = read();
    style.remove();
    extra.remove();
    return { android, iphone };
  }`, rules);
  const small = fields.iphone.filter((field) => field.size < 16);
  check("every field's text is at least 16px on an iPhone, so Safari does not zoom", fields.iphone.length > 15 && !small.length,
    small.map((field) => `${field.name} ${field.size}px`).join(", "));
  check("...and no other phone's fields changed size", fields.android.some((field) => field.size < 16));
} catch (error) {
  failures += 1;
  console.log(`  FAIL  the check itself threw: ${error?.stack || error}`);
} finally {
  try { client.close?.(); } catch (_) {}
  try { await launched.close(); } catch (_) {}
  try { server.proc?.kill(); } catch (_) {}
}

console.log("\nphone-fit-check: Cards fits a small phone, and New File keeps the last edit");
console.log(`CHECK: ${ran} checks · ${failures} failed`);
process.exit(failures ? 1 : 0);
