// Can My Files lose a file? And does it do what its buttons say?
//
//   node tools/my-files-browser-check.mjs
//
// What it guards, in a real browser on a seeded library:
//
//   - A delete keeps a copy first (src/library/trash.js). The toast's Undo
//     brings the file back — same title, cards and notes, in the same folder,
//     under a new id — and Recently deleted lists what was deleted, survives a
//     reload, and drops what is past its 30 days.
//   - A folder's Delete asks which it means: keep the files (they move up a
//     level, nothing is deleted) or delete them (to Recently deleted).
//   - Renaming a folder re-paths EVERY file under it, not only the ones the
//     current view happens to show (Grid inside a subfolder shows part of it;
//     the old "In folder" filter used to narrow what a rename touched,
//     splitting the folder in two).
//   - One location for every view: Grid, Folder and Tree show the same
//     folder, the location bar names it (folding a deep middle into …), Tree
//     opens down to it, ＋ New makes things there, and a reload comes back to
//     the same view, folder and scroll position.
//   - Under the recency sorts a folder made just now is first, even empty,
//     and is lit for a moment; under Name it takes its place by name.
//   - A rename onto a folder that exists asks before merging; "/" is refused.
//   - Ticks survive a repaint (the cloud fetch, a sync, the search debounce
//     used to wipe them).
//   - No row carries the old folder <select> that moved a file on `change`.
//   - One press on a file's name or tile opens it.

import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findChrome, launchChrome, connect, openPage } from "./cdp.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function serveOn(dir) {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [path.join(ROOT, "tools/static-server.mjs"), dir, "0"],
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

const LIBRARY = [
  ["Chain Rule", "Math/Calculus"],
  ["Product Rule", "Math/Calculus"],
  ["Limits", "Math/Calculus/Foundations"],
  ["Eigenvalues", "Math/Linear Algebra"],
  ["Vectors", "Math"],
  ["Poems", "Reading"],
  ["Shopping", ""]
];

// Signs past the setup screen, writes each file's snapshot AND its index row
// (a delete keeps a copy of the snapshot, so it has to be real), and opens My
// Files in Folder view, List display.
const SETUP_SRC = `async (library) => {
  const imp = (p) => import(p + "?v=__BUILD__");
  const settle = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 80 && document.getElementById("setupOverlay")?.hidden !== false; i += 1) await settle(50);
  (await imp("/src/ui/boot-screens.js")).showAuthenticatedUI();
  (await imp("/src/boot.js")).initAppForUser();
  await settle(500);
  const store = await imp("/src/storage/deck-store.js");
  const now = Date.now();
  for (const [i, [title, category]] of library.entries()) {
    const id = "ld_m" + i;
    store.writeDeckSnapshot(id, {
      deckTitle: title, sourceTitle: title, deckCategory: category || "Uncategorized",
      notes: "# " + title + "\\n\\nNotes for " + title + ".", deckId: null, localDeckId: id, current: 0,
      meta: { linkIds: [id] },
      cards: [
        { id: "c" + i + "a", question: title + " Q1", answer: "A1", status: "new" },
        { id: "c" + i + "b", question: title + " Q2", answer: "A2", status: "new" }
      ]
    });
    await store.deckWriteSettled(id);
  }
  (await imp("/src/library/local-library.js")).writeLocalDeckIndex(library.map(([title, category], i) => ({
    id: "ld_m" + i, title, category: category || "Uncategorized", cardCount: 2, hasNotes: true,
    updatedAt: new Date(now - i * 60000).toISOString(), createdAt: new Date(now).toISOString(),
    accessedAt: new Date(now - i * 60000).toISOString(), lastSyncedAt: null, deckId: null, linkIds: ["ld_m" + i]
  })));
  const prefs = await imp("/src/library/my-decks-prefs.js");
  prefs.setMyDecksView("folder"); prefs.setMyDecksDisplay("list"); prefs.setMyDecksCwd("");
  (await imp("/src/ui/deck-header.js")).openMyDecksPanel();
  await settle(700);
  return Boolean(document.getElementById("myDecksBody"));
}`;

