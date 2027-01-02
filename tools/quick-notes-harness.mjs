// The app, signed in to a cloud that is an object in memory, for the checks that need
// both: tools/quick-notes-check.mjs and tools/words-check.mjs.
//
// Each case is { name, seed, run, expect }: `seed` gives the cloud's tables, `run` goes
// to the page, where window.__t is what the driver below offers, and `expect` turns what
// it came back with into [ok, what, detail] lines. `pdf` is pages of lines, made into a
// PDF and handed to `run`; `viewport` is a phone's, for a case about a phone.

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findChrome, launch } from "./browser.mjs";
import { pdfjsSources } from "./pdfjs-source.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ── The cloud ──────────────────────────────────────────────────────────────
export const FAKE_CLOUD = String.raw`(seed) => {
  const db = JSON.parse(JSON.stringify(seed));
  for (const t of ["decks", "cards", "deleted_decks", "app_style_settings"]) db[t] ||= [];
  const failing = new Set();
  const log = [];
  const keyOf = (t) => (t === "deleted_decks" ? "deck_id" : "id");
  const matches = (row, filters) => filters.every((f) => {
    const v = row[f.col];
    if (f.op === "eq") return String(v) === String(f.val);
    if (f.op === "neq") return String(v) !== String(f.val);
    if (f.op === "in") return f.val.map(String).includes(String(v));
    if (f.op === "gt") return String(v) > String(f.val);
    return true;
  });
  function query(table) {
    const q = { filters: [], op: "select", cols: "*", payload: null, orderBy: null, range: null, single: false };
    const api = {
      select(cols) { q.cols = cols || "*"; return api; },
      insert(rows) { q.op = "insert"; q.payload = rows; return api; },
      upsert(rows) { q.op = "upsert"; q.payload = rows; return api; },
      update(patch) { q.op = "update"; q.payload = patch; return api; },
      delete() { q.op = "delete"; return api; },
      eq(col, val) { q.filters.push({ op: "eq", col, val }); return api; },
      neq(col, val) { q.filters.push({ op: "neq", col, val }); return api; },
      gt(col, val) { q.filters.push({ op: "gt", col, val }); return api; },
      in(col, val) { q.filters.push({ op: "in", col, val }); return api; },
      order(col, opts) { q.orderBy = { col, asc: !opts || opts.ascending !== false }; return api; },
      range(a, b) { q.range = [a, b]; return api; },
      limit(n) { q.range = [0, n - 1]; return api; },
      abortSignal() { return api; },
      single() { q.single = true; return api; },
      maybeSingle() { q.single = true; return api; },
      then(ok, no) { return Promise.resolve().then(run).then(ok, no); }
    };
    function run() {
      log.push(q.op + " " + table);
      if (failing.has(table) || failing.has("*")) {
        return { data: null, error: { message: "Failed to fetch", code: "" } };
      }
      const rows = db[table] || (db[table] = []);
      if (q.op === "select") {
        let out = rows.filter((r) => matches(r, q.filters)).map((r) => ({ ...r }));
        if (q.orderBy) out.sort((a, b) => {
          const x = a[q.orderBy.col], y = b[q.orderBy.col];
          return (x === y ? 0 : x > y ? 1 : -1) * (q.orderBy.asc ? 1 : -1);
        });
        const count = out.length;
        if (q.range) out = out.slice(q.range[0], q.range[1] + 1);
        if (q.single) return { data: out[0] ?? null, error: null };
        return { data: out, error: null, count };
      }
      if (q.op === "delete") {
        const gone = rows.filter((r) => matches(r, q.filters));
        db[table] = rows.filter((r) => !gone.includes(r));
        // cards.deck_id references decks(id) on delete cascade.
        if (table === "decks") {
          const ids = new Set(gone.map((r) => String(r.id)));
          db.cards = db.cards.filter((c) => !ids.has(String(c.deck_id)));
        }
        return { data: q.cols !== "*" ? gone : null, error: null };
      }
      if (q.op === "update") {
        const hit = rows.filter((r) => matches(r, q.filters));
        for (const r of hit) Object.assign(r, JSON.parse(JSON.stringify(q.payload)));
        return { data: q.cols !== "*" ? hit.map((r) => ({ id: r.id })) : null, error: null };
      }
      for (const row of [].concat(q.payload || [])) {
        const key = keyOf(table);
        const copy = JSON.parse(JSON.stringify(row));
        const i = rows.findIndex((r) => String(r[key]) === String(copy[key]));
        if (i !== -1 && q.op === "insert") return { data: null, error: { code: "23505", message: "duplicate key" } };
        if (i === -1) rows.push({ user_id: "user-1", ...copy });
        else rows[i] = { ...rows[i], ...copy };
      }
      return { data: null, error: null };
    }
    return api;
  }
  const user = { id: "user-1", email: "you@example.com" };
  return {
    __db: () => db, __log: log, __failing: failing,
    from: query,
    channel: () => ({ on() { return this; }, subscribe() { return this; }, unsubscribe() {} }),
    removeChannel() {},
    rpc: async () => ({ data: null, error: { message: "no rpc in test" } }),
    auth: {
      getSession: async () => ({ data: { session: { user, access_token: "t" } }, error: null }),
      getUser: async () => ({ data: { user }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => ({ error: null })
    },
    storage: { from: () => ({
      list: async () => ({ data: [], error: null }), remove: async () => ({ data: [], error: null }),
      upload: async () => ({ data: null, error: { message: "no storage in test" } }),
      createSignedUrls: async () => ({ data: [], error: null }),
      getPublicUrl: () => ({ data: { publicUrl: "" } }) }) }
  };
}`;

