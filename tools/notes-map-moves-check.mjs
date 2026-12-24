// The Map (src/notes/map-view.js), under the hand: what a press, a drag, a fold
// and an edit do to it. The Map itself — what is drawn, links, jumps, To the
// Canvas — is tools/notes-map-browser-check.mjs; this is a second file so that
// the two can run side by side. Every press and drag here is a real one, sent
// through the browser's own input.
//
//   node tools/notes-map-moves-check.mjs
//   MAP_SHOTS=<dir> node tools/notes-map-moves-check.mjs   (pictures)

import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findChrome, launchChrome, connect, openPage } from "./cdp.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WATCHDOG_MS = 150000;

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

const NOTES = `# Physics

## Forces

Push and pull.

- one
- two
- three

### Gravity

- a1
- a2

## Orbits

Falling and missing.

An <mark data-color="orange">orange mark</mark>, a <mark data-color="purple">purple mark</mark> and a <mark>plain mark</mark>.

→ needs [[#Energy]]

### Kepler

- k1
- k2

## Energy

- c1
- c2
- c3
- c4

→ see [[#Work]]

## Work

- d1
`;

const MATHS = String.raw`# Physics

## Maths

- $\mathfrak{so}(3)$ and $\mathcal{F}_{WB}$ with $\sum_{i=1}^{n} \alpha_i \beta_i$ here
- $\left(\frac{a}{b}\right)^{\mathbb{Z}}$ and $\mathbf{R}\in\mathrm{SO}(3)$ there
- $\int_0^\infty e^{-x^2}\,dx$ over $\mathbb{R}^n$

## Other

- r1
`;

const longNote = (chapters, sections, items) => Array.from({ length: chapters }, (_, c) => `# Chapter ${c}\n\nWhat chapter ${c} is about, in a sentence.\n\n${
  Array.from({ length: sections }, (_u, s) => `## Section ${c}.${s}\n\nA sentence opens section ${c}.${s} here.\n\n${
    Array.from({ length: items }, (_v, i) => `- item ${c}.${s}.${i}\n`).join("")}`).join("\n")}`).join("\n");

const SETUP_SRC = `async (notes) => {
  const paths = [
    "/src/ui/boot-screens.js?v=__BUILD__", "/src/cloud/supabase-client.js?v=__BUILD__", "/src/cards/new-deck.js?v=__BUILD__",
    "/src/boot.js?v=__BUILD__", "/src/core/state.js?v=__BUILD__", "/src/ui/view-mode.js?v=__BUILD__",
    "/src/notes/notes-view.js?v=__BUILD__", "/src/notes/notes-history.js?v=__BUILD__", "/src/notes/map-view.js?v=__BUILD__",
    "/src/ui/split-parts.js?v=__BUILD__"
  ];
  const mods = await Promise.all(paths.map((p) => import(p)));
  const api = {};
  for (const m of mods) for (const k of Object.keys(m)) if (!(k in api)) api[k] = m[k];
  const settle = (ms) => new Promise((r) => setTimeout(r, ms));
  window.__recall = { api, settle };
  window.__errs = [];
  window.addEventListener("error", (e) => window.__errs.push(String(e.message) + " @ " + String(e.filename).split("/").pop() + ":" + e.lineno));
  window.addEventListener("unhandledrejection", (e) => window.__errs.push("reject: " + String((e.reason && e.reason.stack) || e.reason)));
  api.setSupabaseClient({
    auth: {
      getSession: async () => ({ data: { session: { user: { id: "u1" }, access_token: "t" } }, error: null }),
      getUser: async () => ({ data: { user: { id: "u1" } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => ({ error: null })
    },
    from: () => { throw new Error("notes-map-moves-check does not touch the database"); },
    storage: { from: () => ({ upload: async (p) => ({ data: { path: p }, error: null }), createSignedUrls: async () => ({ data: [], error: null }), list: async () => ({ data: [], error: null }), remove: async () => ({ data: [], error: null }) }) }
  });
  for (let i = 0; i < 80 && document.getElementById("setupOverlay")?.hidden !== false; i += 1) await settle(50);
  api.setSignedIn(true);
  api.showAuthenticatedUI();
  api.initAppForUser();
  await settle(600);
  api.createNewDeck({ title: "Physics", notesMode: true });
  await settle(400);
  api.state.notes = notes;
  api.syncNotesHistoryBaseline(notes);
  document.querySelector('#viewModeToggle [data-view-mode="notes"]').click();
  await settle(400);
  return true;
}`;

const chrome = findChrome();
if (!chrome) { console.log("notes-map-moves-check: no Chrome on this machine — skipping."); process.exit(0); }

