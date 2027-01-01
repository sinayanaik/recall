// The dictionary: is it all there, and does it answer for the words on a page?
//
//   node tools/dictionary-check.mjs            (both halves)
//   node tools/dictionary-check.mjs --quick    (no browser)
//
// The first half is Node alone. It reads every file in dictionary/wn31/, so a
// truncated file, a word filed where the app will not look for it, or an edition
// that only two of its three owners agree on fails here rather than as "No entry"
// on somebody's phone. Then what a selection is turned into: the full stop after
// a word, the hyphen a PDF broke it with, the ending to take off.
//
// The second drives the app's own lookup in a browser: kept after the first use
// and answering with the network gone, the online dictionary asked only for what
// is not here and sent only the word, and what is said when nobody can be asked.
// dictionaryapi.dev is played by this file. What it really answers is the one
// thing nothing here can know.

import { spawn } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const QUICK = process.argv.includes("--quick");
let checks = 0;
let failures = 0;
function check(ok, what, detail) {
  checks++;
  if (!ok) failures++;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${what}${ok || detail === undefined ? "" : `\n          ${JSON.stringify(detail).slice(0, 600)}`}`);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const load = (file) => import(path.join(ROOT, file));

// ── The files ──────────────────────────────────────────────────────────────
console.log("── the files ──");
const { baseFormsOf, cleanLookupText, dictionaryShardOf, isLookupText, spellingsOf } = await load("src/dictionary/lookup-text.js");
const DIR = path.join(ROOT, "dictionary/wn31");
const index = JSON.parse(readFileSync(path.join(DIR, "index.json"), "utf8"));
const onDisk = readdirSync(DIR).filter((f) => f.endsWith(".json.gz")).map((f) => f.slice(0, -8)).sort();
check(same(onDisk, Object.keys(index.files).sort()), "index.json lists the files that are there", { disk: onDisk.length, listed: Object.keys(index.files).length });

const shards = {};
const broken = [];
const misfiled = [];
const dangling = [];
const odd = [];
let words = 0;
let bytes = 0;
for (const key of onDisk) {
  const packed = readFileSync(path.join(DIR, `${key}.json.gz`));
  bytes += packed.length;
  if (packed.length !== index.files[key]) broken.push(`${key}: size`);
  try { shards[key] = JSON.parse(gunzipSync(packed)); } catch (error) { broken.push(`${key}: ${error.message}`); shards[key] = {}; }
}
const row = (word) => shards[dictionaryShardOf(word)]?.[word];
for (const [key, entries] of Object.entries(shards)) {
  for (const [word, value] of Object.entries(entries)) {
    if (dictionaryShardOf(word) !== key) misfiled.push(word);
    const bases = typeof value === "string" ? [value] : value.slice(1).filter((v) => typeof v === "string");
    for (const base of bases) if (!Array.isArray(row(base))) dangling.push(`${word} → ${base}`);
    if (typeof value === "string") continue;
    words++;
    const senses = value.slice(1).filter(Array.isArray);
    if (!senses.length || senses.some(([pos, meaning]) => !"nvar".includes(pos) || !meaning)) odd.push(word);
  }
}
check(!broken.length, "every one unpacks, at the size it is listed with", broken.slice(0, 5));
check(!misfiled.length, "every word is in the file the app looks for it in", misfiled.slice(0, 5));
check(!dangling.length, "every irregular form points at a word that is there", dangling.slice(0, 5));
check(!odd.length && words === index.words, "every word has a part of speech and a meaning", { odd: odd.slice(0, 5), words, listed: index.words });
check(bytes <= 10 * 1048576, "all of it is under 10 MB", `${(bytes / 1048576).toFixed(1)} MB`);

const lookupSource = readFileSync(path.join(ROOT, "src/dictionary/lookup.js"), "utf8");
const edition = /DICTIONARY_EDITION = "([^"]+)"/.exec(lookupSource)?.[1];
const swName = /DICTIONARY_CACHE_NAME = "([^"]+)"/.exec(readFileSync(path.join(ROOT, "sw.js"), "utf8"))?.[1];
check(edition === index.edition && swName === `recall-dictionary-${edition}`, "the app, the service worker and the files are of one edition", { edition, files: index.edition, swName });
// What the worker steps aside for is the data, and not the code of the same name:
// unanswered offline, one module is an app that does not start.
const aside = /url\.pathname\.includes\("([^"]+)"\)\) return;/.exec(readFileSync(path.join(ROOT, "sw.js"), "utf8"))?.[1] || "";
check("/recall/dictionary/wn31/ru.json.gz".includes(aside) && aside && !"/recall/src/dictionary/lookup.js".includes(aside), "the service worker leaves the words to the page, and still serves the code", aside);
const licence = readFileSync(path.join(ROOT, "dictionary/LICENSE.txt"), "utf8");
check(/Princeton University/.test(licence) && /Carnegie Mellon University/.test(licence), "both works' licences are beside them");

const first = (word) => { const e = row(word); return Array.isArray(e) ? e.find(Array.isArray) : null; };
check(first("run")?.[0] === "v" && first("book")?.[0] === "n", "a word opens with what it mostly is: run a verb, book a noun", [first("run"), first("book")]);
check(row("ephemeral")?.[0] === "ɪˈfɛmɚəl", "said as IPA, with the stress where it falls", row("ephemeral")?.[0]);

// ── From a selection to a word ─────────────────────────────────────────────
console.log("── what a selection is taken to mean ──");
const cleaned = [
  ["Ephemeral,", "Ephemeral"], ["“ephemeral”", "ephemeral"], ["(run)", "run"], ["don’t", "don't"],
  ["exam-\nple", "example"], ["exam\u00adple", "example"], ["ef\uFB01cient", "efficient"], ["well-being", "well-being"],
  ["  give   up. ", "give up"], ["in spite of", "in spite of"],
  ["a sentence of five words", ""], ["3.14", ""], ["E=mc2", ""], ["x_1", ""], ["", ""], ["—", ""]
].filter(([from, to]) => cleanLookupText(from) !== to).map(([from]) => [from, cleanLookupText(from)]);
check(!cleaned.length, "punctuation, quotes, ligatures and line-break hyphens come off; formulas and sentences are not words", cleaned);
check(isLookupText("word") && !isLookupText("x".repeat(5000)) && !isLookupText("one two three four"), "the book is offered for a word, not for a passage");
const forms = [["running", "run"], ["stopped", "stop"], ["making", "make"], ["cities", "city"], ["boxes", "box"], ["larger", "large"],
  ["happiest", "happy"], ["wolves", "wolf"], ["dying", "die"], ["used", "use"], ["falling", "fall"], ["tried", "try"], ["john's", "john"]]
  .filter(([word, base]) => !baseFormsOf(word).includes(base));
check(!forms.length, "endings come off", forms);
check(same(spellingsOf("exam-ple"), ["exam-ple", "example", "exam ple"]), "a hyphen is tried kept, closed up and as a space", spellingsOf("exam-ple"));
check(spellingsOf("naïve").includes("naive"), "accents are tried without");

// ── The sentence, and the card it is kept on ───────────────────────────────
console.log("── the sentence, and the card ──");
const { sentenceAround } = await load("src/dictionary/context.js");
const { findSavedWord, practiceRound, readWordAnswer, wordAnswer } = await load("src/quick-notes/words.js");
check(same(sentenceAround("One. It is an exam-\nple of ", "ephemeral", " joys. Two."), { before: "It is an example of ", word: "ephemeral", after: " joys." }), "one sentence, with its line breaks healed");
check(sentenceAround("", "ephemeral", "") === null, "a word alone has no sentence");
const long = sentenceAround("word ".repeat(200), "ephemeral", " word".repeat(200));
check(long.before.length + long.after.length < 300 && /^…/.test(long.before) && /…$/.test(long.after), "one with no end is cut to the words nearest", [long.before.length, long.after.length]);
const kept = { pos: "adjective", ipa: "ɪˈfɛm", meaning: "a <b>bold</b> $x$ *claim* | [1]", sentence: { before: "Costs $5 & *more*, an ", word: "ephemeral", after: " one_off > two." } };
check(same(readWordAnswer(wordAnswer(kept)), kept), "what is kept reads back exactly, whatever characters it holds", readWordAnswer(wordAnswer(kept)));
check(readWordAnswer("my own words").meaning === "my own words" && readWordAnswer("").meaning === "", "a card rewritten by hand still reads");
const deck = [{ id: "1", category: "qn:words", question: "Run", status: "known" }, { id: "2", category: "qn:words", question: "ebb", status: null }, { id: "3", category: null, question: "ebb" }];
check(findSavedWord(deck, " run ")?.id === "1" && findSavedWord(deck, "ebb")?.id === "2", "a word is found whatever its capitals, and a note is not a word");
check(same(practiceRound(deck).map((c) => c.id), ["2"]), "a round has only the words still being learnt");

// ── In the app ─────────────────────────────────────────────────────────────
if (!QUICK) {
  console.log("── in the app ──");
  const { findChrome, launch } = await import("./browser.mjs");
  const CHROME = findChrome();
  if (!CHROME) {
    check(false, "there is a Chrome to run it in — set CHROME_PATH, see tools/cdp.mjs");
  } else {
    const server = await serve();
    const browser = await launch({ executablePath: CHROME, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
    try {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      // Any page of this origin will do: only the modules are wanted, not the app.
      await page.goto(`${server.base}/dictionary/wn31/index.json`, { waitUntil: "domcontentloaded" });
      const seen = await page.evaluate(async () => {
        document.head.innerHTML = '<base href="/">';
        const { lookUp, dictionaryOnThisDevice, downloadDictionary, DICTIONARY_CACHE_NAME } = await import("/src/dictionary/lookup.js?v=__BUILD__");
        await caches.delete(DICTIONARY_CACHE_NAME);
        const real = window.fetch.bind(window);
        const asked = [];
        let online = true;
        let apiUp = true;
        Object.defineProperty(Navigator.prototype, "onLine", { configurable: true, get: () => online });
        window.fetch = async (url, options) => {
          asked.push({ url: String(url), body: options?.body || null, referrer: options?.referrerPolicy || "" });
          if (!online) throw new TypeError("offline");
          if (!String(url).startsWith("https://api.dictionaryapi.dev/")) return real(url, options);
          if (!apiUp) throw new TypeError("refused");
          const word = decodeURIComponent(String(url).split("/").pop());
          if (word !== "rizz") return new Response(JSON.stringify({ title: "No Definitions Found" }), { status: 404 });
          return new Response(JSON.stringify([{ word: "rizz", phonetic: "/ɹɪz/", phonetics: [], meanings: [{ partOfSpeech: "noun", definitions: [{ definition: "Charm.", synonyms: ["charisma"], example: "He has rizz." }] }] }]));
        };
        const brief = (a) => ({ word: a.entries[0]?.word || "", all: a.entries.map((e) => e.word), from: a.from, problem: a.problem });
        const api = () => asked.filter((a) => a.url.includes("dictionaryapi")).map((a) => a.url.split("/").pop());
        const out = { found: {} };
        for (const w of ["Ephemeral,", "ran", "mice", "found", "gave up", "hot dogs", "exam-ple", "well-being", "cities", "constructor"]) out.found[w] = brief(await lookUp(w));
        out.apiAfterFound = api();
        const files = asked.length;
        await lookUp("ephemerality");
        out.onlineMiss = { ...brief(await lookUp("zzqx")), api: api() };
        out.online = { ...brief(await lookUp("rizz")), entry: (await lookUp("rizz")).entries[0] };
        out.sent = asked.filter((a) => a.url.includes("dictionaryapi")).pop();
        apiUp = false;
        out.apiDown = brief(await lookUp("rizz"));
        online = false;
        out.offlineMiss = brief(await lookUp("rizz"));
        out.keptCount = (await (await caches.open(DICTIONARY_CACHE_NAME)).keys()).length;
        // A fresh copy of the module: nothing in memory, so what answers is what was kept.
        const again = await import("/src/dictionary/lookup.js?fresh=1");
        out.offlineKept = brief(await again.lookUp("ephemeral"));
        out.offlineNever = brief(await again.lookUp("quixotic"));
        online = true;
        const before = await dictionaryOnThisDevice();
        let last = null;
        const failed = await downloadDictionary((done, of) => { last = [done, of]; });
        const after = await dictionaryOnThisDevice();
        online = false;
        out.download = { missingBefore: before.missing.length, failed, last, missingAfter: after.missing.length, bytesAfter: after.bytes, now: brief(await again.lookUp("quixotic")) };
        online = true;
        // A sign-in page with a 200, in place of a file: not kept as the dictionary.
        await caches.delete(DICTIONARY_CACHE_NAME);
        window.fetch = async () => new Response("<html>Sign in to Hotel WiFi</html>");
        const hotel = await import("/src/dictionary/lookup.js?fresh=2");
        await hotel.lookUp("ephemeral");
        out.hotelKept = (await (await caches.open(DICTIONARY_CACHE_NAME)).keys()).length;
        out.files = files;
        return out;
      });
      const f = seen.found;
      check(f["Ephemeral,"].word === "ephemeral" && f.cities.word === "city" && f["well-being"].word === "well-being", "words are found as they stand in a text", f);
      check(f.ran.word === "run" && f.mice.word === "mouse", "irregular forms are found under their word", [f.ran, f.mice]);
      check(same(f.found.all, ["find", "found"]), "\"found\" gives find first, then found", f.found);
      check(f["gave up"].word === "give up" && f["hot dogs"].word === "hot dog", "a phrase is found in any form of it", [f["gave up"], f["hot dogs"]]);
      check(f["exam-ple"].word === "example", "a word a PDF broke across two lines is found", f["exam-ple"]);
      check(f.constructor?.word !== undefined && f.constructor.from !== "", "\"constructor\" is a word like any other", f.constructor);
      check(!seen.apiAfterFound.length, "nothing is asked online for a word that is here", seen.apiAfterFound);
      check(seen.onlineMiss.word === "" && seen.onlineMiss.problem === "", "a word nobody has is a plain no", seen.onlineMiss);
      check(seen.online.from === "online" && seen.online.entry?.senses?.[0]?.meaning === "Charm." && seen.online.entry.ipa === "ɹɪz", "one that is not here is asked online", seen.online);
      check(seen.sent?.url.endsWith("/rizz") && !seen.sent.body && seen.sent.referrer === "no-referrer", "...sending the word and nothing else", seen.sent);
      check(seen.apiDown.problem === "online-unreachable", "the online dictionary down is said, not called a no", seen.apiDown);
      check(seen.offlineMiss.word === "" && seen.offlineMiss.problem === "online-unreachable", "...and so is having no connection to ask it over", seen.offlineMiss);
      check(seen.keptCount > 5, "what was used is kept on the device", seen.keptCount);
      check(seen.offlineKept.word === "ephemeral", "a word looked up before works offline after a restart", seen.offlineKept);
      check(seen.offlineNever.problem === "offline", "one never fetched says it is offline", seen.offlineNever);
      check(seen.download.missingBefore > 400 && seen.download.failed === 0 && seen.download.missingAfter === 0 && seen.download.bytesAfter === 0, "Download fetches every file that is missing", seen.download);
      check(seen.download.now.word === "quixotic", "...and then any word works offline", seen.download.now);
      check(seen.hotelKept === 0, "a Wi-Fi sign-in page is never kept as the dictionary", seen.hotelKept);
      check(!errors.length, "no page errors", errors.slice(0, 3));
    } catch (error) {
      check(false, "the browser half ran to the end", String(error.message).slice(0, 400));
    } finally {
      await browser.close();
      server.proc.kill();
    }
  }
}

console.log(failures ? `\n${failures} dictionary problem(s).` : "\nThe dictionary answers.");
console.log(`CHECK: ${checks} checks · ${failures} failed`);
process.exit(failures ? 1 : 0);

function serve() {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [path.join(ROOT, "tools/static-server.mjs"), ROOT, "0"],
      { stdio: ["ignore", "pipe", "ignore"] });
    let buf = "";
    proc.stdout.on("data", (chunk) => {
      buf += chunk;
      const nl = buf.indexOf("\n");
      if (nl !== -1) resolve({ proc, base: `http://127.0.0.1:${buf.slice(0, nl).trim()}` });
    });
    proc.on("error", reject);
    setTimeout(() => reject(new Error("static server did not start")), 10000);
  });
}
