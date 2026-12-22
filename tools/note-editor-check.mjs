// Can you format a highlight's note with the keyboard, and does Ctrl+E stop
// flipping the view behind the popup?
//
// Nothing in this repo drove `.highlight-note-editor` at all before this file —
// the popup is where a note about a highlight is actually written, and it had no
// check of any kind. What that cost is the report this answers: "Ctrl+E and all
// other text formatting features in raw/rendered mode are not applicable to the
// highlighted note popup."
//
// Ctrl+E was worse than not working. The global handler in src/main.js catches
// it wherever it lands, deliberately, so it still fires from inside the notes
// and card textareas — and pressed inside this popup it flipped the NOTES view
// behind it while the reader typed. So the assertion that matters most below is
// a negative one: state.viewMode and isNotesEditing() must be exactly what they
// were before the key was pressed.
//
// The same battery runs against the in-place editor in the side-by-side pane,
// because that is the other place a note is written and the two must not
// disagree about what a key does.
//
// ── ...and what a PRESS does ──────────────────────────────────────────────
//
// A note listed beside its highlight used to open into raw markdown on a single
// click, with the caret pinned to the end of the text — so it could not be
// selected out of, could not be formatted where it stood, and could not be
// opened at the sentence the reader was looking at. The cases below are the
// three halves of the answer: a click leaves it rendered and raises the pill
// over it, a triple-click crosses to the markdown at the word under the
// pointer, and Ctrl+E flips the two rather than closing the editor.
//
//   node tools/note-editor-check.mjs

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

const API_SRC = `async () => {
  const paths = [
    "/src/notes/notes-view.js?v=__BUILD__",
    "/src/notes/highlight-note-editor.js?v=__BUILD__",
    "/src/notes/selection.js?v=__BUILD__",
    "/src/notes/notes-history.js?v=__BUILD__",
    "/src/notes/notes-view.js?v=__BUILD__",
    "/src/format/selection-tools.js?v=__BUILD__",
    "/src/panels/highlights-editor.js?v=__BUILD__",
    "/src/panels/highlights-panel.js?v=__BUILD__",
    "/src/panels/highlight-cycle.js?v=__BUILD__",
    "/src/format/highlight-notes.js?v=__BUILD__",
    "/src/ui/view-mode.js?v=__BUILD__",
    "/src/ui/chrome.js?v=__BUILD__",
    "/src/ui/boot-screens.js?v=__BUILD__",
    "/src/cloud/supabase-client.js?v=__BUILD__",
    "/src/cards/new-deck.js?v=__BUILD__",
    "/src/boot.js?v=__BUILD__",
    "/src/core/state.js?v=__BUILD__",
    "/src/core/dom.js?v=__BUILD__"
  ];
  const mods = await Promise.all(paths.map((p) => import(p)));
  const api = {};
  for (const m of mods) for (const k of Object.keys(m)) if (!(k in api)) api[k] = m[k];
  return api;
}`;

// One annotated highlight and one bare one, in the ordinary storage form.
const FIXTURE = [
  "# A chapter",
  "",
  'A paragraph with <mark data-note="hn-aaaa">an annotated span</mark> in it.',
  "",
  "Another with <mark>a plain highlight</mark> in it.",
  "",
  "<!--recall:highlight-notes-->",
  "",
  '<!--hn:hn-aaaa “an annotated span”-->',
  "",
  "What I wrote about it.",
  "<!--/recall:highlight-notes-->"
].join("\n");

const SETUP_SRC = `async (apiSrc, fixture) => {
  const api = await (0, eval)(apiSrc)();
  const settle = (ms) => new Promise((r) => setTimeout(r, ms));
  window.__recall = { api, settle };
  api.setSupabaseClient({
    auth: {
      getSession: async () => ({ data: { session: { user: { id: "u1" }, access_token: "t" } }, error: null }),
      getUser: async () => ({ data: { user: { id: "u1" } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => ({ error: null })
    },
    from: () => { throw new Error("note-editor-check does not touch the network"); },
    storage: { from: () => ({ list: async () => ({ data: [], error: null }) }) }
  });
  for (let i = 0; i < 80 && document.getElementById("setupOverlay")?.hidden !== false; i += 1) await settle(50);
  api.setSignedIn(true);
  api.showAuthenticatedUI();
  api.initAppForUser();
  await settle(600);
  api.createNewDeck({ title: "Note editor fixture", notesMode: true });
  await settle(400);
  api.setViewMode("notes");
  await settle(300);
  api.commitNotesEditIfActive();
  await settle(300);
  api.state.notes = fixture;
  api.setNotesScrolledSource(null);
  await api.renderNotesView();
  await settle(500);
  return document.querySelectorAll("#notesView mark").length;
}`;

const chrome = findChrome();
if (!chrome) { console.log("note-editor-check: no Chrome on this machine — skipping."); process.exit(0); }

const server = await serveOn(ROOT);
const launched = await launchChrome(chrome);
const client = await connect(launched.wsUrl);
const page = await openPage(client);

let failures = 0;
// Every assertion reached, for the tally at the end. See tools/check.mjs.
let ran = 0;
function check(name, ok, detail = "") {
  ran += 1;
  if (!ok) failures += 1;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
}

// A real key, through the input pipeline, because the whole question is which
// listener sees it and in what order. Dispatching a synthetic KeyboardEvent
// would answer a different question.
async function press(key, { ctrl = true, shift = false } = {}) {
  const modifiers = (ctrl ? 2 : 0) | (shift ? 8 : 0);
  // What a keyboard sends: Shift makes it the capital.
  const common = { modifiers, key: shift ? key.toUpperCase() : key, code: `Key${key.toUpperCase()}`, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) };
  await page.call("Input.dispatchKeyEvent", { type: "rawKeyDown", ...common });
  await page.call("Input.dispatchKeyEvent", { type: "keyUp", ...common });
  await new Promise((r) => setTimeout(r, 180));
}

const NAMED_KEYS = { Escape: 27, Enter: 13, Backspace: 8 };
async function pressNamed(key, { ctrl = false } = {}) {
  const common = { modifiers: ctrl ? 2 : 0, key, code: key, windowsVirtualKeyCode: NAMED_KEYS[key] };
  await page.call("Input.dispatchKeyEvent", { type: "rawKeyDown", ...common });
  await page.call("Input.dispatchKeyEvent", { type: "keyUp", ...common });
  await new Promise((resolve) => setTimeout(resolve, 200));
}
async function type(text) {
  for (const ch of text) await page.call("Input.dispatchKeyEvent", { type: "char", text: ch });
  await new Promise((resolve) => setTimeout(resolve, 250));
}

