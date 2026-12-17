// The Notes' editing surfaces in a real page: callouts drawn in the rendered
// Notes, the / menu, and Live editing (the CodeMirror editor that shows the
// Notes rendered everywhere but the line being written).
//
//   node tools/live-editor-browser-check.mjs
//
// The callouts' pure half (markers, types, Notes as PDF) is
// tools/callouts-check.mjs; the / menu's is tools/slash-commands-check.mjs;
// Live editing's decoration rules are tools/live-editor-check.mjs. This file is
// where they meet the app.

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
    "/src/notes/notes-editor.js?v=__BUILD__",
    "/src/notes/slash-menu.js?v=__BUILD__",
    "/src/notes/notes-history.js?v=__BUILD__",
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

const CALLOUTS = [
  "# Callouts",
  "",
  "> [!warning] Mind the gap",
  "> Between the **train** and the platform.",
  "",
  "> [!tip]-",
  "> Folded until opened.",
  "",
  "> [!faq]+ Open by default",
  "> An alias of question.",
  "",
  "> [!wibble]",
  "> Nobody knows this type.",
  "",
  "> Just a quote, with [!note] in it.",
  "",
  "> [!note] Outer",
  "> > [!danger] Inner",
  "> > Nested."
].join("\n");

const SETUP_SRC = `async (apiSrc, editorMode) => {
  if (editorMode) localStorage.setItem("recall:notes-editor-v1", editorMode);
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
    from: () => { throw new Error("live-editor-browser-check does not touch the network"); },
    storage: { from: () => ({ list: async () => ({ data: [], error: null }) }) }
  });
  for (let i = 0; i < 80 && document.getElementById("setupOverlay")?.hidden !== false; i += 1) await settle(50);
  api.setSignedIn(true);
  api.showAuthenticatedUI();
  api.initAppForUser();
  await settle(600);
  api.createNewDeck({ title: "Live editor fixture", notesMode: true });
  await settle(400);
  api.setViewMode("notes");
  await settle(300);
  api.commitNotesEditIfActive();
  await settle(300);
  return true;
}`;

const chrome = findChrome();
if (!chrome) { console.log("live-editor-browser-check: no Chrome on this machine — skipping."); console.log("CHECK: 0 checks · 0 failed"); process.exit(0); }

const server = await serveOn(ROOT);
const launched = await launchChrome(chrome);
const client = await connect(launched.wsUrl);
const page = await openPage(client);

let failures = 0;
let ran = 0;
function check(name, ok, detail = "") {
  ran += 1;
  if (!ok) failures += 1;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
}
const settle = (ms) => new Promise((r) => setTimeout(r, ms));

// LIVE_CHECK_SHOTS=<dir> saves a picture at each stage, to look at.
async function shot(name) {
  const dir = process.env.LIVE_CHECK_SHOTS;
  if (!dir) return;
  const { mkdirSync, writeFileSync } = await import("node:fs");
  mkdirSync(dir, { recursive: true });
  const { data } = await page.call("Page.captureScreenshot", { format: "png" });
  writeFileSync(path.join(dir, `${name}.png`), Buffer.from(data, "base64"));
}

// Real keys, through the input pipeline: which listener sees a key, and in what
// order, is the question for every popup here.
const KEY_CODES = { Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Backspace: 8, Tab: 9, Home: 36, End: 35 };
async function key(name, { ctrl = false, shift = false } = {}) {
  const modifiers = (ctrl ? 2 : 0) | (shift ? 8 : 0);
  const code = KEY_CODES[name] || name.toUpperCase().charCodeAt(0);
  const common = { modifiers, key: name, code: KEY_CODES[name] ? name : `Key${name.toUpperCase()}`, windowsVirtualKeyCode: code };
  await page.call("Input.dispatchKeyEvent", { type: "rawKeyDown", ...common });
  if (name === "Enter") await page.call("Input.dispatchKeyEvent", { type: "char", ...common, text: "\r" });
  await page.call("Input.dispatchKeyEvent", { type: "keyUp", ...common });
  await settle(120);
}
async function type(text) {
  for (const ch of text) {
    await page.call("Input.insertText", { text: ch });
    await settle(25);
  }
  await settle(150);
}

