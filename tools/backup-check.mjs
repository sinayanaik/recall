// Is the thing you pressed Backup for actually in the file?
//
//   node tools/backup-check.mjs
//
// Nothing asked. Thirty-seven checks in tools/check.mjs and not one of them drove
// a backup through to a restore, so every feature the app grew after the archive
// was written — papers, highlights, the notes written on highlights, folders,
// quick notes, reading positions — reached it late, partially, or not at all,
// and the way you found out was needing the backup. That is the failure this
// file exists for, and the COVERAGE cases below are the half that keeps it
// fixed: a new key in a deck's meta bag, or a new IndexedDB store, fails here
// until someone says out loud whether a backup carries it.
//
// ── Why plain Node ──────────────────────────────────────────────────────────
//
// tools/sync-parity.mjs holds the only backup coverage there was, and it needs
// Chrome AND `git archive pre-modular`, a tag not every clone carries — so on
// most machines it exits 0 having verified nothing. A check that can skip is a
// check that catches nothing, which is exactly how this area got where it is.
//
// So: no browser, no network, no baseline. The one thing that genuinely was not
// available is a zip library — JSZip is a CDN script (src/core/lib-loader.js),
// not a vendored one. It is not stubbed here. src/backup/zip-lite.js is the
// app's own stored-zip reader and writer, shipped for the case where that CDN
// fetch fails, and `backupZipFactory` hands it out whenever JSZip is absent —
// which, in Node, it genuinely is. So this drives the real backup and the real
// restore over the real fallback, and case 0 asserts the two implementations
// are interchangeable by checking that src/backup/*.js never reaches for a
// member of JSZip that zip-lite does not have.

// ── One thing to know before adding a case ─────────────────────────────────
//
// Section B and C are a SEQUENCE. They share one restored library and each case
// damages it a little further — half the highlights gone, then a tombstoned one,
// then the bookmark — because that is what a partial loss actually looks like
// and building a fresh device for each would test a device nobody has. A case
// inserted into the middle of that run must not call resetWorld(); the sections
// that begin with one (D onwards) are where an independent case belongs.

import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const stage = mkdtempSync(path.join(tmpdir(), "recall-backup-"));

function destamp(dir) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) destamp(full);
    else if (entry.endsWith(".js")) {
      const text = readFileSync(full, "utf8");
      const clean = text.replaceAll("?v=__BUILD__", "");
      if (clean !== text) writeFileSync(full, clean);
    }
  }
}

// Several cases below deliberately provoke a failure the app is supposed to
// survive — a damaged archive, a deck the store refuses — and the app correctly
// warns about each one. Those warnings are the code working, not a problem, but
// they go to stderr, where they bury this file's own report and leave
// tools/check.mjs quoting a stack frame as the summary. So they are collected
// and counted rather than printed; `--verbose` prints them, and the count is
// always reported so nothing is silently swallowed.
const VERBOSE = process.argv.includes("--verbose");
const appWarnings = [];
const realWarn = console.warn;
const realError = console.error;
console.warn = (...args) => { appWarnings.push(args.map(String).join(" ")); if (VERBOSE) realWarn(...args); };
console.error = (...args) => { appWarnings.push(args.map(String).join(" ")); if (VERBOSE) realError(...args); };

const results = [];
let failures = 0;
async function must(name, fn) {
  let detail;
  try {
    detail = await fn();
  } catch (error) {
    detail = `threw: ${error?.message || error}`;
  }
  const ok = detail === true;
  results.push([ok, name, ok ? "" : String(detail)]);
  if (!ok) failures += 1;
}

// Every .js under src/, as text. The coverage cases are static scans and this is
// what they scan.
function allSources(dir = path.join(ROOT, "src"), out = []) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) allSources(full, out);
    else if (entry.endsWith(".js")) out.push([path.relative(ROOT, full), readFileSync(full, "utf8")]);
  }
  return out;
}

// One realistic value per key the coverage table claims the archive carries.
// The round-trip case below generates one deck per key from this, so a key
// added to the table with no fixture fails rather than passing vacuously.
const META_FIXTURES = {
  pdf: { name: "paper.pdf", pages: 3, sha256: "", path: "u1/pdfs/paper--a1/paper.pdf" },
  // The deck's OTHER document — blank paper this app generated, in a slot of its
  // own so a deck can carry a paper to read and a notebook to write in at the
  // same time (src/documents/doc-slot.js). Same shape as `pdf` above plus the
  // two facts only generated paper has: how many pages, and what is ruled on it.
  notebook: { name: "handwritten-notes.pdf", pages: 2, paper: "grid", notebook: true, sha256: "", path: "u1/pdfs/notes--a1/notebook.pdf" },
  // Two records, one per document, so a round trip that dropped either slot's
  // marks fails here rather than passing on the half it kept.
  pdfHighlights: [
    { id: "hn-h1", page: 1, quads: [[1, 2, 3, 4]], color: "yellow", at: 1_800_000_000_000 },
    { id: "hn-h2", page: 1, quads: [[5, 6, 7, 8]], color: "yellow", kind: "ink", doc: "notebook", ink: { v: 1, s: "1:20:ink:A" }, at: 1_800_000_000_000 },
    // Everything the annotation tools grew on 2026-11-04/05 rides in this same
    // array (src/documents/pdf-shapes.js, pdf-highlights.js). One record per
    // kind, each with the fields that are written ONLY when set — a style, a
    // hex, a rotation, a border, a typewriter fit — so a round trip that
    // normalised any of them away fails on the record it broke.
    { id: "hn-u1", page: 2, quads: [[1, 2, 3, 4]], color: "x3366ff", style: "underline", hex: "#3366ff", anchor: null, focus: null, at: 1_800_000_000_000 },
    { id: "hn-s1", page: 1, kind: "shape", color: "red", text: "", quads: [{ page: 1, rect: [10, 10, 90, 60] }], qv: 2, anchor: null, focus: null,
      shape: { type: "rect", p: [[10, 10], [90, 60]], stroke: "#e53935", width: 2, opacity: 1, dash: "dashed", fill: "#fffbe6", fillOpacity: 0.4, heads: ["none", "none"], text: "", fit: false, font: { size: 14, bold: false, align: "left", color: null }, rot: 30 },
      at: 1_800_000_000_000 },
    { id: "hn-s2", page: 1, kind: "shape", doc: "notebook", color: "black", text: "**Typed** on the page", quads: [{ page: 1, rect: [100, 100, 260, 130] }], qv: 2, anchor: null, focus: null,
      shape: { type: "text", p: [[100, 100], [260, 130]], stroke: "#000000", width: 0.3, opacity: 1, dash: "solid", fill: null, fillOpacity: 0.25, heads: ["none", "none"], text: "**Typed** on the page", fit: true, font: { size: 18, bold: true, align: "center", color: "#1e88e5" }, border: true, rot: 90 },
      at: 1_800_000_000_000 },
    { id: "hn-s3", page: 2, kind: "shape", color: "yellow", text: "Look here", quads: [{ page: 2, rect: [20, 20, 200, 120] }], qv: 2, anchor: null, focus: null,
      shape: { type: "callout", p: [[20, 20], [200, 80], [60, 120]], stroke: "#000000", width: 1, opacity: 1, dash: "solid", fill: "#fffbe6", fillOpacity: 1, heads: ["none", "filled"], text: "Look here", fit: false, font: { size: 12, bold: false, align: "left", color: null } },
      at: 1_800_000_000_000 },
    { id: "hn-s4", page: 3, kind: "shape", color: "yellow", text: "A sticky note", quads: [{ page: 3, rect: [300, 300, 324, 324] }], qv: 2, anchor: null, focus: null,
      shape: { type: "sticky", p: [[300, 300]], stroke: "#e0b400", width: 1, opacity: 1, dash: "solid", fill: null, fillOpacity: 0.25, heads: ["none", "none"], text: "A sticky note", fit: false, font: { size: 12, bold: false, align: "left", color: null } },
      at: 1_800_000_000_000 }
  ],
  deletedHighlightIds: { "hn-hz": "2027-01-01T00:00:00.000Z" },
  pdfToc: [{ title: "Intro", page: 1 }],
  // A deck with more than one PDF on its doc slot (src/documents/pdf-multi.js)
  // — one entry per fixture below, so a round trip that dropped the second
  // paper, its tombstone, its own reading position or its own contents cache
  // fails on the fixture it broke rather than passing on the one it kept.
  pdfs: [
    { id: "primary", name: "paper.pdf", size: 12345, pages: 3, sha256: "", path: "u1/pdfs/paper--a1/paper.pdf", importedAt: "2027-01-01T00:00:00.000Z", at: 1_800_000_000_000 },
    { id: "pdf-b2", name: "supplement.pdf", size: 6789, pages: 2, sha256: "", path: "u1/pdfs/supplement--a2/supplement.pdf", label: "Supplement", importedAt: "2027-01-01T00:00:00.000Z", at: 1_800_000_000_000 }
  ],
  deletedPdfIds: { "pdf-bz": "2027-01-01T00:00:00.000Z" },
  pdfReadingPositions: { "pdf-b2": { offset: 4, pdfPage: 4, ratio: 0.5, text: "over there", at: 1_800_000_000_000 } },
  pdfTocByPdfId: { "pdf-b2": { v: 1, pages: 2, entries: [{ t: "Appendix", p: 1, d: 0 }] } },
  pdfUserToc: { primary: { at: 1_800_000_000_000, pages: 3, entries: [{ id: "bm-1", t: "Key result", p: 2, r: 0.4, d: 1, b: 1 }] } },
  bookmark: { offset: 10, text: "here", at: 1_800_000_000_000 },
  readingPosition: { offset: 20, text: "there", at: 1_800_000_000_000 },
  readingLog: {
    v: 1, resetAt: {}, devices: { "dev-a": "Phone" },
    parts: { notes: { chapters: { "the roads#1": { title: "The Roads", index: 1, units: 3000, dev: { "dev-a": { ms: 600000, tpMs: 120000, units: 2000, tpUnits: 400, first: 1_800_000_000_000, last: 1_800_000_600_000, done: 1_800_000_600_000 } } } } } }
  },
  readingLogFrom: ["deck-before-it-was-deleted"],
  linkIds: ["lnk-one"],
  quickNoteCategories: [{ id: "q1", name: "Ideas", color: "#ff0" }],
  noteAnchors: { x: { offset: 3 } },
  quickNotesDeleted: { "card-1768035600000-gone": "2026-01-10T09:00:00.000Z" },
  pdfBlocks: [
    { id: "bk-b1", page: 2, x: 40, y: 700, w: 240, h: 90, z: 0, kind: "text", md: "**why** it matters", at: 1_800_000_000_000 },
    { id: "bk-b2", page: 1, x: 60, y: 500, w: 200, h: 150, z: 1, kind: "image", src: "https://example.invalid/board.png", alt: "the whiteboard", doc: "notebook", at: 1_800_000_000_000 }
  ],
  deletedBlockIds: { "bk-bz": "2027-01-01T00:00:00.000Z" },
  notesMap: { v: 1, off: { heat: [24, -12] }, fold: ["work"] },
  readingPositionPdf: { offset: 7, pdfPage: 2, ratio: 0.4, text: "in the paper", at: 1_800_000_000_000 },
  readingPositionNotebook: { offset: 1, pdfPage: 1, ratio: 0.1, at: 1_800_000_000_000 },
  pdfActiveId: "pdf-b2",
  pdfOrder: { ids: ["pdf-b2", "primary"], at: 1_800_000_000_000 },
  importedFrom: { origin: "cloud-elsewhere", packageId: "pkg-fixture", importedAt: "2027-01-01T00:00:00.000Z" },
  // The legacy notebook keys, which are carried precisely so that an archive
  // taken before the migration still restores something the migration can
  // convert. A fixture in the shape the old build actually wrote.
  pages: [{ id: "hp-p1", order: 0, w: 794, h: 1123, paper: "grid", ink: ["1|8|60,700,16|A"], at: 1_800_000_000_000 }],
  textBoxes: [{ id: "hb-b1", page: "hp-p1", x: 40, y: 60, w: 240, h: 90, z: 0, md: "older note", at: 1_800_000_000_000 }],
  deletedPageIds: { "hp-pz": "2027-01-01T00:00:00.000Z" },
  deletedTextBoxIds: { "hb-bz": "2027-01-01T00:00:00.000Z" }
};