try {
  await page.call("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await page.goto(`${server.base}/index.html`);
  await new Promise((r) => setTimeout(r, 1200));
  const marks = await page.evaluate(SETUP_SRC, API_SRC, FIXTURE);
  if (!marks) throw new Error("the fixture rendered no highlights");

  // ── The popup ────────────────────────────────────────────────────────────
  const opened = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    const mark = document.querySelector("#notesView mark[data-note]");
    api.openHighlightNoteEditor(0, mark.getBoundingClientRect(), api.highlightNoteTextAt(0));
    await settle(300);
    const root = document.querySelector(".highlight-note-editor");
    const area = root.querySelector("[data-note-edit-value]");
    for (let i = 0; i < 100 && !root.querySelector(".note-live .cm-content"); i += 1) await settle(50);
    await settle(200);
    const live = root.querySelector(".note-live");
    const read = {
      live: Boolean(live && !live.hidden && live.querySelector(".cm-content")),
      kind: root.querySelector(".notes-editor-switch")?.dataset.kind,
      tabs: root.querySelectorAll(".note-editor-mode").length,
      typing: Boolean(live?.contains(document.activeElement)),
      inside: root.contains(document.activeElement)
    };
    area.focus();
    area.setSelectionRange(0, "What I wrote".length);
    return {
      read,
      open: !root.hidden,
      value: area.value,
      viewMode: api.state.viewMode,
      editing: api.isNotesEditing()
    };
  }`);
  check("the note popup opens on the highlight's own note",
    opened.open && opened.value === "What I wrote about it.", JSON.stringify(opened.value));
  check("...in Live editing, with the Notes' Live | Source switch and no Write/Preview tabs",
    opened.read.live && opened.read.kind === "live" && opened.read.tabs === 0, JSON.stringify(opened.read));
  check("...to be read: no caret in it, the focus still in the window",
    !opened.read.typing && opened.read.inside, JSON.stringify(opened.read));

  await press("b");
  const bolded = await page.evaluate(`() => {
    const { api } = window.__recall;
    const area = document.querySelector(".highlight-note-editor [data-note-edit-value]");
    return { value: area.value, viewMode: api.state.viewMode, editing: api.isNotesEditing() };
  }`);
  check("Ctrl+B bolds the selection in the popup",
    bolded.value === "**What I wrote** about it.", JSON.stringify(bolded.value));

  await press("i");
  const italic = await page.evaluate(`() => document.querySelector(".highlight-note-editor [data-note-edit-value]").value`);
  check("...and Ctrl+I italicises what it left selected",
    italic === "***What I wrote*** about it.", JSON.stringify(italic));

  await press("z");
  const undone = await page.evaluate(`() => document.querySelector(".highlight-note-editor [data-note-edit-value]").value`);
  check("...and Ctrl+Z steps back over it, which native undo cannot",
    undone === "**What I wrote** about it.", JSON.stringify(undone));

  await press("z", { shift: true });
  const redone = await page.evaluate(`() => document.querySelector(".highlight-note-editor [data-note-edit-value]").value`);
  check("...and Ctrl+Shift+Z puts it back",
    redone === "***What I wrote*** about it.", JSON.stringify(redone));

  // The one that was actually broken.
  const before = await page.evaluate(`() => {
    const { api } = window.__recall;
    return { viewMode: api.state.viewMode, editing: api.isNotesEditing() };
  }`);
  await press("e");
  const flipped = await page.evaluate(`() => {
    const { api } = window.__recall;
    const root = document.querySelector(".highlight-note-editor");
    return {
      viewMode: api.state.viewMode,
      editing: api.isNotesEditing(),
      kind: root.querySelector(".notes-editor-switch").dataset.kind,
      sourceShown: root.querySelector(".note-live").hidden && document.activeElement === root.querySelector(".note-editor-input"),
      remembered: localStorage.getItem("recall:notes-editor-v1")
    };
  }`);
  check("Ctrl+E flips the POPUP from Live to Source, and remembers it as the Notes do",
    flipped.kind === "source" && flipped.sourceShown && flipped.remembered === "source", JSON.stringify(flipped));
  check("...and leaves the note behind it exactly as it was",
    flipped.viewMode === before.viewMode && flipped.editing === before.editing,
    `viewMode ${before.viewMode}→${flipped.viewMode}, raw editor ${before.editing}→${flipped.editing}`);

  await press("e");
  const back = await page.evaluate(`() => {
    const root = document.querySelector(".highlight-note-editor");
    return root.querySelector(".notes-editor-switch").dataset.kind === "live" && root.querySelector(".note-live").contains(document.activeElement);
  }`);
  check("...and again flips it back", back);

  // ── The side-by-side pane's in-place editor ─────────────────────────────
  //
  // This used to be the Highlights TAB (api.setViewMode("highlights")). There is
  // no such view any more — the cards are the same cards, rendered by the same
  // renderHighlightsEditor into #highlightCycleBody beside the surface the
  // highlights are on — so the battery is asked of the pane instead. It is the
  // same question as before and one more: a note listed here must behave like a
  // note, which means a click SELECTS rather than dropping into raw markdown.
  const inPlace = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.closeHighlightNoteEditor();
    await settle(200);
    api.setViewMode("notes");
    await settle(400);
    api.openHighlightSplit("notes");
    await settle(700);
    const list = document.getElementById("highlightCycleBody");
    const article = list.querySelector(".hl-note");
    if (!article) return { error: "the pane listed no highlights" };

    // The regression this whole change is about: one click used to open the
    // editor, in raw markdown, caret at the end of the text.
    article.querySelector(".hl-note-body").click();
    await settle(200);
    const openedOnClick = Boolean(article.querySelector(".hl-note-editor .note-editor-input"));

    article.querySelector(".hl-note-edit").click();
    await settle(200);
    const area = article.querySelector(".hl-note-editor .note-editor-input");
    if (!area) return { error: "pressing ✎ opened no textarea", openedOnClick };
    area.focus();
    // Located, not assumed: the popup cases above have already reformatted this
    // note, so a fixed offset would select somebody else's asterisks.
    const at = area.value.indexOf("about it");
    area.setSelectionRange(at, at + "about it".length);
    return { value: area.value, openedOnClick, viewMode: api.state.viewMode };
  }`);
  check("a click on a rendered note leaves it rendered", !inPlace.openedOnClick,
    inPlace.openedOnClick ? "one click dropped straight into raw markdown" : "");
  check("...and ✎ opens that note in place", !inPlace.error, inPlace.error || "");

  if (!inPlace.error) {
    await press("b");
    const inPlaceBold = await page.evaluate(`() => {
      const { api } = window.__recall;
      const area = document.querySelector("#highlightCycleBody .hl-note-editor .note-editor-input");
      return { value: area ? area.value : null, viewMode: api.state.viewMode };
    }`);
    check("...and Ctrl+B works there too, on the same terms",
      inPlaceBold.value === inPlace.value.replace("about it", "**about it**"),
      JSON.stringify(inPlaceBold.value));
    check("...without the view changing under it",
      inPlaceBold.viewMode === "notes", inPlaceBold.viewMode);

    // Ctrl+E used to COMMIT here — the same keystroke as Esc, which left a
    // reader with no way to look at a note's rendered form without giving up
    // their place in it. It flips, like it does everywhere else.
    await press("e");
    const flippedInPlace = await page.evaluate(`() => {
      const root = document.querySelector("#highlightCycleBody .hl-note-editor");
      if (!root) return { gone: true };
      return {
        gone: false,
        kind: root.querySelector(".notes-editor-switch").dataset.kind,
        sourceShown: root.querySelector(".note-live").hidden
      };
    }`);
    check("...and Ctrl+E flips it to Source rather than closing it",
      !flippedInPlace.gone && flippedInPlace.kind === "source" && flippedInPlace.sourceShown,
      flippedInPlace.gone ? "the editor closed" : JSON.stringify(flippedInPlace));

    await press("e");
    const backInPlace = await page.evaluate(`() => {
      const root = document.querySelector("#highlightCycleBody .hl-note-editor");
      return Boolean(root && root.querySelector(".notes-editor-switch").dataset.kind === "live");
    }`);
    check("...and again flips it back to Live", backInPlace);

    const committed = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      const area = document.querySelector("#highlightCycleBody .hl-note-editor .note-editor-input");
      area.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await settle(300);
      return {
        stillEditing: Boolean(document.querySelector("#highlightCycleBody .hl-note-editor .note-editor-input")),
        stored: api.readHighlightNotes(api.state.notes || "").get("hn-aaaa") || "",
        viewMode: api.state.viewMode
      };
    }`);
    check("...and Esc puts the textarea away, saving what was typed",
      !committed.stillEditing && committed.stored === inPlace.value.replace("about it", "**about it**") && committed.viewMode === "notes",
      `editing=${committed.stillEditing} stored=${JSON.stringify(committed.stored)} view=${committed.viewMode}`);
  }

  // ── Triple-click lands the caret where you aimed it ─────────────────────
  //
  // The one that made the panel feel broken: whatever you pressed on, the caret
  // went to the END of the note. On a three-line note that is a nuisance; on a
  // note of several paragraphs it means the gesture tells you nothing about
  // where you will be typing. A long note with distinct paragraphs is used here
  // precisely so "landed near the click" and "landed at the end" cannot be
  // confused for one another.
  const TRIPLE_NOTE = "First paragraph, at the very top.\n\nSecond paragraph, in the middle.\n\nThird paragraph, at the end.";
  const aimed = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.setHighlightNoteAt(1, ${JSON.stringify(TRIPLE_NOTE)}, { rerender: false });
    api.refreshHighlightCycle();
    await settle(600);
    const list = document.getElementById("highlightCycleBody");
    const article = [...list.querySelectorAll(".hl-note")]
      .find((a) => a.dataset.highlightKey === "mark:1");
    if (!article) return { error: "the pane did not list the second highlight" };
    const body = article.querySelector(".hl-note-body");
    const paragraphs = body.querySelectorAll("p");
    if (paragraphs.length < 3) return { error: "the note rendered as " + paragraphs.length + " paragraph(s)" };
    const box = paragraphs[0].getBoundingClientRect();
    const x = Math.round(box.left + box.width / 2);
    const y = Math.round(box.top + box.height / 2);
    (document.elementFromPoint(x, y) || body).dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, detail: 3, clientX: x, clientY: y })
    );
    await settle(300);
    const area = article.querySelector(".hl-note-editor .note-editor-input");
    if (!area) return { error: "a triple-click opened no textarea" };
    return { caret: area.selectionStart, length: area.value.length, firstLine: area.value.indexOf("\\n") };
  }`);
  check("a triple-click opens the editor where you pressed, not at the end",
    !aimed.error && aimed.caret <= aimed.firstLine && aimed.caret < aimed.length,
    aimed.error || `caret ${aimed.caret} of ${aimed.length}, first line ends at ${aimed.firstLine}`);

