// Does the teleprompter do what it says, in a real browser?
//
//   node tools/teleprompter-check.mjs            run the cases
//   node tools/teleprompter-check.mjs --shot     also save teleprompter.png
//
// The teleprompter (src/notes/teleprompter.js) scrolls a note by itself under a
// reading band, at a speed in words a minute. The promise it makes is in the
// order of these cases: it starts from the ⋯ menu and says so; the text moves,
// at about the speed it says, and faster when asked; a press on the text stops
// it in the same tick, because touch-selection cancels a long-press whose text
// moves under the finger; paused, the note is the note — same type, no band,
// selectable — and the bar gets out of the way of a selection; ▶ carries on
// from wherever the text is NOW; it can carry on by itself, but never over a
// selection; Escape gives back the Notes text exactly as it was; paged mode is
// suspended while it runs and returned after; the end of the note is said, not
// silently sat at; another tab pauses it and the raw editor ends it; a press
// on Home saves the place it had reached; and on a phone the bar fits and no
// notification covers it or the selection pill; and by hand on a phone, taps
// in quick succession keep the session and a resize under a finger moves
// nothing. Then: the text moves evenly — a whole pixel at a time on a desktop,
// a device pixel at a time on a phone — with nothing written to the note's
// style and no long task; paused, the note carries no transform; By hand
// keeps the band and moves nothing; and the time left is what the run then
// takes, on a note of lists, tables and code. Last: the words a minute set are
// the words a minute read in prose — counted block by block as they cross the
// band — on a phone, a tablet and a desktop alike; the same words a minute is
// the same speed wherever the reader starts, in proportion to the words a
// minute set; nothing shakes — the speed holds
// steady through headings, lists and long frames, a long frame is never a
// jump, and on a screen whose scrollTop holds device pixels (every real phone)
// the text is written there a device pixel at a time with no transform; a
// phone whose frames come late moves the text, second by second on the screen,
// at the speed set, and one whose frames stall still reads at it; and a note
// of unlike chapters goes at one speed from each of them and after every pause.
//
// Same harness as notes-menu-check: the app's own modules imported into the
// page, a fake Supabase client, one fixture file created and opened in Notes.

import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findChrome, launchChrome, connect, openPage, emulatePhone } from "./cdp.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const SHOT = (args.find((a) => a.startsWith("--shot=")) || "").slice(7)
  || (args.includes("--shot") ? "teleprompter.png" : "");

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
    "/src/notes/teleprompter.js?v=__BUILD__",
    "/src/notes/paged-view.js?v=__BUILD__",
    "/src/core/gesture.js?v=__BUILD__",
    "/src/notes/touch-selection.js?v=__BUILD__",
    "/src/ui/view-mode.js?v=__BUILD__",
    "/src/ui/chrome.js?v=__BUILD__",
    "/src/ui/boot-screens.js?v=__BUILD__",
    "/src/cloud/supabase-client.js?v=__BUILD__",
    "/src/cards/new-deck.js?v=__BUILD__",
    "/src/boot.js?v=__BUILD__",
    "/src/core/state.js?v=__BUILD__",
    "/src/notes/reading-position.js?v=__BUILD__",
    "/src/notes/scroll-anchor.js?v=__BUILD__",
    "/src/ui/home.js?v=__BUILD__",
    "/src/ui/feedback.js?v=__BUILD__",
    "/src/stats/reading-progress.js?v=__BUILD__",
    "/src/stats/reading-log-live.js?v=__BUILD__",
    "/src/stats/reading-log-sheet.js?v=__BUILD__"
  ];
  const mods = await Promise.all(paths.map((p) => import(p)));
  const api = {};
  for (const m of mods) for (const k of Object.keys(m)) if (!(k in api)) api[k] = m[k];
  return api;
}`;

// An article: a heading and a hundred and twenty paragraphs of plain prose, so
// the words-per-pixel the teleprompter measures is the same all the way down.
const SENTENCE = "The reader follows the line in the band while the text rises at the pace they chose, and nothing else on the page asks for their attention";
const FIXTURE = [
  "# An imported article",
  "",
  ...Array.from({ length: 120 }, (_, i) => `Paragraph ${i + 1}. ${SENTENCE}. ${SENTENCE.toLowerCase()} once more, so the paragraph wraps onto several lines.\n`)
].join("\n");


// A note that is not all prose, for the time left: lists of links, tables and
// code, each of which the markdown counts as words the reading does not, or
// the reading scrolls past at a pace no word count gives it.
const MIXED_FIXTURE = [
  "# A mixed note",
  "",
  ...Array.from({ length: 6 }, (_, k) => [
    ...Array.from({ length: 4 }, (_, i) => `Paragraph ${k * 4 + i + 1}. ${SENTENCE}. ${SENTENCE.toLowerCase()} once more.\n`),
    ...Array.from({ length: 6 }, (_, i) => `- [Further reading ${k}.${i + 1}](https://example.com/articles/${k}/${i}/a-rather-long-path-name) — one line on why, part ${k}`),
    "",
    "| Term | Meaning | Where |",
    "| --- | --- | --- |",
    ...Array.from({ length: 5 }, (_, i) => `| term ${k}.${i} | what it means in a few words | section ${k}.${i} |`),
    "",
    "```js",
    ...Array.from({ length: 10 }, (_, i) => `const value${k}_${i} = compute(${k * 10 + i}, "some argument", { option: true });`),
    "```",
    ""
  ]).flat()
].join("\n");

// A note of nothing but reading, in pieces of every size: headings, prose,
// lists of short points, a line on its own, a quotation — so the density at
// the band changes all the way down, and the speed with it. For the words a
// minute on every screen: each of these is words the reader reads.
const TEXT_MIX_FIXTURE = [
  "# A note of mixed reading",
  "",
  ...Array.from({ length: 12 }, (_, k) => [
    `## Section ${k + 1}`,
    "",
    ...Array.from({ length: 3 }, (_, i) => `Paragraph ${k * 3 + i + 1}. ${SENTENCE}. ${SENTENCE.toLowerCase()} once more.\n`),
    ...Array.from({ length: 5 }, (_, i) => `- A short point ${k}.${i + 1} about the reading`),
    "",
    `Short line ${k}.`,
    "",
    `> A quoted remark ${k} that runs on for a little while so it wraps at least once on a phone.`,
    ""
  ]).flat()
].join("\n");

const SETUP_SRC = `async (apiSrc, fixture) => {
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
    from: () => { throw new Error("teleprompter-check does not touch the network"); },
    storage: { from: () => ({ list: async () => ({ data: [], error: null }) }) }
  });
  for (let i = 0; i < 80 && document.getElementById("setupOverlay")?.hidden !== false; i += 1) await settle(50);
  api.setSignedIn(true);
  api.showAuthenticatedUI();
  api.initAppForUser();
  await settle(600);
  api.createNewDeck({ title: "Teleprompter fixture", notesMode: true });
  await settle(400);
  api.setViewMode("notes");
  await settle(300);
  api.commitNotesEditIfActive();
  await settle(300);
  api.state.notes = fixture;
  api.setNotesScrolledSource(null);
  await api.renderNotesView();
  await settle(600);
  return document.querySelectorAll("#notesView p").length;
}`;

const chrome = findChrome();
if (!chrome) { console.log("teleprompter-check: no Chrome on this machine — skipping."); process.exit(0); }

const server = await serveOn(ROOT);
const launched = await launchChrome(chrome);
const client = await connect(launched.wsUrl);
const page = await openPage(client);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function emulateDesktop() {
  await page.call("Emulation.setDeviceMetricsOverride", {
    width: 1280, height: 860, deviceScaleFactor: 1, mobile: false
  });
}

const failures = [];
let ran = 0;
async function check(name, fn) {
  ran += 1;
  let detail = null;
  try { detail = await fn(); } catch (error) { detail = String(error.message || error); }
  if (detail) failures.push({ name, detail });
  console.log(`${detail ? "FAIL" : "ok  "}  ${name}${detail ? `\n        ${detail}` : ""}`);
}

const snap = () => page.evaluate(`() => window.__recall.api.teleprompterSnapshot()`);

// How far the note scrolled over `ms`, measured in the page on the page's clock.
const rateOver = (ms) => page.evaluate(`async (ms) => {
  const view = document.getElementById("notesView");
  const t0 = performance.now();
  const y0 = view.scrollTop;
  await new Promise((r) => setTimeout(r, ms));
  return (view.scrollTop - y0) / ((performance.now() - t0) / 1000);
}`, ms);

// A real press on a paragraph through the browser's own input pipeline, with
// the session's phase read back BEFORE the button comes up: the stop has to
// have landed by then.
async function pressText() {
  const point = await page.evaluate(`() => {
    const view = document.getElementById("notesView");
    const box = view.getBoundingClientRect();
    const y = box.top + box.height * 0.6;
    const p = [...view.querySelectorAll("p")].find((n) => {
      const r = n.getBoundingClientRect();
      return r.top < y && r.bottom > y;
    });
    const r = (p || view).getBoundingClientRect();
    return { x: Math.round(r.left + Math.min(80, r.width / 3)), y: Math.round(y) };
  }`);
  await page.call("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", buttons: 1, clickCount: 1 });
  const during = await snap();
  await page.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", buttons: 0, clickCount: 1 });
  return during;
}

// `modifiers`: CDP's bit field — 8 is Shift.
async function key(keyName, code, keyCode, modifiers = 0) {
  await page.call("Input.dispatchKeyEvent", { type: "keyDown", key: keyName, code, windowsVirtualKeyCode: keyCode, modifiers });
  await page.call("Input.dispatchKeyEvent", { type: "keyUp", key: keyName, code, windowsVirtualKeyCode: keyCode, modifiers });
}

const waitPhase = (phase, timeout = 6000) => page.waitFor(
  `() => window.__recall.api.teleprompterSnapshot()?.phase === ${JSON.stringify(phase)}`,
  { timeout, label: `the teleprompter to be ${phase}` }
);

const READ_TYPE = `() => {
  const view = document.getElementById("notesView");
  return {
    size: parseFloat(getComputedStyle(view).fontSize),
    inline: ["--notes-font-size", "--notes-line-height", "--notes-max-width", "--notes-font-family", "--tp-lead", "--tp-runout"]
      .filter((name) => view.style.getPropertyValue(name)),
    cls: view.classList.contains("is-teleprompter")
  };
}`;

let notesSize = 0;

