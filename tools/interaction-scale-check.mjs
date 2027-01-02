// Is the app still ANSWERING once a book-sized note is on screen?
//
//   node tools/interaction-scale-check.mjs
//
// tools/render-scale-check.mjs proves a big note APPEARS quickly. This one
// proves that afterwards you can still use the app, which is a different
// question and was not covered anywhere: reported as "when a large file is
// loaded the app UI becomes very very much laggy — I click the app menu button
// and it opens after 5 seconds", plus a long press that would not start a
// selection, a TOC that stopped following the reader, and a reading position
// that was neither saved nor resumed.
//
// Every case here is one user action taken against a 2.6MB, ~24,000-block note.
// Measured on a desktop with no CPU throttling, which is the point: a phone is
// several times slower again, and these were the numbers when this was written:
//
//   ☰ pressed while the book opens   ???ms  <- the press waits behind whatever
//                                              the renderer is already doing
//   describing a selection           218ms  <- cloneContents() of the entire
//                                              note above the selection
//   the tail after the render        258ms  <- marked.lexer over the whole note
//                                              plus a full TOC rebuild
//   TOC active row, paged mode       wrong  <- lit "Chapter 60" while reading
//                                              chapter 37, on every book
//   reading position             not saved  <- only ever written as a side
//                                              effect of some other save
//   resuming it                 492,621px   <- i.e. not at all
//
// The highlight case was 314ms, then 249ms, then 189ms, and is now 75-80ms; it
// is here because it is the reading gesture that pays for everything at once,
// and because what is left of it is two known things — see the note on
// `highlightMs`.
//
// Long-press selection itself cannot be tested here — it is browser UI and
// headless Chrome does not implement it (see the note in render-scale-check).
// What is measurable, and is the actual cause, is how long the main thread
// stops answering around the events a long press delivers.

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findChrome, launch } from "./browser.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Chrome comes from tools/browser.mjs, which drives it over the DevTools
// protocol rather than through puppeteer. This used to be a hard-coded list of
// five /usr/bin paths plus a puppeteer under one person's nvm directory, and on
// any machine that matched neither — every container, every CI runner — the
// guard below printed "skipping." and exited 0, which the suite scored as a
// pass. See tools/browser.mjs for the whole story.
const CHROME = findChrome();

if (!CHROME) {
  // Not a skip: a check that cannot run has not passed. tools/check.mjs counts
  // this as a failure and names it.
  console.error("interaction-scale-check: no Chrome. Set CHROME_PATH — see tools/cdp.mjs.");
  console.log("CHECK: 1 checks · 1 failed");
  process.exit(1);
}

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

// Budgets. Deliberately generous — these are "the app answers a finger", not
// "the app is fast": a frame is 16ms and the numbers this replaced were in the
// hundreds of milliseconds. A regression that matters will blow through them.
const BUDGET = {
  busyTapMs: 200,    // how long a press may wait for the main thread, mid-render
  selectionMs: 40,   // describing a live selection two thirds down the note
  occurrenceMs: 250, // ...and then asking which copy of the text it is
  // The worst frame gap while a highlight is applied and saved. It was 189ms
  // when an edit re-ran marked.lexer over the whole note before it could diff a
  // single block; the lexer is now run over a window of a few hundred characters
  // (incrementalSplitPreparedBlocks) and it measures 75-80ms.
  //
  // What is LEFT is two things, both measured by CPU profile on this fixture and
  // both still proportional to the note rather than to the edit:
  //
  //   ~37ms  preprocessSpecialBlocks — protectInline / protectMath /
  //          normalizeCitations over the whole document. Making it incremental
  //          needs the same certificate machinery the split has, because its
  //          inline scan is stateful across a segment.
  //   ~46ms  patchRenderedBlocks' bookkeeping — liveBlockNodes over every cached
  //          entry, and rechunkRenderedBlocks rebuilding an 18,000-entry plan to
  //          relocate one paragraph. The incremental split now knows exactly
  //          which blocks moved, so this could take a positional fast path.
  //
  // The budget sits above today's number with room for a slower machine, and
  // below the 189ms a regression to the full re-lex would put back.
  highlightMs: 160,
  // The same window, up to the 400ms autosave debounce: the repaint and the pin
  // settle, which is what the reader is waiting through when they tap the
  // highlight button. Serialising the whole deck afterwards is a real cost and a
  // separate one — and, measured, not currently the worse of the two.
  highlightImmediateMs: 130,
  // The repaint alone. This is the sharp one: a regression to the full re-lex
  // costs ~170ms here against the 4-6ms it measures now, so this catches one
  // outright rather than hoping it shows through the frame-gap noise.
  repaintMs: 60,
  tailMs: 200,       // longest blocking task in the second after the render
  // A cold ☰ Contents build + open on the book, in times what a plain list of as many
  // rows takes in an empty frame at the same moment. It was a fixed 200ms, and the same
  // build takes 100ms or 179ms on one desktop from one minute to the next, and took
  // 208ms on the CI runner. Against the plain list it is 0.8-1.1 at full and at half
  // speed, and 1.5-2.2 with the sibling rule back (see the case).
  tocOverPlain: 1.3,
  // The Highlights pane beside 2,000 highlights: what is in its DOM (18,000+
  // when every card was built up front; a few hundred now), and a ☰ toggle's
  // style + layout + hit test beside it, against the same toggle with it shut.
  paneElements: 4000,
  panePressRatio: 2,
  panePressSlackMs: 0.5,
  resumeMs: 6000     // how long a resumed reading position may take to land
};

// Stage 1: sign in, open a notes deck, and leave everything the later stages
// need on window.__recall. Split out of the probe because the one thing that
// cannot be measured from inside the page is how long the page takes to ANSWER
// an event — that has to be driven from Node, with the renderer busy.
const SETUP_SRC = `async (apiSrc) => {
  const api = await (0, eval)(apiSrc)();
  const settle = (ms) => new Promise((r) => setTimeout(r, ms));
  window.__recall = { api, settle };

  api.setSupabaseClient({
    auth: {
      getSession: async () => ({ data: { session: { user: { id: "u1", email: "you@example.com" }, access_token: "t" } }, error: null }),
      getUser: async () => ({ data: { user: { id: "u1", email: "you@example.com" } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => ({ error: null })
    },
    from: () => { throw new Error("interaction-scale-check does not touch the network"); },
    storage: { from: () => ({ list: async () => ({ data: [], error: null }) }) }
  });
  api.setSignedIn(true);
  api.showAuthenticatedUI();
  api.initAppForUser();
  await settle(600);
  api.createNewDeck({ title: "Interaction fixture", notesMode: true });
  await settle(400);
  api.setViewMode("notes");
  await settle(300);
  api.commitNotesEditIfActive();
  await settle(400);

  // A book. Same shape as render-scale-check's largest fixture (about 2.6MB and
  // ~24,000 top-level blocks, so well past NOTES_CHUNK_MIN_BLOCKS), with unique
  // text so no cached block can be reused.
  const out = [];
  for (let c = 0; c < 60; c += 1) {
    out.push("# Chapter " + (c + 1) + "\\n");
    for (let s = 0; s < 100; s += 1) {
      out.push("## Section " + (c + 1) + "." + (s + 1) + "\\n");
      out.push("Interaction paragraph " + (s + 1) + " of chapter " + (c + 1) + ". " +
        "Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore. ".repeat(3) + "\\n");
      out.push("- bullet one\\n- bullet two\\n- bullet three\\n");
    }
  }
  window.__recall.md = out.join("\\n");

  const view = document.getElementById("notesView");
  return { width: view ? view.clientWidth : 0, height: view ? view.clientHeight : 0, chars: window.__recall.md.length };
}`;