try {
  await page.call("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await page.goto(`${server.base}/index.html`);
  await settle(1200);
  await page.evaluate(SETUP_SRC, API_SRC, process.env.LIVE_CHECK_EDITOR || null);

  // ── Callouts, rendered ───────────────────────────────────────────────────
  const callouts = await page.evaluate(`async (fixture) => {
    const { api, settle } = window.__recall;
    api.state.notes = fixture;
    api.setNotesScrolledSource(null);
    await api.renderNotesView();
    await settle(500);
    const view = document.getElementById("notesView");
    const boxes = [...view.querySelectorAll("blockquote.callout")];
    const read = (box) => ({
      type: box.dataset.callout,
      fold: box.dataset.calloutFold || "",
      title: box.querySelector(".callout-title-text")?.textContent || "",
      body: box.querySelector(".callout-content")?.textContent.trim() || "",
      open: box.querySelector("details") ? box.querySelector("details").open : null,
      rgb: box.style.getPropertyValue("--callout-rgb"),
      strong: Boolean(box.querySelector(".callout-content strong")),
      marker: box.textContent.includes("[!")
    });
    const plainQuote = [...view.querySelectorAll("blockquote:not(.callout)")].map((q) => q.textContent.trim());
    const warning = boxes[0];
    const bg = warning ? getComputedStyle(warning).backgroundColor : "";
    return { list: boxes.map(read), plainQuote, bg, nestedInner: Boolean(view.querySelector("blockquote.callout .callout-content blockquote.callout[data-callout=danger]")) };
  }`, CALLOUTS);
  const byType = (type) => callouts.list.find((c) => c.type === type);
  check("a [!warning] quote is drawn as a warning callout", byType("warning")?.title === "Mind the gap", JSON.stringify(byType("warning")));
  check("...its body keeps its Markdown", byType("warning")?.strong && byType("warning")?.body.startsWith("Between the train"));
  check("...in its own colour, tinted", byType("warning")?.rgb.replace(/\s/g, "") === "236,117,0" && callouts.bg && callouts.bg !== "rgba(0, 0, 0, 0)", callouts.bg);
  check("no callout shows its [!type] marker", callouts.list.every((c) => !c.marker));
  const tip = byType("tip");
  check("[!tip]- starts folded, titled Tip", tip?.fold === "closed" && tip.open === false && tip.title === "Tip", JSON.stringify(tip));
  const faq = byType("question");
  check("[!faq]+ is a question, open", faq?.fold === "open" && faq.open === true && faq.title === "Open by default", JSON.stringify(faq));
  const unknown = callouts.list.find((c) => c.title === "Wibble");
  check("an unknown type is a note titled with its name", unknown?.type === "note", JSON.stringify(unknown));
  check("a quote with [!note] in the middle stays a quote", callouts.plainQuote.some((t) => t.startsWith("Just a quote")));
  check("a callout inside a callout is drawn too", callouts.nestedInner);
  await shot("callouts");


  // ── The / menu, in Source ────────────────────────────────────────────────
  // Source first: the text box is the / menu's model in both editors, so what
  // passes here is what Live editing is checked against further down.
  async function openEditor(mode, text) {
    return page.evaluate(`async (mode, text) => {
      const { api, settle } = window.__recall;
      api.commitNotesEditIfActive();
      await settle(200);
      api.setPreferredNotesEditor(mode);
      api.state.notes = text;
      api.setNotesScrolledSource(null);
      await api.renderNotesView();
      await settle(200);
      api.enterNotesEditing(text.length);
      await settle(200);
      // Live editing loads CodeMirror the first time it opens.
      for (let i = 0; mode === "live" && i < 60 && !document.querySelector("#notesLive .cm-content"); i += 1) await settle(50);
      await settle(100);
      return {
        textarea: !document.getElementById("notesEdit").hidden,
        live: Boolean(document.querySelector("#notesLive:not([hidden]) .cm-content")),
        twin: Boolean(document.querySelector(".highlight-textarea-wrapper.is-live-twin"))
      };
    }`, mode, text);
  }
  const liveState = () => page.evaluate(`() => {
    const content = document.querySelector("#notesLive .cm-content");
    if (!content) return null;
    const lines = [...content.querySelectorAll(".cm-line")].map((line) => ({ cls: line.className, text: line.textContent }));
    return {
      lines,
      focused: content.contains(document.activeElement) || document.activeElement === content,
      blocks: [...content.querySelectorAll(".cm-live-block")].map((b) => b.className),
      tables: content.querySelectorAll(".cm-live-block table").length,
      checkboxes: [...content.querySelectorAll(".cm-live-checkbox")].map((b) => b.getAttribute("aria-checked")),
      callouts: [...content.querySelectorAll(".cm-live-callout-marker")].map((m) => m.textContent),
      maths: content.querySelectorAll(".cm-live-math .katex").length,
      notelinks: [...content.querySelectorAll(".cm-live-notelink")].map((a) => a.textContent),
      bullets: content.querySelectorAll(".cm-live-bullet").length
    };
  }`);
  // Put the caret at an offset through the text box, as the rest of the app does.
  const caretTo = (offset) => page.evaluate(`(offset) => {
    const ta = document.getElementById("notesEdit");
    ta.focus();
    ta.setSelectionRange(offset, offset);
  }`, offset);
  const editorText = () => page.evaluate(`() => document.getElementById("notesEdit").value`);
  const menuState = () => page.evaluate(`() => {
    const menu = document.getElementById("slashMenu");
    return {
      open: Boolean(menu && !menu.hidden),
      rows: menu ? [...menu.querySelectorAll(".slash-menu-row .note-link-picker-title")].map((n) => n.textContent) : [],
      active: menu?.querySelector(".slash-menu-row.is-active .note-link-picker-title")?.textContent || "",
      groups: menu ? [...menu.querySelectorAll(".slash-menu-group")].map((n) => n.textContent) : []
    };
  }`);

  async function slashCases(mode) {
    const tag = mode === "live" ? "Live" : "Source";
    await openEditor(mode, "");
    await type("/");
    let menu = await menuState();
    check(`${tag}: "/" opens the menu, grouped`, menu.open && menu.groups.includes("Text") && menu.groups.includes("Callouts") && menu.rows.length > 40, JSON.stringify({ open: menu.open, groups: menu.groups, n: menu.rows.length }));
    await shot(`slash-${mode}-open`);
    await type("tab");
    menu = await menuState();
    check(`${tag}: typing narrows it to Table`, menu.active === "Table", JSON.stringify(menu.rows));
    await key("Enter");
    let text = await editorText();
    check(`${tag}: Enter writes the table`, text.startsWith("| Column 1 | Column 2 | Column 3 |") && !text.includes("/tab"), JSON.stringify(text));
    check(`${tag}: ...and the menu closes`, !(await menuState()).open);
    await key("z", { ctrl: true });
    text = await editorText();
    check(`${tag}: Ctrl+Z takes the whole command back`, text === "/tab", JSON.stringify(text));

    await openEditor(mode, "Groceries");
    await type(" /todo");
    await key("Enter");
    text = await editorText();
    check(`${tag}: "Groceries /todo" becomes a to-do`, text === "- [ ] Groceries", JSON.stringify(text));

    await openEditor(mode, "");
    await type("/warn Mind the gap");
    menu = await menuState();
    check(`${tag}: arguments show on the row`, menu.active.startsWith("Warning callout") && menu.active.includes("Mind the gap"), JSON.stringify(menu.active));
    await key("Enter");
    await type("Body");
    text = await editorText();
    check(`${tag}: a titled callout, caret in its body`, text === "> [!warning] Mind the gap\n> Body", JSON.stringify(text));

    await openEditor(mode, "");
    await type("/bold");
    menu = await menuState();
    check(`${tag}: /bold is the Bold row, in the Format group`, menu.active === "Bold", JSON.stringify(menu.active));
    await key("Enter");
    await type("Strong");
    text = await editorText();
    check(`${tag}: /bold writes **** and the caret is between them`, text === "**Strong**", JSON.stringify(text));

    await openEditor(mode, "x");
    await type(" /sup");
    await key("Enter");
    await type("2");
    text = await editorText();
    check(`${tag}: /sup after text writes <sup></sup> there, caret inside`, text === "x <sup>2</sup>", JSON.stringify(text));

    // Style the line: a colour on an empty line is something to type into, and
    // after text it colours that text and leaves the caret in it — not the
    // line selected, where the next key would type over it.
    await openEditor(mode, "");
    await type("/red");
    check(`${tag}: /red is the red colour row`, (await menuState()).active === "Colour: Red", (await menuState()).active);
    await key("Enter");
    await type("Hi");
    text = await editorText();
    check(`${tag}: /red on an empty line, then typing, writes red text`, text === '<span style="color: #ef4444;">Hi</span>', JSON.stringify(text));

    // What was used last ranks higher: forget it, so the rows are in catalog
    // order in both passes.
    await page.evaluate(`() => localStorage.removeItem("recall:slash-recent-v1")`);
    await openEditor(mode, "Hello");
    await type(" /yellow");
    await key("ArrowDown");
    menu = await menuState();
    check(`${tag}: the yellow highlight is next to the yellow colour`, menu.active === "Highlight: Yellow", JSON.stringify(menu.active));
    await key("Enter");
    await type("!");
    text = await editorText();
    check(`${tag}: a highlight row highlights the line and typing carries on inside it`, text === "<mark>Hello!</mark>", JSON.stringify(text));
    await key("z", { ctrl: true });
    await key("z", { ctrl: true });
    text = await editorText();
    check(`${tag}: ...and one Ctrl+Z per step takes the command back`, text === "Hello /yellow", JSON.stringify(text));

    await openEditor(mode, "Say");
    await type(" /blue Hello");
    await key("Enter");
    text = await editorText();
    check(`${tag}: /blue Hello writes Hello in blue`, text === 'Say <span style="color: #3b82f6;">Hello</span>', JSON.stringify(text));

    await openEditor(mode, "and");
    await type("/or");
    check(`${tag}: and/or never opens it`, !(await menuState()).open);

    await openEditor(mode, "");
    await type("/h");
    await key("Escape");
    check(`${tag}: Escape closes it and keeps the "/"`, !(await menuState()).open && (await editorText()) === "/h");
    await type("2");
    check(`${tag}: ...and it stays shut for that "/"`, !(await menuState()).open);

    await openEditor(mode, "");
    await type("/h2");
    await key("ArrowDown");
    menu = await menuState();
    check(`${tag}: ↓ moves down the rows`, menu.active && menu.active !== "Heading 2", menu.active);
    await key("Escape");
  }

  await slashCases("source");

  // ── Live editing ─────────────────────────────────────────────────────────
  const SAMPLE = [
    "## A heading",
    "Some **bold** and $x^2$ and [[Elsewhere]].",
    "",
    "> [!tip]- Remember",
    "> The body.",
    "",
    "- [ ] milk",
    "- bread",
    "",
    "| a | b |",
    "|---|---|",
    "| 1 | 2 |",
    "",
    "The end."
  ].join("\n");
  let opened = await openEditor("live", SAMPLE);
  check("✎ opens Live editing over the text box", opened.live && opened.textarea && opened.twin, JSON.stringify(opened));
  let live = await liveState();
  check("...with the caret in it", live?.focused, JSON.stringify(live?.focused));
  check("off the caret's line a heading has no ##", live?.lines[0].text === "A heading" && /cm-live-h2/.test(live.lines[0].cls), JSON.stringify(live?.lines[0]));
  check("**bold** shows as bold, without its stars", live?.lines[1].text.startsWith("Some bold and"), JSON.stringify(live?.lines[1]));
  check("$x^2$ is drawn by KaTeX", live?.maths === 1);
  check("a [[link]] shows its title", live?.notelinks[0] === "Elsewhere", JSON.stringify(live?.notelinks));
  check("a callout shows its icon, not [!tip]-", live?.callouts.length === 1 && !live.lines.some((l) => l.text.includes("[!tip]")), JSON.stringify(live?.callouts));
  check("a to-do is a checkbox and a bullet a dot", live?.checkboxes.join() === "false" && live.bullets === 1, JSON.stringify(live?.checkboxes));
  check("a table is drawn as a table", live?.tables === 1, JSON.stringify(live?.blocks));
  await shot("live-reading");

  await caretTo(3);
  live = await liveState();
  check("on the caret's line the ## shows again", live?.lines[0].text === "## A heading", JSON.stringify(live?.lines[0]));
  // ◐ Notes → Headings reaches Live editing: the H sizes and the numbers.
  await openEditor("live", "# One\n## 3.1 Two\n## Three\nbody text");
  const headingLook = (patch) => page.evaluate(`async (patch) => {
    const { settle } = window.__recall;
    const style = await import("/src/ui/style-settings.js?v=__BUILD__");
    const profile = style.detectStyleProfile();
    style.setStyleProfileSettings(profile, { ...style.getStyleProfileSettings(profile), ...patch });
    style.applyActiveStyleSettings({ force: true });
    await settle(200);
    const content = document.querySelector("#notesLive .cm-content");
    const lines = [...content.querySelectorAll(".cm-line")];
    const px = (node) => parseFloat(getComputedStyle(node).fontSize);
    const drawn = (line) => {
      const mark = line.querySelector(".heading-number-mark");
      const before = mark ? getComputedStyle(mark, "::before").content : "none";
      const typed = line.querySelector(".heading-typed-number");
      return { before, typedShown: typed ? getComputedStyle(typed).display !== "none" : null };
    };
    return {
      h1: px(lines[0]), h2: px(lines[1]), body: px(lines[3]),
      one: drawn(lines[0]), two: drawn(lines[1]), three: drawn(lines[2])
    };
  }`, patch);
  await caretTo(0);
  await caretTo("# One\n## 3.1 Two\n## Three\nbody text".length);
  let look = await headingLook({ headingNumbers: "on", notesHeadingH1Scale: "2", notesHeadingH2Scale: "1.5" });
  check("Live: H1 size 2 draws a heading twice the text", Math.abs(look.h1 - 2 * look.body) < 0.6 && Math.abs(look.h2 - 1.5 * look.body) < 0.6, JSON.stringify(look));
  check("Live: headings are numbered 1, 1.1, 1.2", /^"1\s/.test(look.one.before) && /^"1\.1\s/.test(look.two.before) && /^"1\.2\s/.test(look.three.before), JSON.stringify(look));
  check("Live: a typed 3.1 is hidden while numbers show", look.two.typedShown === false, JSON.stringify(look.two));
  await shot("live-heading-numbers");
  look = await headingLook({ headingNumbers: "off" });
  check("Live: Number headings off draws no numbers and shows the typed one", look.one.before === "none" && look.two.typedShown === true, JSON.stringify(look));
  await headingLook({ headingNumbers: "on", notesHeadingH1Scale: "1.2", notesHeadingH2Scale: "1.12" });
  const liveNumbers = () => page.evaluate(`() => [...document.querySelectorAll("#notesLive .heading-number-mark")].map((m) => m.dataset.headingNumber).join(" ")`);
  await openEditor("live", "# One\n## Two\nbody");
  await type(" more");
  check("Live: typing prose keeps the numbers where they are", (await liveNumbers()) === "1 1.1", await liveNumbers());
  await caretTo("# One\n".length);
  await type("## Added");
  await key("Enter");
  await caretTo(0);
  await settle(100);
  const twoIs = await page.evaluate(`() => [...document.querySelectorAll("#notesLive .cm-line")].find((l) => l.textContent.endsWith("Two"))?.querySelector(".heading-number-mark")?.dataset.headingNumber || ""`);
  check("Live: a heading written above another renumbers it", (await liveNumbers()) === "1 1.1 1.2" && twoIs === "1.2", `${await liveNumbers()} · Two is ${twoIs}`);

  await openEditor("live", SAMPLE);
  await caretTo(SAMPLE.indexOf("| 1 |") + 2);
  live = await liveState();
  check("the caret in the table shows its Markdown", live?.tables === 0 && live.lines.some((l) => l.text === "| 1 | 2 |"), JSON.stringify(live?.blocks));
  await shot("live-table-source");

  await caretTo(SAMPLE.length);
  await page.evaluate(`() => {
    const box = document.querySelector("#notesLive .cm-live-checkbox");
    box.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  }`);
  await settle(200);
  let text = await editorText();
  check("pressing a to-do's box ticks it in the text", text.includes("- [x] milk"), JSON.stringify(text.split("\n")[6]));
  const saved = await page.evaluate(`() => window.__recall.api.state.notes`);
  check("...and the Notes have it", saved.includes("- [x] milk"));
  await page.evaluate(`() => document.querySelector("#notesLive .cm-content").focus()`);
  await key("z", { ctrl: true });
  text = await editorText();
  check("Ctrl+Z unticks it", text.includes("- [ ] milk"), JSON.stringify(text.split("\n")[6]));

  await openEditor("live", "- a");
  await type("");
  await key("Enter");
  await type("b");
  await key("Enter");
  await key("Enter");
  await type("done");
  text = await editorText();
  check("Enter carries a list on, and an empty item ends it", text === "- a\n- b\ndone", JSON.stringify(text));

  await openEditor("live", "# Title");
  await page.evaluate(`() => document.getElementById("notesEditorSwitch").click()`);
  await settle(200);
  let after = await page.evaluate(`() => ({
    live: Boolean(document.querySelector("#notesLive:not([hidden]) .cm-content")),
    twin: Boolean(document.querySelector(".highlight-textarea-wrapper.is-live-twin")),
    value: document.getElementById("notesEdit").value,
    focused: document.activeElement === document.getElementById("notesEdit"),
    pref: localStorage.getItem("recall:notes-editor-v1")
  })`);
  check("Live → Source shows the text box, same text, remembered", !after.live && !after.twin && after.value === "# Title" && after.focused && after.pref === "source", JSON.stringify(after));
  await page.evaluate(`() => document.getElementById("notesEditorSwitch").click()`);
  for (let i = 0; i < 30 && !(await liveState()); i += 1) await settle(50);
  after = await page.evaluate(`() => ({
    live: Boolean(document.querySelector("#notesLive:not([hidden]) .cm-content")),
    pref: localStorage.getItem("recall:notes-editor-v1")
  })`);
  check("Source → Live comes back", after.live && after.pref === "live", JSON.stringify(after));
  await type(" more");
  const closed = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.commitNotesEditIfActive();
    await settle(300);
    return {
      notes: api.state.notes,
      live: Boolean(document.querySelector("#notesLive:not([hidden])")),
      editing: api.isNotesEditing(),
      heading: document.querySelector("#notesView h1")?.textContent || ""
    };
  }`);
  check("leaving editing keeps what was typed in Live editing", closed.notes === "# Title more" && !closed.live && !closed.editing && closed.heading.includes("Title more"), JSON.stringify(closed));

  await slashCases("live");

  // ── Your own callouts (New callout…) ─────────────────────────────────────
  // Made from the / menu, written on the line, drawn in Live editing and in
  // reading, kept, changed from the ✎ on its row — and every callout of that
  // kind already written takes the change — then deleted.
  async function click(selector) {
    const where = () => page.evaluate(`(selector) => {
      const node = document.querySelector(selector);
      if (!node) return null;
      const r = node.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }`, selector);
    // Wait for it to stop moving: a form that has just opened re-centres when
    // its preview is drawn, and a press aimed before that lands beside it.
    let box = await where();
    for (let i = 0; box && i < 30; i += 1) {
      await settle(60);
      const again = await where();
      if (again && again.x === box.x && again.y === box.y) break;
      box = again;
    }
    if (!box) return false;
    for (const type of ["mousePressed", "mouseReleased"]) {
      await page.call("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1 });
    }
    await settle(250);
    return true;
  }
  const formState = () => page.evaluate(`() => {
    const form = document.getElementById("calloutEditorModal");
    if (!form || form.hidden) return { open: false };
    return {
      open: true,
      title: form.querySelector("#calloutEditorTitle").textContent,
      name: form.querySelector("[data-callout-field=label]").value,
      logo: form.querySelector("[data-callout-field=icon]").value,
      markdown: form.querySelector("[data-callout-markdown]").textContent,
      preview: form.querySelector(".callout-editor-preview .callout-title").textContent,
      previewRgb: form.querySelector(".callout-editor-preview blockquote").style.getPropertyValue("--callout-rgb").replace(/\\s/g, ""),
      problem: form.querySelector("[data-callout-problem]").hidden ? "" : form.querySelector("[data-callout-problem]").textContent,
      deletable: !form.querySelector("[data-callout-action=delete]").hidden
    };
  }`);
  const setLogo = (logo) => page.evaluate(`(logo) => {
    const input = document.querySelector("#calloutEditorModal [data-callout-field=icon]");
    input.value = logo;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }`, logo);
  const stored = () => page.evaluate(`() => JSON.parse(localStorage.getItem("recall:callout-types-v1") || "[]")`);

  await openEditor("live", "Groceries ");
  await caretTo(10);
  await type("/new Recipe");
  let menu = await menuState();
  check("/new offers New callout…", menu.open && menu.active.startsWith("New callout"), JSON.stringify(menu));
  await key("Enter");
  let form = await formState();
  check("New callout… opens the form, named from what was typed", form.open && form.title === "New callout" && form.name === "Recipe" && form.markdown === "> [!recipe] Title" && !form.deletable, JSON.stringify(form));
  await setLogo("🍳");
  await click("#calloutEditorModal [data-callout-colour=\"#ec7500\"]");
  form = await formState();
  check("the form draws the callout as it will look", form.preview === "🍳Recipe" && form.previewRgb === "236,117,0", JSON.stringify(form));
  await shot("callout-new-form");
  await click("#calloutEditorModal [data-callout-action=save]");
  form = await formState();
  check("Save and insert closes the form", !form.open);
  check("...and puts the callout on the line, its text the body", (await editorText()) === "> [!recipe]\n> Groceries", JSON.stringify(await editorText()));
  const kept = await stored();
  check("...and keeps it", kept.length === 1 && kept[0].id === "recipe" && kept[0].icon === "🍳" && kept[0].color.join() === "236,117,0", JSON.stringify(kept));
  let mineLive = await liveState();
  check("Live editing draws it with its logo", mineLive?.callouts.some((text) => text.includes("🍳")), JSON.stringify(mineLive?.callouts));

  const rendered = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.commitNotesEditIfActive();
    await settle(400);
    const box = document.querySelector("#notesView blockquote.callout");
    return box ? { type: box.dataset.callout, icon: box.querySelector(".callout-icon")?.textContent, title: box.querySelector(".callout-title-text")?.textContent, rgb: box.style.getPropertyValue("--callout-rgb").replace(/\\s/g, "") } : null;
  }`);
  check("reading draws it in its colour, with its logo and name", rendered?.type === "recipe" && rendered.icon === "🍳" && rendered.title === "Recipe" && rendered.rgb === "236,117,0", JSON.stringify(rendered));
  await shot("callout-reading");

  await openEditor("live", "> [!recipe] Soup\n> hot\n\n");
  await caretTo(25);
  await type("/reci");
  menu = await menuState();
  const editVisible = await page.evaluate(`() => Boolean(document.querySelector("#slashMenu .slash-menu-row.is-active [data-slash-edit]"))`);
  check("it is a row of the / menu now, with a ✎", menu.active === "Recipe callout" && editVisible, JSON.stringify(menu));
  await shot("callout-menu");
  await click("#slashMenu .slash-menu-row.is-active [data-slash-edit]");
  form = await formState();
  check("the ✎ opens the form on it", form.open && form.name === "Recipe" && form.logo === "🍳" && form.deletable && /Recipe/.test(form.title), JSON.stringify(form));
  check("...and leaves the \"/reci\" as typed", (await editorText()) === "> [!recipe] Soup\n> hot\n\n/reci");
  await setLogo("🍝🥘");
  form = await formState();
  check("a logo is one character: the last one typed", form.logo === "🥘", JSON.stringify(form));
  await click("#calloutEditorModal [data-callout-action=save]");
  mineLive = await liveState();
  check("a change redraws what is already written", mineLive?.callouts.some((text) => text.includes("🥘")) && !mineLive.callouts.some((text) => text.includes("🍳")), JSON.stringify(mineLive?.callouts));
  menu = await menuState();
  check("...and the menu comes back for the \"/\"", menu.open && menu.active === "Recipe callout", JSON.stringify(menu));
  await key("Escape");

  await page.evaluate(`async () => {
    const ta = document.getElementById("notesEdit");
    ta.value = ta.value.replace(/\\/reci$/, "");
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }`);
  await type("/new Warning");
  await key("Enter");
  await click("#calloutEditorModal [data-callout-action=save]");
  form = await formState();
  check("a built-in name is refused, and said why", form.open && /built-in/.test(form.problem), JSON.stringify(form));
  await key("Escape");
  form = await formState();
  check("Escape closes the form and leaves the editor open", !form.open && (await page.evaluate(`() => window.__recall.api.isNotesEditing()`)));

  await type("/reci");
  await click("#slashMenu .slash-menu-row.is-active [data-slash-edit]");
  await click("#calloutEditorModal [data-callout-action=delete]");
  const afterDelete = await stored();
  check("Delete keeps a tombstone, for the other devices", afterDelete.length === 1 && afterDelete[0].deleted === true, JSON.stringify(afterDelete));
  mineLive = await liveState();
  check("...and what was written is drawn as a note again", mineLive?.callouts.length === 1 && mineLive.callouts[0].includes("✎") && !mineLive.callouts[0].includes("🥘"), JSON.stringify(mineLive?.callouts));
  menu = await menuState();
  // "/reci" is still typed, and now finds nothing to offer.
  check("...and it is gone from the menu", !menu.open || !menu.rows.includes("Recipe callout"), JSON.stringify(menu));
  await page.evaluate(`() => localStorage.removeItem("recall:callout-types-v1")`);

  // ── Code blocks in Live editing ──────────────────────────────────────────
  // Off the caret a fence is drawn as reading draws it — Prism's colours, its
  // language, Copy, no ``` lines; a press on a line of it puts the caret on
  // that line, and the Markdown keeps its colours while it is written.
  const CODE = "Intro\n\n```py\nSPEED = 1.5  # rad/s\nLINE_SPEED = 0.15\n```\n\nEnd";
  await openEditor("live", CODE);
  const codeState = () => page.evaluate(`() => {
    const content = document.querySelector("#notesLive .cm-content");
    const block = content?.querySelector(".cm-live-block-code");
    return {
      drawn: Boolean(block),
      tokens: block ? [...block.querySelectorAll("code .token")].map((t) => t.className.replace(/^token /, "") + ":" + t.textContent) : [],
      copy: Boolean(block?.querySelector(".code-copy-btn")),
      fenceShown: [...content.querySelectorAll(".cm-line")].some((line) => line.textContent.includes("\u0060\u0060\u0060")),
      codeLines: [...content.querySelectorAll(".cm-line.cm-live-codeblock")].map((line) => ({ text: line.textContent, tokens: line.querySelectorAll(".token").length })),
      caret: document.getElementById("notesEdit").selectionStart
    };
  }`);
  let code = await codeState();
  check("Live: a code block off the caret is drawn as reading draws it", code.drawn && code.copy && !code.fenceShown && code.tokens.some((t) => t.startsWith("comment") && t.includes("rad/s")) && code.tokens.some((t) => t.includes("1.5")), JSON.stringify(code));
  await shot("live-code-drawn");
  const lineBox = await page.evaluate(`() => {
    const block = document.querySelector("#notesLive .cm-live-block-code code");
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.data.indexOf("LINE_SPEED");
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at + 4);
      range.setEnd(node, at + 5);
      const r = range.getBoundingClientRect();
      return { x: r.left + 1, y: r.top + r.height / 2 };
    }
    return null;
  }`);
  if (lineBox) {
    for (const type of ["mousePressed", "mouseReleased"]) {
      await page.call("Input.dispatchMouseEvent", { type, x: lineBox.x, y: lineBox.y, button: "left", clickCount: 1 });
    }
    await settle(400);
  }
  code = await codeState();
  const lineStartAt = CODE.indexOf("LINE_SPEED");
  check("a press on a line of it puts the caret on that line", Boolean(lineBox) && !code.drawn && code.caret >= lineStartAt + 3 && code.caret <= lineStartAt + 6, JSON.stringify({ lineBox, caret: code.caret, want: lineStartAt + 4 }));
  check("...and the code keeps its colours while it is written", code.codeLines.length === 4 && code.codeLines.filter((line) => line.tokens > 0).length >= 2, JSON.stringify(code.codeLines));
  await shot("live-code-editing");
  await key("ArrowDown");
  await key("ArrowDown");
  await key("ArrowDown");
  code = await codeState();
  check("...and drawn again once the caret leaves", code.drawn, JSON.stringify(code));

  // ── Pictures in Live editing: the grip and the delete button ────────────
  const PIC = "Top\n\n![pic](icons/icon-192.png)\n\nEnd";
  await openEditor("live", PIC);
  const picState = () => page.evaluate(`() => {
    const shell = document.querySelector("#notesLive .cm-live-block .diagram-shell");
    const img = shell?.querySelector("img");
    const grip = shell?.querySelector(".notes-img-resize-handle");
    const r = grip?.getBoundingClientRect();
    const ir = img?.getBoundingClientRect();
    const sr = shell?.getBoundingClientRect();
    return {
      shell: Boolean(shell),
      grip: r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null,
      remove: Boolean(shell?.querySelector(".notes-img-delete-btn")),
      width: ir ? Math.round(ir.width) : 0,
      // As in reading: the frame's bottom-right corner, hugging the picture.
      gripOnPicture: Boolean(r && sr && ir && Math.abs(r.right - sr.right) < 8 && Math.abs(r.bottom - sr.bottom) < 8 && sr.width - ir.width < 30),
      text: document.getElementById("notesEdit").value,
      caret: document.getElementById("notesEdit").selectionStart
    };
  }`);
  let pic = null;
  for (let i = 0; i < 30; i += 1) {
    pic = await picState();
    if (pic.grip && pic.width) break;
    await settle(100);
  }
  check("Live: a picture has reading's grip and delete button, on its frame's corner", pic.grip && pic.remove && pic.gripOnPicture, JSON.stringify(pic));
  await shot("live-picture");
  if (pic.grip) {
    const { x, y } = pic.grip;
    await page.call("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
    for (let step = 1; step <= 6; step += 1) {
      await page.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: x - step * 12, y: y - step * 12, button: "left", buttons: 1 });
      await settle(30);
    }
    await page.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: x - 72, y: y - 72, button: "left", buttons: 0, clickCount: 1 });
    await settle(500);
  }
  const resized = await picState();
  const widthWritten = /<img [^>]*src="icons\/icon-192\.png"[^>]*--notes-img-w:(\d+)px/.exec(resized.text);
  check("dragging the grip writes the width into the note", Boolean(widthWritten) && Number(widthWritten[1]) < pic.width && resized.text.startsWith("Top\n\n<img ") && resized.text.endsWith("\n\nEnd"), JSON.stringify({ before: pic.width, text: resized.text }));
  check("...and the picture is drawn at that width, the caret not moved into it", resized.shell && widthWritten && Math.abs(resized.width - Number(widthWritten[1])) <= 2 && resized.caret === resized.text.length, JSON.stringify(resized));
  await shot("live-picture-resized");
  await click("#notesLive .cm-live-block .notes-img-delete-btn");
  await settle(300);
  check("the delete button takes the picture out of the note", !(await editorText()).includes("icon-192"), JSON.stringify(await editorText()));

  // ── Mermaid diagram… from the / menu ────────────────────────────────────
  const mermaidForm = () => page.evaluate(`() => {
    const form = document.getElementById("mermaidBuilderModal");
    if (!form || form.hidden) return { open: false };
    return {
      open: true,
      kind: form.querySelector("[data-mermaid-kind][aria-pressed=true]")?.dataset.mermaidKind || "",
      count: form.querySelector("[data-mermaid-field=count]").value,
      direction: form.querySelector("[data-mermaid-direction-field]").hidden ? "" : (form.querySelector("[data-mermaid-direction][aria-pressed=true]")?.dataset.mermaidDirection || ""),
      label: form.querySelector("[data-mermaid-count-label]").textContent,
      markdown: form.querySelector("[data-mermaid-markdown]").textContent,
      modal: window.__recall.api.anyModalOpen ? window.__recall.api.anyModalOpen() : null
    };
  }`);
  const setCount = (n) => page.evaluate(`(n) => {
    const input = document.querySelector("#mermaidBuilderModal [data-mermaid-field=count]");
    input.value = String(n);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }`, n);
  for (const mode of ["source", "live"]) {
    const tag = mode === "live" ? "Live" : "Source";
    await openEditor(mode, "Before\n\n");
    await caretTo(8);
    await type("/mermaid");
    menu = await menuState();
    check(`${tag}: /mermaid offers Mermaid diagram…`, menu.open && menu.active === "Mermaid diagram…", JSON.stringify(menu));
    await key("Enter");
    let mf = await mermaidForm();
    check(`${tag}: it opens the diagram form: 3 separate flowchart boxes to start`, mf.open && mf.kind === "flowchart" && mf.count === "3" && mf.direction === "TD" && mf.markdown === "\u0060\u0060\u0060mermaid\nflowchart TD\n  A[A]\n  B[B]\n  C[C]\n\u0060\u0060\u0060", JSON.stringify(mf));
    if (mode === "source") await shot("mermaid-form");
    await click("#mermaidBuilderModal [data-mermaid-kind=sequence]");
    await setCount(4);
    mf = await mermaidForm();
    check(`${tag}: choosing Sequence and 4 changes what it will write`, mf.kind === "sequence" && mf.direction === "" && mf.label === "How many participants" && mf.markdown.includes("participant D") && !mf.markdown.includes("->>"), JSON.stringify(mf));
    await click("#mermaidBuilderModal [data-mermaid-action=insert]");
    mf = await mermaidForm();
    const written = await editorText();
    check(`${tag}: Insert writes it on the line: A to D, not connected`, !mf.open && written === "Before\n\n```mermaid\nsequenceDiagram\n  participant A\n  participant B\n  participant C\n  participant D\n```", JSON.stringify(written));
    const caretAt = await page.evaluate(`() => { const ta = document.getElementById("notesEdit"); return [ta.selectionStart, ta.selectionEnd]; }`);
    const afterLast = written.indexOf("participant D") + "participant D".length;
    check(`${tag}: ...with the caret after the last one, to start joining them`, caretAt[0] === afterLast && caretAt[1] === afterLast, JSON.stringify({ caretAt, afterLast }));
  }
  await openEditor("live", "");
  await type("/mermaid flow lr 5");
  await key("Enter");
  let prefilled = await mermaidForm();
  check("/mermaid flow lr 5 fills the form in", prefilled.open && prefilled.kind === "flowchart" && prefilled.count === "5" && prefilled.direction === "LR", JSON.stringify(prefilled));
  await key("Escape");
  prefilled = await mermaidForm();
  check("Escape closes it, writes nothing, and leaves the editor open", !prefilled.open && (await editorText()) === "" && (await page.evaluate(`() => window.__recall.api.isNotesEditing()`)), JSON.stringify(await editorText()));

  // ── Clicks land where pressed ────────────────────────────────────────────
  // CodeMirror finds the text under the mouse from its own picture of how tall
  // each line is. A margin on a heading or a drawn block left that picture
  // behind the screen, a little more after each one, so a click went lines
  // above where it was pressed; and a press that folded a table being written
  // moved the page under a drag. Both are checked against the text that was
  // actually under the pointer when the button went down.
  const CLICKS = [
    "# One", "", "first words", "", "## Two", "", "- a", "- b", "",
    "| a | b |", "|---|---|", "| 1 | x |", "| 2 | y |", "",
    "alpha line here", "", "beta line here", "", "```js", "const v = 1;", "```", "",
    "gamma line here", "", "$$", "x^2", "$$", "", "### Three", "", "delta line here", "",
    "> [!tip] Title", "> body", "", "epsilon line here"
  ].join("\n");
  // Where a word is on screen, and its offset in the note.
  const wordAt = (word) => page.evaluate(`async (word) => {
    const { liveNotesEditor } = await import("/src/notes/notes-editor.js?v=__BUILD__");
    const view = liveNotesEditor()?.view;
    if (!view) return null;
    for (const line of view.contentDOM.querySelectorAll(".cm-line")) {
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        const i = text.data.indexOf(word);
        if (i < 0) continue;
        // Scrolled to, if it is out of sight: a click after a scroll is checked too.
        const box = view.scrollDOM.getBoundingClientRect();
        const lineBox = line.getBoundingClientRect();
        if (lineBox.top < box.top + 40 || lineBox.bottom > box.bottom - 40) {
          line.scrollIntoView({ block: "center" });
          for (let f = 0; f < 4; f += 1) await new Promise((r) => requestAnimationFrame(r));
        }
        const range = document.createRange();
        range.setStart(text, i + 1);
        range.setEnd(text, i + 2);
        const r = range.getBoundingClientRect();
        const x = r.left + 1;
        const y = (r.top + r.bottom) / 2;
        return { x, y, pos: view.posAtDOM(text, i + 1), coords: view.posAtCoords({ x, y }) };
      }
    }
    return null;
  }`, word);
  const liveSelection = () => page.evaluate(`async () => {
    const { liveNotesEditor } = await import("/src/notes/notes-editor.js?v=__BUILD__");
    const main = liveNotesEditor().view.state.selection.main;
    return { anchor: main.anchor, head: main.head };
  }`);
  const mouse = (type, at) => page.call("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });

  await openEditor("live", CLICKS);
  // From the top, so every word is on screen and none is under the toolbar.
  await caretTo(0);
  await page.evaluate(`() => { document.querySelector("#notesLive .cm-scroller").scrollTop = 0; }`);
  await settle(400);
  const words = ["first", "alpha", "beta", "gamma", "Three", "delta", "epsilon"];
  const measured = [];
  for (const word of words) measured.push({ word, ...(await wordAt(word)) });
  check("Live: every line's text is found where it is drawn, below headings and drawn blocks",
    measured.every((m) => m.pos != null && m.coords === m.pos), JSON.stringify(measured.filter((m) => m.coords !== m.pos)));
  const clicked = [];
  for (const word of words) {
    const at = await wordAt(word);
    await mouse("mousePressed", at);
    await mouse("mouseReleased", at);
    await settle(150);
    clicked.push({ word, want: at.pos, got: (await liveSelection()).head });
  }
  check("Live: a click puts the caret on the letter pressed", clicked.every((c) => c.got === c.want), JSON.stringify(clicked.filter((c) => c.got !== c.want)));
  const heading = await wordAt("Three");
  await mouse("mousePressed", heading);
  await mouse("mouseReleased", heading);
  await settle(200);
  const shown = await liveState();
  check("...and the line pressed shows its Markdown once the button is up", shown?.lines.some((l) => l.text === "### Three"), JSON.stringify(shown?.lines.filter((l) => /Three/.test(l.text))));

  // The caret in the table, so its Markdown shows: a drag from below it must
  // end where the mouse is, though the press folds the table up again.
  await caretTo(CLICKS.indexOf("| 1 |") + 2);
  await settle(200);
  const from = await wordAt("alpha");
  const to = await wordAt("gamma");
  await mouse("mousePressed", from);
  for (let step = 1; step <= 8; step += 1) {
    await page.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: from.x + (to.x - from.x) * step / 8, y: from.y + (to.y - from.y) * step / 8, button: "left", buttons: 1 });
    await settle(20);
  }
  await mouse("mouseReleased", to);
  await settle(200);
  const dragged = await liveSelection();
  check("Live: a drag past a table being written selects from the press to the pointer", dragged.anchor === from.pos && dragged.head === to.pos, JSON.stringify({ dragged, from: from.pos, to: to.pos }));
  const folded = await liveState();
  check("...and the table is drawn again once the button is up", folded?.tables === 1, JSON.stringify(folded?.blocks));

  // ── When CodeMirror cannot load ──────────────────────────────────────────
  // A fresh page with the vendored editor blocked: ✎ still opens an editor —
  // the text box — and says why.
  const blocked = await openPage(client);
  await blocked.call("Network.setBypassServiceWorker", { bypass: true });
  await blocked.call("Network.setBlockedURLs", { urls: ["*vendor/codemirror/*"] });
  await blocked.call("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await blocked.goto(`${server.base}/index.html`);
  await settle(1200);
  await blocked.evaluate(SETUP_SRC, API_SRC, "live");
  const fallback = await blocked.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.state.notes = "# Still editable";
    await api.renderNotesView();
    await settle(200);
    api.enterNotesEditing(0);
    await settle(1500);
    const wrapper = document.querySelector(".highlight-textarea-wrapper");
    return {
      editing: api.isNotesEditing(),
      live: Boolean(document.querySelector("#notesLive .cm-content")),
      hiddenBox: wrapper.classList.contains("is-live-pending") || wrapper.classList.contains("is-live-twin"),
      value: document.getElementById("notesEdit").value,
      toast: [...document.querySelectorAll(".toast, [role=status], [role=alert]")].map((n) => n.textContent).join(" | ")
    };
  }`);
  check("CodeMirror blocked: ✎ opens the text box instead, and says so", fallback.editing && !fallback.live && !fallback.hiddenBox && fallback.value === "# Still editable" && /Live editing could not load/.test(fallback.toast), JSON.stringify(fallback));
} finally {
  await client.close?.();
  await launched.close();
  server.proc?.kill();
}

console.log(failures ? `\nlive-editor-browser-check: ${failures} failure(s)` : "\nlive-editor-browser-check: callouts, the / menu and Live editing work in the app");
console.log(`CHECK: ${ran} checks · ${failures} failed`);
process.exit(failures ? 1 : 0);
