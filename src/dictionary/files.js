// A dictionary's files: fetched as they are needed, kept on the device.
//
// There are two dictionaries — dictionary/en-2/, the English (lookup.js), and
// dictionary/hi-3/, the Hindi (hindi.js) — in some forty parts each, with an index
// that lists them. Each has a cache of its own that an app update leaves alone (see
// sw.js), so a word looked up once works with no connection, and a new edition of one
// is not a new download of the other.
//
// The parts end in .js and are read as text, never run. They were .json.gz, and a
// network that refuses compressed files refused all of them: tools/dictionary-files.mjs
// has the format and the reason. They are packed here instead, for keeping.

import { dictionaryPartOf } from "./lookup-text.js?v=__BUILD__";

const FILE_OPENING = "export default ";
// Given up on when nothing has come for this long — not when it takes long: a slow
// connection that is still sending will get there.
const STALL_MS = 12000;
const TRY_AGAIN_AFTER_MS = 700;

// Why a file could not be had, which is what the card says (popup.js):
//   offline   no connection
//   failed    the request did not get through: a bad connection, or something here
//             that stops it without a word
//   blocked   refused, and told so
//   replaced  an answer came, and it is not the dictionary: a Wi-Fi sign-in page, or
//             a network's own "this is blocked"
//   slow      it stopped coming
//   busy      the site could not answer
//   outdated  no such file: this page is older than the dictionary on the site
//   full      it came, and there is no room to keep it (only for a download)
const PROBLEM_TEXT = {
  offline: "You're offline, and this part of the dictionary isn't on this device yet. It downloads by itself when you're next online.",
  failed: "Couldn't fetch the dictionary: the connection failed, or something on this network or device is stopping it.",
  blocked: "This network, or a security program on this device, refused to fetch the dictionary.",
  replaced: "This network sent a page of its own in place of the dictionary: a sign-in page, or a notice that it is blocked.",
  slow: "The dictionary stopped arriving. The connection may be too slow just now.",
  busy: "The site the dictionary comes from isn't answering just now.",
  outdated: "Recall has been updated since it was opened here. Close it and open it again to get the new dictionary.",
  full: "There isn't room on this device to keep the dictionary."
};
export const dictionaryProblemText = (why) => PROBLEM_TEXT[why] || "";

function dictionaryProblem(why, detail) {
  return Object.assign(new Error(`${why}: ${detail}`), { why });
}
// Worth asking a second time at once. The others would only say the same again.
const PASSING_PROBLEMS = new Set(["failed", "busy"]);

const problemOfStatus = (status) => (status === 404 || status === 410 ? "outdated" : status === 429 || status >= 500 ? "busy" : "blocked");

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function parseDictionaryFile(text, url) {
  try {
    if (!text.startsWith(FILE_OPENING)) throw new Error("not one of ours");
    return JSON.parse(text.slice(FILE_OPENING.length, text.lastIndexOf("}") + 1));
  } catch (error) {
    throw dictionaryProblem("replaced", `${url} (${error.message})`);
  }
}

async function fetchDictionaryText(url, quietly) {
  const stop = new AbortController();
  let timer = 0;
  const stillComing = () => { clearTimeout(timer); timer = setTimeout(() => stop.abort(), STALL_MS); };
  stillComing();
  try {
    const response = await fetch(url, { signal: stop.signal, priority: quietly ? "low" : "auto" });
    if (!response.ok) throw dictionaryProblem(problemOfStatus(response.status), `${url} answered ${response.status}`);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      stillComing();
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    if (error.why) throw error;
    if (stop.signal.aborted) throw dictionaryProblem("slow", url);
    throw dictionaryProblem(navigator.onLine ? "failed" : "offline", `${url} (${error.message})`);
  } finally {
    clearTimeout(timer);
  }
}

// What is kept is packed, a third of the size, where the browser can do that.
function packKeptFile(text) {
  if (typeof CompressionStream !== "function") return new Response(text);
  return new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip")));
}