// Stage 2: start the cold render of the book and return immediately, so the tap
// driven from Node lands while the renderer is doing exactly what it does when
// a reader opens a book and reaches straight for a control.
const START_RENDER_SRC = `() => {
  const R = window.__recall;
  const api = R.api;
  api.state.notes = R.md;
  api.setNotesScrolledSource(null);
  api.invalidateRenderedBlockCache();
  R.longest = 0;
  R.longestAfter = 0;
  R.renderDoneAt = 0;
  R.renderDone = false;
  try {
    R.observer = new PerformanceObserver((list) => {
      list.getEntries().forEach((e) => {
        R.longest = Math.max(R.longest, e.duration);
        if (R.renderDoneAt && e.startTime >= R.renderDoneAt) R.longestAfter = Math.max(R.longestAfter, e.duration);
      });
    });
    R.observer.observe({ entryTypes: ["longtask"] });
  } catch (_) { R.observer = null; }
  api.renderNotesView().then(() => { R.renderDoneAt = performance.now(); R.renderDone = true; });
  return true;
}`;

// Stage 3: everything that can honestly be measured from inside the page.
const PROBE = `async (budget, tapCases) => {
  const R = window.__recall;
  const api = R.api;
  const state = api.state;
  const md = R.md;
  const settle = R.settle;
  const results = tapCases.slice();
  const push = (name, detail, measured) => results.push({
    name,
    ok: detail === true,
    detail: detail === true ? "" : String(detail),
    measured: measured == null ? "" : String(measured)
  });

  const view = document.getElementById("notesView");

  // ── The tail that lands after the render ─────────────────────────────────
  //
  // Measured separately from the render itself because it is a separate user
  // experience: the render is allowed to be busy (the reader is watching a book
  // open), while the tail lands when the reader believes the app is idle and is
  // already reaching for a control.
  await settle(1500);
  const longest = R.longest;
  const longestAfter = R.longestAfter;
  const blocks = api.notesTopLevelBlocks(view);
  const lazyStats = api.notesLazyStats(view);
  push("the fixture is big enough to be chunked", (() => {
    if (!view.querySelector(":scope > .notes-chunk")) return "no .notes-chunk wrappers";
    // A note this size is built as it is READ now, so counting the blocks in
    // the DOM counts the screenful the reader can see, not the book. The
    // fixture's size is asserted where it is knowable — in spans — and the
    // deferral itself is asserted right below, because a fixture that is
    // secretly built in full would leave every measurement here meaningless.
    if (lazyStats) {
      if (lazyStats.spans < 50) return "only " + lazyStats.spans + " spans — the chunked branch is not exercised";
      return true;
    }
    if (blocks.length < 2000) return "only " + blocks.length + " blocks — the chunked branch is not exercised";
    return true;
  })());

  push("opening the book did not build the whole book", lazyStats
    ? (lazyStats.built >= lazyStats.spans
        ? "all " + lazyStats.spans + " spans were built on open"
        : true)
    : true,
    lazyStats ? lazyStats.built + " of " + lazyStats.spans + " spans, "
      + Math.round((lazyStats.builtChars / Math.max(1, lazyStats.chars)) * 100) + "% of the source" : "not viewport-built");

  push("nothing blocks the main thread after the note has rendered", (() => {
    if (longest <= 0) return true; // no longtask support in this build
    if (longestAfter > budget.tailMs) return "a " + Math.round(longestAfter) + "ms task ran after the render resolved";
    return true;
  })(), "longest task after the render " + Math.round(longestAfter) + "ms (during it " + Math.round(longest) + "ms)");

  // ── Describing a selection ──────────────────────────────────────────────
  //
  // Two thirds down the note on purpose: the cost this measures was
  // proportional to how much of the note sits ABOVE the selection, so a
  // selection near the top passes on a build where reading a book is unusable.
  {
    const textNode = (() => {
      // Walk forward from two thirds down until a block with real prose in it
      // turns up — the block at any given fraction is as likely to be a heading
      // or a three-item list as a paragraph.
      const from = Math.floor(blocks.length * 0.66);
      for (let i = from; i < Math.min(blocks.length, from + 40); i += 1) {
        const walker = document.createTreeWalker(blocks[i], NodeFilter.SHOW_TEXT);
        let node = null;
        while ((node = walker.nextNode())) if ((node.data || "").trim().length > 40) return node;
      }
      return null;
    })();
    if (!textNode) {
      push("a selection can be made two thirds down the note", "found no text node to select");
    } else {
      const range = document.createRange();
      range.setStart(textNode, 0);
      range.setEnd(textNode, Math.min(20, textNode.data.length));
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      await settle(60);
      const started = performance.now();
      const described = api.renderedSelectionStrings(view);
      const took = performance.now() - started;
      push("describing a selection does not walk the whole note", took > budget.selectionMs
        ? "renderedSelectionStrings took " + Math.round(took) + "ms"
        : true, Math.round(took) + "ms");

      // Reading the occurrence count is a separate measurement because it is
      // now a separate moment: the pill's ACTIONS need it, the act of selecting
      // does not. It still has to be affordable — this is what a press pays.
      const countStarted = performance.now();
      const occurrence = described ? described.occurrence : null;
      const countTook = performance.now() - countStarted;
      push("counting which copy was selected stays affordable", countTook > budget.occurrenceMs
        ? "reading .occurrence took " + Math.round(countTook) + "ms"
        : true, Math.round(countTook) + "ms");

      // The description still has to be right — this is the number every
      // highlight/cloze/erase resolves its position against.
      push("the description is still correct", (() => {
        if (!described) return "renderedSelectionStrings returned null";
        if (!described.asText) return "no asText";
        if (!Number.isFinite(occurrence)) return "occurrence is " + occurrence;
        const slice = textNode.data.slice(0, Math.min(20, textNode.data.length)).trim();
        if (slice && described.asText.indexOf(slice.slice(0, 8)) === -1) {
          return "asText " + JSON.stringify(described.asText.slice(0, 40)) + " does not contain the selected text";
        }
        return true;
      })());

      // ── ...and locating it in the source searches a WINDOW ───────────────
      //
      // Every stage of locateSelectionInSource used to run over the whole note:
      // a whitespace-fuzzed regex per occurrence, and normalizeMarkupForMatch,
      // which builds a character array plus a parallel index array over the
      // entire document. On a book that is millions of array slots per
      // highlight. selectionSourceWindow bounds it to the neighbourhood of the
      // block the selection is actually in — so this asserts both halves: that
      // the window is being FOUND (a silent null would leave every note on the
      // old path and nothing else here would notice), and that searching it
      // gives the same answer as searching the whole note.
      if (described) {
        const searchWindow = api.selectionSourceWindow(md, described);
        push("locating a selection searches a window, not the whole note", (() => {
          if (!searchWindow) return "selectionSourceWindow returned null on a " + md.length + "-char note";
          const span = searchWindow.to - searchWindow.from;
          if (span >= md.length / 4) return "the window is " + span + " chars of a " + md.length + "-char note";
          if (!(searchWindow.hint >= searchWindow.from && searchWindow.hint <= searchWindow.to)) {
            return "the hint is outside its own window";
          }
          return true;
        })(), searchWindow ? Math.round((searchWindow.to - searchWindow.from) / 1000) + "KB of " + Math.round(md.length / 1000) + "KB" : "");

        const needles = [];
        if (described.asText) needles.push(described.asText);
        if (described.asMarkdown && described.asMarkdown !== described.asText) needles.push(described.asMarkdown);
        // Without its range, so this is the text search alone: the placement by
        // blocks (src/format/source-blocks.js) runs first whenever it can, and
        // would otherwise answer for it.
        const searchOnly = { asText: described.asText, asMarkdown: described.asMarkdown, view: described.view, anchorNode: described.anchorNode, occurrence: described.occurrence };
        const windowed = api.locateSelectionInSource(md, searchOnly, { fuzzy: true });
        const whole = api.locateAttemptsIn(md, md, 0, needles, described, { fuzzy: true, boundedFuzzy: false, near: null });
        push("the windowed search finds what the whole-note search finds", (() => {
          if (!windowed) return "the windowed cascade found nothing";
          if (!whole) return "the whole-note cascade found nothing (so there is nothing to compare)";
          if (windowed.idx !== whole.idx || windowed.end !== whole.end) {
            return "windowed [" + windowed.idx + "," + windowed.end + ") vs whole [" + whole.idx + "," + whole.end + ")";
          }
          return true;
        })(), windowed ? "at " + windowed.idx : "");

        // ...and placing the same selection by its two ends, on a note this
        // size, lands on the same text the search does.
        const placed = api.locateSelectionInSource(md, described, { fuzzy: true });
        push("placing a selection by its blocks agrees with the search", (() => {
          if (!placed) return "nothing was placed";
          if (!placed.exact) return "the placement declined, so the search answered instead";
          if (whole && (placed.idx !== whole.idx || placed.end !== whole.end)) {
            return "placed [" + placed.idx + "," + placed.end + ") vs searched [" + whole.idx + "," + whole.end + ")";
          }
          return true;
        })(), placed ? "at " + placed.idx : "");
      }
      selection.removeAllRanges();
      await settle(60);
    }
  }

  // ── The occurrence count is the SAME number it always was ────────────────
  //
  // The count moved from "clone everything above the selection and search the
  // string" to "walk to the selection and count as you go". Highlight, cloze,
  // erase and a card's note anchor all resolve which copy of a repeated phrase
  // they act on from this number, so an equivalent-but-different answer would
  // be a silent correctness regression, not a performance one.
  //
  // Checked near the TOP of the note on purpose: the old method has to be run
  // here too, and it is only affordable when there is little above it. Run over
  // a list, where the walk's block/cell/gap rules actually do something.
  {
    const at = Math.floor(blocks.length * 0.05);
    const cases = [];
    for (let i = at; i < Math.min(blocks.length, at + 12); i += 1) {
      const walker = document.createTreeWalker(blocks[i], NodeFilter.SHOW_TEXT);
      let node = null;
      while ((node = walker.nextNode())) if ((node.data || "").trim().length > 4) cases.push(node);
    }
    let mismatched = "";
    let checked = 0;
    for (const node of cases.slice(0, 8)) {
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, Math.max(1, Math.min(30, node.data.length)));
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      const described = api.renderedSelectionStrings(view);
      if (!described || !described.asText) continue;
      // The old implementation, verbatim.
      const pre = document.createRange();
      pre.setStart(view, 0);
      pre.setEnd(range.startContainer, range.startOffset);
      const wasCount = api.countOccurrences(api.textWithLineBreaks(pre.cloneContents()), described.asText);
      checked += 1;
      if (described.occurrence !== wasCount && !mismatched) {
        mismatched = JSON.stringify(described.asText.slice(0, 30)) + ": counted " + described.occurrence + ", was " + wasCount;
      }
      selection.removeAllRanges();
    }
    push("the occurrence count matches the walk it replaced", (() => {
      if (!checked) return "no selections could be made to compare";
      if (mismatched) return mismatched;
      return true;
    })(), checked + " selections compared");
  }

  // ── Highlighting a sentence in a book ───────────────────────────────────
  //
  // The core reading gesture in this app, and the one that pays for everything
  // else at once: it rewrites the note, repaints it (renderNotesViewPinned),
  // runs the render tail again, and arms an autosave that serialises the whole
  // deck. On a 2.6MB note every one of those is proportional to the book rather
  // than to the sentence, which is what "the app gets laggy once a big note is
  // loaded" describes — the app is not idle between highlights, it is still
  // finishing the last one.
  {
    // Forward from halfway until a paragraph turns up — the block at any given
    // fraction is as likely to be a heading or a three-item list.
    const textNode = (() => {
      const from = Math.floor(blocks.length * 0.5);
      for (let i = from; i < Math.min(blocks.length, from + 40); i += 1) {
        const walker = document.createTreeWalker(blocks[i], NodeFilter.SHOW_TEXT);
        let node = null;
        while ((node = walker.nextNode())) if ((node.data || "").trim().length > 40) return node;
      }
      return null;
    })();
    if (!textNode) {
      push("highlighting a sentence does not block the app", "found no sentence to highlight");
    } else {
      const range = document.createRange();
      range.setStart(textNode, 0);
      range.setEnd(textNode, Math.min(40, textNode.data.length));
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      await settle(80);
      const before = state.notes.length;
      let worst = 0;
      // The same measurement, but only for the window BEFORE the autosave
      // debounce fires. A highlight sets three things going — the repaint, the
      // pin settle, and a 400ms-debounced autosave that serialises the whole
      // deck — and lumping them together means the two the reader feels
      // immediately are hidden behind the one they do not. Splitting the
      // measurement at the debounce attributes the cost instead of guessing at
      // it.
      let worstBeforeSave = 0;
      let firedAt = 0;
      let last = performance.now();
      let beating = true;
      const beat = () => {
        const now = performance.now();
        worst = Math.max(worst, now - last);
        if (firedAt && now - firedAt < 400) worstBeforeSave = Math.max(worstBeforeSave, now - last);
        last = now;
        if (beating) requestAnimationFrame(beat);
      };
      requestAnimationFrame(beat);
      await settle(120);
      last = performance.now();
      worst = 0;
      firedAt = performance.now();
      const countsBefore = api.notesSplitCounts();
      const lazyBefore = api.notesLazyPatchCounts();
      api.makeHighlightFromSelection(api.renderTargetConfig("notes"), "yellow");
      // Past the autosave debounce (400ms) and the repaint it triggers.
      await settle(2500);
      beating = false;
      push("highlighting a sentence marks it", state.notes.length > before
        ? true
        : "the note did not gain a <mark>");

      // ── ...by patching the block array, not re-lexing the book ───────────
      //
      // Two assertions, and the second is the one that keeps the first honest.
      // The splitter refuses whenever it cannot prove the edit was local, and a
      // version of it that ALWAYS refuses would be perfectly correct and
      // perfectly useless — the same failure the streaming path had (see
      // patchRenderedBlocks). So: the patched path must have been taken, and
      // what it produced must be what a full re-lex of the same note produces.
      const countsAfter = api.notesSplitCounts();
      const patchedSplits = countsAfter.incremental - countsBefore.incremental;
      const fullSplits = countsAfter.full - countsBefore.full;
      const lazyAfter = api.notesLazyPatchCounts();
      const lazyLocal = lazyAfter.local - lazyBefore.local;
      const lazyReplanned = lazyAfter.replanned - lazyBefore.replanned;
      // ── An edit re-lexes a span, not the note ─────────────────────────────
      //
      // Two shapes of the same claim, and which one applies depends on how the
      // note was rendered. An eagerly rendered note patches its block ARRAY
      // (incrementalSplitPreparedBlocks); a note built as it is read patches one
      // SPAN and leaves every other chunk, built or pending, untouched. Both are
      // "one lex of a few KB instead of the whole book"; neither may quietly
      // stop happening, which is what these counters exist to notice.
      push("an edit patches the block array instead of re-lexing the note", (() => {
        if (lazyStats) {
          if (!lazyLocal && !lazyReplanned) return "no patch was attempted — the edit did not reach the viewport path";
          if (!lazyLocal) return "the edit re-planned the whole note " + lazyReplanned + " time(s)";
          return true;
        }
        if (!patchedSplits && !fullSplits) return "no split was attempted — the edit did not reach renderMarkdown with a base to patch";
        if (!patchedSplits) return "the edit fell through to a full re-lex " + fullSplits + " time(s)";
        return true;
      })(), lazyStats
        ? lazyLocal + " span(s) patched, " + lazyReplanned + " re-planned"
        : patchedSplits + " patched, " + fullSplits + " full");

      push("the patched block array is what a full re-lex would have given", (() => {
        const entry = api.renderedBlockCache.get(view);
        const full = api.splitPreparedBlocks(api.preprocessSpecialBlocks(api.promotedNotesHeadings(state.notes)));
        if (!full) return "a full re-lex of the edited note returned nothing";
        // The viewport path holds the note as spans rather than as one block
        // array, so the comparison is over the spans' own lexes, concatenated.
        // Byte for byte, in order, against the same whole-document lex — the
        // browser-side twin of tools/viewport-split-check.mjs property A, asked
        // of a note that has really been edited in a really open app.
        if (entry?.lazy) {
          const plan = entry.lazy;
          const got = [];
          for (const span of plan.spans) {
            const lexed = api.lexNotesLazySpan(plan.prepared, span);
            if (!lexed) return "a span failed to lex after the edit";
            lexed.blocks.forEach((raw) => got.push(raw));
          }
          if (got.length !== full.blocks.length) return got.length + " blocks vs " + full.blocks.length;
          const bad = got.findIndex((b, k) => b !== full.blocks[k]);
          if (bad !== -1) return "block " + bad + " differs: " + JSON.stringify(got[bad].slice(0, 60));
          if (plan.prelude !== full.prelude) return "the prelude differs";
          return true;
        }
        if (!entry || !entry.split) return "the block cache holds no parse for the open note";
        const got = entry.split.blocks;
        if (got.length !== full.blocks.length) return got.length + " blocks vs " + full.blocks.length;
        const bad = got.findIndex((b, k) => b !== full.blocks[k]);
        if (bad !== -1) return "block " + bad + " differs: " + JSON.stringify(got[bad].slice(0, 60));
        if (entry.split.prelude !== full.prelude) return "the prelude differs";
        return true;
      })());
      push("highlighting a sentence does not block the app", worst > budget.highlightMs
        ? "the page could not answer for " + Math.round(worst) + "ms while the highlight landed"
        : true, "worst frame gap " + Math.round(worst) + "ms");

      // What the reader actually waits through: the repaint and the pin, before
      // the autosave lands. This is the number the reported lag was made of.
      push("...and answers straight away, before the autosave lands", worstBeforeSave > budget.highlightImmediateMs
        ? "the page could not answer for " + Math.round(worstBeforeSave) + "ms in the first 400ms"
        : true, "worst frame gap " + Math.round(worstBeforeSave) + "ms in the first 400ms");

      // ── The repaint on its own ───────────────────────────────────────────
      //
      // The frame gap above is everything a highlight sets going: the repaint,
      // the pin settle, and the autosave that serialises the whole deck 400ms
      // later. This is the repaint alone, which is the part the incremental
      // split owns — measured directly, so a regression to the full path shows
      // up as a number here rather than being lost inside the other two.
      {
        const edited = state.notes.replace("<mark data-color=\\"yellow\\">", "<mark data-color=\\"green\\">");
        const started = performance.now();
        await api.renderMarkdown(view, edited, true);
        const repaintMs = performance.now() - started;
        push("an edit repaints without re-lexing the note", repaintMs > budget.repaintMs
          ? "renderMarkdown took " + Math.round(repaintMs) + "ms for a one-block change"
          : true, Math.round(repaintMs) + "ms");
      }

      state.notes = md;
      await api.renderNotesView();
      await settle(300);
    }
  }

  // ── Opening the contents on a book ──────────────────────────────────────
  //
  // The press itself, from a list that has to be built (as on the first open
  // after an edit): build, style and layout of every row, in the click. On
  // this book that is 6,060 rows. It is ~125ms (~180ms while every row ran the
  // HTML parser — see tocRowFor), and was ~330ms while a stylesheet
  // put [hidden] before a sibling combinator — every row's fold walked all the
  // rows after it (see tools/style-scale-check.mjs).
  //
  // How long that is depends on the machine and on what else it is doing, so a plain
  // list of as many rows is timed beside it, in an empty frame that none of the app's
  // stylesheets reach. The best of five of each: whatever else the machine does only
  // ever adds.
  {
    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;left:0;top:0;width:300px;height:400px;visibility:hidden;border:0";
    document.body.append(frame);
    const plainListMs = (rows) => {
      const doc = frame.contentDocument;
      const started = performance.now();
      const list = doc.createElement("ol");
      for (let i = 0; i < rows; i += 1) {
        const li = doc.createElement("li");
        li.className = "row";
        const link = doc.createElement("a");
        link.href = "#h" + i;
        link.dataset.tocIndex = String(i);
        const dot = doc.createElement("span");
        dot.className = "dot";
        const words = doc.createElement("span");
        words.textContent = "Section " + i;
        link.append(dot, words);
        li.append(link);
        list.append(li);
      }
      doc.body.append(list);
      void doc.body.offsetHeight;
      const took = performance.now() - started;
      list.remove();
      void doc.body.offsetHeight;
      return took;
    };
    const rowCount = () => document.querySelectorAll("#notesTocList li").length;
    api.openNotesToc();
    const rows = rowCount();
    let open = Infinity;
    let plain = Infinity;
    for (let i = 0; i < 5; i += 1) {
      api.closeNotesToc();
      await settle(350);
      api.markNotesTocDirty();
      plain = Math.min(plain, plainListMs(rows));
      const started = performance.now();
      api.openNotesToc();
      void document.body.offsetHeight;
      open = Math.min(open, performance.now() - started);
    }
    api.closeNotesToc();
    frame.remove();
    await settle(350);
    const measured = Math.round(open) + "ms for " + rowCount() + " rows, " + (open / plain).toFixed(2) + "x a plain list's " + Math.round(plain) + "ms";
    push("opening the contents on a book answers the press", rows < 5000
      ? "only " + rows + " rows — not a book's contents"
      : open > plain * budget.tocOverPlain
        ? measured + " (at most " + budget.tocOverPlain + "x)"
        : true, measured);
  }

  // ── The TOC's active row ────────────────────────────────────────────────
  {
    api.openNotesToc();
    await settle(400);
    const headings = api.ensureNotesHeadingIds();
    const wanted = headings[Math.floor(headings.length * 0.5)];
    push("the TOC drawer built a list", (() => {
      const links = document.querySelectorAll("#notesTocList .notes-toc-link");
      if (!links.length) return "no .notes-toc-link rows";
      if (links.length !== headings.length) return links.length + " rows for " + headings.length + " headings";
      return true;
    })());
    // Put the wanted heading on the reading line by hand rather than through
    // the TOC jump, so this measures the SCROLL-SPY and not the jump.
    //
    // A heading is a DESCRIPTOR now, not an element — the contents is read off
    // the source so that a note built as it is read still has a full one (see
    // ensureNotesHeadingIds). resolveNotesHeadingElement is what turns one into
    // something with geometry, building the span it lives in if that is what it
    // takes, which is precisely what a jump to an unread part of a book needs.
    const wantedEl = api.resolveNotesHeadingElement(wanted);
    api.withChunkRendered(wantedEl, view, () => {
      const delta = wantedEl.getBoundingClientRect().top - view.getBoundingClientRect().top;
      view.scrollTop = Math.max(0, view.scrollTop + delta - 8);
    });
    await settle(500);
    api.updateNotesTocActive();
    await settle(120);
    push("the TOC's active row is the section being read", (() => {
      const active = document.querySelector("#notesTocList .notes-toc-link.is-active");
      if (!active) return "no row is active";
      const want = wanted.text;
      const got = (active.querySelector(".notes-toc-text")?.textContent || "").trim();
      if (got !== want) return "active row is " + JSON.stringify(got) + ", reading " + JSON.stringify(want);
      return true;
    })());
    // ── A repaint with the drawer open ────────────────────────────────────
    //
    // The list is rebuilt after every render, and a rebuild forgets which row
    // was lit. Highlighting a sentence while the contents are open therefore
    // left the drawer with nothing active until the reader scrolled again,
    // which is what "the TOC does not reliably update" describes.
    state.notes = md.replace("Interaction paragraph 1 of chapter 1.", "Interaction paragraph 1 of chapter 1 <mark>edited</mark>.");
    await api.renderNotesViewPinned();
    await settle(700);
    push("the TOC survives a repaint with the drawer open", (() => {
      const links = document.querySelectorAll("#notesTocList .notes-toc-link");
      if (links.length !== headings.length) return links.length + " rows for " + headings.length + " headings after a repaint";
      const active = document.querySelector("#notesTocList .notes-toc-link.is-active");
      if (!active) return "no row is active after a repaint";
      const want = wanted.text;
      const got = (active.querySelector(".notes-toc-text")?.textContent || "").trim();
      if (got !== want) return "active row is " + JSON.stringify(got) + " after a repaint, reading " + JSON.stringify(want);
      return true;
    })());
    state.notes = md;
    await api.renderNotesViewPinned();
    await settle(400);

    api.closeNotesToc();
    await settle(200);
  }

  // ── The same question in paged (book) mode ───────────────────────────────
  //
  // Paged mode lays out ONE chapter and hides the rest with display:none, so
  // every heading outside the active chapter has no box at all, and
  // notesPageForElement
  // answers 0 for those, and "page <= current page" is TRUE for a heading in a
  // chapter the reader has not reached — so the scroll-spy's binary search ran
  // off the end of the book and lit the last heading in it, on every note with
  // more than one chapter.
  {
    api.setNotesReadingMode("paged-1");
    await settle(1500);
    if (!api.isNotesPaged()) {
      push("paged reading mode engages on a book", "isNotesPaged() is false after setNotesReadingMode('paged-1')");
    } else {
      push("paged reading mode engages on a book", true);
      api.openNotesToc();
      await settle(400);
      const headings = api.ensureNotesHeadingIds();
      const wanted = headings[Math.floor(headings.length * 0.6)];
      api.scrollNotesHeadingIntoView(wanted);
      await settle(1600);
      api.updateNotesTocActive();
      await settle(200);
      push("the TOC's active row follows the reader in paged mode", (() => {
        const active = document.querySelector("#notesTocList .notes-toc-link.is-active");
        if (!active) return "no row is active";
        const want = wanted.text;
        const got = (active.querySelector(".notes-toc-text")?.textContent || "").trim();
        if (got !== want) return "active row is " + JSON.stringify(got) + ", reading " + JSON.stringify(want);
        return true;
      })());
      api.closeNotesToc();
    }
    api.setNotesReadingMode("continuous");
    await settle(1200);
    view.scrollTop = 0;
    await settle(200);
  }

  // ── Saving and resuming the reading position ────────────────────────────
  //
  // Reading a note and touching nothing else must be enough. The old code only
  // ever wrote the position when some OTHER save happened, so a reader who
  // never edits lost their place on every reload.
  //
  // "Where you were" is asserted as CONTENT, not as a scroll offset. A long
  // note's height is mostly estimates until the reader has been there, so the
  // same paragraph legitimately sits at a different scrollTop before and after
  // a fresh render — comparing pixels tests the layout, not the feature.
  // ── Aiming at a fraction of the NOTE, not of the DOM ─────────────────────
  //
  // These cases mean "scroll about 40% into the book". They used to say that as
  // blocks[blocks.length * 0.4], which was the same thing only while every
  // block of the note was in the DOM. On a note built as it is read it is not:
  // 40% of what has been built is a few screens from the top, and the case
  // would quietly stop testing a resume from deep inside a book — the one thing
  // it exists for. notesBlockForRawOffset answers in SOURCE space and builds the
  // span it lands in, which is both the right question and a second exercise of
  // the on-demand build.
  const scrollToFraction = async (fraction) => {
    const at = Math.floor((state.notes || "").length * fraction);
    const target = api.notesBlockForRawOffset(view, state.notes || "", at)
      || api.notesTopLevelBlocks(view)[Math.floor(api.notesTopLevelBlocks(view).length * fraction)];
    if (!target) return null;
    await settle(200);
    api.withChunkRendered(target, view, () => {
      const delta = target.getBoundingClientRect().top - view.getBoundingClientRect().top;
      view.scrollTop = Math.max(0, view.scrollTop + delta - 8);
    });
    view.dispatchEvent(new Event("scroll"));
    // ── Settled means "the spans stopped landing", not "N milliseconds" ─────
    //
    // A note built as it is read keeps arriving for a moment after a scroll:
    // each span the reader has come near is lexed and inserted, and until that
    // stops the document under the reading line is still moving. Capturing a
    // reading position mid-arrival captures a position that is about to be
    // somewhere else, which is a race the fixture would otherwise lose about
    // half the time — and a race the READER can lose too, which is why the
    // wait is written as a condition rather than as a longer sleep. Same shape
    // as the block-count poll in tools/mobile-selection-check.mjs.
    let last = -1;
    for (let i = 0; i < 40; i += 1) {
      await settle(150);
      const now = api.notesLazyStats(view)?.built ?? api.notesTopLevelBlocks(view).length;
      if (now === last) break;
      last = now;
    }
    return target;
  };

  {
    const readingLineText = () => {
      const block = api.notesBlockAtReadingLineGeometric();
      return block ? (block.textContent || "").trim().slice(0, 60) : "";
    };
    await scrollToFraction(0.4);
    // Long enough for the capture debounce, its idle callback and the
    // persistence debounce on top of it.
    await settle(3000);
    const wasReading = readingLineText();

    push("reading the note captured a position", (() => {
      const anchor = api.readingAnchorNow();
      if (!anchor) return "nothing captured in memory";
      if (!Number.isFinite(anchor.offset)) return "captured offset is " + anchor.offset;
      return true;
    })());

    const stored = api.storedReadingPosition ? api.storedReadingPosition() : null;
    push("the position was persisted without editing anything", stored && Number.isFinite(stored.offset)
      ? true
      : "nothing on disk for this deck (" + JSON.stringify(stored) + ")");

    // Reopen: a cold render of the same note, then the ambient resume.
    const resumeFrom = stored || api.readingAnchorNow();
    if (!resumeFrom || !wasReading) {
      push("the note reopens where it was left", !wasReading ? "could not tell what was being read" : "no position to resume from");
    } else {
      api.setNotesScrolledSource(null);
      api.invalidateRenderedBlockCache();
      view.scrollTop = 0;
      await api.renderNotesView();
      api.scheduleNoteJump(resumeFrom, { flash: false, smooth: false, resume: true });
      // The resume is allowed to take its time on a book — it has to wait for
      // the stream and for chunk heights to settle — but it must land.
      let waited = 0;
      while (waited < 6000 && readingLineText() !== wasReading) {
        await settle(250);
        waited += 250;
      }
      const nowReading = readingLineText();
      push("the note reopens where it was left", nowReading === wasReading
        ? true
        : "reopened on " + JSON.stringify(nowReading) + ", was reading " + JSON.stringify(wasReading),
        "landed after " + waited + "ms");
    }
  }

  // ── ...on a note whose blocks are NOT all the same size ─────────────────
  //
  // The fixture above is a grid: every paragraph the same length, so its
  // content-visibility height estimates are proportional to how much SOURCE
  // each block holds, and "40% down the pixels" happens to be "40% through the
  // markdown". A real book is not like that — short dialogue lines and long
  // descriptive paragraphs estimate to the same height and hold twenty times
  // the text — and the resume's search window used to be built in pixel space
  // while its aim was built in source space. On the grid the two agreed and
  // every case above passed; on a book they disagreed by up to 2,564 BLOCKS,
  // the search found nothing, and the resume warned "Reading position not found
  // in the rendered note" every single time.
  //
  // So the uniform fixture cannot see this entire class of bug, and this case
  // exists because it did not: it went red on the commit before the fix and
  // green after, with nothing else changed.
  {
    const varied = [];
    let seed = 12345;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const WORDS = ("time person year way day thing man world life hand part child eye woman place work week case " +
      "government company number group problem fact hound moor lantern carriage window letter shadow silence " +
      "morning evening question answer footstep candle drawer envelope railway platform whisper").split(" ");
    const sentences = (n) => {
      const parts = [];
      for (let i = 0; i < n; i += 1) {
        const words = [];
        const len = 8 + Math.floor(rnd() * 12);
        for (let w = 0; w < len; w += 1) words.push(WORDS[Math.floor(rnd() * WORDS.length)]);
        // A unique token per sentence, the way real prose carries names and
        // numbers. Without it the snippet matching is ambiguous by construction
        // and this case would be measuring the fixture, not the app.
        words.splice(2, 0, "tok" + (seed % 100000).toString(36) + i);
        parts.push(words.join(" ") + ".");
      }
      return parts.join(" ");
    };
    for (let c = 0; c < 30; c += 1) {
      varied.push("# Chapter " + (c + 1) + "\\n");
      for (let sec = 0; sec < 60; sec += 1) {
        varied.push("## Section " + (c + 1) + "." + (sec + 1) + "\\n");
        // The whole point: block length varies by ~20x, and the long ones are
        // clustered in the back half, so estimated height stops tracking source
        // position the way the grid made it.
        const long = ((c * 60 + sec) % 7) === 0 ? 20 : (c > 15 ? 5 : 1);
        varied.push("Varied paragraph " + (sec + 1) + " of chapter " + (c + 1) + ". " + sentences(long * 3) + "\\n");
        varied.push(long === 1 ? "\\"A short line.\\" said nobody.\\n" : "- " + sentences(1) + "\\n- " + sentences(1) + "\\n");
      }
    }
    state.notes = varied.join("\\n");
    api.setNotesScrolledSource(null);
    api.invalidateRenderedBlockCache();
    view.scrollTop = 0;
    await api.renderNotesView();
    await settle(1500);

    const lineText = () => {
      const b = api.notesBlockAtReadingLineGeometric();
      return b ? (b.textContent || "").trim().slice(0, 60) : "";
    };
    await scrollToFraction(0.4);
    await settle(3000);
    const wasReading = lineText();
    const anchor = api.readingAnchorNow();
    // Any "not found" the resume reports is a failure of this case, whatever
    // the note ends up looking like — that warning IS the reported bug.
    const warnings = [];
    const realWarn = console.warn;
    console.warn = (...a) => { warnings.push(a.map(String).join(" ")); realWarn(...a); };

    api.setNotesScrolledSource(null);
    api.invalidateRenderedBlockCache();
    view.scrollTop = 0;
    await api.renderNotesView();
    api.scheduleNoteJump(anchor, { flash: false, smooth: false, resume: true });
    let waited = 0;
    while (waited < budget.resumeMs && lineText() !== wasReading) {
      await settle(250);
      waited += 250;
    }
    // The full resume budget, so a loop that gives up late still reports here.
    await settle(Math.max(0, 9000 - waited));
    console.warn = realWarn;

    push("a book with uneven blocks reopens where it was left", !wasReading || !anchor
      ? "could not tell what was being read"
      : lineText() === wasReading
        ? true
        : "reopened on " + JSON.stringify(lineText()) + ", was reading " + JSON.stringify(wasReading),
      "landed after " + waited + "ms");
    push("the resume does not report a position it could not find", warnings.length === 0
      ? true
      : warnings.length + " warning(s): " + warnings[0]);
  }

  // ── The Highlights pane beside a book with thousands of highlights ──────
  //
  // Reported as "the bug is back" — buttons answering slowly again once a big
  // note is open — and this time it was not a stylesheet. The side-by-side pane
  // built a card for every highlight: 2,000 of them came to 22,001 elements,
  // each card a content-visibility box the browser hit-tests, pre-paints and
  // runs its visibility observer over on every frame. With the pane open, a ☰
  // press at 4x CPU throttle took 200-300ms against ~40ms with it shut. The pane
  // now builds batches of cards as they come near (highlights-editor.js), so:
  //   • what is in the DOM is a screenful or two of cards, not all of them;
  //   • ◀ ▶ to a card far down the list builds it, lights it and shows it;
  //   • the scroll spy still says which card is at the top.
  {
    const marked = [];
    for (let c = 0; c < 40; c += 1) {
      marked.push("# Chapter " + (c + 1) + "\\n");
      for (let s = 0; s < 50; s += 1) {
        marked.push("Marked paragraph " + (s + 1) + " of chapter " + (c + 1) + ", with <mark data-color=\\"yellow\\">gloss " + c + "-" + s + "</mark> and the rest of the sentence after it.\\n");
      }
    }
    state.notes = marked.join("\\n");
    api.setNotesScrolledSource(null);
    api.invalidateRenderedBlockCache();
    await api.renderNotesView();
    await settle(1500);
    // A ☰ press: the class flip, the style and layout it causes, and the hit
    // test the next tap pays. Median of nine. Taken with the pane shut first, so
    // the pane is judged by what it ADDS to a press on this machine.
    const pressMs = async () => {
      const toolbar = document.getElementById("mainToolbar");
      const xs = [];
      for (let i = 0; i < 9; i += 1) {
        const t0 = performance.now();
        toolbar.classList.toggle("mobile-open", i % 2 === 0);
        await Promise.resolve();
        void document.body.offsetHeight;
        document.elementFromPoint(innerWidth / 2, innerHeight * 0.75);
        xs.push(performance.now() - t0);
      }
      toolbar.classList.remove("mobile-open");
      xs.sort((a, b) => a - b);
      return xs[4];
    };
    const pressShut = await pressMs();
    api.openHighlightSplit("notes");
    await settle(2500);
    const body = document.getElementById("highlightCycleBody");
    const count = () => (document.getElementById("highlightCycleCount")?.textContent || "").trim();
    const total = 40 * 50;
    const elements = body ? body.getElementsByTagName("*").length : 0;
    const cards = body ? body.querySelectorAll(".hl-note").length : 0;
    push("the Highlights pane builds only the cards near the screen", (() => {
      if (!body || !api.isHighlightSplitOpen()) return "the pane did not open";
      if (!count().endsWith("/ " + total)) return "the pane lists " + JSON.stringify(count()) + ", not " + total + " highlights";
      if (elements > budget.paneElements) return elements + " elements in the pane for " + total + " highlights";
      return true;
    })(), elements + " elements, " + cards + " cards built of " + total);

    // ...and the same press with it open: about what it costs shut (0.5ms
    // both), where it was 1.6ms against 0.4ms when every card was built.
    {
      const open = await pressMs();
      const allowed = pressShut * budget.panePressRatio + budget.panePressSlackMs;
      push("a press beside the Highlights pane costs about what it costs without it", open > allowed
        ? "a ☰ toggle took " + open.toFixed(1) + "ms with the pane open, " + pressShut.toFixed(1) + "ms with it shut"
        : true, open.toFixed(1) + "ms open, " + pressShut.toFixed(1) + "ms shut");
    }

    const far = Math.floor(total * 0.75);
    api.cycleHighlightBy(far);
    await settle(900);
    push("◀ ▶ to a card far down the list builds it and shows it", (() => {
      if (count() !== (far + 1) + " / " + total) return "the counter says " + JSON.stringify(count());
      const current = body.querySelector(".hl-note.is-current");
      if (!current) return "no card is lit";
      if (!current.textContent.includes("gloss " + Math.floor(far / 50) + "-" + (far % 50))) {
        return "the lit card is " + JSON.stringify(current.textContent.trim().slice(0, 60));
      }
      const box = body.getBoundingClientRect();
      const rect = current.getBoundingClientRect();
      if (rect.bottom <= box.top || rect.top >= box.bottom) return "the lit card is off the pane, " + Math.round(rect.top - box.top) + "px from its top";
      return true;
    })());

    body.scrollTop = Math.round(body.scrollHeight * 0.3);
    body.dispatchEvent(new Event("scroll"));
    await settle(600);
    push("the pane's counter follows a scroll through unbuilt cards", (() => {
      const current = body.querySelector(".hl-note.is-current");
      if (!current) return "no card is lit after the scroll";
      const box = body.getBoundingClientRect();
      const rect = current.getBoundingClientRect();
      if (rect.bottom <= box.top || rect.top >= box.bottom) return "the lit card is off the pane after the scroll";
      const at = Number(count().split("/")[0]);
      if (!(at > 1 && at - 1 < far)) return "the counter says " + JSON.stringify(count()) + " after scrolling to 30%";
      return true;
    })(), count());

    api.closeHighlightSplit();
    state.notes = md;
    api.setNotesScrolledSource(null);
    api.invalidateRenderedBlockCache();
    await api.renderNotesView();
    await settle(600);
  }

  R.observer?.disconnect();
  return results;
}`;

