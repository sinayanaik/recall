// Does a paper's highlights and notes actually reach the other device?
//
//   node tools/document-sync-check.mjs
//
// The reported failure was deterministic, not a race: highlights and notes made
// on one device never arrived on the other, and the deck raised a notes conflict
// on every single sync. Both came from one cause — a document's annotations rode
// on the last part of a deck that was still whole-column last-write-wins — and
// the fix gives them what a CARD already had: a per-record timestamp, a merge on
// the pull, a reconcile before the push, and a tombstone for a deletion.
//
// So this drives two simulated devices and one in-memory "cloud" row through the
// REAL merge functions, in the real order the reconcile calls them, and asserts
// on the state all three end in. Every case below fails against the code as it
// was before this change.
//
// ── Why this runs in plain Node, and sync-parity.mjs does not ─────────────
//
// tools/sync-parity.mjs boots the app in Chrome because half of what it checks
// is a comparison against `git archive pre-modular`, a tag that not every clone
// carries, and because it needs IndexedDB and localStorage for real. Nothing
// here needs any of that: src/format/highlight-notes-merge.js and
// src/sync/document-sync.js are pure functions of strings and plain objects,
// deliberately (see those files' headers). Importing them directly means this
// check runs everywhere, in milliseconds, with no browser and no baseline — and
// a check that can only skip is a check that verifies nothing.
//
// The one accommodation: every import in src/ carries `?v=__BUILD__`, which is a
// cache-busting query the static server understands and Node's ESM resolver does
// not. The tree is copied to a temp directory with the stamp removed, exactly as
// the deploy step rewrites it.

import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const stage = mkdtempSync(path.join(tmpdir(), "recall-docsync-"));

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

let results = [];
let failures = 0;
function must(name, fn) {
  let detail;
  try {
    detail = fn();
  } catch (error) {
    detail = `threw: ${error?.message || error}`;
  }
  const ok = detail === true;
  results.push([ok, name, ok ? "" : String(detail)]);
  if (!ok) failures += 1;
}