async function unpackKeptFile(response) {
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return new TextDecoder().decode(bytes);
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
}

// { rowFor, onThisDevice, download } for the files in dictionary/<edition>/. `base` is
// the app's own address, which a worker (download-worker.js) has to be told.
export function dictionaryFolder(edition, cacheName, base = "") {
  const urlOf = (name) => new URL(`dictionary/${edition}/${name}.js`, base || document.baseURI).href;
  const parts = new Map(); // part → the promise of its words

  // null where there is no Cache API (a plain-http address on the LAN): the
  // dictionary still works there, from the network.
  async function openCache() {
    try { return await caches.open(cacheName); } catch (_) { return null; }
  }

  // What a file says, from this device or from the site. It is kept only once it has
  // been read: a page served in its place must not become the dictionary.
  async function readFile(name, { quietly = false, mustKeep = false } = {}) {
    const cache = await openCache();
    const kept = await cache?.match(urlOf(name));
    if (kept) {
      try { return parseDictionaryFile(await unpackKeptFile(kept), urlOf(name)); } catch (_) { await cache.delete(urlOf(name)); }
    }
    let text;
    try {
      text = await fetchDictionaryText(urlOf(name), quietly);
    } catch (error) {
      if (!PASSING_PROBLEMS.has(error.why)) throw error;
      await pause(TRY_AGAIN_AFTER_MS);
      text = await fetchDictionaryText(urlOf(name), quietly);
    }
    const value = parseDictionaryFile(text, urlOf(name));
    try {
      await cache?.put(urlOf(name), packKeptFile(text));
    } catch (error) {
      // No reason to withhold a word that has been read.
      if (mustKeep) throw dictionaryProblem("full", error.message);
      console.warn("Could not keep part of the dictionary", error);
    }
    return value;
  }

  function wordsInPart(part) {
    if (!parts.has(part)) {
      const reading = readFile(part);
      parts.set(part, reading);
      reading.catch(() => parts.delete(part));
    }
    return parts.get(part);
  }

  // { missing: [part], bytes, canKeep } — bytes is about what is still to fetch. With
  // no list yet (never used, and offline) it throws.
  async function onThisDevice() {
    const { files } = await readFile("index");
    const cache = await openCache();
    const kept = new Set(((await cache?.keys()) || []).map((request) => request.url));
    const missing = Object.keys(files).filter((part) => !kept.has(urlOf(part)));
    return { missing, bytes: missing.reduce((sum, part) => sum + files[part][1], 0), canKeep: Boolean(cache) };
  }

  return {
    // A word's row exactly as the file has it, or undefined. Rejects, with the `why`
    // above, when its file is neither here nor to be had.
    async rowFor(word) {
      const part = dictionaryPartOf(word);
      if (!part) return undefined;
      const words = await wordsInPart(part);
      return Object.hasOwn(words, word) ? words[word] : undefined;
    },
    onThisDevice,
    // Fetches every part this device does not have, `atOnce` at a time; `onPart()`
    // after each. Resolves with why the ones that failed did, one `why` for each. Asked
    // again, it goes on from there.
    async download({ onPart = () => {}, atOnce = 4, quietly = false } = {}) {
      const { missing, canKeep } = await onThisDevice();
      if (!canKeep) throw new Error("this browser keeps nothing for a page on this address");
      const queue = [...missing];
      const problems = [];
      await Promise.all(Array.from({ length: atOnce }, async () => {
        while (queue.length) {
          const part = queue.shift();
          try {
            await readFile(part, { quietly, mustKeep: true });
          } catch (error) {
            problems.push(error.why || "failed");
            // What stopped this one will stop the rest, which then count as it does.
            if (!PASSING_PROBLEMS.has(error.why)) problems.push(...queue.splice(0).map(() => error.why));
          }
          onPart();
        }
      }));
      return problems;
    }
  };
}