// ── What a test can ask of the page ────────────────────────────────────────
//
// ?v=__BUILD__ on every import, as the app's own modules ask for: without it
// this would be a second copy of each module, with its own state.
export const DRIVER = String.raw`async (fakeSrc, seed) => {
  const V = "?v=__BUILD__";
  const [board, anchors, cats, boot, client, rec, lib, store, auto, trash] = await Promise.all([
    "/src/quick-notes/board.js", "/src/quick-notes/anchors.js", "/src/quick-notes/categories.js",
    "/src/boot.js", "/src/cloud/supabase-client.js", "/src/sync/reconcile.js",
    "/src/library/local-library.js", "/src/storage/deck-store.js", "/src/sync/auto-sync.js",
    "/src/library/trash.js"
  ].map((p) => import(p + V)));
  const QN = "quick-notes-user-1";
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, ms = 15000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { const v = await fn(); if (v) return v; await wait(40); }
    return null;
  };
  // Nothing may sync except when a case says so.
  localStorage.setItem("recall_autosync_minutes", "0");
  await store.initDeckStorage();
  const cloud = (0, eval)("(" + fakeSrc + ")")(seed);
  let online = true;
  Object.defineProperty(Navigator.prototype, "onLine", { configurable: true, get: () => online });

  const t = {
    QN, cloud, board, anchors, cats, lib, store, auto, trash, rec, wait, until,
    setOnline(v) { online = v; if (v) cloud.__failing.delete("*"); else cloud.__failing.add("*"); },
    async signIn() {
      client.setSupabaseClient(cloud);
      await boot.adoptSignedInSession({ user: { id: "user-1", email: "you@example.com" }, access_token: "t" });
    },
    async sync() {
      for (let i = 0; i < 4; i++) {
        if (rec.reconcileInFlight && rec.reconcilePromise) { await rec.reconcilePromise; continue; }
        await rec.reconcileAllDecks({ explicit: false, wait: true });
        return rec.lastReconcileOutcome;
      }
    },
    async local() {
      const s = await cats.readLocalSnapshotByDeckId(QN);
      return s ? (s.snapshot.cards || []) : null;
    },
    cloudCards: () => cloud.__db().cards.filter((c) => c.deck_id === QN),
    async openBoard() { await board.openQuickNotesBoard(); await wait(60); },
    closeBoard() { board.closeQuickNotesBoard(); },
    // What the board shows, read off the page.
    shown: () => [...document.querySelectorAll("#qnBody [data-qn-card]")].map((n) => ({
      id: n.dataset.qnCard,
      text: n.querySelector(".qn-card-body")?.textContent.trim(),
      time: n.querySelector(".qn-card-time")?.getAttribute("datetime") || "",
      cat: n.querySelector(".qn-card-cat-btn")?.textContent.replace("▾", "").trim(),
      source: n.querySelector(".qn-card-source")?.textContent.replace("↪", "").trim() || ""
    })),
    boardText: () => document.getElementById("qnBody").textContent.trim(),
    async pin(text, anchor = null) {
      await board.saveQuickNote(text, null, anchor);
      await wait(15);
      const cards = await t.local();
      return cards.find((c) => c.question === text)?.id;
    },
    confirmText: () => {
      const m = document.getElementById("confirmModal");
      return m.hidden ? "" : document.getElementById("confirmModalMessage").textContent;
    },
    // Presses Sign out and answers every question it asks, returning them.
    async signOut({ answers = [] } = {}) {
      const asked = [];
      document.getElementById("logoutBtn").click();
      for (let i = 0; i < 4; i++) {
        const text = await until(() => t.confirmText() && t.confirmText() !== asked[asked.length - 1]
          ? t.confirmText() : (!localStorage.getItem(boot.LAST_USER_STORAGE_KEY) ? "done" : ""), 8000);
        if (!text || text === "done") break;
        asked.push(text);
        const yes = answers[asked.length - 1] !== false;
        document.getElementById(yes ? "confirmModalOkBtn" : "confirmModalCancelBtn").click();
        if (!yes) break;
        await wait(60);
      }
      await wait(150);
      // The real client would have told the listener; this one has no events.
      if (!localStorage.getItem(boot.LAST_USER_STORAGE_KEY)) {
        await until(() => !lib.readLocalDeckIndex().length, 4000);
        client.setSignedIn(false);
      }
      return asked;
    },
    db: () => JSON.parse(JSON.stringify(cloud.__db())),
    // ── Words, by the buttons a person presses ──
    press(selector) {
      const node = typeof selector === "string" ? document.querySelector(selector) : selector;
      if (!node) return false;
      node.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
      // Let go, too: with a press still held the selection bar waits for its end.
      node.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true }));
      node.click();
      return true;
    },
    // The list on the board, each word read where the rest of it is: in the word view.
    words: () => t.rows().map((word) => {
      const page = t.openWord(word);
      const text = (s) => page.querySelector(s)?.textContent || "";
      const seen = {
        id: page.dataset.qnCard,
        word: text(".qw-big"),
        meaning: text(".dict-meaning"),
        sentence: text(".qw-sentence"),
        marked: text(".qw-sentence mark"),
        state: text(".qw-state").replace(/[^A-Za-z]/g, ""),
        source: text(".qn-card-source").replace("↪", "").trim(),
        sources: [...page.querySelectorAll("[data-qn-jump]")].map((n) => n.textContent.replace("↪", "").trim())
      };
      t.closeWord();
      return seen;
    }),
    rows: (root = document.getElementById("qnBody")) => [...root.querySelectorAll(".qw-row .qw-word")].map((n) => n.textContent),
    // Presses a word in a list. Returns its page of the word view.
    openWord(word, root = document.getElementById("qnBody")) {
      [...root.querySelectorAll(".qw-row")].find((n) => n.querySelector(".qw-word").textContent === word).querySelector("[data-qw-open]").click();
      return t.page();
    },
    // The page on the screen: the one the view says it is at.
    page: () => document.querySelectorAll("#qwView .qw-page")[parseInt(document.querySelector("#qwView .qw-count").textContent, 10) - 1],
    closeWord: () => document.querySelector("#qwView [data-qw-view-close]")?.click(),
    tab: (name) => document.querySelector('[data-qn-tab="' + name + '"]').click(),
    counts: () => [...document.querySelectorAll("#qnTabs .qn-chip-count")].map((n) => Number(n.textContent)),
    // Selects a word where it is shown in the open file's Notes and presses 📖.
    async lookUpInNotes(word) {
      const notes = document.getElementById("notesView");
      // A file just opened may be drawn only in part yet.
      await until(() => t.find(notes, word), 5000);
      t.select(notes, word);
      return t.pressBook();
    },
    // Where a word is on the screen, or null.
    find(root, word) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode()) && !(node.data.includes(word) && node.parentElement.getClientRects().length));
      return node && [node, node.data.indexOf(word)];
    },
    select(root, from, to = from) {
      const range = document.createRange();
      range.setStart(...t.find(root, from));
      const [node, at] = t.find(root, to);
      range.setEnd(node, at + to.length);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    },
    async pressBook() {
      const bar = document.getElementById("selectionFloat");
      await until(() => !bar.hidden && !document.getElementById("lookupSelectionBtn").hidden, 4000);
      const shown = !bar.hidden && !document.getElementById("lookupSelectionBtn").hidden;
      document.getElementById("lookupSelectionBtn").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
      await until(() => document.querySelector("#dictPop [data-dict-sense], #dictPop .dict-missing:not([role])"), 8000);
      return shown;
    },
    openSource: () => t.openFile("d-src"),
    async openFile(deckId) {
      const entry = lib.readLocalDeckIndex().find((e) => e.deckId === deckId);
      await lib.loadDeckFromLibrary(entry.id);
      const { setViewMode } = await import("/src/ui/view-mode.js" + V);
      setViewMode("notes");
      await until(() => document.getElementById("notesView").textContent.trim(), 5000);
    },
    // ── A second device ──
    // Everything this app keeps on a device, put away under a name and another
    // device's brought out; a name not seen before is a device with nothing on
    // it. Both are signed in to the same cloud.
    async useDevice(name) {
      const kept = t.__devices ||= {};
      const ids = await store.allDeckSnapshotIds();
      const snaps = {};
      for (const id of ids) snaps[id] = JSON.parse(JSON.stringify(await store.readDeckSnapshot(id)));
      kept[t.__current || "A"] = { snaps, keys: { ...localStorage } };
      await store.clearAllDeckSnapshots();
      localStorage.clear();
      const next = kept[name] || { snaps: {}, keys: { recall_autosync_minutes: "0", flashcards_last_user_id: "user-1" } };
      for (const [k, v] of Object.entries(next.keys)) localStorage.setItem(k, v);
      for (const [id, snap] of Object.entries(next.snaps)) { store.writeDeckSnapshot(id, snap); await store.deckWriteSettled(id); }
      t.__current = name;
      board.qnBoard.cards = [];
      lib.discardIndexBatch();
    },
    toastAction(label) {
      const btn = [...document.querySelectorAll(".toast:not(.is-leaving) .toast-action")].reverse().find((b) => b.textContent === label);
      btn?.click();
      return Boolean(btn);
    }
  };
  window.__t = t;
  return true;
}`;