try {
  await emulateDesktop();
  await page.goto(`${server.base}/index.html`);
  const paragraphs = await page.evaluate(SETUP_SRC, API_SRC, FIXTURE);
  if (paragraphs < 100) throw new Error(`fixture rendered ${paragraphs} paragraphs`);
  notesSize = (await page.evaluate(READ_TYPE)).size;

  // ── Starting it ──────────────────────────────────────────────────────────
  await check("⋯ → Teleprompter is a switch that reads Off, and pressing it opens a session", async () => {
    const before = await page.evaluate(`() => {
      const menu = document.getElementById("notesHeadMoreMenu");
      if (menu.hidden) document.getElementById("notesHeadMoreBtn").click();
      const row = menu.querySelector("#teleprompterBtn");
      return row ? { pressed: row.getAttribute("aria-pressed"), label: row.querySelector(".nhm-label")?.textContent || "" } : null;
    }`);
    if (!before) return "no Teleprompter row in the ⋯ menu";
    if (before.pressed !== "false") return `the row reads aria-pressed=${before.pressed} with nothing running`;
    if (!before.label.includes("Teleprompter")) return `the row is labelled "${before.label}"`;
    await page.evaluate(`() => document.getElementById("teleprompterBtn").click()`);
    await sleep(250);
    const after = await page.evaluate(`() => {
      const bar = document.querySelector("#notesStage > .tp-bar");
      const box = bar?.getBoundingClientRect();
      return {
        active: window.__recall.api.teleprompterActive(),
        pressed: document.getElementById("teleprompterBtn").getAttribute("aria-pressed"),
        rail: document.querySelector('#readingRailTray [data-rail-action="teleprompter"]')?.getAttribute("aria-pressed"),
        bar: box ? box.width > 100 && box.height > 30 : false,
        phase: window.__recall.api.teleprompterSnapshot()?.phase,
        count: document.querySelector(".tp-countdown")?.hidden === false
      };
    }`);
    if (!after.active) return "pressing the row did not start a session";
    if (after.pressed !== "true") return "the switch still reads Off";
    if (after.rail !== "true") return `the rail's copy reads ${after.rail}`;
    if (!after.bar) return "no bar on screen";
    if (after.phase !== "countdown" || !after.count) return `expected the default 3-second countdown, saw phase ${after.phase}`;
    return null;
  });

  await check("the note takes the teleprompter's type; Notes' own setting is untouched", async () => {
    const seen = await page.evaluate(`() => ({
      view: parseFloat(getComputedStyle(document.getElementById("notesView")).fontSize),
      root: getComputedStyle(document.documentElement).getPropertyValue("--notes-font-size").trim(),
      snap: window.__recall.api.teleprompterSnapshot()
    })`);
    if (Math.abs(seen.view - seen.snap.fontSize) > 0.5) return `the note is ${seen.view}px, the session says ${seen.snap.fontSize}px`;
    if (seen.snap.fontSize <= notesSize) return `the default size ${seen.snap.fontSize}px is not larger than Notes' ${notesSize}px`;
    if (Math.abs(parseFloat(seen.root) - notesSize) > 0.5) return `the root's --notes-font-size changed to ${seen.root}`;
    return null;
  });

  await check("the countdown hands over and the text moves at about the speed it says", async () => {
    await waitPhase("playing", 5000);
    await sleep(900);
    const rate = await rateOver(2000);
    const s = await snap();
    if (!(rate > 1)) return `the note moved ${rate.toFixed(2)}px/s while playing`;
    const ratio = rate / s.pxPerSecond;
    if (ratio < 0.6 || ratio > 1.4) return `moved ${rate.toFixed(1)}px/s, the session asked for ${s.pxPerSecond.toFixed(1)}px/s`;
    const flag = await page.evaluate(`() => window.__recall.api.notesAutoScrolling()`);
    if (!flag) return "notesAutoScrolling() is false while it plays — the correction loops would fight it";
    return null;
  });

  await check("twice the words a minute is about twice the speed", async () => {
    const s = await snap();
    const slow = await rateOver(1500);
    const presses = Math.round(s.wpm / 10);
    for (let i = 0; i < presses; i += 1) await key("ArrowUp", "ArrowUp", 38, 8);
    const doubled = await snap();
    if (doubled.wpm !== s.wpm * 2) return `Shift+↑ x${presses} took ${s.wpm} wpm to ${doubled.wpm}`;
    await sleep(300);
    const fast = await rateOver(1500);
    const ratio = fast / slow;
    if (ratio < 1.5 || ratio > 2.6) return `${s.wpm} → ${doubled.wpm} wpm moved ${slow.toFixed(1)} → ${fast.toFixed(1)}px/s`;
    for (let i = 0; i < presses; i += 1) await key("ArrowDown", "ArrowDown", 40, 8);
    return null;
  });

  // ── Interrupting it ──────────────────────────────────────────────────────
  let pausedAt = 0;
  await check("a press on the text stops it before the button comes up, and it stays stopped", async () => {
    const during = await pressText();
    if (during?.phase !== "paused") return `mid-press the session was ${during?.phase}`;
    if (during.pauseReason !== "reader") return `paused for "${during.pauseReason}", expected "reader"`;
    pausedAt = await page.evaluate(`() => document.getElementById("notesView").scrollTop`);
    await sleep(600);
    const later = await page.evaluate(`() => document.getElementById("notesView").scrollTop`);
    if (Math.abs(later - pausedAt) > 1) return `the text moved ${(later - pausedAt).toFixed(1)}px after the press`;
    const flag = await page.evaluate(`() => window.__recall.api.notesAutoScrolling()`);
    if (flag) return "notesAutoScrolling() is still true while paused";
    return null;
  });

  await check("paused, it stays the teleprompter: same type, the band kept, selectable — and the band and bar step aside for a selection", async () => {
    const type = await page.evaluate(READ_TYPE);
    const s = await snap();
    if (Math.abs(type.size - s.fontSize) > 0.5) return `paused at ${type.size}px — the type changed under the reader`;
    const seen = await page.evaluate(`async () => {
      const overlay = document.querySelector(".tp-overlay");
      const paused = getComputedStyle(overlay).opacity;
      const view = document.getElementById("notesView");
      const box = view.getBoundingClientRect();
      const p = [...view.querySelectorAll("p")].find((n) => n.getBoundingClientRect().top > box.top + 40);
      const range = document.createRange();
      range.selectNodeContents(p);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      await new Promise((r) => setTimeout(r, 700));
      const tucked = document.querySelector(".tp-bar").classList.contains("is-tucked");
      const selecting = getComputedStyle(overlay).opacity;
      const text = String(getSelection()).trim().length;
      sel.removeAllRanges();
      await new Promise((r) => setTimeout(r, 800));
      return {
        paused,
        selecting,
        after: getComputedStyle(overlay).opacity,
        tucked,
        text,
        back: !document.querySelector(".tp-bar").classList.contains("is-tucked")
      };
    }`);
    if (seen.paused !== "1") return `the band went away when it paused (opacity ${seen.paused}) — it looked like plain Notes`;
    if (!seen.text) return "could not select text in the paused note";
    if (seen.selecting !== "0") return `the band stayed over a live selection (opacity ${seen.selecting})`;
    if (!seen.tucked) return "the bar stayed up over a live selection";
    if (!seen.back) return "the bar did not come back once the selection was gone";
    if (seen.after !== "1") return `the band did not come back once the selection was gone (opacity ${seen.after})`;
    return null;
  });

  await check("▶ Resume carries on from where the text is now, not where it stopped", async () => {
    const moved = await page.evaluate(`() => {
      const view = document.getElementById("notesView");
      view.scrollTop += 600;
      return view.scrollTop;
    }`);
    await sleep(150);
    await page.evaluate(`() => document.querySelector(".tp-bar .tp-play").click()`);
    await waitPhase("playing", 2000);
    await sleep(1200);
    const now = await page.evaluate(`() => document.getElementById("notesView").scrollTop`);
    if (now <= moved) return `resumed and went from ${moved} to ${now}`;
    if (now - pausedAt < 500) return `resumed from where it paused (${pausedAt}) rather than where the reader scrolled to (${moved})`;
    return null;
  });

  await check("Space pauses and carries on; Shift+↓ makes it slower", async () => {
    const before = await snap();
    await key(" ", "Space", 32);
    await sleep(100);
    const paused = await snap();
    if (paused.phase !== "paused" || paused.pauseReason !== "button") return `Space left it ${paused.phase} (${paused.pauseReason})`;
    await key(" ", "Space", 32);
    await sleep(100);
    if ((await snap()).phase !== "playing") return "a second Space did not carry on";
    await key("ArrowDown", "ArrowDown", 40, 8);
    const slower = await snap();
    if (slower.wpm !== before.wpm - 10) return `Shift+↓ took ${before.wpm} to ${slower.wpm} wpm`;
    await key("ArrowUp", "ArrowUp", 38, 8);
    if ((await snap()).wpm !== before.wpm) return "Shift+↑ did not put the speed back";
    return null;
  });

  await check("Carry on by itself waits out a selection, then carries on", async () => {
    await page.evaluate(`() => {
      document.querySelector(".tp-bar .tp-settings").click();
      document.querySelector('[data-tp-choice="autoResume"][data-tp-choice-value="3"]').click();
      document.querySelector(".tp-sheet .tp-sheet-close").click();
    }`);
    const during = await pressText();
    if (during?.phase !== "paused") return `the press left it ${during?.phase}`;
    await page.evaluate(`() => {
      const view = document.getElementById("notesView");
      const box = view.getBoundingClientRect();
      const p = [...view.querySelectorAll("p")].find((n) => n.getBoundingClientRect().top > box.top + 40);
      const range = document.createRange();
      range.selectNodeContents(p);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    }`);
    await sleep(3800);
    if ((await snap()).phase !== "paused") return "it carried on with text still selected";
    await page.evaluate(`() => getSelection().removeAllRanges()`);
    await waitPhase("playing", 5500);
    const stored = await page.evaluate(`() => JSON.parse(localStorage.getItem("recall:teleprompter-v1") || "null")`);
    if (stored?.autoResume !== 3) return `the setting was not kept (stored: ${JSON.stringify(stored)})`;
    await page.evaluate(`() => {
      document.querySelector(".tp-bar .tp-settings").click();
      document.querySelector('[data-tp-choice="autoResume"][data-tp-choice-value="0"]').click();
      document.querySelector(".tp-sheet .tp-sheet-close").click();
    }`);
    return null;
  });

  // Types a value into the sheet's box for `key` (or presses the choice
  // button, for a string), the way a reader does, and shuts the sheet.
  const setInSheet = (key, value) => page.evaluate(`async (key, value) => {
    const { settle } = window.__recall;
    const sheet = document.querySelector(".tp-sheet");
    if (sheet.hidden) document.querySelector(".tp-bar .tp-settings").click();
    await settle(60);
    if (typeof value === "string") {
      sheet.querySelector('[data-tp-choice="' + key + '"][data-tp-choice-value="' + value + '"]').click();
    } else {
      const box = sheet.querySelector('[data-tp-number="' + key + '"]');
      box.focus();
      box.value = String(value);
      box.dispatchEvent(new Event("change", { bubbles: true }));
      box.blur();
    }
    await settle(100);
    const lit = [...sheet.querySelectorAll('[data-tp-choice="' + key + '"][aria-pressed="true"]')].map((n) => n.dataset.tpChoiceValue);
    const shown = sheet.querySelector('[data-tp-number="' + key + '"]')?.value ?? null;
    sheet.querySelector(".tp-sheet-close").click();
    return { lit, shown };
  }`, key, value);

  await check("Countdown and Carry on by itself take any number of seconds typed", async () => {
    const countdown = await setInSheet("countdown", 7);
    const carry = await setInSheet("autoResume", 2.5);
    const seen = await snap();
    const stored = await page.evaluate(`() => JSON.parse(localStorage.getItem("recall:teleprompter-v1") || "null")`);
    const chip = await setInSheet("countdown", "3");
    await setInSheet("autoResume", "0");
    if (seen.settings.countdown !== 7 || stored?.countdown !== 7) return `typed 7 s, the countdown is ${seen.settings.countdown} (stored ${stored?.countdown})`;
    if (countdown.lit.length) return `a typed 7 s lit the ${countdown.lit.join(", ")} button`;
    if (countdown.shown !== "7") return `the countdown box shows ${countdown.shown}`;
    if (seen.settings.autoResume !== 2.5 || stored?.autoResume !== 2.5) return `typed 2.5 s, Carry on by itself is ${seen.settings.autoResume}`;
    if (carry.shown !== "2.5") return `the Carry on box shows ${carry.shown}`;
    if (chip.lit.join() !== "3" || chip.shown !== "3") return `the 3 s button left ${chip.lit.join() || "nothing"} lit and the box at ${chip.shown}`;
    return null;
  });

  await check("After any pause: ❚❚ carries on by itself, backing up the lines asked for first", async () => {
    await setInSheet("autoResume", 1.5);
    await setInSheet("resumeAfter", "any");
    await setInSheet("rewind", 3);
    if ((await snap()).phase !== "playing") await key(" ", "Space", 32);
    await waitPhase("playing");
    await sleep(600);
    await key(" ", "Space", 32);
    await sleep(500);
    const paused = await snap();
    const stoppedAt = await page.evaluate(`() => document.getElementById("notesView").scrollTop`);
    const line = await page.evaluate(`() => parseFloat(getComputedStyle(document.getElementById("notesView")).lineHeight)`);
    // Watched from the page: the lowest scrollTop between the pause and the
    // moment it plays again.
    const lowest = await page.evaluate(`async () => {
      const view = document.getElementById("notesView");
      let low = view.scrollTop;
      const t0 = performance.now();
      while (performance.now() - t0 < 4000) {
        low = Math.min(low, view.scrollTop);
        if (window.__recall.api.teleprompterSnapshot()?.phase === "playing") break;
        await new Promise((r) => requestAnimationFrame(r));
      }
      return { low, phase: window.__recall.api.teleprompterSnapshot()?.phase };
    }`);
    // And with the default, ❚❚ waits for ▶.
    await setInSheet("resumeAfter", "touch");
    await key(" ", "Space", 32);
    await sleep(2400);
    const waited = await snap();
    await setInSheet("autoResume", "0");
    await setInSheet("rewind", 0);
    await key(" ", "Space", 32);
    if (paused.phase !== "paused" || paused.pauseReason !== "button") return `Space left it ${paused.phase} (${paused.pauseReason})`;
    if (lowest.phase !== "playing") return `after ❚❚ it did not carry on by itself (${lowest.phase})`;
    const back = (stoppedAt - lowest.low) / line;
    if (back < 2 || back > 4) return `it backed up ${back.toFixed(1)} lines, not about 3`;
    if (waited.phase !== "paused") return `with After touching the text, ❚❚ carried on by itself (${waited.phase})`;
    return null;
  });

  await check("Steps: − + go by the speed step, A− A+ by the size step, ← → by the lines set", async () => {
    await setInSheet("speedStep", 25);
    await setInSheet("sizeStep", 3);
    await setInSheet("lineStep", 4);
    const before = await snap();
    await page.evaluate(`() => document.querySelector(".tp-bar .tp-faster").click()`);
    await page.evaluate(`() => document.querySelector(".tp-bar .tp-bigger").click()`);
    await sleep(200);
    const after = await snap();
    await page.evaluate(`() => document.querySelector(".tp-bar .tp-slower").click()`);
    await page.evaluate(`() => document.querySelector(".tp-bar .tp-smaller").click()`);
    if ((await snap()).phase === "playing") await key(" ", "Space", 32);
    await sleep(500);
    const line = await page.evaluate(`() => parseFloat(getComputedStyle(document.getElementById("notesView")).lineHeight)`);
    const top0 = await page.evaluate(`() => document.getElementById("notesView").scrollTop`);
    await key("ArrowRight", "ArrowRight", 39);
    await sleep(700);
    const top1 = await page.evaluate(`() => document.getElementById("notesView").scrollTop`);
    await setInSheet("speedStep", 10);
    await setInSheet("sizeStep", 2);
    await setInSheet("lineStep", 2);
    const restored = await snap();
    await key(" ", "Space", 32);
    if (after.wpm !== before.wpm + 25) return `+ took ${before.wpm} to ${after.wpm} wpm with a step of 25`;
    if (Math.abs(after.fontSize - before.fontSize - 3) > 0.01) return `A+ took ${before.fontSize} to ${after.fontSize}px with a step of 3`;
    if (restored.wpm !== before.wpm || restored.fontSize !== before.fontSize) return "− and A− did not put the speed and size back";
    const moved = (top1 - top0) / line;
    if (moved < 3 || moved > 5) return `→ moved ${moved.toFixed(1)} lines with a jump of 4`;
    return null;
  });

  await check("⚙ and ✕ stay where they are whether it plays, pauses or counts the time left", async () => {
    const where = () => page.evaluate(`() => {
      const r = (sel) => document.querySelector(sel).getBoundingClientRect();
      return { gear: Math.round(r(".tp-bar .tp-settings").left), close: Math.round(r(".tp-bar .tp-close").left) };
    }`);
    const playing = await where();
    await key(" ", "Space", 32);
    await sleep(300);
    const paused = await where();
    const blank = await page.evaluate(`async () => {
      document.querySelector(".tp-left").textContent = "";
      document.querySelector(".tp-left").style.visibility = "hidden";
      const r = document.querySelector(".tp-bar .tp-settings").getBoundingClientRect();
      return Math.round(r.left);
    }`);
    await key(" ", "Space", 32);
    if (paused.gear !== playing.gear || paused.close !== playing.close) {
      return `pausing moved ⚙ from ${playing.gear} to ${paused.gear}px — a moving target is a missed press`;
    }
    if (blank !== playing.gear) return `losing the time-left line moved ⚙ from ${playing.gear} to ${blank}px`;
    return null;
  });

  await check("every setting takes a typed number, past either end of its slider", async () => {
    const seen = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      document.querySelector(".tp-bar .tp-settings").click();
      await settle(100);
      const sheet = document.querySelector(".tp-sheet");
      const boxes = [...sheet.querySelectorAll("[data-tp-number]")].map((n) => n.dataset.tpNumber);
      const type = async (key, value) => {
        const box = sheet.querySelector('[data-tp-number="' + key + '"]');
        box.focus();
        box.value = String(value);
        box.dispatchEvent(new Event("input", { bubbles: true }));
        box.dispatchEvent(new Event("change", { bubbles: true }));
        box.blur();
        await settle(150);
      };
      const before = api.teleprompterSnapshot();
      await type("wpm", 850);
      await type("fontSize", 72);
      const after = api.teleprompterSnapshot();
      const shownWpm = sheet.querySelector('[data-tp-number="wpm"]').value;
      const viewSize = parseFloat(getComputedStyle(document.getElementById("notesView")).fontSize);
      await type("wpm", before.wpm);
      await type("fontSize", before.fontSize);
      await type("bandSize", 4);
      const view = document.getElementById("notesView");
      const band = {
        line: parseFloat(getComputedStyle(view).lineHeight),
        room: view.clientHeight,
        height: parseFloat(document.querySelector(".tp-overlay").style.getPropertyValue("--tp-band-height"))
      };
      await type("bandSize", before.settings.bandSize);
      sheet.querySelector(".tp-sheet-close").click();
      return { boxes, after, shownWpm, viewSize, band };
    }`);
    const want = ["wpm", "fontSize", "lineHeight", "width", "bandPos", "bandSize", "dim"];
    const missing = want.filter((k) => !seen.boxes.includes(k));
    if (missing.length) return `no number box for: ${missing.join(", ")}`;
    if (seen.after.wpm !== 850) return `typed 850 wpm, the session has ${seen.after.wpm}`;
    if (seen.shownWpm !== "850") return `the box shows ${seen.shownWpm} after typing 850`;
    if (seen.after.fontSize !== 72 || Math.abs(seen.viewSize - 72) > 0.5) return `typed 72px, the note is ${seen.viewSize}px`;
    const bandWant = Math.min(seen.band.room, 4 * seen.band.line);
    if (Math.abs(seen.band.height - bandWant) > 1) return `typed a 4-line band, it is ${seen.band.height}px over ${seen.band.line}px lines`;
    return null;
  });

  if (SHOT) {
    await sleep(800);
    const shot = await page.call("Page.captureScreenshot", { format: "png" });
    writeFileSync(path.resolve(ROOT, SHOT), Buffer.from(shot.data, "base64"));
    console.log(`      screenshot → ${SHOT}`);
  }

  // ── Leaving it ───────────────────────────────────────────────────────────
  await check("Escape leaves, and the Notes text is exactly as it was", async () => {
    await key("Escape", "Escape", 27);
    await sleep(300);
    const seen = await page.evaluate(`() => ({
      active: window.__recall.api.teleprompterActive(),
      pressed: document.getElementById("teleprompterBtn").getAttribute("aria-pressed"),
      bar: Boolean(document.querySelector(".tp-bar, .tp-overlay, .tp-sheet")),
      focus: window.__recall.api.isFocusModeActive(),
      flag: window.__recall.api.notesAutoScrolling()
    })`);
    const type = await page.evaluate(READ_TYPE);
    if (seen.active) return "Escape did not leave";
    if (seen.pressed !== "false") return "the ⋯ switch still reads On";
    if (seen.bar) return "the bar, band or sheet is still in the page";
    if (Math.abs(type.size - notesSize) > 0.5) return `the note is ${type.size}px after leaving, Notes is ${notesSize}px`;
    if (type.inline.length || type.cls) return `left behind on the note: ${type.inline.join(", ") || "the is-teleprompter class"}`;
    if (seen.focus) return "focus mode, which the teleprompter turned on, is still on";
    if (seen.flag) return "notesAutoScrolling() is still true";
    return null;
  });

  await check("paged mode is suspended while it runs and comes back after", async () => {
    const seen = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      const view = document.getElementById("notesView");
      api.setNotesReadingMode("paged-1");
      await settle(300);
      const before = api.isNotesPaged();
      api.toggleTeleprompter();
      await settle(400);
      const during = { paged: api.isNotesPaged(), cls: view.classList.contains("is-paged") };
      api.exitTeleprompter();
      await settle(400);
      const after = { paged: api.isNotesPaged(), cls: view.classList.contains("is-paged") };
      api.setNotesReadingMode("continuous");
      await settle(300);
      return { before, during, after };
    }`);
    if (!seen.before) return "could not put the note in paged mode to test this";
    if (seen.during.paged || seen.during.cls) return "the note stayed paged with the teleprompter running";
    if (!seen.after.paged || !seen.after.cls) return "paged mode did not come back on leaving";
    return null;
  });

  // Countdowns off from here: they are covered above and only cost time.
  await page.evaluate(`() => {
    const stored = JSON.parse(localStorage.getItem("recall:teleprompter-v1") || "{}");
    localStorage.setItem("recall:teleprompter-v1", JSON.stringify({ ...stored, countdown: 0 }));
  }`);

  await check("the settings were kept, and a new session starts from them", async () => {
    // The cached copy is the module's; a reload is what proves it is stored.
    await page.goto(`${server.base}/index.html`);
    await page.evaluate(SETUP_SRC, API_SRC, FIXTURE);
    const seen = await page.evaluate(`async () => {
      window.__recall.api.toggleTeleprompter();
      await window.__recall.settle(200);
      return window.__recall.api.teleprompterSnapshot();
    }`);
    if (!seen) return "no session after the reload";
    if (seen.settings.countdown !== 0) return `countdown came back as ${seen.settings.countdown}`;
    if (seen.phase !== "playing") return `with no countdown it started ${seen.phase}`;
    return null;
  });

  await check("the end of the note is said, and ↺ starts it again from the top", async () => {
    await page.evaluate(`() => {
      const view = document.getElementById("notesView");
      view.scrollTop = view.scrollHeight;
    }`);
    await waitPhase("ended", 6000);
    const end = await page.evaluate(`() => {
      const box = document.querySelector(".tp-bar .tp-end")?.getBoundingClientRect();
      return { shown: Boolean(box && box.width > 0), text: document.querySelector(".tp-end-text")?.textContent };
    }`);
    if (!end.shown) return "the bar does not show the end";
    await page.evaluate(`() => document.querySelector(".tp-bar .tp-again").click()`);
    await sleep(200);
    const top = await page.evaluate(`() => document.getElementById("notesView").scrollTop`);
    const s = await snap();
    if (top > 50) return `↺ left the note at ${top}px`;
    if (s.phase !== "playing" && s.phase !== "countdown") return `↺ left it ${s.phase}`;
    return null;
  });

  await check("another tab pauses it, and coming back finds it waiting", async () => {
    const seen = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      api.setViewMode("cards");
      await settle(500);
      const away = api.teleprompterSnapshot();
      api.setViewMode("notes");
      await settle(500);
      return { away, back: api.teleprompterSnapshot() };
    }`);
    if (!seen.away) return "switching to Cards ended the session";
    if (seen.away.phase !== "paused" || seen.away.pauseReason !== "away") return `on Cards it was ${seen.away.phase} (${seen.away.pauseReason})`;
    if (seen.back?.phase !== "paused") return `back on Notes it was ${seen.back?.phase}`;
    return null;
  });

  // Every frame is the app's own scroll, so the scroll listener saves nothing
  // while it plays. A press on Home used to pause it with a capture that ran
  // after Home had hidden the note — it found nothing, and the file reopened
  // where the session had begun.
  await check("playing, a press on Home saves the place it had reached", async () => {
    const before = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      const key = api.currentDeckKey();
      const view = document.getElementById("notesView");
      const target = [...view.querySelectorAll("p")].find((p) => p.textContent.startsWith("Paragraph 60."));
      view.scrollTop += target.getBoundingClientRect().top - view.getBoundingClientRect().top;
      // That scroll was the reader's and is saved as theirs; let it land, then
      // forget it, so whatever is stored afterwards was the teleprompter's.
      await settle(2600);
      api.flushReadingPositionSave();
      api.forgetStoredReadingPosition(key);
      api.resumeTeleprompter();
      await settle(1800);
      const block = api.notesBlockAtReadingLineGeometric();
      return {
        key,
        phase: api.teleprompterSnapshot()?.phase,
        at: Number(((block && block.textContent) || "").match(/^Paragraph (\\d+)/)?.[1])
      };
    }`);
    if (before.phase !== "playing") return `it was ${before.phase} before the press`;
    // The press and then what the button does with it. Focus mode (on by
    // default) folds the app bar away while the teleprompter runs, so the
    // button itself is not there to be pressed — the reading rail's Home is.
    await page.evaluate(`() => {
      const { api } = window.__recall;
      const home = document.getElementById("appHomeBtn");
      home.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "mouse" }));
      api.openHome();
    }`);
    await sleep(600);
    const after = await page.evaluate(`async (key) => {
      const { api, settle } = window.__recall;
      api.flushReadingPositionSave();
      const stored = api.readStoredReadingPosition(key);
      const notes = api.state.notes;
      const head = stored ? notes.lastIndexOf("Paragraph ", stored.offset + 12) : -1;
      const at = head >= 0 ? Number(notes.slice(head).match(/^Paragraph (\\d+)/)?.[1]) : null;
      const homeUp = !document.getElementById("homeView").hidden;
      api.closeHome();
      api.setViewMode("notes");
      await settle(400);
      return { stored: Boolean(stored), at, homeUp };
    }`, before.key);
    if (!after.homeUp) return "the press did not open Home";
    if (!after.stored) return "nothing was saved for the file";
    if (!(Math.abs(after.at - before.at) <= 3)) return `saved at paragraph ${after.at}, it was reading paragraph ${before.at}`;
    return null;
  });

  await check("the raw editor ends it", async () => {
    const seen = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      api.enterNotesEditing(0);
      await settle(500);
      const active = api.teleprompterActive();
      api.commitNotesEditIfActive();
      await settle(400);
      return { active, type: parseFloat(getComputedStyle(document.getElementById("notesView")).fontSize) };
    }`);
    if (seen.active) return "the session is still open in the raw editor";
    if (Math.abs(seen.type - notesSize) > 0.5) return `back from the editor the note is ${seen.type}px, Notes is ${notesSize}px`;
    return null;
  });

  // ── A phone ──────────────────────────────────────────────────────────────
  //
  // Loaded at phone size, so the app's own touch selection is armed the way it
  // is on a real phone rather than switched to halfway through.
  await emulatePhone(page, { width: 390, height: 844 });
  await page.goto(`${server.base}/index.html`);
  await page.evaluate(SETUP_SRC, API_SRC, FIXTURE);

  await check("on a phone, a long-press on the moving text selects on the first try", async () => {
    await page.evaluate(`() => window.__recall.api.toggleTeleprompter()`);
    await waitPhase("playing", 3000);
    await sleep(1200);
    const point = await page.evaluate(`() => {
      const view = document.getElementById("notesView");
      const box = view.getBoundingClientRect();
      const y = box.top + box.height * 0.55;
      const p = [...view.querySelectorAll("p")].find((n) => {
        const r = n.getBoundingClientRect();
        return r.top < y - 20 && r.bottom > y + 20;
      });
      const r = p.getBoundingClientRect();
      return { x: Math.round(r.left + r.width * 0.4), y: Math.round(y) };
    }`);
    await page.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: point.x, y: point.y, radiusX: 6, radiusY: 6, force: 1 }] });
    const during = await snap();
    await sleep(900);
    await page.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await sleep(400);
    const seen = await page.evaluate(`() => {
      const range = window.__recall.api.touchSelectionRange?.();
      return {
        armed: document.body.classList.contains("has-touch-select"),
        text: range ? String(range).trim() : String(getSelection()).trim()
      };
    }`);
    if (during?.phase !== "paused") return `the touch left it ${during?.phase}`;
    if (!seen.text) return `nothing was selected after the long-press (touch selection armed: ${seen.armed})`;
    return null;
  });

  await check("on a phone the bar fits the width, every control a thumb wide", async () => {
    const seen = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      if (!api.teleprompterActive()) api.toggleTeleprompter();
      await settle(400);
      const bar = document.querySelector(".tp-bar");
      const box = bar.getBoundingClientRect();
      const small = [...bar.querySelectorAll("button")]
        .filter((b) => b.getBoundingClientRect().width > 0)
        .filter((b) => b.getBoundingClientRect().height < 36 || b.getBoundingClientRect().width < 36)
        .map((b) => b.getAttribute("aria-label") || b.textContent);
      const out = {
        left: box.left, right: box.right, width: innerWidth,
        overflow: bar.scrollWidth - bar.clientWidth,
        page: document.documentElement.scrollWidth - innerWidth,
        small
      };
      api.exitTeleprompter();
      return out;
    }`);
    if (seen.left < 0 || seen.right > seen.width + 0.5) return `the bar runs from ${seen.left} to ${seen.right} on a ${seen.width}px screen`;
    if (seen.overflow > 1) return `the bar's controls overflow it by ${seen.overflow}px`;
    if (seen.page > 1) return `the page scrolls sideways by ${seen.page}px`;
    if (seen.small.length) return `too small to press: ${seen.small.join(", ")}`;
    return null;
  });

  // By hand on a phone: a session opened and set to scroll by hand through the
  // sheet, as the reader would.
  const openByHand = () => page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.commitNotesEditIfActive();
    if (!api.teleprompterActive()) api.toggleTeleprompter();
    await settle(400);
    [...document.querySelectorAll("[data-tp-choice]")].find((b) => b.dataset.tpChoice === "scroll" && b.dataset.tpChoiceValue === "manual")?.click();
    await settle(300);
    return api.teleprompterSnapshot()?.phase;
  }`);
  const handState = () => page.evaluate(`() => ({
    phase: window.__recall.api.teleprompterSnapshot()?.phase ?? null,
    editing: window.__recall.api.isNotesEditing(),
    top: document.getElementById("notesView").scrollTop,
    lead: document.getElementById("notesView").style.getPropertyValue("--tp-lead")
  })`);
  const touchDrag = async (x, from, to, steps = 10) => {
    await page.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: from }] });
    for (let i = 1; i <= steps; i += 1) {
      await page.call("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: Math.round(from + ((to - from) * i) / steps) }] });
      await sleep(16);
    }
  };

  // "Touch and scroll takes me back to normal Notes": three quick taps are a
  // triple click to the browser, and a triple click on the note opens the raw
  // editor — which ended the session and dropped the reader at the top.
  await check("on a phone, By hand: taps and drags in quick succession keep the teleprompter, and the place", async () => {
    const phase = await openByHand();
    if (phase !== "manual") return `choosing By hand left it ${phase}`;
    await touchDrag(200, 600, 300);
    await page.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await sleep(700);
    const scrolled = await handState();
    if (!(scrolled.top > 100)) return `a finger drag moved the note to ${scrolled.top}px`;
    for (let i = 0; i < 3; i += 1) {
      await page.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 200, y: 420 }] });
      await page.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await sleep(110);
    }
    await sleep(700);
    const after = await handState();
    if (after.editing) return "three taps opened the raw editor";
    if (after.phase !== "manual") return `three taps left it ${after.phase}`;
    if (Math.abs(after.top - scrolled.top) > 2) return `three taps moved the note from ${scrolled.top}px to ${after.top}px`;
    return null;
  });

  // The URL bar comes and goes as a phone scrolls by hand, and each time the
  // note is resized. Resizing the lead-in then — with the scrollTop write that
  // keeps the text still through it — moved the text under the finger.
  await check("on a phone, By hand: a resize under a finger moves nothing until the finger lifts", async () => {
    const phase = await openByHand();
    if (phase !== "manual") return `choosing By hand left it ${phase}`;
    await touchDrag(200, 600, 520, 6);
    await sleep(300);
    const held = await handState();
    await page.call("Emulation.setDeviceMetricsOverride", { width: 390, height: 784, deviceScaleFactor: 2, mobile: true });
    await sleep(400);
    const resized = await handState();
    await page.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await sleep(900);
    const lifted = await handState();
    if (resized.top !== held.top) return `the resize moved the note under the finger, ${held.top}px → ${resized.top}px`;
    if (resized.lead !== held.lead) return `the lead-in changed under the finger, ${held.lead} → ${resized.lead}`;
    if (lifted.lead === held.lead) return `the lead-in was never put right after the finger lifted (still ${lifted.lead})`;
    if (lifted.phase !== "manual") return `it left By hand (${lifted.phase})`;
    return null;
  });

  // Whatever the two above found: the phone's size back, By itself kept for
  // the cases after, and no session left open.
  await emulatePhone(page, { width: 390, height: 844 });
  await sleep(600);
  await page.evaluate(`async () => {
    const { api, settle } = window.__recall;
    api.commitNotesEditIfActive();
    if (!api.teleprompterActive()) api.toggleTeleprompter();
    await settle(300);
    [...document.querySelectorAll("[data-tp-choice]")].find((b) => b.dataset.tpChoice === "scroll" && b.dataset.tpChoiceValue === "auto")?.click();
    api.exitTeleprompter();
    await settle(300);
  }`);

  // The selection pill pins itself to the foot of a phone's screen, where the
  // notifications now sit; a toast over it took the press meant for its button
  // (a tap on a toast dismisses it), and the button seemed to need two presses.
  await check("on a phone, a notification stays clear of the selection pill and the teleprompter's bar", async () => {
    const seen = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      const measure = async (message) => {
        api.showToast(message, "info");
        await settle(400);
        const toast = [...document.querySelectorAll(".toast")].find((n) => n.dataset.message === message);
        const box = toast && toast.getBoundingClientRect();
        toast && toast.dispatchEvent(new CustomEvent("toast-dismiss"));
        await settle(320);
        return box;
      };
      // Where the touch bar puts itself for a selection near the foot of the
      // screen (placeTouchSelectionBar in src/notes/selection.js).
      const pill = document.getElementById("selectionFloat") || document.querySelector(".selection-float");
      const wasHidden = pill.hidden;
      const wasStyle = pill.getAttribute("style");
      const wasClass = pill.className;
      // On screen, not stepped aside: an earlier long-press can leave the touch
      // bar marked as scrolled off, and a bar nobody can see lifts nothing.
      pill.classList.remove("is-offscreen", "is-scrolling");
      pill.hidden = false;
      pill.style.top = (innerHeight - 64) + "px";
      pill.style.bottom = "auto";
      await settle(100);
      const pillBox = pill.getBoundingClientRect();
      const overPill = await measure("Pill toast probe");
      if (wasStyle == null) pill.removeAttribute("style"); else pill.setAttribute("style", wasStyle);
      pill.className = wasClass;
      pill.hidden = wasHidden;
      if (!api.teleprompterActive()) api.toggleTeleprompter();
      await settle(400);
      api.pauseTeleprompter("button");
      await settle(300);
      const barBox = document.querySelector(".tp-bar").getBoundingClientRect();
      const overBar = await measure("Teleprompter toast probe");
      api.exitTeleprompter();
      return {
        pill: { top: pillBox.top, height: pillBox.height, toast: overPill ? overPill.bottom : null },
        bar: { top: barBox.top, height: barBox.height, toast: overBar ? overBar.bottom : null }
      };
    }`);
    if (!seen.pill.height) return "the pill is not on screen";
    if (seen.pill.toast == null || seen.bar.toast == null) return "no toast showed";
    if (seen.pill.toast > seen.pill.top) return `the toast's foot (${Math.round(seen.pill.toast)}) is over the pill (top ${Math.round(seen.pill.top)})`;
    if (seen.bar.toast > seen.bar.top) return `the toast's foot (${Math.round(seen.bar.toast)}) is over the bar (top ${Math.round(seen.bar.top)})`;
    return null;
  });

  // ── Smooth, by hand, and the time left ──────────────────────────────────
  await emulateDesktop();
  await page.goto(`${server.base}/index.html`);
  await page.evaluate(SETUP_SRC, API_SRC, FIXTURE);

  // A setting, through the sheet as the reader would set it.
  const setSetting = (key, value) => page.evaluate(`(key, value) => {
    const choice = document.querySelector('[data-tp-choice="' + key + '"][data-tp-choice-value="' + value + '"]');
    if (choice) { choice.click(); return true; }
    const box = document.querySelector('[data-tp-number="' + key + '"]');
    if (!box) return false;
    box.value = String(value);
    box.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }`, key, value);

  // Where the text really is, frame by frame, on the page's own clock: the
  // whole pixels of scrollTop and the part of one the session's transform
  // carries (an animation's, never an inline style — see placeSubPixel). Also
  // every write to the note's style attribute meanwhile: each one re-checks
  // the whole note's styles, because of `[style*=…]` selectors in the frozen
  // CSS, and that is the cost that dropped frames.
  const TRACK_MOTION_SRC = `async (ms) => {
    const { api } = window.__recall;
    const view = document.getElementById("notesView");
    const longs = [];
    const observer = new PerformanceObserver((list) => { for (const entry of list.getEntries()) longs.push(Math.round(entry.duration)); });
    observer.observe({ type: "longtask" });
    let styleWrites = 0;
    const mutations = new MutationObserver((list) => { styleWrites += list.length; });
    mutations.observe(view, { attributes: true, attributeFilter: ["style"] });
    const part = () => -(parseFloat((getComputedStyle(view).translate || "0 0").split(" ")[1]) || 0);
    const samples = [];
    await new Promise((resolve) => {
      const started = performance.now();
      const frame = (now) => {
        samples.push({ t: now, top: view.scrollTop, part: part() });
        if (now - started < ms) requestAnimationFrame(frame);
        else resolve();
      };
      requestAnimationFrame(frame);
    });
    observer.disconnect();
    mutations.disconnect();
    const snap = api.teleprompterSnapshot();
    return { samples, longs, styleWrites, dpr: devicePixelRatio, dropped: snap.subPixelDropped, phase: snap.phase };
  }`;

  // The text against where an even speed would have it: the average of its
  // place over the frames either side, so a speed that eases (a new density
  // under the band, the word clock's nudge) is not counted, and a step out of
  // turn — a pixel late, a jump — is. And the longest it stood still.
  const MOTION_SMOOTH_FRAMES = 12;
  const judgeMotion = (seen) => {
    const ys = seen.samples.map((sample) => sample.top + sample.part);
    const ts = seen.samples.map((sample) => sample.t);
    const first = 0;
    const last = ys.length - 1;
    const rate = (ys[last] - ys[first]) / (ts[last] - ts[first]);
    let off = 0;
    let still = 0;
    let stillSince = ts[0];
    for (let i = 0; i < ys.length; i += 1) {
      if (i >= MOTION_SMOOTH_FRAMES && i < ys.length - MOTION_SMOOTH_FRAMES) {
        // The line through the frames either side, at this frame's time.
        const a = i - MOTION_SMOOTH_FRAMES;
        const b = i + MOTION_SMOOTH_FRAMES;
        const local = (ys[b] - ys[a]) / (ts[b] - ts[a]);
        let mean = 0;
        for (let k = a; k <= b; k += 1) mean += ys[k] - local * (ts[k] - ts[i]);
        mean /= b - a + 1;
        off = Math.max(off, Math.abs(ys[i] - mean));
      }
      if (i && ys[i] !== ys[i - 1]) stillSince = ts[i];
      still = Math.max(still, ts[i] - stillSince);
    }
    const parts = new Set(seen.samples.map((sample) => Math.round(sample.part * 1000) / 1000));
    return { rate, off, still, parts: [...parts] };
  };

  await check("playing on a desktop, the text moves a whole pixel at a time, evenly, with nothing written to the note's style", async () => {
    await page.evaluate(`() => { if (!window.__recall.api.teleprompterActive()) window.__recall.api.toggleTeleprompter(); }`);
    await setSetting("countdown", 0);
    await setSetting("wpm", 200);
    await page.evaluate(`() => window.__recall.api.resumeTeleprompter()`);
    await waitPhase("playing", 3000);
    await sleep(1200);
    const seen = await page.evaluate(TRACK_MOTION_SRC, 6000);
    const motion = judgeMotion(seen);
    if (seen.phase !== "playing") return `it stopped playing (${seen.phase})`;
    if (!(motion.rate > 0)) return "the text did not move";
    // One device pixel to a CSS pixel: the part of one cannot be drawn, only
    // blurred, and the transform that drew it cost frames.
    if (motion.parts.some((value) => value !== 0)) return `a part of a pixel was drawn at a device pixel ratio of ${seen.dpr}: ${motion.parts.join(", ")}`;
    if (seen.styleWrites) return `${seen.styleWrites} writes to the note's style attribute while it played`;
    if (motion.off > 1) return `the text strayed ${motion.off.toFixed(2)}px from an even speed`;
    if (motion.still > 1.6 / (motion.rate) + 40) return `the text stood still for ${Math.round(motion.still)}ms at ${(motion.rate * 1000).toFixed(1)}px/s`;
    if (seen.longs.some((ms) => ms > 50)) return `long tasks while playing: ${seen.longs.join(", ")}ms`;
    return null;
  });

  await check("playing on a phone, the text moves a device pixel at a time — no whole-pixel judder, no style writes", async () => {
    // Long enough for the re-wrap at the new width to have landed: the hold
    // that keeps the reader's line through it moves the text, and that is not
    // the motion being judged.
    await page.call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await sleep(2500);
    const seen = await page.evaluate(TRACK_MOTION_SRC, 6000);
    await emulateDesktop();
    await sleep(500);
    const motion = judgeMotion(seen);
    if (seen.phase !== "playing") return `it stopped playing (${seen.phase})`;
    if (!(motion.rate > 0)) return "the text did not move";
    if (seen.styleWrites > 4) return `${seen.styleWrites} writes to the note's style attribute while it played`;
    const offGrid = motion.parts.filter((value) => Math.abs(value * 3 - Math.round(value * 3)) > 0.01);
    if (offGrid.length) return `parts of a pixel that are not device pixels: ${offGrid.join(", ")}`;
    // A phone too slow for the transform gives it up (judgeSubPixel), and then
    // moves as a desktop does — a coarser step, but on time.
    const step = seen.dropped ? 1 : 1 / 3;
    if (motion.off > step + 0.25) return `the text strayed ${motion.off.toFixed(2)}px from an even speed (sub-pixel ${seen.dropped ? "given up" : "on"})`;
    if (motion.still > (step * 1.6) / motion.rate + 40) return `the text stood still for ${Math.round(motion.still)}ms at ${(motion.rate * 1000).toFixed(1)}px/s (sub-pixel ${seen.dropped ? "given up" : "on"})`;
    if (!seen.dropped && motion.parts.length < 2) return "no part of a pixel was ever drawn on a 3× screen";
    if (seen.longs.some((ms) => ms > 50)) return `long tasks while playing: ${seen.longs.join(", ")}ms`;
    return null;
  });

  await check("paused, the note carries no transform: what is selected is where it looks", async () => {
    const during = await pressText();
    if (during?.phase !== "paused") return `the press left it ${during?.phase}`;
    const seen = await page.evaluate(`() => {
      const view = document.getElementById("notesView");
      const computed = getComputedStyle(view);
      return {
        translate: view.style.translate, transform: view.style.transform, willChange: view.style.willChange,
        computed: computed.translate === "none" ? "" : computed.translate, animations: view.getAnimations().length
      };
    }`);
    if (seen.translate || seen.transform || seen.willChange || seen.computed || seen.animations) return `still on the note: ${JSON.stringify(seen)}`;
    return null;
  });

  await check("By hand: the band, the dimming and the type stay, nothing moves the text but the reader", async () => {
    await setSetting("scroll", "manual");
    await sleep(300);
    const first = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      const view = document.getElementById("notesView");
      const before = view.scrollTop;
      await settle(1500);
      const bar = document.querySelector(".tp-bar");
      const shown = (selector) => { const node = bar.querySelector(selector); return Boolean(node && node.getBoundingClientRect().width > 0); };
      return {
        phase: api.teleprompterSnapshot().phase,
        moved: view.scrollTop - before,
        band: document.querySelector(".tp-overlay")?.classList.contains("has-band"),
        overlay: getComputedStyle(document.querySelector(".tp-overlay")).opacity,
        type: view.classList.contains("is-teleprompter") && Boolean(view.style.getPropertyValue("--notes-font-size")),
        play: shown(".tp-play"),
        slower: shown(".tp-slower"),
        settings: shown(".tp-settings"),
        close: shown(".tp-close"),
        left: bar.querySelector(".tp-left").textContent,
        status: bar.querySelector(".tp-status").textContent,
        auto: api.notesAutoScrolling()
      };
    }`);
    if (first.phase !== "manual") return `choosing By hand left it ${first.phase}`;
    if (first.moved !== 0) return `the text moved ${first.moved}px by itself`;
    if (!first.band || first.overlay !== "1") return `the band is not up (band ${first.band}, opacity ${first.overlay})`;
    if (!first.type) return "the teleprompter's type was taken off";
    if (first.play || first.slower) return "▶ or the speed buttons still show, with nothing to play";
    if (!first.settings || !first.close) return "⚙ or ✕ is gone";
    if (!/left/.test(first.left)) return `no time left on the bar ("${first.left}")`;
    if (first.auto) return "notesAutoScrolling() is on, so the reading speed would not learn from this";
    // A wheel is the reader scrolling: it moves the text and pauses nothing.
    const box = await page.evaluate(`() => { const r = document.getElementById("notesView").getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; }`);
    const top0 = await page.evaluate(`() => document.getElementById("notesView").scrollTop`);
    await page.call("Input.dispatchMouseEvent", { type: "mouseWheel", x: box.x, y: box.y, deltaX: 0, deltaY: 400 });
    await sleep(600);
    const after = await page.evaluate(`() => { const view = document.getElementById("notesView"); return { top: view.scrollTop, max: view.scrollHeight - view.clientHeight, line: parseFloat(getComputedStyle(view).lineHeight), phase: window.__recall.api.teleprompterSnapshot().phase }; }`);
    // Two lines down, the second landing on the band: from where playing left the text,
    // which is rarely a line on the band, that is one line and a bit to two.
    const moved = after.top - top0;
    if (!(moved > after.line && moved < after.line * 2 + 6)) return `the wheel moved the text ${moved}px (from ${top0} of ${after.max}, ${after.line}px lines)`;
    if (after.phase !== "manual") return `the wheel left it ${after.phase}`;
    // Space is the browser's again, not ▶.
    await key(" ", "Space", 32);
    if ((await snap()).phase !== "manual") return "Space started it while scrolling by hand";
    return null;
  });

  await check("By hand is kept for the next session, and By itself comes back paused, ▶ to press", async () => {
    const seen = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      api.exitTeleprompter();
      await settle(200);
      api.toggleTeleprompter();
      await settle(400);
      const again = api.teleprompterSnapshot();
      const count = document.querySelector(".tp-countdown")?.hidden === false;
      return { phase: again.phase, scroll: again.settings.scroll, count };
    }`);
    if (seen.phase !== "manual" || seen.scroll !== "manual") return `a new session started ${seen.phase} (scroll: ${seen.scroll})`;
    if (seen.count) return "a countdown showed, with nothing to count down to";
    await setSetting("scroll", "auto");
    await sleep(300);
    const back = await page.evaluate(`async () => {
      const view = document.getElementById("notesView");
      const before = view.scrollTop;
      await window.__recall.settle(800);
      const play = document.querySelector(".tp-bar .tp-play");
      return { phase: window.__recall.api.teleprompterSnapshot().phase, moved: view.scrollTop - before, play: play.getBoundingClientRect().width > 0 };
    }`);
    if (back.phase !== "paused") return `By itself left it ${back.phase}`;
    if (back.moved) return `the text moved ${back.moved}px before ▶ was pressed`;
    if (!back.play) return "no ▶ to press";
    return null;
  });

  await check("the time left is what the run then takes, on a note of lists, tables and code", async () => {
    const words = await page.evaluate(`async (fixture) => {
      const { api, settle } = window.__recall;
      api.exitTeleprompter();
      await settle(200);
      api.state.notes = fixture;
      api.setNotesScrolledSource(null);
      await api.renderNotesView();
      await settle(600);
      document.getElementById("notesView").scrollTop = 0;
      await settle(300);
      api.toggleTeleprompter();
      await settle(300);
      return document.getElementById("notesView").textContent.split(/\\s+/).filter(Boolean).length;
    }`, MIXED_FIXTURE);
    await setSetting("wpm", 3000);
    await page.evaluate(`() => window.__recall.api.resumeTeleprompter()`);
    await waitPhase("playing", 3000);
    await sleep(12000);
    const estimates = [];
    const texts = new Set();
    const first = await snap();
    const estimate = first.leftMs;
    const started = Date.now();
    for (;;) {
      const now = await snap();
      if (now.phase === "ended") break;
      if (Number.isFinite(now.leftMs)) estimates.push({ at: Date.now() - started, ms: now.leftMs });
      texts.add(await page.evaluate(`() => document.querySelector(".tp-left").textContent`));
      if (Date.now() - started > 180000) return "the note never reached its end";
      await sleep(500);
    }
    const actual = Date.now() - started;
    const error = (estimate - actual) / actual;
    let rises = 0;
    for (let i = 1; i < estimates.length; i += 1) if (estimates[i].ms > estimates[i - 1].ms * 1.1 + 1000) rises += 1;
    // Halfway, with more of the note seen, it should be closer still.
    const half = estimates.reduce((best, entry) => (Math.abs(entry.at - actual / 2) < Math.abs(best.at - actual / 2) ? entry : best), estimates[0]);
    const halfError = half ? (half.ms - (actual - half.at)) / (actual - half.at) : NaN;
    console.log(`        time left: said ${(estimate / 1000).toFixed(1)}s, took ${(actual / 1000).toFixed(1)}s (${(error * 100).toFixed(1)}%); halfway ${(halfError * 100).toFixed(1)}%; ${words} words on screen`);
    if (!Number.isFinite(estimate)) return "no estimate while playing";
    if (Math.abs(error) > 0.15) return `said ${(estimate / 1000).toFixed(1)}s left, it took ${(actual / 1000).toFixed(1)}s`;
    if (!(Math.abs(halfError) <= 0.1)) return `halfway it said ${(half.ms / 1000).toFixed(1)}s left, with ${((actual - half.at) / 1000).toFixed(1)}s to go`;
    if (rises) return `the estimate went back up ${rises} time(s) along the way`;
    // Shown as a clock that ticks: m:ss, a new reading every second or so,
    // and going down by about a second a second.
    const shownTexts = [...texts].filter(Boolean);
    const badText = shownTexts.find((text) => !/^\d+:\d\d(:\d\d)? left$/.test(text));
    if (badText) return `the bar said "${badText}", not m:ss left`;
    if (shownTexts.length < (actual / 1000) * 0.6) return `only ${shownTexts.length} different times shown over ${(actual / 1000).toFixed(0)}s`;
    const drops = [];
    for (let i = 1; i < estimates.length; i += 1) {
      drops.push((estimates[i - 1].ms - estimates[i].ms) / (estimates[i].at - estimates[i - 1].at));
    }
    const medianDrop = [...drops].sort((a, b) => a - b)[drops.length >> 1];
    console.log(`        shown as ${shownTexts.slice(0, 3).join(", ")} …; it went down ${medianDrop.toFixed(2)}s a second`);
    if (!(medianDrop > 0.8 && medianDrop < 1.25)) return `the time left went down ${medianDrop.toFixed(2)}s a second, not about one`;
    return null;
  });

  await check("paused, the time left holds still; played, it counts down again", async () => {
    // On a note of prose, where the estimate settles within seconds: what is
    // asked here is the clock, not how soon a note of tables is learned.
    await page.evaluate(`async (fixture) => {
      const { api, settle } = window.__recall;
      api.exitTeleprompter();
      await settle(200);
      api.state.notes = fixture;
      api.setNotesScrolledSource(null);
      await api.renderNotesView();
      await settle(600);
      document.getElementById("notesView").scrollTop = 0;
      await settle(300);
      api.toggleTeleprompter();
      await settle(300);
    }`, FIXTURE);
    await setSetting("wpm", 300);
    await setSetting("autoResume", 0);
    await page.evaluate(`() => window.__recall.api.resumeTeleprompter()`);
    await waitPhase("playing", 5000);
    // Long enough for the first exact readings: the first of them corrects
    // the estimate made before any, and that correction is eased into.
    await sleep(12000);
    await key(" ", "Space", 32);
    await sleep(600);
    const a = await snap();
    await sleep(3000);
    const b = await snap();
    await key(" ", "Space", 32);
    await waitPhase("playing", 3000);
    await sleep(3000);
    const c = await snap();
    if (a.phase !== "paused") return `Space left it ${a.phase}`;
    if (!Number.isFinite(a.leftMs) || !Number.isFinite(c.leftMs)) return `no time left (${a.leftMs}, ${c.leftMs})`;
    if (Math.abs(a.leftMs - b.leftMs) > 500) return `paused, it went from ${(a.leftMs / 1000).toFixed(1)}s to ${(b.leftMs / 1000).toFixed(1)}s`;
    if (!(b.leftMs - c.leftMs > 1500)) return `played for 3s, it went from ${(b.leftMs / 1000).toFixed(1)}s to ${(c.leftMs / 1000).toFixed(1)}s`;
    return null;
  });

  // ── One time left, and the reading log ──────────────────────────────────
  // "Why are there two conflicting times left? I need only one accurate time
  // left." With the progress row on, it is the one place a time left is shown:
  // the teleprompter's own figure while it plays, the bar's slot left empty.
  // The log is rows now (src/stats/reading-log-live.js), added up per chapter
  // into records; `saves` counts the file saves asked for, which reading must
  // never do.
  const LOG_TOTALS_SRC = `() => {
    const log = window.__recall.api.openFileLog();
    const records = log?.parts?.notes?.records || [];
    const sum = { ms: 0, tpMs: 0, units: 0, tpUnits: 0, done: 0, keys: records.map((r) => r.key), outbox: window.__recall.api.readOutbox().rows.length };
    for (const record of records) {
      sum.ms += record.handMs; sum.tpMs += record.tpMs; sum.units += record.handUnits; sum.tpUnits += record.tpUnits;
      if (record.finishedAt) sum.done += 1;
    }
    return sum;
  }`;
  const logTotals = () => page.evaluate(LOG_TOTALS_SRC);

  await check("with the progress row on, it alone shows the time left — the teleprompter's, ticking — and the log gains the time played", async () => {
    await page.evaluate(`async (fixture) => {
      const { api, settle } = window.__recall;
      api.exitTeleprompter();
      await settle(200);
      api.state.notes = fixture;
      api.setNotesScrolledSource(null);
      await api.renderNotesView();
      await settle(600);
      document.getElementById("notesView").scrollTop = 0;
      await settle(300);
      api.setReadingProgressShown(true);
      api.toggleTeleprompter();
      await settle(300);
    }`, TEXT_MIX_FIXTURE);
    await setSetting("wpm", 600);
    const before = await logTotals();
    await page.evaluate(`() => window.__recall.api.resumeTeleprompter()`);
    await waitPhase("playing", 5000);
    await sleep(9000);
    const seen = await page.evaluate(`() => {
      const { api } = window.__recall;
      const row = document.querySelector("#notesStage > .reading-progress");
      return {
        bar: document.querySelector(".tp-bar .tp-left").textContent,
        row: row && !row.hidden ? row.querySelector(".reading-progress-left").textContent : null,
        title: row?.querySelector(".reading-progress-label")?.title || "",
        basis: api.readingTimeLeft()?.basis,
        leftMs: api.teleprompterSnapshot().leftMs
      };
    }`);
    await key(" ", "Space", 32);
    await sleep(600);
    const after = await logTotals();
    const exitedBar = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      api.setReadingProgressShown(false);
      await settle(400);
      return document.querySelector(".tp-bar .tp-left").textContent;
    }`);
    if (seen.bar) return `the bar still says "${seen.bar}" with the row on`;
    if (seen.row == null) return "the progress row is not shown";
    const clock = /^(?:(\d+):)?(\d+):(\d\d) left$/.exec(seen.row);
    if (!clock) return `the row says "${seen.row}", not m:ss left`;
    if (seen.basis !== "teleprompter") return `the row's time left came from "${seen.basis}"`;
    const rowMs = ((Number(clock[1] || 0) * 60 + Number(clock[2])) * 60 + Number(clock[3])) * 1000;
    if (!(Math.abs(rowMs - seen.leftMs) <= 2500)) return `the row says ${seen.row}, the teleprompter ${(seen.leftMs / 1000).toFixed(1)}s`;
    if (!/teleprompter/.test(seen.title)) return `the row's tooltip does not say where the time comes from: "${seen.title}"`;
    const played = after.tpMs - before.tpMs;
    console.log(`        row ${seen.row}, teleprompter ${(seen.leftMs / 1000).toFixed(1)}s; logged ${(played / 1000).toFixed(1)}s and ${Math.round(after.tpUnits - before.tpUnits)} words played, in ${after.keys.length} chapter(s)`);
    if (!(played >= 6000 && played <= 11000)) return `about 9s played, the log gained ${(played / 1000).toFixed(1)}s of teleprompter`;
    if (!(after.tpUnits - before.tpUnits > 20)) return `the log gained ${after.tpUnits - before.tpUnits} words played`;
    // The heartbeat may count the moment after the pause as reading by hand;
    // nine seconds of play counted twice would be more than one beat.
    if (after.ms - before.ms > 5000) return `teleprompter time was logged as by hand too (${after.ms - before.ms}ms)`;
    if (!/^\d+:\d\d(:\d\d)? left$/.test(exitedBar)) return `with the row off again, the bar says "${exitedBar}"`;
    return null;
  });

  await check("read by hand, the log gains each chapter's time, marks one finished, then gives the time left at this file's pace; pressing the row opens the Reading log", async () => {
    const seen = await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      api.exitTeleprompter();
      await settle(300);
      api.setReadingProgressShown(true);
      const view = document.getElementById("notesView");
      view.scrollTop = 0;
      await settle(400);
      const before = api.openFileLog();
      // Read the first two sections by hand, a line or so at a time — slower
      // than a jump (isReadingJump) — with a quarter of a minute of reading
      // counted at every step (what the heartbeat counts).
      const h2s = [...view.querySelectorAll("h2")];
      const target = h2s[2].offsetTop - view.clientHeight * 0.2;
      let steps = 0;
      while (view.scrollTop < target && steps < 160) {
        view.scrollTop += 30;
        await settle(400);
        api.tickReadingProgress(15000);
        steps += 1;
      }
      await settle(300);
      const time = api.readingTimeLeft();
      const reading = api.currentReading();
      const row = document.querySelector("#notesStage > .reading-progress");
      const rowText = row.querySelector(".reading-progress-left").textContent;
      row.click();
      await settle(400);
      const modal = document.getElementById("readingLogModal");
      const rows = modal ? [...modal.querySelectorAll(".reading-log-row")] : [];
      const out = {
        steps,
        basis: time?.basis,
        leftMs: time?.leftMs,
        remaining: reading ? reading.total - reading.pos : null,
        rowText,
        open: modal?.hidden === false,
        modalOpen: api.anyModalOpen ? api.anyModalOpen() : null,
        rows: rows.length,
        done: rows.filter((r) => r.classList.contains("is-done")).length,
        here: rows.filter((r) => r.classList.contains("is-here")).map((r) => r.querySelector(".reading-log-row-title").textContent),
        first: rows[0]?.textContent.replace(/\\s+/g, " ").trim(),
        totals: [...(modal?.querySelectorAll(".reading-log-totals > div") || [])].map((d) => d.textContent).join(" | ")
      };
      api.closeReadingLog();
      api.setReadingProgressShown(false);
      return out;
    }`);
    const log = await logTotals();
    console.log(`        ${seen.steps} steps; row "${seen.rowText}" (${seen.basis}); ${seen.rows} rows, ${seen.done} finished, here: ${seen.here.join(" / ")}`);
    console.log(`        first row: ${seen.first}`);
    if (!(log.ms >= 5 * 60000)) return `only ${(log.ms / 60000).toFixed(1)} min by hand in the log`;
    if (!(log.units > 0)) return "no words read by hand in the log";
    if (seen.basis !== "file") return `after ${(log.ms / 60000).toFixed(0)} min logged, the time left still came from "${seen.basis}"`;
    const expected = seen.remaining * (log.ms / log.units);
    if (!(Math.abs(seen.leftMs - expected) <= expected * 0.02 + 1000)) return `the time left was ${(seen.leftMs / 1000).toFixed(0)}s, the file's pace says ${(expected / 1000).toFixed(0)}s`;
    if (!/ left$/.test(seen.rowText) || /^\d+:\d\d/.test(seen.rowText)) return `by hand, the row says "${seen.rowText}"`;
    if (!seen.open) return "pressing the row did not open the Reading log";
    if (seen.rows < 12) return `the Reading log has ${seen.rows} rows for 12 sections`;
    if (!(seen.done >= 1)) return "no chapter was marked finished after reading past its end";
    if (seen.here.length !== 1) return `${seen.here.length} rows are marked as where you are`;
    if (!/min/.test(seen.first || "")) return `the first row shows no time: "${seen.first}"`;
    if (!/words a minute/.test(seen.totals || "")) return `the totals show no pace: "${seen.totals}"`;
    return null;
  });

  // ── Desktop: the keys and the wheel move the text a line at a time ──────
  await page.goto(`${server.base}/index.html`);
  await page.evaluate(SETUP_SRC, API_SRC, FIXTURE);

  // Where the line nearest the band sits against it: 0 when one is on it. The
  // same measure the session steps by — a line's middle against the middle of
  // the band's first whole line.
  const ON_BAND_SRC = `() => {
    const view = document.getElementById("notesView");
    const overlay = document.querySelector("#notesStage > .tp-overlay");
    const s = window.__recall.api.teleprompterSnapshot();
    const bandTop = parseFloat(overlay.style.getPropertyValue("--tp-band-top"));
    const bandHeight = parseFloat(overlay.style.getPropertyValue("--tp-band-height"));
    const line = parseFloat(getComputedStyle(view).lineHeight);
    const whole = Math.max(1, Math.floor(s.settings.bandSize));
    const box = view.getBoundingClientRect();
    const mid = box.top + bandTop + Math.max(0, (bandHeight - whole * line) / 2) + line / 2;
    const p = [...view.querySelectorAll("p")].find((n) => { const r = n.getBoundingClientRect(); return r.top <= mid && r.bottom >= mid; });
    let off = null;
    if (p) {
      const range = document.caretRangeFromPoint(p.getBoundingClientRect().left + 4, mid);
      if (range && range.startContainer.nodeType === 3) {
        const at = Math.min(range.startOffset, range.startContainer.length - 1);
        range.setStart(range.startContainer, at);
        range.setEnd(range.startContainer, at + 1);
        const rect = range.getClientRects()[0];
        if (rect) off = (rect.top + rect.bottom) / 2 - mid;
      }
    }
    return { off, line, top: view.scrollTop, font: parseFloat(getComputedStyle(view).fontSize), wpm: s.wpm, phase: s.phase };
  }`;
  const onBand = () => page.evaluate(ON_BAND_SRC);
  const clickAt = async (selector) => {
    const p = await page.evaluate(`() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; }`);
    await page.call("Input.dispatchMouseEvent", { type: "mousePressed", x: p.x, y: p.y, button: "left", buttons: 1, clickCount: 1 });
    await page.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: p.x, y: p.y, button: "left", buttons: 0, clickCount: 1 });
    await sleep(250);
  };
  const wheelAt = async (deltaY) => {
    const p = await page.evaluate(`() => { const r = document.getElementById("notesView").getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height * 0.7) }; }`);
    await page.call("Input.dispatchMouseEvent", { type: "mouseWheel", x: p.x, y: p.y, deltaX: 0, deltaY });
    await sleep(400);
  };

  await check("↓ and ↑ move the text a line and land one on the band, whatever has the focus", async () => {
    await page.evaluate(`async () => {
      const { api, settle } = window.__recall;
      document.getElementById("notesView").scrollTop = 1500;
      await settle(200);
      api.toggleTeleprompter();
      await settle(300);
    }`);
    await setSetting("scroll", "auto");
    await clickAt("#notesView");
    await sleep(300);
    const problems = [];
    const stepAndLook = async (label, keyName, code, keyCode) => {
      const before = await onBand();
      await key(keyName, code, keyCode);
      await sleep(400);
      const after = await onBand();
      const moved = after.top - before.top;
      const want = keyName === "ArrowDown" ? 1 : -1;
      if (after.font !== before.font) problems.push(`${label}: the type went ${before.font} → ${after.font}px`);
      if (after.wpm !== before.wpm) problems.push(`${label}: the speed went ${before.wpm} → ${after.wpm}`);
      if (!(moved * want > after.line * 0.3 && moved * want < after.line * 2.6)) problems.push(`${label}: moved ${moved}px for a ${after.line}px line`);
      if (after.off == null || Math.abs(after.off) > 1.5) problems.push(`${label}: the nearest line is ${after.off}px off the band`);
    };
    // The press paused the text wherever it was, between two lines as often
    // as not, and ↓ from there goes to the next line, however near: one first
    // to land a line on the band, so the steps measured are whole lines.
    await key("ArrowDown", "ArrowDown", 40);
    await sleep(400);
    await stepAndLook("paused, ↓", "ArrowDown", "ArrowDown", 40);
    await stepAndLook("paused, ↓ again", "ArrowDown", "ArrowDown", 40);
    await stepAndLook("paused, ↑", "ArrowUp", "ArrowUp", 38);
    // A press on A+ leaves no focus on it to take the keys.
    await clickAt(".tp-bar .tp-bigger");
    await sleep(300);
    await stepAndLook("after A+", "ArrowDown", "ArrowDown", 40);
    // Nor does a drag of a slider with the mouse.
    await clickAt(".tp-bar .tp-settings");
    await clickAt('[data-tp-range="lineHeight"]');
    await sleep(300);
    const focus = await page.evaluate(`() => document.activeElement?.dataset?.tpRange || ""`);
    if (focus) problems.push(`the ${focus} slider kept the focus after the mouse let go`);
    await stepAndLook("after the Spacing slider", "ArrowDown", "ArrowDown", 40);
    await clickAt(".tp-sheet-close");
    return problems.length ? problems.join("; ") : null;
  });

  await check("playing, ↓ steps a line and it carries on playing", async () => {
    await page.evaluate(`() => window.__recall.api.resumeTeleprompter()`);
    await waitPhase("playing", 3000);
    await sleep(700);
    const before = await onBand();
    await key("ArrowDown", "ArrowDown", 40);
    await sleep(60);
    const after = await onBand();
    if (after.phase !== "playing") return `↓ left it ${after.phase}`;
    if (!(after.top - before.top > after.line * 0.3)) return `↓ moved it ${after.top - before.top}px while playing`;
    return null;
  });

  await check("a click of a mouse wheel moves two whole lines onto the band; a trackpad's scroll is left to the browser", async () => {
    await page.evaluate(`() => window.__recall.api.pauseTeleprompter("button")`);
    await sleep(500);
    const problems = [];
    for (const deltaY of [100, 100, -100]) {
      const before = await onBand();
      await wheelAt(deltaY);
      const after = await onBand();
      const moved = (after.top - before.top) * Math.sign(deltaY);
      if (!(moved > after.line * 1.3 && moved < after.line * 3.6)) problems.push(`a click of ${deltaY} moved ${moved}px for a ${after.line}px line`);
      if (after.off == null || Math.abs(after.off) > 1.5) problems.push(`after a click of ${deltaY} the nearest line is ${after.off}px off the band`);
    }
    // A trackpad's wheel events carry precise pixels, which DevTools cannot
    // send (every wheel it sends is a mouse's click): one made in the page,
    // which no browser scrolls by, shows whether the session took it.
    const trackpad = await page.evaluate(`() => {
      const view = document.getElementById("notesView");
      const before = view.scrollTop;
      const event = new WheelEvent("wheel", { deltaY: 7, deltaMode: 0, bubbles: true, cancelable: true });
      view.dispatchEvent(event);
      return { taken: event.defaultPrevented, moved: view.scrollTop - before, legacy: event.wheelDeltaY };
    }`);
    await sleep(300);
    if (trackpad.taken || trackpad.moved) problems.push(`a trackpad's 7px was taken as a click (${JSON.stringify(trackpad)})`);
    return problems.length ? problems.join("; ") : null;
  });

  await check("By hand: Space and PageDown turn a screen and land a line on the band; ↓ still steps a line", async () => {
    await setSetting("scroll", "manual");
    await clickAt("#notesView");
    await sleep(300);
    const problems = [];
    for (const [label, keyName, code, keyCode, modifiers, sign] of [
      ["Space", " ", "Space", 32, 0, 1], ["PageDown", "PageDown", "PageDown", 34, 0, 1], ["Shift+Space", " ", "Space", 32, 8, -1]
    ]) {
      const before = await onBand();
      await key(keyName, code, keyCode, modifiers);
      await sleep(700);
      const after = await onBand();
      const moved = (after.top - before.top) * sign;
      if (after.phase !== "manual") problems.push(`${label} left it ${after.phase}`);
      if (!(moved > 300)) problems.push(`${label} moved ${after.top - before.top}px`);
      if (after.off == null || Math.abs(after.off) > 1.5) problems.push(`after ${label} the nearest line is ${after.off}px off the band`);
    }
    const before = await onBand();
    await key("ArrowDown", "ArrowDown", 40);
    await sleep(400);
    const after = await onBand();
    if (!(after.top > before.top) || after.off == null || Math.abs(after.off) > 1.5) problems.push(`By hand, ↓ moved ${after.top - before.top}px and left a line ${after.off}px off`);
    await setSetting("scroll", "auto");
    await page.evaluate(`() => window.__recall.api.exitTeleprompter()`);
    return problems.length ? problems.join("; ") : null;
  });

  // ── The words a minute it says, on every screen ────────────────────────
  //
  // The same 600 wpm on a phone (a slow one: the CPU throttled four times), a
  // tablet and a desktop, counted the reader's way and not the session's: the
  // moment each block's top crosses the middle of the band, and the words of
  // the blocks between the first such moment and the last, over the time
  // between them. Whole blocks, so no guess at where in a line the band is.
  // On a note of paragraphs: the speed is one steady pace, so many of the
  // paragraphs' lines a minute, so a list or a quotation passes in fewer
  // words a minute and paragraphs read at the words a minute set.
  // The speed used to come from the density of the whole screen, from its top
  // edge down — text read a minute ago, and more or less of it by the size of
  // the screen — and this note read 8–10% slow on a phone and a tablet and
  // right on a desktop.
  const WPM_CHECKED = 600;
  const WPM_TOLERANCE = 0.08;
  const PROFILES = [
    { name: "phone", metrics: { width: 390, height: 844, deviceScaleFactor: 3, mobile: true }, cpu: 4 },
    { name: "tablet", metrics: { width: 820, height: 1180, deviceScaleFactor: 2, mobile: true }, cpu: 1 },
    { name: "desktop", metrics: { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, cpu: 1 }
  ];

  const CROSSINGS_SRC = `async (ms, section) => {
    const view = document.getElementById("notesView");
    const TEXT = "p, ul, ol, dl, blockquote, h1, h2, h3, h4, h5, h6";
    const blocks = [...view.querySelectorAll(":scope > *, :scope > .notes-chunk > *")].filter((node) => !node.classList.contains("notes-chunk"));
    const words = (node) => {
      if (!node.matches(TEXT)) return 0;
      const copy = node.cloneNode(true);
      copy.querySelectorAll(".katex-mathml, [aria-hidden='true'], [hidden]").forEach((n) => n.remove());
      return (copy.textContent.match(/\\S+/g) || []).length;
    };
    const crossings = [];
    let last = -1;
    await new Promise((resolve) => {
      const t0 = performance.now();
      const frame = (now) => {
        const band = document.querySelector(".tp-band").getBoundingClientRect();
        const y = band.top + band.height / 2;
        // The first block whose top is still below the band.
        let lo = 0;
        let hi = blocks.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (blocks[mid].getBoundingClientRect().top > y) hi = mid;
          else lo = mid + 1;
        }
        if (last >= 0 && lo !== last) crossings.push([now, lo]);
        last = lo;
        if (now - t0 < ms) requestAnimationFrame(frame);
        else resolve();
      };
      requestAnimationFrame(frame);
    });
    if (crossings.length < 2) return { error: "only " + crossings.length + " block(s) crossed the band" };
    let [ta, from] = crossings[0];
    let [tb, to] = crossings[crossings.length - 1];
    let n = 0;
    if (section) {
      // The block whose top has just crossed is the one before the first
      // still below the band.
      const heads = crossings.filter(([, lo]) => blocks[lo - 1]?.matches(section));
      if (heads.length < 2) return { error: "only " + heads.length + " section heading(s) crossed the band" };
      [ta, from] = heads[0];
      [tb, to] = heads[heads.length - 1];
      for (let i = from - 1; i < to - 1; i += 1) n += words(blocks[i]);
    } else {
      for (let i = from; i < to; i += 1) n += words(blocks[i]);
    }
    return { wpm: n / ((tb - ta) / 60000), words: n, seconds: (tb - ta) / 1000, phase: window.__recall.api.teleprompterSnapshot()?.phase };
  }`;

  // A fresh page on `profile`, the fixture opened, the teleprompter started
  // from the twentieth paragraph at WPM_CHECKED with no countdown, and the
  // words a minute read off it once it is up to speed. `stallMs`: a task that
  // blocks the page that long every `stallEveryMs`, as a slow phone's layout does.
  async function readWpm(profile, fixture, { stallMs = 0, stallEveryMs = 1000, ms = 25000, section = null } = {}) {
    await page.call("Emulation.setCPUThrottlingRate", { rate: 1 });
    await page.call("Emulation.setDeviceMetricsOverride", profile.metrics);
    await page.call("Emulation.setTouchEmulationEnabled", { enabled: profile.metrics.mobile, maxTouchPoints: profile.metrics.mobile ? 5 : 1 });
    await page.goto(`${server.base}/index.html`);
    await page.evaluate(`() => localStorage.setItem("recall:teleprompter-v1", JSON.stringify({ wpm: ${WPM_CHECKED}, countdown: 0 }))`);
    await page.goto(`${server.base}/index.html`);
    await page.evaluate(SETUP_SRC, API_SRC, fixture);
    await page.evaluate(`() => {
      const view = document.getElementById("notesView");
      const p = view.querySelectorAll("p")[20];
      view.scrollTop += p.getBoundingClientRect().top - view.getBoundingClientRect().top - 100;
    }`);
    await sleep(300);
    await page.call("Emulation.setCPUThrottlingRate", { rate: profile.cpu });
    await page.evaluate(`(stallMs, everyMs) => {
      window.__recall.api.toggleTeleprompter();
      if (stallMs) window.__stall = setInterval(() => { const t = performance.now(); while (performance.now() - t < stallMs) { /* busy */ } }, everyMs);
    }`, stallMs, stallEveryMs);
    await sleep(3000);
    const read = await page.evaluate(CROSSINGS_SRC, ms, section);
    await page.evaluate(`() => { clearInterval(window.__stall); window.__recall.api.exitTeleprompter(); }`);
    await page.call("Emulation.setCPUThrottlingRate", { rate: 1 });
    return read;
  }

  function wpmProblem(label, read) {
    if (read.error) return `${label}: ${read.error}`;
    if (read.phase !== "playing") return `${label}: it was ${read.phase} by the end`;
    const off = read.wpm / WPM_CHECKED - 1;
    console.log(`        ${label}: ${read.wpm.toFixed(0)} wpm read for ${WPM_CHECKED} set (${(off * 100).toFixed(1)}%), ${read.words} words in ${read.seconds.toFixed(1)}s`);
    return Math.abs(off) > WPM_TOLERANCE ? `${label} read ${read.wpm.toFixed(0)} wpm for ${WPM_CHECKED} set` : null;
  }

  await check("the words a minute set are the words a minute read, on a phone, a tablet and a desktop", async () => {
    const problems = [];
    const rates = [];
    for (const profile of PROFILES) {
      // In prose: the speed is so many lines a minute, the lines of the note's
      // paragraphs, so a list or a heading passes at the same pace with fewer
      // words in it (see "the same words a minute is the same speed wherever
      // it starts" for a note of every kind of block).
      const read = await readWpm(profile, FIXTURE, { ms: 30000 });
      problems.push(wpmProblem(profile.name, read));
      if (read.wpm) rates.push(read.wpm);
    }
    const spread = rates.length ? Math.max(...rates) / Math.min(...rates) - 1 : 0;
    if (spread > WPM_TOLERANCE) problems.push(`the same speed read ${rates.map((r) => r.toFixed(0)).join(", ")} wpm across the three`);
    return problems.filter(Boolean).join("; ") || null;
  });

  // ── Shaking ──────────────────────────────────────────────────────────────
  //
  // "Severe shaking … the flow of texts are not smooth": the text stepping
  // back and forth, jumping now and then, surging. Each on a fresh page, with
  // the teleprompter started from the twentieth paragraph and up to speed.
  async function openPlaying(profile, fixture, settings, start = { selector: "p", index: 20 }) {
    await page.call("Emulation.setCPUThrottlingRate", { rate: 1 });
    await page.call("Emulation.setDeviceMetricsOverride", profile.metrics);
    await page.call("Emulation.setTouchEmulationEnabled", { enabled: profile.metrics.mobile, maxTouchPoints: profile.metrics.mobile ? 5 : 1 });
    await page.goto(`${server.base}/index.html`);
    await page.evaluate(`(settings) => localStorage.setItem("recall:teleprompter-v1", JSON.stringify(settings))`, { countdown: 0, ...settings });
    await page.goto(`${server.base}/index.html`);
    await page.evaluate(SETUP_SRC, API_SRC, fixture);
    await page.evaluate(`(selector, index) => {
      const view = document.getElementById("notesView");
      const p = view.querySelectorAll(selector)[index];
      view.scrollTop += p.getBoundingClientRect().top - view.getBoundingClientRect().top - 100;
    }`, start.selector, start.index);
    await sleep(300);
    await page.evaluate(`() => window.__recall.api.toggleTeleprompter()`);
    await sleep(2500);
  }

  // The speed in pixels is one steady pace for the file, so it does not move
  // through headings, lists and quotations.
  // A long frame used to be made up at once, by a nudge of up to a quarter
  // applied the frame it was owed, and the speed followed the density within
  // a second or so: on a phone that drops frames, the text surged after every
  // long one. Measured here on a phone whose frames stall
  // for 450ms every 2.5s: 3.7% within a second before, under 2% now. This is
  // the speed the session SAYS; where the text gets to is in "late frames".
  await check("the speed holds steady through headings, lists and long frames — no surges", async () => {
    await openPlaying(PROFILES[0], TEXT_MIX_FIXTURE, { wpm: 300 });
    const seen = await page.evaluate(`async () => {
      const stall = setInterval(() => { const t = performance.now(); while (performance.now() - t < 450) { /* a long task */ } }, 2500);
      const out = [];
      const t0 = performance.now();
      await new Promise((resolve) => {
        const frame = (now) => {
          out.push([now, window.__recall.api.teleprompterSnapshot().pxPerSecond]);
          if (now - t0 < 15000) requestAnimationFrame(frame);
          else resolve();
        };
        requestAnimationFrame(frame);
      });
      clearInterval(stall);
      const speeds = out.map((sample) => sample[1]);
      const sorted = [...speeds].sort((a, b) => a - b);
      const median = sorted[sorted.length >> 1];
      let perSecond = 0;
      for (let i = 0, j = 0; i < out.length; i += 1) {
        while (out[j][0] < out[i][0] - 1000) j += 1;
        perSecond = Math.max(perSecond, Math.abs(speeds[i] - speeds[j]) / median);
      }
      return { median, perSecond, phase: window.__recall.api.teleprompterSnapshot().phase };
    }`);
    await page.evaluate(`() => window.__recall.api.exitTeleprompter()`);
    console.log(`        ${seen.median.toFixed(1)}px/s; at most ${(seen.perSecond * 100).toFixed(1)}% faster or slower within a second`);
    if (seen.phase !== "playing") return `it was ${seen.phase} by the end`;
    if (seen.perSecond > 0.03) return `the speed changed by ${(seen.perSecond * 100).toFixed(1)}% within a second`;
    return null;
  });

  // "Though I have saved the same speed, it goes slow sometimes and very fast
  // sometimes." The speed used to follow the words at the band — a list, a
  // heading, a short line raced, a dense paragraph crawled. Now it is one
  // pace for the file: on a note of headings, prose, lists and quotations it
  // stays within a few percent the whole way, not only from one second to
  // the next.
  await check("one steady speed through headings, prose, lists and quotations", async () => {
    await openPlaying(PROFILES[0], TEXT_MIX_FIXTURE, { wpm: 300 });
    const seen = await page.evaluate(`async () => {
      const view = document.getElementById("notesView");
      const out = [];
      const t0 = performance.now();
      await new Promise((resolve) => {
        const frame = (now) => {
          out.push([now, view.scrollTop, window.__recall.api.teleprompterSnapshot()]);
          if (now - t0 < 20000) requestAnimationFrame(frame);
          else resolve();
        };
        requestAnimationFrame(frame);
      });
      const speeds = out.map((sample) => sample[2].pxPerSecond);
      const bands = out.map((sample) => sample[2].densityAtBand).filter((d) => d > 0);
      // The distance moved in each second, against the median second's.
      const seconds = [];
      for (let i = 0, j = 0; i < out.length; i += 1) {
        if (out[i][0] - out[j][0] >= 1000) { seconds.push(out[i][1] - out[j][1]); j = i; }
      }
      const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
      const mid = median(speeds);
      const secMid = median(seconds);
      return {
        median: mid,
        spread: (Math.max(...speeds) - Math.min(...speeds)) / mid,
        secondSpread: (Math.max(...seconds) - Math.min(...seconds)) / secMid,
        bandSpread: (Math.max(...bands) - Math.min(...bands)) / median(bands),
        phase: window.__recall.api.teleprompterSnapshot().phase
      };
    }`);
    await page.evaluate(`() => window.__recall.api.exitTeleprompter()`);
    console.log(`        ${seen.median.toFixed(1)}px/s, within ${(seen.spread * 100).toFixed(1)}% over 20s (pixels each second within ${(seen.secondSpread * 100).toFixed(1)}%), while the density at the band varied ${(seen.bandSpread * 100).toFixed(0)}%`);
    if (seen.phase !== "playing") return `it was ${seen.phase} by the end`;
    if (seen.spread > 0.08) return `the speed varied ${(seen.spread * 100).toFixed(1)}% over 20s`;
    if (seen.secondSpread > 0.15) return `the pixels moved in a second varied ${(seen.secondSpread * 100).toFixed(1)}%`;
    return null;
  });

  // "For the same wpm scrolling is too fast and sometimes too slow and
  // changing wpm doesn't seem to matter much." The speed came from the
  // density of the screen it started on, counted as three screens read, and
  // drifted after it with everything that passed: started on a heading and a
  // list, the prose after them ran two or three times too fast. Now it is the
  // words a paragraph packs, so it is the same wherever the reader starts —
  // on a heading, a list, a quotation or a paragraph — and stays put.
  // (Those paragraphs are all alike; "a note of unlike chapters" is the note
  // where the paragraphs themselves differ.)
  await check("the same words a minute is the same speed wherever it starts, and stays it", async () => {
    const problems = [];
    for (const profile of [PROFILES[0], PROFILES[2]]) {
      const speeds = [];
      for (const start of [
        { selector: "h2", index: 4 }, { selector: "ul", index: 4 }, { selector: "blockquote", index: 4 }, { selector: "p", index: 13 }
      ]) {
        await openPlaying(profile, TEXT_MIX_FIXTURE, { wpm: 300 }, start);
        const first = (await snap()).pxPerSecond;
        await sleep(8000);
        const later = (await snap()).pxPerSecond;
        await page.evaluate(`() => window.__recall.api.exitTeleprompter()`);
        speeds.push([start.selector, first, later]);
        if (Math.abs(later / first - 1) > 0.03) {
          problems.push(`${profile.name}, from a ${start.selector}: ${first.toFixed(1)} → ${later.toFixed(1)}px/s in 8s`);
        }
      }
      const firsts = speeds.map(([, first]) => first);
      const spread = Math.max(...firsts) / Math.min(...firsts) - 1;
      console.log(`        ${profile.name}: ${speeds.map(([what, first, later]) => `${what} ${first.toFixed(1)}→${later.toFixed(1)}`).join(", ")} px/s (${(spread * 100).toFixed(1)}% apart)`);
      if (spread > 0.05) problems.push(`${profile.name}: 300 wpm was ${firsts.map((v) => v.toFixed(1)).join(", ")}px/s by where it started`);
    }
    return problems.join("; ") || null;
  });

  // ...and a step of the speed is that step, at once: 10% more words a minute
  // is 10% faster, twice as many twice as fast.
  await check("the speed in pixels is in proportion to the words a minute", async () => {
    await openPlaying(PROFILES[0], TEXT_MIX_FIXTURE, { wpm: 200 }, { selector: "ul", index: 4 });
    const at = async (wpm) => {
      await page.evaluate(`(wpm) => {
        const box = document.querySelector('[data-tp-number="wpm"]');
        if (box) { box.value = String(wpm); box.dispatchEvent(new Event("change", { bubbles: true })); }
      }`, wpm);
      await sleep(400);
      return snap();
    };
    const base = await at(200);
    const step = await at(220);
    const twice = await at(400);
    await page.evaluate(`() => window.__recall.api.exitTeleprompter()`);
    if (base.wpm !== 200 || step.wpm !== 220 || twice.wpm !== 400) return `the speed read ${base.wpm}, ${step.wpm}, ${twice.wpm} wpm`;
    // Without the word clock's nudge for long frames, which eases in its own time.
    const speed = (shot) => shot.pxPerSecond / shot.pace;
    const tenth = speed(step) / speed(base);
    const double = speed(twice) / speed(base);
    console.log(`        200 → 220 → 400 wpm: ${speed(base).toFixed(1)} → ${speed(step).toFixed(1)} → ${speed(twice).toFixed(1)}px/s`);
    if (Math.abs(tenth - 1.1) > 0.015) return `200 → 220 wpm went ${speed(base).toFixed(1)} → ${speed(step).toFixed(1)}px/s`;
    if (Math.abs(double - 2) > 0.04) return `200 → 400 wpm went ${speed(base).toFixed(1)} → ${speed(twice).toFixed(1)}px/s`;
    return null;
  });

  // "It often plays fast and slow." The cases above ask the session how fast
  // it is going; this one looks at the screen. A late frame used to move the
  // text by little more than an ordinary frame's worth, whatever time had
  // passed, and the word clock then sped it up to make that good: with these
  // same frames the text ran at three quarters of the speed set and less, and
  // over it afterwards, while the session said the right speed all along. Now
  // each second of the clock moves the text by a second of the speed set.
  await check("late frames do not change the speed: each second on the screen is the speed set", async () => {
    const problems = [];
    for (const { name, every, late } of [
      { name: "40ms late, one frame in six", every: 6, late: 40 },
      { name: "95ms late, one frame in twenty", every: 20, late: 95 }
    ]) {
      await openPlaying(PROFILES[0], TEXT_MIX_FIXTURE, { wpm: 300 });
      const seen = await page.evaluate(`async (every, late) => {
        const view = document.getElementById("notesView");
        const api = window.__recall.api;
        const start = api.teleprompterSnapshot();
        const set = start.wpm / 60 / start.wordsPerPx;
        const out = [];
        let longest = 0;
        const t0 = performance.now();
        await new Promise((resolve) => {
          const frame = (now) => {
            if (out.length) longest = Math.max(longest, now - out[out.length - 1][0]);
            out.push([now, view.scrollTop + api.teleprompterSnapshot().subPixel]);
            // Busy for the first two thirds, then left alone: slow, and then fast.
            if (out.length % every === 0 && now - t0 < 8000) { const t = performance.now(); while (performance.now() - t < late) { /* late */ } }
            if (now - t0 < 12000) requestAnimationFrame(frame);
            else resolve();
          };
          requestAnimationFrame(frame);
        });
        const seconds = [];
        for (let i = 0, j = 0; i < out.length; i += 1) {
          if (out[i][0] - out[j][0] >= 1000) {
            seconds.push(((out[i][1] - out[j][1]) / ((out[i][0] - out[j][0]) / 1000)) / set);
            j = i;
          }
        }
        return { set, seconds, longest, phase: api.teleprompterSnapshot().phase };
      }`, every, late);
      await page.evaluate(`() => window.__recall.api.exitTeleprompter()`);
      const shares = seen.seconds.map((share) => Math.round(share * 100));
      console.log(`        ${name}: ${seen.set.toFixed(1)}px/s set; each second, percent of it: ${shares.join(" ")}`);
      if (seen.phase !== "playing") problems.push(`${name}: it was ${seen.phase} by the end`);
      if (seen.longest < 30) problems.push(`${name}: no late frame was seen`);
      if (seen.seconds.some((share) => Math.abs(share - 1) > 0.08)) problems.push(`${name}: the text went at ${shares.join(" ")} percent of the speed set`);
    }
    return problems.join("; ") || null;
  });

  // The speed came from the paragraphs on the screen, taken up again at every
  // ▶. In a note whose chapters differ — long prose, dialogue, long technical
  // words — 300 words a minute was 30px/s started in one, 38 in another, and
  // another number after each touch. It is read off the whole note now, the
  // width of a paragraph too: with ◐ Notes → Section lines on, as it is unless
  // turned off, one three sections deep is a good deal narrower than one under
  // a chapter's heading, and a chapter may have no paragraph at all.
  await check("a note of unlike chapters: the same speed from each, and after every pause", async () => {
    const plain = "the of reader follows a line in band while text rises at pace they chose and nothing else on page asks for attention".split(" ");
    const technical = "implementation characteristics approximately representation configuration infrastructure responsibilities internationalization".split(" ");
    const paragraph = (words, count, seed) => `${Array.from({ length: count }, (_, i) => words[(i * 7 + seed) % words.length]).join(" ")} ${seed}.`;
    const note = ["# A book", ...Array.from({ length: 4 }, (_, k) => [
      `## Prose ${k}`, ...Array.from({ length: 12 }, (_, i) => paragraph(plain, 90, k * 100 + i)),
      `## Dialogue ${k}`, ...Array.from({ length: 30 }, (_, i) => paragraph(plain, 12, k * 100 + i + 40)),
      `## Technical ${k}`, ...Array.from({ length: 12 }, (_, i) => paragraph(technical, 40, k * 100 + i + 80)),
      `## Deep ${k}`, "### Within", "#### Further in", ...Array.from({ length: 12 }, (_, i) => paragraph(plain, 70, k * 100 + i + 60)),
      `## Lists ${k}`, ...Array.from({ length: 12 }, (_, i) => [0, 1, 2, 3].map((n) => `- ${paragraph(plain, 9, k * 100 + i + n)}`).join("\n"))
    ]).flat()].join("\n\n");
    const speeds = [];
    const widths = new Set();
    const look = async (where) => {
      const shot = await snap();
      speeds.push({ where, speed: shot.wpm / 60 / shot.wordsPerPx, phase: shot.phase });
      (await page.evaluate(`() => [...document.querySelectorAll("#notesView p")].map((p) => p.clientWidth).filter(Boolean)`))
        .forEach((width) => widths.add(width));
    };
    await openPlaying(PROFILES[0], note, { wpm: 300 }, { selector: "h2", index: 5 });
    await look("Prose 1");
    for (const [index, where] of [[6, "Dialogue 1"], [7, "Technical 1"], [8, "Deep 1"], [9, "Lists 1"]]) {
      await page.evaluate(`async (index) => {
        const { api, settle } = window.__recall;
        api.exitTeleprompter();
        await settle(200);
        const view = document.getElementById("notesView");
        const head = view.querySelectorAll("h2")[index];
        view.scrollTop += head.getBoundingClientRect().top - view.getBoundingClientRect().top - 100;
        await settle(300);
        api.startTeleprompter();
        await settle(900);
      }`, index);
      await look(where);
    }
    for (let i = 0; i < 8; i += 1) {
      await page.evaluate(`async () => {
        const { api, settle } = window.__recall;
        const view = document.getElementById("notesView");
        api.pauseTeleprompter("reader");
        view.scrollTop += view.clientHeight * 2.2;
        await settle(200);
        api.resumeTeleprompter();
        await settle(400);
      }`);
      await look(`pause ${i + 1}`);
    }
    await page.evaluate(`() => window.__recall.api.exitTeleprompter()`);
    const values = speeds.map((entry) => entry.speed);
    const spread = Math.max(...values) / Math.min(...values) - 1;
    console.log(`        ${values.map((value) => value.toFixed(1)).join(" ")}px/s`);
    const stopped = speeds.find((entry) => entry.phase !== "playing");
    if (stopped) return `at ${stopped.where} it was ${stopped.phase}`;
    if (!(Math.max(...widths) - Math.min(...widths) > 30)) return `the paragraphs were all about as wide (${[...widths].join(", ")}px): the sections are not set in`;
    if (!(spread <= 0.02)) return `300 wpm was ${speeds.map((entry) => `${entry.speed.toFixed(1)} (${entry.where})`).join(", ")}`;
    return null;
  });

  // A stall — a span of a long note being built — moves the text on by a tenth
  // of a second's worth and no more. It used to move it by up to a quarter of
  // a second's: a lurch.
  await check("a stall is not a jump: the text moves on by a tenth of a second's worth at most", async () => {
    await openPlaying(PROFILES[2], FIXTURE, { wpm: 400 });
    const seen = await page.evaluate(`async () => {
      const view = document.getElementById("notesView");
      const out = [];
      const t0 = performance.now();
      setTimeout(() => { const t = performance.now(); while (performance.now() - t < 300) { /* a long task */ } }, 1500);
      await new Promise((resolve) => {
        const frame = (now) => {
          out.push([now, view.scrollTop]);
          if (now - t0 < 3000) requestAnimationFrame(frame);
          else resolve();
        };
        requestAnimationFrame(frame);
      });
      let jump = 0;
      let longest = 0;
      for (let i = 1; i < out.length; i += 1) {
        jump = Math.max(jump, out[i][1] - out[i - 1][1]);
        longest = Math.max(longest, out[i][0] - out[i - 1][0]);
      }
      const rate = (out[out.length - 1][1] - out[0][1]) / ((out[out.length - 1][0] - out[0][0]) / 1000);
      return { jump, longest, rate, phase: window.__recall.api.teleprompterSnapshot().phase };
    }`);
    await page.evaluate(`() => window.__recall.api.exitTeleprompter()`);
    if (seen.phase !== "playing") return `it was ${seen.phase} by the end`;
    if (seen.longest < 250) return `no long frame was seen (the longest was ${Math.round(seen.longest)}ms)`;
    // A tenth of a second at the speed it ran, and a whole pixel for rounding.
    const allowed = seen.rate * 0.11 + 1;
    if (seen.jump > allowed) return `after a ${Math.round(seen.longest)}ms frame the text jumped ${seen.jump.toFixed(1)}px at ${seen.rate.toFixed(0)}px/s`;
    return null;
  });

  // A real phone's scrollTop holds device pixels — Chrome on a 2.625× screen
  // reads 11.047 back for 11 — where the emulated screens these cases run on
  // round to whole CSS pixels. The transform used to be applied only when
  // scrollTop read back the whole number written, so on a real screen it came
  // and went from frame to frame: the text stepping back and forth. Here
  // scrollTop is made to hold thirds of a pixel, as on a 3× phone: the text is
  // then written a device pixel at a time to scrollTop alone, with no
  // transform, never backwards.
  await check("on a screen whose scrollTop holds device pixels, the text moves a device pixel at a time with no transform", async () => {
    await openPlaying(PROFILES[0], FIXTURE, { wpm: 200, scroll: "manual" });
    const seen = await page.evaluate(`async () => {
      const { api } = window.__recall;
      const view = document.getElementById("notesView");
      const native = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
      const ratio = devicePixelRatio;
      let held = native.get.call(view);
      const writes = [];
      Object.defineProperty(view, "scrollTop", {
        configurable: true,
        get() {
          const now = native.get.call(view);
          if (Math.abs(now - held) >= 1) held = now;
          return held;
        },
        set(value) {
          native.set.call(view, value);
          const max = view.scrollHeight - view.clientHeight;
          held = Math.min(max, Math.max(0, Math.round(value * ratio) / ratio));
          writes.push(held);
        }
      });
      try {
        // By itself from here, so the screen is judged from its first write.
        document.querySelector('[data-tp-choice="scroll"][data-tp-choice-value="auto"]')?.click();
        api.resumeTeleprompter();
        await new Promise((resolve) => setTimeout(resolve, 4000));
        const snap = api.teleprompterSnapshot();
        const steps = writes.slice(1).map((value, i) => value - writes[i]);
        return {
          ratio, fraction: snap.fraction, phase: snap.phase, writes: writes.length,
          backwards: steps.filter((step) => step < -0.001).length,
          biggest: Math.max(0, ...steps),
          offGrid: writes.filter((value) => Math.abs(value * ratio - Math.round(value * ratio)) > 0.01).length,
          animations: view.getAnimations().length, willChange: view.style.willChange, translate: getComputedStyle(view).translate
        };
      } finally {
        delete view.scrollTop;
        api.exitTeleprompter();
      }
    }`);
    if (seen.phase !== "playing") return `it was ${seen.phase}`;
    if (seen.fraction !== "native") return `the screen was taken for "${seen.fraction}", not one whose scrollTop holds device pixels`;
    if (seen.writes < 20) return `only ${seen.writes} writes to scrollTop in 4s`;
    if (seen.animations || seen.willChange || (seen.translate && seen.translate !== "none")) return `a transform was used as well: ${JSON.stringify(seen)}`;
    if (seen.backwards) return `${seen.backwards} writes went backwards`;
    if (seen.offGrid) return `${seen.offGrid} writes were not on a device pixel`;
    if (seen.biggest > 2 / seen.ratio + 0.001) return `a write moved the text ${seen.biggest.toFixed(3)}px at once, more than two device pixels`;
    return null;
  });

  // A frame moves the text by the time it took, and only a stall longer than a
  // tenth of a second is cut short (frameMoveSeconds). What that leaves is made
  // up by a nudge nobody sees, so a stall every few seconds — as a slow
  // phone's layout or a span being built makes — still reads at the speed set.
  await check("a slow phone's stalls hardly show in the words a minute read", async () => {
    return wpmProblem("phone, 300ms stall every 4s", await readWpm(PROFILES[0], FIXTURE, { stallMs: 300, stallEveryMs: 4000 }));
  });
} finally {
  client.close();
  launched.close();
  server.proc.kill();
}

console.log(failures.length
  ? `\n${failures.length} of ${ran} teleprompter case(s) failed.`
  : `\n${ran} teleprompter cases, all clean.`);
console.log(`CHECK: ${ran} checks · ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