try {
  cpSync(path.join(ROOT, "src"), path.join(stage, "src"), { recursive: true });
  destamp(path.join(stage, "src"));

  // ── The smallest possible browser ────────────────────────────────────────
  //
  // The modules under test touch none of this. Their IMPORTS do: src/core/dom.js
  // runs a hundred querySelector calls at module scope, and it is three or four
  // hops up from src/sync/stats.js. Rather than shape the source around what
  // Node happens to provide, stand up the few globals an import-time evaluation
  // reaches for and let the real module graph load unchanged — a stub that is
  // ever actually CALLED would be a check testing its own scaffolding, so every
  // one of these returns the empty answer and nothing here asserts on it.
  const noElement = new Proxy({}, {
    get: (_, key) => (key === "querySelector" || key === "querySelectorAll" || key === "closest" ? () => null : undefined)
  });
  globalThis.document = {
    querySelector: () => null, querySelectorAll: () => [], getElementById: () => null,
    createElement: () => noElement, addEventListener: () => {}, documentElement: noElement, body: noElement
  };
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
    key: (index) => [...store.keys()][index] ?? null,
    get length() { return store.size; }
  };
  globalThis.window = globalThis;
  globalThis.addEventListener = () => {};

  const load = (rel) => import(path.join(stage, rel));

  const fence = await load("src/format/notes-fence.js");
  const merge = await load("src/format/highlight-notes-merge.js");
  const docSync = await load("src/sync/document-sync.js");
  const diff = await load("src/sync/diff.js");

  const T1 = 1_800_000_000_000;
  const T2 = T1 + 60_000;
  const T3 = T1 + 120_000;

  // ── The world ───────────────────────────────────────────────────────────
  //
  // One cloud row {notes, meta}, and two devices each holding a snapshot of it.
  // pull() and push() call exactly what src/sync/reconcile.js calls, in the same
  // order, so a case that passes here is a case the app passes.
  const highlight = (id, page, at, extra = {}) => ({
    id, page, color: "yellow", kind: "text", text: `words on ${page}`,
    quads: [{ page, x: 0, y: 0, w: 1, h: 1 }], at, ...extra
  });
  const noteTail = (entries) => merge.writeHighlightNoteEntries("", null, entries).replace(/\n$/, "");
  const withNotes = (body, entries) => fence.joinHighlightNotesTail(body, noteTail(entries));

  const device = (name, notes = "", meta = {}) => ({ name, notes, meta, stash: null, conflicted: false });
  const clone = (value) => JSON.parse(JSON.stringify(value));

  // The pull, as pullCloudDeckIntoLibraryLocked runs it: merge the annotations,
  // take the cloud's body, then ask the conflict question of the BODY only.
  function pull(dev, cloud) {
    const merged = docSync.mergeDocumentAnnotations({
      cloudNotes: cloud.notes,
      cloudMeta: cloud.meta,
      localNotes: dev.notes,
      localMeta: dev.meta,
      body: "cloud",
      extraTails: dev.stash ? [fence.splitHighlightNotesTail(dev.stash).tail] : []
    });
    const oldBody = fence.readerNotesBody(dev.notes);
    const newBody = fence.readerNotesBody(merged.notes);
    const bodyChanged = diff.syncTextChanged(oldBody, newBody);
    if (bodyChanged && oldBody.trim()) {
      dev.conflicted = true;
      dev.stash = dev.notes;
    } else if (dev.stash && !diff.syncTextChanged(fence.readerNotesBody(dev.stash), newBody)) {
      dev.stash = null;
      dev.conflicted = false;
    }
    dev.notes = merged.notes;
    const meta = { ...dev.meta };
    if (merged.pdfHighlights) meta.pdfHighlights = merged.pdfHighlights;
    if (Object.keys(merged.deletedHighlightIds).length) meta.deletedHighlightIds = merged.deletedHighlightIds;
    else delete meta.deletedHighlightIds;
    dev.meta = meta;
    return { ...merged, bodyChanged, conflicted: dev.conflicted };
  }

  // The push, as pushLibraryDeckToCloud runs it: reconcile against the cloud's
  // real row first, write the result back locally, THEN send.
  function push(dev, cloud) {
    const snapshot = { notes: dev.notes, meta: clone(dev.meta) };
    const reconciled = docSync.reconcileDeckBeforePush(snapshot, cloud);
    if (reconciled) {
      dev.notes = reconciled.notes;
      dev.meta = reconciled.meta;
    }
    cloud.notes = dev.notes;
    cloud.meta = clone(dev.meta);
    // Retired only AFTER the row has landed, exactly as pushLibraryDeckToCloud
    // does it — the tombstone has to be in what the cloud receives, or the other
    // device never hears about the deletion at all.
    for (const id of reconciled?.tombstonesBeingPruned || []) delete dev.meta.deletedHighlightIds?.[id];
    if (dev.meta.deletedHighlightIds && !Object.keys(dev.meta.deletedHighlightIds).length) delete dev.meta.deletedHighlightIds;
    return reconciled;
  }

  const idsIn = (dev) => (dev.meta.pdfHighlights || []).map((r) => r.id).sort().join(",");
  const noteFor = (dev, id) => merge.parseHighlightNoteEntries(dev.notes).find((e) => e.id === id)?.text || "";

  // ── 1. Two devices annotate different pages, neither pulls first ────────
  {
    const cloud = { notes: "", meta: {} };
    const a = device("A");
    const b = device("B");
    a.meta = { pdf: { name: "p.pdf" }, pdfHighlights: [highlight("hn-aaa111", 1, T1, { noteAt: T1 })] };
    a.notes = withNotes("", [{ id: "hn-aaa111", label: "“p1”", text: "A's note on page 1" }]);
    push(a, cloud);

    // B never pulls — it has a local edit stamped later, so the reconcile's pull
    // gate skips it. This is the exact shape of the reported bug.
    b.meta = { pdf: { name: "p.pdf" }, pdfHighlights: [highlight("hn-bbb222", 2, T2, { noteAt: T2 })] };
    b.notes = withNotes("", [{ id: "hn-bbb222", label: "“p2”", text: "B's note on page 2" }]);
    const pushed = push(b, cloud);
    pull(a, cloud);

    must("B's push keeps A's highlight instead of overwriting it", () =>
      idsIn(b) === "hn-aaa111,hn-bbb222" || `B holds ${idsIn(b)}`);
    must("the cloud ends with both highlights", () =>
      (cloud.meta.pdfHighlights || []).length === 2 || `cloud holds ${(cloud.meta.pdfHighlights || []).length}`);
    must("A's next pull still has both highlights", () =>
      idsIn(a) === "hn-aaa111,hn-bbb222" || `A holds ${idsIn(a)}`);
    must("both notes survive on both devices", () => {
      const texts = [noteFor(a, "hn-aaa111"), noteFor(a, "hn-bbb222"), noteFor(b, "hn-aaa111"), noteFor(b, "hn-bbb222")];
      return texts.every(Boolean) || `notes: ${JSON.stringify(texts)}`;
    });
    must("the push reports what it merged in", () =>
      (pushed.highlightsAdopted === 1) || `adopted ${pushed?.highlightsAdopted}`);
  }

  // ── 2. The reported bug: a note per device, and no conflict raised ──────
  {
    const cloud = { notes: "", meta: {} };
    const a = device("A");
    const b = device("B");
    const shared = [highlight("hn-aaa111", 1, T1), highlight("hn-bbb222", 2, T1)];
    a.meta = { pdfHighlights: clone(shared) };
    b.meta = { pdfHighlights: clone(shared) };
    a.notes = withNotes("", [{ id: "hn-aaa111", label: "“p1”", text: "A wrote this" }]);
    a.meta.pdfHighlights = a.meta.pdfHighlights.map((r) => r.id === "hn-aaa111" ? { ...r, noteAt: T2 } : r);
    b.notes = withNotes("", [{ id: "hn-bbb222", label: "“p2”", text: "B wrote this" }]);
    b.meta.pdfHighlights = b.meta.pdfHighlights.map((r) => r.id === "hn-bbb222" ? { ...r, noteAt: T2 } : r);

    push(a, cloud);
    push(b, cloud);
    const pulled = pull(a, cloud);

    must("no conflict is raised when only annotations differ", () =>
      (pulled.conflicted === false && pulled.bodyChanged === false) || `conflicted=${pulled.conflicted} bodyChanged=${pulled.bodyChanged}`);
    must("no stash is written for an annotations-only sync", () =>
      a.stash === null || "a stash was written");
    must("each device ends holding both notes", () =>
      (noteFor(a, "hn-aaa111") === "A wrote this" && noteFor(a, "hn-bbb222") === "B wrote this"
        && noteFor(b, "hn-aaa111") === "A wrote this" && noteFor(b, "hn-bbb222") === "B wrote this")
      || `A: ${JSON.stringify([noteFor(a, "hn-aaa111"), noteFor(a, "hn-bbb222")])} B: ${JSON.stringify([noteFor(b, "hn-aaa111"), noteFor(b, "hn-bbb222")])}`);
  }

  // ── 3. Both devices edit the SAME note ──────────────────────────────────
  {
    const stamped = (at) => ({ stamps: { cloud: { "hn-aaa111": at.cloud }, local: { "hn-aaa111": at.local } } });
    const cloudTail = noteTail([{ id: "hn-aaa111", label: "“p1”", text: "the cloud's version" }]);
    const localTail = noteTail([{ id: "hn-aaa111", label: "“p1”", text: "this device's version" }]);

    must("the newer noteAt wins a genuine conflict", () => {
      const newer = merge.mergeHighlightNoteTails(cloudTail, localTail, stamped({ cloud: T3, local: T1 }));
      const older = merge.mergeHighlightNoteTails(cloudTail, localTail, stamped({ cloud: T1, local: T3 }));
      return (merge.parseHighlightNoteEntries(newer.tail)[0].text === "the cloud's version"
        && merge.parseHighlightNoteEntries(older.tail)[0].text === "this device's version")
        || `newer=${JSON.stringify(merge.parseHighlightNoteEntries(newer.tail)[0].text)}`;
    });

    must("with no stamp to settle it, BOTH texts survive", () => {
      const both = merge.mergeHighlightNoteTails(cloudTail, localTail);
      const text = merge.parseHighlightNoteEntries(both.tail)[0].text;
      return (text.includes("the cloud's version") && text.includes("this device's version"))
        || `kept only: ${JSON.stringify(text)}`;
    });

    must("keeping both is order-independent, so two devices converge", () => {
      const one = merge.mergeHighlightNoteTails(cloudTail, localTail).tail;
      const two = merge.mergeHighlightNoteTails(localTail, cloudTail).tail;
      return one === two || `A produced ${JSON.stringify(one)}, B produced ${JSON.stringify(two)}`;
    });

    must("re-merging a kept-both entry does not nest it again", () => {
      const once = merge.mergeHighlightNoteTails(cloudTail, localTail).tail;
      const twice = merge.mergeHighlightNoteTails(once, localTail).tail;
      return twice === once || `second pass changed it: ${JSON.stringify(twice)}`;
    });
  }

  // ── 4. A recolour on one device, a note on the other ────────────────────
  {
    const recoloured = [{ ...highlight("hn-aaa111", 1, T1), color: "green", at: T3 }];
    const annotated = [{ ...highlight("hn-aaa111", 1, T1), noteAt: T2 }];
    const merged = diff.mergePdfHighlights(recoloured, annotated);

    must("a recolour and a note on the same highlight both survive", () =>
      (merged[0].color === "green" && merged[0].noteAt === T2)
      || `merged to ${JSON.stringify(merged[0])}`);

    must("the note's own stamp is what settles its text, not the recolour", () => {
      const cloudTail = noteTail([{ id: "hn-aaa111", label: "“p1”", text: "the note" }]);
      const out = merge.mergeHighlightNoteTails(cloudTail, "", {
        stamps: { cloud: docSync.highlightNoteStamps(annotated), local: {} }
      });
      return merge.parseHighlightNoteEntries(out.tail)[0]?.text === "the note"
        || `lost the note: ${JSON.stringify(out.tail)}`;
    });
  }

  // ── 5. A deletion stays deleted, and takes its note with it ─────────────
  {
    const cloud = { notes: "", meta: {} };
    const a = device("A");
    const b = device("B");
    a.meta = { pdfHighlights: [highlight("hn-aaa111", 1, T1, { noteAt: T1 }), highlight("hn-bbb222", 2, T1)] };
    a.notes = withNotes("", [{ id: "hn-aaa111", label: "“p1”", text: "doomed" }]);
    push(a, cloud);
    pull(b, cloud);

    // A deletes it — the tombstone and the note prune, as removeDocumentHighlight
    // writes them.
    a.meta = {
      ...a.meta,
      pdfHighlights: a.meta.pdfHighlights.filter((r) => r.id !== "hn-aaa111"),
      deletedHighlightIds: docSync.recordDeletedHighlightId(a.meta, "hn-aaa111", new Date(T2).toISOString())
    };
    a.notes = withNotes("", []);
    push(a, cloud);

    // B still holds its stale copy and pushes without pulling.
    const bPush = push(b, cloud);
    must("B's push does not resurrect the highlight A deleted", () =>
      idsIn(b) === "hn-bbb222" || `B holds ${idsIn(b)}`);
    must("B's push does not resurrect its note either", () =>
      noteFor(b, "hn-aaa111") === "" || `B still has: ${noteFor(b, "hn-aaa111")}`);
    must("the deletion is reported, not silent", () =>
      bPush.highlightsRemoved === 1 || `removed ${bPush?.highlightsRemoved}`);

    pull(a, cloud);
    must("A's next pull does not adopt it back from B", () =>
      idsIn(a) === "hn-bbb222" || `A holds ${idsIn(a)}`);
    must("the cloud is left without it too", () =>
      !(cloud.meta.pdfHighlights || []).some((r) => r.id === "hn-aaa111") || "the cloud still has it");
  }

  // ── 6. A genuinely different BODY must still conflict ──────────────────
  {
    const cloud = { notes: "# The cloud's writing\n\nquite different", meta: {} };
    const a = device("A", "# My writing\n\nwhat I wrote");
    const pulled = pull(a, cloud);
    must("a real body difference still raises a conflict", () =>
      pulled.conflicted === true || "the conflict was swallowed");
    must("a real body difference still stashes the losing copy", () =>
      (a.stash || "").includes("what I wrote") || `stash: ${JSON.stringify(a.stash)}`);
  }

  // ── 7. An existing stash is folded back in, and clears ─────────────────
  {
    const cloud = {
      notes: withNotes("shared body", [{ id: "hn-bbb222", label: "“p2”", text: "from the other device" }]),
      meta: { pdfHighlights: [highlight("hn-aaa111", 1, T1), highlight("hn-bbb222", 2, T1)] }
    };
    const a = device("A", withNotes("shared body", []));
    a.meta = { pdfHighlights: [highlight("hn-aaa111", 1, T1)] };
    // Stranded by an earlier last-write-wins clobber: same body, annotations the
    // device no longer has anywhere else.
    a.stash = withNotes("shared body", [{ id: "hn-aaa111", label: "“p1”", text: "rescued from the stash" }]);
    a.conflicted = true;
    pull(a, cloud);

    must("annotations stranded in the stash come back", () =>
      noteFor(a, "hn-aaa111") === "rescued from the stash" || `got ${JSON.stringify(noteFor(a, "hn-aaa111"))}`);
    must("the other device's note arrives in the same pull", () =>
      noteFor(a, "hn-bbb222") === "from the other device" || `got ${JSON.stringify(noteFor(a, "hn-bbb222"))}`);
    must("a stash whose body matched is cleared", () =>
      (a.stash === null && a.conflicted === false) || `stash=${a.stash === null ? "cleared" : "kept"} flag=${a.conflicted}`);
  }

  // ── 8. Convergence: the second round is a no-op ────────────────────────
  {
    const cloud = { notes: "", meta: {} };
    const a = device("A");
    const b = device("B");
    a.meta = { pdfHighlights: [highlight("hn-aaa111", 1, T1, { noteAt: T1 })] };
    a.notes = withNotes("body", [{ id: "hn-aaa111", label: "“p1”", text: "A" }]);
    b.meta = { pdfHighlights: [highlight("hn-bbb222", 2, T2, { noteAt: T2 })] };
    b.notes = withNotes("body", [{ id: "hn-bbb222", label: "“p2”", text: "B" }]);

    push(a, cloud); push(b, cloud); pull(a, cloud); push(a, cloud); pull(b, cloud);
    const settled = { a: a.notes, b: b.notes, cloud: cloud.notes, meta: JSON.stringify(cloud.meta) };
    push(a, cloud); pull(b, cloud); push(b, cloud); pull(a, cloud);

    must("a second round changes nothing on either device", () =>
      (a.notes === settled.a && b.notes === settled.b)
      || `A ${a.notes === settled.a ? "held" : "moved"}, B ${b.notes === settled.b ? "held" : "moved"}`);
    must("a second round changes nothing in the cloud", () =>
      (cloud.notes === settled.cloud && JSON.stringify(cloud.meta) === settled.meta)
      || "the cloud kept moving");
    must("both devices agree on the final text", () =>
      fence.readerNotesBody(a.notes) === fence.readerNotesBody(b.notes)
        && merge.parseHighlightNoteEntries(a.notes).length === merge.parseHighlightNoteEntries(b.notes).length
      || `A: ${JSON.stringify(a.notes)}\n     B: ${JSON.stringify(b.notes)}`);
  }

  // ── 9. An ordinary deck is untouched ───────────────────────────────────
  {
    const cloud = { notes: "# A normal note\n\nwith no highlights", meta: {} };
    const a = device("A", "# A normal note\n\nwith no highlights");
    must("a deck with no annotations grows no keys and moves nothing", () => {
      const pulled = pull(a, cloud);
      const pushed = push(a, cloud);
      // The push used to return null here and the deck's whole meta then went to
      // the cloud unmerged — see mergeDeckMeta. It reconciles every
      // deck now; what must stay true is that a deck with nothing on either side
      // grows no keys and reports `changed: false`, so no snapshot is rewritten.
      return (pulled.pdfHighlights === null && pushed && pushed.changed === false
        && !("pdfHighlights" in a.meta) && !("deletedHighlightIds" in a.meta))
        || `meta: ${JSON.stringify(a.meta)}, push: ${JSON.stringify(pushed)}`;
    });

    // ── 9b. The rest of the meta bag ────────────────────────────────────
    //
    // decks.meta is ONE JSONB column shared by six unrelated features, and
    // pushDeckRowsToCloud sends it whole — so a device that pushed without
    // having pulled overwrote every key in it. The highlights were merged and
    // nothing else was, which is why the worst case is a paper attached on one
    // device disappearing on the next push from another: the annotations
    // survive and the document they are coordinates INTO does not.
    // The reading log (src/stats/reading-log.js): how long each chapter took,
    // one entry per device. Two devices reading the same book each push their
    // own; neither push may take the other's minutes away, and the pull that
    // follows brings both.
    must("two devices' reading logs both survive each other's push and pull", () => {
      const entry = (ms, last) => ({ ms, tpMs: 0, units: ms / 300, tpUnits: 0, first: 1, last, done: 0 });
      const log = (id, ms, last) => ({ v: 1, resetAt: {}, devices: {}, parts: { notes: { chapters: { "one#1": { title: "One", index: 0, units: 900, dev: { [id]: entry(ms, last) } } } } } });
      const cloud = { notes: "", meta: { readingLog: log("phone", 600000, 100) } };
      const mine = { notes: "", meta: { readingLog: log("laptop", 300000, 200) } };
      const pushed = docSync.reconcileDeckBeforePush(mine, cloud);
      const devs = Object.keys(pushed?.meta?.readingLog?.parts?.notes?.chapters?.["one#1"]?.dev || {}).sort().join();
      if (devs !== "laptop,phone") return `the push kept ${devs || "nothing"}`;
      const pulled = docSync.mergeDeckMeta(pushed.meta, { readingLog: log("phone", 900000, 300) }, { prefer: "cloud" });
      const dev = pulled.readingLog.parts.notes.chapters["one#1"].dev;
      return (dev.phone.ms === 900000 && dev.laptop.ms === 300000) || `the pull kept ${JSON.stringify(dev)}`;
    });
    must("a paper attached on the other device survives this one's push", () => {
      const cloud = { notes: "", meta: { pdf: { name: "paper.pdf", sha256: "abc", pages: 12 } } };
      const mine = { notes: "", meta: {} };
      const r = docSync.reconcileDeckBeforePush(mine, cloud);
      return r?.meta?.pdf?.sha256 === "abc" || `meta.pdf is ${JSON.stringify(r?.meta?.pdf)}`;
    });
    must("...and so do a bookmark, a link id, a category and an anchor", () => {
      const cloud = {
        notes: "",
        meta: {
          bookmark: { offset: 4, at: 200 },
          linkIds: ["ld_laptop"],
          quickNoteCategories: [{ id: "qc_1", name: "Optics", color: "#fff" }],
          noteAnchors: { c1: { text: "somewhere" } }
        }
      };
      const mine = { notes: "", meta: { linkIds: ["ld_phone"] } };
      const r = docSync.reconcileDeckBeforePush(mine, cloud);
      const lost = [];
      if (r?.meta?.bookmark?.at !== 200) lost.push("bookmark");
      if ((r?.meta?.linkIds || []).join(",") !== "ld_laptop,ld_phone") lost.push("linkIds");
      if ((r?.meta?.quickNoteCategories || []).length !== 1) lost.push("quickNoteCategories");
      if (!r?.meta?.noteAnchors?.c1) lost.push("noteAnchors");
      return !lost.length || `clobbered: ${lost.join(", ")}`;
    });
    must("...and the reader's place is settled by its own stamp, not by who pushed", () => {
      const cloud = { notes: "", meta: { readingPosition: { offset: 900, at: 300 } } };
      const mine = { notes: "", meta: { readingPosition: { offset: 10, at: 100 } } };
      const r = docSync.reconcileDeckBeforePush(mine, cloud);
      // The cloud's is newer by `at`, so it wins even though this device is the
      // one doing the pushing. The reverse pair has to go the other way.
      const back = docSync.reconcileDeckBeforePush(
        { notes: "", meta: { readingPosition: { offset: 10, at: 400 } } }, cloud);
      return (r?.meta?.readingPosition?.offset === 900 && back?.meta?.readingPosition?.offset === 10)
        || `kept ${r?.meta?.readingPosition?.offset} then ${back?.meta?.readingPosition?.offset}`;
    });

    // ── ...and the paper and the notebook each keep their own ──────────────
    //
    // A deck has TWO documents with two page counts, and they had one
    // readingPosition between them: scrolling the PDF wrote over the notebook's
    // page and scrolling the notebook wrote over the paper's, so a cold open
    // landed on whichever surface was scrolled last. The sibling keys are the
    // fix, and this is the case that fails under the obvious alternative — one
    // nested bag under readingPosition — because mergeDeckMeta settles that key
    // by its single `at` and does not look inside the anchor.
    must("two devices moving DIFFERENT documents' positions do not lose each other's", () => {
      // The laptop read the paper; the phone wrote in the notebook.
      const cloud = { notes: "", meta: { readingPositionPdf: { offset: 12, pdfPage: 12, at: 300 } } };
      const phone = { notes: "", meta: { readingPositionNotebook: { offset: 4, pdfPage: 4, at: 200 } } };
      const r = docSync.reconcileDeckBeforePush(phone, cloud);
      return (r?.meta?.readingPositionPdf?.pdfPage === 12 && r?.meta?.readingPositionNotebook?.pdfPage === 4)
        || `pdf=${JSON.stringify(r?.meta?.readingPositionPdf)} notebook=${JSON.stringify(r?.meta?.readingPositionNotebook)}`;
    });
    must("...and each is settled by its own stamp, exactly as the shared one is", () => {
      const cloud = { notes: "", meta: { readingPositionNotebook: { offset: 9, at: 300 } } };
      const older = docSync.reconcileDeckBeforePush({ notes: "", meta: { readingPositionNotebook: { offset: 1, at: 100 } } }, cloud);
      const newer = docSync.reconcileDeckBeforePush({ notes: "", meta: { readingPositionNotebook: { offset: 1, at: 400 } } }, cloud);
      return (older?.meta?.readingPositionNotebook?.offset === 9 && newer?.meta?.readingPositionNotebook?.offset === 1)
        || `kept ${older?.meta?.readingPositionNotebook?.offset} then ${newer?.meta?.readingPositionNotebook?.offset}`;
    });
    // The rule that is easy to lose: a key with no entry in mergeDeckMeta's loop
    // falls through to `prefer`, which on the push is "local" — so the pushing
    // device would always win, silently, which is the fault that loop exists to
    // fix. Asked by giving the CLOUD the only copy.
    must("...and a device with no position of its own does not erase the other's", () => {
      const cloud = { notes: "", meta: { readingPositionPdf: { offset: 20, at: 500 }, readingPositionNotebook: { offset: 3, at: 500 } } };
      const r = docSync.reconcileDeckBeforePush({ notes: "", meta: {} }, cloud);
      return (r?.meta?.readingPositionPdf?.offset === 20 && r?.meta?.readingPositionNotebook?.offset === 3)
        || `got ${JSON.stringify(r?.meta)}`;
    });
    must("...and a deck that has never had one grows no empty key", () => {
      const r = docSync.reconcileDeckBeforePush({ notes: "", meta: {} }, { notes: "", meta: {} });
      return (!("readingPositionPdf" in (r?.meta || {})) && !("readingPositionNotebook" in (r?.meta || {})))
        || `got ${JSON.stringify(r?.meta)}`;
    });

    // ── The rule two places now share ──────────────────────────────────────
    //
    // deckSnapshot() takes meta.readingPosition from the in-memory NOTES anchor
    // whenever the deck key matches — and nothing clears that anchor when the
    // reader leaves the notes, so a deck read in the notes and then in the
    // document kept writing the stale notes anchor over the document position on
    // every autosave, and so on every sync. Settled by `at` now, through the
    // rule betterReadingPosition already applied between the two stores.
    {
      const readingPosition = await load("src/notes/reading-position.js");
      must("the later of two positions wins", () =>
        readingPosition.newerReadingPosition({ offset: 1, at: 100 }, { offset: 2, at: 200 })?.offset === 2
        || "the older position won");
      must("...whichever side it is given on", () =>
        readingPosition.newerReadingPosition({ offset: 2, at: 200 }, { offset: 1, at: 100 })?.offset === 2
        || "the answer depended on argument order");
      must("...a position with no stamp loses to one that has one", () =>
        readingPosition.newerReadingPosition({ offset: 1 }, { offset: 2, at: 1 })?.offset === 2
        || "an unstamped position beat a stamped one");
      must("...and either one alone is the answer", () =>
        (readingPosition.newerReadingPosition(null, { offset: 5, at: 1 })?.offset === 5
          && readingPosition.newerReadingPosition({ offset: 6, at: 1 }, null)?.offset === 6
          && readingPosition.newerReadingPosition(null, null) === null)
        || "a lone position was dropped");
    }

    // ── A bookmark on a paper is the same key, a different shape ──────────
    //
    // The bookmark stopped being notes-only when the sync took over saving it:
    // on the Document view it carries { pdfPage, ratio } instead of a character
    // offset (see buildBookmarkAnchor in src/notes/bookmark.js). Nothing in the
    // merge had to change for that, and this is the case that says so — the
    // rule above compares `.at` and never looks inside the anchor, so a page on
    // one device and an offset on another are settled by when the reader was
    // there, exactly as two offsets are.
    must("...including one that names a page rather than a character", () => {
      const cloud = { notes: "", meta: { bookmark: { offset: 3, pdfPage: 3, ratio: 0.25, text: "Page 3", at: 200 } } };
      const mine = { notes: "", meta: {} };
      const r = docSync.reconcileDeckBeforePush(mine, cloud);
      const kept = r?.meta?.bookmark;
      if (kept?.pdfPage !== 3) return `pdfPage is ${kept?.pdfPage}`;
      if (kept?.ratio !== 0.25) return `ratio is ${kept?.ratio}`;
      return true;
    });
    must("...and a newer page beats an older offset, and the other way round", () => {
      // The two devices are reading the same deck on different surfaces — one
      // has the paper open, one the notes. Whoever was there LAST wins, which
      // is the only rule either shape has ever been settled by.
      const cloudNotes = { bookmark: { offset: 4200, source: "a line", at: 100 } };
      const minePage = { notes: "", meta: { bookmark: { offset: 7, pdfPage: 7, ratio: 0.5, at: 900 } } };
      const newer = docSync.reconcileDeckBeforePush(minePage, { notes: "", meta: cloudNotes });
      if (newer?.meta?.bookmark?.pdfPage !== 7) return `the newer page lost: ${JSON.stringify(newer?.meta?.bookmark)}`;
      const cloudPage = { bookmark: { offset: 7, pdfPage: 7, ratio: 0.5, at: 900 } };
      const mineOlder = { notes: "", meta: { bookmark: { offset: 4200, source: "a line", at: 100 } } };
      const older = docSync.reconcileDeckBeforePush(mineOlder, { notes: "", meta: cloudPage });
      if (older?.meta?.bookmark?.pdfPage !== 7) return `the newer page lost on the other side: ${JSON.stringify(older?.meta?.bookmark)}`;
      // ...and the pull, where the preference is the other way, must agree.
      const pulled = docSync.mergeDeckMeta(cloudPage, { bookmark: { offset: 4200, at: 100 } }, { prefer: "cloud" });
      return pulled.bookmark?.pdfPage === 7 || `the pull kept ${JSON.stringify(pulled.bookmark)}`;
    });
    // A deck can carry two documents now (src/documents/doc-slot.js), and the
    // second one has to be as undeletable as the first. A device that has not
    // opened the Write tab since the notebook moved out of meta.pdf sends a meta
    // with no `notebook` key at all — and an absent key must never take a paper
    // full of somebody's handwriting off the other device.
    must("a notebook the other side has never heard of is not deleted by it", () => {
      const notebook = { name: "handwritten-notes.pdf", pages: 4, paper: "grid", notebook: true };
      const up = docSync.mergeDeckMeta({}, { notebook }, { prefer: "local" });
      if (up.notebook?.pages !== 4) return `the push lost it: ${JSON.stringify(up.notebook)}`;
      const down = docSync.mergeDeckMeta({}, { notebook }, { prefer: "cloud" });
      if (down.notebook?.pages !== 4) return `the pull lost it: ${JSON.stringify(down.notebook)}`;
      // ...and the two documents do not displace each other.
      const both = docSync.mergeDeckMeta(
        { pdf: { name: "preprint.pdf", sha256: "aaa" } }, { notebook }, { prefer: "local" });
      return (both.pdf?.sha256 === "aaa" && both.notebook?.pages === 4)
        || `a deck with both kept ${JSON.stringify({ pdf: both.pdf, notebook: both.notebook })}`;
    });

    // The strokes and blocks of both documents share one array each, told apart
    // by a `doc` field. The merge is by id and knows nothing about the field,
    // which is the whole reason a second array was not worth having — so what
    // this asks is that the field SURVIVES a round trip through it.
    must("...and each mark still says which of the two papers it is on", () => {
      const merged = docSync.mergeDocumentAnnotations({
        cloudNotes: "",
        cloudMeta: { pdfHighlights: [{ id: "hn-cloud", page: 1, kind: "ink", doc: "notebook", at: 200 }] },
        localNotes: "",
        localMeta: { pdfHighlights: [{ id: "hn-local", page: 1, kind: "text", at: 100 }] },
        body: "local"
      });
      const byId = new Map((merged.pdfHighlights || []).map((record) => [record.id, record]));
      if (byId.size !== 2) return `${byId.size} record(s) after the merge`;
      if (byId.get("hn-cloud")?.doc !== "notebook") return "the notebook's mark lost the paper it was on";
      if ("doc" in (byId.get("hn-local") || {})) return "the deck's own mark was given a paper it is not on";
      return true;
    });

    must("...while a key only this device knows about still goes up", () => {
      const r = docSync.reconcileDeckBeforePush(
        { notes: "", meta: { pdf: { name: "mine.pdf", sha256: "zzz" } } }, { notes: "", meta: {} });
      return r?.meta?.pdf?.sha256 === "zzz" || `meta.pdf is ${JSON.stringify(r?.meta?.pdf)}`;
    });
    must("...and the pull is the same story with the sides swapped", () => {
      // The pull's meta was `{ ...cloudMeta }` with linkIds unioned back on, so a
      // bookmark set on this device while offline, or a paper attached here and
      // not yet pushed, was destroyed by the next pull exactly as the push
      // destroyed the other device's. Same rules, preference the other way.
      const merged = docSync.mergeDeckMeta(
        { bookmark: { offset: 4, at: 100 }, quickNoteCategories: [{ id: "qc_1", name: "Theirs" }] },
        { pdf: { name: "mine.pdf" }, bookmark: { offset: 9, at: 500 }, quickNoteCategories: [{ id: "qc_2", name: "Mine" }] },
        { prefer: "cloud" });
      const lost = [];
      if (!merged.pdf) lost.push("pdf");
      // Newer by its own stamp, and this device's — the cloud being the side we
      // are pulling from does not make it right about when the reader was there.
      if (merged.bookmark?.offset !== 9) lost.push("bookmark");
      if ((merged.quickNoteCategories || []).length !== 2) lost.push("quickNoteCategories");
      return !lost.length || `lost on the pull: ${lost.join(", ")}`;
    });
    must("...and identical meta in a different key order is not a change", () => {
      // `changed` is what decides whether every deck's snapshot gets rewritten on
      // every sync, and the merge rebuilds the bag by spreading — so comparing it
      // with a plain JSON.stringify compares the KEY ORDER too. The two sides come
      // from different places (a JSONB column off the network, a snapshot out of
      // IndexedDB), so identical content in a different order is the ordinary
      // case. Getting this wrong is pure quota churn on the device with the least
      // of it.
      const r = docSync.reconcileDeckBeforePush(
        { notes: "# plain", meta: { linkIds: ["a"], readingPosition: { at: 1, offset: 2 } } },
        { notes: "# plain", meta: { readingPosition: { offset: 2, at: 1 }, linkIds: ["a"] } });
      return r?.changed === false || `changed=${r?.changed}, meta ${JSON.stringify(r?.meta)}`;
    });
    must("...and a row with no notes column is still refused outright", () => {
      // The slim index row. Merging against a column it has never seen would
      // delete that column; the caller must skip the deck rather than push.
      const r = docSync.reconcileDeckBeforePush({ notes: "x", meta: {} }, { meta: {} });
      return r === null || `merged against a row with no body: ${JSON.stringify(r)}`;
    });

    // ── 9c. Clearing a note has to stick ────────────────────────────────
    //
    // An empty side used to mean "adopt the other side's text" unconditionally,
    // which is right when this device has never seen the note and wrong when it
    // deleted it — and a note you cleared came back on every sync for ever.
    must("a note cleared here is not restored by the cloud's copy", () => {
      const id = "hn-ddd444";
      const theirs = withNotes("body", [{ id, label: "“x”", text: "the old note" }]);
      const out = docSync.mergeDocumentAnnotations({
        cloudNotes: theirs,
        cloudMeta: { pdfHighlights: [{ id, at: 1, noteAt: 100 }] },
        localNotes: "body",
        localMeta: { pdfHighlights: [{ id, at: 1, noteAt: 200 }] },
        body: "local"
      });
      const kept = merge.parseHighlightNoteEntries(out.notes).find((e) => e.id === id);
      return !kept || `restored ${JSON.stringify(kept.text)}`;
    });
    must("...but one this device has never seen is still adopted", () => {
      const id = "hn-eee555";
      const theirs = withNotes("body", [{ id, label: "“x”", text: "written there" }]);
      const out = docSync.mergeDocumentAnnotations({
        cloudNotes: theirs,
        cloudMeta: { pdfHighlights: [{ id, at: 1, noteAt: 100 }] },
        localNotes: "body",
        // No noteAt at all — this device made the highlight and never wrote on
        // it, which reads as older than one that has a stamp.
        localMeta: { pdfHighlights: [{ id, at: 1 }] },
        body: "local"
      });
      const kept = merge.parseHighlightNoteEntries(out.notes).find((e) => e.id === id);
      return kept?.text === "written there" || `adopted ${JSON.stringify(kept?.text)}`;
    });
    must("...and a note written after the clear wins over the clear", () => {
      const id = "hn-fff666";
      const theirs = withNotes("body", [{ id, label: "“x”", text: "written after" }]);
      const out = docSync.mergeDocumentAnnotations({
        cloudNotes: theirs,
        cloudMeta: { pdfHighlights: [{ id, at: 1, noteAt: 300 }] },
        localNotes: "body",
        localMeta: { pdfHighlights: [{ id, at: 1, noteAt: 200 }] },
        body: "local"
      });
      const kept = merge.parseHighlightNoteEntries(out.notes).find((e) => e.id === id);
      return kept?.text === "written after" || `kept ${JSON.stringify(kept?.text)}`;
    });

    must("a <mark> note with no record anywhere keeps both texts", () => {
      const mine = withNotes("body", [{ id: "hn-ccc333", label: "“x”", text: "typed here" }]);
      const theirs = withNotes("body", [{ id: "hn-ccc333", label: "“x”", text: "typed there" }]);
      const out = docSync.mergeDocumentAnnotations({ cloudNotes: theirs, localNotes: mine, body: "cloud" });
      const text = merge.parseHighlightNoteEntries(out.notes)[0].text;
      return (text.includes("typed here") && text.includes("typed there")) || `kept only ${JSON.stringify(text)}`;
    });
  }

  // ── ...and does the deck they live on ever get SAVED? ───────────────────
  //
  // A paper's annotations are the one deck shape that is empty by every other
  // measure: no cards, and a body that is empty because the PDF is the
  // document. saveDeckToLibrary knows that (deckPayloadHasContent answers true
  // for meta.pdf) and the autosave timer asks it — but the flush that runs on
  // NAVIGATION restated the predicate as `!masterCards.length &&
  // !notes.trim()`, which is true of every PDF deck. So it cleared the armed
  // timer, returned without saving, and the highlights of the last 400ms went
  // with the deck being left. That is a merge that never gets the chance to
  // happen, which is why it is asserted here.
  //
  // Two questions, because passing one is not passing the other: does the
  // shared predicate still recognise a paper, and is the flush still asking it
  // rather than spelling it out again?
  {
    const snapshotSrc = readFileSync(path.join(ROOT, "src/storage/deck-snapshot.js"), "utf8");
    const hasContent = new Function(
      `${snapshotSrc.match(/export function deckPayloadHasContent[\s\S]*?\n}/)[0].replace(/^export /, "")}
       return deckPayloadHasContent;`
    )();

    must("a PDF deck with no cards and no body still counts as content", () =>
      hasContent({ cards: [], notes: "", meta: { pdf: { name: "paper.pdf" } } }) === true
      || "deckPayloadHasContent called a paper empty");

    must("...and so does one whose first paper was removed, leaving the others", () =>
      hasContent({ cards: [], notes: "", meta: { pdfs: [{ id: "pdf-2", name: "q.pdf" }] } }) === true
      || "deckPayloadHasContent called a deck with papers in meta.pdfs empty");

    must("a deck with nothing at all still counts as empty", () =>
      hasContent({ cards: [], notes: "   ", meta: {} }) === false
      || "deckPayloadHasContent called an empty deck full");

    // The predicate gates the LOAD as well as the save, so a notebook written by
    // the build before Handwritten Notes moved onto real paper has to pass it or
    // it reports itself corrupted with every stroke intact in the file. It has no
    // cards, no note and no document — `meta.pages` is the only thing in it.
    must("an older notebook, whose pages are all it has, still counts as content", () =>
      hasContent({ cards: [], notes: "", meta: { pages: [{ id: "hp-1", ink: [] }] } }) === true
      || "deckPayloadHasContent called a legacy notebook empty — it would refuse to load");

    must("...but an empty page list does not make an empty deck full", () =>
      hasContent({ cards: [], notes: "", meta: { pages: [] } }) === false
      || "deckPayloadHasContent counted a zero-page notebook as content");

    const storeSrc = readFileSync(path.join(ROOT, "src/storage/deck-store.js"), "utf8");
    // Comments stripped: the entry in tools/split-parity.mjs and the comment in
    // the function itself both NAME the predicate that was there, and a check
    // that fails on its own explanation is a check nobody keeps.
    const flush = storeSrc.match(/export async function flushPendingDeckAutosave[\s\S]*?\n}/)[0]
      .replace(/^[^\S\n]*\/\/.*$/gm, "");
    must("the navigation flush asks the shared predicate", () =>
      /deckHasNothingToSave\(\)/.test(flush)
      || "flushPendingDeckAutosave does not call deckHasNothingToSave()");
    must("...and does not spell out a second one", () =>
      !/masterCards\.length|notes\.trim\(\)/.test(flush)
      || "flushPendingDeckAutosave restates the save predicate — the two will drift again");
  }

  // ── ...and does the save it gets ever COUNT as a change? ────────────────
  //
  // The sibling of the block above, one step further along the same pipe, and
  // the reported failure was the same sentence with a different verb: "there's a
  // sync issue even if I'm drawing something in device A and sync the same is
  // not being reflected in multi device."
  //
  // A save that happens is not a save that syncs. finishSaveDeckToLibrary only
  // advances the deck's updatedAt when deckContentMatches says the snapshot
  // differs from the last one, and the push gate is `updatedAt > lastSyncedAt`
  // — so a change that comparison cannot see is stored on the device, correctly,
  // for ever, and never sent anywhere. No error, no warning, nothing to notice.
  //
  // meta.pdfHighlights was not read anywhere in that comparison. Ink is what
  // made it visible, because ink is the one annotation with nothing else to ride
  // on: a text highlight usually drags the reader's note into `notes`, which IS
  // compared, so it synced for a reason that had nothing to do with it being a
  // highlight. A stroke has no words by definition, and neither has a region, a
  // recolour, or a mark deleted before anything was written about it.
  //
  // Driven through the REAL module rather than a source-text extraction: this is
  // a question about what the app does, and every one of these cases answers the
  // wrong way against the code as it was.
  {
    const lib = await load("src/library/local-library.js");
    const { deckContentMatches } = lib;

    const inkMark = (id, at, extra = {}) => ({
      id, page: 1, kind: "ink", color: "yellow", text: "",
      ink: { v: 1, s: "AQID" }, quads: [{ page: 1, rect: [0, 0, 10, 10] }], at, ...extra
    });
    // A notebook deck as it actually reaches this comparison: no cards, no body
    // — the pages ARE the deck — so the marks are the only thing that can differ.
    const notebook = (marks) => ({
      deckTitle: "Lecture notes", deckCategory: null, notes: "", cards: [],
      meta: {
        notebook: { name: "hw.pdf", pages: 2, paper: "grid", notebook: true, paperV: 2, sha256: "abc" },
        pdfHighlights: marks
      }
    });

    must("a stroke drawn in a notebook counts as a change to the deck", () => {
      const before = notebook([inkMark("hn-aaa111", T1, { doc: "notebook" })]);
      const after = notebook([
        inkMark("hn-aaa111", T1, { doc: "notebook" }),
        inkMark("hn-bbb222", T2, { doc: "notebook" })
      ]);
      return deckContentMatches(before, after) === false
        || "the second stroke read as no change — updatedAt would not move and the deck would never push";
    });

    must("...and so does one drawn on the deck's own paper", () => {
      const paper = (marks) => ({
        deckTitle: "A preprint", deckCategory: null, notes: "", cards: [],
        meta: { pdf: { name: "p.pdf", pages: 9, sha256: "def" }, pdfHighlights: marks }
      });
      return deckContentMatches(paper([]), paper([inkMark("hn-ccc333", T1)])) === false
        || "a stroke on a paper read as no change";
    });

    must("...and erasing one", () => {
      const before = notebook([inkMark("hn-aaa111", T1), inkMark("hn-bbb222", T2)]);
      const after = notebook([inkMark("hn-aaa111", T1)]);
      return deckContentMatches(before, after) === false || "an erased stroke read as no change";
    });

    must("recolouring a mark counts, because the recolour bumps its `at`", () =>
      deckContentMatches(
        notebook([inkMark("hn-aaa111", T1)]),
        notebook([inkMark("hn-aaa111", T2, { color: "pink" })])
      ) === false || "a recolour read as no change");

    must("writing a note on a mark counts, on `noteAt` alone", () =>
      deckContentMatches(
        notebook([inkMark("hn-aaa111", T1)]),
        notebook([inkMark("hn-aaa111", T1, { noteAt: T2 })])
      ) === false || "a note written on a mark read as no change");

    // The other direction, and it matters just as much: every one of the cases
    // above would also pass if the comparison simply always said "changed",
    // which would push every deck in the library on every save for ever.
    must("a deck nobody drew on still reads as unchanged", () => {
      const marks = [inkMark("hn-aaa111", T1), inkMark("hn-bbb222", T2)];
      return deckContentMatches(notebook(marks), notebook(marks.map((m) => ({ ...m })))) === true
        || "an untouched notebook read as changed — it would push on every save";
    });

    must("...and neither does a page rebuilt without being touched", () => {
      // src/documents/pdf-ink.js returns an unchanged mark BY REFERENCE, keeping
      // its original `at`, precisely so a commit that rebuilds a page does not
      // out-rank the same mark edited on another device. Same object, same answer.
      const kept = inkMark("hn-aaa111", T1);
      return deckContentMatches(notebook([kept]), notebook([kept])) === true
        || "a rebuilt page read as changed";
    });

    must("an ordinary deck with no annotations is untouched by any of this", () => {
      const deck = (notes) => ({ deckTitle: "Cards", deckCategory: null, notes, cards: [], meta: {} });
      return (deckContentMatches(deck("a"), deck("a")) === true
        && deckContentMatches(deck("a"), deck("b")) === false)
        || "the annotation comparison changed what an ordinary deck reports";
    });
  }

  // ── ...and what happens to the page's records when the page is torn out ─
  //
  // Three faults, all of which reach the other device as "I deleted this and it
  // came back", and all of which are answered by the same two rules: renumber
  // BOTH arrays, and write a tombstone for every record you bury rather than for
  // the last one you looked at.
  //
  // Driven through the real modules. Both load in plain Node with the stubs
  // above — they are array-and-object work over `state.meta`, and the pdf.js
  // surface they import is only ever reached from a paint.
  {
    const state = (await load("src/core/state.js")).state;
    const { remapDocumentBlockPages, documentBlocks } = await load("src/documents/pdf-blocks.js");
    const { remapDocumentHighlightPages } = await load("src/documents/pdf-highlights.js");
    const { documentEntryMatches } = await load("src/documents/pdf-store.js");

    // Tearing out page 2 of a four-page notebook: page 2's records go, pages 3
    // and 4 come down one, page 1 does not move. The same closure the app uses.
    const afterTearOut = (record) => {
      const on = Number(record?.page) || 0;
      if (on === 2) return null;
      return on > 2 ? on - 1 : on;
    };

    // The Write tab is the surface, so the notebook is the active slot — which is
    // what decides whose records these are (src/documents/doc-slot.js).
    const onNotebook = (records, key) => {
      state.viewMode = "handwriting";
      state.meta = { [key]: records.map((r) => ({ ...r, doc: "notebook" })) };
    };
    const block = (id, page) => ({ id, page, x: 10, y: 10, w: 200, h: 80, kind: "text", md: id, at: T1 });
    const mark = (id, page) => ({
      id, page, kind: "ink", color: "yellow", text: "",
      ink: { v: 1, s: "AQID" }, quads: [{ page, rect: [0, 0, 10, 10] }], at: T1, doc: "notebook"
    });

    must("tearing out a page renumbers the BLOCKS on the pages below it", () => {
      onNotebook([block("bk-a", 1), block("bk-b", 3), block("bk-c", 4)], "pdfBlocks");
      remapDocumentBlockPages(afterTearOut);
      const pages = Object.fromEntries(documentBlocks().map((b) => [b.id, b.page]));
      return (pages["bk-a"] === 1 && pages["bk-b"] === 2 && pages["bk-c"] === 3)
        || `blocks landed on ${JSON.stringify(pages)} — a block below the gap still names the page it used to be on`;
    });

    must("...and buries the blocks that were ON it", () => {
      onNotebook([block("bk-a", 1), block("bk-gone", 2)], "pdfBlocks");
      remapDocumentBlockPages(afterTearOut);
      const live = documentBlocks().map((b) => b.id);
      return (!live.includes("bk-gone") && live.includes("bk-a"))
        || `blocks left alive: ${live.join(",")} — a block on the torn-out page survived onto the page that inherited its number`;
    });

    must("...with a tombstone for EVERY one of them, not just the last", () => {
      // The bug this is for: recordDeletedMetaId reads the bag off `meta` and
      // returns a fresh one, so a loop that kept its answer in a local and
      // assigned after the last iteration handed every step the same starting
      // bag. Three blocks on the torn page produced one tombstone, and the other
      // two came back from the other device on the very next merge.
      onNotebook([block("bk-x", 2), block("bk-y", 2), block("bk-z", 2), block("bk-keep", 1)], "pdfBlocks");
      remapDocumentBlockPages(afterTearOut);
      const buried = Object.keys(state.meta.deletedBlockIds || {}).sort();
      return JSON.stringify(buried) === JSON.stringify(["bk-x", "bk-y", "bk-z"])
        || `buried ${JSON.stringify(buried)} — the other blocks have no tombstone and will be re-adopted`;
    });

    must("the same is true of the marks on the page", () => {
      onNotebook([mark("hn-x", 2), mark("hn-y", 2), mark("hn-z", 2), mark("hn-keep", 3)], "pdfHighlights");
      remapDocumentHighlightPages(afterTearOut);
      const buried = Object.keys(state.meta.deletedHighlightIds || {}).sort();
      return JSON.stringify(buried) === JSON.stringify(["hn-x", "hn-y", "hn-z"])
        || `buried ${JSON.stringify(buried)} — an erased or torn-out mark with no tombstone comes back on the next sync`;
    });

    must("a renumbered block's `at` moves, so the renumber wins its own merge", () => {
      onNotebook([block("bk-b", 3)], "pdfBlocks");
      remapDocumentBlockPages(afterTearOut);
      // Compared against the clock rather than against T1: the fixtures' stamps
      // are abstract and sit in the future, so "newer than T1" would be a
      // question about the calendar. What the merge actually asks is whether the
      // record was re-stamped when it moved.
      const { at } = documentBlocks()[0];
      return (at !== T1 && Math.abs(at - Date.now()) < 60_000)
        || `the moved block still carries ${at} — the other device's copy, still on the old page, would win the merge`;
    });

    // ── ...and the bytes those page numbers are numbers INTO ────────────────
    //
    // A notebook is the one document this app rewrites: every add, tear-out and
    // change of rule mints a new file under the same store key. A device holding
    // the previous one has to notice, or it opens a page somebody tore out and
    // never stops.
    must("a local copy whose hash disagrees with the record is not the document", () =>
      documentEntryMatches({ sha256: "aaa" }, { sha256: "bbb" }) === false
      || "a stale notebook blob passed as the current one — the torn-out page stays for ever");

    must("...and one that agrees is", () =>
      documentEntryMatches({ sha256: "aaa" }, { sha256: "aaa" }) === true
      || "the current bytes were refused");

    must("...and a row from before hashing is left alone", () =>
      (documentEntryMatches({ }, { sha256: "bbb" }) === true
        && documentEntryMatches({ sha256: "aaa" }, { }) === true)
      || "an unhashed row was thrown away on no evidence");
  }

  // ── Where a paper's bytes are, across a merge ─────────────────────────────
  //
  // "The pdfs are not syncing multi device." Two of the reasons were here. A
  // document record is taken whole from one side of a merge, so a device that
  // never saw an upload finish carried the bucket key away with its copy. And
  // the change detector fingerprinted only the first paper's page count and
  // hash, so a second paper attached to a deck — or a key recorded once an
  // upload landed — never moved updatedAt and never left the device at all.
  {
    const { deckContentMatches } = await load("src/library/local-library.js");
    const KEY = "recall/primary/" + "a".repeat(64) + ".pdf";
    const paper = { name: "p.pdf", pages: 4, sha256: "a".repeat(64) };

    must("a key the other side recorded survives the merge when both describe the same bytes", () => {
      const merged = docSync.mergeDeckMeta({ pdf: { ...paper, s3Key: KEY } }, { pdf: { ...paper } }, { prefer: "local" });
      return merged.pdf?.s3Key === KEY || `the key was dropped: ${JSON.stringify(merged.pdf)}`;
    });

    must("...in the multi-PDF regime too, for each paper by id", () => {
      const cloud = { pdfs: [{ ...paper, id: "primary", at: 5 }, { id: "pdf-2", name: "q.pdf", sha256: "b".repeat(64), s3Key: "recall/pdf-2/x.pdf", at: 5 }] };
      const local = { pdfs: [{ ...paper, id: "primary", at: 9, label: "renamed" }, { id: "pdf-2", name: "q.pdf", sha256: "b".repeat(64), at: 9 }] };
      local.pdfs[0].s3Key = KEY;
      const merged = docSync.mergeDeckMeta(cloud, local, { prefer: "cloud" });
      const second = merged.pdfs.find((entry) => entry.id === "pdf-2");
      if (second?.s3Key !== "recall/pdf-2/x.pdf") return `pdf-2 lost its key: ${JSON.stringify(second)}`;
      if (merged.pdfs.find((entry) => entry.id === "primary")?.label !== "renamed") return "the newer record did not win the rest";
      return merged.pdf?.s3Key === KEY || "the meta.pdf mirror did not carry the primary's key";
    });

    // ── The order the reader arranged the papers in ────────────────────────
    //
    // meta.pdfOrder, written by dragging in the PDF panel (pdf-switcher.js). The merge rebuilds
    // meta.pdfs in whichever side's order it met first, so the arrangement
    // has to be its own stamped value, settled by which was made last.
    const multi = await load("src/documents/pdf-multi.js");
    const twoPapers = () => [{ ...paper, id: "primary", at: 5 }, { id: "pdf-2", name: "q.pdf", sha256: "b".repeat(64), at: 5 }, { id: "pdf-3", name: "r.pdf", sha256: "d".repeat(64), at: 5 }];

    must("deckPdfs lists the papers in the arranged order, with any it does not name after them", () => {
      const ids = multi.deckPdfs({ pdfs: twoPapers(), pdfOrder: { ids: ["pdf-3", "gone", "primary"], at: 7 } }).map((entry) => entry.id).join(",");
      return ids === "pdf-3,primary,pdf-2" || `got ${ids}`;
    });

    must("...and in attach order when nobody has arranged them", () => {
      const ids = multi.deckPdfs({ pdfs: twoPapers() }).map((entry) => entry.id).join(",");
      return ids === "primary,pdf-2,pdf-3" || `got ${ids}`;
    });

    must("the newer arrangement wins the merge, from either side and whichever side is preferred", () => {
      const older = { ids: ["pdf-2", "primary", "pdf-3"], at: T1 };
      const newer = { ids: ["pdf-3", "pdf-2", "primary"], at: T2 };
      for (const prefer of ["local", "cloud"]) {
        const a = docSync.mergeDeckMeta({ pdfs: twoPapers(), pdfOrder: newer }, { pdfs: twoPapers(), pdfOrder: older }, { prefer });
        const b = docSync.mergeDeckMeta({ pdfs: twoPapers(), pdfOrder: older }, { pdfs: twoPapers(), pdfOrder: newer }, { prefer });
        if (a.pdfOrder?.at !== T2 || b.pdfOrder?.at !== T2) return `prefer=${prefer}: ${JSON.stringify([a.pdfOrder, b.pdfOrder])}`;
        const listed = multi.deckPdfs(a).map((entry) => entry.id).join(",");
        if (listed !== "pdf-3,pdf-2,primary") return `merged deck lists ${listed}`;
      }
      return true;
    });

    must("...and an arrangement on one device survives a rename on the other", () => {
      const cloud = { pdfs: twoPapers().map((entry) => entry.id === "pdf-2" ? { ...entry, label: "Chapter 2", at: T3 } : entry) };
      const local = { pdfs: twoPapers(), pdfOrder: { ids: ["pdf-2", "pdf-3", "primary"], at: T2 } };
      const merged = docSync.mergeDeckMeta(cloud, local, { prefer: "cloud" });
      const listed = multi.deckPdfs(merged).map((entry) => `${entry.id}${entry.label ? `=${entry.label}` : ""}`).join(",");
      return listed === "pdf-2=Chapter 2,pdf-3,primary" || `got ${listed}`;
    });

    // ── The reader's own contents for each PDF ─────────────────────────────
    //
    // meta.pdfUserToc (src/documents/pdf-toc.js): bookmarks and a rearranged
    // contents, one stamped arrangement per pdf id. Without its own rule the
    // key would fall to the spread, and the pushing device would win whatever
    // was made last.
    const toc = (at, title) => ({ at, pages: 3, entries: [{ id: "bm-1", t: title, p: 2, r: 0.4, d: 0, b: 1 }] });

    must("the newer contents arrangement wins per PDF, from either side and whichever side is preferred", () => {
      for (const prefer of ["local", "cloud"]) {
        const a = docSync.mergeDeckMeta({ pdfUserToc: { primary: toc(T2, "new") } }, { pdfUserToc: { primary: toc(T1, "old") } }, { prefer });
        const b = docSync.mergeDeckMeta({ pdfUserToc: { primary: toc(T1, "old") } }, { pdfUserToc: { primary: toc(T2, "new") } }, { prefer });
        if (a.pdfUserToc?.primary?.entries?.[0]?.t !== "new" || b.pdfUserToc?.primary?.entries?.[0]?.t !== "new") return `prefer=${prefer}: ${JSON.stringify([a.pdfUserToc, b.pdfUserToc])}`;
      }
      return true;
    });

    must("...each PDF's arrangement is settled on its own, and one that only one side has is kept", () => {
      const merged = docSync.mergeDeckMeta(
        { pdfUserToc: { primary: toc(T3, "cloud primary"), "pdf-2": toc(T1, "cloud second") } },
        { pdfUserToc: { "pdf-2": toc(T2, "local second"), "pdf-3": toc(T1, "local third") } },
        { prefer: "cloud" }
      );
      const titles = ["primary", "pdf-2", "pdf-3"].map((id) => merged.pdfUserToc?.[id]?.entries?.[0]?.t).join(",");
      return titles === "cloud primary,local second,local third" || `got ${titles}`;
    });

    must("...and a reset is a stamped value that beats an older arrangement on the other device", () => {
      const merged = docSync.mergeDeckMeta({ pdfUserToc: { primary: toc(T1, "old") } }, { pdfUserToc: { primary: { at: T2, reset: 1 } } }, { prefer: "cloud" });
      return (merged.pdfUserToc?.primary?.reset === 1 && !merged.pdfUserToc.primary.entries) || JSON.stringify(merged.pdfUserToc);
    });

    // ── Removing the deck's FIRST paper, or its ONLY one ───────────────────
    //
    // Both used to be refused (removePdfFromDeck), so the merge never had to
    // honour them. It does now: the removal's tombstone has to beat a device
    // that still carries the paper — including one that has only ever known
    // the bare meta.pdf, which the old "a side that has one wins" rule would
    // have handed straight back.
    const iso = (ms) => new Date(ms).toISOString();
    must("a removed first paper stays removed against a device that still has it", () => {
      const local = { pdfs: [{ id: "pdf-2", name: "q.pdf", sha256: "b".repeat(64), at: T1 }], deletedPdfIds: { primary: iso(T2) } };
      const cloud = { pdf: { ...paper, at: T1 }, pdfs: [{ ...paper, id: "primary", at: T1 }, { id: "pdf-2", name: "q.pdf", sha256: "b".repeat(64), at: T1 }] };
      for (const prefer of ["local", "cloud"]) {
        const merged = docSync.mergeDeckMeta(cloud, local, { prefer });
        const ids = multi.deckPdfs(merged).map((entry) => entry.id).join(",");
        if (ids !== "pdf-2" || merged.pdf) return `prefer=${prefer}: ${ids}, meta.pdf=${JSON.stringify(merged.pdf)}`;
      }
      return true;
    });

    must("a removed only paper stays removed, even against a device that knows only the bare meta.pdf", () => {
      const local = { pdfs: [], deletedPdfIds: { primary: iso(T2) } };
      const cloud = { pdf: { ...paper, at: T1 } };
      for (const prefer of ["local", "cloud"]) {
        const merged = docSync.mergeDeckMeta(cloud, local, { prefer });
        if (merged.pdf || multi.deckPdfs(merged).length) return `prefer=${prefer}: came back as ${JSON.stringify(merged.pdf || merged.pdfs)}`;
        if (!Array.isArray(merged.pdfs)) return `prefer=${prefer}: the empty list was dropped, so the next merge would use the old rule`;
        // ...and the next merge, against the same stale copy, still agrees.
        const again = docSync.mergeDeckMeta(cloud, merged, { prefer });
        if (again.pdf || multi.deckPdfs(again).length) return `prefer=${prefer}: second merge resurrected it`;
      }
      return true;
    });

    must("...while a paper attached again after the removal survives it", () => {
      const local = { pdfs: [{ ...paper, id: "primary", name: "new.pdf", at: T3 }], pdf: { ...paper, name: "new.pdf", at: T3 }, deletedPdfIds: { primary: iso(T2) } };
      const cloud = { pdfs: [], deletedPdfIds: { primary: iso(T2) } };
      const merged = docSync.mergeDeckMeta(cloud, local, { prefer: "cloud" });
      return (merged.pdf?.name === "new.pdf" && multi.deckPdfs(merged).length === 1) || `got ${JSON.stringify(merged.pdfs)}`;
    });

    must("withDeckPdfs keeps an empty list when asked, and mirrors meta.pdf only while the primary is there", () => {
      const emptied = multi.withDeckPdfs({ pdf: { ...paper }, pdfs: [{ ...paper, id: "primary" }] }, [], { keepEmpty: true });
      if (!Array.isArray(emptied.pdfs) || emptied.pdfs.length || emptied.pdf) return `emptied: ${JSON.stringify(emptied)}`;
      const dropped = multi.withDeckPdfs({ pdf: { ...paper }, pdfs: [{ ...paper, id: "primary" }, { id: "pdf-2", name: "q.pdf" }] }, [{ id: "pdf-2", name: "q.pdf" }]);
      return (!dropped.pdf && dropped.pdfs.length === 1) || `dropped: ${JSON.stringify(dropped)}`;
    });

    must("a reorder alone counts as a change to sync", () => {
      const base = { deckTitle: "t", notes: "", cards: [], meta: { pdfs: twoPapers() } };
      const moved = { ...base, meta: multi.withPdfOrder(base.meta, ["pdf-2", "primary", "pdf-3"]) };
      if (!deckContentMatches(base, { ...base, meta: { ...base.meta } })) return "the fixture does not even match itself";
      return deckContentMatches(base, moved) === false || "the reordered deck matched the old one, so it would never be pushed";
    });

    must("...and for a notebook", () => {
      const nb = { name: "n.pdf", pages: 2, notebook: true, sha256: "c".repeat(64) };
      const merged = docSync.mergeDeckMeta({ notebook: { ...nb } }, { notebook: { ...nb, s3Key: "recall/notebook/k.pdf" } }, { prefer: "cloud" });
      return merged.notebook?.s3Key === "recall/notebook/k.pdf" || `dropped: ${JSON.stringify(merged.notebook)}`;
    });

    // ── The move into the bucket, as the merge sees it ─────────────────────
    //
    // `retiredLocators` says an old Drive or Supabase copy is done. A device
    // that never saw the move holds the record without it; if that copy wins,
    // the marker has to come across anyway, or the paper is offered for moving
    // again for ever.
    const oldPath = "uid/pdfs/x/paper.pdf";

    must("a retired old location survives the merge whichever copy wins", () => {
      const moved = { ...paper, id: "primary", at: 5, path: oldPath, s3Key: KEY, retiredLocators: { path: oldPath } };
      const stale = { ...paper, id: "primary", at: 9, path: oldPath, label: "renamed" };
      const merged = docSync.mergeDeckMeta({ pdfs: [moved] }, { pdfs: [stale] }, { prefer: "local" });
      const entry = merged.pdfs.find((row) => row.id === "primary");
      if (entry?.label !== "renamed") return "the newer record did not win the rest";
      return entry?.retiredLocators?.path === oldPath || `the marker was dropped: ${JSON.stringify(entry)}`;
    });

    must("...in the single-paper form and the notebook too", () => {
      const single = docSync.mergeDeckMeta(
        { pdf: { ...paper, path: oldPath, retiredLocators: { path: oldPath } } },
        { pdf: { ...paper, path: oldPath } },
        { prefer: "local" }
      );
      if (single.pdf?.retiredLocators?.path !== oldPath) return `meta.pdf lost it: ${JSON.stringify(single.pdf)}`;
      const nb = { name: "n.pdf", pages: 2, notebook: true, sha256: "c".repeat(64), driveId: "d-1" };
      const notebook = docSync.mergeDeckMeta(
        { notebook: { ...nb, retiredLocators: { driveId: "d-1" } } },
        { notebook: { ...nb } },
        { prefer: "local" }
      );
      return notebook.notebook?.retiredLocators?.driveId === "d-1" || `the notebook lost it: ${JSON.stringify(notebook.notebook)}`;
    });

    must("a record from before hashing gets the hash and key back from a copy sharing its old location", () => {
      const moved = { name: "p.pdf", size: 11, path: oldPath, sha256: "e".repeat(64), s3Key: "recall/primary/e.pdf" };
      const stale = { name: "p.pdf", size: 11, path: oldPath };
      const merged = docSync.mergeDeckMeta({ pdf: moved }, { pdf: stale }, { prefer: "local" });
      if (merged.pdf?.sha256 !== "e".repeat(64)) return `the hash was dropped: ${JSON.stringify(merged.pdf)}`;
      return merged.pdf?.s3Key === "recall/primary/e.pdf" || "the key was dropped";
    });

    must("...but not when the sizes disagree, and never for a notebook", () => {
      const moved = { name: "p.pdf", size: 11, path: oldPath, sha256: "e".repeat(64), s3Key: "recall/primary/e.pdf" };
      const other = { name: "p.pdf", size: 99, path: oldPath };
      const merged = docSync.mergeDeckMeta({ pdf: moved }, { pdf: other }, { prefer: "local" });
      if (merged.pdf?.sha256) return "a hash was carried onto a record of a different size";
      const nbMerged = docSync.mergeDeckMeta(
        { notebook: { notebook: true, path: oldPath, sha256: "e".repeat(64), s3Key: "recall/notebook/e.pdf" } },
        { notebook: { notebook: true, path: oldPath } },
        { prefer: "local" }
      );
      return !nbMerged.notebook?.sha256 || "a notebook was matched by its old path";
    });

    must("a pull that put back a key the cloud lacks says the deck owes a push", () => {
      const cloud = { pdfs: [{ ...paper, id: "primary", at: 9 }] };
      const local = { pdfs: [{ ...paper, id: "primary", at: 5, s3Key: KEY }] };
      const merged = docSync.mergeDeckMeta(cloud, local, { prefer: "cloud" });
      if (!docSync.documentLocatorsAhead(merged, cloud)) return "the repaired key would sit on this device only";
      return !docSync.documentLocatorsAhead(cloud, cloud) || "an unchanged deck read as owing a push";
    });

    must("a key for DIFFERENT bytes is never carried onto a record", () => {
      const merged = docSync.mergeDeckMeta(
        { notebook: { notebook: true, sha256: "new", pages: 3 } },
        { notebook: { notebook: true, sha256: "old", pages: 2, s3Key: "recall/notebook/old.pdf" } },
        { prefer: "cloud" }
      );
      return !merged.notebook?.s3Key || "the old pages' key was attached to the new pages";
    });

    const deck = (meta) => ({ deckTitle: "A deck", deckCategory: null, notes: "", cards: [], meta });

    must("attaching a second PDF counts as a change to the deck", () => {
      const before = deck({ pdf: paper });
      const after = deck({ pdf: paper, pdfs: [{ ...paper, id: "primary" }, { id: "pdf-2", name: "q.pdf", sha256: "b".repeat(64), at: 7 }] });
      return deckContentMatches(before, after) === false
        || "a second paper read as no change — the other device would never hear of it";
    });

    must("recording the bucket key counts as a change, so it is pushed", () =>
      deckContentMatches(deck({ pdf: paper }), deck({ pdf: { ...paper, s3Key: KEY } })) === false
      || "a recorded key read as no change");

    must("offloading counts as a change", () =>
      deckContentMatches(deck({ pdf: { ...paper, s3Key: KEY } }), deck({ pdf: { ...paper, s3Key: KEY, offloaded: true } })) === false
      || "an offload read as no change");

    must("...while an untouched deck still reads as unchanged", () =>
      deckContentMatches(deck({ pdf: { ...paper, s3Key: KEY } }), deck({ pdf: { ...paper, s3Key: KEY } })) === true
      || "an identical deck read as changed — every autosave would push");

    must("a bookmark or a rearranged PDF contents counts as a change", () =>
      deckContentMatches(deck({ pdf: paper }), deck({ pdf: paper, pdfUserToc: { primary: { at: T1, pages: 3, entries: [] } } })) === false
      || "a new contents arrangement read as no change");

    must("...and so does a later edit of it", () =>
      deckContentMatches(
        deck({ pdf: paper, pdfUserToc: { primary: { at: T1, pages: 3, entries: [] } } }),
        deck({ pdf: paper, pdfUserToc: { primary: { at: T2, pages: 3, entries: [] } } })
      ) === false || "an edited contents arrangement read as no change");
  }

  console.log("── document sync ──");
  for (const [ok, name, detail] of results) {
    console.log(`  ${ok ? "ok  " : "FAIL"}  ${name}${ok ? "" : " — " + detail}`);
  }
  console.log(`\n  ${results.length} checks · ${failures} failed`);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
process.exit(failures ? 1 : 0);
