// Looking a word up.
//
// The dictionary comes with the app: WordNet 3.1 for the meanings, CMUdict for
// how a word is said, as one small file per first two letters in
// dictionary/wn31/ (tools/build-dictionary.mjs makes them). A file is fetched
// the first time it is needed and kept, in a cache of its own that an app
// update leaves alone (see sw.js) — so a word looked up once works with no
// connection, and "Download for offline" (☰ → App) fetches the rest.
//
// Only a word that is not in there is asked for online, from dictionaryapi.dev
// (Wiktionary's words, no key). That word is all that is sent: not the
// sentence it was in, and nothing about the file.

import { baseFormsOf, cleanLookupText, dictionaryShardOf, spellingsOf } from "./lookup-text.js?v=__BUILD__";

// The edition of the files, and so the name of their cache: a rebuilt
// dictionary is a new name, and the old one's files go with the old name.
// sw.js and dictionary/wn31/index.json say the same; tools/dictionary-check.mjs
// fails when the three part ways.
export const DICTIONARY_EDITION = "wn31-1";
export const DICTIONARY_CACHE_NAME = `recall-dictionary-${DICTIONARY_EDITION}`;
// Asked only for a word that is not in the files above. "" turns it off.
export const ONLINE_DICTIONARY = "https://api.dictionaryapi.dev/api/v2/entries/en/";

const SHARD_TIMEOUT_MS = 12000;
const ONLINE_TIMEOUT_MS = 7000;
const DOWNLOADS_AT_ONCE = 4;

const POS_NAMES = { n: "noun", v: "verb", a: "adjective", r: "adverb" };

const shardUrl = (file) => new URL(`dictionary/wn31/${file}`, document.baseURI).href;

// null where there is no Cache API (a plain-http address on the LAN): the
// dictionary still works there, from the network.
async function openCache() {
  try { return await caches.open(DICTIONARY_CACHE_NAME); } catch (_) { return null; }
}

// Read as what it is rather than as what its name says: a server that labels a
// .gz "Content-Encoding: gzip" has the browser unpack it before we see it.
async function readPacked(response) {
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return JSON.parse(new TextDecoder().decode(bytes));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return JSON.parse(await new Response(stream).text());
}

async function fetchFile(file) {
  const response = await fetch(shardUrl(file), { signal: AbortSignal.timeout(SHARD_TIMEOUT_MS) });
  // No file for these two letters is an answer: no words begin with them.
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`dictionary file ${file}: ${response.status}`);
  return response;
}

const dictionaryShards = new Map(); // shard → its words, or the promise of them

async function readShard(key) {
  const file = `${key}.json.gz`;
  const cache = await openCache();
  const kept = await cache?.match(shardUrl(file));
  if (kept) {
    try { return await readPacked(kept); } catch (_) { await cache.delete(shardUrl(file)); }
  }
  const response = await fetchFile(file);
  if (!response) return {};
  const copy = response.clone();
  const words = await readPacked(response);
  // Kept only once it has been read: a page served in its place (a hotel's
  // sign-in page, with a 200) must not become the dictionary.
  if (cache) cache.put(shardUrl(file), copy).catch(() => {});
  return words;
}

function shardFor(word) {
  const key = dictionaryShardOf(word);
  if (!key) return Promise.resolve({});
  if (!dictionaryShards.has(key)) {
    const reading = readShard(key);
    dictionaryShards.set(key, reading);
    reading.catch(() => dictionaryShards.delete(key));
  }
  return dictionaryShards.get(key);
}

const ownRow = (words, key) => (Object.hasOwn(words, key) ? words[key] : undefined);

function readEntry(word, row) {
  const [ipa, ...rest] = row;
  return {
    word,
    ipa: ipa || "",
    senses: rest.filter(Array.isArray).map(([pos, meaning, example = "", synonyms = ""]) => ({
      pos: POS_NAMES[pos] || "", meaning, example, synonyms
    }))
  };
}

// The entries for one exact spelling: its own, and the one it is an irregular
// form of. "found" is a verb of its own and also find's past — and in a book it
// is nearly always the second.
async function wordEntriesFor(word) {
  const words = await shardFor(word);
  const row = ownRow(words, word);
  if (row === undefined) return [];
  const bases = typeof row === "string" ? [row] : row.filter((part, i) => i > 0 && typeof part === "string");
  const entries = [];
  for (const base of bases) {
    const baseRow = ownRow(await shardFor(base), base);
    if (Array.isArray(baseRow)) entries.push(readEntry(base, baseRow));
  }
  if (Array.isArray(row)) entries.push(readEntry(word, row));
  return entries;
}

