// One colour for every heading: ◐ Cards / Notes / Canvas → Headings → Colour
// (src/ui/style-schema.js headingInkChoices, applyStyleSettings in
// src/ui/style-settings.js, styles/b6-heading-ink.css).
//
//   node tools/heading-ink-check.mjs
//   SHOT=/some/dir node tools/heading-ink-check.mjs   # also saves screenshots
//
// The ladder this replaced coloured H1 accent, H2 text, H3 accent… so a note
// with an H2 beside an H3 read as two styles. Checked here on computed colours:
// every level the same by default — words, underline and fold arrow — each
// fixed colour reaching all six, "By level" bringing the ladder back, and each
// surface (Notes, Live editing, Cards, a PDF's Blocks, a Canvas's Blocks)
// following its own setting. Plus the v7 upgrade of a stored Canvas "ladder".

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findChrome, launch } from "./browser.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHROME = findChrome();
const SHOT = process.env.SHOT || "";

if (!CHROME) {
  console.error("heading-ink-check: no Chrome. Set CHROME_PATH — see tools/cdp.mjs.");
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

const API_SRC = `async () => {
  const mods = await Promise.all([
    import("/src/notes/notes-view.js?v=__BUILD__"),
    import("/src/render/block-cache.js?v=__BUILD__"),
    import("/src/ui/view-mode.js?v=__BUILD__"),
    import("/src/ui/boot-screens.js?v=__BUILD__"),
    import("/src/cloud/supabase-client.js?v=__BUILD__"),
    import("/src/cards/new-deck.js?v=__BUILD__"),
    import("/src/boot.js?v=__BUILD__"),
    import("/src/ui/style-settings.js?v=__BUILD__"),
    import("/src/ui/theme.js?v=__BUILD__"),
    import("/src/core/state.js?v=__BUILD__")
  ]);
  const api = {};
  for (const m of mods) for (const k of Object.keys(m)) if (!(k in api)) api[k] = m[k];
  return api;
}`;

// The user's case first — an H2, an H2 and an H3 under it — then every level.
const NOTE = [
  "## Newton–Euler equations",
  "",
  "1. **Horizontal translation**: the total horizontal force equals mass times acceleration.",
  "",
  "## The inputs",
  "",
  "- Our goal is to move the body to a desired position and keep it there.",
  "",
  "### Why the control is affine",
  "",
  "The accelerations depend linearly on the force inputs, plus a constant gravity term.",
  "",
  "# Level one",
  "",
  "Words.",
  "",
  "#### Level four",
  "",
  "Words.",
  "",
  "##### Level five",
  "",
  "Words.",
  "",
  "###### Level six",
  "",
  "Words."
].join("\\n");

const SETUP = `async (api) => {
  const settle = (ms) => new Promise((r) => setTimeout(r, ms));
  const view = document.getElementById("notesView");
  api.setSupabaseClient({
    auth: {
      getSession: async () => ({ data: { session: { user: { id: "u1", email: "you@example.com" }, access_token: "t" } }, error: null }),
      getUser: async () => ({ data: { user: { id: "u1", email: "you@example.com" } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => ({ error: null })
    },
    from: () => { throw new Error("heading-ink-check does not touch the network"); },
    storage: { from: () => ({ list: async () => ({ data: [], error: null }) }) }
  });
  api.setSignedIn(true);
  api.showAuthenticatedUI();
  api.initAppForUser();
  await settle(600);
  api.createNewDeck({ title: "Heading colour fixture", notesMode: true });
  await settle(400);
  api.setViewMode("notes");
  await settle(400);
  api.commitNotesEditIfActive();
  await settle(400);
  api.setTheme("dark-navy");
  api.state.notes = "${NOTE}";
  await api.renderNotesView();
  await settle(700);
  return { ok: view.querySelectorAll("h1, h2, h3, h4, h5, h6").length === 7 || view.innerHTML.slice(0, 300) };
}`;

// Everything read off the page for one set of choices. Stand-ins for the
// surfaces a fixture would take a whole PDF to open: a card's markdown on the
// page body, Live editing's lines inside the Notes stage, and a Block's body
// inside a document stage of each kind — the rules key off those containers.
const READ = `async (api, choices) => {
  const settle = (ms) => new Promise((r) => setTimeout(r, ms));
  if (choices) {
    api.applyStyleSettings({ ...api.state.styleSettings, ...choices });
    await settle(300);
  }
  const view = document.getElementById("notesView");
  const stage = document.getElementById("notesStage");
  const levels = ["h1", "h2", "h3", "h4", "h5", "h6"];
  const ink = (node) => getComputedStyle(node).color;
  const line = (node) => getComputedStyle(node, "::after").borderTopColor;
  const host = (cls, attrs, inner) => {
    const n = document.createElement("div");
    n.className = cls;
    Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v));
    n.innerHTML = inner;
    return n;
  };
  const sixMd = levels.map((h) => "<" + h + ">" + h + "</" + h + ">").join("") + "<p>words</p>";
  const card = host("rendered", {}, sixMd);
  document.body.appendChild(card);
  const live = host("notes-live", {}, levels.map((_, i) => '<div class="cm-live-h' + (i + 1) + '">x</div>').join("") + '<div class="cm-line">words</div>');
  stage.appendChild(live);
  const pdf = host("document-stage", { "data-doc-slot": "doc" }, '<div class="pdf-block-body rendered">' + sixMd + "</div>");
  const canvas = host("document-stage", { "data-doc-slot": "notebook" }, '<div class="pdf-block-body rendered">' + sixMd + "</div>");
  document.body.append(pdf, canvas);
  const read = (root) => levels.map((h) => root.querySelector(h)).filter(Boolean).map(ink);
  const out = {
    attrs: { ...document.documentElement.dataset },
    notes: [...view.querySelectorAll("h1, h2, h3, h4, h5, h6")].map((h) => ({
      tag: h.tagName, text: h.textContent.replace(/^[^A-Za-z]+/, "").slice(0, 24), ink: ink(h), line: line(h),
      arrow: h.querySelector(".notes-fold-twisty") ? ink(h.querySelector(".notes-fold-twisty")) : null
    })),
    notesWords: ink(view.querySelector("p")),
    accent: getComputedStyle(view).getPropertyValue("--accent-strong").trim(),
    paper: getComputedStyle(view).getPropertyValue("--card").trim(),
    live: levels.map((_, i) => ink(live.querySelector(".cm-live-h" + (i + 1)))),
    liveLine: getComputedStyle(live.querySelector(".cm-live-h1")).backgroundImage,
    card: read(card), cardLines: levels.map((h) => line(card.querySelector(h))), cardWords: ink(card.querySelector("p")),
    pdf: read(pdf), canvas: read(canvas)
  };
  card.remove(); live.remove(); pdf.remove(); canvas.remove();
  return out;
}`;

// The colour a canvas paints for a CSS colour string, as [r, g, b].
const RGB = `(c) => { const k = document.createElement("canvas").getContext("2d"); k.fillStyle = c; k.fillRect(0, 0, 1, 1); return [...k.getImageData(0, 0, 1, 1).data].slice(0, 3); }`;

async function run(base, errors) {
  const browser = await launch({
    headless: "new", executablePath: CHROME,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--window-size=1100,1000"]
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1100, height: 1000, deviceScaleFactor: SHOT ? 2 : 1 });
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
    await page.waitForFunction(() => !document.documentElement.classList.contains("app-booting"), { timeout: 30000 });
    await new Promise((r) => setTimeout(r, 2500));
    const probe = (src, arg) => page.evaluate(async (probeSrc, apiSrc, a) => {
      const api = await (0, eval)(apiSrc)();
      return await (0, eval)("(" + probeSrc + ")")(api, a);
    }, src, API_SRC, arg);
    const rgb = (c) => page.evaluate((src, colour) => (0, eval)("(" + src + ")")(colour), RGB, c);

    const setup = await probe(SETUP);
    if (setup.ok !== true) return { setup };
    const shot = async (name) => {
      if (!SHOT) return;
      mkdirSync(SHOT, { recursive: true });
      await page.screenshot({ path: path.join(SHOT, name), clip: { x: 0, y: 0, width: 1100, height: 620 } });
    };

    const out = { setup };
    out.byDefault = await probe(READ, null);
    out.accentRgb = await rgb(out.byDefault.accent);
    await shot("headings-1-one-colour.png");
    out.blue = await probe(READ, { notesHeadingColor: "blue" });
    out.blueRgb = await rgb(out.blue.notes[0].ink);
    out.paperRgb = await rgb(out.blue.paper);
    await shot("headings-2-blue.png");
    out.text = await probe(READ, { notesHeadingColor: "text", headingColor: "ladder" });
    out.ladder = await probe(READ, { notesHeadingColor: "ladder", headingColor: "accent" });
    await shot("headings-0-by-level-old-look.png");
    out.canvasOwn = await probe(READ, { notesHeadingColor: "green", canvasHeadingColor: "red" });
    out.canvasLadder = await probe(READ, { notesHeadingColor: "accent", canvasHeadingColor: "ladder" });
    out.light = await (async () => {
      await page.evaluate(async (apiSrc) => { const api = await (0, eval)(apiSrc)(); api.setTheme("light-snow"); }, API_SRC);
      await new Promise((r) => setTimeout(r, 400));
      return probe(READ, { notesHeadingColor: "amber", canvasHeadingColor: "inherit" });
    })();
    await shot("headings-3-amber-light.png");
    // Every choice, on a light and a dark theme: the first heading's colour
    // against the page, which must reach 3:1 — WCAG's AA for bold heading text.
    out.contrast = [];
    for (const theme of ["light-snow", "dark-navy"]) {
      await page.evaluate(async (apiSrc, th) => { const api = await (0, eval)(apiSrc)(); api.setTheme(th); }, API_SRC, theme);
      await new Promise((r) => setTimeout(r, 300));
      for (const choice of ["accent", "text", "blue", "teal", "green", "amber", "orange", "red", "pink", "purple"]) {
        const read = await probe(READ, { notesHeadingColor: choice });
        out.contrast.push({ theme, choice, ink: await rgb(read.notes[0].ink), paper: await rgb(read.paper) });
      }
    }
    out.upgrade = await page.evaluate(async (apiSrc) => {
      const api = await (0, eval)(apiSrc)();
      const p = (stored) => api.normalizeStyleProfiles({ version: 6, desktop: stored, mobile: stored }).desktop;
      return {
        ladder: p({ canvasHeadingColor: "ladder" }).canvasHeadingColor,
        accent: p({ canvasHeadingColor: "accent" }).canvasHeadingColor,
        fresh: p({}).notesHeadingColor,
        v7Ladder: api.normalizeStyleProfiles({ version: 7, desktop: { canvasHeadingColor: "ladder", notesHeadingColor: "ladder" } }).desktop
      };
    }, API_SRC);
    return out;
  } finally {
    await browser.close();
  }
}