// ── Seeds ──────────────────────────────────────────────────────────────────
export const MS = Date.UTC(2026, 0, 10, 9, 0, 0);
export const DAY = 86400000;
export const noteId = (i) => `card-${MS + i * DAY}-seed0${i}`;
export const iso = (ms) => new Date(ms).toISOString();

export function quickNotesCloud({ notes = 3, stale = false, categories = true, words = [], sourceNotes = null } = {}) {
  const cards = [];
  const noteAnchors = {};
  for (let i = 0; i < notes; i++) {
    cards.push({
      id: noteId(i), deck_id: "quick-notes-user-1", user_id: "user-1",
      question: `Old pin ${i}`, answer: "", position: i, status: null,
      category: categories && i === 0 ? "qc_bio" : null, updated_at: iso(MS + i * DAY)
    });
    noteAnchors[noteId(i)] = { offset: 0, source: "", text: `Old pin ${i}`, deckId: "d-src", deckLocalId: null, deckTitle: "Biology" };
  }
  words.forEach((word, i) => {
    const id = `card-${MS + (5 + i) * DAY}-word0${i}`;
    cards.push({
      id, deck_id: "quick-notes-user-1", user_id: "user-1", question: word,
      answer: `*adjective* · /x/\n\nthe meaning of ${word}\n\n> Here is **${word}** in use.`,
      position: notes + i, status: null, category: "qn:words", updated_at: iso(MS + (5 + i) * DAY)
    });
    noteAnchors[id] = { offset: 0, source: "", text: "Old pin 1", deckId: "d-src", deckLocalId: null, deckTitle: "Biology" };
  });
  const row = (id, title, notesText, meta) => ({
    id, title, category: "Quick", notes: notesText, meta, user_id: "user-1", current_card_index: 0,
    updated_at: iso(MS + 10 * DAY), created_at: iso(MS), last_accessed_at: iso(MS + 10 * DAY)
  });
  return {
    decks: [
      row("quick-notes-user-1", "quick_notes", "", {
        quickNoteCategories: [{ id: "qc_bio", name: "Biology", color: "#22c55e" }], noteAnchors
      }),
      row("d-src", "Biology", sourceNotes || "# Cells\n\nOld pin 0\n\nOld pin 1\n\nOld pin 2\n", {})
    ],
    cards,
    deleted_decks: stale ? [{ deck_id: "quick-notes-user-1", user_id: "user-1", deleted_at: iso(MS + 2 * DAY) }] : []
  };
}

