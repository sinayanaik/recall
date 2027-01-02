// The Map (src/notes/map-view.js), in the app: the Notes drawn as boxes and
// lines, beside the Notes; a box pressed takes the Notes there; a link drawn
// by dragging a box's → handle onto another is a [[#…]] link in the Notes, and
// Ctrl+Z takes it back; the Map follows the Notes as they change; a fold and a
// dragged box are kept on the file; To the Canvas copies it as Blocks and
// connectors. The model and the layout alone are tools/notes-map-check.mjs.
//
//   node tools/notes-map-browser-check.mjs
//   MAP_SHOTS=<dir> node tools/notes-map-browser-check.mjs   (pictures)

import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findChrome, launchChrome, connect, openPage } from "./cdp.mjs";
import { pdfjsSources, servePdfjsFromDisk } from "./pdfjs-source.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WATCHDOG_MS = 180000;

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

const NOTES = `Thermodynamics is the study of energy and how it moves.

# Energy

Energy is the capacity to do work. It comes in many forms.

- Kinetic energy
- Potential energy
- Thermal energy

## Conservation

**First law**: energy is neither made nor destroyed.

→ explains [[#Heat engines]]

# Entropy

Entropy measures how spread out energy is. It always grows in a closed system, which is why Heat engines can never be perfect.

<mark data-color="green">Second law</mark> of thermodynamics.

# Heat engines

A heat engine turns heat into work, using the flow from hot to cold.

- Carnot cycle
- Efficiency limit

# Work

Work is force times distance.
`;

// Maths and every other inline element of the Notes, in titles and summaries.
const MATHS_NOTES = String.raw`# Spacecraft Model

Pose defined in world frame $^W X^B$ parametrized by position $(x,y)$ and orientation $\theta$ of the body.

- Pose defined in world frame $^W X^B$ parametrized by position $(x,y)$ and orientation $\theta$
- If we take the input $F_{i,Wx}$, then the dynamics are affine in the input plus a constant term.
- **Translation:** the acceleration \(\ddot{z}\) depends on the thrust inputs, plus gravity.

## Notation

> $^A p^C$ is the position vector of C measured from A, written in frame A.

### Ratio

The **ratio** <mark data-color="green">$\frac{a}{b}$ ratio</mark> and <span style="color: #2563eb;">coloured $x_1$ words</span> sit in one sentence here.

### Odds and ends

- <u>Underlined</u> words with ~~struck~~ ones, ${"`"}code${"`"}, x<sup>2</sup> and {{c1::hidden words}} with a [link](https://example.com).
`;

// Words set apart inside bullets, and links that have boxes between them.
const RICH_NOTES = `# Forces

- **Gravity:** pulls masses together → causes [[#Orbits]]
- **Friction** — resists sliding, turning <span style="color: #2563eb;">motion into heat</span>
  - stronger on <u>rough surfaces</u>
- Tension

## Newton's laws

<span style="color: #dc2626;">Every action</span> has an equal and opposite reaction. → explains [[#Momentum]]

# Orbits

An orbit is a fall that keeps missing.

- Ellipses
- Escape velocity → needs [[#Energy budget]]

# Momentum

Mass times velocity.

# Energy budget

**Kinetic** and **potential** trade places. → see also [[#Forces]]
`;

// Every kind of box, for the jump: bullets numbered, ticked and quoted, words
// set apart in bold, colour, underline and highlight, maths and a link in a
// bullet, the same bullet under two headings, and a bullet at the far end of a
// long note.
const JUMP_FILLER = Array.from({ length: 70 }, (_, i) => `## Part ${i + 1}\n\nBackground paragraph number ${i + 1}, long enough to take some room on the screen and push what follows further down the note.\n`).join("\n");
const JUMP_NOTES = `# Forces

Forces push and pull. **Inertia** keeps things as they are.

- **Gravity:** pulls masses together → causes [[#Orbits]]
- **Friction** — resists sliding, turning <span style="color: #2563eb;">motion into heat</span>
  - stronger on <u>rough surfaces</u>
- Tension in a rope
- Worked example

1. **Newton's first law:** a body keeps its motion
2. Second law with $F = ma$ in it

- [ ] Revise the third law

> - Quoted bullet about drag

<span style="color: #dc2626;">Every action</span> has an equal and opposite reaction.

# Orbits

An orbit is a fall that keeps missing. <mark data-color="green">Kepler</mark> found the shape.

- Ellipses
- Worked example

# Background

${JUMP_FILLER}

# Far away

- **Deep bullet:** at the very end of the note
`;

const API_SRC = `async () => {
  const paths = [
    "/src/handwriting/board.js?v=__BUILD__",
    "/src/documents/notebook.js?v=__BUILD__",
    "/src/documents/pdf-blocks.js?v=__BUILD__",
    "/src/documents/pdf-highlights.js?v=__BUILD__",
    "/src/ui/boot-screens.js?v=__BUILD__",
    "/src/cloud/supabase-client.js?v=__BUILD__",
    "/src/cards/new-deck.js?v=__BUILD__",
    "/src/boot.js?v=__BUILD__",
    "/src/core/state.js?v=__BUILD__",
    "/src/ui/view-mode.js?v=__BUILD__",
    "/src/notes/notes-view.js?v=__BUILD__",
    "/src/notes/notes-history.js?v=__BUILD__",
    "/src/notes/map-view.js?v=__BUILD__",
    "/src/notes/notes-editor.js?v=__BUILD__",
    "/src/notes/map-model.js?v=__BUILD__",
    "/src/library/local-library.js?v=__BUILD__",
    "/src/storage/deck-store.js?v=__BUILD__"
  ];
  const mods = await Promise.all(paths.map((p) => import(p)));
  const api = {};
  for (const m of mods) for (const k of Object.keys(m)) if (!(k in api)) api[k] = m[k];
  return api;
}`;

const SETUP_SRC = `async (apiSrc, pdfjsSrc, workerSrc, notes) => {
  const tag = document.createElement("script");
  tag.textContent = pdfjsSrc;
  document.head.appendChild(tag);
  window.pdfjsLib.GlobalWorkerOptions.workerSrc =
    URL.createObjectURL(new Blob([workerSrc], { type: "text/javascript" }));
  const api = await (0, eval)(apiSrc)();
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
    from: () => { throw new Error("notes-map-browser-check does not touch the database"); },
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
  await settle(500);
  return Boolean(document.querySelector('#viewModeToggle [data-view-mode="map"]'));
}`;

const chrome = findChrome();
if (!chrome) { console.log("notes-map-browser-check: no Chrome on this machine — skipping."); process.exit(0); }

const server = await serveOn(ROOT);
const launched = await launchChrome(chrome);
const client = await connect(launched.wsUrl);
const page = await openPage(client);

const watchdog = setTimeout(() => {
  console.log(`  FAIL  the check itself: gave up after ${WATCHDOG_MS / 1000}s`);
  try { client.close(); } catch (_) { /* already gone */ }
  try { launched.proc.kill("SIGKILL"); } catch (_) { /* already gone */ }
  try { server.proc.kill("SIGKILL"); } catch (_) { /* already gone */ }
  process.exit(1);
}, WATCHDOG_MS);