const INDEX_SRC = `() => JSON.parse(localStorage.getItem("flashcards_local_decks_index_v1") || "[]").map((e) => ({ id: e.id, title: e.title, category: e.category }))`;

const chrome = findChrome();
if (!chrome) { console.log("my-files-browser-check: no Chrome on this machine — skipping."); process.exit(0); }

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
const index = () => page.evaluate(INDEX_SRC);
const byTitle = async (title) => (await index()).find((e) => e.title === title);

// Presses the confirm modal's OK (showConfirmModal), whatever it says.
async function confirmModal() {
  return page.evaluate(`async () => {
    for (let i = 0; i < 40; i += 1) {
      const modal = document.getElementById("confirmModal");
      if (modal && !modal.hidden) {
        const text = document.getElementById("confirmModalMessage")?.textContent || "";
        document.getElementById("confirmModalOkBtn").click();
        return text;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    return null;
  }`);
}
// Types into the prompt modal (showPromptModal) and presses OK.
async function answerPrompt(value) {
  return page.evaluate(`async (value) => {
    for (let i = 0; i < 40; i += 1) {
      const modal = document.getElementById("promptModal");
      if (modal && !modal.hidden) {
        document.getElementById("promptModalInput").value = value;
        document.getElementById("promptModalOkBtn").click();
        return true;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    return false;
  }`, value);
}
// Picks one choice in a chooseAction dialog (pickers.js), by its value.
async function choose(value) {
  return page.evaluate(`async (value) => {
    for (let i = 0; i < 40; i += 1) {
      const modal = document.querySelector(".action-choice-modal");
      if (modal) {
        const labels = Array.from(modal.querySelectorAll(".action-choice")).map((b) => b.dataset.choice);
        const button = modal.querySelector('.action-choice[data-choice="' + value + '"]');
        if (!button) { modal.querySelector(".category-choice-actions button")?.click(); return { labels, picked: false }; }
        button.click();
        return { labels, picked: true };
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    return null;
  }`, value);
}
async function toastTexts() {
  return page.evaluate(`() => Array.from(document.querySelectorAll(".toast")).map((t) => t.textContent)`);
}

