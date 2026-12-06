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