let failures = 0;
let ran = 0;
function check(label, ok, detail = "") {
  ran += 1;
  if (!ok) failures += 1;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
}

const SHOTS = process.env.MAP_SHOTS || "";
async function snap(name) {
  if (!SHOTS) return;
  const { mkdirSync, writeFileSync } = await import("node:fs");
  mkdirSync(SHOTS, { recursive: true });
  const shot = await page.call("Page.captureScreenshot", { format: "png" });
  writeFileSync(path.join(SHOTS, name), Buffer.from(shot.data, "base64"));
  console.log(`  shot  ${path.join(SHOTS, name)}`);
}

const mouse = (type, x, y, buttons = 0) => page.call("Input.dispatchMouseEvent", {
  type, x, y, button: type === "mouseMoved" && !buttons ? "none" : "left", buttons, clickCount: 1, pointerType: "mouse"
});
const settle = (ms) => new Promise((r) => setTimeout(r, ms));

// A real press at the middle of what `selector` finds.
async function pressAt(selector) {
  const r = await page.evaluate(`(sel) => { const n = document.querySelector(sel); if (!n) return null; const r = n.getBoundingClientRect(); return r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; }`, selector);
  if (!r) return false;
  await mouse("mouseMoved", r.x, r.y);
  await mouse("mousePressed", r.x, r.y, 1);
  await mouse("mouseReleased", r.x, r.y, 0);
  return true;
}

// A tool of the Map's row, by a real press: on the row when it is there, else
// through ⋯ (a narrow row folds the rarer tools into it).
async function pressMapTool(action, menuWords) {
  if (await pressAt(`#notesMapStage .map-head [data-map-action="${action}"]`)) return true;
  if (!(await pressAt('#notesMapStage .map-head [data-map-action="more"]'))) return false;
  await settle(150);
  const r = await page.evaluate(`(words) => { const b = [...document.querySelectorAll("#notesMapStage .map-popover .md-menu-item")].find((n) => n.textContent.trim() === words); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }`, menuWords);
  if (!r) return false;
  await mouse("mouseMoved", r.x, r.y);
  await mouse("mousePressed", r.x, r.y, 1);
  await mouse("mouseReleased", r.x, r.y, 0);
  return true;
}

// The centre of a box on screen, by the words in it.
const boxAt = (words) => page.evaluate(`(words) => {
  const box = [...document.querySelectorAll("#notesMapStage .map-node")].find((n) => n.querySelector(".map-node-title")?.textContent.trim() === words);
  if (!box) return null;
  const r = box.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, right: r.right, key: box.dataset.key };
}`, words);