// ── Running them ───────────────────────────────────────────────────────────
export function serve() {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [path.join(ROOT, "tools/static-server.mjs"), ROOT, "0"],
      { stdio: ["ignore", "pipe", "ignore"] });
    let buf = "";
    proc.stdout.on("data", (chunk) => {
      buf += chunk;
      const nl = buf.indexOf("\n");
      if (nl !== -1) resolve({ proc, base: `http://127.0.0.1:${buf.slice(0, nl).trim()}` });
    });
    proc.on("error", reject);
    setTimeout(() => reject(new Error("static server did not start")), 10000);
  });
}

export const VENDORED = ["recall-clipper/vendor/marked.min.js", "recall-clipper/vendor/purify.min.js"]
  .map((f) => path.join(ROOT, f)).filter(existsSync).map((f) => readFileSync(f, "utf8"));

// Pages of lines, as a PDF: enough of one for a text layer.
export function pdfOf(pages) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
  ];
  pages.forEach((lines, i) => {
    const text = `BT /F1 18 Tf 60 700 Td 26 TL ${lines.map((line) => `(${line}) Tj T*`).join(" ")} ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
      `<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  });
  let out = "%PDF-1.4\n";
  const at = objects.map((body, i) => { const here = out.length; out += `${i + 1} 0 obj\n${body}\nendobj\n`; return here; });
  const xref = out.length;
  out += `xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}`;
  return [...Buffer.from(`${out}trailer\n<< /Size ${at.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`, "latin1")];
}