const API_SRC = `async () => {
  const paths = [
    "/src/render/block-cache.js?v=__BUILD__",
    "/src/render/preprocess.js?v=__BUILD__",
    "/src/notes/notes-view.js?v=__BUILD__",
    "/src/notes/toc.js?v=__BUILD__",
    "/src/notes/paged-view.js?v=__BUILD__",
    "/src/notes/anchors.js?v=__BUILD__",
    "/src/notes/scroll-anchor.js?v=__BUILD__",
    "/src/notes/raw-offset.js?v=__BUILD__",
    "/src/format/locate-selection.js?v=__BUILD__",
    "/src/format/highlight.js?v=__BUILD__",
    "/src/format/render-toolbar.js?v=__BUILD__",
    "/src/notes/selection.js?v=__BUILD__",
    "/src/panels/highlight-cycle.js?v=__BUILD__",
    "/src/ui/view-mode.js?v=__BUILD__",
    "/src/ui/boot-screens.js?v=__BUILD__",
    "/src/cloud/supabase-client.js?v=__BUILD__",
    "/src/cards/new-deck.js?v=__BUILD__",
    "/src/boot.js?v=__BUILD__",
    "/src/core/state.js?v=__BUILD__"
  ];
  const mods = await Promise.all(paths.map((p) => import(p)));
  const api = {};
  for (const m of mods) for (const k of Object.keys(m)) if (!(k in api)) api[k] = m[k];
  // Live reads. Copying the keys above snapshots every binding, and the two
  // things this check has to watch CHANGE after that copy.
  const scrollAnchor = mods[paths.indexOf("/src/notes/scroll-anchor.js?v=__BUILD__")];
  api.readingAnchorNow = () => scrollAnchor.currentReadingAnchor;
  // Persistence lives in its own module and may not exist yet on an older
  // build — the case that needs it says so rather than throwing.
  try {
    const rp = await import("/src/notes/reading-position.js?v=__BUILD__");
    api.storedReadingPosition = () => rp.readStoredReadingPosition(api.currentDeckKey());
    api.flushStoredReadingPosition = () => rp.flushReadingPositionSave();
  } catch (_) { api.storedReadingPosition = null; }
  return api;
}`;