try {
  await page.call("Emulation.setDeviceMetricsOverride", { width: 1500, height: 950, deviceScaleFactor: 1, mobile: false });
  await page.call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await servePdfjsFromDisk(client, page);
  await page.goto(`${server.base}/index.html`);
  const pdfjs = pdfjsSources();
  const opened = await page.evaluate(SETUP_SRC, API_SRC, pdfjs.main, pdfjs.worker, NOTES);
  check("the tab row has a Map tab", opened === true);

  // ── The Map, beside the Notes ──
  const shown = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.openSplitPart("map");
    await settle(700);
    const snap = api.notesMapSnapshot();
    return {
      split: api.state.splitPart, focus: api.state.viewMode,
      stageShown: !document.getElementById("notesMapStage").hidden,
      notesShown: !document.getElementById("notesStage").hidden,
      nodes: snap?.nodes || [], edges: snap?.edges || []
    };
  }`);
  check("the Map opens beside the Notes", shown.split === "map" && shown.stageShown && shown.notesShown, JSON.stringify([shown.split, shown.focus]));
  check("every heading is a box", ["energy", "conservation", "entropy", "heat-engines", "work"].every((k) => shown.nodes.includes(k)), JSON.stringify(shown.nodes));
  check("items, terms and highlights are boxes", shown.nodes.some((k) => k.includes("/item:kinetic")) && shown.nodes.some((k) => k.includes("/term:first-law")) && shown.nodes.some((k) => k.includes("/mark:second-law")), JSON.stringify(shown.nodes));
  check("the → line in the Notes is a labelled link", shown.edges.some((e) => e.kind === "link" && e.from === "conservation" && e.to === "heat-engines" && e.label === "explains"), JSON.stringify(shown.edges.filter((e) => e.kind !== "tree")));
  check("a heading named in another section is a mention", shown.edges.some((e) => e.kind === "mention" && e.from === "entropy" && e.to === "heat-engines"), JSON.stringify(shown.edges.filter((e) => e.kind === "mention")));
  const overlap = await page.evaluate(`() => {
    const r = [...document.querySelectorAll("#notesMapStage .map-node")].map((n) => n.getBoundingClientRect());
    for (let i = 0; i < r.length; i += 1) for (let j = i + 1; j < r.length; j += 1) {
      const a = r[i], b = r[j];
      if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) return [i, j];
    }
    return null;
  }`);
  check("no two boxes overlap", overlap === null, JSON.stringify(overlap));
  // A Map too wide for its pane opens at a zoom its words can be read at, on
  // the file's box; Fit then shows the whole of it.
  const readable = await page.evaluate(`() => {
    const vp = document.querySelector("#notesMapStage .map-viewport").getBoundingClientRect();
    const root = document.querySelector("#notesMapStage .map-node.is-center")?.getBoundingClientRect();
    const scale = Number(getComputedStyle(document.getElementById("notesMapStage")).getPropertyValue("--map-scale"));
    const rootIn = !!root && root.left >= vp.left && root.right <= vp.right && root.top >= vp.top && root.bottom <= vp.bottom;
    return { scale, rootIn };
  }`);
  await snap("map-beside-notes.png");
  check("the Map opens readable, on its centre", readable.rootIn && readable.scale >= 0.8 - 1e-6, JSON.stringify(readable));
  await page.evaluate(`() => document.querySelector('#notesMapStage [data-map-action="fit"]').click()`);
  await settle(100);
  const fitted = await page.evaluate(`() => {
    const vp = document.querySelector("#notesMapStage .map-viewport").getBoundingClientRect();
    const r = [...document.querySelectorAll("#notesMapStage .map-node")].map((n) => n.getBoundingClientRect());
    return r.filter((b) => b.left < vp.left - 1 || b.right > vp.right + 1 || b.top < vp.top - 1 || b.bottom > vp.bottom + 1).length;
  }`);
  check("Fit shows the whole Map in its pane", fitted === 0, String(fitted));

  // ── A box pressed takes the Notes there ──
  const work = await boxAt("Work");
  await page.evaluate(`() => { document.getElementById("notesView").scrollTop = 0; }`);
  await mouse("mouseMoved", work.x, work.y);
  await mouse("mousePressed", work.x, work.y, 1);
  await mouse("mouseReleased", work.x, work.y, 0);
  await settle(900);
  const jumped = await page.evaluate(`() => {
    // The Notes may be open to write in (an empty file opens that way): then
    // the caret goes to the heading.
    const edit = document.getElementById("notesEdit");
    if (edit && !edit.hidden) {
      const at = window.__recall.api.state.notes.indexOf("# Work");
      return { visible: Math.abs(edit.selectionStart - at) <= 2, collapsed: edit.selectionStart === edit.selectionEnd, pill: !document.getElementById("selectionFloat").hidden, caret: edit.selectionStart, at, picked: document.querySelector("#notesMapStage .map-node.is-picked")?.dataset.key || "" };
    }
    const view = document.getElementById("notesView");
    const h = [...view.querySelectorAll("h1")].find((x) => x.textContent.trim() === "Work");
    const vr = view.getBoundingClientRect();
    const r = h && h.getBoundingClientRect();
    return { top: view.scrollTop, visible: Boolean(r && r.top >= vr.top - 2 && r.bottom <= vr.bottom + 2), picked: document.querySelector("#notesMapStage .map-node.is-picked")?.dataset.key || "" };
  }`);
  check("pressing a box scrolls the Notes to its heading, and picks the box", jumped.visible && jumped.picked === "work", JSON.stringify(jumped));
  check("...with the caret there, nothing selected, and no selection strip", jumped.collapsed !== false && !jumped.pill, JSON.stringify(jumped));

  // ── A link drawn by dragging the → handle ──
  const from = await boxAt("Carnot cycle");
  const to = await boxAt("Work");
  await mouse("mouseMoved", from.x, from.y);
  await settle(150);
  const hx = from.right + 1;
  await mouse("mouseMoved", hx, from.y);
  await mouse("mousePressed", hx, from.y, 1);
  for (let i = 1; i <= 8; i += 1) await mouse("mouseMoved", hx + (to.x - hx) * i / 8, from.y + (to.y - from.y) * i / 8, 1);
  await mouse("mouseReleased", to.x, to.y, 0);
  await settle(300);
  const asked = await page.evaluate(`() => Boolean(document.querySelector("#notesMapStage .map-label-form input"))`);
  check("dropping a link's end on a box asks for its label", asked);
  await page.evaluate(`async () => {
    const input = document.querySelector("#notesMapStage .map-label-form input");
    input.value = "defines";
    input.form.requestSubmit();
    await window.__recall.settle(500);
  }`);
  const linked = await page.evaluate(`() => {
    const { api } = window.__recall;
    return { notes: api.state.notes, edges: api.notesMapSnapshot().edges.filter((e) => e.kind === "link") };
  }`);
  check("the link is written into the Notes, at the end of the item", linked.notes.includes("- Carnot cycle → defines [[#Work]]"), JSON.stringify(linked.notes.split("\n").find((l) => l.includes("Carnot"))));
  check("...and is a line on the Map, with its label", linked.edges.some((e) => e.from.endsWith("item:carnot-cycle") && e.to === "work" && e.label === "defines"), JSON.stringify(linked.edges));
  await snap("map-link-drawn.png");

  const undone = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    const stage = document.getElementById("notesMapStage");
    stage.focus();
    stage.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
    await settle(900);
    return { notes: api.state.notes, edges: api.notesMapSnapshot().edges.filter((e) => e.kind === "link").length };
  }`);
  check("Ctrl+Z on the Map takes the link back out of the Notes, and off the Map", !undone.notes.includes("defines [[#Work]]") && undone.edges === 1, JSON.stringify([undone.edges]));

  // ── The Map follows the Notes ──
  const followed = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.state.notes = api.state.notes + "\\n# Power\\n\\nPower is what Heat engines deliver.\\n";
    await settle(1200);
    const snap = api.notesMapSnapshot();
    return { power: snap.nodes.includes("power"), mention: snap.edges.some((e) => e.kind === "mention" && e.from === "power" && e.to === "heat-engines") };
  }`);
  check("a heading written in the Notes appears on the Map, with its mention", followed.power && followed.mention, JSON.stringify(followed));

  // ── Folding and dragging are kept on the file ──
  const energy = await boxAt("Energy");
  for (let i = 0; i < 2; i += 1) {
    await mouse("mousePressed", energy.x, energy.y, 1);
    await mouse("mouseReleased", energy.x, energy.y, 0);
    await settle(60);
  }
  await settle(400);
  const folded = await page.evaluate(`() => {
    const { api } = window.__recall;
    const snap = api.notesMapSnapshot();
    return { fold: api.state.meta.notesMap?.fold || [], conservationShown: snap.nodes.includes("conservation"), badge: document.querySelector('#notesMapStage .map-node[data-key="energy"] .map-node-more')?.textContent || "" };
  }`);
  check("a double-press folds a branch, says how much is folded, and the fold is kept", folded.fold.includes("energy") && !folded.conservationShown && /^\+\d+$/.test(folded.badge), JSON.stringify(folded));
  const entropy = await boxAt("Entropy");
  await mouse("mousePressed", entropy.x, entropy.y, 1);
  for (let i = 1; i <= 6; i += 1) await mouse("mouseMoved", entropy.x + i * 10, entropy.y + i * 6, 1);
  await mouse("mouseReleased", entropy.x + 60, entropy.y + 36, 0);
  // At once, before any timer could fire: the layout must be in the app's own
  // autosave — the one a file switch, a sync and pagehide flush — and once that
  // is flushed, on disk. Reading state.meta alone said "kept on the file" of a
  // change that lived only in memory behind a private timer nothing flushed.
  const kept = await page.evaluate(`async () => {
    const { api } = window.__recall;
    const armed = api.deckAutosaveState().armed;
    await api.flushPendingDeckAutosave();
    const stored = await api.readDeckSnapshotFresh(api.state.localDeckId);
    const map = stored?.meta?.notesMap || {};
    return { armed, fold: map.fold || [], off: map.off?.entropy || null };
  }`);
  check("...the fold and the nudge are armed in the autosave a file switch flushes, and reach the disk",
    kept.armed && kept.fold.includes("energy") && Array.isArray(kept.off) && kept.off[0] > 20 && kept.off[1] > 10, JSON.stringify(kept));
  await settle(500);
  const dragged = await page.evaluate(`() => window.__recall.api.state.meta.notesMap?.off?.entropy || null`);
  check("a dragged box's nudge is kept on the file", Array.isArray(dragged) && dragged[0] > 20 && dragged[1] > 10, JSON.stringify(dragged));

  // ── To the Canvas ──
  // A real press: it moves the focus to the Map first (initSplitPartsFocus),
  // as the reader's own does, and the Canvas then takes the Notes' place.
  const drawnBefore = await page.evaluate(`() => window.__recall.api.notesMapSnapshot().nodes.length`);
  await pressMapTool("to-canvas", "To the Canvas");
  const copied = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    for (let i = 0; i < 100 && !api.documentBlocks().some((b) => String(b.from || "").startsWith("map:")); i += 1) await settle(100);
    await settle(400);
    const blocks = api.documentBlocks().filter((b) => String(b.from || "").startsWith("map:"));
    const page = blocks[0]?.page;
    const connectors = (api.state.meta.pdfHighlights || []).filter((r) => r.kind === "shape" && r.page === page && r.shape?.ends);
    const drawn = api.notesMapSnapshot().nodes.length;
    const links = connectors.filter((r) => r.shape.heads?.[1] === "filled");
    const tree = connectors.filter((r) => (r.shape.dash || "solid") === "solid" && r.shape.heads?.[1] !== "filled");
    return {
      blocks: blocks.length, drawn, connectors: connectors.length, labelled: connectors.some((r) => r.shape.text === "explains"), page,
      linksElbow: links.length > 0 && links.every((r) => r.shape.route === "elbow"),
      treeSided: tree.length > 0 && tree.every((r) => ["e", "w"].includes(r.shape.ends?.[0]?.side) && ["e", "w"].includes(r.shape.ends?.[1]?.side))
    };
  }`);
  check("To the Canvas puts every box drawn on a Canvas page as a Block", copied.blocks > 0 && copied.blocks === copied.drawn, JSON.stringify(copied));
  check("...and every line as a connector tied to its Blocks, a link with its label", copied.connectors >= copied.blocks - 1 && copied.labelled, JSON.stringify(copied));
  check("...its links squared off, so the page takes them round its Blocks, and its tree's lines tied to their sides", copied.linksElbow && copied.treeSided, JSON.stringify(copied));
  await snap("map-on-canvas.png");
  const still = await page.evaluate(`() => {
    const vp = document.querySelector("#notesMapStage .map-viewport").getBoundingClientRect();
    const boxes = [...document.querySelectorAll("#notesMapStage .map-node")].map((n) => n.getBoundingClientRect());
    const inView = boxes.filter((b) => b.right > vp.left && b.left < vp.right && b.bottom > vp.top && b.top < vp.bottom).length;
    return { boxes: boxes.length, inView, vp: [vp.width, vp.height], transform: document.querySelector("#notesMapStage .map-world").style.transform };
  }`);
  check("the Map still shows its boxes beside the Canvas", still.boxes === drawnBefore && still.vp[1] > 100 && still.inView > 0, JSON.stringify({ ...still, drawnBefore }));
  const centred = await page.evaluate(`() => {
    const vp = document.querySelector("#notesMapStage .map-viewport").getBoundingClientRect();
    const c = document.querySelector("#notesMapStage .map-node.is-center")?.getBoundingClientRect();
    return Boolean(c && c.left >= vp.left && c.right <= vp.right && c.top >= vp.top && c.bottom <= vp.bottom);
  }`);
  check("...its centre still in view after its pane changed", centred);

  // ── The × on the divider ──
  const closer = await page.evaluate(`() => {
    const { api } = window.__recall;
    const b = document.getElementById("splitCloseBtn");
    const r = b.getBoundingClientRect();
    return { shown: !b.hidden && r.width > 0, label: b.getAttribute("aria-label"), focus: api.state.viewMode, beside: api.state.splitPart, x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }`);
  check("side by side has a × that names the part it closes", closer.shown && closer.label === "Close Map — keep Canvas", JSON.stringify(closer));
  await mouse("mouseMoved", closer.x, closer.y);
  await mouse("mousePressed", closer.x, closer.y, 1);
  await mouse("mouseReleased", closer.x, closer.y, 0);
  await settle(500);
  const closed = await page.evaluate(`() => ({ beside: window.__recall.api.state.splitPart, focus: window.__recall.api.state.viewMode, mapHidden: document.getElementById("notesMapStage").hidden, xHidden: document.getElementById("splitCloseBtn").hidden })`);
  check("...and pressing it closes that part and keeps the one in focus", closed.beside == null && closed.focus === "handwriting" && closed.mapHidden && closed.xHidden, JSON.stringify(closed));

  // ── Back to the Map alone, the Canvas kept behind it ──
  // The Canvas's stage stays KEPT in the panel's grid row 2 once it has been
  // shown. The Map, left to auto-placement, went into a row of its own sized
  // to its toolbar: a pane 47px tall with nothing in it, which is what To the
  // Canvas looked like it had done to the Map. Real presses on the tabs.
  for (const mode of ["notes", "map"]) {
    const tab = await page.evaluate(`(mode) => { const r = document.querySelector('#viewModeToggle [data-view-mode="' + mode + '"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }`, mode);
    await mouse("mouseMoved", tab.x, tab.y);
    await mouse("mousePressed", tab.x, tab.y, 1);
    await mouse("mouseReleased", tab.x, tab.y, 0);
    await settle(700);
  }
  const back = await page.evaluate(`() => {
    const { api } = window.__recall;
    const stage = document.getElementById("notesMapStage");
    const vp = stage.querySelector(".map-viewport").getBoundingClientRect();
    const boxes = [...stage.querySelectorAll(".map-node")].map((n) => n.getBoundingClientRect());
    const c = stage.querySelector(".map-node.is-center")?.getBoundingClientRect();
    const kept = [...document.querySelectorAll(".quiz-panel > .document-stage")].some((s) => s.hidden && "kept" in s.dataset);
    return {
      focus: api.state.viewMode, beside: api.state.splitPart, kept,
      stageH: Math.round(stage.getBoundingClientRect().height), vpH: Math.round(vp.height),
      boxes: boxes.length,
      centreIn: Boolean(c && c.left >= vp.left && c.right <= vp.right && c.top >= vp.top && c.bottom <= vp.bottom)
    };
  }`);
  check("after To the Canvas, the Map alone has its whole pane, the Canvas kept behind it", back.focus === "map" && back.beside == null && back.kept && back.stageH > 300 && back.vpH > 200, JSON.stringify(back));
  check("...with every box drawn and its centre in view", back.boxes === drawnBefore && back.centreIn, JSON.stringify({ ...back, drawnBefore }));
  await snap("map-back-alone.png");

  // ── Tab words, or their icons ──
  const tabs = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    const cut = () => [...document.querySelectorAll("#viewModeToggle [data-view-mode]:not([hidden]) .vm-label")].some((l) => getComputedStyle(l).display !== "none" && l.scrollWidth > l.clientWidth + 1);
    const iconsOnly = () => document.getElementById("viewModeToggle").classList.contains("is-icons-only");
    const named = () => [...document.querySelectorAll("#viewModeToggle [data-view-mode]:not([hidden])")].every((b) => b.getAttribute("aria-label"));
    api.setViewMode("notes");
    await settle(500);
    api.openSplitPart("map");
    await settle(700);
    const split = { cut: cut(), iconsOnly: iconsOnly(), named: named() };
    api.closeSplitPart?.();
    await settle(500);
    return { split, alone: { cut: cut(), iconsOnly: iconsOnly() } };
  }`);
  check("no tab word is cut off: the tabs show icons when the words don't fit", !tabs.split.cut && tabs.split.named && !tabs.alone.cut, JSON.stringify(tabs));
  check("...and their words when they do", !tabs.alone.iconsOnly, JSON.stringify(tabs));

  // ── Words set apart inside bullets; lines round boxes, over them ──
  const rich = await page.evaluate(`async (t) => {
    const { api, settle } = window.__recall;
    api.state.notes = t;
    api.setViewMode("notes");
    await settle(400);
    document.querySelector('#viewModeToggle [data-view-mode="map"]').click();
    await settle(1400);
    const stage = document.getElementById("notesMapStage");
    const box = (words) => [...stage.querySelectorAll(".map-node")].find((n) => n.querySelector(".map-node-title")?.textContent.trim() === words);
    const kinds = (words) => { const b = box(words); return b ? [...b.classList].filter((c) => c.startsWith("kind-") || c === "has-ink").join(" ") : null; };
    // Every box in Map units, by its key.
    const rects = [...stage.querySelectorAll(".map-node")].map((n) => ({ key: n.dataset.key, x: n.offsetLeft, y: n.offsetTop, w: n.offsetWidth, h: n.offsetHeight }));
    const inside = (r, x, y, pad = 0) => x > r.x - pad && x < r.x + r.w + pad && y > r.y - pad && y < r.y + r.h + pad;
    const lineHits = [];
    stage.querySelectorAll(".map-edges-over .map-cross-edge").forEach((g) => {
      const path = g.querySelector(".map-edge-line");
      const len = path.getTotalLength();
      const ends = [g.dataset.from, g.dataset.to];
      for (let i = 1; i < 40; i += 1) {
        const p = path.getPointAtLength(len * i / 40);
        const hit = rects.find((r) => !ends.includes(r.key) && inside(r, p.x, p.y));
        if (hit) { lineHits.push([ends.join(">"), hit.key]); break; }
      }
    });
    const labelHits = [];
    stage.querySelectorAll(".map-edges-over .map-edge-label").forEach((text) => {
      const b = text.getBBox();
      const hit = rects.find((r) => b.x < r.x + r.w && r.x < b.x + b.width && b.y < r.y + r.h && r.y < b.y + b.height);
      if (hit) labelHits.push([text.textContent, hit.key]);
    });
    const world = stage.querySelector(".map-world");
    const order = [...world.children].map((c) => c.getAttribute("class"));
    return {
      gravity: kinds("Gravity"), heat: kinds("motion into heat"), rough: kinds("rough surfaces"), action: kinds("Every action"),
      heatParent: (box("motion into heat")?.dataset.key || "").split("/").slice(-2, -1)[0] || "",
      links: stage.querySelectorAll(".map-edges-over .map-edge-link").length,
      labels: stage.querySelectorAll(".map-edges-over .map-edge-label").length,
      lineHits, labelHits,
      overAfterNodes: order.indexOf("map-edges map-edges-over") > order.indexOf("map-nodes"),
      treeUnder: stage.querySelectorAll(".map-edges:not(.map-edges-over) .map-edge-tree").length > 0 && !stage.querySelector(".map-edges-over .map-edge-tree"),
      status: stage.querySelector(".map-status")?.textContent || ""
    };
  }`, RICH_NOTES);
  check("bold, coloured and underlined words in bullets are boxes, nested under their item", rich.gravity === "kind-item" && rich.heat === "kind-term has-ink" && rich.rough === "kind-term" && /^item:friction/.test(rich.heatParent), JSON.stringify(rich));
  check("...a coloured word's box wears its colour, on a line of its own too", rich.action === "kind-term has-ink", JSON.stringify(rich));
  check("the links and their labels are drawn over the boxes, the tree's lines under them", rich.overAfterNodes && rich.treeUnder && rich.links >= 4 && rich.labels >= 4, JSON.stringify(rich));
  check("every link goes round the boxes between its ends", rich.lineHits.length === 0, JSON.stringify(rich.lineHits));
  check("...and every label sits clear of every box", rich.labelHits.length === 0, JSON.stringify(rich.labelHits));
  check("the status counts the items and terms as well as the headings", /headings · \d+ items and terms · \d+ links/.test(rich.status), rich.status);
  const richOverlap = await page.evaluate(`() => {
    const r = [...document.querySelectorAll("#notesMapStage .map-node")].map((n) => n.getBoundingClientRect());
    for (let i = 0; i < r.length; i += 1) for (let j = i + 1; j < r.length; j += 1) {
      const a = r[i], b = r[j];
      if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) return [i, j];
    }
    return null;
  }`);
  check("...and no two of its boxes overlap", richOverlap === null, JSON.stringify(richOverlap));
  await page.evaluate(`() => document.querySelector('#notesMapStage [data-map-action="fit"]').click()`);
  await settle(200);
  await snap("map-rich.png");

  // ── A box's words, drawn as the Notes draw them ──
  const drawnWords = await page.evaluate(`async (t) => {
    const { api, settle } = window.__recall;
    api.state.notes = t;
    api.setViewMode("map");
    await settle(1400);
    document.querySelector('#notesMapStage [data-map-action="fit"]').click();
    await settle(200);
    const stage = document.getElementById("notesMapStage");
    const parts = [...stage.querySelectorAll(".map-node-title, .map-node-summary")];
    // What a box shows as words once its formulas are drawn: KaTeX keeps the
    // TeX in an annotation, which is not what a reader sees.
    const shown = (n) => { const c = n.cloneNode(true); c.querySelectorAll(".katex-mathml").forEach((m) => m.remove()); return c.textContent; };
    const leftovers = ["$", "\\\\(", "\\\\theta", "\\\\ddot", "\\\\frac", "{i,Wx}", "**", "<span", "<mark", "~~", "{{"];
    const raw = parts.map(shown).filter((w) => leftovers.some((bit) => w.includes(bit)));
    const has = (sel) => parts.some((n) => n.querySelector(sel));
    const summaries = [...stage.querySelectorAll(".map-node-summary")];
    return {
      raw,
      formulas: stage.querySelectorAll(".map-node .katex").length,
      inSummaries: summaries.filter((n) => n.querySelector(".katex")).length,
      mark: has("mark[data-color='green']"), ink: has("span[style*='color']"), u: has("u"), s: has("s, del"),
      code: has("code:not(.map-math-source)"), cloze: has(".map-cloze"), bold: has("strong"), sup: has("sup"),
      noLinks: !stage.querySelector(".map-node a, .map-node img")
    };
  }`, MATHS_NOTES);
  check("maths in titles and summaries is drawn, never left as its source", drawnWords.raw.length === 0 && drawnWords.formulas >= 8 && drawnWords.inSummaries >= 3, JSON.stringify(drawnWords));
  check("...and so are highlights, coloured, underlined and struck words, code, bold, sup and a cloze's words", drawnWords.mark && drawnWords.ink && drawnWords.u && drawnWords.s && drawnWords.code && drawnWords.bold && drawnWords.sup && drawnWords.cloze, JSON.stringify(drawnWords));
  check("...with no link or picture inside a box", drawnWords.noLinks, JSON.stringify(drawnWords));
  const mathOverlap = await page.evaluate(`() => {
    const r = [...document.querySelectorAll("#notesMapStage .map-node")].map((n) => n.getBoundingClientRect());
    for (let i = 0; i < r.length; i += 1) for (let j = i + 1; j < r.length; j += 1) {
      const a = r[i], b = r[j];
      if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) return [i, j];
    }
    return null;
  }`);
  check("...and boxes with formulas in them still never overlap", mathOverlap === null, JSON.stringify(mathOverlap));
  await snap("map-maths.png");

  // ── A Map past what a Canvas page is set up at ──
  const big = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    let t = "";
    for (let a = 1; a <= 6; a += 1) {
      t += "\\n# Part " + a + "\\n\\n";
      for (let b = 1; b <= 5; b += 1) {
        t += "## Topic " + a + "." + b + "\\n\\n";
        for (let c = 1; c <= 6; c += 1) t += "- **What it is:** a fairly long item number " + c + " with words enough to wrap\\n";
        t += "\\n";
      }
    }
    api.state.notes = t;
    api.setViewMode("map");
    await settle(1200);
    const before = api.documentBlocks().length;
    document.querySelector('#notesMapStage [data-map-action="to-canvas"]').click();
    for (let i = 0; i < 120 && api.documentBlocks().length === before; i += 1) await settle(100);
    await settle(800);
    const blocks = api.documentBlocks().filter((b) => String(b.from || "").startsWith("map:"));
    const pages = new Map();
    blocks.forEach((b) => pages.set(b.page, (pages.get(b.page) || 0) + 1));
    const page = Math.max(...pages.keys());
    // The hub, a dot with no words when the Notes open with a heading, is no Block.
    const drawn = document.querySelectorAll("#notesMapStage .map-node:not(.is-hub-dot)").length;
    // The page grows once the hand is off it (scheduleCanvasExtentFit), a
    // moment after the Blocks land.
    for (let i = 0; i < 80 && !api.state.meta.notebook?.pageBoxes?.[String(page)]; i += 1) await settle(100);
    const box = api.state.meta.notebook?.pageBoxes?.[String(page)] || null;
    return { onPage: pages.get(page) || 0, drawn, page, fit: api.notebookPageSetup(page)?.fit, box, mapShown: !document.getElementById("notesMapStage").hidden };
  }`);
  const grownTo = big.box ? Math.max(Math.abs(big.box[2] - big.box[0]), Math.abs(big.box[3] - big.box[1])) : 0;
  check("a Map bigger than a page is set up at goes on a page that grows to hold it", big.onPage === big.drawn && big.fit === "grow" && grownTo > 3370, JSON.stringify({ ...big, grownTo }));

  // ── Read (👁) and arrange (✎), on the top bar's pill ──
  await page.evaluate(`async (t) => {
    const { api, settle } = window.__recall;
    api.closeSplitPart?.();
    api.state.notes = t;
    api.setViewMode("map");
    await settle(1400);
    document.querySelector('#notesMapStage [data-map-action="fit"]').click();
    await settle(200);
  }`, RICH_NOTES);
  const pillOf = () => page.evaluate(`() => {
    const p = document.getElementById("editNotesBtn");
    return { editing: p.classList.contains("is-editing"), label: p.getAttribute("aria-label"), title: p.title, map: "mapPill" in p.dataset, notesEditor: !document.getElementById("notesEdit").hidden, reading: document.getElementById("notesMapStage").classList.contains("is-reading") };
  }`);
  const arrangeFirst = await pillOf();
  check("with the Map in focus the ✎ | 👁 pill is the Map's: ✎, arranging, on a mouse", arrangeFirst.map && arrangeFirst.editing && arrangeFirst.label === "Arranging the Map" && !arrangeFirst.reading, JSON.stringify(arrangeFirst));
  await pressAt("#editNotesBtn");
  await settle(300);
  const reading = await pillOf();
  const stored = await page.evaluate(`() => JSON.parse(localStorage.getItem("recall:notes-map-v1") || "{}").read`);
  check("pressing it reads the Map (👁), kept on this device — and leaves the Notes' editor as it was", !reading.editing && reading.label === "Reading the Map" && reading.reading && reading.notesEditor === arrangeFirst.notesEditor && stored === true, JSON.stringify({ ...reading, stored, was: arrangeFirst.notesEditor }));
  const noHandles = await page.evaluate(`() => [...document.querySelectorAll("#notesMapStage .map-node-link")].every((h) => getComputedStyle(h).display === "none")`);
  check("...with no link handles on the boxes", noHandles);
  // A real drag on a box: it pans the Map and moves no box.
  const forcesAt = await boxAt("Forces");
  const beforeDrag = await page.evaluate(`() => ({ off: JSON.stringify(window.__recall.api.state.meta.notesMap?.off || {}), transform: document.querySelector("#notesMapStage .map-world").style.transform })`);
  await mouse("mouseMoved", forcesAt.x, forcesAt.y);
  await mouse("mousePressed", forcesAt.x, forcesAt.y, 1);
  for (let i = 1; i <= 6; i += 1) await mouse("mouseMoved", forcesAt.x + i * 12, forcesAt.y + i * 8, 1);
  await mouse("mouseReleased", forcesAt.x + 72, forcesAt.y + 48, 0);
  await settle(300);
  const afterDrag = await page.evaluate(`() => ({ off: JSON.stringify(window.__recall.api.state.meta.notesMap?.off || {}), transform: document.querySelector("#notesMapStage .map-world").style.transform })`);
  check("reading, a drag on a box pans the Map and moves no box", afterDrag.off === beforeDrag.off && afterDrag.transform !== beforeDrag.transform, JSON.stringify({ beforeDrag, afterDrag }));
  // A press on a link's label: nothing to delete or relabel.
  await pressAt("#notesMapStage .map-edges-over .map-edge-label");
  await settle(250);
  const edgeMenu = await page.evaluate(`() => { const p = document.querySelector("#notesMapStage .map-popover"); return !p.hidden && /Delete link/.test(p.textContent); }`);
  check("...and a press on a link offers no Delete or Label", !edgeMenu);
  // A tap on a box, the Map alone: it stays on the Map and offers the Notes.
  await settle(500);
  const gravity = await boxAt("Gravity");
  await mouse("mouseMoved", gravity.x, gravity.y);
  await mouse("mousePressed", gravity.x, gravity.y, 1);
  await mouse("mouseReleased", gravity.x, gravity.y, 0);
  await settle(300);
  const tapped = await page.evaluate(`() => {
    const p = document.querySelector("#notesMapStage .map-popover");
    return { focus: window.__recall.api.state.viewMode, menu: !p.hidden ? [...p.querySelectorAll(".md-menu-item")].map((b) => b.textContent.trim()) : null };
  }`);
  check("...a tap on a box with the Map alone stays on the Map, and offers the Notes", tapped.focus === "map" && tapped.menu?.includes("Show in the Notes"), JSON.stringify(tapped));
  await snap("map-read-tap.png");
  const shownAt = await page.evaluate(`() => { const b = [...document.querySelectorAll("#notesMapStage .map-popover .md-menu-item")].find((n) => n.textContent.trim() === "Show in the Notes"); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }`);
  await mouse("mouseMoved", shownAt.x, shownAt.y);
  await mouse("mousePressed", shownAt.x, shownAt.y, 1);
  await mouse("mouseReleased", shownAt.x, shownAt.y, 0);
  await settle(1200);
  const inNotes = await page.evaluate(`() => ({ notes: window.__recall.api.state.viewMode === "notes" || window.__recall.api.state.splitPart === "notes" })`);
  check("...and Show in the Notes brings them up", inNotes.notes, JSON.stringify(inNotes));
  // The focus on the Notes: the pill is the Notes' own again.
  await page.evaluate(`async () => { const { api, settle } = window.__recall; api.closeSplitPart?.(); api.setViewMode("notes"); await settle(500); }`);
  const notesPill = await pillOf();
  check("with the focus on the Notes the pill is the Notes' own again", !notesPill.map && notesPill.label === "Edit notes" && notesPill.editing === notesPill.notesEditor && notesPill.title === (notesPill.notesEditor ? "Back to preview" : "Edit notes"), JSON.stringify(notesPill));
  // Back to arranging, for whatever runs after.
  await page.evaluate(`async () => { const { api, settle } = window.__recall; api.setViewMode("map"); await settle(800); }`);
  await pressAt("#editNotesBtn");
  await settle(300);
  const arranged = await pillOf();
  check("pressed again on the Map, it arranges (✎)", arranged.editing && !arranged.reading && arranged.notesEditor === notesPill.notesEditor, JSON.stringify(arranged));

  // ── The row of tools: one line, the rest in ⋯ when narrow ──
  const headOf = () => page.evaluate(`() => {
    const head = document.querySelector("#notesMapStage .map-head");
    const more = head.querySelector('[data-map-action="more"]');
    const toCanvas = head.querySelector('[data-map-action="to-canvas"]');
    const mr = more.getBoundingClientRect();
    const hr = head.getBoundingClientRect();
    const fold = head.querySelector('[data-map-action="fold-all"]').getBoundingClientRect();
    // Fold all is the last to go into ⋯, and only when there is no room for it: with a
    // wider letter than Inter's (the CI runner's, and some phones') there is not.
    const tiny = head.classList.contains("is-tiny");
    head.classList.remove("is-tiny");
    const noRoom = head.scrollWidth > head.clientWidth + 1;
    head.classList.toggle("is-tiny", tiny);
    return { moreIn: mr.width > 0 && mr.right <= hr.right + 1 && mr.left >= hr.left, foldIn: fold.right <= hr.right && fold.width > 0, foldAway: tiny && noRoom, h: Math.round(head.getBoundingClientRect().height), compact: head.classList.contains("is-compact"), tight: head.classList.contains("is-tight"), more: getComputedStyle(more).display !== "none", toCanvas: getComputedStyle(toCanvas).display !== "none", wraps: head.scrollWidth > head.clientWidth + 1 };
  }`);
  const wide = await headOf();
  check("a wide Map has every tool on its one row, and no ⋯", !wide.compact && !wide.tight && !wide.more && wide.toCanvas && wide.h < 50, JSON.stringify(wide));
  await page.call("Emulation.setDeviceMetricsOverride", { width: 412, height: 900, deviceScaleFactor: 1, mobile: true });
  await settle(900);
  const narrow = await headOf();
  check("on a phone the tools are one row — Leaves to Fold all and ⋯ in sight, the rest folded into ⋯", narrow.compact && narrow.more && narrow.moreIn && (narrow.foldIn || narrow.foldAway) && !narrow.toCanvas && narrow.h < 50, JSON.stringify(narrow));
  await snap("map-phone-row.png");
  await pressAt('#notesMapStage .map-head [data-map-action="more"]');
  await settle(250);
  const moreMenu = await page.evaluate(`() => { const p = document.querySelector("#notesMapStage .map-popover"); return p.hidden ? null : { items: [...p.querySelectorAll(".md-menu-item")].map((b) => b.textContent.trim()), caption: p.querySelector(".map-popover-title")?.textContent || "" }; }`);
  check("...and ⋯ holds them, under the Map's counts", moreMenu && moreMenu.items.includes("To the Canvas") && moreMenu.items.includes("Reset layout") && moreMenu.items.includes("Fit") && moreMenu.items.includes("Fold all") === !narrow.foldIn && /headings/.test(moreMenu.caption), JSON.stringify(moreMenu));
  await snap("map-phone-more.png");
  await page.call("Emulation.setDeviceMetricsOverride", { width: 1500, height: 950, deviceScaleFactor: 1, mobile: false });
  await settle(600);


  // ── Every box goes to its place in the Notes, lit and not selected ──
  // Headings always did; a bullet, a word set apart in one, a coloured or
  // underlined word, a numbered, ticked or quoted bullet went nowhere, because
  // the Notes were searched for "- Gravity…" or a half-stripped tag.
  const jumpCase = `async ({ key, scrollTo }) => {
    const { api, settle } = window.__recall;
    const view = document.getElementById("notesView");
    view.querySelectorAll(".map-jump-target, .notes-heading-flash").forEach((n) => n.classList.remove("map-jump-target", "notes-heading-flash"));
    view.scrollTop = scrollTo === "end" ? view.scrollHeight : 0;
    await settle(120);
    await api.notesMapForCheck.mapRevealInNotes(key);
    await settle(1100);
    const model = api.notesMapModel(api.state.notes, { title: api.state.deckTitle });
    const node = model.byKey.get(key);
    let up = node && model.byKey.get(node.parent);
    while (up && up.kind !== "heading" && up.parent) up = model.byKey.get(up.parent);
    const lit = view.querySelector(".map-jump-target") || view.querySelector(".notes-heading-flash");
    const norm = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const vr = view.getBoundingClientRect();
    const r = lit?.getBoundingClientRect();
    const heads = [...view.querySelectorAll("h1, h2, h3")];
    const under = lit ? heads.filter((h) => h === lit || (h.compareDocumentPosition(lit) & Node.DOCUMENT_POSITION_FOLLOWING)).pop() : null;
    const sel = window.getSelection();
    return {
      key, kind: node?.kind, plain: node?.plain,
      tag: lit?.tagName || "",
      html: lit ? lit.outerHTML.slice(0, 160) : "",
      // Up to its first maths: KaTeX draws "F = ma" as other words.
      words: Boolean(lit && norm(lit.textContent).includes(norm(String(node?.plain || "").split(/[=$]/)[0]))),
      inView: Boolean(r && r.height && r.top >= vr.top - 2 && r.top <= vr.bottom - Math.min(r.height, 20)),
      section: node?.kind === "heading" ? true : norm(under?.textContent) === norm(up?.plain),
      selected: Boolean(sel && sel.rangeCount && !sel.isCollapsed),
      strip: !document.getElementById("selectionFloat").hidden
    };
  }`;
  const jumpKeys = await page.evaluate(`async (t) => {
    const { api, settle } = window.__recall;
    api.closeSplitPart?.();
    api.setViewMode("notes");
    await settle(300);
    api.commitNotesEditIfActive();
    api.state.notes = t;
    await api.renderNotesView();
    await settle(600);
    api.openSplitPart("map");
    await settle(1200);
    const model = api.notesMapModel(api.state.notes, { title: api.state.deckTitle });
    return model.nodes.filter((n) => n.kind !== "root" && !(n.key.startsWith("background/") )).map((n) => n.key);
  }`, JUMP_NOTES);
  const jumpKinds = new Set();
  const jumpMisses = [];
  for (const [i, key] of jumpKeys.entries()) {
    const got = await page.evaluate(jumpCase, { key, scrollTo: i % 2 ? "end" : "top" });
    jumpKinds.add(got.kind);
    const shape = got.kind === "item" ? got.tag === "LI"
      : got.kind === "term" || got.kind === "mark" ? ["STRONG", "B", "EM", "U", "MARK", "SPAN", "A"].includes(got.tag)
        : true;
    if (!(got.words && got.inView && got.section && shape && !got.selected && !got.strip)) jumpMisses.push(got);
  }
  check("every box — headings, bullets, words set apart — takes the Notes to it and lights it", jumpKeys.length >= 20 && ["heading", "item", "term", "mark"].every((k) => jumpKinds.has(k)) && jumpMisses.length === 0, JSON.stringify({ boxes: jumpKeys.length, misses: jumpMisses }));
  // A real press on a bullet's box and on a coloured word's — the long
  // Background folded away, so Fit shows them at a size that can be pressed.
  await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.state.meta.notesMap = { ...(api.state.meta.notesMap || {}), fold: ["background"] };
    api.notesMapForCheck.mapPaintMap({ refit: true });
    await settle(300);
  }`);
  for (const words of ["Gravity", "motion into heat"]) {
    await page.evaluate(`() => { document.getElementById("notesView").scrollTop = 0; document.querySelectorAll(".map-jump-target").forEach((n) => n.classList.remove("map-jump-target")); document.querySelector('#notesMapStage [data-map-action="fit"]').click(); }`);
    await settle(200);
    const box = await boxAt(words);
    const hit = box && await page.evaluate(`(p) => { const n = document.elementFromPoint(p.x, p.y); return (n?.closest(".map-node")?.dataset.key || n?.className || "") + " | reading:" + document.getElementById("notesMapStage").classList.contains("is-reading") + " split:" + window.__recall.api.state.splitPart + " focus:" + window.__recall.api.state.viewMode; }`, box);
    if (!box) { check(`a press on the ${words} box lights it in the Notes`, false, "no box"); continue; }
    await mouse("mouseMoved", box.x, box.y);
    await mouse("mousePressed", box.x, box.y, 1);
    await mouse("mouseReleased", box.x, box.y, 0);
    await settle(400);
    if (words === "motion into heat") await snap("map-jump-word.png");
    await settle(700);
    const pressed = await page.evaluate(`() => { const lit = document.querySelector("#notesView .map-jump-target"); const sel = window.getSelection(); return { lit: lit?.textContent.trim().slice(0, 60) || "", tag: lit?.tagName || "", selected: Boolean(sel && sel.rangeCount && !sel.isCollapsed), picked: document.querySelector("#notesMapStage .map-node.is-picked")?.dataset.key || "", menu: document.querySelector("#notesMapStage .map-popover")?.hidden === false }; }`);
    check(`a press on the "${words}" box lights its place in the Notes, selecting nothing`, pressed.lit.toLowerCase().includes(words.toLowerCase()) && !pressed.selected, JSON.stringify({ ...pressed, hit }));
  }
  // Writing in the Notes: the caret goes to the word, and only the word is lit.
  const inEditor = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.enterNotesEditing();
    await settle(500);
    const model = api.notesMapModel(api.state.notes, { title: api.state.deckTitle });
    const node = model.nodes.find((n) => n.plain === "Inertia");
    await api.notesMapForCheck.mapRevealInNotes(node.key);
    await settle(150);
    const edit = document.getElementById("notesEdit");
    const band = document.querySelector(".map-jump-flash")?.getBoundingClientRect();
    const lineStart = api.state.notes.lastIndexOf("\\n", node.start) + 1;
    const lineEnd = api.state.notes.indexOf("\\n", node.start);
    const line = api.liveSelectionRect?.(lineStart, lineEnd);
    const out = { caret: edit.selectionStart, at: node.start, collapsed: edit.selectionStart === edit.selectionEnd, live: api.isLiveNotesEditing?.(), band: band ? Math.round(band.width) : null, lineW: line ? Math.round(line.width) : null, strip: !document.getElementById("selectionFloat").hidden };
    api.commitNotesEditIfActive();
    await settle(400);
    return out;
  }`);
  check("writing in the Notes, a word's box puts the caret at it and lights the word, selecting nothing", inEditor.caret === inEditor.at && inEditor.collapsed && !inEditor.strip && (!inEditor.live || (inEditor.band != null && inEditor.lineW != null && inEditor.band < inEditor.lineW * 0.6)), JSON.stringify(inEditor));
  // A phone, the Map alone, the Notes not drawn yet: the first press lands.
  await page.call("Emulation.setDeviceMetricsOverride", { width: 412, height: 900, deviceScaleFactor: 1, mobile: true });
  const firstPress = await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.closeSplitPart?.();
    api.setViewMode("map");
    await settle(900);
    const model = api.notesMapModel(api.state.notes, { title: api.state.deckTitle });
    const node = model.nodes.find((n) => n.plain === "Deep bullet");
    document.getElementById("notesView").scrollTop = 0;
    await api.notesMapForCheck.mapRevealInNotes(node.key);
    await settle(1300);
    const view = document.getElementById("notesView");
    const lit = view.querySelector(".map-jump-target");
    const vr = view.getBoundingClientRect();
    const r = lit?.getBoundingClientRect();
    return { focus: api.state.viewMode, lit: lit?.textContent.trim().slice(0, 40) || "", inView: Boolean(r && r.top >= vr.top - 2 && r.bottom <= vr.bottom + 2) };
  }`);
  await snap("map-jump-phone.png");
  check("on a phone, from the Map alone, the first press lands on a bullet at the far end of a long note", firstPress.focus === "notes" && /Deep bullet/.test(firstPress.lit) && firstPress.inView, JSON.stringify(firstPress));
  await page.call("Emulation.setDeviceMetricsOverride", { width: 1500, height: 950, deviceScaleFactor: 1, mobile: false });
  await settle(600);

  const errs = await page.evaluate(`() => window.__errs`);
  check("no errors on the page", !errs.length, JSON.stringify(errs.slice(0, 4)));
} catch (error) {
  check("the check ran to the end", false, String(error?.stack || error));
} finally {
  clearTimeout(watchdog);
  try { client.close(); } catch (_) { /* already gone */ }
  try { launched.proc.kill("SIGKILL"); } catch (_) { /* already gone */ }
  try { server.proc.kill("SIGKILL"); } catch (_) { /* already gone */ }
}

console.log(`CHECK: ${ran} checks · ${failures} failed`);
process.exit(failures ? 1 : 0);