// ── The floating pill, over the note editors ────────────────────────────────
//
// "Both in the popup and in the dedicated highlights panel the texts are not
// having all the features that we've implemented for raw and rendered nodes in
// notes selection."
//
// The pill is that feature set — bold, colour, highlight, erase, copy, share,
// web search — and neither editor raised it: selecting a phrase in a note about
// a highlight did nothing at all. Both surfaces register as selection targets
// now (src/notes/note-editor-kit.js), so the assertions below are the same
// question asked of each: does the bar appear, does it offer the right
// buttons, and does pressing one actually change the note.
const pillPopup = await page.evaluate(`async () => {
  const { api, settle } = window.__recall;
  api.setViewMode("notes");
  await settle(300);
  api.openHighlightNoteEditor(0, { top: 100, left: 100, bottom: 120, right: 200 }, "A sentence to format.");
  await settle(400);
  const area = document.querySelector(".highlight-note-editor .note-editor-input");
  area.focus();
  const at = area.value.indexOf("to format");
  area.setSelectionRange(at, at + "to format".length);
  api.positionNotesSelectionButton();
  await settle(120);
  const pill = document.getElementById("selectionFloat");
  const shown = {
    visible: !pill.hidden,
    target: pill.dataset.renderTarget || "",
    format: !document.getElementById("selectionFloatFormat").hidden,
    highlight: !document.getElementById("highlightSelectionBtn").hidden,
    // Neither of these has a home in a note ABOUT a highlight: a cloze here
    // would be listed by the Cloze panel as one of the note's own, and
    // "extract into its own note" is a notes-only verb.
    cloze: !document.getElementById("makeClozeFromSelectionBtn").hidden,
    extract: !document.getElementById("extractNoteFromSelectionBtn").hidden
  };
  // ...and it acts on the note, not on the note behind it.
  const notesBefore = api.state.notes || "";
  api.applyPillHighlight("green");
  await settle(200);
  const after = document.querySelector(".highlight-note-editor .note-editor-input");
  return {
    shown,
    value: after ? after.value : "",
    notesUntouched: (api.state.notes || "") === notesBefore
  };
}`);

check("the pill appears over the note popup in Live editing",
  pillPopup.shown.visible && pillPopup.shown.target === "highlight-note",
  `visible=${pillPopup.shown.visible} target=${pillPopup.shown.target}`);
