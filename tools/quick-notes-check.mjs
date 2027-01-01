// Quick notes, from the pin to the next sign-in and back.
//
//   node tools/quick-notes-check.mjs
//   node tools/quick-notes-check.mjs --only=stale     (sections whose name matches)
//
// The board lost notes, and no check could see it: everything that lost them
// sits BETWEEN modules — the sync obeying a "deleted" record it should not, the
// sign-out wiping a device before its last pins had gone anywhere, the board
// reading a failed request as an empty one. So this drives the real app in a
// browser against an in-memory cloud: real pins, the real Sign out button, the
// real reconcileAllDecks, and then looks at what is left on both sides.
//
// The cloud here differs from tools/reconcile-parity.mjs's in three ways that
// matter to these cases: deleting a file takes its cards with it (the real
// foreign key cascades), a table can be told to fail, and the whole database
// can be lifted out of one page and handed to the next — which is how a second
// device is played.

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findChrome, launch } from "./browser.mjs";
import { pdfjsSources } from "./pdfjs-source.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ONLY = (process.argv.find((a) => a.startsWith("--only=")) || "").slice(7);

const CHROME = findChrome();
if (!CHROME) {
  console.error("quick-notes-check: no Chrome. Set CHROME_PATH — see tools/cdp.mjs.");
  console.log("CHECK: 1 checks · 1 failed");
  process.exit(1);
}

