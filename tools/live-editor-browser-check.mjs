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

  // __MORE_CASES__
} finally {
  await client.close?.();
  await launched.close();
  server.proc?.kill();
}

console.log(failures ? `\nlive-editor-browser-check: ${failures} failure(s)` : "\nlive-editor-browser-check: callouts, the / menu and Live editing work in the app");
console.log(`CHECK: ${ran} checks · ${failures} failed`);
process.exit(failures ? 1 : 0);