const server = await serveOn(ROOT);
const launched = await launchChrome(chrome);
const client = await connect(launched.wsUrl);
const page = await openPage(client);

const stopAll = () => {
  try { client.close(); } catch (_) { /* already gone */ }
  try { launched.proc.kill("SIGKILL"); } catch (_) { /* already gone */ }
  try { server.proc.kill("SIGKILL"); } catch (_) { /* already gone */ }
};
const watchdog = setTimeout(() => {
  console.log(`  FAIL  the check itself: gave up after ${WATCHDOG_MS / 1000}s`);
  stopAll();
  process.exit(1);
}, WATCHDOG_MS);

let failures = 0;
let ran = 0;
function check(label, ok, detail = "") {
  ran += 1;
  if (!ok) failures += 1;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${label}${ok ? "" : `  ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
}

const SHOTS = process.env.MAP_SHOTS || "";
async function snap(name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const shot = await page.call("Page.captureScreenshot", { format: "png" });
  writeFileSync(path.join(SHOTS, name), Buffer.from(shot.data, "base64"));
}

const settle = (ms) => new Promise((r) => setTimeout(r, ms));
const mouse = (type, x, y, buttons = 0) => page.call("Input.dispatchMouseEvent", {
  type, x, y, button: type === "mouseMoved" && !buttons ? "none" : "left", buttons, clickCount: 1, pointerType: "mouse"
});
async function press(x, y) {
  await mouse("mouseMoved", x, y);
  await mouse("mousePressed", x, y, 1);
  await mouse("mouseReleased", x, y, 0);
}
async function drag(from, to, { drop = true } = {}) {
  await mouse("mouseMoved", from.x, from.y);
  await mouse("mousePressed", from.x, from.y, 1);
  for (let i = 1; i <= 4; i += 1) await mouse("mouseMoved", from.x + ((to.x - from.x) * i) / 4, from.y + ((to.y - from.y) * i) / 4, 1);
  if (drop) await mouse("mouseReleased", to.x, to.y, 0);
}
const inApp = (body, ...args) => page.evaluate(`async (...args) => { const { api, settle } = window.__recall; ${body} }`, ...args);
const box = (key) => page.evaluate(`(key) => {
  const n = [...document.querySelectorAll("#notesMapStage .map-node")].find((b) => b.dataset.key === key);
  if (!n) return null;
  const r = n.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, right: r.right, w: r.width, h: r.height, cls: n.className };
}`, key);
const mapMeta = () => inApp("return api.state.meta?.notesMap || null;");
const drawn = () => page.evaluate(`() => [...document.querySelectorAll("#notesMapStage .map-node")].map((n) => n.dataset.key)`);
const tool = (action) => page.evaluate(`(action) => document.querySelector('#notesMapStage .map-head [data-map-action="' + action + '"]').click()`, action);
const toasts = () => page.evaluate(`() => [...document.querySelectorAll("#toastContainer .toast")].map((n) => n.textContent.trim())`);
// The Map alone, of `notes`, as if just opened: nothing folded or moved.
const openAlone = (notes) => inApp(`
  const [notes] = args;
  document.querySelectorAll("#toastContainer .toast").forEach((n) => n.remove());
  if (api.state.splitPart) api.closeSplitPart();
  api.setViewMode("map");
  api.state.meta = { ...(api.state.meta || {}), notesMap: undefined };
  api.state.notes = notes;
  api.syncNotesHistoryBaseline(notes);
  api.notesMapForCheck.mapPaintMap({ refit: true });
  await settle(700);
  return { mode: api.state.viewMode, split: api.state.splitPart || null };`, notes);
const overlap = () => page.evaluate(`() => {
  const r = [...document.querySelectorAll("#notesMapStage .map-node")].map((n) => [n.dataset.key, n.getBoundingClientRect()]);
  for (let i = 0; i < r.length; i += 1) for (let j = i + 1; j < r.length; j += 1) {
    const [a, b] = [r[i][1], r[j][1]];
    if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) return [r[i][0], r[j][0]];
  }
  return null;
}`);

// A place on the Map's `n`th link where a press lands on that line.
const pointOnLink = (n = 0) => page.evaluate(`(n) => {
  const v = document.querySelector("#notesMapStage .map-viewport").getBoundingClientRect();
  const g = document.querySelectorAll("#notesMapStage .map-cross-edge.map-edge-link")[n];
  if (!g) return null;
  const path = g.querySelector(".map-edge-hit");
  const m = path.getScreenCTM();
  for (let t = 0.2; t < 0.9; t += 0.05) {
    const p = path.getPointAtLength(path.getTotalLength() * t).matrixTransform(m);
    if (p.x < v.left || p.x > v.right || p.y < v.top || p.y > v.bottom) continue;
    if (document.elementFromPoint(p.x, p.y)?.closest?.(".map-cross-edge") === g) return { x: p.x, y: p.y, from: g.dataset.from, to: g.dataset.to };
  }
  return null;
}`, n);
// How far the ends of the lines are from the boxes they join, at worst, in
// pixels on the screen: a branch's from the middle of each box's side, a link's
// from its box.
const loosestLine = () => page.evaluate(`() => {
  const boxOf = Object.fromEntries([...document.querySelectorAll("#notesMapStage .map-node")].map((n) => [n.dataset.key, n.getBoundingClientRect()]));
  const away = (p, r) => Math.hypot(Math.max(r.left - p.x, 0, p.x - r.right), Math.max(r.top - p.y, 0, p.y - r.bottom));
  let worst = 0;
  document.querySelectorAll("#notesMapStage .map-edge-tree, #notesMapStage .map-edge-line").forEach((path) => {
    const { from, to } = (path.dataset.from ? path : path.parentNode).dataset;
    const m = path.getScreenCTM();
    worst = Math.max(worst, away(path.getPointAtLength(0).matrixTransform(m), boxOf[from]), away(path.getPointAtLength(path.getTotalLength()).matrixTransform(m), boxOf[to]));
  });
  return Math.round(worst * 10) / 10;
}`);

try {
  await page.call("Emulation.setDeviceMetricsOverride", { width: 1500, height: 950, deviceScaleFactor: 1, mobile: false });
  await page.call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await page.goto(`${server.base}/index.html`);
  await page.evaluate(SETUP_SRC, NOTES);

  // ── Folding ──
  const alone = await openAlone(NOTES);
  check("the Map is on its own", alone.mode === "map" && !alone.split, alone);
  let at = await box("forces");
  await press(at.x, at.y);
  await settle(110);
  await press(at.x, at.y);
  await settle(700);
  let meta = await mapMeta();
  let place = await inApp("return { mode: api.state.viewMode, split: api.state.splitPart || null };");
  check("a double-press folds a branch with the Map alone, and does not open the Notes", Boolean(meta?.fold?.includes("forces")) && place.mode === "map" && !place.split, { meta, place });
  let now = await box("forces");
  check("the box whose branch was folded stays where it was pressed", Math.abs(now.y - at.y) < 1.5 && Math.abs(now.x - at.x) < 1.5, { was: [at.x, at.y], now: [now.x, now.y] });
  await openAlone(NOTES);
  at = await box("forces");
  await press(at.x, at.y);
  await settle(1200);
  place = await inApp(`return api.isPartShown("notes");`);
  check("one press still brings the Notes up beside it", place === true, place);

  await openAlone(NOTES);
  await tool("fold-all");
  await settle(300);
  let keys = await drawn();
  check("Fold all leaves the first level, not the centre alone", keys.length === 5 && keys.includes("work"), keys);
  await tool("open-all");
  await settle(300);

  // ── Colours ──
  const colours = await page.evaluate(`() => Object.fromEntries([...document.querySelectorAll("#notesMapStage .map-node.kind-mark")].map((n) => [n.dataset.color || "plain", getComputedStyle(n).backgroundColor]))`);
  check("an orange and a purple highlight are boxes of their own colours", Object.keys(colours).length === 3 && new Set(Object.values(colours)).size === 3, colours);

  // ── An edit under a drag ──
  at = await box("energy");
  await drag(at, { x: at.x + 40, y: at.y + 10 }, { drop: false });
  await inApp(`api.state.notes += "\\n## Written meanwhile\\n\\nwords\\n";`);
  await settle(1000);
  const during = (await drawn()).includes("written-meanwhile");
  await mouse("mouseReleased", at.x + 40, at.y + 10, 0);
  await settle(300);
  check("the Map waits for the drag, then draws what was written during it", !during && (await drawn()).includes("written-meanwhile"), { during, after: await drawn() });
  check("...and the drag is kept", Boolean((await mapMeta())?.off?.energy), await mapMeta());

  // ── Drawn again under the pointer ──
  at = await box("written-meanwhile");
  await mouse("mouseMoved", at.x, at.y);
  await settle(80);
  const litThen = await page.evaluate(`() => document.querySelector("#notesMapStage .map-world").classList.contains("has-lit")`);
  await inApp(`api.state.notes = api.state.notes.replace("\\n## Written meanwhile\\n\\nwords\\n", ""); await settle(900);`);
  const litNow = await page.evaluate(`() => ({ dim: document.querySelector("#notesMapStage .map-world").classList.contains("has-lit"), lit: document.querySelectorAll("#notesMapStage .map-node.is-lit").length })`);
  check("a lit box taken out of the Notes does not leave the Map dimmed", litThen && (!litNow.dim || litNow.lit > 0) && !(await drawn()).includes("written-meanwhile"), { litThen, litNow });

  // ── Reset layout, and back ──
  const arranged = await mapMeta();
  await tool("reset-layout");
  await settle(300);
  const reset = await mapMeta();
  const said = await toasts();
  const undone = await page.evaluate(`() => { const b = [...document.querySelectorAll("#toastContainer .toast button")].find((n) => n.textContent.trim() === "Undo"); if (b) b.click(); return Boolean(b); }`);
  await settle(300);
  const back = await mapMeta();
  check("Reset layout puts every box back and offers Undo, which brings the layout back", !reset?.off && undone && JSON.stringify(back?.off) === JSON.stringify(arranged?.off) && JSON.stringify(back?.side) === JSON.stringify(arranged?.side), { arranged, reset, said, back });

  // ── A branch over to the other side ──
  await openAlone(NOTES);
  const centre = await box("physics");
  at = await box("forces");
  const fromRight = at.x > centre.x;
  const target = { x: fromRight ? centre.left - 190 : centre.right + 190, y: at.y };
  await drag(at, target);
  await settle(400);
  now = await box("forces");
  const child = await box("forces/item:one");
  const outward = fromRight ? child.right < now.left : child.left > now.right;
  check("a branch let go across the centre grows the other way, from where it was let go", outward && Math.abs(now.x - target.x) < 3 && Math.abs(now.y - target.y) < 60, { now, child, target });
  meta = await mapMeta();
  check("...and its side is kept with the file", meta?.side?.forces === (fromRight ? -1 : 1), meta);
  check("...with no box on another", (await overlap()) === null, await overlap());
  await snap("across.png");
  await inApp(`api.notesMapForCheck.mapPaintMap({ refit: true }); await settle(100);`);
  const again = [await box("physics"), await box("forces")];
  check("...and it is still there when the Map is laid out afresh", fromRight ? again[1].x < again[0].x : again[1].x > again[0].x, again);

  // ── Only what changed is drawn again ──
  await openAlone(NOTES);
  const rebuiltBy = (from, to) => inApp(`
    const [from, to] = args;
    let boxes = 0; let lines = 0;
    const seen = new MutationObserver((list) => list.forEach((m) => m.addedNodes.forEach((n) => { if (n.classList?.contains("map-node")) boxes += 1; else if (n.namespaceURI?.endsWith("svg")) lines += 1; })));
    seen.observe(document.querySelector("#notesMapStage .map-world"), { childList: true, subtree: true });
    if (!api.state.notes.includes(from)) return "not in the Notes: " + from;
    api.state.notes = api.state.notes.replace(from, to);
    await settle(900);
    seen.disconnect();
    return { boxes, lines };`, from, to);
  const unseen = await rebuiltBy("Push and pull.\n", "Push and pull.\n\nA second paragraph, which the Map does not show, and so on.\n");
  check("an edit the Map does not show draws nothing again", unseen.boxes === 0 && unseen.lines === 0, unseen);
  // The links are further down the Notes now than when their lines were drawn.
  const linkAt = await pointOnLink(0);
  const linkOf = linkAt?.from === "orbits" ? "→ needs [[#Energy]]" : "→ see [[#Work]]";
  if (linkAt) await press(linkAt.x, linkAt.y);
  await settle(150);
  const cutLink = await inApp(`
    const [words] = args;
    const before = api.state.notes;
    const item = [...document.querySelectorAll("#notesMapStage .map-popover .md-menu-item")].find((n) => n.textContent.trim() === "Delete link");
    item?.click();
    await settle(300);
    return { menu: Boolean(item), right: api.state.notes === before.replace(words + "\\n\\n", ""), notes: api.state.notes };`, linkOf);
  check("...and a line kept through it still knows where its link is written", cutLink.menu && cutLink.right, { linkAt, ...cutLink });
  const one = await rebuiltBy("- k1", "- k1, a little longer");
  check("an item's words changed draw one box again", one.boxes === 1, one);
  check("...with every line still on its boxes", (await loosestLine()) < 2 && (await overlap()) === null, await loosestLine());

  // ── Lines under a drag ──
  await openAlone(NOTES);
  at = await box("energy");
  await drag(at, { x: at.x + 30, y: at.y + 130 }, { drop: false });
  await settle(120);
  const midDrag = { loosest: await loosestLine(), moved: (await box("energy")).y - at.y };
  await mouse("mouseReleased", at.x + 30, at.y + 130, 0);
  await settle(200);
  const dropped = { loosest: await loosestLine(), moved: (await box("energy")).y - at.y, shifted: await page.evaluate(`() => document.querySelectorAll("#notesMapStage .map-edges [transform]").length`) };
  check("the lines keep to the boxes while one is dragged, and once it is let go", midDrag.moved > 100 && midDrag.loosest < 2 && dropped.loosest < 2 && dropped.shifted === 0 && Math.abs(dropped.moved - midDrag.moved) < 2, { midDrag, dropped });
  await snap("dragged.png");

  // ── Fit, and a long note ──
  const LONG = longNote(14, 8, 5);
  await openAlone(LONG);
  keys = await drawn();
  check("a long note opens folded, and at least its first level shows", keys.length <= 121 && keys.length >= 15, keys.length);
  await snap("long-opens.png");
  await tool("open-all");
  await settle(600);
  const opened = (await drawn()).length;
  await tool("fit");
  await settle(200);
  const off = await page.evaluate(`() => {
    const v = document.querySelector("#notesMapStage .map-viewport").getBoundingClientRect();
    return [...document.querySelectorAll("#notesMapStage .map-node")].filter((n) => { const r = n.getBoundingClientRect(); return r.top < v.top || r.bottom > v.bottom || r.left < v.left || r.right > v.right; }).length;
  }`);
  check(`Fit shows the whole of a Map of ${opened} boxes`, opened > 500 && off === 0, { opened, off });

  // ── Maths, once its own fonts are here ──
  await openAlone(MATHS);
  await page.evaluate("async () => { await document.fonts.ready; await window.__recall.settle(500); }");
  const maths = await page.evaluate(`() => [...document.querySelectorAll("#notesMapStage .map-node")].filter((n) => n.dataset.key.startsWith("maths/item:")).map((n) => ({ top: parseFloat(n.style.top), h: n.offsetHeight })).sort((a, b) => a.top - b.top)`);
  check("boxes with maths clear each other once the maths fonts have loaded", (await overlap()) === null && maths.length === 3 && maths[1].top - maths[0].top >= maths[0].h + 7 && maths[2].top - maths[1].top >= maths[1].h + 7, maths);
  // The same thing by hand: a box that grows after it was drawn.
  const grew = await inApp(`
    const n = [...document.querySelectorAll("#notesMapStage .map-node")].find((b) => b.dataset.key.includes("/item:mathfrak"));
    const style = document.createElement("style");
    style.textContent = "#notesMapStage .map-node.kind-item { padding-bottom: 40px !important; }";
    document.head.appendChild(style);
    await settle(400);
    const r = [...document.querySelectorAll("#notesMapStage .map-node.kind-item")].map((b) => b.getBoundingClientRect()).sort((a, b) => a.top - b.top);
    const clear = r.every((a, i) => r.slice(i + 1).every((b) => a.bottom <= b.top + 1 || a.right <= b.left || b.right <= a.left));
    const boxes = r.map((b) => [Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)]);
    style.remove();
    await settle(300);
    return { found: Boolean(n), clear, boxes, scale: api.notesMapSnapshot().view.scale };`);
  check("a box that grows after it was drawn is laid out again", grew.found && grew.clear, grew);

  // ── Reading: a line tapped ──
  await openAlone(NOTES);
  await inApp("api.toggleMapReadMode(); await settle(100);");
  const line = await pointOnLink();
  if (line) await press(line.x, line.y);
  await settle(150);
  const lit = await page.evaluate(`() => ({
    lines: [...document.querySelectorAll("#notesMapStage .map-cross-edge.is-lit")].map((g) => g.dataset.from + ">" + g.dataset.to),
    boxes: [...document.querySelectorAll("#notesMapStage .map-node.is-lit")].map((n) => n.dataset.key).sort()
  })`);
  check("reading, a tap on a line lights that line and its two boxes only", line && lit.lines.length === 1 && lit.lines[0] === `${line.from}>${line.to}` && lit.boxes.join() === [line.from, line.to].sort().join(), { line, lit });
  await inApp("api.toggleMapReadMode();");

  const errors = await page.evaluate("() => window.__errs");
  check("nothing threw", errors.filter((e) => !/does not touch the database|Failed to fetch/.test(e)).length === 0, errors);
} catch (error) {
  check("the check ran to its end", false, String(error?.stack || error));
}

clearTimeout(watchdog);
stopAll();
console.log(`CHECK: ${ran} checks · ${failures} failed`);
process.exit(failures ? 1 : 0);