async function attempt(base, errors, budget) {
  const browser = await launch({
    headless: "new", executablePath: CHROME,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--window-size=390,844"]
  });
  try {
    const page = await browser.newPage();
    // A phone, because that is where this was reported and where the main
    // thread has the least to spare.
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setRequestInterception(true);
    page.on("request", (r) => (r.url().includes("cdn.jsdelivr.net") ? r.abort() : r.continue()));
    for (const lib of [
      "recall-clipper/vendor/marked.min.js", "recall-clipper/vendor/purify.min.js",
      "recall-clipper/vendor/katex/katex.min.js", "recall-clipper/vendor/katex/auto-render.min.js"
    ]) {
      const full = path.join(ROOT, lib);
      if (existsSync(full)) await page.evaluateOnNewDocument(readFileSync(full, "utf8"));
    }
    await page.goto(`${base}/index.html`, { waitUntil: "domcontentloaded", timeout: 90000 });
    // No .catch() here. A page that never boots is the loudest failure this
    // check can find, and swallowing the rejection turned it into the quietest:
    // the next line asks whether marked and DOMPurify are present, a dead page
    // has neither, and the answer was "skipped" rather than "the app did not
    // start".
    await page.waitForFunction(() => !document.documentElement.classList.contains("app-booting"), { timeout: 30000 });
    // marked and DOMPurify are VENDORED and same-origin now (vendor/marked-14.1.2,
    // vendor/dompurify-3.1.6) — that is the whole point of 3c4b8e2 and of
    // tools/offline-check.mjs. "Unavailable" was a real possibility while they
    // were CDN <script> tags; today it means the page is broken, so this fails
    // rather than returning a null that reads as "nothing to report".
    if (!(await page.evaluate(() => Boolean(window.marked && window.DOMPurify)))) {
      throw new Error("marked/DOMPurify never loaded — they are vendored and same-origin, so the page is broken");
    }
    await new Promise((r) => setTimeout(r, 2500));

    const setup = await page.evaluate(
      async (setupSrc, apiSrc) => (0, eval)("(" + setupSrc + ")")(apiSrc),
      SETUP_SRC, API_SRC
    );
    if (!setup || setup.width < 200 || setup.height < 200) {
      return [{ name: "setup", ok: false, detail: `#notesView is ${setup ? setup.width + "x" + setup.height : "missing"} — nothing below would mean anything` }];
    }

    // ── Tapping the app menu while the book is opening ─────────────────────
    //
    // Driven from here, through the real input pipeline, because that is the
    // reported experience: "I click the app menu button and it opens after 5
    // seconds". A synthesised dispatchEvent inside the page cannot show this at
    // all — it runs the handler synchronously and so measures the handler, not
    // the wait. What a reader feels is the event sitting in a queue behind
    // whatever the main thread is already doing, and then the handler.
    const tapCases = [];
    // A window-level capture listener, so it runs BEFORE every handler the app
    // registers. `timeStamp` on a trusted event is when the browser generated
    // it, so `now - timeStamp` at the top of the capture phase is exactly how
    // long the press sat waiting for the main thread — which is the thing the
    // reader is complaining about, and the only part of the wall clock below
    // that belongs to the app rather than to the debugging protocol.
    await page.evaluate(() => {
      window.__tap = null;
      window.addEventListener("pointerdown", (e) => {
        if (!window.__tap) window.__tap = { waited: performance.now() - e.timeStamp };
      }, { capture: true, once: false });
    });
    await page.evaluate((src) => (0, eval)("(" + src + ")")(), START_RENDER_SRC);
    const tapStarted = Date.now();
    try {
      await page.click("#mobileMenuBtn");
      await page.waitForFunction(
        () => document.getElementById("mainToolbar")?.classList.contains("mobile-open"),
        { timeout: 20000, polling: "raf" }
      );
      const wallMs = Date.now() - tapStarted;
      const waited = await page.evaluate(() => (window.__tap ? Math.round(window.__tap.waited) : -1));
      tapCases.push({
        name: "the app menu answers a press while a book is still opening",
        ok: waited >= 0 && waited <= budget.busyTapMs,
        detail: waited < 0
          ? "the press was never delivered"
          : `the press waited ${waited}ms for the main thread`,
        measured: `waited ${waited}ms (${wallMs}ms wall clock, protocol overhead included)`
      });
    } catch (e) {
      tapCases.push({
        name: "the app menu answers a press while a book is still opening",
        ok: false,
        detail: `the drawer never opened (${String(e.message).split("\n")[0]})`,
        measured: ""
      });
    }
    // Close it again, or every later case runs under an open drawer.
    await page.evaluate(() => document.getElementById("toolbarCloseBtn")?.click());

    // The render is still going; wait it out before the rest of the cases.
    await page.waitForFunction(() => window.__recall.renderDone === true, { timeout: 120000, polling: 200 });

    return await page.evaluate(
      async (probeSrc, budgetIn, tapIn) => (0, eval)("(" + probeSrc + ")")(budgetIn, tapIn),
      PROBE, budget, tapCases
    );
  } finally {
    await browser.close();
  }
}