// pdf.js comes from a CDN in the app; here it is read from disk.
export function pdfjsInPage() {
  const { main, worker } = pdfjsSources();
  return `${main}\n;window.pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([${JSON.stringify(worker)}], { type: "text/javascript" }));`;
}

// Runs the cases whose name has `only` in it, three at a time — they share nothing but
// the file server — prints them in order and ends the process with the tally.
export async function runCases(cases, { only = "", bad, good }) {
  const CHROME = findChrome();
  if (!CHROME) {
    console.error("No Chrome. Set CHROME_PATH — see tools/cdp.mjs.");
    console.log("CHECK: 1 checks · 1 failed");
    process.exit(1);
  }
  const server = await serve();
  let checks = 0;
  let failures = 0;

  // One case: its own browser, not just its own page, because IndexedDB and
  // localStorage belong to the profile. Resolves with the lines to print.
  async function runCase(kase) {
    const lines = [`── ${kase.name} ──`];
    const say = (ok, what, detail) => {
      checks++;
      if (!ok) failures++;
      lines.push(`  ${ok ? "ok  " : "FAIL"}  ${what}${ok || detail === undefined ? "" : `\n          ${JSON.stringify(detail).slice(0, 700)}`}`);
    };
    const browser = await launch({ executablePath: CHROME, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
    const errors = [];
    try {
      const page = await browser.newPage();
      if (kase.viewport) await page.setViewport(kase.viewport);
      page.on("pageerror", (e) => errors.push(e.message));
      // `network` is a network's own rule: the status it answers a URL with, or 0 to let
      // it through.
      if (kase.network) {
        await page.setRequestInterception(true);
        page.on("request", (request) => {
          const status = kase.network(request.url());
          if (status) request.respond({ status, contentType: "text/html", body: "<html>Blocked by your administrator</html>" });
          else request.continue();
        });
      }
      for (const src of VENDORED) await page.evaluateOnNewDocument(src);
      if (kase.pdf) await page.evaluateOnNewDocument(pdfjsInPage());
      await page.goto(`${server.base}/index.html`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => document.readyState === "complete");
      await page.evaluate(DRIVER, FAKE_CLOUD, kase.seed());
      const seen = await page.evaluate(kase.run, kase.pdf ? pdfOf(kase.pdf) : null);
      for (const [ok, what, detail] of kase.expect(seen || {})) say(ok, what, detail);
    } catch (error) {
      say(false, "the case ran to the end", String(error.message).slice(0, 400));
    } finally {
      await browser.close();
    }
    if (errors.length) say(false, "no page errors", errors.slice(0, 3));
    return lines;
  }

  try {
    const queue = cases.filter((kase) => !only || kase.name.includes(only));
    const printed = new Map();
    await Promise.all([0, 1, 2].map(async () => {
      while (queue.length) {
        const kase = queue.shift();
        printed.set(kase.name, await runCase(kase));
      }
    }));
    for (const kase of cases) if (printed.has(kase.name)) console.log(printed.get(kase.name).join("\n"));
  } finally {
    server.proc.kill();
  }
  console.log(failures ? `\n${failures} ${bad}` : `\n${good}`);
  console.log(`CHECK: ${checks} checks · ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