const results = [];
const check = (name, ok, detail) => results.push({ name, ok: Boolean(ok), detail: ok ? "" : detail });
const same = (list) => new Set(list).size === 1;

// Relative luminance and contrast, for "readable on the page".
const lum = ([r, g, b]) => {
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const parse = (c) => (c.match(/[\d.]+/g) || []).slice(0, 3).map(Number);

const server = await serveOn(ROOT);
const errors = [];
try {
  const out = await run(server.base, errors);
  if (out.setup.ok !== true) {
    check("setup", false, JSON.stringify(out.setup));
  } else {
    const d = out.byDefault;
    const inks = d.notes.map((h) => h.ink);
    check("by default every heading in Notes is one colour — H2 beside H3 included",
      d.notes.length === 7 && same(inks), JSON.stringify(d.notes.map((h) => [h.tag, h.ink])));
    check("...the theme's accent", JSON.stringify(parse(inks[0])) === JSON.stringify(out.accentRgb), `${inks[0]} vs accent ${d.accent}`);
    check("...and each heading's underline is drawn in that same colour",
      d.notes.every((h) => h.line === h.ink), JSON.stringify(d.notes.map((h) => [h.tag, h.line])));
    const arrows = d.notes.filter((h) => h.arrow);
    check("...and so is each fold arrow", arrows.length >= 6 && arrows.every((h) => h.arrow === h.ink), JSON.stringify(arrows.map((h) => [h.tag, h.arrow])));
    check("...in Live editing too", same([...d.live, inks[0]]) && /linear-gradient/.test(d.liveLine), JSON.stringify({ live: d.live, line: d.liveLine }));
    check("...on cards, and on a PDF's and a Canvas's Blocks",
      same([...d.card, ...d.pdf, ...d.canvas]) && d.card.length === 6 && d.cardLines.every((c) => c === d.card[0]),
      JSON.stringify({ card: d.card, lines: d.cardLines, pdf: d.pdf, canvas: d.canvas }));

    const b = out.blue;
    const [r, , bl] = out.blueRgb;
    check("Blue: all six levels, Live editing and a PDF's Blocks turn blue",
      same([...b.notes.map((h) => h.ink), ...b.live, ...b.pdf]) && bl > r + 40, JSON.stringify({ notes: b.notes.map((h) => h.ink), live: b.live, pdf: b.pdf }));
    check("...a Canvas follows the Notes (Same as Notes)", same([...b.canvas, b.notes[0].ink]), JSON.stringify(b.canvas));
    check("...and the cards keep their own colour", same(b.card) && b.card[0] !== b.notes[0].ink, JSON.stringify(b.card));
    check("...and is readable on the dark page (≥ 4.5:1 against the words' background)", (() => {
      const l1 = lum(out.blueRgb); const l2 = lum(out.paperRgb);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05) >= 4.5;
    })(), JSON.stringify({ blue: out.blueRgb, paper: out.paperRgb }));

    const t = out.text;
    check("Same as the words: every heading is the paragraphs' colour", same([...t.notes.map((h) => h.ink), t.notesWords]), JSON.stringify({ h: t.notes.map((h) => h.ink), p: t.notesWords }));
    check("By level brings the old ladder back on cards: H1 and H2 differ", t.card[0] !== t.card[1], JSON.stringify(t.card));

    const l = out.ladder;
    const tag = (x) => l.notes.find((h) => h.tag === x).ink;
    check("By level brings the old ladder back in Notes: H2 and H3 differ, H1 and H3 match",
      tag("H2") !== tag("H3") && tag("H1") === tag("H3") && !l.attrs.notesHeadingInk, JSON.stringify(l.notes.map((h) => [h.tag, h.ink])));
    check("...with Live editing's lines too", l.live[0] !== l.live[1], JSON.stringify(l.live));
    check("...while the cards stay one colour", same(l.card), JSON.stringify(l.card));

    const c = out.canvasOwn;
    check("◐ Canvas → Colour set on its own wins over the Notes' on a Canvas, and only there",
      same(c.canvas) && c.canvas[0] !== c.notes[0].ink && same([...c.pdf, c.notes[0].ink]), JSON.stringify({ canvas: c.canvas, notes: c.notes[0].ink, pdf: c.pdf }));
    check("...and By level on a Canvas is the ladder there alone", out.canvasLadder.canvas[0] !== out.canvasLadder.canvas[1] && same(out.canvasLadder.pdf),
      JSON.stringify(out.canvasLadder.canvas));

    const lt = out.light;
    check("on a light theme a fixed colour is still one colour, deepened to read on white",
      same(lt.notes.map((h) => h.ink)) && lum(parse(lt.notes[0].ink)) < 0.3, JSON.stringify(lt.notes[0].ink));

    const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const faint = out.contrast.map((c) => ({ ...c, ratio: +ratio(c.ink, c.paper).toFixed(2) })).filter((c) => c.ratio < 3);
    check("every colour reads on a light and a dark theme (≥ 3:1, AA for bold headings)", out.contrast.length === 20 && faint.length === 0,
      JSON.stringify(faint.map((c) => [c.theme, c.choice, c.ratio])));

    const u = out.upgrade;
    check("upgrade: a stored Canvas 'ladder' (its old default) becomes Same as Notes; a chosen colour stays",
      u.ladder === "inherit" && u.accent === "accent", JSON.stringify(u));
    check("...a profile that never chose a Notes colour starts at the theme accent", u.fresh === "accent", JSON.stringify(u));
    check("...and a v7 'ladder' somebody picked is kept", u.v7Ladder.canvasHeadingColor === "ladder" && u.v7Ladder.notesHeadingColor === "ladder", JSON.stringify(u.v7Ladder));
  }
} catch (e) {
  check("the check itself", false, e.stack || String(e));
} finally {
  server.proc.kill();
}

const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`  ${r.ok ? "ok  " : "FAIL"}  ${r.name}${r.ok ? "" : "\n        " + r.detail}`);
if (errors.length) console.log(`  page errors: ${errors.slice(0, 3).join(" | ")}`);
console.log(`\nCHECK: ${results.length} checks · ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