const servers = [];
try {
  const server = await serveOn(ROOT);
  servers.push(server.proc);
  await new Promise((r) => setTimeout(r, 800));

  const errors = [];
  let results = null;
  let launchError = null;
  for (let tries = 0; tries < 2 && results == null; tries += 1) {
    if (tries) await new Promise((r) => setTimeout(r, 1500));
    try {
      results = await attempt(server.base, errors, BUDGET);
      // attempt() no longer returns null for a missing library — it throws, and
      // the libraries are vendored same-origin so a miss means a broken page.
      // A null here would be a bug in attempt() itself, and is reported as one
      // rather than as a reason to stop quietly.
      if (results == null) {
        throw new Error("the probe returned nothing — attempt() fell through without a result");
      }
    } catch (e) {
      launchError = e;
    }
  }
  if (results == null) throw launchError || new Error("interaction-scale-check could not run");

  const failed = results.filter((r) => !r.ok);
  for (const r of results) {
    const tail = r.ok ? (r.measured ? `  ·  ${r.measured}` : "") : `\n        ${r.detail}`;
    console.log(`  ${r.ok ? "ok  " : "FAIL"}  ${r.name}${tail}`);
  }
  const real = errors.filter((e) => !/marked is not defined|renderMathInElement/.test(e));
  for (const e of real.slice(0, 5)) console.log(`  PAGE ERROR  ${e.split("\n")[0]}`);
  console.log(`\n${results.length} interaction cases · ${failed.length} failed${real.length ? ` · ${real.length} page error(s)` : ""}`);
  process.exitCode = failed.length || real.length ? 1 : 0;
} finally {
  for (const s of servers) s.kill();
}