check("...offering formatting and highlight, but not cloze or split-out",
  pillPopup.shown.format && pillPopup.shown.highlight
    && !pillPopup.shown.cloze && !pillPopup.shown.extract,
  `format=${pillPopup.shown.format} highlight=${pillPopup.shown.highlight} cloze=${pillPopup.shown.cloze} extract=${pillPopup.shown.extract}`);
check("...and its Highlight marks up the NOTE, not the note behind it",
  /<mark[^>]*>to format<\/mark>/.test(pillPopup.value) && pillPopup.notesUntouched,
  JSON.stringify(pillPopup.value));

// ...and beside the words rather than over in a corner: the text box it used to
// measure is out of sight, a pixel wide, behind Live editing. Then the same in
// Source, which is that text box.
const pillPlace = await page.evaluate(`async () => {
  const { api, settle } = window.__recall;
  const root = document.querySelector(".highlight-note-editor");
  const measure = async () => {
    const area = root.querySelector(".note-editor-input");
    area.focus();
    const at = area.value.indexOf("sentence");
    area.setSelectionRange(at, at + "sentence".length);
    api.positionNotesSelectionButton();
    await settle(150);
    const pill = document.getElementById("selectionFloat");
    const box = pill.getBoundingClientRect();
    const win = root.getBoundingClientRect();
    return {
      visible: !pill.hidden && pill.dataset.renderTarget === "highlight-note",
      near: box.bottom > win.top - 60 && box.top < win.bottom && box.left < win.right && box.right > win.left
    };
  };
  const live = await measure();
  root.querySelector(".notes-editor-switch").click();
  await settle(200);
  const source = await measure();
  api.applyPillHighlight("blue");
  await settle(200);
  root.querySelector(".notes-editor-switch").click();
  await settle(200);
  api.closeHighlightNoteEditor();
  await settle(300);
  return { live, source, stored: api.readHighlightNotes(api.state.notes || "").get("hn-aaaa") || "" };
}`);

check("...placed by the words selected, in Live and in Source",
  pillPlace.live.visible && pillPlace.live.near && pillPlace.source.visible && pillPlace.source.near, JSON.stringify([pillPlace.live, pillPlace.source]));
check("...and what it does in Source is stored in the note too",
  /<mark[^>]*>sentence<\/mark>/.test(pillPlace.stored || ""), JSON.stringify((pillPlace.stored || "").slice(0, 80)));

const pillPanel = await page.evaluate(`async () => {
  const { api, settle } = window.__recall;
  api.setViewMode("notes");
  await settle(400);
  api.openHighlightSplit("notes");
  await settle(700);
  const list = document.getElementById("highlightCycleBody");
  const article = list.querySelector(".hl-note");
  article.querySelector(".hl-note-edit").click();
  await settle(300);
  const kit = article.querySelector(".hl-note-editor");
  if (!kit) return { error: "pressing ✎ opened no editor" };
  const toolbar = kit.querySelector(".edit-toolbar");
  const area = kit.querySelector(".note-editor-input");
  area.focus();
  const at = area.value.indexOf("sentence");
  area.setSelectionRange(at, at + "sentence".length);
  api.positionNotesSelectionButton();
  await settle(150);
  const pill = document.getElementById("selectionFloat");
  const result = {
    // The in-place editor is the whole kit now, not a lone textarea.
    toolbar: Boolean(toolbar && toolbar.querySelectorAll("button").length > 5),
    live: !kit.querySelector(".note-live").hidden && Boolean(kit.querySelector(".cm-content")),
    mirror: Boolean(kit.querySelector(".highlight-textarea-backdrop")),
    visible: !pill.hidden && pill.dataset.renderTarget === "highlight-note"
  };
  api.applyPillHighlight("pink");
  await settle(250);
  result.value = kit.querySelector(".note-editor-input")?.value || "";
  api.commitOpenNote();
  await settle(300);
  result.stored = api.readHighlightNotes(api.state.notes || "").get("hn-aaaa") || "";
  return result;
}`);

check("the pane's editor carries the popup's whole kit",
  !pillPanel.error && pillPanel.toolbar && pillPanel.live && pillPanel.mirror,
  pillPanel.error || `toolbar=${pillPanel.toolbar} live=${pillPanel.live} mirror=${pillPanel.mirror}`);
check("...and the pill appears over it as well",
  Boolean(pillPanel.visible), String(pillPanel.visible));
check("...writing through to the same note the popup writes to",
  /<mark[^>]*>sentence<\/mark>/.test(pillPanel.stored || ""),
  JSON.stringify((pillPanel.stored || "").slice(0, 80)));

// ── ...and over a card with NO editor open at all ──────────────────────────
//
// The half that made "a click selects" a real answer rather than a smaller
// feature set. Until now the pill only appeared over a registered target, and
// the only registration was the one an open editor makes — so selecting a
// phrase in a rendered note did nothing, and the only way to bold a word was to
// open the editor first, which is the behaviour this change removes. A rendered
// card registers itself (registerCardTarget), under the same name the kit uses,
// so cloze and split-out stay withheld here exactly as they are in the popup.
const pillRendered = await page.evaluate(`async () => {
  const { api, settle } = window.__recall;
  api.setHighlightNoteAt(0, "A rendered sentence to format.", { rerender: false });
  api.refreshHighlightCycle();
  await settle(600);
  const list = document.getElementById("highlightCycleBody");
  const article = [...list.querySelectorAll(".hl-note")].find((a) => a.dataset.highlightKey === "mark:0");
  if (!article) return { error: "the pane did not list the annotated highlight" };
  const body = article.querySelector(".hl-note-body");
  if (article.querySelector(".hl-note-editor")) return { error: "an editor was already open" };
  // The press that registers the card, then a real selection inside it.
  // pointerup as well as pointerdown: the touch-selection controller treats a
  // pointerdown with no matching up as a drag still in progress, and the pill
  // deliberately draws nothing while one is (selectionGestureIsLive).
  body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  body.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  const text = [...body.querySelectorAll("p")][0]?.firstChild;
  if (!text) return { error: "the note rendered no text to select" };
  const at = text.textContent.indexOf("sentence");
  const range = document.createRange();
  range.setStart(text, at);
  range.setEnd(text, at + "sentence".length);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  api.positionNotesSelectionButton();
  await settle(150);
  const pill = document.getElementById("selectionFloat");
  const result = {
    visible: !pill.hidden && pill.dataset.renderTarget === "highlight-note",
    // Cloze is withheld on a note, whichever half of it is on screen.
    cloze: !document.getElementById("makeClozeFromSelectionBtn")?.hidden,
    editorOpen: Boolean(article.querySelector(".hl-note-editor"))
  };
  api.applyPillHighlight("green");
  await settle(400);
  result.stored = api.readHighlightNotes(api.state.notes || "").get("hn-aaaa") || "";
  return result;
}`);