try {
  await page.call("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await page.goto(`${server.base}/index.html`);
  await settle(1200);
  check("My Files opens on the seeded library", await page.evaluate(SETUP_SRC, LIBRARY));

  // ── The rows ──────────────────────────────────────────────────────────────
  await page.evaluate(`async () => {
    const prefs = await import("/src/library/my-decks-prefs.js?v=__BUILD__");
    prefs.setMyDecksView("grid"); prefs.setMyDecksDisplay("list");
    (await import("/src/library/my-decks-render.js?v=__BUILD__")).renderMyDecksList();
  }`);
  await settle(500);
  const rows = await page.evaluate(`() => ({
    rows: document.querySelectorAll("#myDecksBody .my-deck-row").length,
    selects: document.querySelectorAll("#myDecksBody select.web-deck-category-select, #myDecksBody .web-deck-category-editor").length,
    names: document.querySelectorAll("#myDecksBody .my-deck-row .my-deck-name").length,
    folderCell: document.querySelector("#myDecksBody .my-deck-row td[data-label=Category]")?.textContent || ""
  })`);
  check("every file has a row", rows.rows === LIBRARY.length, JSON.stringify(rows));
  check("no row carries a folder <select> that moves the file on change", rows.selects === 0, JSON.stringify(rows));
  check("each row's name is a button", rows.names === LIBRARY.length, JSON.stringify(rows));
  check("the Folder cell is text, levels joined by ›", /Math › Calculus|Math|Reading|—/.test(rows.folderCell), rows.folderCell);

  // ── Selection survives a repaint ─────────────────────────────────────────
  const ticked = await page.evaluate(`async () => {
    const boxes = Array.from(document.querySelectorAll("#myDecksBody .my-deck-row-checkbox")).slice(0, 2);
    boxes.forEach((cb) => { cb.checked = true; cb.dispatchEvent(new Event("change", { bubbles: true })); });
    await new Promise((r) => setTimeout(r, 100));
    const before = document.getElementById("myDecksSelectedCount")?.textContent;
    await (await import("/src/library/my-decks-render.js?v=__BUILD__")).renderMyDecksList();
    await new Promise((r) => setTimeout(r, 400));
    return {
      before,
      after: document.getElementById("myDecksSelectedCount")?.textContent,
      checked: document.querySelectorAll("#myDecksBody .my-deck-row-checkbox:checked").length,
      tinted: document.querySelectorAll("#myDecksBody .my-deck-row.is-selected").length,
      bar: document.getElementById("myDecksPanel").classList.contains("has-selection")
    };
  }`);
  check("two ticks survive a repaint", ticked.checked === 2 && ticked.after === ticked.before && ticked.bar, JSON.stringify(ticked));
  check("...and their rows are tinted", ticked.tinted === 2, JSON.stringify(ticked));
  await page.evaluate(`async () => (await import("/src/library/my-decks-selection.js?v=__BUILD__")).clearMyDecksSelection()`);

  // ── Delete one file, then Undo ───────────────────────────────────────────
  const before = await byTitle("Chain Rule");
  await page.evaluate(`async () => {
    const { deleteDeckEntry } = await import("/src/library/deck-rows.js?v=__BUILD__");
    deleteDeckEntry({ id: "ld_m0", title: "Chain Rule", category: "Math/Calculus" }, "local");
  }`);
  const deleteText = await confirmModal();
  check("the delete confirm says where it goes", /Recently deleted/.test(deleteText || "") && /30 days/.test(deleteText || ""), deleteText);
  await settle(800);
  check("the file is gone from the library", !(await byTitle("Chain Rule")));
  const trashed = await page.evaluate(`async () => (await import("/src/library/trash.js?v=__BUILD__")).listTrash().then((items) => items.map((i) => ({ title: i.title, category: i.category, cards: i.snapshot?.cards?.length, notes: i.snapshot?.notes })))`);
  check("...and in Recently deleted, with its cards and notes", trashed.length === 1 && trashed[0].title === "Chain Rule" && trashed[0].cards === 2 && /Notes for Chain Rule/.test(trashed[0].notes || ""), JSON.stringify(trashed));
  const toasts = await toastTexts();
  check("the toast offers Undo", toasts.some((t) => /Recently deleted/.test(t) && /Undo/.test(t)), JSON.stringify(toasts));
  await page.evaluate(`() => Array.from(document.querySelectorAll(".toast .toast-action")).find((b) => b.textContent === "Undo")?.click()`);
  await settle(900);
  const back = await byTitle("Chain Rule");
  check("Undo brings it back, in the same folder", back && back.category === "Math/Calculus", JSON.stringify(back));
  check("...under a new id", back && back.id !== before.id, JSON.stringify({ before, back }));
  const restored = back ? await page.evaluate(`async (id) => {
    const snap = await (await import("/src/storage/deck-store.js?v=__BUILD__")).readDeckSnapshot(id);
    return { cards: snap?.cards?.map((c) => ({ id: c.id, q: c.question, dirty: c.dirty })), notes: snap?.notes, deckId: snap?.deckId, linkIds: snap?.meta?.linkIds };
  }`, back.id) : null;
  check("...with its cards and notes", restored && restored.cards.length === 2 && restored.cards[0].q === "Chain Rule Q1" && /Notes for Chain Rule/.test(restored.notes), JSON.stringify(restored));
  check("...new card ids, each owed to the cloud", restored && restored.cards.every((c) => c.id !== "c0a" && c.id !== "c0b" && c.dirty === true), JSON.stringify(restored?.cards));
  check("...answering to its old id, so links to it still work", restored && restored.linkIds.includes("ld_m0") && restored.deckId === null, JSON.stringify(restored?.linkIds));
  const emptyAfterUndo = await page.evaluate(`async () => (await import("/src/library/trash.js?v=__BUILD__")).trashCount()`);
  check("...and leaves Recently deleted", emptyAfterUndo === 0, String(emptyAfterUndo));

  // ── Delete a folder: keep its files ──────────────────────────────────────
  await page.evaluate(`async () => { (await import("/src/library/folder-tree.js?v=__BUILD__")).deleteFolder("Math/Linear Algebra"); }`);
  const keepChoice = await choose("keep");
  await settle(800);
  check("a folder's Delete asks: keep the files, or delete them", keepChoice && keepChoice.labels.join(",") === "keep,delete", JSON.stringify(keepChoice));
  const eig = await byTitle("Eigenvalues");
  check("keeping them moves the files up a level, deleting nothing", eig && eig.category === "Math", JSON.stringify(eig));

  // ── Rename a folder while Grid shows only part of it ─────────────────────
  // Grid shows the files under the location, so standing in a subfolder is
  // exactly the narrowed view a rename used to act on alone.
  const narrowed = await page.evaluate(`async () => {
    const prefs = await import("/src/library/my-decks-prefs.js?v=__BUILD__");
    prefs.setMyDecksView("grid"); prefs.setMyDecksDisplay("list");
    (await import("/src/library/folder-tree.js?v=__BUILD__")).setMyDecksCwdAndRender("Math/Calculus/Foundations");
    await new Promise((r) => setTimeout(r, 400));
    const shown = Array.from(document.querySelectorAll("#myDecksBody .my-deck-row .my-deck-name")).map((n) => n.textContent);
    const crumbs = Array.from(document.querySelectorAll("#myDecksBreadcrumb .breadcrumb-crumb")).map((n) => n.textContent);
    // Four levels deep: the bar keeps the first and the last two, folding
    // the rest into a … that opens them. (Only the bar is drawn here; the
    // location itself is not moved.)
    const { state } = await import("/src/core/state.js?v=__BUILD__");
    const ft = await import("/src/library/folder-tree.js?v=__BUILD__");
    state.myDecksCwd = "A/B/C/D/E";
    ft.renderMyDecksBreadcrumb();
    const deepCrumbs = () => Array.from(document.querySelectorAll("#myDecksBreadcrumb .breadcrumb-crumb")).map((n) => n.textContent);
    const folded = deepCrumbs();
    document.querySelector("#myDecksBreadcrumb .breadcrumb-more")?.click();
    const unfolded = deepCrumbs();
    state.myDecksCwd = "Math/Calculus/Foundations";
    ft.renderMyDecksBreadcrumb();
    ft.renameFolder("Math");
    return { shown, crumbs, folded, unfolded };
  }`);
  check("Grid in a subfolder shows only the files under it", JSON.stringify(narrowed.shown) === JSON.stringify(["Limits"]), JSON.stringify(narrowed));
  check("...under a location bar that names every level", JSON.stringify(narrowed.crumbs) === JSON.stringify(["All files", "Math", "Calculus", "Foundations"]), JSON.stringify(narrowed.crumbs));
  check("a deeper location bar folds its middle into …", JSON.stringify(narrowed.folded) === JSON.stringify(["All files", "A", "…", "D", "E"]), JSON.stringify(narrowed.folded));
  check("...which opens to show them", JSON.stringify(narrowed.unfolded) === JSON.stringify(["All files", "A", "B", "C", "D", "E"]), JSON.stringify(narrowed.unfolded));
  await answerPrompt("Mathematics");
  await settle(1000);
  const lib = await index();
  const stillMath = lib.filter((e) => e.category === "Math" || e.category.startsWith("Math/"));
  const moved = lib.filter((e) => e.category === "Mathematics" || e.category.startsWith("Mathematics/"));
  check("renaming a folder re-paths every file under it, not only the ones on screen", stillMath.length === 0 && moved.length === 5, JSON.stringify(lib));
  const cwdAfter = await page.evaluate(`() => localStorage.getItem("flashcards_mydecks_cwd_v1")`);
  check("...and the location follows the rename", cwdAfter === "Mathematics/Calculus/Foundations", cwdAfter);
  await page.evaluate(`async () => (await import("/src/library/folder-tree.js?v=__BUILD__")).setMyDecksCwdAndRender("")`);
  await settle(300);

  // ── Names ────────────────────────────────────────────────────────────────
  await page.evaluate(`async () => { (await import("/src/library/folder-tree.js?v=__BUILD__")).renameFolder("Reading"); }`);
  await answerPrompt("A/B");
  await settle(400);
  check("a folder name with / is refused", (await byTitle("Poems"))?.category === "Reading" && (await toastTexts()).some((t) => /\//.test(t)), JSON.stringify(await byTitle("Poems")));

  await page.evaluate(`async () => { (await import("/src/library/folder-tree.js?v=__BUILD__")).renameFolder("Reading"); }`);
  await answerPrompt("Mathematics");
  const merge = await choose("__cancel__");
  await settle(400);
  check("renaming onto an existing folder asks before merging", merge !== null, JSON.stringify(merge));
  check("...and Cancel merges nothing", (await byTitle("Poems"))?.category === "Reading", JSON.stringify(await byTitle("Poems")));

  // ── Delete a folder and its files ────────────────────────────────────────
  await page.evaluate(`async () => { (await import("/src/library/folder-tree.js?v=__BUILD__")).deleteFolder("Mathematics/Calculus"); }`);
  const delChoice = await choose("delete");
  await settle(1500);
  const afterFolder = await index();
  const trashTitles = await page.evaluate(`async () => (await import("/src/library/trash.js?v=__BUILD__")).listTrash().then((items) => items.map((i) => i.title).sort())`);
  check("deleting a folder with its files deletes every file in it, at every depth", delChoice?.picked && !afterFolder.some((e) => e.category.startsWith("Mathematics/Calculus")), JSON.stringify(afterFolder));
  check("...and all of them are in Recently deleted", JSON.stringify(trashTitles) === JSON.stringify(["Chain Rule", "Limits", "Product Rule"]), JSON.stringify(trashTitles));

  // ── Recently deleted survives a reload; the dialog lists it ──────────────
  await page.goto(`${server.base}/index.html`);
  await settle(1500);
  await page.evaluate(`async () => {
    const imp = (p) => import(p + "?v=__BUILD__");
    for (let i = 0; i < 80 && document.getElementById("setupOverlay")?.hidden !== false; i += 1) await new Promise((r) => setTimeout(r, 50));
    (await imp("/src/ui/boot-screens.js")).showAuthenticatedUI();
    (await imp("/src/boot.js")).initAppForUser();
    await new Promise((r) => setTimeout(r, 500));
    (await imp("/src/ui/deck-header.js")).openMyDecksPanel();
    await new Promise((r) => setTimeout(r, 500));
    (await imp("/src/library/trash-dialog.js")).openTrashDialog();
    await new Promise((r) => setTimeout(r, 500));
  }`);
  const dialog = await page.evaluate(`() => ({
    rows: Array.from(document.querySelectorAll("#trashModal .trash-row .trash-title")).map((n) => n.textContent).sort(),
    z: getComputedStyle(document.getElementById("trashModal")).zIndex
  })`);
  check("after a reload, Recently deleted still lists them", JSON.stringify(dialog.rows) === JSON.stringify(["Chain Rule", "Limits", "Product Rule"]), JSON.stringify(dialog));
  check("...below the confirm it asks its questions with", Number(dialog.z) < 230, dialog.z);

  // Restore one from the dialog.
  await page.evaluate(`() => {
    const row = Array.from(document.querySelectorAll("#trashModal .trash-row")).find((r) => r.querySelector(".trash-title").textContent === "Limits");
    row.querySelector(".trash-restore").click();
  }`);
  await settle(1200);
  const limits = await byTitle("Limits");
  check("Restore puts it back in its old folder", limits && limits.category === "Mathematics/Calculus/Foundations", JSON.stringify(limits));

  // Delete forever, through the confirm.
  await page.evaluate(`() => {
    const row = Array.from(document.querySelectorAll("#trashModal .trash-row")).find((r) => r.querySelector(".trash-title").textContent === "Product Rule");
    row.querySelector(".trash-erase").click();
  }`);
  const eraseText = await confirmModal();
  await settle(600);
  const left = await page.evaluate(`async () => (await import("/src/library/trash.js?v=__BUILD__")).listTrash().then((items) => items.map((i) => i.title))`);
  check("Delete forever asks, then removes only that one", eraseText && JSON.stringify(left) === JSON.stringify(["Chain Rule"]), JSON.stringify({ eraseText, left }));
  await page.evaluate(`async () => (await import("/src/library/trash-dialog.js?v=__BUILD__")).closeTrashDialog()`);

  // ── 30 days ──────────────────────────────────────────────────────────────
  const purge = await page.evaluate(`async () => {
    const trash = await import("/src/library/trash.js?v=__BUILD__");
    const early = await trash.purgeExpiredTrash(Date.now() + 29 * 86400000);
    const late = await trash.purgeExpiredTrash(Date.now() + 31 * 86400000);
    return { early, late, left: await trash.trashCount() };
  }`);
  check("nothing is purged before 30 days, and it is after", purge.early === 0 && purge.late === 1 && purge.left === 0, JSON.stringify(purge));

  // ── One location, every view ─────────────────────────────────────────────
  const views = await page.evaluate(`async () => {
    const settle = (ms) => new Promise((r) => setTimeout(r, ms));
    const prefs = await import("/src/library/my-decks-prefs.js?v=__BUILD__");
    const ft = await import("/src/library/folder-tree.js?v=__BUILD__");
    prefs.setMyDecksView("folder"); prefs.setMyDecksDisplay("list");
    ft.setMyDecksCwdAndRender("Mathematics/Calculus");
    await settle(300);
    const press = async (view) => { document.querySelector('[data-mydecks-view="' + view + '"]').click(); await settle(350); };
    const crumb = () => document.querySelector("#myDecksBreadcrumb [aria-current]")?.textContent || "";
    await press("grid");
    const grid = { crumb: crumb(), files: Array.from(document.querySelectorAll("#myDecksBody .my-deck-row .my-deck-name")).map((n) => n.textContent),
      folders: Array.from(document.querySelectorAll("#myDecksBody .deck-folder-nav .deck-folder-name")).map((n) => n.textContent) };
    await press("tree");
    const loc = document.querySelector("#myDecksBody tr.deck-folder-row.is-location");
    const tree = { crumb: crumb(), location: loc?.dataset.folderPath || null,
      foundationsShown: Boolean(document.querySelector('#myDecksBody tr.deck-folder-row[data-folder-path="Mathematics/Calculus/Foundations"]')) };
    // The name goes there; the chevron only folds.
    document.querySelector('#myDecksBody tr.deck-folder-row[data-folder-path="Mathematics/Calculus/Foundations"] .deck-folder-label').click();
    await settle(300);
    const afterName = localStorage.getItem("flashcards_mydecks_cwd_v1");
    document.querySelector('#myDecksBody tr.deck-folder-row[data-folder-path="Reading"] .deck-folder-twisty').click();
    await settle(300);
    const afterTwisty = localStorage.getItem("flashcards_mydecks_cwd_v1");
    const menu = await import("/src/library/my-decks-menu.js?v=__BUILD__");
    return { grid, tree, afterName, afterTwisty, newGoesTo: menu.currentMyDecksFolder() };
  }`);
  check("switching Folder → Grid keeps the location", views.grid.crumb === "Calculus" && JSON.stringify(views.grid.files) === JSON.stringify(["Limits"]), JSON.stringify(views.grid));
  check("...and Grid lists the location's subfolders first", JSON.stringify(views.grid.folders) === JSON.stringify(["Foundations"]), JSON.stringify(views.grid));
  check("Grid → Tree keeps it too, opened down to it and marked", views.tree.crumb === "Calculus" && views.tree.location === "Mathematics/Calculus" && views.tree.foundationsShown, JSON.stringify(views.tree));
  check("in Tree, a folder's name goes there", views.afterName === "Mathematics/Calculus/Foundations", views.afterName);
  check("...and its chevron only folds", views.afterTwisty === "Mathematics/Calculus/Foundations", views.afterTwisty);
  check("＋ New makes things where the location bar says, in Tree too", views.newGoesTo === "Mathematics/Calculus/Foundations", views.newGoesTo);

  // ── Made just now: first, even empty ─────────────────────────────────────
  await page.evaluate(`async () => {
    const prefs = await import("/src/library/my-decks-prefs.js?v=__BUILD__");
    prefs.setMyDecksView("folder"); prefs.setMyDecksDisplay("list"); prefs.setMyDecksSort("recent");
    const ft = await import("/src/library/folder-tree.js?v=__BUILD__");
    ft.setMyDecksCwdAndRender("");
    await new Promise((r) => setTimeout(r, 200));
    ft.createFolder("");
  }`);
  await answerPrompt("Zeta");
  await settle(500);
  const fresh = await page.evaluate(`async () => {
    const names = () => Array.from(document.querySelectorAll("#myDecksBody .deck-folder-nav .deck-folder-name")).map((n) => n.textContent);
    const first = names();
    const lit = document.querySelector('#myDecksBody tr.deck-folder-row[data-folder-path="Zeta"]')?.classList.contains("is-new") || false;
    const prefs = await import("/src/library/my-decks-prefs.js?v=__BUILD__");
    prefs.setMyDecksView("grid");
    (await import("/src/library/my-decks-render.js?v=__BUILD__")).repaintMyDecks();
    await new Promise((r) => setTimeout(r, 200));
    const grid = names();
    prefs.setMyDecksView("folder"); prefs.setMyDecksSort("title-asc");
    (await import("/src/library/my-decks-render.js?v=__BUILD__")).repaintMyDecks();
    await new Promise((r) => setTimeout(r, 200));
    const byName = names();
    prefs.setMyDecksSort("recent");
    return { first, lit, grid, byName };
  }`);
  check("a folder made just now is the first folder, though empty", fresh.first[0] === "Zeta", JSON.stringify(fresh));
  check("...lit for a moment so the eye finds it", fresh.lit, JSON.stringify(fresh));
  check("...first in Grid's folders too", fresh.grid[0] === "Zeta", JSON.stringify(fresh));
  check("...and in its place by name under the Name sort", fresh.byName.at(-1) === "Zeta", JSON.stringify(fresh));

  // ── Where you were, after a reload ───────────────────────────────────────
  const seededTop = await page.evaluate(`async () => {
    const lib = await import("/src/library/local-library.js?v=__BUILD__");
    const now = Date.now();
    const extra = Array.from({ length: 40 }, (_, i) => ({
      id: "ld_x" + i, title: "Extra " + String(i).padStart(2, "0"), category: "Mathematics", cardCount: 1, hasNotes: false,
      updatedAt: new Date(now - 3600000 - i * 1000).toISOString(), createdAt: new Date(now - 3600000).toISOString(),
      accessedAt: new Date(now - 3600000 - i * 1000).toISOString(), lastSyncedAt: null, deckId: null, linkIds: ["ld_x" + i]
    }));
    lib.writeLocalDeckIndex([...lib.readLocalDeckIndex(), ...extra]);
    const prefs = await import("/src/library/my-decks-prefs.js?v=__BUILD__");
    prefs.setMyDecksView("grid"); prefs.setMyDecksDisplay("list");
    (await import("/src/library/folder-tree.js?v=__BUILD__")).setMyDecksCwdAndRender("Mathematics");
    (await import("/src/library/my-decks-render.js?v=__BUILD__")).renderMyDecksList();
    await new Promise((r) => setTimeout(r, 600));
    const host = document.getElementById("myDecksTableWrap");
    host.scrollTop = 600;
    await new Promise((r) => setTimeout(r, 500));
    return host.scrollTop;
  }`);
  check("(the library is long enough to scroll)", seededTop === 600, String(seededTop));
  await page.goto(`${server.base}/index.html`);
  await settle(1500);
  const returned = await page.evaluate(`async () => {
    const imp = (p) => import(p + "?v=__BUILD__");
    for (let i = 0; i < 80 && document.getElementById("setupOverlay")?.hidden !== false; i += 1) await new Promise((r) => setTimeout(r, 50));
    (await imp("/src/ui/boot-screens.js")).showAuthenticatedUI();
    (await imp("/src/boot.js")).initAppForUser();
    await new Promise((r) => setTimeout(r, 500));
    (await imp("/src/ui/deck-header.js")).openMyDecksPanel();
    await new Promise((r) => setTimeout(r, 600));
    return {
      view: document.querySelector('[data-mydecks-view][aria-pressed="true"]')?.dataset.mydecksView,
      crumb: document.querySelector("#myDecksBreadcrumb [aria-current]")?.textContent || "",
      top: document.getElementById("myDecksTableWrap").scrollTop
    };
  }`);
  check("after a reload My Files opens in the same view, in the same folder", returned.view === "grid" && returned.crumb === "Mathematics", JSON.stringify(returned));
  check("...scrolled to where it was", Math.abs(returned.top - 600) <= 2, JSON.stringify(returned));
  await page.evaluate(`async () => (await import("/src/library/folder-tree.js?v=__BUILD__")).setMyDecksCwdAndRender("")`);
  check("there is no separate In folder picker", await page.evaluate(`() => !document.getElementById("myDecksCategoryFilter")`));

  // ── One press opens ──────────────────────────────────────────────────────
  const opened = await page.evaluate(`async () => {
    const prefs = await import("/src/library/my-decks-prefs.js?v=__BUILD__");
    prefs.setMyDecksView("grid"); prefs.setMyDecksDisplay("tiles");
    await (await import("/src/library/my-decks-render.js?v=__BUILD__")).renderMyDecksList();
    await new Promise((r) => setTimeout(r, 400));
    const tile = Array.from(document.querySelectorAll("#myDecksBody .deck-tile")).find((t) => t.querySelector(".deck-tile-title").textContent === "Poems");
    if (!tile) return { found: false };
    tile.querySelector(".deck-tile-title").click();
    for (let i = 0; i < 60; i += 1) {
      const { state } = await import("/src/core/state.js?v=__BUILD__");
      if (state.deckTitle === "Poems") return { found: true, title: state.deckTitle };
      await new Promise((r) => setTimeout(r, 50));
    }
    const { state } = await import("/src/core/state.js?v=__BUILD__");
    return { found: true, title: state.deckTitle };
  }`);
  check("one press on a tile opens the file", opened.found && opened.title === "Poems", JSON.stringify(opened));
} catch (error) {
  failures += 1;
  console.log(`  FAIL  the check itself threw: ${error?.stack || error}`);
} finally {
  try { await client.close?.(); } catch (_) {}
  try { await launched.close(); } catch (_) {}
  try { server.proc?.kill(); } catch (_) {}
}

console.log(`\nmy-files-browser-check: a delete can be undone, and folders stay whole`);
console.log(`CHECK: ${ran} checks · ${failures} failed`);
process.exit(failures ? 1 : 0);