// ── The cloud ──────────────────────────────────────────────────────────────
const FAKE_CLOUD = String.raw`(seed) => {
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
const DRIVER = String.raw`async (fakeSrc, seed) => {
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
    words: () => [...document.querySelectorAll("#qnBody .qw-row")].map((n) => ({
      id: n.dataset.qnCard,
      word: n.querySelector(".qw-word").textContent,
      meaning: n.querySelector(".qw-meaning")?.textContent || "",
      sentence: n.querySelector(".qw-sentence")?.textContent || "",
      marked: n.querySelector(".qw-sentence mark")?.textContent || "",
      state: n.querySelector(".qw-state").textContent.replace(/[^A-Za-z]/g, ""),
      source: n.querySelector(".qn-card-source")?.textContent.replace("↪", "").trim() || ""
    })),
    tab: (name) => document.querySelector('[data-qn-tab="' + name + '"]').click(),
    counts: () => [...document.querySelectorAll("#qnTabs .qn-chip-count")].map((n) => Number(n.textContent)),
    // Selects a word where it is shown in the open file's Notes and presses 📖.
    async lookUpInNotes(word) {
      t.select(document.getElementById("notesView"), word);
      return t.pressBook();
    },
    select(root, from, to = from) {
      const find = (word) => {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode()) && !(node.data.includes(word) && node.parentElement.getClientRects().length));
        return [node, node.data.indexOf(word)];
      };
      const range = document.createRange();
      range.setStart(...find(from));
      const [node, at] = find(to);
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
    async openSource() {
      const entry = lib.readLocalDeckIndex().find((e) => e.deckId === "d-src");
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
const MS = Date.UTC(2026, 0, 10, 9, 0, 0);
const DAY = 86400000;
const noteId = (i) => `card-${MS + i * DAY}-seed0${i}`;
const iso = (ms) => new Date(ms).toISOString();

function quickNotesCloud({ notes = 3, stale = false, categories = true, words = [], sourceNotes = null } = {}) {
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

// ── Cases ──────────────────────────────────────────────────────────────────
//
// Each runs in its own page with empty storage. `run` is sent to the page and
// returns what it saw; `expect` turns that into named yes/no answers.
const CASES = [
  {
    name: "stale: a 'deleted' record for the quick notes file costs no notes",
    seed: () => quickNotesCloud({ stale: true }),
    run: async () => {
      const t = window.__t;
      const out = {};
      await t.signIn();
      await t.sync();
      out.afterFirst = { here: (await t.local())?.length || 0, cloud: t.cloudCards().length };
      await t.sync();
      out.afterSecond = { here: (await t.local())?.length || 0, cloud: t.cloudCards().length };
      await t.signOut();
      await t.signIn();
      await t.sync(); await t.sync();
      out.afterReturn = { here: (await t.local())?.length || 0, cloud: t.cloudCards().length };
      out.record = t.db().deleted_decks.filter((r) => r.deck_id === t.QN).length;
      await t.openBoard();
      out.shown = t.shown().length;
      return out;
    },
    expect: (o) => [
      [o.afterFirst?.here === 3 && o.afterFirst?.cloud === 3, "all 3 old pins survive the first sync, here and in the cloud", o.afterFirst],
      [o.afterSecond?.here === 3 && o.afterSecond?.cloud === 3, "...and the second", o.afterSecond],
      [o.afterReturn?.here === 3 && o.afterReturn?.cloud === 3, "...and signing out and in again", o.afterReturn],
      [o.record === 0, "the stale record is gone from the cloud, so it cannot do this on another device", o.record],
      [o.shown === 3, "the board shows all 3", o.shown]
    ]
  },
  {
    name: "stale-local: this device's own memory of the deletion is dropped too",
    seed: () => quickNotesCloud({ stale: true }),
    run: async () => {
      const t = window.__t;
      const tomb = await import("/src/library/tombstones.js?v=__BUILD__");
      localStorage.setItem("flashcards_last_user_id", "user-1");
      tomb.tombstoneDeck(t.QN);
      await t.signIn();
      const id = await t.pin("Pinned while the record stood");
      await t.sync(); await t.sync();
      return {
        here: (await t.local())?.length || 0, cloud: t.cloudCards().length,
        pin: t.cloudCards().some((c) => c.id === id), still: tomb.isDeckTombstoned(t.QN)
      };
    },
    expect: (o) => [
      [o.here === 4 && o.cloud === 4, "the 3 old pins and the new one are on both sides", o],
      [o.pin === true, "the new pin reached the cloud"],
      [o.still === false, "the device no longer counts the file as deleted"]
    ]
  },
  {
    name: "missing: the quick notes file gone from the cloud is put back, not removed here",
    seed: () => quickNotesCloud({}),
    run: async () => {
      const t = window.__t;
      await t.signIn();
      await t.sync();
      // Another device (an older build) took the file out of the cloud.
      const db = t.cloud.__db();
      db.decks = db.decks.filter((d) => d.id !== t.QN);
      db.cards = db.cards.filter((c) => c.deck_id !== t.QN);
      for (let i = 0; i < 4; i++) await t.sync();
      return { here: (await t.local())?.length || 0, cloud: t.cloudCards().length };
    },
    expect: (o) => [
      [o.here === 3, "the notes stay on this device", o],
      [o.cloud === 3, "...and go back up to the cloud", o]
    ]
  },
  {
    name: "signout: a pin made just before Sign out is there after signing in",
    seed: () => quickNotesCloud({}),
    run: async () => {
      const t = window.__t;
      await t.signIn();
      await t.sync();
      await t.openBoard();
      const before = t.shown();
      t.closeBoard();
      const id = await t.pin("Pinned at the last second", { offset: 3, source: "", text: "Pinned at the last second", deckId: "d-src", deckTitle: "Biology" });
      const asked = await t.signOut();
      const left = { board: t.board.qnBoard.cards.length, cats: localStorage.getItem("recall:quickNoteCategories") };
      const cloudHas = t.cloudCards().some((c) => c.id === id);
      await t.signIn();
      await t.sync();
      await t.openBoard();
      const after = t.shown();
      return { asked, cloudHas, before, after, left, id };
    },
    expect: (o) => [
      [o.cloudHas === true, "signing out sent the pin to the cloud first"],
      [o.asked?.length === 1 && !/never synced|not synced|only on this device/i.test(o.asked[0]), "with everything synced there is one question, and it does not warn of a loss", o.asked],
      [o.after?.[0]?.id === o.id, "the pin is back, at the top", o.after?.map((c) => c.text)],
      [o.after?.[0]?.source === "Biology", "...with its link to where it was pinned", o.after?.[0]],
      [JSON.stringify(o.after?.slice(1)) === JSON.stringify(o.before), "every older note has the same place, date, category and source as before", { before: o.before, after: o.after }],
      [o.left?.board === 0 && !o.left?.cats, "nothing of the board is left behind while signed out", o.left]
    ]
  },
  {
    name: "offline: signing out with unsynced notes says so, and can be called off",
    seed: () => quickNotesCloud({}),
    run: async () => {
      const t = window.__t;
      await t.signIn();
      await t.sync();
      t.setOnline(false);
      await t.pin("Pinned on a train");
      await t.pin("And another");
      const asked = await t.signOut({ answers: [true, false] });
      const stillHere = (await t.local())?.length || 0;
      const user = localStorage.getItem("flashcards_last_user_id");
      const askedAgain = await t.signOut({ answers: [true, true] });
      return { asked, stillHere, user, askedAgain, after: t.lib.readLocalDeckIndex().length };
    },
    expect: (o) => [
      [o.asked?.length === 2, "it asks a second time once the sync could not run", o.asked],
      [/2 quick notes/.test(o.asked?.[1] || ""), "...naming the 2 quick notes that would be lost", o.asked?.[1]],
      [o.stillHere === 5 && o.user === "user-1", "Cancel leaves everything in place and signed in", { here: o.stillHere, user: o.user }],
      [o.askedAgain?.length === 2 && o.after === 0, "going ahead anyway still signs out", { asked: o.askedAgain?.length, left: o.after }]
    ]
  },
  {
    name: "order: editing a note moves nothing and redates nothing",
    seed: () => quickNotesCloud({}),
    run: async () => {
      const t = window.__t;
      await t.signIn();
      await t.sync();
      await t.openBoard();
      const before = t.shown().map((c) => [c.id, c.time]);
      const oldest = before[before.length - 1][0];
      await t.board.assignQuickNoteCategory(oldest, null);
      await t.sync();
      t.closeBoard();
      await t.openBoard();
      return { before, after: t.shown().map((c) => [c.id, c.time]), oldest };
    },
    expect: (o) => [
      [JSON.stringify(o.before) === JSON.stringify(o.after), "same order and same dates after a category change and a sync", o],
      [o.before?.[0]?.[1]?.startsWith("2026-01-12"), "a note's date is the day it was pinned", o.before?.[0]]
    ]
  },
  {
    name: "anchors: a clean-up queued before a pin does not take the pin's link",
    seed: () => quickNotesCloud({}),
    run: async () => {
      const t = window.__t;
      await t.signIn();
      await t.sync();
      // What the board queues when it finds links for notes that are gone.
      t.anchors.queuePendingQuickNoteAnchors({}, { keepIds: new Set((await t.local()).map((c) => c.id)) });
      const id = await t.pin("Pinned after the clean-up", { offset: 1, source: "", text: "x", deckId: "d-src", deckTitle: "Biology" });
      await t.sync();
      const meta = t.db().decks.find((d) => d.id === t.QN).meta;
      return { has: Boolean(meta.noteAnchors?.[id]), total: Object.keys(meta.noteAnchors || {}).length };
    },
    expect: (o) => [
      [o.has === true, "the new pin's source link reached the cloud", o],
      [o.total === 4, "and the others are still there", o]
    ]
  },
  {
    name: "unreachable: a failed read never looks like an empty board",
    seed: () => quickNotesCloud({}),
    run: async () => {
      const t = window.__t;
      await t.signIn();
      t.cloud.__failing.add("cards");
      await t.openBoard();
      const failed = t.boardText();
      t.cloud.__failing.delete("cards");
      await t.sync();
      await t.wait(400);
      return { failed, after: t.shown().length };
    },
    expect: (o) => [
      [!/No quick notes yet/.test(o.failed || "") && /couldn.t/i.test(o.failed || ""), "it says the notes could not be read", o.failed],
      [o.after === 3, "and fills in by itself once a sync gets through", o.after]
    ]
  },
  {
    name: "my-files: the quick notes file cannot be deleted as a file",
    seed: () => quickNotesCloud({}),
    run: async () => {
      const t = window.__t;
      await t.signIn();
      await t.sync();
      const entry = t.lib.readLocalDeckIndex().find((e) => e.deckId === t.QN);
      let result = null;
      try { result = await t.trash.trashAndDelete({ localId: entry.id, deckId: t.QN }); } catch (e) { result = { threw: String(e.message) }; }
      const tomb = await import("/src/library/tombstones.js?v=__BUILD__");
      let direct = null;
      try { direct = await tomb.deleteDeckEverywhere({ localId: entry.id, deckId: t.QN }); } catch (e) { direct = { threw: String(e.message) }; }
      await t.sync();
      return { result, direct, here: (await t.local())?.length || 0, cloud: t.cloudCards().length, records: t.db().deleted_decks.length };
    },
    expect: (o) => [
      [o.here === 3 && o.cloud === 3, "its notes are still here and in the cloud", o],
      [o.records === 0, "no permanent 'deleted' record was made", o.records],
      [o.result?.refused === true && o.direct?.refused === true, "the delete says it was refused", o.result]
    ]
  },
  {
    name: "my-files-restore: an old copy of the file goes back onto the board",
    seed: () => quickNotesCloud({}),
    run: async () => {
      const t = window.__t;
      await t.signIn();
      await t.sync();
      await t.openBoard();
      const before = t.shown();
      t.closeBoard();
      // A copy kept by a build that still let the file be deleted, and then what
      // that left: an empty board with one new pin on it.
      const entry = t.lib.readLocalDeckIndex().find((e) => e.deckId === t.QN);
      const trashId = await t.trash.keepCopyBeforeDelete({ localId: entry.id });
      const db = t.cloud.__db();
      db.decks = db.decks.filter((d) => d.id !== t.QN);
      db.cards = db.cards.filter((c) => c.deck_id !== t.QN);
      t.lib.deleteDeckFromLibrary(entry.id);
      await t.wait(50);
      const id = await t.pin("Pinned since");
      await t.sync();
      await t.trash.restoreFromTrash(trashId);
      await t.sync();
      await t.openBoard();
      const shown = t.shown();
      return {
        before, shown, id, cloud: t.cloudCards().length,
        files: t.lib.readLocalDeckIndex().filter((e) => /quick_notes/.test(e.title)).length,
        kept: (await t.trash.listTrash()).length
      };
    },
    expect: (o) => [
      [o.shown?.[0]?.id === o.id && o.shown?.length === 4, "the old notes join the new one", o.shown?.map((c) => c.text)],
      [JSON.stringify(o.shown?.slice(1)) === JSON.stringify(o.before), "...each with its old date, category and source", { before: o.before, shown: o.shown }],
      [o.files === 1, "there is still one quick notes file, not two", o.files],
      [o.cloud === 4 && o.kept === 0, "they reach the cloud, and the copy leaves Recently deleted", o]
    ]
  },
  {
    name: "remade: the file wiped and begun again elsewhere takes no notes from this device",
    seed: () => quickNotesCloud({}),
    run: async () => {
      const t = window.__t;
      await t.signIn();
      await t.sync();
      // What the stale record did from another device: the old rows gone, a new
      // file under the same id with one new pin in it.
      const db = t.cloud.__db();
      const now = new Date().toISOString();
      const deck = db.decks.find((d) => d.id === t.QN);
      deck.meta = {}; deck.updated_at = now;
      db.cards = db.cards.filter((c) => c.deck_id !== t.QN);
      db.cards.push({ id: "card-" + Date.now() + "-other1", deck_id: t.QN, question: "Pinned elsewhere", answer: "", position: 0, status: null, category: null, updated_at: now });
      await t.sync(); await t.sync();
      await t.openBoard();
      return { here: (await t.local()).length, cloud: t.cloudCards().length, shown: t.shown() };
    },
    expect: (o) => [
      [o.here === 4 && o.cloud === 4, "the 3 old notes are put back beside the new one, here and in the cloud", { here: o.here, cloud: o.cloud }],
      [o.shown?.filter((c) => c.source === "Biology").length === 3, "...with their source links", o.shown]
    ]
  },
  {
    name: "delete: a note deleted on the board stays deleted everywhere, and Undo brings it back",
    seed: () => quickNotesCloud({}),
    run: async () => {
      const t = window.__t;
      await t.signIn();
      await t.sync();
      await t.useDevice("B");
      await t.sync();
      const onB = (await t.local()).length;
      await t.useDevice("A");
      await t.openBoard();
      const before = t.shown();
      const victim = before[1].id;
      document.querySelector('[data-qn-delete="' + victim + '"]').click();
      await t.until(() => t.shown().length === 2);
      const shownAfter = t.shown().map((c) => c.id);
      await t.sync();
      const cloudAfter = t.cloudCards().map((c) => c.id);
      await t.useDevice("B");
      await t.sync(); await t.sync();
      const bAfter = (await t.local()).map((c) => c.id);
      // B had a hand in it too: an edit to another note must not bring it back.
      await t.anchors.setQuickNoteCardCategory(before[0].id, "qc_bio");
      await t.sync();
      await t.useDevice("A");
      await t.sync();
      const cloudStill = t.cloudCards().map((c) => c.id);
      const pressed = t.toastAction("Undo");
      await t.until(async () => (await t.local()).length === 3);
      await t.sync();
      await t.openBoard();
      const undone = t.shown();
      await t.useDevice("B");
      await t.sync();
      return { onB, victim, before, shownAfter, cloudAfter, bAfter, cloudStill, pressed, undone, bUndone: (await t.local()).length };
    },
    expect: (o) => [
      [o.onB === 3 && o.shownAfter?.length === 2, "it goes from the board", o.shownAfter],
      [!o.cloudAfter?.includes(o.victim) && o.cloudAfter?.length === 2, "...and from the cloud", o.cloudAfter],
      [!o.bAfter?.includes(o.victim) && o.bAfter?.length === 2, "...and from the other device", o.bAfter],
      [!o.cloudStill?.includes(o.victim), "the other device's next edit does not bring it back", o.cloudStill],
      [o.pressed && o.undone?.find((c) => c.id === o.victim)?.source === "Biology" && o.undone?.length === 3, "Undo puts it back, source link and all, even after a sync", o.undone],
      [JSON.stringify(o.undone?.map((c) => c.id)) === JSON.stringify(o.before?.map((c) => c.id)), "...in its old place", o.undone?.map((c) => c.id)],
      [o.bUndone === 3, "...and on the other device", o.bUndone]
    ]
  },
  {
    name: "categories: one deleted here does not come back from another device",
    seed: () => quickNotesCloud({}),
    run: async () => {
      const t = window.__t;
      await t.signIn();
      await t.sync();
      await t.useDevice("B");
      await t.sync();
      await t.useDevice("A");
      await t.cats.applyQuickNoteCategoryOps([t.cats.categoryDeleteOp("qc_bio")]);
      await t.sync();
      const gone = t.db().decks.find((d) => d.id === t.QN).meta.quickNoteCategories;
      await t.useDevice("B");
      await t.pin("B pins without having synced");
      await t.sync();
      await t.useDevice("A");
      await t.sync();
      await t.openBoard();
      return { gone, later: t.db().decks.find((d) => d.id === t.QN).meta.quickNoteCategories, chips: document.getElementById("qnFilters").textContent, cards: t.shown().length };
    },
    expect: (o) => [
      [o.gone?.length === 0, "it leaves the cloud", o.gone],
      [o.later?.length === 0 && !/Biology/.test(o.chips || ""), "and stays gone after the other device syncs", { later: o.later, chips: o.chips }],
      [o.cards === 4, "the other device's pin arrives", o.cards]
    ]
  },
  {
    name: "source: a note still opens its source after the file's id on this device changed",
    seed: () => quickNotesCloud({}),
    run: async () => {
      const t = window.__t;
      await t.signIn();
      await t.sync();
      // Pinned from a file that had never synced: its link knows only the id this
      // device had given the file.
      const id = "ld_made_here";
      const now = new Date().toISOString();
      t.store.writeDeckSnapshot(id, { app: "recall", deckId: null, deckTitle: "Physics", deckCategory: "Quick", notes: "# Light\n\nWaves and particles", meta: { linkIds: [id] }, cards: [], current: 0 });
      await t.store.deckWriteSettled(id);
      t.lib.writeLocalDeckIndex([{ id, title: "Physics", category: "Quick", cardCount: 0, hasNotes: true, updatedAt: now, createdAt: now, lastSyncedAt: null, accessedAt: now, deckId: null, linkIds: [id] }, ...t.lib.readLocalDeckIndex()]);
      const pin = await t.pin("Waves and particles", { offset: 9, source: "Waves and particles", text: "Waves and particles", deckId: null, deckLocalId: id, deckTitle: "Physics" });
      await t.signOut();
      await t.signIn();
      await t.sync();
      await t.openBoard();
      document.querySelector('[data-qn-jump="' + pin + '"]')?.click();
      const { state } = await import("/src/core/state.js?v=__BUILD__");
      await t.until(() => state.deckTitle === "Physics", 5000);
      return { title: state.deckTitle, sameId: t.lib.readLocalDeckIndex().some((e) => e.id === id), pins: t.cloudCards().length };
    },
    expect: (o) => [
      [o.sameId === false, "(the file really does have another id now)", o],
      [o.title === "Physics", "the link opens the file it was pinned from", o.title]
    ]
  },
  {
    name: "soon: a pin asks for a sync, and a slow clock does not hold it back",
    seed: () => quickNotesCloud({}),
    run: async () => {
      const t = window.__t;
      await t.signIn();
      await t.sync();
      let asked = 0;
      t.lib.setDeckContentSavedHook(() => { asked += 1; });
      const index = t.lib.readLocalDeckIndex();
      // The cloud's copy was last written by a device whose clock is an hour fast.
      const ahead = new Date(Date.now() + 3600000).toISOString();
      index.find((e) => e.deckId === t.QN).lastSyncedAt = ahead;
      index.find((e) => e.deckId === t.QN).updatedAt = ahead;
      t.lib.writeLocalDeckIndex(index);
      t.cloud.__db().decks.find((d) => d.id === t.QN).updated_at = ahead;
      const id = await t.pin("Pinned on a slow clock");
      const afterPin = asked;
      await t.anchors.setQuickNoteCardCategory(id, "qc_bio");
      const afterEdit = asked;
      await t.sync();
      return { afterPin, afterEdit, sent: t.cloudCards().some((c) => c.id === id) };
    },
    expect: (o) => [
      [o.afterPin >= 1, "pinning arms the sync that follows an edit", o.afterPin],
      [o.afterEdit > o.afterPin, "so does a change made on the board", o],
      [o.sent === true, "a pin stamped earlier than the last sync is still sent", o.sent]
    ]
  },
  {
    name: "words: looked up, saved, and the same on the next sign-in",
    seed: () => quickNotesCloud({ sourceNotes: "# Cells\n\nFirst line. The colony ran $5 *over* its ephemeral joys, he said. Last line." }),
    run: async () => {
      const t = window.__t;
      await t.signIn();
      await t.sync();
      await t.openSource();
      const offered = await t.lookUpInNotes("ephemeral");
      const popup = document.querySelector("#dictPop").innerText;
      const senses = [...document.querySelectorAll("#dictPop [data-dict-sense]")];
      const pick = senses.find((n) => /very short time/.test(n.textContent));
      pick?.click();
      const picked = pick?.getAttribute("aria-pressed");
      t.press("#dictPop [data-dict-save]");
      await t.until(() => document.querySelector("#dictPop .is-saved"));
      const after = document.querySelector("#dictPop .dict-save")?.textContent;
      // The same word again, and once more in another form of it.
      await t.lookUpInNotes("ephemeral");
      await t.until(() => document.querySelector("#dictPop .is-saved"));
      const again = Boolean(document.querySelector("#dictPop .is-saved"));
      await t.lookUpInNotes("ran");
      const base = document.querySelector("#dictPop .dict-word").textContent;
      t.press("#dictPop [data-dict-save]");
      await t.until(() => document.querySelector("#dictPop .is-saved"));
      t.press("#dictPop [data-dict-words]");
      await t.until(() => t.words().length === 2);
      const list = t.words();
      const counts = t.counts();
      await t.signOut();
      await t.signIn();
      await t.sync();
      await t.openBoard();
      const notes = t.shown().map((c) => c.text);
      t.tab("words");
      return { offered, popup, picked, after, again, base, list, counts, notes, back: t.words(), rows: t.cloudCards().filter((c) => c.category === "qn:words").length };
    },
    expect: (o) => [
      [o.offered === true, "the book is on the bar for one word", o.offered],
      [/ephemeral/.test(o.popup || "") && /\/.+\//.test(o.popup || "") && /adjective/i.test(o.popup || ""), "the card has the word, how it is said and what it is", o.popup],
      [o.picked === "true" && /In your Words/.test(o.after || ""), "the meaning pressed is the one saved", { picked: o.picked, after: o.after }],
      [o.again === true, "looked up again it says it is already kept", o.again],
      [o.base === "run", "\"ran\" is saved as run", o.base],
      [JSON.stringify(o.counts) === "[3,2]", "the tabs count 3 notes and 2 words", o.counts],
      [/very short time/.test(o.list?.find((w) => w.word === "ephemeral")?.meaning || ""), "Words has the meaning that was picked", o.list],
      [o.list?.find((w) => w.word === "ephemeral")?.sentence === "The colony ran $5 over its ephemeral joys, he said.", "...the sentence, as it reads", o.list?.map((w) => w.sentence)],
      [o.list?.find((w) => w.word === "run")?.marked === "ran", "...with the word as it was met marked in it", o.list?.map((w) => w.marked)],
      [o.list?.every((w) => w.source === "Biology" && w.state === "Learning"), "...a link to the file, and Learning", o.list],
      [JSON.stringify(o.back) === JSON.stringify(o.list), "all of it is the same after signing out and in", { before: o.list, after: o.back }],
      [o.notes?.length === 3 && !o.notes.some((n) => /ephemeral/.test(n)), "a word is not among the notes", o.notes],
      [o.rows === 2, "each is one row in the cloud", o.rows]
    ]
  },
  {
    name: "words-from: a card, the Markdown editor, and a PDF that broke the word in two",
    pdf: [["Page one."], ["Page two."], ["The colony grew for three days. It showed an ephem-", "eral response to heat, which then abated. Nothing", "else was seen."]],
    seed: () => {
      const seed = quickNotesCloud({ sourceNotes: "# Cells\n\n- A lugubrious tone ran *through* the early papers. It passed." });
      seed.cards.push({ id: "card-1767950000000-src", deck_id: "d-src", user_id: "user-1", position: 0, status: null, category: null, updated_at: iso(MS),
        question: "What is a **mutable** protein? It changes.", answer: "One whose coat varies." });
      return seed;
    },
    run: async (pdf) => {
      const t = window.__t;
      const V = "?v=__BUILD__";
      const { setViewMode } = await import("/src/ui/view-mode.js" + V);
      const save = async () => {
        const read = (s) => document.querySelector("#dictPop " + s)?.textContent || "";
        const seen = { word: read(".dict-word"), sentence: read(".dict-sentence"), mark: read(".dict-sentence mark") };
        t.press("#dictPop [data-dict-save]");
        await t.until(() => document.querySelector("#dictPop .is-saved"));
        t.press("#dictPop [data-dict-close]");
        return seen;
      };
      await t.signIn();
      await t.sync();
      await t.openSource();
      setViewMode("cards");
      await t.wait(200);
      t.select(document.body, "mutable");
      await t.pressBook();
      const card = await save();

      setViewMode("notes");
      document.getElementById("editNotesBtn").click();
      const box = document.getElementById("notesEdit");
      // Live editing is fetched on first use, and sets the caret when it arrives.
      await t.until(() => document.querySelector(".cm-content"), 4000);
      await t.wait(200);
      const at = box.value.indexOf("lugubrious");
      box.focus();
      box.setSelectionRange(at, at + 10);
      box.dispatchEvent(new Event("select", { bubbles: true }));
      await t.pressBook();
      const editor = await save();
      document.getElementById("editNotesBtn").click();

      const [imports, view] = await Promise.all([import("/src/import/pdf.js" + V), import("/src/documents/pdf-view.js" + V)]);
      await imports.importPdfFile(new File([new Uint8Array(pdf)], "Heat.pdf", { type: "application/pdf" }), null);
      const entry = await t.until(() => t.lib.readLocalDeckIndex().find((e) => e.title === "Heat"));
      await t.lib.loadDeckFromLibrary(entry.id);
      (await import("/src/ui/deck-header.js" + V)).closeMyDecksPanel();
      setViewMode("document");
      await view.openDocumentView({ force: true });
      await view.whenDocumentPageReady(1);
      view.scrollToDocumentPage(3, 0, { smooth: false });
      await view.whenDocumentPageReady(3);
      const layer = await t.until(() => { const l = document.querySelector('.pdf-page[data-page-number="3"] .pdf-text-layer'); return l && /eral/.test(l.textContent) && l; }, 8000);
      t.select(layer, "ephem-", "eral");
      await t.pressBook();
      const paper = await save();
      await t.openBoard();
      t.tab("words");
      const sources = Object.fromEntries(t.words().map((w) => [w.word, w.source]));
      // ↪ from each, starting somewhere else every time.
      const { state } = await import("/src/core/state.js" + V);
      view.scrollToDocumentPage(1, 0, { smooth: false });
      const follow = async (word) => {
        await t.openBoard();
        t.tab("words");
        document.querySelector('[data-qn-jump="' + t.words().find((w) => w.word === word).id + '"]').click();
        await t.until(() => document.getElementById("quickNotesBoard").hidden);
        await t.wait(900);
        return { file: state.deckTitle, part: state.viewMode };
      };
      const toCard = { ...(await follow("mutable")), card: state.cards[state.current]?.id };
      const toNotes = await follow("lugubrious");
      const toPdf = await follow("ephemeral");
      const onScreen = await t.until(() => {
        const page = document.querySelector('.pdf-page[data-page-number="3"]')?.getBoundingClientRect();
        const box = document.getElementById("documentView").getBoundingClientRect();
        return page && page.top < box.bottom - 80 && page.bottom > box.top + 80;
      }, 5000);
      return { card, editor, paper, sources, toCard, toNotes, toPdf: { ...toPdf, onScreen: Boolean(onScreen) } };
    },
    expect: (o) => [
      [o.card?.word === "mutable" && o.card.sentence === "What is a mutable protein?", "from a card", o.card],
      [o.editor?.word === "lugubrious" && o.editor.sentence === "A lugubrious tone ran through the early papers.", "from the Markdown editor, without its Markdown", o.editor],
      [o.paper?.word === "ephemeral" && o.paper.mark === "ephemeral" && o.paper.sentence === "It showed an ephemeral response to heat, which then abated.", "from a PDF, with the word and its sentence put back together", o.paper],
      [o.sources?.mutable === "Biology" && o.sources.lugubrious === "Biology" && o.sources.ephemeral === "Heat", "each says which file it came from", o.sources],
      [o.toCard?.file === "Biology" && o.toCard.part === "cards" && o.toCard.card === "card-1767950000000-src", "↪ goes to the card", o.toCard],
      [o.toNotes?.file === "Biology" && o.toNotes.part === "notes", "...to the Notes", o.toNotes],
      [o.toPdf?.file === "Heat" && o.toPdf.part === "document" && o.toPdf.onScreen, "...and to the page of the PDF", o.toPdf]
    ]
  },
  {
    name: "practise: mastered words stop being asked, and every device knows",
    seed: () => quickNotesCloud({ words: ["ephemeral", "lugubrious", "serendipity"] }),
    run: async () => {
      const t = window.__t;
      await t.signIn();
      await t.sync();
      await t.openBoard();
      t.tab("words");
      const before = t.words().map((w) => w.state);
      document.querySelector("[data-qw-practise]").click();
      const sheet = () => document.getElementById("qwPractise");
      const key = (k) => sheet().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
      const hidden = !sheet().querySelector(".qw-answer");
      const count = sheet().querySelector(".qw-count").textContent;
      key("2"); // nothing to answer yet
      const early = sheet().querySelector(".qw-count").textContent;
      key(" ");
      const shown = sheet().querySelector(".qw-answer")?.textContent || "";
      const first = sheet().querySelector(".qw-big").textContent;
      key("2");
      key(" ");
      key("1");
      sheet().querySelector(".qw-answer-btn").click();
      sheet().querySelector('[data-qw-answer="learning"]').click();
      const end = sheet().innerText;
      document.querySelector("#qwPractise [data-qw-again]").click();
      const second = sheet().querySelector(".qw-count").textContent;
      document.querySelector("#qwPractise [data-qw-close]").click();
      const states = Object.fromEntries(t.words().map((w) => [w.word, w.state]));
      document.querySelector('[data-qw-filter="mastered"]').click();
      const filtered = t.words().map((w) => w.word);
      await t.wait(200);
      await t.sync();
      await t.useDevice("B");
      await t.sync();
      const onB = (await t.local()).filter((c) => c.status === "known").map((c) => c.question);
      return { before, hidden, count, early, shown, first, end, second, states, filtered, onB, open: Boolean(document.getElementById("qwPractise")) };
    },
    expect: (o) => [
      [o.before?.every((s) => s === "Learning"), "words start as Learning", o.before],
      [o.hidden && o.count === "1 of 3" && o.early === "1 of 3", "the meaning is hidden until asked for, and no answer counts before it", o],
      [/meaning of/.test(o.shown || ""), "Space shows it", o.shown],
      [/1 mastered, 2 still learning/.test(o.end || ""), "the round ends with a count", o.end],
      [o.second === "1 of 2", "practised again, the mastered word is not asked", o.second],
      [o.states?.[o.first] === "Mastered" && Object.values(o.states).filter((s) => s === "Mastered").length === 1, "the list says which is mastered", o.states],
      [JSON.stringify(o.filtered) === JSON.stringify([o.first]), "and the Mastered filter shows just that one", o.filtered],
      [JSON.stringify(o.onB) === JSON.stringify([o.first]), "the other device has it as mastered", o.onB]
    ]
  },
  {
    name: "words-board: search, look up from the board, delete and Undo, Back",
    seed: () => quickNotesCloud({ words: ["ephemeral", "lugubrious"] }),
    run: async () => {
      const t = window.__t;
      await t.signIn();
      await t.sync();
      await t.openBoard();
      t.tab("words");
      const search = document.getElementById("qnSearch");
      const type = (v) => { search.value = v; search.dispatchEvent(new Event("input", { bubbles: true })); };
      type("lugu");
      const found = t.words().map((w) => w.word);
      type("serendipity");
      search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await t.until(() => document.querySelector("#dictPop [data-dict-save]"));
      t.press("#dictPop [data-dict-save]");
      await t.until(() => document.querySelector("#dictPop .is-saved"));
      // Escape takes the dictionary away and leaves the board.
      document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await t.wait(60);
      const layers = [document.getElementById("dictPop").hidden, document.getElementById("quickNotesBoard").hidden];
      type("");
      const added = t.words().map((w) => w.word);
      document.querySelector('.qw-row [data-qn-delete]').click();
      await t.until(() => t.words().length === 2);
      await t.sync();
      const cloudAfter = t.cloudCards().filter((c) => c.category === "qn:words").length;
      t.toastAction("Undo");
      await t.until(() => t.words().length === 3);
      const undone = t.words().map((w) => w.word);
      document.querySelector('[data-qn-jump]').click();
      const { state } = await import("/src/core/state.js?v=__BUILD__");
      await t.until(() => state.deckTitle === "Biology" && document.getElementById("quickNotesBoard").hidden, 6000);
      const went = state.deckTitle;
      document.getElementById("appBackBtn").click();
      await t.until(() => !document.getElementById("quickNotesBoard").hidden && t.words().length, 6000);
      return { found, layers, added, cloudAfter, undone, went, back: t.words().length, picker: (await (await import("/src/notes/note-links.js?v=__BUILD__")).loadQuickNotePinIndex()).map((p) => p.title) };
    },
    expect: (o) => [
      [JSON.stringify(o.found) === '["lugubrious"]', "the search box searches the words", o.found],
      [o.added?.[0] === "serendipity" && o.added?.length === 3, "one that is not there can be looked up and saved from the box", o.added],
      [JSON.stringify(o.layers) === "[true,false]", "Escape closes the dictionary and not the board", o.layers],
      [o.cloudAfter === 2 && o.undone?.length === 3 && o.undone?.[0] === "serendipity", "a deleted word leaves the cloud, and Undo brings it back in its place", o],
      [o.went === "Biology" && o.back === 3, "its source opens, and Back returns to Words", o],
      [o.picker?.length === 3, "the [[ link picker offers the notes, not the words", o.picker]
    ]
  }
];

// ── Running them ───────────────────────────────────────────────────────────
function serve() {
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

const VENDORED = ["recall-clipper/vendor/marked.min.js", "recall-clipper/vendor/purify.min.js"]
  .map((f) => path.join(ROOT, f)).filter(existsSync).map((f) => readFileSync(f, "utf8"));

// Pages of lines, as a PDF: enough of one for a text layer.
function pdfOf(pages) {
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
function pdfjsInPage() {
  const { main, worker } = pdfjsSources();
  return `${main}\n;window.pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([${JSON.stringify(worker)}], { type: "text/javascript" }));`;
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
    page.on("pageerror", (e) => errors.push(e.message));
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
  // A few at a time: they share nothing but the file server.
  const queue = CASES.filter((kase) => !ONLY || kase.name.includes(ONLY));
  const printed = new Map();
  await Promise.all([0, 1, 2].map(async () => {
    while (queue.length) {
      const kase = queue.shift();
      printed.set(kase.name, await runCase(kase));
    }
  }));
  for (const kase of CASES) if (printed.has(kase.name)) console.log(printed.get(kase.name).join("\n"));
} finally {
  server.proc.kill();
}
console.log(failures ? `\n${failures} quick-note problem(s).` : "\nQuick notes verified: they survive sign-out, sync and a second device.");
console.log(`CHECK: ${checks} checks · ${failures} failed`);
process.exit(failures ? 1 : 0);