check("the pill appears over a rendered card with no editor open",
  !pillRendered.error && pillRendered.visible && !pillRendered.editorOpen,
  pillRendered.error || `visible=${pillRendered.visible} editorOpen=${pillRendered.editorOpen}`);
check("...and formatting there is written into that highlight's note",
  /<mark[^>]*>sentence<\/mark>/.test(pillRendered.stored || ""),
  JSON.stringify((pillRendered.stored || "").slice(0, 80)));
check("...with cloze still withheld, because a note is not a card face",
  !pillRendered.cloze, String(pillRendered.cloze));

  // ── The Notes' own editor, in a note ────────────────────────────────────
  //
  // Live editing, the / menu and the [[ picker were built for one text box.
  // These ask whether a note really has them, and whether anything done in the
  // note reaches the Notes behind it — the text, the undo, or the editor.
  const OPEN_NOTE = `async (index, text) => {
    const { api, settle } = window.__recall;
    api.commitOpenNote?.();
    api.closeHighlightNoteEditor();
    await settle(150);
    api.setHighlightNoteAt(index, text, { rerender: false });
    api.openHighlightNoteEditor(index, { top: 120, left: 120, bottom: 140, right: 220 }, text);
    await settle(400);
    return true;
  }`;
  const NOTE = `() => {
    const { api } = window.__recall;
    const root = document.querySelector(".highlight-note-editor");
    const area = root.querySelector(".note-editor-input");
    const slash = document.getElementById("slashMenu");
    const links = document.getElementById("noteLinkPicker");
    const placed = (node) => {
      if (!node || node.hidden) return null;
      const box = node.getBoundingClientRect();
      const win = root.getBoundingClientRect();
      const top = document.elementFromPoint(box.left + 20, box.top + 20);
      return { near: box.left >= win.left - 8 && box.left < win.right && box.top < win.bottom + 8 && box.bottom > win.top - 8, onTop: node.contains(top) };
    };
    return {
      open: !root.hidden,
      value: area.value,
      stored: [...api.readHighlightNotes(api.state.notes || "").values()],
      slash: placed(slash),
      slashText: slash && !slash.hidden ? slash.textContent : "",
      links: placed(links),
      shown: root.querySelector(".note-live .cm-content")?.innerText || "",
      undo: api.notesHistoryDepth().undo
    };
  }`;
  const note = () => page.evaluate(NOTE);
  const until = async (test, ms = 4000) => {
    let last = await note();
    for (const end = Date.now() + ms; !test(last) && Date.now() < end; last = await note()) await new Promise((resolve) => setTimeout(resolve, 80));
    return last;
  };

  await page.evaluate(`() => { document.querySelectorAll(".login-overlay").forEach((n) => n.remove()); window.__recall.api.closeHighlightSplit?.(); }`);
  await page.evaluate(OPEN_NOTE, 0, "## Why it matters\n\nSome **bold** words.");
  let now = await note();
  check("an existing note opens drawn, with none of its Markdown showing",
    now.shown.includes("Why it matters") && now.shown.includes("bold") && !/[#*]/.test(now.shown), JSON.stringify(now.shown));

  await page.evaluate(OPEN_NOTE, 0, "");
  const undoAtOpen = (await note()).undo;
  await type("Typed here");
  now = await until((n) => n.stored.includes("Typed here"));
  check("a blank note opens ready to type, and what is typed is stored",
    now.value === "Typed here" && now.stored.includes("Typed here"), JSON.stringify([now.value, now.stored]));
  await press("z");
  now = await note();
  check("...and Ctrl+Z takes typing back too", now.value !== "Typed here" && now.open, JSON.stringify(now.value));
  await press("z", { shift: true });
  now = await note();
  check("...and Ctrl+Shift+Z returns it, with the Notes' own undo one step on at most",
    now.value === "Typed here" && now.undo <= undoAtOpen + 1, `${JSON.stringify(now.value)} undo ${undoAtOpen}→${now.undo}`);

  await pressNamed("Enter");
  await type("/tab");
  now = await until((n) => n.slash);
  check("the / menu opens in a note, by the caret and in front of the window",
    Boolean(now.slash?.near && now.slash.onTop) && /Table/.test(now.slashText), JSON.stringify(now.slash));
  await pressNamed("Escape");
  now = await note();
  check("...Esc puts the menu away and leaves the note open", !now.slash && now.open);
  await pressNamed("Backspace");
  await type("b");
  await pressNamed("Backspace");
  await pressNamed("Backspace");
  await pressNamed("Backspace");
  await pressNamed("Backspace");
  await type("/table");
  await until((n) => n.slash);
  await pressNamed("Enter");
  now = await until((n) => /\|/.test(n.value));
  check("...and Enter writes the table into the note, not the Notes",
    /\| *-/.test(now.value) && now.value.startsWith("Typed here"), JSON.stringify(now.value.slice(0, 60)));

  await page.evaluate(OPEN_NOTE, 0, "");
  await type("/cloze");
  now = await note();
  check("...with Cloze left out, because a note is not studied", !/Cloze/.test(now.slashText), JSON.stringify(now.slashText.slice(0, 60)));

  await page.evaluate(OPEN_NOTE, 0, "");
  await type("/new callout");
  await until((n) => n.slash);
  await pressNamed("Enter");
  const form = await page.evaluate(`async () => {
    await window.__recall.settle(250);
    const modal = document.querySelector(".callout-editor-modal");
    if (!modal || modal.hidden) return { shown: false };
    const box = modal.getBoundingClientRect();
    const win = document.querySelector(".highlight-note-editor").getBoundingClientRect();
    const hit = document.elementFromPoint(win.left + 30, win.top + 30);
    return { shown: true, onTop: modal.contains(hit) };
  }`);
  await pressNamed("Escape");
  now = await note();
  check("New callout… opens in front of the note, and Esc there leaves the note open",
    form.shown && form.onTop && now.open, JSON.stringify({ ...form, open: now.open }));

  await page.evaluate(OPEN_NOTE, 0, "");
  await type("see [[");
  now = await until((n) => n.links);
  check("[[ opens the picker in a note, by the caret and in front of the window",
    Boolean(now.links?.near && now.links.onTop), JSON.stringify(now.links));
  await pressNamed("Escape");
  now = await note();
  check("...and Esc there leaves the note open", !now.links && now.open && now.value.startsWith("see [["), JSON.stringify(now.value));

  await page.evaluate(OPEN_NOTE, 0, "one two");
  await page.evaluate(`() => { const area = document.querySelector(".highlight-note-editor .note-editor-input"); area.focus(); area.setSelectionRange(7, 7); }`);
  await page.evaluate(`() => { window.__sawKey = []; document.addEventListener("keydown", (e) => window.__sawKey.push(e.key)); }`);
  await pressNamed("Backspace", { ctrl: true });
  now = await note();
  const leaked = await page.evaluate(`() => window.__sawKey`);
  check("Ctrl+Backspace deletes a word of the note, and the page behind never hears it",
    now.value === "one " && !leaked.includes("Backspace"), `${JSON.stringify(now.value)} heard ${JSON.stringify(leaked)}`);
  await pressNamed("Enter", { ctrl: true });
  now = await note();
  check("Ctrl+Enter is Done, with no blank line first",
    !now.open && now.stored.includes("one"), JSON.stringify(now.stored));

  await page.evaluate(OPEN_NOTE, 0, "closing");
  await page.evaluate(`() => document.querySelector(".highlight-note-editor .note-editor-input").focus()`);
  await pressNamed("Escape");
  now = await note();
  check("Esc in the text closes the note", !now.open);

  // ── Two at once ──────────────────────────────────────────────────────────
  const both = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.setViewMode("notes");
    await settle(300);
    api.enterNotesEditing(0);
    for (let i = 0; i < 100 && !document.querySelector("#notesLive .cm-content"); i += 1) await settle(50);
    api.openHighlightNoteEditor(0, { top: 120, left: 120, bottom: 140, right: 220 }, "");
    await settle(300);
    return { notes: document.getElementById("notesEdit").value, live: document.querySelectorAll(".notes-live:not([hidden]) .cm-content").length };
  }`);
  await type("only the note");
  const apart = await page.evaluate(`() => ({
    notes: document.getElementById("notesEdit").value,
    drawn: document.querySelector("#notesLive .cm-content").innerText.includes("only the note"),
    note: document.querySelector(".highlight-note-editor .note-editor-input").value
  })`);
  check("a note and the Notes can both be in Live editing, and keep their text apart",
    both.live === 2 && apart.notes === both.notes && !apart.drawn && apart.note === "only the note", JSON.stringify({ live: both.live, note: apart.note, drawn: apart.drawn }));
  const after = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.closeHighlightNoteEditor();
    await settle(200);
    const live = document.querySelectorAll(".notes-live:not([hidden]) .cm-content").length;
    api.commitNotesEditIfActive();
    await settle(300);
    return { live, stored: [...api.readHighlightNotes(api.state.notes || "").values()] };
  }`);
  check("...and closing the note leaves the Notes' editor open, and the note stored",
    after.live === 1 && after.stored.includes("only the note"), JSON.stringify(after));

  // ── A menu in the pane is not the reader leaving ─────────────────────────
  const paneAt = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.openHighlightSplit("notes");
    await settle(700);
    const article = document.querySelector("#highlightCycleBody .hl-note");
    article.querySelector(".hl-note-edit").click();
    await settle(400);
    return Boolean(article.querySelector(".hl-note-editor .cm-content")?.contains(document.activeElement));
  }`);
  await pressNamed("Enter");
  await type("/new callout");
  await pressNamed("Enter");
  const paneKept = await page.evaluate(`async () => {
    await window.__recall.settle(300);
    const modal = document.querySelector(".callout-editor-modal");
    return { form: Boolean(modal && !modal.hidden), editor: Boolean(document.querySelector("#highlightCycleBody .hl-note-editor")) };
  }`);
  await pressNamed("Escape");
  const paneBack = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    await settle(250);
    const kept = Boolean(document.querySelector("#highlightCycleBody .hl-note-editor"));
    api.commitOpenNote();
    await settle(200);
    return kept;
  }`);
  check("in the pane too, a form the / menu opens leaves the note being edited",
    paneAt && paneKept.form && paneKept.editor && paneBack, JSON.stringify({ paneAt, ...paneKept, paneBack }));

  // ── The drawing sheet ────────────────────────────────────────────────────
  //
  // Handwriting in a note is a picture: you draw in a sheet, and what you drew
  // lands in the markdown where the caret was as an ordinary `![](…)`. Driven
  // here rather than in tools/pdf-preview-check.mjs (which owns the pen ON a
  // paper) because this is a NOTE editor, and because the two are separate
  // engines that could drift.
  //
  // The stroke is a real stylus through Chrome's own input pipeline, for the
  // same reason every other press in this file is real: the sheet reads
  // pointerType off a trusted event.
  const sheet = await page.evaluate(`async () => {
    // The app is not signed in in this harness, so its own overlay covers the
    // screen. A reader drawing in a note has a session.
    document.querySelectorAll(".login-overlay").forEach((n) => n.remove());
    const mod = await import("/src/notes/ink-sheet.js?v=__BUILD__");
    // The palette itself, so the counts below can be compared against what the
    // app actually offers rather than against a number typed here. This asked
    // for exactly five pens and four nibs, which was true on the day it was
    // written and stopped being true the moment the palette grew — a check that
    // fails when a pen is ADDED is a check that has to be edited to add one.
    const palette = await import("/src/format/ink-colors.js?v=__BUILD__");
    const ta = document.querySelector("#notesEdit");
    if (!ta) return { error: "no notes textarea" };
    ta.hidden = false;
    ta.value = "before-after";
    ta.selectionStart = ta.selectionEnd = 6;
    mod.insertInkDrawing(ta, 6);
    await new Promise((r) => setTimeout(r, 200));
    const el = document.querySelector(".ink-sheet");
    // A PAGE, not the old single .ink-sheet-host: the sheet is a scrolling stack
    // of A4 pages now, so that a drawing is not one screenful and is not clipped
    // by the box it happened to be laid out in. The questions below are the ones
    // it always asked; only what they are asked OF has changed.
    const host = document.querySelector(".ink-sheet .hw-page");
    if (!el || el.hidden || !host) return { error: "the sheet did not open" };
    const box = host.getBoundingClientRect();
    const at = document.elementFromPoint(box.left + (box.width / 2), box.top + (box.height / 2));
    return {
      open: mod.isInkSheetOpen(),
      pens: el.querySelectorAll("[data-ink-pen]").length,
      nibs: el.querySelectorAll("[data-ink-width]").length,
      tools: el.querySelectorAll("[data-ink-tool]").length,
      offers: {
        pens: palette.INK_PEN_COLORS.length,
        nibs: palette.INK_WIDTHS.length,
        // The four that mark the page — pen, highlighter, eraser and lasso —
        // not the paper rail's fifth: "text" turns the stylus into a way of
        // selecting words, and a blank drawing sheet has none to select. See
        // INK_DRAW_TOOLS.
        tools: palette.INK_DRAW_TOOLS.length
      },
      // The sheet must be ON TOP. The app's toolbar is z-index 500 and its
      // panels run to 400; a sheet below them is a drawing surface with a row
      // of the app's buttons floating in the middle of it, and — as this check
      // found the first time it ran — one that never receives a stroke at all.
      onTop: Boolean(at && at.closest(".ink-sheet")),
      pages: el.querySelectorAll(".hw-page").length,
      // A point on the page that is actually ON SCREEN. A page is A4-shaped and
      // taller than the window it is shown in, so its own centre is usually
      // below the fold — and the surface resolves a press with
      // document.elementFromPoint (src/handwriting/paper.js), which cannot see
      // what is not displayed. Neither can a finger, which is the point: a
      // press dispatched at a coordinate nobody could reach was testing the
      // rect-walk this deliberately replaced.
      x: Math.round(Math.max(box.left, 0) + (Math.min(box.right, window.innerWidth) - Math.max(box.left, 0)) / 2),
      y: Math.round(Math.max(box.top, 0) + (Math.min(box.bottom, window.innerHeight) - Math.max(box.top, 0)) / 2)
    };
  }`);

  if (sheet.error) {
    check("the ✎ opens a drawing sheet", false, sheet.error);
  } else {
    check("the ✎ opens a drawing sheet", sheet.open, `open=${sheet.open}`);
    // Every pen the palette offers, every nib and every tool — which is the claim
    // this was always making. Stated against the palette so that adding a colour
    // is not a change this file has to be edited for, and so that a rail built
    // from a STALE copy of the list still fails it.
    check("...with every pen, every nib and every tool on it",
      sheet.pens === sheet.offers.pens && sheet.nibs === sheet.offers.nibs
        && sheet.tools === sheet.offers.tools,
      `${sheet.pens}/${sheet.offers.pens} pen(s), ${sheet.nibs}/${sheet.offers.nibs} nib(s), `
        + `${sheet.tools}/${sheet.offers.tools} tool(s)`);
    check("...above everything else on the screen", sheet.onTop, `topmost=${sheet.onTop}`);
    check("...opening on a page rather than a screenful", sheet.pages === 1, `${sheet.pages} page(s)`);

    const stroke = [];
    for (let i = 0; i <= 20; i += 1) {
      stroke.push([sheet.x - 100 + (i * 10), sheet.y + Math.round(Math.sin(i / 3) * 30), 0.5 + (0.3 * Math.sin(i / 5))]);
    }
    await page.penStroke(stroke);

    const drawn = await page.evaluate(`() => {
      const canvas = document.querySelector(".ink-sheet .hw-page canvas");
      if (!canvas) return { painted: 0 };
      const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
      let painted = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 8) painted += 1;
      return { painted };
    }`);
    check("...and a stylus draws on it", drawn.painted > 100, `${drawn.painted} inked pixel(s)`);

    // ── The sheet's pen panel ─────────────────────────────────────────────
    //
    // The sheet has the paper's slim bar and the same panel under its chip
    // (src/handwriting/ink-popover.js), over its own engine. Asked here of the
    // SHEET, because the adapter it goes through is the sheet's own and a
    // panel that opened but changed nothing would pass every check made of the
    // paper's.
    const chipAt = await page.evaluate(`() => {
      const chip = document.querySelector(".ink-sheet .ink-rail-chip");
      const rail = document.querySelector(".ink-sheet-rail");
      if (!chip || !rail) return null;
      const box = chip.getBoundingClientRect();
      return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2), railHeight: rail.getBoundingClientRect().height };
    }`);
    if (!chipAt) {
      check("the sheet's bar has a chip for the pen's settings", false, "no chip on the sheet's rail");
    } else {
      await page.penTap(chipAt.x, chipAt.y);
      await new Promise((r) => setTimeout(r, 120));
      const opened = await page.evaluate(`() => {
        const pop = document.querySelector(".ink-sheet .ink-rail-popover");
        const shown = [...(pop?.querySelectorAll("[data-ink-panel]") || [])].filter((s) => !s.hidden).map((s) => s.dataset.inkPanel);
        return {
          open: Boolean(pop && !pop.hidden),
          shown,
          railHeight: document.querySelector(".ink-sheet-rail").getBoundingClientRect().height
        };
      }`);
      check("the sheet's chip opens the pen's panel", opened.open && opened.shown.join() === "pen",
        `open=${opened.open}, showing ${opened.shown.join(",") || "nothing"}`);
      check("...under the bar, without making the bar any taller", Math.abs(opened.railHeight - chipAt.railHeight) < 1,
        `${chipAt.railHeight}px → ${opened.railHeight}px`);

      const sized = await page.evaluate(`async () => {
        const palette = await import("/src/format/ink-colors.js?v=__BUILD__");
        const prefs = await import("/src/storage/ink-prefs.js?v=__BUILD__");
        const slider = document.querySelector('.ink-sheet [data-ink-slider="pen"]');
        if (!slider) return { error: "no size slider" };
        slider.value = String(palette.inkSliderFromWidth(4.7, palette.INK_WIDTH_RANGE));
        slider.dispatchEvent(new Event("input", { bubbles: true }));
        slider.dispatchEvent(new Event("change", { bubbles: true }));
        return {
          width: prefs.inkPreferences().width,
          readout: document.querySelector('.ink-sheet [data-ink-value="pen"]')?.textContent || "",
          chip: document.querySelector(".ink-sheet .ink-rail-chip")?.title || ""
        };
      }`);
      check("...whose slider sets a size between the presets, not one of them",
        !sized.error && Math.abs(sized.width - 4.7) < 0.15 && /4\.[6-8] pt/.test(sized.chip),
        sized.error || `width=${sized.width}, readout="${sized.readout}", chip="${sized.chip}"`);

      const escaped = await page.evaluate(`async () => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        await new Promise((r) => setTimeout(r, 50));
        return {
          panel: !document.querySelector(".ink-sheet .ink-rail-popover").hidden,
          sheet: !document.querySelector(".ink-sheet").hidden
        };
      }`);
      check("...and Escape puts the panel away, not the drawing", !escaped.panel && escaped.sheet,
        `panel open=${escaped.panel}, sheet open=${escaped.sheet}`);
    }

    // The highlighter on the sheet: a band the drawing shows through. Without
    // an underlay (the sheet has no scan to multiply with) it is painted first
    // on the sheet's own canvas, at its own opacity — never the opaque pen.
    const hlAt = await page.evaluate(`() => {
      const button = document.querySelector('.ink-sheet [data-ink-tool="highlighter"]');
      if (!button) return null;
      const box = button.getBoundingClientRect();
      return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
    }`);
    if (!hlAt) {
      check("the sheet offers the highlighter", false, "no highlighter on the sheet's rail");
    } else {
      await page.penTap(hlAt.x, hlAt.y);
      await new Promise((r) => setTimeout(r, 80));
      const band = [];
      for (let i = 0; i <= 16; i += 1) band.push([sheet.x - 80 + (i * 10), sheet.y + 90, 0.5]);
      await page.penStroke(band);
      await new Promise((r) => setTimeout(r, 120));
      const washed = await page.evaluate(`() => {
        const canvas = document.querySelector(".ink-sheet .hw-page canvas");
        const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
        let translucent = 0;
        for (let i = 3; i < data.length; i += 4) if (data[i] > 30 && data[i] < 160) translucent += 1;
        return { translucent, pressed: document.querySelector('.ink-sheet [data-ink-tool="highlighter"]').getAttribute("aria-pressed") };
      }`);
      check("...and its highlighter lays a translucent band", washed.pressed === "true" && washed.translucent > 200,
        `pressed=${washed.pressed}, ${washed.translucent} translucent pixel(s)`);
      const penAt = await page.evaluate(`() => {
        const box = document.querySelector('.ink-sheet [data-ink-tool="pen"]').getBoundingClientRect();
        return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
      }`);
      await page.penTap(penAt.x, penAt.y);
    }

    const done = await page.evaluate(`async () => {
      const ta = document.querySelector("#notesEdit");
      const before = ta.value;
      document.querySelector(".ink-sheet-done").click();
      // Read SYNCHRONOUSLY. insertPreparedImageUpload puts its placeholder in
      // before its first await, and with no session behind this harness the
      // upload then fails and withdraws it within a few milliseconds — so
      // anything later sees the note exactly as it started and proves nothing.
      const straightAway = ta.value;
      await new Promise((r) => setTimeout(r, 400));
      return {
        inserted: straightAway !== before,
        placedAtCaret: straightAway.startsWith("before") && straightAway.endsWith("-after"),
        isAnImage: straightAway.includes("![") && straightAway.includes("]("),
        closed: document.querySelector(".ink-sheet").hidden,
        withdrawn: ta.value === before
      };
    }`);
    check("Done puts the drawing into the note", done.inserted && done.isAnImage, `inserted=${done.inserted}, image=${done.isAnImage}`);
    check("...exactly where the caret was", done.placedAtCaret, `placed=${done.placedAtCaret}`);
    check("...and closes the sheet", done.closed, `closed=${done.closed}`);
    check("...while an upload that cannot happen takes its placeholder back out",
      done.withdrawn, `withdrawn=${done.withdrawn}`);
  }

  // ── The first note of a session, opened before Live editing has loaded ───
  // The window is placed around an editor that is not there yet, and grows when
  // it arrives. Under a mark near the foot of the screen it has to be placed
  // again, or its last lines and its buttons end up past the edge. No worker,
  // which would answer for the file out of its cache.
  await page.call("Network.enable");
  await page.call("Network.setBypassServiceWorker", { bypass: true });
  await page.call("Network.setCacheDisabled", { cacheDisabled: true });
  await page.call("Fetch.enable", { patterns: [{ urlPattern: "*vendor/codemirror/*" }] });
  let holding = true;
  const held = [];
  const release = (requestId) => page.call("Fetch.continueRequest", { requestId }).catch(() => {});
  const stopHolding = client.on((message) => {
    if (message.method !== "Fetch.requestPaused") return;
    if (holding) held.push(message.params.requestId);
    else release(message.params.requestId);
  });
  await page.goto(`${server.base}/index.html`);
  await new Promise((resolve) => setTimeout(resolve, 1200));
  await page.evaluate(SETUP_SRC, API_SRC, FIXTURE);
  const placed = `() => {
    const root = document.querySelector(".highlight-note-editor");
    const box = root.getBoundingClientRect();
    return { live: Boolean(root.querySelector(".note-live .cm-editor")), height: Math.round(box.height), top: Math.round(box.top), past: Math.round(box.bottom - innerHeight) };
  }`;
  await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    localStorage.removeItem("recall:highlightNoteBox");
    const at = innerHeight - 250;
    api.openHighlightNoteEditor(1, { top: at - 20, left: 120, bottom: at, right: 220 }, "A line of the note.\\n\\n".repeat(12));
    await settle(300);
  }`);
  const loading = await page.evaluate(placed);
  holding = false;
  held.splice(0).forEach(release);
  await new Promise((resolve) => setTimeout(resolve, 1200));
  const loaded = await page.evaluate(placed);
  check("a note opened before Live editing has loaded is all on screen once it has",
    !loading.live && loaded.live && loaded.height > loading.height && loaded.past <= 0 && loaded.top >= 0, JSON.stringify({ loading, loaded }));
  stopHolding();
  await page.call("Fetch.disable");

  // ── Live editing that cannot load ────────────────────────────────────────
  // A fresh page with CodeMirror refused: the note must still be there to write
  // in.
  await page.call("Network.setBlockedURLs", { urls: ["*vendor/codemirror/*"] });
  await page.goto(`${server.base}/index.html`);
  await new Promise((resolve) => setTimeout(resolve, 1200));
  await page.evaluate(SETUP_SRC, API_SRC, FIXTURE);
  const refused = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.openHighlightNoteEditor(1, { top: 120, left: 120, bottom: 140, right: 220 }, "");
    await settle(1200);
    const root = document.querySelector(".highlight-note-editor");
    const area = root.querySelector(".note-editor-input");
    const box = area.getBoundingClientRect();
    return { kind: root.querySelector(".notes-editor-switch").dataset.kind, focused: document.activeElement === area, wide: box.width > 200 && box.height > 80 };
  }`);
  await type("still here");
  const kept = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.closeHighlightNoteEditor();
    await settle(200);
    return [...api.readHighlightNotes(api.state.notes || "").values()];
  }`);
  check("with Live editing refused, the note opens in Source and is written there",
    refused.kind === "source" && refused.focused && refused.wide && kept.includes("still here"), JSON.stringify({ ...refused, kept }));

} finally {
  await client.close?.();
  // close(), not proc.kill(): the kill leaves the profile directory behind,
  // and cdp.mjs's close() is the thing that signals the process GROUP and then
  // sweeps it. Four checks in this suite reached past it straight to the pid
  // and left a Chrome profile in /tmp on every run.
  await launched.close();
  server.proc?.kill();
}

console.log(failures
  ? `\nnote-editor-check: ${failures} failure(s)`
  : "\nnote-editor-check: the note editors own their own keys");
console.log(`CHECK: ${ran} checks · ${failures} failed`);
process.exit(failures ? 1 : 0);