async function findHere(cleaned) {
  for (const spelling of spellingsOf(cleaned)) {
    const exact = await wordEntriesFor(spelling);
    if (exact.length) return exact;
    const words = spelling.split(" ");
    // In a phrase it is the first word that is conjugated ("gave up") and the
    // last that is counted ("hot dogs").
    for (const at of words.length > 1 ? [0, words.length - 1] : [0]) {
      const forms = baseFormsOf(words[at]);
      if (words.length > 1) for (const entry of await wordEntriesFor(words[at])) if (entry.word !== words[at]) forms.unshift(entry.word);
      for (const form of forms) {
        const found = await wordEntriesFor(words.map((w, i) => (i === at ? form : w)).join(" "));
        if (found.length) return found;
      }
    }
  }
  return [];
}

async function findOnline(cleaned) {
  const response = await fetch(ONLINE_DICTIONARY + encodeURIComponent(cleaned.toLowerCase()), {
    signal: AbortSignal.timeout(ONLINE_TIMEOUT_MS),
    credentials: "omit",
    referrerPolicy: "no-referrer"
  });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(`online dictionary: ${response.status}`);
  const answer = await response.json();
  if (!Array.isArray(answer)) return [];
  return answer.map((entry) => ({
    word: String(entry?.word || cleaned),
    ipa: String(entry?.phonetic || entry?.phonetics?.find((p) => p?.text)?.text || "").replace(/^[/[]+|[\]/]+$/g, ""),
    senses: (Array.isArray(entry?.meanings) ? entry.meanings : []).flatMap((group) => (Array.isArray(group?.definitions) ? group.definitions : [])
      .slice(0, 4)
      .filter((d) => d?.definition)
      .map((d) => ({
        pos: String(group.partOfSpeech || ""),
        meaning: String(d.definition),
        example: String(d.example || ""),
        synonyms: (Array.isArray(d.synonyms) ? d.synonyms : []).slice(0, 4).join(", ")
      })))
  })).filter((entry) => entry.senses.length);
}

// { asked, entries, from: "here" | "online" | "",
//   problem: "" | "offline" | "unreachable" | "online-unreachable" }
//
// No entries and no problem means nobody has the word. A problem means it could
// not be found out — those are different things to tell someone.
export async function lookUp(text) {
  const asked = cleanLookupText(text);
  const answer = { asked, entries: [], from: "", problem: "" };
  if (!asked) return answer;
  let failed = false;
  try {
    answer.entries = await findHere(asked);
    if (answer.entries.length) return { ...answer, from: "here" };
  } catch (error) {
    console.warn("Could not read the dictionary", error);
    failed = true;
  }
  if (!ONLINE_DICTIONARY) return { ...answer, problem: failed ? "unreachable" : "" };
  if (!navigator.onLine) return { ...answer, problem: failed ? "offline" : "online-unreachable" };
  try {
    answer.entries = await findOnline(asked);
    if (answer.entries.length) return { ...answer, from: "online" };
    return { ...answer, problem: failed ? "unreachable" : "" };
  } catch (error) {
    console.warn("Could not ask the online dictionary", error);
    return { ...answer, problem: failed ? "unreachable" : "online-unreachable" };
  }
}

// ── Download for offline ────────────────────────────────────────────────────

async function dictionaryFiles() {
  const url = shardUrl("index.json");
  const cache = await openCache();
  const kept = await cache?.match(url);
  if (kept) return (await kept.json()).files;
  const response = await fetchFile("index.json");
  if (!response) throw new Error("the dictionary's list of files is missing");
  const copy = response.clone();
  const { files } = await response.json();
  if (cache) await cache.put(url, copy).catch(() => {});
  return files;
}

// { total, missing: [shard], bytes } — bytes is what is still to fetch. With no
// list yet (never used, and offline) it throws.
export async function dictionaryOnThisDevice() {
  const files = await dictionaryFiles();
  const cache = await openCache();
  const kept = new Set(((await cache?.keys()) || []).map((request) => request.url));
  const missing = Object.keys(files).filter((key) => !kept.has(shardUrl(`${key}.json.gz`)));
  return { total: Object.keys(files).length, missing, bytes: missing.reduce((sum, key) => sum + files[key], 0), canKeep: Boolean(cache) };
}

// Fetches every file this device does not have. `onProgress(done, of)`. Resolves
// with how many could not be fetched; pressing again goes on from there.
export async function downloadDictionary(onProgress = () => {}) {
  const { missing } = await dictionaryOnThisDevice();
  const cache = await openCache();
  if (!cache) throw new Error("this browser keeps nothing for a page on this address");
  const queue = [...missing];
  let done = 0;
  let failed = 0;
  await Promise.all(Array.from({ length: DOWNLOADS_AT_ONCE }, async () => {
    while (queue.length) {
      const key = queue.shift();
      try {
        const response = await fetchFile(`${key}.json.gz`);
        if (!response) throw new Error("missing");
        const copy = response.clone();
        await readPacked(response);
        await cache.put(shardUrl(`${key}.json.gz`), copy);
      } catch (_) {
        failed += 1;
        // The connection is gone: five hundred more refusals say nothing new.
        if (!navigator.onLine) { failed += queue.length; queue.length = 0; }
      }
      onProgress(++done, missing.length);
    }
  }));
  return failed;
}