try {
  cpSync(path.join(ROOT, "src"), path.join(stage, "src"), { recursive: true });
  destamp(path.join(stage, "src"));

  // ── The smallest possible browser ────────────────────────────────────────
  //
  // Same approach and the same warning as tools/document-sync-check.mjs: the
  // modules under test touch very little of this, their IMPORTS touch a lot of
  // it, and a stub that is genuinely load-bearing would make this a check of its
  // own scaffolding. So the DOM here answers everything and asserts nothing —
  // the assertions below are all about bytes in an archive and rows in a store.
  //
  // The one stub that MATTERS is `document.head.appendChild`, which fails the
  // script load immediately. That is not a convenience: it is the check running
  // in the state a user is in when the CDN is blocked, which is the state the
  // zip fallback exists for.
  // A DOM element, real enough to be written to and read back. It has to be a
  // plain object rather than a catch-all proxy for one specific reason: the
  // script-loading path assigns `script.onerror` and the appendChild below calls
  // it, so a proxy that swallowed the assignment would hang the load forever
  // instead of failing it.
  const makeElement = (tag = "div") => {
    const element = {
      tagName: String(tag).toUpperCase(),
      textContent: "", innerHTML: "", value: "", className: "", id: "", href: "", download: "",
      hidden: false, disabled: false, checked: false, src: "", async: false,
      onload: null, onerror: null,
      style: {}, dataset: {}, children: [], files: [],
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      setAttribute() {}, removeAttribute() {}, getAttribute: () => null,
      appendChild: (child) => child, append() {}, prepend() {}, insertBefore: (child) => child,
      remove() {}, click() {}, focus() {}, blur() {}, scrollTo() {}, insertAdjacentHTML() {},
      addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true,
      querySelector: () => makeElement(), querySelectorAll: () => [], closest: () => null,
      getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 })
    };
    return element;
  };
  globalThis.document = {
    // Every query answers with an element. src/core/dom.js runs a hundred of
    // these at module scope and the whole app reads `el.something.textContent`
    // without checking — answering null would make this a check of how the app
    // behaves in a browser that does not exist.
    querySelector: () => makeElement(),
    querySelectorAll: () => [],
    getElementById: () => makeElement(),
    createElement: (tag) => makeElement(tag),
    createTextNode: () => makeElement("#text"),
    createDocumentFragment: () => makeElement(),
    addEventListener() {}, removeEventListener() {},
    documentElement: makeElement("html"),
    body: makeElement("body"),
    // The one stub that is load-bearing, and deliberately so: a script appended
    // here fails immediately, which is precisely the state a blocked CDN puts a
    // user in — and the state src/backup/zip-lite.js exists for.
    head: { appendChild: (script) => { script.onerror?.(); return script; } }
  };
  const store = new Map();
  globalThis.localStorage = new Proxy({
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
    key: (index) => [...store.keys()][index] ?? null,
    get length() { return store.size; }
  }, {
    // Object.keys(localStorage) is how deck-store enumerates its fallback rows.
    ownKeys: (target) => [...Object.keys(target), ...store.keys()],
    getOwnPropertyDescriptor: (target, key) => (store.has(key)
      ? { value: store.get(key), enumerable: true, configurable: true }
      : Object.getOwnPropertyDescriptor(target, key)),
    get: (target, key) => (typeof key === "string" && store.has(key) && !(key in target) ? store.get(key) : target[key])
  });

  // ── IndexedDB, enough of it ──────────────────────────────────────────────
  //
  // Three real stores ride on this — deck snapshots, the PDFs, and the image
  // outbox — and the whole point of the papers half of this check is that they
  // are keyed by a local id the restore has to get right. Faking that away
  // would fake away the bug.
  const databases = new Map();
  const settle = (request, run) => {
    queueMicrotask(() => {
      try {
        request.result = run();
        request.onsuccess?.({ target: request });
      } catch (error) {
        request.error = error;
        request.onerror?.({ target: request });
      }
    });
    return request;
  };
  globalThis.indexedDB = {
    open(name) {
      const request = { onupgradeneeded: null, onsuccess: null, onerror: null, result: null, error: null };
      queueMicrotask(() => {
        const fresh = !databases.has(name);
        if (fresh) databases.set(name, new Map());
        const stores = databases.get(name);
        const db = {
          objectStoreNames: { contains: (store) => stores.has(store) },
          createObjectStore: (store, { keyPath }) => {
            stores.set(store, { keyPath, rows: new Map() });
            return {};
          },
          transaction(store) {
            const tx = { oncomplete: null, onerror: null, onabort: null };
            const table = stores.get(store);
            queueMicrotask(() => tx.oncomplete?.());
            tx.objectStore = () => ({
              put: (row) => settle({}, () => { table.rows.set(String(row[table.keyPath]), row); return undefined; }),
              get: (key) => settle({}, () => table.rows.get(String(key))),
              delete: (key) => settle({}, () => { table.rows.delete(String(key)); return undefined; }),
              getAll: () => settle({}, () => [...table.rows.values()]),
              count: () => settle({}, () => table.rows.size),
              clear: () => settle({}, () => { table.rows.clear(); return undefined; }),
              openCursor: () => {
                const rows = [...table.rows.values()];
                const request = { onsuccess: null, onerror: null, result: null };
                let at = 0;
                const step = () => queueMicrotask(() => {
                  request.result = at < rows.length
                    ? { value: rows[at++], continue: step }
                    : null;
                  request.onsuccess?.({ target: request });
                });
                step();
                return request;
              }
            });
            return tx;
          },
          close() {}
        };
        request.result = db;
        if (fresh) request.onupgradeneeded?.({ target: request });
        request.onsuccess?.({ target: request });
      });
      return request;
    }
  };

  globalThis.window = globalThis;
  globalThis.addEventListener = () => {};
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  globalThis.BroadcastChannel = class { postMessage() {} close() {} addEventListener() {} };
  // Node 22 defines navigator as a getter-only global, so it is redefined
  // rather than assigned. `onLine: false` is deliberate — see fetch below.
  Object.defineProperty(globalThis, "navigator", {
    value: { onLine: false, storage: { estimate: async () => ({ usage: 0, quota: 0 }) } },
    configurable: true, writable: true
  });
  // No image reaches the network here, and a check that quietly did would be a
  // check with a different result on a train.
  globalThis.fetch = async () => { throw new Error("offline"); };
  globalThis.JSZip = undefined;

  // downloadBlob's first act is URL.createObjectURL, so this is where the
  // finished archive is caught — no click, no anchor, no filesystem.
  let lastDownload = null;
  globalThis.URL.createObjectURL = (blob) => { lastDownload = blob; return "blob:archive"; };
  globalThis.URL.revokeObjectURL = () => {};

  const load = (rel) => import(path.join(stage, rel));

  const archiveFormat = await load("src/backup/archive-format.js");
  const zipLite = await load("src/backup/zip-lite.js");
  const backup = await load("src/backup/backup.js");
  const restore = await load("src/backup/restore.js");
  const documents = await load("src/backup/documents.js");
  const libraryState = await load("src/backup/library-state.js");
  const history = await load("src/backup/history.js");
  const deckStore = await load("src/storage/deck-store.js");
  const pdfStore = await load("src/documents/pdf-store.js");
  const folders = await load("src/library/folders.js");
  const localLibrary = await load("src/library/local-library.js");
  const readingPosition = await load("src/notes/reading-position.js");
  const keys = await load("src/storage/keys.js");
  const shareImport = await load("src/backup/share-import.js");
  const outbox = await load("src/images/outbox.js");
  const jobConsole = await load("src/backup/job-console.js");

  const sources = allSources();

  // ── A library to back up ────────────────────────────────────────────────

  const T0 = 1_800_000_000_000;
  const iso = (ms) => new Date(ms).toISOString();
  const pdfBytes = (seed) => new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, seed, seed ^ 0xff, 0, 255]);

  // A fresh device, without reopening anything.
  //
  // The stores cache their open database in a module-level `let`, and an ES
  // module binding cannot be reassigned from outside — so the tables are emptied
  // IN PLACE rather than dropped and rebuilt. Same Maps, no rows: the cached
  // handle stays valid and sees an empty store, which is what a cleared profile
  // looks like from inside the app.
  function resetWorld() {
    store.clear();
    for (const tables of databases.values()) {
      for (const table of tables.values()) table.rows.clear();
    }
    deckStore.deckSnapshotCache.clear();
    deckStore.pendingDeckWrites.clear();
    lastDownload = null;
  }

  // `notebook` is the deck's OTHER document — blank paper this app generated,
  // filed under the same deck with a suffixed key (src/documents/doc-slot.js), so
  // a deck can carry a paper to read and a notebook to write in at once.
  async function seedDeck({ localId, deckId = null, title, category = "", notes = "", meta = {}, cards = [], updatedAt = T0, pdf = null, notebook = null }) {
    const snapshot = {
      app: "recall", version: 1, exportedAt: iso(updatedAt),
      deckTitle: title, deckCategory: category, notes,
      deckId, current: 0, localDeckId: localId, meta,
      cards: cards.map((card, i) => ({ id: card.id || `c${i}`, question: card.question, answer: card.answer || "", status: card.status || null, category: null }))
    };
    deckStore.writeDeckSnapshot(localId, snapshot);
    await deckStore.deckWriteSettled(localId);
    const index = localLibrary.readLocalDeckIndex();
    localLibrary.writeLocalDeckIndex([...index, {
      id: localId, title, category: category || "Uncategorized",
      cardCount: cards.length, hasNotes: Boolean(notes.trim()),
      updatedAt: iso(updatedAt), createdAt: iso(updatedAt), deckId, lastSyncedAt: null, accessedAt: null
    }]);
    if (pdf) await pdfStore.putDocument({ deckLocalId: localId, blob: new Blob([pdf], { type: "application/pdf" }), sha256: meta.pdf?.sha256 || "", name: meta.pdf?.name || "paper.pdf", at: updatedAt });
    if (notebook) await pdfStore.putDocument({ deckLocalId: `${localId}#notebook`, blob: new Blob([notebook], { type: "application/pdf" }), sha256: meta.notebook?.sha256 || "", name: meta.notebook?.name || "handwritten-notes.pdf", at: updatedAt });
    return snapshot;
  }

  async function takeBackup(options = {}) {
    lastDownload = null;
    const ok = await backup.runLibraryBackup({ includeImages: true, includeDocuments: true, progress: null, ...options });
    if (!ok) throw new Error("runLibraryBackup returned false");
    if (!lastDownload) throw new Error("no archive was produced");
    return new Uint8Array(await lastDownload.arrayBuffer());
  }

  function archiveFile(bytes, name = "recall-backup.zip") {
    // Everything readBackupArchive asks of the value it is handed.
    return { name, type: "application/zip", size: bytes.length, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
  }

  async function openArchive(bytes) {
    return zipLite.LiteZip.loadAsync(bytes);
  }

  async function readEntry(bytes, name) {
    const zip = await openArchive(bytes);
    const key = archiveFormat.findArchiveFile(Object.keys(zip.files), name);
    return key ? zip.files[key].async("string") : null;
  }

  // Rebuild an archive with some entries dropped or damaged, so verification has
  // something real to catch. Written through the same zip-lite the app writes
  // with, so what is produced is a genuine zip and not a fixture shaped to pass.
  async function rewriteArchive(bytes, transform) {
    const zip = await openArchive(bytes);
    const out = new zipLite.LiteZip();
    for (const name of Object.keys(zip.files)) {
      if (zip.files[name].dir) continue;
      const replacement = await transform(name, zip.files[name]);
      if (replacement === null) continue;
      out.file(name, replacement === undefined ? await zip.files[name].async("uint8array") : replacement);
    }
    return out.generateAsync({ type: "uint8array" });
  }

  async function restoreArchive(bytes, { confirm = true } = {}) {
    const archive = await restore.readBackupArchive(archiveFile(bytes));
    const assetPlan = await restore.planBackupAssetAdoption(archive.decks, archive.assets);
    restore.applyBackupAssetRewrites(archive.decks, assetPlan.rewrites);
    const report = await restore.planRestore(archive.decks);
    report.assetPlan = assetPlan;
    report.zip = archive.zip;
    report.manifest = archive.manifest;
    report.verification = archive.verification;
    report.documentIndex = archive.documentIndex;
    report.libraryState = archive.libraryState;
    if (confirm) await restore.applyRestore(report, { autoBackup: false });
    return report;
  }

  // ── 0. The zip surface is contained ─────────────────────────────────────
  //
  // Everything below drives the real backup and restore over src/backup/zip-lite.js,
  // because JSZip is not available in Node. That is only a fair test of the
  // JSZip path if the two are interchangeable — so: every member the backup code
  // reaches for on a zip must be one zip-lite implements. Reach for
  // `generateInternalStream` or `zip.folder()` and this goes red, which is the
  // signal to teach zip-lite about it rather than to quietly stop testing the
  // round trip.
  // `size` is zip-lite's own: the uncompressed length from the archive's index,
  // read without the member. Only verifyWrittenPackage uses it, and only ever
  // on an archive zip-lite itself just wrote.
  const ZIP_SURFACE = new Set(["file", "files", "async", "dir", "loadAsync", "generateAsync", "name", "size"]);
  await must("the backup uses no zip member the fallback lacks", () => {
    const used = new Set();
    for (let [rel, text] of sources) {
      if (!rel.startsWith("src/backup/") || rel.endsWith("zip-lite.js")) continue;
      // Module specifiers are not member accesses: `"../export/zip.js"` is a path.
      text = text.replace(/^import[^;]*;$/gm, "");
      for (const match of text.matchAll(/\b(?:zip|Zip|JSZip)\.([A-Za-z_$][\w$]*)/g)) used.add(match[1]);
      for (const match of text.matchAll(/zip\.files\[[^\]]+\]\??\.([A-Za-z_$][\w$]*)/g)) used.add(match[1]);
    }
    const extra = [...used].filter((member) => !ZIP_SURFACE.has(member));
    return extra.length === 0 || `src/backup/* uses zip members zip-lite does not implement: ${extra.join(", ")}`;
  });

  // ── A. Round trip: the archive is the library ───────────────────────────

  resetWorld();
  const paperMeta = {
    pdf: { name: "mitosis.pdf", pages: 14, sha256: "", path: "u1/pdfs/mitosis--k3/paper.pdf" },
    // Real `hn-` ids: the fenced block that holds the notes written ON these
    // highlights keys its entries by them, and an id the parser does not accept
    // would make the notes-merge case below pass by never running.
    pdfHighlights: Array.from({ length: 6 }, (_, i) => ({ id: `hn-h${i}`, page: i + 1, quads: [[i, i, i + 1, i + 1]], color: "yellow", at: T0 + i, noteAt: T0 + i })),
    pdfToc: [{ title: "Introduction", page: 1 }],
    bookmark: { offset: 120, text: "spindle", at: T0 + 5000 },
    linkIds: ["lnk-a"],
    noteAnchors: { c0: { offset: 4 } },
    readingPosition: { offset: 240, text: "anaphase", at: T0 + 6000 },
    // ...and a notebook beside the paper. This is the shape that used to be
    // impossible — one deck, one document slot, so a reader marking up a preprint
    // was told "this deck already has a PDF" and got no pages of their own. The
    // fixture carries both so every case below is asked of a deck with two
    // documents, which is where a pack, a restore or a re-key that only ever
    // considered one of them gives itself away.
    notebook: { name: "handwritten-notes.pdf", pages: 2, paper: "grid", notebook: true, sha256: "", path: "" }
  };
  await seedDeck({
    localId: "ld_paper", deckId: "cloud-paper", title: "Mitosis", category: "Science/Cell Biology",
    notes: "Reading notes.\n\n<!--recall:highlight-notes-->\n<!--hn:hn-h0 page 1-->\nthe spindle forms here\n<!--hn:hn-h3 page 4-->\ncheck this figure\n<!--/recall:highlight-notes-->\n",
    meta: paperMeta, cards: [{ id: "c0", question: "What is anaphase?", answer: "Separation" }],
    updatedAt: T0, pdf: pdfBytes(7), notebook: pdfBytes(11)
  });
  await seedDeck({ localId: "ld_prose", deckId: null, title: "Reading list", category: "", notes: "# Books\n\n- one\n", cards: [], updatedAt: T0 });
  await seedDeck({ localId: "ld_deep", deckId: "cloud-deep", title: "Derivatives", category: "Math/Calculus/Rules", notes: "chain rule", cards: [{ id: "d0", question: "d/dx x^2", answer: "2x" }], updatedAt: T0 });
  folders.addKnownFolder("Papers/Unread");
  readingPosition.writeStoredReadingPosition(JSON.stringify(["cloud-paper", "ld_paper", null]), { offset: 900, text: "telophase", at: T0 + 9000 });
  // ...and one per DOCUMENT SLOT, which is the shape a position has taken since
  // a deck grew two documents. A fourth element on the same JSON array rather
  // than a suffixed string, precisely so that splitDeckKey can still parse it:
  // it drops what it cannot parse, silently, so a pipe-joined key would have
  // stopped being backed up and nobody would have found out until a restore.
  readingPosition.writeStoredReadingPosition(JSON.stringify(["cloud-paper", "ld_paper", null, "doc"]), { offset: 3, pdfPage: 3, ratio: 0.25, at: T0 + 9100 });
  readingPosition.writeStoredReadingPosition(JSON.stringify(["cloud-paper", "ld_paper", null, "notebook"]), { offset: 2, pdfPage: 2, ratio: 0.5, at: T0 + 9200 });

  const archiveBytes = await takeBackup();

  await must("the archive holds one file per deck, in its own folder path", async () => {
    const zip = await openArchive(archiveBytes);
    const names = Object.keys(zip.files);
    const wanted = ["decks/Science/Cell Biology/", "decks/Math/Calculus/Rules/"];
    const missing = wanted.filter((prefix) => !names.some((name) => name.startsWith(prefix) && name.endsWith(".json")));
    return missing.length === 0 || `no deck file under ${missing.join(", ")} — got ${names.filter((n) => n.startsWith("decks/")).join(", ")}`;
  });

  await must("the manifest declares the archive it was written beside", async () => {
    const manifest = JSON.parse(await readEntry(archiveBytes, "manifest.json"));
    if (manifest.schema !== archiveFormat.BACKUP_SCHEMA) return `schema is ${manifest.schema}`;
    if (manifest.version !== archiveFormat.BACKUP_VERSION) return `version is ${manifest.version}`;
    if (manifest.deckCount !== 3) return `deckCount is ${manifest.deckCount}`;
    // Two: the deck's paper and the notebook beside it. The manifest counts
    // DOCUMENTS, not decks with documents, which is the distinction a deck that
    // carries both is here to hold the check to.
    if (manifest.documentCount !== 2) return `documentCount is ${manifest.documentCount}`;
    if (!Array.isArray(manifest.contents) || !manifest.contents.length) return "no contents inventory";
    if (!manifest.decks.some((deck) => deck.localId === "ld_paper")) return "the manifest does not record the source local ids";
    return true;
  });

  await must("both of a deck's documents are in the archive, not just their names", async () => {
    const zip = await openArchive(archiveBytes);
    const pdfs = Object.keys(zip.files).filter((name) => name.startsWith("documents/") && name.endsWith(".pdf"));
    if (pdfs.length !== 2) return `expected the paper AND the notebook, found ${pdfs.length}`;
    const paperPath = pdfs.find((name) => !name.includes("notebook--"));
    const notebookPath = pdfs.find((name) => name.includes("notebook--"));
    if (!paperPath || !notebookPath) return `the two documents are not distinguishable by path: ${pdfs.join(", ")}`;
    const packedPaper = await zip.files[paperPath].async("uint8array");
    if (String(packedPaper) !== String(pdfBytes(7))) return "the packed PDF is not the file that was imported";
    const packedNotebook = await zip.files[notebookPath].async("uint8array");
    return String(packedNotebook) === String(pdfBytes(11)) || "the packed notebook is not the paper this app generated";
  });

  await must("the document index binds each paper to its deck file", async () => {
    const index = JSON.parse(await readEntry(archiveBytes, "documents/index.json"));
    const entry = index.documents[0];
    if (!entry) return "no document entry";
    if (!entry.deckFile?.startsWith("decks/Science/Cell Biology/")) return `deckFile is ${entry.deckFile}`;
    if (entry.deckLocalId !== "ld_paper") return `deckLocalId is ${entry.deckLocalId}`;
    return Boolean(entry.sha256) || "the archive does not record the packed file's own hash";
  });

  // Both entries name the deck; only the slot tells them apart. A restore that
  // ignored it would put a notebook's pages back as the deck's document.
  await must("...and says which of the deck's two documents each one is", async () => {
    const index = JSON.parse(await readEntry(archiveBytes, "documents/index.json"));
    const forDeck = index.documents.filter((entry) => entry.deckLocalId === "ld_paper");
    if (forDeck.length !== 2) return `expected two documents for the deck, found ${forDeck.length}`;
    const slots = forDeck.map((entry) => entry.slot).sort();
    return String(slots) === String(["doc", "notebook"]) || `slots are ${JSON.stringify(slots)}`;
  });

  await must("an empty folder and a reading position ride along", async () => {
    const library = JSON.parse(await readEntry(archiveBytes, "library.json"));
    if (!library.folders.known.includes("Papers/Unread")) return `known folders are ${JSON.stringify(library.folders.known)}`;
    const position = library.readingPositions.find((entry) => entry.localDeckId === "ld_paper");
    return Boolean(position && position.anchor.offset === 900) || "the reading position was not carried";
  });

  // ── B. Restoring onto an empty device ───────────────────────────────────

  resetWorld();
  await restoreArchive(archiveBytes);

  await must("every deck comes back, in its own folder", () => {
    const index = localLibrary.readLocalDeckIndex();
    if (index.length !== 3) return `${index.length} decks restored`;
    const paper = index.find((deck) => deck.title === "Mitosis");
    return paper?.category === "Science/Cell Biology" || `the paper landed in ${paper?.category}`;
  });

  await must("...and the paper's own bytes come back with it", async () => {
    const paper = localLibrary.readLocalDeckIndex().find((deck) => deck.title === "Mitosis");
    const row = await pdfStore.readDocument(paper.id);
    if (!row?.blob) return "the restored paper has no document on this device";
    const bytes = new Uint8Array(await row.blob.arrayBuffer());
    return String(bytes) === String(pdfBytes(7)) || "the restored document is not the file that was backed up";
  });

  // The notebook is filed under the same deck with a suffixed key, so a restore
  // that re-keys onto this device's new local id has to re-key BOTH. Getting it
  // wrong is silent: the deck comes back, the paper comes back, and the pages
  // somebody wrote on are unreachable under an id no deck has any more.
  await must("...and so do the handwritten pages beside it", async () => {
    const paper = localLibrary.readLocalDeckIndex().find((deck) => deck.title === "Mitosis");
    const row = await pdfStore.readDocument(`${paper.id}#notebook`);
    if (!row?.blob) return "the restored deck's notebook has no paper on this device";
    const bytes = new Uint8Array(await row.blob.arrayBuffer());
    return String(bytes) === String(pdfBytes(11)) || "the restored notebook is not the paper that was backed up";
  });

  await must("...and its highlights and their notes with it", async () => {
    const paper = localLibrary.readLocalDeckIndex().find((deck) => deck.title === "Mitosis");
    const snapshot = await deckStore.readDeckSnapshot(paper.id);
    if ((snapshot.meta?.pdfHighlights || []).length !== 6) return `${(snapshot.meta?.pdfHighlights || []).length} highlights restored`;
    return /the spindle forms here/.test(snapshot.notes) || "the notes written on the highlights did not come back";
  });

  await must("the empty folder comes back too", () =>
    folders.readKnownFolders().includes("Papers/Unread")
    || `known folders are ${JSON.stringify(folders.readKnownFolders())}`);

  await must("the reading position comes back, re-keyed to the restored deck", () => {
    const paper = localLibrary.readLocalDeckIndex().find((deck) => deck.title === "Mitosis");
    const key = libraryState.buildDeckKey({ deckId: "cloud-paper", localDeckId: paper.id, folderKey: null });
    const stored = readingPosition.readStoredReadingPosition(key);
    return stored?.offset === 900 || `no position under ${key} — stored keys are ${JSON.stringify(Object.keys(readingPosition.readAllReadingPositions()))}`;
  });

  await must("...and so does each document slot's own position", () => {
    const paper = localLibrary.readLocalDeckIndex().find((deck) => deck.title === "Mitosis");
    const doc = readingPosition.readStoredReadingPosition(
      libraryState.buildDeckKey({ deckId: "cloud-paper", localDeckId: paper.id, folderKey: null, slot: "doc" }));
    const notebook = readingPosition.readStoredReadingPosition(
      libraryState.buildDeckKey({ deckId: "cloud-paper", localDeckId: paper.id, folderKey: null, slot: "notebook" }));
    // The two must come back DIFFERENT: one shared number for both documents is
    // the fault the slot exists to fix, so a restore that collapsed them would
    // pass a check that only asked whether something came back.
    return (doc?.pdfPage === 3 && notebook?.pdfPage === 2)
      || `doc=${JSON.stringify(doc)} notebook=${JSON.stringify(notebook)}`;
  });

  await must("...while a three-element key from an older archive still restores", () => {
    const paper = localLibrary.readLocalDeckIndex().find((deck) => deck.title === "Mitosis");
    const key = libraryState.buildDeckKey({ deckId: "cloud-paper", localDeckId: paper.id, folderKey: null });
    // buildDeckKey must append nothing when there is no slot, or every key
    // already on a device stops matching what wrote it.
    return key === JSON.stringify(["cloud-paper", paper.id, null])
      || `built ${key}`;
  });

  await must("restoring the same archive twice changes nothing the second time", async () => {
    const report = await restoreArchive(archiveBytes, { confirm: false });
    const changed = report.decks.filter((entry) => entry.status !== "unchanged");
    return changed.length === 0
      || `${changed.length} deck(s) would change again: ${changed.map((entry) => `${entry.title}=${entry.status}`).join(", ")}`;
  });

  // ── C. A partial loss is repairable ─────────────────────────────────────

  await must("a backup restores highlights this device has lost half of", async () => {
    const paper = localLibrary.readLocalDeckIndex().find((deck) => deck.title === "Mitosis");
    const snapshot = await deckStore.readDeckSnapshot(paper.id);
    snapshot.meta.pdfHighlights = snapshot.meta.pdfHighlights.slice(0, 2);
    deckStore.writeDeckSnapshot(paper.id, snapshot);
    await deckStore.deckWriteSettled(paper.id);

    const report = await restoreArchive(archiveBytes, { confirm: false });
    const entry = report.decks.find((row) => row.title === "Mitosis");
    if (entry.status !== "conflict") return `the preview called it ${entry.status}, so it would have restored nothing`;
    if (entry.counts.highlightsRestored !== 4) return `the preview promises ${entry.counts.highlightsRestored} highlights back, not 4`;
    await restore.applyRestore(report, { autoBackup: false });
    const after = await deckStore.readDeckSnapshot(paper.id);
    return (after.meta.pdfHighlights || []).length === 6
      || `${(after.meta.pdfHighlights || []).length} highlights after the restore`;
  });

  await must("...but never resurrects one the reader deleted on purpose", async () => {
    const paper = localLibrary.readLocalDeckIndex().find((deck) => deck.title === "Mitosis");
    const snapshot = await deckStore.readDeckSnapshot(paper.id);
    snapshot.meta.pdfHighlights = snapshot.meta.pdfHighlights.filter((record) => record.id !== "hn-h4");
    snapshot.meta.deletedHighlightIds = { "hn-h4": iso(T0 + 500000) };
    deckStore.writeDeckSnapshot(paper.id, snapshot);
    await deckStore.deckWriteSettled(paper.id);

    await restoreArchive(archiveBytes);
    const after = await deckStore.readDeckSnapshot(paper.id);
    return !(after.meta.pdfHighlights || []).some((record) => record.id === "hn-h4")
      || "a deleted highlight came back from the backup";
  });

  await must("a bookmark lost locally comes back", async () => {
    const paper = localLibrary.readLocalDeckIndex().find((deck) => deck.title === "Mitosis");
    const snapshot = await deckStore.readDeckSnapshot(paper.id);
    delete snapshot.meta.bookmark;
    deckStore.writeDeckSnapshot(paper.id, snapshot);
    await deckStore.deckWriteSettled(paper.id);
    await restoreArchive(archiveBytes);
    const after = await deckStore.readDeckSnapshot(paper.id);
    return after.meta.bookmark?.offset === 120 || "the bookmark did not come back";
  });

  await must("...and a newer local bookmark is not overwritten by an older one", async () => {
    const paper = localLibrary.readLocalDeckIndex().find((deck) => deck.title === "Mitosis");
    const snapshot = await deckStore.readDeckSnapshot(paper.id);
    snapshot.meta.bookmark = { offset: 4242, text: "later", at: T0 + 9_000_000 };
    deckStore.writeDeckSnapshot(paper.id, snapshot);
    await deckStore.deckWriteSettled(paper.id);
    await restoreArchive(archiveBytes);
    const after = await deckStore.readDeckSnapshot(paper.id);
    return after.meta.bookmark?.offset === 4242 || `the restore replaced a newer bookmark with the archive's (${after.meta.bookmark?.offset})`;
  });

  await must("...and an OLDER local bookmark gives way to the archive's newer one", async () => {
    // The discriminating case for the whole meta merge. `{ ...backup, ...local }`
    // — what this used to be — keeps the local value here too, which looks
    // conservative and is not: the bookmark carries its own `at` precisely so
    // the LATER one wins, and a device restoring a backup taken after its own
    // copy went stale would keep the stale one forever.
    const paper = localLibrary.readLocalDeckIndex().find((deck) => deck.title === "Mitosis");
    const snapshot = await deckStore.readDeckSnapshot(paper.id);
    snapshot.meta.bookmark = { offset: 1, text: "stale", at: T0 - 100000 };
    deckStore.writeDeckSnapshot(paper.id, snapshot);
    await deckStore.deckWriteSettled(paper.id);
    await restoreArchive(archiveBytes);
    const after = await deckStore.readDeckSnapshot(paper.id);
    return after.meta.bookmark?.offset === 120
      || `the restore kept a bookmark older than the archive's (offset ${after.meta.bookmark?.offset})`;
  });

  await must("note-link ids are unioned, not replaced", async () => {
    // Every device mints its own, so each side holds a piece of the truth and a
    // union is the only answer that does not break a [[link]] written elsewhere.
    const paper = localLibrary.readLocalDeckIndex().find((deck) => deck.title === "Mitosis");
    const snapshot = await deckStore.readDeckSnapshot(paper.id);
    snapshot.meta.linkIds = ["lnk-local"];
    deckStore.writeDeckSnapshot(paper.id, snapshot);
    await deckStore.deckWriteSettled(paper.id);
    await restoreArchive(archiveBytes);
    const after = await deckStore.readDeckSnapshot(paper.id);
    const ids = after.meta.linkIds || [];
    return (ids.includes("lnk-a") && ids.includes("lnk-local"))
      || `linkIds after the restore are ${JSON.stringify(ids)} — one side's ids were dropped`;
  });

  await must("a highlight's note comes back even when the local body wins", async () => {
    // The other half of a partial loss, and the one that is invisible in a
    // highlight count: the words written ON a highlight live in a fenced block
    // at the end of the deck's notes. Treating that body as one last-write-wins
    // string restored the records and left every note gone.
    const paper = localLibrary.readLocalDeckIndex().find((deck) => deck.title === "Mitosis");
    const snapshot = await deckStore.readDeckSnapshot(paper.id);
    snapshot.notes = "Reading notes, rewritten locally and therefore newer.\n";
    snapshot.meta.pdfHighlights = snapshot.meta.pdfHighlights.slice(0, 1);
    deckStore.writeDeckSnapshot(paper.id, snapshot);
    await deckStore.deckWriteSettled(paper.id);
    const index = localLibrary.readLocalDeckIndex();
    localLibrary.writeLocalDeckIndex(index.map((row) => (row.id === paper.id ? { ...row, updatedAt: iso(T0 + 10_000_000) } : row)));

    await restoreArchive(archiveBytes);
    const after = await deckStore.readDeckSnapshot(paper.id);
    if (!/rewritten locally/.test(after.notes)) return "the restore replaced a newer local note body";
    return /the spindle forms here/.test(after.notes)
      || "the highlight notes did not survive a restore where the local body won";
  });

  await must("a local-only card is never dropped by a restore", async () => {
    const paper = localLibrary.readLocalDeckIndex().find((deck) => deck.title === "Mitosis");
    const snapshot = await deckStore.readDeckSnapshot(paper.id);
    snapshot.cards.push({ id: "local-only", question: "Written after the backup", answer: "", status: null, category: null });
    deckStore.writeDeckSnapshot(paper.id, snapshot);
    await deckStore.deckWriteSettled(paper.id);
    await restoreArchive(archiveBytes);
    const after = await deckStore.readDeckSnapshot(paper.id);
    return after.cards.some((card) => card.id === "local-only") || "the restore deleted a card only this device had";
  });

  // ── D. The papers, on the device that already has them ──────────────────

  await must("a same-device restore re-keys the bytes it already has", async () => {
    resetWorld();
    // The library index is gone; the document store is not. This is the shape of
    // "I cleared site data on the wrong tab" and of every restore into a profile
    // that still holds its files — and it used to leave the paper unreadable,
    // because the store is keyed by a local id the restore replaces.
    await pdfStore.putDocument({ deckLocalId: "ld_paper", blob: new Blob([pdfBytes(7)], { type: "application/pdf" }), sha256: "", name: "mitosis.pdf", at: T0 });
    const report = await restoreArchive(archiveBytes, { confirm: false });
    await restore.applyRestore(report, { autoBackup: false });
    const paper = localLibrary.readLocalDeckIndex().find((deck) => deck.title === "Mitosis");
    const row = await pdfStore.readDocument(paper.id);
    return Boolean(row?.blob) || "the restored deck's paper is not reachable under its new local id";
  });

  await must("an UNCHANGED deck still gets its paper back", async () => {
    resetWorld();
    await restoreArchive(archiveBytes);
    const paper = localLibrary.readLocalDeckIndex().find((deck) => deck.title === "Mitosis");
    // The decks are intact and the documents are not — a cleared document store,
    // a device that ran out of space and dropped the big rows, an offloaded
    // paper. Every deck previews as "unchanged", and a restore that only looked
    // at the decks it was writing left every one of those papers behind.
    await pdfStore.deleteLocalDocument(paper.id);
    const report = await restoreArchive(archiveBytes, { confirm: false });
    if (report.decks.every((entry) => entry.status !== "unchanged")) return "no deck previewed as unchanged, so nothing was under test";
    await restore.applyRestore(report, { autoBackup: false });
    const row = await pdfStore.readDocument(paper.id);
    return Boolean(row?.blob) || "an unchanged deck's paper was not restored";
  });

  await must("a paper whose hash disagrees with its deck is refused, not stored", async () => {
    resetWorld();
    // The archive says one file; the deck's own record says another. The
    // highlights are coordinates into the deck's file, so storing this one puts
    // every one of them on the wrong page.
    const tampered = await rewriteArchive(archiveBytes, async (name, entry) => {
      if (name === "documents/index.json") {
        const index = JSON.parse(await entry.async("string"));
        index.documents[0].sha256 = "0".repeat(64);
        index.documents[0].metaSha256 = "f".repeat(64);
        return `${JSON.stringify(index, null, 2)}\n`;
      }
      return undefined;
    });
    const report = await restoreArchive(tampered, { confirm: false });
    await restore.applyRestore(report, { autoBackup: false });
    const paper = localLibrary.readLocalDeckIndex().find((deck) => deck.title === "Mitosis");
    const row = await pdfStore.readDocument(paper.id);
    return !row?.blob || "a PDF that does not match the deck's own record was stored anyway";
  });

  await must("a damaged PDF is caught when it is stored, not trusted", async () => {
    resetWorld();
    // The archive's index records the hash of the file it packed. Truncate the
    // file and leave the index alone: nothing up front reads a paper's bytes
    // (that would mean decompressing a library of them in front of a preview),
    // so this has to be caught at the one moment the bytes are in hand.
    const damaged = await rewriteArchive(archiveBytes, async (name, entry) => (
      name.startsWith("documents/") && name.endsWith(".pdf")
        ? (await entry.async("uint8array")).slice(0, 4)
        : undefined
    ));
    const report = await restoreArchive(damaged, { confirm: false });
    await restore.applyRestore(report, { autoBackup: false });
    const paper = localLibrary.readLocalDeckIndex().find((deck) => deck.title === "Mitosis");
    const row = await pdfStore.readDocument(paper.id);
    return !row?.blob || "a truncated PDF was stored as though it were the paper";
  });

  // ── E. The archive is checked against its own index ─────────────────────

  await must("an intact archive verifies", async () => {
    const zip = await openArchive(archiveBytes);
    const manifest = JSON.parse(await readEntry(archiveBytes, "manifest.json"));
    const result = archiveFormat.verifyBackupArchive(Object.keys(zip.files), manifest);
    return (result.checked && result.ok) || `verification said ${JSON.stringify(result.notes)}`;
  });

  await must("a deck file missing from the archive is reported, not ignored", async () => {
    const damaged = await rewriteArchive(archiveBytes, (name) => (/^decks\/Math\//.test(name) ? null : undefined));
    const archive = await restore.readBackupArchive(archiveFile(damaged));
    if (!archive.verification?.checked) return "the archive was not checked at all";
    if (archive.verification.ok) return "a missing deck file passed verification";
    return archive.verification.missingFiles.length === 1
      || `missingFiles is ${JSON.stringify(archive.verification.missingFiles)}`;
  });

  await must("a truncated file is reported even though it is present", async () => {
    const damaged = await rewriteArchive(archiveBytes, async (name, entry) => (
      /^decks\/Science\//.test(name) ? (await entry.async("string")).slice(0, 40) : undefined
    ));
    const archive = await restore.readBackupArchive(archiveFile(damaged));
    return (archive.verification && !archive.verification.ok && archive.verification.mismatched.length > 0)
      || "a truncated deck file passed verification";
  });

  await must("...and the readable decks are still restorable", async () => {
    resetWorld();
    const damaged = await rewriteArchive(archiveBytes, (name) => (/^decks\/Math\//.test(name) ? null : undefined));
    await restoreArchive(damaged);
    const index = localLibrary.readLocalDeckIndex();
    return index.length === 2 || `${index.length} decks restored from a damaged archive`;
  });

  await must("a v2 archive's folders still come back, from the manifest", async () => {
    resetWorld();
    // No library.json — the shape of every archive written before this change.
    // The manifest has listed the folders since the format existed and nothing
    // ever read it, so an empty folder was lost by design.
    const v2ish = await rewriteArchive(archiveBytes, (name) => (name === "library.json" ? null : undefined));
    await restoreArchive(v2ish);
    return folders.readKnownFolders().includes("Papers/Unread")
      || `known folders after a v2-shaped restore are ${JSON.stringify(folders.readKnownFolders())}`;
  });

  await must("an archive with no manifest is read, and says it was not checked", async () => {
    const v2ish = await rewriteArchive(archiveBytes, (name) => (name === "manifest.json" ? null : undefined));
    const archive = await restore.readBackupArchive(archiveFile(v2ish));
    if (archive.verification) return "an archive with no index claimed to have been checked";
    return archive.decks.length === 3 || `${archive.decks.length} decks read from a v2-shaped archive`;
  });

  // ── F. Hand-made and legacy archives ────────────────────────────────────

  await must("a hand-made zip's folders become the decks' folders", async () => {
    resetWorld();
    const zip = new zipLite.LiteZip();
    zip.file("Chemistry/Bonding.json", JSON.stringify({
      deckTitle: "Bonding", cards: [{ id: "b0", question: "Ionic?", answer: "Transfer" }]
    }));
    const bytes = await zip.generateAsync({ type: "uint8array" });
    await restoreArchive(bytes);
    const deck = localLibrary.readLocalDeckIndex().find((row) => row.title === "Bonding");
    return deck?.category === "Chemistry" || `it landed in ${deck?.category}`;
  });

  await must("the archive's own index files are never mistaken for decks", async () => {
    resetWorld();
    // No decks/ root, so the unstructured fallback fires — and library.json and
    // documents/index.json are sitting right there, both perfectly good JSON.
    const zip = new zipLite.LiteZip();
    zip.file("Loose.json", JSON.stringify({ deckTitle: "Loose", cards: [{ id: "l0", question: "Q", answer: "A" }] }));
    zip.file("library.json", JSON.stringify({ schema: "recall-backup-library", version: 1, folders: { known: [] }, readingPositions: [], bookmarkPrompts: [] }));
    zip.file("documents/index.json", JSON.stringify({ schema: "recall-backup-documents", version: 1, documents: [], missing: [] }));
    const bytes = await zip.generateAsync({ type: "uint8array" });
    const archive = await restore.readBackupArchive(archiveFile(bytes));
    return archive.decks.length === 1 || `${archive.decks.length} decks found — the index files were read as decks`;
  });

  await must("two untitled decks sharing a title do not collide", () => {
    const a = { title: "Notes", category: "", notes: "first", meta: {}, cards: [{ id: "a", question: "one" }], deckId: null };
    const b = { title: "Notes", category: "", notes: "second", meta: {}, cards: [{ id: "b", question: "two" }], deckId: null };
    return restore.deterministicRestoreLocalId(a) !== restore.deterministicRestoreLocalId(b)
      || "both decks resolve to the same local id, so one overwrites the other";
  });

  // ── G. A restore reports only what landed ───────────────────────────────

  await must("a restore awaits its writes before it reports", () => {
    const text = readFileSync(path.join(ROOT, "src/backup/restore.js"), "utf8");
    const body = text.match(/export async function applyRestore[\s\S]*?\n}\n/)?.[0] || "";
    if (/report\.decks\.forEach/.test(body)) return "applyRestore still writes its decks from a synchronous forEach";
    return /await deckWriteSettled\(/.test(body)
      || "applyRestore does not wait for a deck write to commit before counting it";
  });

  await must("a deck the store refuses is reported as failed, not as restored", async () => {
    resetWorld();
    // A store that rejects one deck's write, the way a full disk does: after the
    // call returned, in the background. That is precisely what the old
    // synchronous forEach could not see — it counted the deck and printed
    // "Restore complete" over a write that never happened.
    const table = databases.get("recall-decks")?.get("snapshots");
    if (!table) return "the deck store was never opened, so nothing was under test";
    const realSet = table.rows.set.bind(table.rows);
    let refusedId = "";
    table.rows.set = (key, row) => {
      if (!refusedId && String(key).startsWith("ld_restore")) {
        refusedId = String(key);
        throw new Error("QuotaExceededError");
      }
      return realSet(key, row);
    };
    const report = await restoreArchive(archiveBytes, { confirm: false });
    try {
      await restore.applyRestore(report, { autoBackup: false });
    } finally {
      table.rows.set = realSet;
    }
    const index = localLibrary.readLocalDeckIndex();
    if (!refusedId) return "no write was refused, so nothing was under test";
    if (index.length !== 2) return `${index.length} decks in the index — a refused write was recorded as a restored deck`;
    return true;
  });

  // ── H. Coverage — the half that keeps this fixed ────────────────────────

  await must("every deck-meta key is named in the coverage table", () => {
    // Three scanners unioned, because a key reaches the bag three ways: written
    // straight onto it, spread into a fresh literal, or named by the merge that
    // by construction has to know all of them.
    const found = new Set();
    for (const [rel, text] of sources) {
      if (rel === "src/backup/archive-format.js") continue; // the table itself
      for (const match of text.matchAll(/\.meta\??\.([A-Za-z_$][\w$]*)/g)) found.add(match[1]);
      if (rel === "src/storage/deck-snapshot.js" || rel === "src/sync/document-sync.js" || rel === "src/backup/backup.js") {
        for (const match of text.matchAll(/\b(?:metaBag|merged|next)\.([A-Za-z_$][\w$]*)\s*=/g)) found.add(match[1]);
      }
    }
    // `meta` is also the name the library index goes by in several places; those
    // are records, not the deck's bag, and their fields are not meta keys.
    const INDEX_FIELDS = new Set(["id", "title", "category", "cardCount", "hasNotes", "updatedAt", "createdAt", "lastSyncedAt", "accessedAt", "deckId", "icon", "label", "percent", "className", "textContent", "appendChild", "append"]);
    const known = new Set([
      ...Object.keys(archiveFormat.BACKED_UP_META_KEYS),
      ...Object.keys(archiveFormat.NOT_BACKED_UP_META_KEYS)
    ]);
    const unnamed = [...found].filter((key) => !known.has(key) && !INDEX_FIELDS.has(key));
    return unnamed.length === 0
      || `deck meta key(s) the backup has never been told about: ${unnamed.join(", ")}. `
        + "Add each to BACKED_UP_META_KEYS or NOT_BACKED_UP_META_KEYS in src/backup/archive-format.js, with the reason.";
  });

  await must("...and every key the table claims is carried survives a round trip", async () => {
    const missed = [];
    for (const key of Object.keys(archiveFormat.BACKED_UP_META_KEYS)) {
      resetWorld();
      const value = META_FIXTURES[key];
      if (value === undefined) { missed.push(`${key} (no fixture)`); continue; }
      await seedDeck({ localId: "ld_one", deckId: "cloud-one", title: "One", notes: "body", meta: { [key]: value }, cards: [{ id: "x", question: "q" }], updatedAt: T0 });
      const bytes = await takeBackup();
      resetWorld();
      await restoreArchive(bytes);
      const deck = localLibrary.readLocalDeckIndex()[0];
      const snapshot = deck ? await deckStore.readDeckSnapshot(deck.id) : null;
      if (JSON.stringify(snapshot?.meta?.[key]) !== JSON.stringify(value)) {
        missed.push(`${key} (got ${JSON.stringify(snapshot?.meta?.[key])})`);
      }
    }
    return missed.length === 0 || `meta key(s) the table promises but the archive loses: ${missed.join(", ")}`;
  });

  await must("every IndexedDB database is named in the coverage table", () => {
    const found = new Set();
    for (const [, text] of sources) {
      for (const match of text.matchAll(/indexedDB\.open\(\s*([A-Za-z_$][\w$]*)/g)) {
        const name = match[1];
        // The call sites pass a constant; resolve it to its literal.
        for (const [, source] of sources) {
          const declared = source.match(new RegExp(`export const ${name} = "([^"]+)"`));
          if (declared) found.add(declared[1]);
        }
      }
      for (const match of text.matchAll(/indexedDB\.open\(\s*"([^"]+)"/g)) found.add(match[1]);
    }
    const known = new Set([
      ...Object.keys(archiveFormat.BACKED_UP_STORES),
      ...Object.keys(archiveFormat.NOT_BACKED_UP_STORES)
    ]);
    const unnamed = [...found].filter((name) => !known.has(name));
    if (!found.size) return "the scan found no IndexedDB databases at all, which means it has stopped working";
    return unnamed.length === 0
      || `IndexedDB database(s) the backup has never been told about: ${unnamed.join(", ")}. `
        + "Add each to BACKED_UP_STORES or NOT_BACKED_UP_STORES in src/backup/archive-format.js, with the reason.";
  });

  await must("the archive never carries a credential", async () => {
    resetWorld();
    localStorage.setItem(keys.SUPABASE_CONFIG_STORAGE_KEY ?? "flashcards_supabase_config", JSON.stringify({ url: "https://example.supabase.co", anonKey: "SECRET-ANON-KEY" }));
    localStorage.setItem("sb-example-auth-token", "SECRET-SESSION-TOKEN");
    await seedDeck({ localId: "ld_one", title: "One", notes: "body", cards: [{ id: "x", question: "q" }], updatedAt: T0 });
    const bytes = await takeBackup();
    const zip = await openArchive(bytes);
    for (const name of Object.keys(zip.files)) {
      if (zip.files[name].dir) continue;
      const text = await zip.files[name].async("string");
      if (/SECRET-ANON-KEY|SECRET-SESSION-TOKEN|supabase_config|auth-token/.test(text)) {
        return `${name} contains a credential — a backup is a file people mail to themselves`;
      }
    }
    return true;
  });

  // ── I. A backup can be taken with no zip library ────────────────────────

  await must("the backup does not need the CDN", () => {
    // Everything above ran with JSZip absent and document.head.appendChild
    // failing the script load, which is the state a blocked CDN puts a user in.
    // The archive exists, so the fallback carried it — this case names that
    // rather than leaving it as an accident of the harness.
    return archiveBytes.length > 0 || "no archive was produced without JSZip";
  });

  await must("...and the archive it writes is a real zip", () => {
    const magic = String.fromCharCode(archiveBytes[0], archiveBytes[1], archiveBytes[2], archiveBytes[3]);
    return magic === "PK" || `the archive does not start with a local file header (${JSON.stringify(magic)})`;
  });

  // ── J. The record and the reminder ──────────────────────────────────────

  await must("a finished backup is recorded", () => {
    const record = history.readLastBackup();
    return Boolean(record?.at && record.decks) || `the last-backup record is ${JSON.stringify(record)}`;
  });

  await must("a safety backup does not move the reminder", () => {
    store.clear();
    history.recordBackup({ decks: 3, name: "manual.zip", kind: "manual" });
    const manualAt = history.readLastBackup().at;
    history.recordBackup({ decks: 3, name: "before-restore.zip", kind: "safety" });
    return history.readLastBackup().at === manualAt
      || "restoring something told the user they had backed up";
  });

  await must("the reminder waits for a change, not just for time", () => {
    const old = { at: iso(T0), decks: 3 };
    const quiet = history.backupNudgeDue({ record: old, changedAt: T0 - 1000, deckCount: 3, now: T0 + 40 * 86400000 });
    const busy = history.backupNudgeDue({ record: old, changedAt: T0 + 86400000, deckCount: 3, now: T0 + 40 * 86400000 });
    if (quiet) return "a library nobody has touched is nagged about";
    if (!busy) return "a library that changed weeks ago is not mentioned at all";
    return history.backupNudgeDue({ record: null, changedAt: T0, deckCount: 3, now: T0 })
      || "a library that has never been backed up is not mentioned";
  });

  // ── K. The package is what it says it is ────────────────────────────────

  const USER_KEY = "flashcards_last_user_id";
  const tokenBlob = (seed) => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, seed, seed, seed, 1, 2, 3])], { type: "image/png" });

  await must("a deck written in real prose (em-dashes, umlauts, emoji, math) verifies clean", async () => {
    resetWorld();
    await seedDeck({
      localId: "ld_prose", deckId: "cloud-prose", title: "Größenordnung — “quotes” ✓",
      notes: "Zellbiologie ünd Größe — 𝛼 + β ≈ γ 🧬\n\n$\\int_0^1 x\\,dx$ “fin”",
      cards: [{ id: "p0", question: "Was ist Größe?", answer: "Ausmaß — ✓" }], updatedAt: T0
    });
    const bytes = await takeBackup();
    const archive = await restore.readBackupArchive(archiveFile(bytes, "library.recall"));
    if (!archive.verification?.checked) return "the package was not checked at all";
    if (!archive.verification.ok) return `a perfectly good package reported: ${archive.verification.notes.join(" ")} ${JSON.stringify(archive.verification.mismatched)}`;
    if (!archive.verification.hashedFiles) return "no file was checked by hash";
    return true;
  });

  await must("every file in the manifest carries its real byte size and a sha256", async () => {
    const bytes = await takeBackup();
    const manifest = JSON.parse(await readEntry(bytes, "manifest.json"));
    if (manifest.version !== 4) return `version is ${manifest.version}`;
    if (manifest.kind !== "library") return `kind is ${manifest.kind}`;
    const zip = await openArchive(bytes);
    for (const entry of manifest.contents) {
      if (!entry.sha256) return `${entry.file} has no sha256`;
      const real = (await zip.files[entry.file].async("uint8array")).length;
      if (real !== entry.bytes) return `${entry.file} declares ${entry.bytes} bytes and holds ${real}`;
    }
    return true;
  });

  await must("a file with the right size and the wrong bytes is caught by its hash", async () => {
    const bytes = await takeBackup();
    const damaged = await rewriteArchive(bytes, async (name, entry) => {
      if (!name.startsWith("decks/")) return undefined;
      const text = await entry.async("string");
      // Same length, different bytes: only a hash can tell.
      return text.replace("Was ist", "Wax ist");
    });
    const archive = await restore.readBackupArchive(archiveFile(damaged, "library.recall"));
    return (archive.verification && !archive.verification.ok && archive.verification.mismatched.some((m) => m.reason === "hash"))
      || `a tampered deck file passed: ${JSON.stringify(archive.verification?.mismatched)}`;
  });

  await must("a flipped byte inside a stored member is caught by its CRC", async () => {
    resetWorld();
    await seedDeck({ localId: "ld_crc", deckId: "cloud-crc", title: "Paper", meta: { pdf: { name: "p.pdf", pages: 1, sha256: "" } }, cards: [{ id: "c", question: "q" }], pdf: pdfBytes(42), updatedAt: T0 });
    const bytes = new Uint8Array(await takeBackup());
    const needle = pdfBytes(42);
    let at = -1;
    for (let i = 0; i < bytes.length - needle.length; i += 1) {
      if (needle.every((b, k) => bytes[i + k] === b)) { at = i; break; }
    }
    if (at < 0) return "the paper's bytes are not in the archive as stored bytes";
    bytes[at + 9] ^= 0x55;
    const zip = await openArchive(bytes);
    const name = Object.keys(zip.files).find((n) => n.endsWith("p.pdf"));
    try {
      await zip.files[name].async("uint8array");
      return "a damaged member read back without complaint";
    } catch (error) {
      return /checksum|damaged/i.test(error.message) || `failed for the wrong reason: ${error.message}`;
    }
  });

  await must("a package re-zipped inside a folder still restores its images and papers", async () => {
    resetWorld();
    await outbox.putOutboxImage({ token: "tokA", blob: tokenBlob(1), folder: null, savedAt: iso(T0) });
    await seedDeck({
      localId: "ld_nest", deckId: "cloud-nest", title: "Nested",
      notes: "Figure: ![](recall-img:tokA)", meta: { pdf: { name: "n.pdf", pages: 1, sha256: "" } },
      cards: [{ id: "n0", question: "q" }], pdf: pdfBytes(5), updatedAt: T0
    });
    const bytes = await takeBackup();
    const zip = await openArchive(bytes);
    const out = new zipLite.LiteZip();
    for (const name of Object.keys(zip.files)) out.file(`My Backup/${name}`, await zip.files[name].async("uint8array"));
    const nested = await out.generateAsync({ type: "uint8array" });
    resetWorld();
    const report = await restoreArchive(nested);
    if (!report.verification?.ok) return `the nested package failed verification: ${report.verification?.notes?.join(" ")}`;
    const deck = localLibrary.readLocalDeckIndex()[0];
    const doc = deck ? await pdfStore.readDocument(deck.id) : null;
    if (!doc?.blob) return "the paper did not come back from a nested package";
    const snapshot = await deckStore.readDeckSnapshot(deck.id);
    const token = /recall-img:([\w-]+)/.exec(snapshot.notes)?.[1];
    if (!token || !(await outbox.getOutboxImage(token))) return `the image did not come back: ${snapshot.notes}`;
    return true;
  });

  await must("a restore that only brings back highlights can be confirmed", async () => {
    resetWorld();
    const marks = [{ id: "hn-m1", page: 1, quads: [[1, 1, 2, 2]], color: "yellow", at: T0 }];
    await seedDeck({ localId: "ld_mark", deckId: "cloud-mark", title: "Marks", notes: "n", meta: { pdfHighlights: marks }, cards: [{ id: "m", question: "q" }], updatedAt: T0 });
    const bytes = await takeBackup();
    const snapshot = await deckStore.readDeckSnapshot("ld_mark");
    snapshot.meta = {};
    deckStore.writeDeckSnapshot("ld_mark", snapshot);
    await deckStore.deckWriteSettled("ld_mark");
    const report = await restoreArchive(bytes, { confirm: false });
    const made = [];
    const realCreate = globalThis.document.createElement;
    globalThis.document.createElement = (tag) => { const node = realCreate(tag); made.push(node); return node; };
    try {
      restore.showRestorePreview(report);
    } finally {
      globalThis.document.createElement = realCreate;
    }
    const shell = made.find((node) => String(node.className).includes("restore-preview-shell"));
    if (!shell) return "no preview was built";
    return !/data-restore-confirm\s+disabled/.test(shell.innerHTML) || "the confirm button is disabled on a restore that brings back highlights";
  });

  await must("an archive in the older v3 shape (no hashes, no kind) still restores", async () => {
    resetWorld();
    await seedDeck({ localId: "ld_old", deckId: "cloud-old", title: "Old", notes: "old notes", cards: [{ id: "o", question: "q" }], updatedAt: T0 });
    const bytes = await takeBackup();
    const older = await rewriteArchive(bytes, async (name, entry) => {
      if (name !== "manifest.json") return undefined;
      const manifest = JSON.parse(await entry.async("string"));
      manifest.version = 3;
      delete manifest.kind;
      delete manifest.packageId;
      manifest.contents = manifest.contents.map(({ file, bytes: size }) => ({ file, bytes: size }));
      manifest.decks = manifest.decks.map(({ origin, ids, ...rest }) => rest);
      return JSON.stringify(manifest);
    });
    resetWorld();
    await restoreArchive(older);
    const deck = localLibrary.readLocalDeckIndex()[0];
    const snapshot = deck ? await deckStore.readDeckSnapshot(deck.id) : null;
    return snapshot?.notes === "old notes" || `got ${JSON.stringify(snapshot?.notes)}`;
  });

  await must("a plain {decks:[…]} JSON bundle still restores", async () => {
    resetWorld();
    const json = JSON.stringify({ app: "recall", version: 1, decks: [
      { deckTitle: "A", notes: "a", cards: [{ id: "1", question: "q1" }] },
      { deckTitle: "B", notes: "b", cards: [{ id: "2", question: "q2" }] }
    ] });
    const file = { name: "decks.json", type: "application/json", size: json.length, text: async () => json, arrayBuffer: async () => new TextEncoder().encode(json).buffer, slice: () => new Blob([json]) };
    const archive = await restore.readBackupArchive(file);
    const report = await restore.planRestore(archive.decks);
    report.assetPlan = { keep: [], adopt: [], rewrites: new Map(), missing: 0 };
    await restore.applyRestore(report, { autoBackup: false });
    return localLibrary.readLocalDeckIndex().length === 2 || `${localLibrary.readLocalDeckIndex().length} decks`;
  });

  // ── L. Sharing: somebody else's decks, as decks of your own ─────────────

  async function seedShareLibrary() {
    resetWorld();
    localStorage.setItem(USER_KEY, "user-A");
    await outbox.putOutboxImage({ token: "tokFig", blob: tokenBlob(7), folder: null, savedAt: iso(T0) });
    await outbox.putOutboxImage({ token: "tokBlock", blob: tokenBlob(9), folder: null, savedAt: iso(T0) });
    await seedDeck({
      localId: "ld_a1", deckId: "cloud-bio", title: "Biology", category: "Science/Bio",
      notes: "See [[Chemistry|cloud-chem#acids]] and ![](recall-img:tokFig).",
      meta: {
        pdf: { name: "cell.pdf", pages: 2, sha256: "", path: "user-A/pdfs/cell.pdf", s3Key: "recall/primary/xyz.pdf", driveId: "drv1" },
        pdfHighlights: [{ id: "hn-b1", page: 1, quads: [[1, 1, 2, 2]], color: "yellow", at: T0 }, { id: "hn-b2", page: 2, kind: "ink", ink: { v: 1, s: "1:20:ink:A" }, quads: [[0, 0, 1, 1]], at: T0 }],
        pdfBlocks: [{ id: "bk-1", page: 1, x: 1, y: 1, w: 10, h: 10, kind: "image", src: "recall-img:tokBlock", at: T0 }],
        bookmark: { offset: 5, text: "here", at: T0 },
        linkIds: ["ld_a1"]
      },
      cards: [{ id: "bio-1", question: "Cell?", answer: "Unit of life", status: "known" }, { id: "bio-2", question: "DNA?", answer: "[[Chemistry|ld_a2]]" }],
      pdf: pdfBytes(21), updatedAt: T0
    });
    await seedDeck({
      localId: "ld_a2", deckId: "cloud-chem", title: "Chemistry", category: "Science",
      notes: "Back to [[Biology|cloud-bio]]", cards: [{ id: "chem-1", question: "pH?", answer: "acidity" }], updatedAt: T0
    });
  }

  async function makeSharePackage(options = {}) {
    lastDownload = null;
    const ok = await backup.runLibraryBackup({
      packageKind: "share",
      selections: [{ localId: "ld_a1", deckId: "cloud-bio" }, { localId: "ld_a2", deckId: "cloud-chem" }],
      includeImages: true, includeDocuments: true, progress: null, ...options
    });
    if (!ok || !lastDownload) throw new Error("no package was produced");
    return new Uint8Array(await lastDownload.arrayBuffer());
  }

  async function importPackage(bytes, choose = null) {
    const archive = await restore.readRecallPackage(archiveFile(bytes, "shared.recall"));
    const plan = await shareImport.planPackageImport(archive);
    if (choose) choose(plan);
    const result = await shareImport.applyPackageImport(plan, archive, { progress: null });
    return { archive, plan, result };
  }

  await seedShareLibrary();
  const sharedBytes = await makeSharePackage();

  await must("a share carries no account locators and, by default, no progress", async () => {
    const manifest = JSON.parse(await readEntry(sharedBytes, "manifest.json"));
    if (manifest.kind !== "share") return `kind is ${manifest.kind}`;
    if (manifest.includesProgress !== false) return "the manifest claims progress is included";
    const zip = await openArchive(sharedBytes);
    const names = Object.keys(zip.files);
    if (names.some((n) => n.endsWith("library.json") || n.endsWith("settings.json"))) return "a share carries the sender's library state or settings";
    const bioPath = names.find((n) => n.startsWith("decks/") && n.includes("Biology"));
    const deck = JSON.parse(await zip.files[bioPath].async("string"));
    if (deck.meta.pdf.path || deck.meta.pdf.s3Key || deck.meta.pdf.driveId) return `the sender's locators travelled: ${JSON.stringify(deck.meta.pdf)}`;
    if (deck.meta.bookmark) return "the sender's bookmark travelled";
    if (deck.cards.some((card) => card.status)) return "the sender's card statuses travelled";
    if (!deck.meta.pdfHighlights?.length) return "the highlights did not travel";
    if (!names.some((n) => n.startsWith("documents/") && n.endsWith("cell.pdf"))) return "the paper did not travel";
    return true;
  });

  const bobImport = await (async () => {
    resetWorld();
    localStorage.setItem(USER_KEY, "user-B");
    return importPackage(sharedBytes);
  })();

  await must("an imported deck belongs to the recipient: no cloud id, new deck and card ids", async () => {
    if (!bobImport.result.ok) return `the import reported problems: ${bobImport.result.problems.join("; ")}`;
    const index = localLibrary.readLocalDeckIndex();
    if (index.length !== 2) return `${index.length} decks after importing two`;
    for (const entry of index) {
      if (entry.deckId) return `"${entry.title}" kept the sender's cloud id ${entry.deckId}`;
      if (!entry.id.startsWith("ld_imp_")) return `"${entry.title}" has local id ${entry.id}`;
      const snapshot = await deckStore.readDeckSnapshot(entry.id);
      if (snapshot.cards.some((card) => ["bio-1", "bio-2", "chem-1"].includes(card.id))) return `"${entry.title}" kept the sender's card ids`;
      if (snapshot.meta.importedFrom?.origin !== (entry.title === "Biology" ? "cloud-bio" : "cloud-chem")) return `"${entry.title}" does not record where it came from`;
    }
    return true;
  });

  await must("links between the shared decks point at the recipient's copies", async () => {
    const index = localLibrary.readLocalDeckIndex();
    const bio = index.find((entry) => entry.title === "Biology");
    const chem = index.find((entry) => entry.title === "Chemistry");
    const bioSnap = await deckStore.readDeckSnapshot(bio.id);
    const chemSnap = await deckStore.readDeckSnapshot(chem.id);
    if (!bioSnap.notes.includes(`[[Chemistry|${chem.id}#acids]]`)) return `Biology's link was not rewritten: ${bioSnap.notes}`;
    if (!bioSnap.cards.some((card) => card.answer === `[[Chemistry|${chem.id}]]`)) return "a card's link by local id was not rewritten";
    if (!chemSnap.notes.includes(`[[Biology|${bio.id}]]`)) return `Chemistry's link was not rewritten: ${chemSnap.notes}`;
    return true;
  });

  await must("the paper, the highlights, the ink and the pictures come with it", async () => {
    const bio = localLibrary.readLocalDeckIndex().find((entry) => entry.title === "Biology");
    const snapshot = await deckStore.readDeckSnapshot(bio.id);
    const doc = await pdfStore.readDocument(bio.id);
    if (!doc?.blob) return "the paper was not stored under the recipient's deck";
    if (snapshot.meta.pdf.path || snapshot.meta.pdf.s3Key) return "the sender's locators reached the recipient's deck";
    if (snapshot.meta.pdfHighlights?.length !== 2) return `${snapshot.meta.pdfHighlights?.length} marks`;
    const fig = /recall-img:([\w-]+)/.exec(snapshot.notes)?.[1];
    if (!fig || fig === "tokFig" || !(await outbox.getOutboxImage(fig))) return `the figure was not adopted: ${snapshot.notes}`;
    const block = snapshot.meta.pdfBlocks?.[0]?.src || "";
    const blockToken = block.startsWith("recall-img:") ? block.slice("recall-img:".length) : "";
    if (!blockToken || blockToken === "tokBlock" || !(await outbox.getOutboxImage(blockToken))) return `the block's picture was not adopted: ${block}`;
    return true;
  });

  await must("importing the same package again updates, keeps the recipient's progress, and duplicates nothing", async () => {
    const bio = localLibrary.readLocalDeckIndex().find((entry) => entry.title === "Biology");
    const snapshot = await deckStore.readDeckSnapshot(bio.id);
    const ids = snapshot.cards.map((card) => card.id).sort();
    snapshot.cards[0].status = "review";
    deckStore.writeDeckSnapshot(bio.id, snapshot);
    await deckStore.deckWriteSettled(bio.id);
    const again = await importPackage(sharedBytes);
    const planned = again.plan.entries.map((entry) => entry.choice);
    if (planned.some((choice) => choice !== "update")) return `the second import was planned as ${planned.join(", ")}`;
    const index = localLibrary.readLocalDeckIndex();
    if (index.length !== 2) return `${index.length} decks after importing the same two twice`;
    const after = await deckStore.readDeckSnapshot(bio.id);
    const idsAfter = after.cards.map((card) => card.id).sort();
    if (JSON.stringify(ids) !== JSON.stringify(idsAfter)) return `cards changed from ${ids} to ${idsAfter}`;
    if (after.cards.find((card) => card.id === snapshot.cards[0].id)?.status !== "review") return "the recipient's own mark was overwritten";
    return true;
  });

  await must("\"Add as a copy\" makes a second, separate deck", async () => {
    await importPackage(sharedBytes, (plan) => plan.entries.forEach((entry) => { entry.choice = entry.title === "Biology" ? "copy" : "skip"; }));
    const bios = localLibrary.readLocalDeckIndex().filter((entry) => entry.title === "Biology");
    if (bios.length !== 2) return `${bios.length} Biology decks`;
    const [one, two] = await Promise.all(bios.map((entry) => deckStore.readDeckSnapshot(entry.id)));
    const shared = one.cards.filter((card) => two.cards.some((other) => other.id === card.id));
    return shared.length === 0 || "the copy shares card ids with the original";
  });

  await must("two recipients of one package mint different ids", async () => {
    resetWorld();
    localStorage.setItem(USER_KEY, "user-C");
    await importPackage(sharedBytes);
    const carol = localLibrary.readLocalDeckIndex().map((entry) => entry.id).sort();
    resetWorld();
    localStorage.setItem(USER_KEY, "user-B");
    await importPackage(sharedBytes);
    const bob = localLibrary.readLocalDeckIndex().map((entry) => entry.id).sort();
    return carol.every((id) => !bob.includes(id)) || "two accounts would push the same deck ids";
  });

  await must("\"Include my progress\" carries the sender's marks and bookmark", async () => {
    await seedShareLibrary();
    const bytes = await makeSharePackage({ includeProgress: true });
    const zip = await openArchive(bytes);
    const bioPath = Object.keys(zip.files).find((n) => n.startsWith("decks/") && n.includes("Biology"));
    const deck = JSON.parse(await zip.files[bioPath].async("string"));
    if (!deck.cards.some((card) => card.status === "known")) return "the marks did not travel";
    return Boolean(deck.meta.bookmark) || "the bookmark did not travel";
  });

  await must("a shared quick-notes deck is merged into the recipient's own", async () => {
    resetWorld();
    localStorage.setItem(USER_KEY, "user-A");
    await seedDeck({
      localId: "ld_qa", deckId: "quick-notes-user-A", title: "quick_notes",
      meta: { quickNoteCategories: [{ id: "qc_idea", name: "Ideas", color: "#ffcc00" }], noteAnchors: { "qa-1": { offset: 3, text: "x", deckId: "cloud-bio", deckTitle: "Biology" } } },
      cards: [{ id: "qa-1", question: "a pinned thought" }], updatedAt: T0
    });
    lastDownload = null;
    await backup.runLibraryBackup({ packageKind: "share", selections: [{ localId: "ld_qa", deckId: "quick-notes-user-A" }], progress: null });
    const bytes = new Uint8Array(await lastDownload.arrayBuffer());
    resetWorld();
    localStorage.setItem(USER_KEY, "user-B");
    await importPackage(bytes);
    const index = localLibrary.readLocalDeckIndex();
    const quick = index.filter((entry) => String(entry.deckId || "").startsWith("quick-notes-") || entry.title === "quick_notes");
    if (quick.length !== 1) return `${quick.length} quick-notes decks: ${JSON.stringify(index.map((e) => [e.id, e.deckId, e.title]))}`;
    const snapshot = await deckStore.readDeckSnapshot(quick[0].id);
    if (!snapshot.cards.some((card) => card.question === "a pinned thought")) return "the note did not arrive";
    if (!snapshot.meta.quickNoteCategories?.some((cat) => cat.name === "Ideas")) return "the category did not arrive";
    const anchorKey = Object.keys(snapshot.meta.noteAnchors || {})[0];
    if (!anchorKey || anchorKey === "qa-1") return "the anchor was not re-keyed to the new card id";
    return !snapshot.meta.noteAnchors[anchorKey].deckId || "the anchor still names the sender's deck";
  });

  // ── M. The job says what it is doing ────────────────────────────────────

  function progressSink({ cancelAfterImages = 0 } = {}) {
    const events = [];
    let images = 0;
    let cancel = false;
    return {
      events,
      step: (key) => events.push(["step", key]),
      stepDone: (key) => events.push(["done", key]),
      stepSkipped: (key) => events.push(["skip", key]),
      update: () => {},
      count: () => {},
      current: (text) => {
        if (/^Image /.test(text)) {
          images += 1;
          if (cancelAfterImages && images >= cancelAfterImages) cancel = true;
        }
      },
      setStat: () => {},
      log: (text) => events.push(["log", text]),
      warn: (text) => events.push(["warn", text]),
      error: (text) => events.push(["error", text]),
      wait: () => () => {},
      note: () => {},
      finish: (text) => events.push(["finish", text]),
      close: () => events.push(["close"]),
      cancelled: () => cancel,
      onCancel: () => () => {}
    };
  }

  await must("a backup walks every step, in order, and logs every deck and paper", async () => {
    await seedShareLibrary();
    const sink = progressSink();
    lastDownload = null;
    await backup.runLibraryBackup({ includeImages: true, includeDocuments: true, progress: sink });
    const steps = sink.events.filter(([kind]) => kind === "step").map(([, key]) => key);
    const want = ["scan", "decks", "images", "papers", "viewer", "library", "write", "verify", "save"];
    if (JSON.stringify(steps) !== JSON.stringify(want)) return `steps were ${steps.join(" → ")}`;
    const logs = sink.events.filter(([kind]) => kind === "log").map(([, text]) => text);
    if (!logs.some((text) => text.includes("Biology")) || !logs.some((text) => text.includes("Chemistry"))) return "a deck was read without a log line";
    if (!logs.some((text) => /PDF 1\/1 · cell\.pdf/.test(text))) return `the paper was not logged: ${logs.join(" | ")}`;
    if (!logs.some((text) => /^Verified \d+ files/.test(text))) return "the verify step did not report";
    return true;
  });

  await must("the zip writer reports every file as it goes", async () => {
    const zip = new zipLite.LiteZip();
    zip.file("a.json", "{}", { compression: "DEFLATE" });
    zip.file("b.pdf", new Blob([new Uint8Array(3 * 1024 * 1024)]));
    zip.file("c.txt", "c");
    const seen = new Set();
    await zip.generateAsync({ type: "uint8array" }, (meta) => seen.add(meta.currentFile));
    return ["a.json", "b.pdf", "c.txt"].every((name) => seen.has(name)) || `reported ${[...seen].join(", ")}`;
  });

  await must("Cancel during the images stops the backup and saves nothing", async () => {
    await seedShareLibrary();
    const sink = progressSink({ cancelAfterImages: 1 });
    lastDownload = null;
    const ok = await backup.runLibraryBackup({ includeImages: true, includeDocuments: true, progress: sink });
    if (ok) return "a cancelled backup reported success";
    return lastDownload === null || "a cancelled backup still downloaded a file";
  });

  await must("the job console's log keeps every line for Copy log", () => {
    const made = [];
    const realCreate = globalThis.document.createElement;
    globalThis.document.createElement = (tag) => { const node = realCreate(tag); made.push(node); return node; };
    try {
      const job = jobConsole.showJobConsole("t", { steps: [["a", "A"]] });
      for (let i = 0; i < 5; i += 1) job.log(`line ${i}`);
      job.warn("careful");
      const text = job.logText();
      job.close();
      return (text.split("\n").length === 6 && text.includes("WARN: careful")) || text;
    } finally {
      globalThis.document.createElement = realCreate;
    }
  });

  // ── N. Coverage for the new tables ──────────────────────────────────────

  await must("every carried meta key says what a share does with it", () => {
    const carried = Object.keys(archiveFormat.BACKED_UP_META_KEYS);
    const policy = Object.keys(archiveFormat.SHARE_META_POLICY);
    const missing = carried.filter((key) => !policy.includes(key));
    const stray = policy.filter((key) => !carried.includes(key));
    if (missing.length) return `no share policy for: ${missing.join(", ")} — add each to SHARE_META_POLICY in src/backup/archive-format.js`;
    return stray.length === 0 || `share policy for keys the backup does not carry: ${stray.join(", ")}`;
  });

  await must("every localStorage key the app uses is named in the settings tables", () => {
    const consts = {};
    for (const [, text] of sources) {
      for (const match of text.matchAll(/(?:export )?const ([A-Za-z_$][\w$]*) = "([^"]+)"/g)) consts[match[1]] = match[2];
    }
    // Literal values of `const MAP = { a: "x", b: "y" }` entries too, so a key
    // spelled `${MAP[prop]}:${tab}` resolves to the family it belongs to.
    const mapValues = {};
    for (const [, text] of sources) {
      for (const match of text.matchAll(/const ([A-Za-z_$][\w$]*) = \{([^{}]*)\}/g)) {
        const values = [...match[2].matchAll(/:\s*"([^"]+)"/g)].map((m) => m[1]);
        if (values.length) mapValues[match[1]] = values;
      }
    }
    // `localStorage.`, `localStorage?.` and `globalThis.localStorage?.` alike —
    // the export theme was read through the last of those, and a scan that
    // matched only the first never saw it.
    const ACCESS = String.raw`localStorage\??\.(?:getItem|setItem|removeItem)\(\s*`;
    const found = new Set();
    const families = new Set();
    for (const [, text] of sources) {
      for (const match of text.matchAll(new RegExp(`${ACCESS}"([^"]+)"`, "g"))) found.add(match[1]);
      for (const match of text.matchAll(new RegExp(`${ACCESS}([A-Za-z_$][\\w$]*)\\s*[,)]`, "g"))) {
        if (consts[match[1]]) found.add(consts[match[1]]);
      }
      // A key built at run time: `${CONST}…` or `${MAP[x]}…`. What is fixed is
      // its front, up to the first separator after the interpolation — that is
      // the family a table has to name.
      for (const match of text.matchAll(new RegExp(`${ACCESS}\`\\$\\{([A-Za-z_$][\\w$]*)(?:\\[[^\\]]*\\])?\\}([^$\`]*)`, "g"))) {
        const heads = consts[match[1]] ? [consts[match[1]]] : (mapValues[match[1]] || []);
        for (const head of heads) families.add(`${head}${match[2]}`);
      }
    }
    const known = new Set([...Object.keys(archiveFormat.BACKED_UP_SETTINGS_KEYS), ...Object.keys(archiveFormat.NOT_BACKED_UP_SETTINGS_KEYS)]);
    const prefixes = [...Object.keys(archiveFormat.BACKED_UP_SETTINGS_PREFIXES || {}), ...Object.keys(archiveFormat.NOT_BACKED_UP_SETTINGS_PREFIXES || {})];
    const unnamed = [...found].filter((key) => !known.has(key));
    const unnamedFamilies = [...families].filter((family) => !prefixes.includes(family));
    if (found.size < 20) return `the scan found only ${found.size} keys, which means it has stopped working`;
    if (unnamed.length) {
      return `localStorage key(s) nobody has decided about: ${unnamed.join(", ")}. `
        + "Add each to BACKED_UP_SETTINGS_KEYS or NOT_BACKED_UP_SETTINGS_KEYS in src/backup/archive-format.js, with the reason.";
    }
    return unnamedFamilies.length === 0
      || `localStorage key famil(ies) built at run time that nobody has decided about: ${unnamedFamilies.map((f) => `${f}…`).join(", ")}. `
        + "Add each prefix to BACKED_UP_SETTINGS_PREFIXES or NOT_BACKED_UP_SETTINGS_PREFIXES in src/backup/archive-format.js, with the reason.";
  });

  await must("a library backup carries the settings, and restores them only when asked", async () => {
    resetWorld();
    localStorage.setItem("swipe-notes-theme", "midnight");
    localStorage.setItem("flashcards_supabase_config", JSON.stringify({ anonKey: "SECRET" }));
    await seedDeck({ localId: "ld_s", deckId: "cloud-s", title: "S", notes: "n", cards: [{ id: "s", question: "q" }], updatedAt: T0 });
    const bytes = await takeBackup();
    const settings = JSON.parse(await readEntry(bytes, "settings.json"));
    if (settings.values["swipe-notes-theme"] !== "midnight") return "the theme was not carried";
    if (JSON.stringify(settings).includes("SECRET")) return "a credential was carried";
    resetWorld();
    await restoreArchive(bytes);
    if (localStorage.getItem("swipe-notes-theme")) return "settings were restored without being asked for";
    resetWorld();
    const report = await restoreArchive(bytes, { confirm: false });
    report.settings = (await restore.readBackupArchive(archiveFile(bytes))).settings;
    await restore.applyRestore(report, { autoBackup: false, includeSettings: true });
    return localStorage.getItem("swipe-notes-theme") === "midnight" || "the settings did not come back when asked for";
  });

  // ── O. What the annotation tools, empty files and per-tab settings added ──
  //
  // Shapes, callouts, sticky notes, typed text with markdown in it, underline
  // and strike marks, a colour per tab, an export look and empty files all
  // arrived after the cases above were written, and none of them touched
  // src/backup/. The round trip above carries one record of each kind
  // (META_FIXTURES.pdfHighlights); these are the paths that a record's bare
  // presence in the archive does not prove.

  const shapeWithText = (id, text, at = T0, p = [[10, 10], [120, 40]]) => ({
    id, page: 1, kind: "shape", color: "black", text, quads: [{ page: 1, rect: [10, 10, 120, 40] }], qv: 2, anchor: null, focus: null,
    shape: { type: "text", p, stroke: "#000000", width: 0.3, opacity: 1, dash: "solid", fill: null, fillOpacity: 0.25, heads: ["none", "none"], text, fit: true, font: { size: 14, bold: false, align: "left", color: null } },
    at
  });

  async function seedPictureInText() {
    resetWorld();
    localStorage.setItem(USER_KEY, "user-A");
    await outbox.putOutboxImage({ token: "tokShape", blob: tokenBlob(31), folder: null, savedAt: iso(T0) });
    await outbox.putOutboxImage({ token: "tokMd", blob: tokenBlob(32), folder: null, savedAt: iso(T0) });
    await seedDeck({
      localId: "ld_pic", deckId: "cloud-pic", title: "Pictures in text",
      notes: "body",
      meta: {
        pdf: { name: "p.pdf", pages: 1, sha256: "" },
        pdfHighlights: [shapeWithText("hn-pic", "Figure: ![](recall-img:tokShape)")],
        pdfBlocks: [{ id: "bk-md", page: 1, x: 1, y: 1, w: 100, h: 40, z: 0, kind: "text", md: "See ![](recall-img:tokMd)", at: T0 }]
      },
      cards: [{ id: "pic", question: "q" }], pdf: pdfBytes(33), updatedAt: T0
    });
  }

  await must("a picture typed into a text box, and one in a block's markdown, are packed", async () => {
    await seedPictureInText();
    const bytes = await takeBackup();
    const index = JSON.parse(await readEntry(bytes, "assets/index.json") || "{}");
    const urls = (index.assets || []).map((asset) => asset.url);
    const missing = ["recall-img:tokShape", "recall-img:tokMd"].filter((ref) => !urls.includes(ref));
    return missing.length === 0 || `not in the archive: ${missing.join(", ")} (packed: ${JSON.stringify(urls)})`;
  });

  await must("...restored into another account, both are re-homed, and the upload settles both", async () => {
    await seedPictureInText();
    const bytes = await takeBackup();
    resetWorld();
    localStorage.setItem(USER_KEY, "user-B");
    await restoreArchive(bytes);
    const deck = localLibrary.readLocalDeckIndex()[0];
    const snapshot = deck ? await deckStore.readDeckSnapshot(deck.id) : null;
    const shape = snapshot?.meta?.pdfHighlights?.find((record) => record.id === "hn-pic");
    const block = snapshot?.meta?.pdfBlocks?.find((entry) => entry.id === "bk-md");
    const shapeToken = /recall-img:([\w-]+)/.exec(shape?.shape?.text || "")?.[1];
    const mdToken = /recall-img:([\w-]+)/.exec(block?.md || "")?.[1];
    if (!shapeToken || shapeToken === "tokShape" || !(await outbox.getOutboxImage(shapeToken))) return `the text box's picture was not adopted: ${shape?.shape?.text}`;
    if (!shape.text.includes(`recall-img:${shapeToken}`)) return `the record's own copy of the words still names the old picture: ${shape.text}`;
    if (!mdToken || mdToken === "tokMd" || !(await outbox.getOutboxImage(mdToken))) return `the block's picture was not adopted: ${block?.md}`;
    // What flushPendingImageUploads does once each picture is uploaded — and
    // straight after it, the outbox entry is DELETED. A token left anywhere
    // after this names bytes that no longer exist on any device.
    await outbox.rewriteLocalImageReferences(new Map([
      [shapeToken, "https://example.supabase.co/storage/v1/object/public/images/user-B/a.png"],
      [mdToken, "https://example.supabase.co/storage/v1/object/public/images/user-B/b.png"]
    ]));
    const after = await deckStore.readDeckSnapshot(deck.id);
    const left = JSON.stringify(after.meta).match(/recall-img:[\w-]+/g);
    return !left || `still pointing at the outbox after the upload: ${left.join(", ")}`;
  });

  await must("a restore over a deck that moved a shape keeps the move, and brings back the rest", async () => {
    resetWorld();
    const a = shapeWithText("hn-A", "A", T0, [[10, 10], [50, 30]]);
    const b = shapeWithText("hn-B", "B", T0);
    const c = shapeWithText("hn-C", "C", T0);
    await seedDeck({ localId: "ld_mv", deckId: "cloud-mv", title: "Moves", notes: "n", meta: { pdfHighlights: [a, b, c] }, cards: [{ id: "mv", question: "q" }], updatedAt: T0 });
    const bytes = await takeBackup();
    const snapshot = await deckStore.readDeckSnapshot("ld_mv");
    const moved = { ...a, shape: { ...a.shape, p: [[200, 200], [240, 220]] }, at: T0 + 5000 };
    snapshot.meta = { pdfHighlights: [moved], deletedHighlightIds: { "hn-C": iso(T0 + 10000) } };
    deckStore.writeDeckSnapshot("ld_mv", snapshot);
    await deckStore.deckWriteSettled("ld_mv");
    await restoreArchive(bytes);
    const after = await deckStore.readDeckSnapshot("ld_mv");
    const byId = new Map((after.meta.pdfHighlights || []).map((record) => [record.id, record]));
    if (JSON.stringify(byId.get("hn-A")?.shape?.p) !== JSON.stringify(moved.shape.p)) return `the local move was undone: ${JSON.stringify(byId.get("hn-A")?.shape?.p)}`;
    if (!byId.has("hn-B")) return "the shape this device had lost did not come back";
    if (byId.has("hn-C")) return "a shape deleted on purpose was resurrected";
    return true;
  });

  await must("the preview names shapes and pen marks, not only highlights", async () => {
    const local = { pdfHighlights: [] };
    const merged = { pdfHighlights: [
      { id: "m1", page: 1, quads: [[1, 1, 2, 2]], at: T0 },
      { id: "m2", page: 1, quads: [[1, 1, 2, 2]], style: "underline", at: T0 },
      shapeWithText("s1", "x"),
      { id: "i1", page: 1, kind: "ink", ink: { v: 1, s: "" }, at: T0 }
    ] };
    const counts = backup.restoredAnnotationCounts?.(local, merged);
    if (!counts) return "restoredAnnotationCounts is missing";
    if (counts.marks !== 2 || counts.shapes !== 1 || counts.ink !== 1) return `counted ${JSON.stringify(counts)}`;
    return backup.restoredHighlightCount(local, merged) === 4 || "the total no longer adds up";
  });

  await must("every meta key a restore can bring back has a name in the preview", () => {
    const counted = new Set(["pdfHighlights", "deletedHighlightIds"]);
    const unlabelled = Object.keys(archiveFormat.BACKED_UP_META_KEYS).filter((key) => !counted.has(key) && !restore.META_KEY_LABELS[key]);
    if (unlabelled.length) return `no preview label for: ${unlabelled.join(", ")}`;
    // The preview is read by a person, so it says what NOMENCLATURE.md says.
    const worded = Object.entries(restore.META_KEY_LABELS).filter(([, label]) => /\bpapers?\b|\bdecks?\b|\bnotebooks?\b/i.test(label));
    return worded.length === 0 || `labels using retired words: ${worded.map(([k, v]) => `${k}="${v}"`).join(", ")}`;
  });

  await must("an empty file is backed up and comes back", async () => {
    resetWorld();
    await seedDeck({ localId: "ld_empty", deckId: "cloud-empty", title: "Fill me in later", category: "Plans", notes: "", meta: {}, cards: [], updatedAt: T0 });
    const bytes = await takeBackup();
    const manifest = JSON.parse(await readEntry(bytes, "manifest.json"));
    if (manifest.deckCount !== 1) return `the manifest lists ${manifest.deckCount} files`;
    resetWorld();
    await restoreArchive(bytes);
    const index = localLibrary.readLocalDeckIndex();
    if (index.length !== 1) return `${index.length} files after restoring one empty file`;
    if (index[0].title !== "Fill me in later" || index[0].category !== "Plans") return `came back as ${JSON.stringify(index[0])}`;
    return Boolean(await deckStore.readDeckSnapshot(index[0].id)) || "the index names a file with no snapshot behind it";
  });

  await must("each tab's own colour defaults and the export look are carried, and restored when asked", async () => {
    resetWorld();
    localStorage.setItem("recall:renderColorDefault:document", "#e53935");
    localStorage.setItem("recall:renderHighlightDefault:handwriting", "green");
    localStorage.setItem("recall:renderHighlightDefault", "yellow");
    localStorage.setItem("recall:exportTheme", "fancy");
    await seedDeck({ localId: "ld_tab", deckId: "cloud-tab", title: "Tabs", notes: "n", cards: [{ id: "t", question: "q" }], updatedAt: T0 });
    const bytes = await takeBackup();
    const settings = JSON.parse(await readEntry(bytes, "settings.json"));
    const want = {
      "recall:renderColorDefault:document": "#e53935",
      "recall:renderHighlightDefault:handwriting": "green",
      "recall:renderHighlightDefault": "yellow",
      "recall:exportTheme": "fancy"
    };
    const lost = Object.keys(want).filter((key) => settings.values?.[key] !== want[key]);
    if (lost.length) return `not carried: ${lost.join(", ")}`;
    resetWorld();
    const report = await restoreArchive(bytes, { confirm: false });
    report.settings = (await restore.readBackupArchive(archiveFile(bytes))).settings;
    await restore.applyRestore(report, { autoBackup: false, includeSettings: true });
    const back = Object.keys(want).filter((key) => localStorage.getItem(key) !== want[key]);
    return back.length === 0 || `not restored: ${back.join(", ")}`;
  });

  await must("a hand-edited settings file cannot plant a key outside the tables, prefix or not", () => {
    resetWorld();
    const applied = archiveFormat.applyBackupSettings({ values: {
      "recall:renderColorDefault:notes": "#1e88e5",
      "recall:renderColorDefaultX": "planted",
      "recall:s3Config": "{\"secret\":1}",
      flashcards_supabase_config: "{\"anonKey\":\"x\"}"
    } }, localStorage);
    if (localStorage.getItem("recall:renderColorDefault:notes") !== "#1e88e5") return "a per-tab colour was refused";
    if (localStorage.getItem("recall:renderColorDefaultX") || localStorage.getItem("recall:s3Config") || localStorage.getItem("flashcards_supabase_config")) return "a key outside the tables was written";
    return applied === 1 || `applied ${applied}`;
  });

  await must("a shared file's typed text arrives with its pictures", async () => {
    resetWorld();
    localStorage.setItem(USER_KEY, "user-A");
    await outbox.putOutboxImage({ token: "tokSharedShape", blob: tokenBlob(41), folder: null, savedAt: iso(T0) });
    await seedDeck({
      localId: "ld_sh", deckId: "cloud-sh", title: "Shared shapes", notes: "n",
      meta: { pdfHighlights: [shapeWithText("hn-sh", "![](recall-img:tokSharedShape)")] },
      cards: [{ id: "sh", question: "q" }], updatedAt: T0
    });
    lastDownload = null;
    await backup.runLibraryBackup({ packageKind: "share", selections: [{ localId: "ld_sh", deckId: "cloud-sh" }], includeImages: true, progress: null });
    if (!lastDownload) return "no package was produced";
    const bytes = new Uint8Array(await lastDownload.arrayBuffer());
    resetWorld();
    localStorage.setItem(USER_KEY, "user-B");
    await importPackage(bytes);
    const entry = localLibrary.readLocalDeckIndex().find((deck) => deck.title === "Shared shapes");
    const snapshot = entry ? await deckStore.readDeckSnapshot(entry.id) : null;
    const record = snapshot?.meta?.pdfHighlights?.find((r) => r.kind === "shape");
    const token = /recall-img:([\w-]+)/.exec(record?.shape?.text || "")?.[1];
    if (!token || token === "tokSharedShape" || !(await outbox.getOutboxImage(token))) return `the picture did not arrive: ${record?.shape?.text}`;
    return true;
  });

  // ── P. The offline viewer, and pictures from other websites ─────────────
  //
  // Every package carries index.html and viewer/: the package opened in any
  // browser with no Recall (src/backup/viewer-pack.js). Its pages are part of
  // the archive like anything else — in the manifest's inventory with a size
  // and a hash — and they must point every picture at the copy in the zip,
  // draw the Canvas, and never be mistaken for a file on the way back in.
  // tools/backup-viewer-check.mjs opens one in a real browser from disk; this
  // is the writer's half.

  const viewerPack = await load("src/backup/viewer-pack.js");
  const keepWeb = await load("src/images/keep-web-images.js");
  const webImages = await load("src/import/web-images.js");
  const inkStrokes = await load("src/format/ink-strokes.js");
  const viewerCall = (text, fn) => {
    let out = null;
    globalThis[fn] = (...args) => { out = args; };
    try { new Function(text)(); } finally { delete globalThis[fn]; }
    return out;
  };

  async function seedViewerLibrary() {
    resetWorld();
    await outbox.putOutboxImage({ token: "tokViewer", blob: tokenBlob(51), folder: null, savedAt: iso(T0) });
    const stroke = [];
    for (let i = 0; i < 12; i += 1) stroke.push(100 + i * 6, 700 + (i % 3) * 4, 0.5);
    await seedDeck({
      localId: "ld_v1", deckId: "cloud-v1", title: "Viewer one", category: "Science/Cells",
      notes: "# Heading\n\nSome words {{hidden}} and a picture:\n\n![fig](recall-img:tokViewer)\n",
      cards: [{ id: "v1", question: "What is shown?", answer: "A figure", status: "known" }],
      meta: {
        notebook: { name: "Canvas", pages: 1, paper: "ruled", notebook: true, sha256: "nb" },
        pdfHighlights: [
          { id: "ink1", kind: "ink", doc: "notebook", page: 1, ink: { v: 1, s: inkStrokes.encodeInkStrokes([{ w: 2, c: "ink", p: stroke }]) } },
          { id: "sh1", kind: "shape", doc: "notebook", page: 1, shape: { type: "rect", p: [[200, 600], [300, 500]], stroke: "#2563eb", width: 2 } }
        ],
        pdfBlocks: [{ id: "blk1", doc: "notebook", page: 1, x: 60, y: 300, w: 180, h: 60, md: "**Block words**" }]
      },
      notebook: pdfBytes(9),
      updatedAt: T0
    });
    await seedDeck({ localId: "ld_v2", deckId: "cloud-v2", title: "Viewer two", notes: "plain", cards: [], updatedAt: T0 });
  }

  await must("every package carries index.html and the viewer, in its own inventory", async () => {
    await seedViewerLibrary();
    const bytes = await takeBackup();
    const zip = await openArchive(bytes);
    const names = new Set(Object.keys(zip.files));
    const want = ["index.html", "viewer/recall-viewer.js", "viewer/recall-viewer.css", "viewer/library.js", "viewer/files/0001.js", "viewer/files/0002.js"];
    const absent = want.filter((name) => !names.has(name));
    if (absent.length) return `missing: ${absent.join(", ")}`;
    const manifest = JSON.parse(await readEntry(bytes, "manifest.json"));
    const listed = new Map(manifest.contents.map((entry) => [entry.file, entry]));
    const unlisted = want.filter((name) => !listed.has(name) || !/^[0-9a-f]{64}$/.test(listed.get(name).sha256 || ""));
    if (unlisted.length) return `not in the inventory with a hash: ${unlisted.join(", ")}`;
    const readme = await readEntry(bytes, "README.txt");
    if (!/index\.html/.test(readme)) return "README.txt does not say how to open it";
    const lib = viewerCall(await readEntry(bytes, "viewer/library.js"), viewerPack.VIEWER_LIBRARY_CALL)?.[0];
    const titles = (lib?.files || []).map((file) => file.title).sort();
    if (JSON.stringify(titles) !== JSON.stringify(["Viewer one", "Viewer two"])) return `library lists ${JSON.stringify(titles)}`;
    if (!lib.folders.includes("Science/Cells")) return `folders ${JSON.stringify(lib.folders)}`;
    return true;
  });

  await must("the viewer and the data files agree on the functions they call", async () => {
    const script = (await load("src/backup/viewer-shell.js")).VIEWER_SCRIPT_JS;
    return [viewerPack.VIEWER_LIBRARY_CALL, viewerPack.VIEWER_FILE_CALL].every((fn) => script.includes(`window.${fn} = function`))
      || "recall-viewer.js does not define RecallViewerLibrary / RecallViewerFile";
  });

  await must("the viewer shows each picture from the zip, and draws the Canvas", async () => {
    await seedViewerLibrary();
    const bytes = await takeBackup();
    const assets = JSON.parse(await readEntry(bytes, "assets/index.json"));
    const packedPicture = assets.assets.find((asset) => asset.url === "recall-img:tokViewer")?.file;
    if (!packedPicture) return "the picture was not packed";
    const lib = viewerCall(await readEntry(bytes, "viewer/library.js"), viewerPack.VIEWER_LIBRARY_CALL)[0];
    const id = lib.files.find((file) => file.title === "Viewer one").id;
    const [, data] = viewerCall(await readEntry(bytes, `viewer/files/${id}.js`), viewerPack.VIEWER_FILE_CALL);
    if (!data.notes.includes(`src="${packedPicture}"`)) return `notes picture not pointed at ${packedPicture}: ${data.notes.slice(0, 200)}`;
    if (data.notes.includes("recall-img:")) return "a placeholder address reached the viewer";
    if (data.cards.length !== 1 || data.cards[0].status !== "known") return `cards ${JSON.stringify(data.cards)}`;
    const page = data.canvas?.pages?.[0];
    if (!page) return "no Canvas page";
    if (!/class="viewer-ink"/.test(page.svg) || !/class="viewer-paper"/.test(page.svg)) return "the pen or the paper was not drawn";
    if (!page.boxes.some((box) => box.kind === "block" && /Block words/.test(box.html))) return "the Block is not on the page";
    if (!data.canvas.file?.startsWith("documents/")) return `the Canvas's paper is not linked: ${data.canvas.file}`;
    return true;
  });

  await must("a package made without the viewer has none of it", async () => {
    await seedViewerLibrary();
    const bytes = await takeBackup({ includeViewer: false });
    const zip = await openArchive(bytes);
    const stray = Object.keys(zip.files).filter((name) => name === "index.html" || name.startsWith("viewer/"));
    return stray.length === 0 || `written anyway: ${stray.join(", ")}`;
  });

  await must("a viewer-bearing backup restores exactly its files", async () => {
    await seedViewerLibrary();
    const bytes = await takeBackup();
    resetWorld();
    const report = await restoreArchive(bytes);
    const titles = localLibrary.readLocalDeckIndex().map((deck) => deck.title).sort();
    if (JSON.stringify(titles) !== JSON.stringify(["Viewer one", "Viewer two"])) return `restored ${JSON.stringify(titles)}`;
    return report.verification?.ok !== false || `verification: ${JSON.stringify(report.verification)}`;
  });

  // A picture on a site that refuses a cross-site download: the direct fetch
  // fails as a CORS refusal does, and the proxy hands the bytes over.
  const realFetch = globalThis.fetch;
  const proxyFetch = async (url) => {
    const text = String(url);
    if (text.startsWith(webImages.IMAGE_PROXY_BASE)) {
      return { ok: true, status: 200, blob: async () => new Blob([new Uint8Array([137, 80, 78, 71, 1, 2, 3])], { type: "image/png" }), headers: { get: () => "image/png" } };
    }
    throw new TypeError("Failed to fetch");
  };

  await must("a web picture a site refuses is fetched through the image proxy into the backup", async () => {
    resetWorld();
    await seedDeck({ localId: "ld_w", deckId: "cloud-w", title: "Web", notes: "![x](https://pictures.example.org/cat.png)", cards: [], updatedAt: T0 });
    globalThis.fetch = proxyFetch;
    try {
      const bytes = await takeBackup();
      const assets = JSON.parse(await readEntry(bytes, "assets/index.json"));
      const packed = assets.assets.find((asset) => asset.url === "https://pictures.example.org/cat.png");
      if (!packed) return `not packed: ${JSON.stringify(assets.missingExternal)}`;
      const off = await takeBackup({ webImagesViaProxy: false });
      const offAssets = JSON.parse((await readEntry(off, "assets/index.json")) || "{\"assets\":[],\"missingExternal\":[]}");
      if (offAssets.assets.length || !offAssets.missingExternal.includes("https://pictures.example.org/cat.png")) return "the proxy was used when it was turned off";
      return true;
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  await must("a picture of our own is never sent through the proxy", async () => {
    const ours = "https://abcd.supabase.co/storage/v1/object/public/images/u/a.png";
    return !(await backup.isOtherSitePicture(ours)) && !(await backup.isOtherSitePicture("recall-img:tok"))
      && (await backup.isOtherSitePicture("https://pictures.example.org/cat.png"))
      || "isOtherSitePicture misjudged a picture";
  });

  await must("saving web pictures rewrites every place a file shows them, so they sync", async () => {
    const web = "https://pictures.example.org/a.png?w=1&h=2";
    const stored = "https://abcd.supabase.co/storage/v1/object/public/images/web/a.webp";
    const snapshot = {
      notes: `![a](${web}) and <img src="${web.replace("&", "&amp;")}">`,
      cards: [{ id: "c", question: `![q](${web})`, answer: "plain" }, { id: "d", question: "untouched", answer: "no" }],
      meta: {
        pdfBlocks: [{ id: "b", src: web, at: 1 }, { id: "b2", md: `![m](${web})`, at: 1 }, { id: "b3", md: "none", at: 1 }],
        pdfHighlights: [{ id: "s", kind: "shape", shape: { type: "text", text: `![t](${web})` }, text: `![t](${web})`, at: 1 }]
      }
    };
    const changed = keepWeb.rewriteWebPictures(snapshot, { [web]: stored }, { stampIso: iso(T0), nowMs: T0 });
    if (!changed) return "nothing changed";
    if (snapshot.notes.includes("example.org")) return `notes: ${snapshot.notes}`;
    if (!snapshot.cards[0].dirty || snapshot.cards[1].dirty) return "the changed card must be dirty and only it";
    const [b, b2, b3] = snapshot.meta.pdfBlocks;
    if (b.src !== stored || !b2.md.includes(stored) || b.at !== T0 || b3.at !== 1) return `blocks ${JSON.stringify(snapshot.meta.pdfBlocks)}`;
    const shape = snapshot.meta.pdfHighlights[0];
    if (!shape.shape.text.includes(stored) || !shape.text.includes(stored) || shape.at !== T0) return `shape ${JSON.stringify(shape)}`;
    return true;
  });

  await must("Save web pictures copies them into storage and points the stored file at the copies", async () => {
    resetWorld();
    await seedDeck({ localId: "ld_k", deckId: "cloud-k", title: "Keep", notes: "![x](https://pictures.example.org/dog.png)\n\n![y](https://pictures.example.org/gone.png)", cards: [{ id: "k", question: "![q](https://pictures.example.org/dog.png)" }], updatedAt: T0 });
    const uploads = [];
    webImages.setWebImageTransport({
      online: () => true,
      fetch: async (url) => {
        if (String(url).includes("gone.png")) throw new TypeError("Failed to fetch");
        return { ok: true, status: 200, blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }), headers: { get: () => "image/png" } };
      },
      upload: async (file, { folder } = {}) => {
        uploads.push(folder);
        return `https://abcd.supabase.co/storage/v1/object/public/images/${folder}/${uploads.length}.png`;
      }
    });
    try {
      const result = await keepWeb.keepWebImagesInFiles([{ localId: "ld_k", deckId: "cloud-k" }]);
      if (result.pictures !== 2 || result.kept !== 1 || result.failed !== 1 || result.changedFiles !== 1) return `result ${JSON.stringify(result)}`;
      deckStore.deckSnapshotCache.clear();
      const snapshot = await deckStore.readDeckSnapshot("ld_k");
      if (snapshot.notes.includes("dog.png") || !snapshot.notes.includes("gone.png")) return `notes ${snapshot.notes}`;
      if (snapshot.cards[0].question.includes("example.org") || !snapshot.cards[0].dirty) return `card ${JSON.stringify(snapshot.cards[0])}`;
      const entry = localLibrary.readLocalDeckIndex().find((deck) => deck.id === "ld_k");
      if (entry.updatedAt === iso(T0)) return "the file's stamp did not move, so the change would not sync";
      const again = await keepWeb.keepWebImagesInFiles([{ localId: "ld_k", deckId: "cloud-k" }]);
      if (again.kept !== 0 || again.pictures !== 1) return `a second run re-copied: ${JSON.stringify(again)}`;
      return /^web\//.test(uploads[0] || "") || `stored in ${uploads[0]}`;
    } finally {
      webImages.resetWebImageTransport();
    }
  });

  await must("Save web pictures offline changes nothing and says why", async () => {
    resetWorld();
    await seedDeck({ localId: "ld_o", deckId: null, title: "Offline", notes: "![x](https://pictures.example.org/dog.png)", cards: [], updatedAt: T0 });
    const result = await keepWeb.keepWebImagesInFiles([{ localId: "ld_o" }]);
    deckStore.deckSnapshotCache.clear();
    const snapshot = await deckStore.readDeckSnapshot("ld_o");
    if (!snapshot.notes.includes("dog.png")) return "the file was changed";
    return (result.reason === "offline" && /No connection/.test(keepWeb.keepWebImagesSummary(result))) || `result ${JSON.stringify(result)}`;
  });

  console.warn = realWarn;
  console.error = realError;
  console.log("── backup ──");
  for (const [ok, name, detail] of results) {
    console.log(`  ${ok ? "ok  " : "FAIL"}  ${name}${ok ? "" : " — " + detail}`);
  }
  console.log(`\n  ${results.length} checks · ${failures} failed`
    + (appWarnings.length ? ` · ${appWarnings.length} app warning(s), expected (--verbose to read them)` : ""));
} finally {
  rmSync(stage, { recursive: true, force: true });
}
process.exit(failures ? 1 : 0);
