// Is a web search for what the reader asked — with their prefix, or without?
//
//   node tools/web-search-check.mjs
//
// The magnifier on the selection bar and "Search the web" in a highlight's menu
// both open the address src/ui/web-search.js builds. Search prefix (☰ → App)
// goes in front of every one of them; empty, the address has to be exactly what
// it was before the setting existed. That module imports nothing, so this runs
// in Node with a localStorage and a window.open of its own.

import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let ran = 0;
let failed = 0;
function must(name, fn) {
  let detail;
  try {
    detail = fn();
  } catch (error) {
    detail = `threw: ${error?.message || error}`;
  }
  ran += 1;
  if (detail === true) {
    console.log(`  ok    ${name}`);
    return;
  }
  failed += 1;
  console.log(`  FAIL  ${name}\n        ${detail}`);
}

const store = new Map();
let refuse = false;
const guard = () => { if (refuse) throw new Error("storage refused"); };
globalThis.localStorage = {
  getItem: (key) => { guard(); return store.has(key) ? store.get(key) : null; },
  setItem: (key, value) => { guard(); store.set(key, String(value)); },
  removeItem: (key) => { guard(); store.delete(key); }
};
const opened = [];
globalThis.window = { open: (...args) => { opened.push(args); return null; } };

const {
  WEB_QUERY_MAX_CHARS, WEB_SEARCH_PREFIX_KEY, WEB_SEARCH_PREFIX_MAX_CHARS,
  getWebSearchPrefix, openWebSearchFor, setWebSearchPrefix, webSearchUrl
} = await import(pathToFileURL(path.join(ROOT, "src/ui/web-search.js")).href);

const queryOf = (url) => new URL(url).searchParams.get("q");
const same = (got, want) => got === want || `got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`;
// What the reader ends up at, through the function both buttons call.
const searchFor = (text) => {
  opened.length = 0;
  openWebSearchFor(text);
  return opened.length ? opened[0][0] : null;
};

// ── No prefix: nothing changed ─────────────────────────────────────────────
must("with nothing set, the prefix is empty", () => same(getWebSearchPrefix(), ""));
must("with no prefix a search is for exactly the words, at the address it always was", () =>
  same(searchFor("  chain rule "), "https://www.google.com/search?q=chain%20rule"));
must("...in a new tab that cannot reach back into the app", () =>
  same(JSON.stringify(opened[0].slice(1)), '["_blank","noopener"]'));

// ── With one ───────────────────────────────────────────────────────────────
must("a prefix goes in front of a word, one space between", () => {
  setWebSearchPrefix("meaning of");
  return same(queryOf(searchFor("entropy")), "meaning of entropy");
});
must("...and in front of a sentence", () =>
  same(queryOf(searchFor("Entropy never decreases.")), "meaning of Entropy never decreases."));
must("spaces round it, and runs of them inside, are tidied", () => {
  setWebSearchPrefix("  explain   like I'm five:  ");
  return same(queryOf(searchFor("entropy")), "explain like I'm five: entropy");
});
must("it is kept in storage, where a reload and another tab find it", () =>
  same(store.get(WEB_SEARCH_PREFIX_KEY), "explain like I'm five:"));
must("one set in another tab is used by the very next search", () => {
  store.set(WEB_SEARCH_PREFIX_KEY, "define");
  return same(queryOf(searchFor("entropy")), "define entropy");
});
must("only spaces is no prefix, and leaves nothing stored", () => {
  setWebSearchPrefix("   ");
  if (store.has(WEB_SEARCH_PREFIX_KEY)) return "the key is still there";
  return same(searchFor("entropy"), "https://www.google.com/search?q=entropy");
});
must("cleared, a search is for just the words again", () => {
  setWebSearchPrefix("define");
  setWebSearchPrefix("");
  return same(searchFor("entropy"), "https://www.google.com/search?q=entropy");
});

// ── Whatever is typed or selected ──────────────────────────────────────────
must("& # ? + % and quotes in either half stay part of the search", () =>
  same(queryOf(webSearchUrl('a&b #1 "50%"', "C++ & C#?")), 'C++ & C#? a&b #1 "50%"'));
must("words in other scripts and emoji survive", () =>
  same(queryOf(webSearchUrl("एन्ट्रॉपी 🔥", "अर्थ")), "अर्थ एन्ट्रॉपी 🔥"));
must("a long selection is cut at its own end, never at the prefix", () => {
  const query = queryOf(webSearchUrl("word ".repeat(400), "meaning of"));
  if (!query.startsWith("meaning of word word")) return `starts ${JSON.stringify(query.slice(0, 40))}`;
  return query.length <= WEB_QUERY_MAX_CHARS || `${query.length} characters`;
});
must("an emoji cut in half by that limit does not stop the search", () => {
  const query = queryOf(webSearchUrl("a".repeat(WEB_QUERY_MAX_CHARS - 1) + "🔥"));
  return same(query, "a".repeat(WEB_QUERY_MAX_CHARS - 1));
});
must("a prefix is held to the length the box allows", () => {
  const html = readFileSync(path.join(ROOT, "index.html"), "utf8");
  const box = html.match(/<input[^>]*id="webSearchPrefix"[^>]*>/)?.[0] || "";
  const allowed = Number(box.match(/maxlength="(\d+)"/)?.[1]);
  if (allowed !== WEB_SEARCH_PREFIX_MAX_CHARS) return `the box allows ${allowed}, the code ${WEB_SEARCH_PREFIX_MAX_CHARS}`;
  const kept = setWebSearchPrefix("x".repeat(500)).length;
  setWebSearchPrefix("");
  return same(kept, WEB_SEARCH_PREFIX_MAX_CHARS);
});
must("with nothing selected nothing opens, prefix or not", () => {
  setWebSearchPrefix("meaning of");
  const got = [searchFor(""), searchFor("   "), searchFor(null), searchFor(undefined)];
  setWebSearchPrefix("");
  return got.every((url) => url === null) || JSON.stringify(got);
});

// ── A browser that will not store it ───────────────────────────────────────
must("where storage is refused the prefix still holds until the page closes", () => {
  refuse = true;
  try {
    setWebSearchPrefix("define");
    const set = queryOf(searchFor("entropy"));
    setWebSearchPrefix("");
    const cleared = queryOf(searchFor("entropy"));
    return same(`${set} | ${cleared}`, "define entropy | entropy");
  } finally {
    refuse = false;
  }
});

console.log(`\n${ran} checks · ${failed} failed`);
process.exit(failed ? 1 : 0);
