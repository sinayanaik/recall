// A dictionary's files: fetched as they are needed, kept on the device.
//
// There are two dictionaries — dictionary/wn31/, the English (lookup.js), and
// dictionary/hi1/, the Hindi (hindi.js) — and both are one small gzipped file per
// first two letters, with an index.json that lists them. Each has a cache of its
// own that an app update leaves alone (see sw.js), so a word looked up once works
// with no connection, and a new edition of one is not a new download of the other.

import { dictionaryShardOf } from "./lookup-text.js?v=__BUILD__";

const SHARD_TIMEOUT_MS = 12000;
const DOWNLOADS_AT_ONCE = 4;

// Read as what it is rather than as what its name says: a server that labels a
// .gz "Content-Encoding: gzip" has the browser unpack it before we see it.
async function readPacked(response) {
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return JSON.parse(new TextDecoder().decode(bytes));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return JSON.parse(await new Response(stream).text());
}

// { rowFor, onThisDevice, download } for the files in dictionary/<folder>/.
export function dictionaryFolder(folder, cacheName) {
  const urlOf = (file) => new URL(`dictionary/${folder}/${file}`, document.baseURI).href;
  const shards = new Map(); // shard → its words, or the promise of them

  // null where there is no Cache API (a plain-http address on the LAN): the
  // dictionary still works there, from the network.
  async function openCache() {
    try { return await caches.open(cacheName); } catch (_) { return null; }
  }

  async function fetchFile(file) {
    const response = await fetch(urlOf(file), { signal: AbortSignal.timeout(SHARD_TIMEOUT_MS) });
    // No file for these two letters is an answer: no words begin with them.
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`dictionary file ${folder}/${file}: ${response.status}`);
    return response;
  }

  async function readShard(key) {
    const file = `${key}.json.gz`;
    const cache = await openCache();
    const kept = await cache?.match(urlOf(file));
    if (kept) {
      try { return await readPacked(kept); } catch (_) { await cache.delete(urlOf(file)); }
    }
    const response = await fetchFile(file);
    if (!response) return {};
    const copy = response.clone();
    const words = await readPacked(response);
    // Kept only once it has been read: a page served in its place (a hotel's
    // sign-in page, with a 200) must not become the dictionary.
    if (cache) cache.put(urlOf(file), copy).catch(() => {});
    return words;
  }

  function shardFor(word) {
    const key = dictionaryShardOf(word);
    if (!key) return Promise.resolve({});
    if (!shards.has(key)) {
      const reading = readShard(key);
      shards.set(key, reading);
      reading.catch(() => shards.delete(key));
    }
    return shards.get(key);
  }

  async function listedFiles() {
    const url = urlOf("index.json");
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
  async function onThisDevice() {
    const files = await listedFiles();
    const cache = await openCache();
    const kept = new Set(((await cache?.keys()) || []).map((request) => request.url));
    const missing = Object.keys(files).filter((key) => !kept.has(urlOf(`${key}.json.gz`)));
    return { total: Object.keys(files).length, missing, bytes: missing.reduce((sum, key) => sum + files[key], 0), canKeep: Boolean(cache) };
  }

  return {
    // A word's row exactly as the file has it, or undefined. Rejects when its file
    // is neither here nor to be had.
    async rowFor(word) {
      const words = await shardFor(word);
      return Object.hasOwn(words, word) ? words[word] : undefined;
    },
    onThisDevice,
    // Fetches every file this device does not have. `onFile()` after each. Resolves
    // with how many could not be fetched; asked again, it goes on from there.
    async download(onFile = () => {}) {
      const { missing } = await onThisDevice();
      const cache = await openCache();
      if (!cache) throw new Error("this browser keeps nothing for a page on this address");
      const queue = [...missing];
      let failed = 0;
      await Promise.all(Array.from({ length: DOWNLOADS_AT_ONCE }, async () => {
        while (queue.length) {
          const key = queue.shift();
          try {
            const response = await fetchFile(`${key}.json.gz`);
            if (!response) throw new Error("missing");
            const copy = response.clone();
            await readPacked(response);
            await cache.put(urlOf(`${key}.json.gz`), copy);
          } catch (_) {
            failed += 1;
            // The connection is gone: five hundred more refusals say nothing new.
            if (!navigator.onLine) { failed += queue.length; queue.length = 0; }
          }
          onFile();
        }
      }));
      return failed;
    }
  };
}
