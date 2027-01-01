// Builds dictionary/wn31/, the English dictionary the app looks words up in.
//
//   node tools/build-dictionary.mjs --wordnet=DIR --exceptions=DIR --cmu=FILE [--out=DIR]
//   node tools/build-dictionary.mjs ... --dry      (sizes only)
//
// Run by hand, once per edition of the sources: its output is committed, and
// nothing here ships to the browser. The app has no build step and this is not
// one. The sources are plain downloads from the npm registry, used as data:
//
//   --wordnet     package/dict of `wordnet-db` 3.1.14: WordNet 3.1's own
//                 index.* and data.* files — the meanings and examples
//   --exceptions  package/data of `wndb-with-exceptions` 3.0.2: WordNet's
//                 *.exc lists, which 3.1 was never packaged with — ran → run
//   --cmu         package/index.js of `cmu-pronouncing-dictionary` 3.0.0:
//                 CMUdict, whose ARPAbet is turned into IPA below
//
// ── What comes out ─────────────────────────────────────────────────────────
//
// One gzipped JSON file per first two letters ("ru.json.gz"), so that looking up
// a word costs one small request and, once made, works offline. Gzipped here
// rather than left to the server, because it is three times smaller in the repo
// and on the reader's device too, and not only on the way there. In each:
//
//   { "run": [ipa, [pos, meaning, example, synonyms], ...], ..., "ran": "run" }
//
// A string is an irregular form pointing at its base word; inside an entry it is
// the same thing for a word that is also one of its own ("found": find's past,
// and to establish). Missing trailing fields are left off. index.json lists every
// file with its size, which is what "Download for offline" walks, and carries the
// edition the cache is named by: change a word here and raise EDITION, in
// src/dictionary/lookup.js and sw.js too.

import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, fallback = "") => (process.argv.find((a) => a.startsWith(`--${name}=`)) || "").slice(name.length + 3) || fallback;
const WORDNET = arg("wordnet");
const EXCEPTIONS = arg("exceptions");
const CMU = arg("cmu");
const OUT = path.resolve(arg("out", path.join(ROOT, "dictionary/wn31")));
const DRY = process.argv.includes("--dry");
const EDITION = "wn31-1";
if (!WORDNET || !EXCEPTIONS || !CMU) {
  console.error("build-dictionary: give --wordnet=DIR --exceptions=DIR --cmu=FILE (see the top of this file).");
  process.exit(2);
}

// The most meanings kept of one part of speech. WordNet lists them most common
// first and goes on a long way — "run" is forty-one verbs — and nobody reading a
// book is helped by the thirtieth.
const MAX_SENSES = 6;
const MAX_SYNONYMS = 4;

const FILES = [["noun", "n"], ["verb", "v"], ["adj", "a"], ["adv", "r"]];
const plain = (word) => word.replace(/_/g, " ").replace(/\((?:a|p|ip)\)$/, "");

// ── WordNet ────────────────────────────────────────────────────────────────
// Every meaning by part of speech and offset: { words, gloss, examples, name }.
function readSynsets(file) {
  const out = new Map();
  for (const line of readFileSync(path.join(WORDNET, `data.${file}`), "utf8").replace(/`/g, "'").split("\n")) {
    if (!/^\d/.test(line)) continue;
    const bar = line.indexOf(" | ");
    const head = line.slice(0, bar).split(" ");
    const count = parseInt(head[3], 16);
    const words = [];
    for (let i = 0; i < count; i++) words.push(plain(head[4 + i * 2]));
    // "definition; definition; "example"; "example"" — the first quote ends the
    // definition. An example can itself hold a semicolon, so it is read by its
    // quotes rather than split on them.
    const text = line.slice(bar + 3).trim();
    const quote = text.indexOf('"');
    const gloss = (quote > 0 ? text.slice(0, quote) : text).replace(/[;,:\s]+$/, "").trim() || text;
    const examples = quote > 0 ? [...text.slice(quote).matchAll(/"([^"]+)"/g)].map((m) => m[1].trim()).filter(Boolean) : [];
    // A person, a place, one particular ship: an "instance of", not a kind of.
    out.set(head[0], { words, gloss, examples, name: / @i \d/.test(line.slice(0, bar)) });
  }
  return out;
}

// How often each meaning turned up when people tagged real text by hand. WordNet
// orders the meanings of ONE part of speech by it and says nothing across them,
// so "run" opened with a score in baseball. Used here to put the part of speech
// a word is mostly met as first.
const tagged = new Map(); // "run v" → how often
for (const line of readFileSync(path.join(WORDNET, "index.sense"), "utf8").split("\n")) {
  const m = /^(.+)%(\d):\S* \d+ \d+ (\d+)/.exec(line);
  if (!m) continue;
  const key = `${plain(m[1])} ${["", "n", "v", "a", "r", "a"][Number(m[2])]}`;
  tagged.set(key, (tagged.get(key) || 0) + Number(m[3]));
}

// An example is the meaning's, not the word's: "she set up a literacy program" is
// there for "found". One that does not use the word being looked up teaches
// nothing, so it has to have the word in it, in whatever ending.
function exampleFor(word, synset) {
  const head = word.split(" ")[0];
  const stem = head.length > 4 ? head.slice(0, -1).replace(/[eyi]$/, "") : head;
  return synset.examples.find((e) => e.toLowerCase().includes(stem)) || (synset.words.length === 1 && synset.examples[0]) || "";
}

const entries = new Map(); // word → senses
const names = new Set(); // words that are also a person's or a place's name
const lowerCased = new Set(); // words WordNet spells in lower case somewhere
for (const [file, pos] of FILES) {
  const synsets = readSynsets(file);
  for (const line of readFileSync(path.join(WORDNET, `index.${file}`), "utf8").split("\n")) {
    if (!/^[a-z0-9'./-]/i.test(line) || line.startsWith(" ")) continue;
    const parts = line.trim().split(" ");
    const word = plain(parts[0]);
    const offsets = parts.slice(-parseInt(parts[2], 10));
    const senses = [];
    for (const offset of offsets) {
      const synset = synsets.get(offset);
      if (!synset) continue;
      const spelt = synset.words.find((w) => w.toLowerCase() === word);
      if (spelt === word) lowerCased.add(word);
      // Names are an encyclopedia's business, and they are a third of the nouns.
      if (synset.name) { names.add(word); continue; }
      const others = synset.words.filter((w) => w.toLowerCase() !== word).slice(0, MAX_SYNONYMS);
      const sense = [pos, synset.gloss, exampleFor(word, synset), others.join(", ")];
      while (sense.length > 2 && !sense[sense.length - 1]) sense.pop();
      senses.push({ sense, proper: spelt !== word });
      if (senses.length >= MAX_SENSES) break;
    }
    if (!senses.length) continue;
    if (!entries.has(word)) entries.set(word, []);
    entries.get(word).push(...senses);
  }
}

// Kept: every single word, and the phrases written in lower case ("give up", "hot
// dog"). Dropped: capitalised phrases, which are names and the Latin of plants and
// beetles ("genus Abies"), and anything that is not letters at all.
for (const word of [...entries.keys()]) {
  const capital = !lowerCased.has(word);
  // "Paris" without the city is a genus of plants, which is worse than nothing.
  if (capital && names.has(word)) { entries.delete(word); continue; }
  const words = word.split(" ").length;
  if ((capital && words > 1) || words > 3 || !/^[a-z][a-z' .-]*$/.test(word)) entries.delete(word);
}

// ── Irregular forms ────────────────────────────────────────────────────────
const aliases = new Map();
const alsoFormOf = new Map(); // "found" → "find", where "found" has an entry too
for (const [file] of FILES) {
  for (const line of readFileSync(path.join(EXCEPTIONS, `${file}.exc`), "utf8").split("\n")) {
    const [form, base] = line.trim().split(/\s+/).map((w) => w && plain(w));
    if (!form || !base || form === base || !entries.has(base) || !/^[a-z][a-z' -]*$/.test(form)) continue;
    const list = entries.has(form) ? alsoFormOf : aliases;
    if (!list.has(form)) list.set(form, base);
  }
}

// ── CMUdict, in IPA ────────────────────────────────────────────────────────
const VOWELS = {
  AA: "ɑː", AE: "æ", AH: "ʌ", AO: "ɔː", AW: "aʊ", AY: "aɪ", EH: "ɛ", ER: "ɝː", EY: "eɪ",
  IH: "ɪ", IY: "iː", OW: "oʊ", OY: "ɔɪ", UH: "ʊ", UW: "uː"
};
// Unstressed, three of them are said differently enough to be written so.
const WEAK = { AH: "ə", ER: "ɚ", IY: "i" };
const CONSONANTS = {
  B: "b", CH: "tʃ", D: "d", DH: "ð", F: "f", G: "ɡ", HH: "h", JH: "dʒ", K: "k", L: "l", M: "m", N: "n",
  NG: "ŋ", P: "p", R: "r", S: "s", SH: "ʃ", T: "t", TH: "θ", V: "v", W: "w", Y: "j", Z: "z", ZH: "ʒ"
};
// What an English syllable can begin with: where the stress mark goes, since
// CMUdict marks the vowel and IPA marks the start of the syllable.
const ONSETS = new Set(("B CH D DH F G HH JH K L M N P R S SH T TH V W Y Z ZH "
  + "B.L B.R B.Y D.R D.W D.Y F.L F.R F.Y G.L G.R G.W G.Y HH.Y HH.W K.L K.R K.W K.Y M.Y N.Y P.L P.R P.Y "
  + "S.F S.K S.L S.M S.N S.P S.T S.W SH.R T.R T.W T.Y TH.R TH.W V.Y "
  + "S.K.R S.K.W S.K.Y S.P.L S.P.R S.P.Y S.T.R S.T.Y").split(" "));

function toIpa(arpabet) {
  const phones = arpabet.replace(/\s*#.*$/, "").trim().split(/\s+/).map((p) => {
    const m = /^([A-Z]+)([012])?$/.exec(p);
    return m ? { base: m[1], stress: m[2] === undefined ? null : Number(m[2]) } : null;
  });
  if (!phones.length || phones.some((p) => !p || !(VOWELS[p.base] || CONSONANTS[p.base]))) return "";
  const vowels = phones.filter((p) => p.stress !== null).length;
  let out = "";
  let cluster = [];
  let started = false;
  for (const phone of phones) {
    if (phone.stress === null) { cluster.push(phone.base); continue; }
    let onset = started ? 0 : cluster.length;
    if (started) for (let n = 1; n <= cluster.length; n++) if (ONSETS.has(cluster.slice(-n).join("."))) onset = n;
    const coda = cluster.slice(0, cluster.length - onset);
    const head = cluster.slice(cluster.length - onset);
    const mark = vowels > 1 ? (phone.stress === 1 ? "ˈ" : phone.stress === 2 ? "ˌ" : "") : "";
    const sound = phone.stress === 0 && WEAK[phone.base] ? WEAK[phone.base] : VOWELS[phone.base];
    out += coda.map((c) => CONSONANTS[c]).join("") + mark + head.map((c) => CONSONANTS[c]).join("") + sound;
    cluster = [];
    started = true;
  }
  return out + cluster.map((c) => CONSONANTS[c]).join("");
}

const { dictionary: cmu } = await import(pathToFileURL(path.resolve(CMU)).href);
let spoken = 0;

// ── Written out ────────────────────────────────────────────────────────────
const shards = new Map();
const shardOf = (word) => {
  const letters = word.replace(/[^a-z]/g, "");
  return (letters.slice(0, 2) || "_").padEnd(2, "_");
};
const put = (word, value) => {
  const key = shardOf(word);
  if (!shards.has(key)) shards.set(key, {});
  shards.get(key)[word] = value;
};
for (const word of [...entries.keys()].sort()) {
  const often = (pos) => tagged.get(`${word} ${pos}`) || 0;
  const senses = entries.get(word).map((s) => s.sense).sort((a, b) => often(b[0]) - often(a[0]));
  const ipa = typeof cmu[word] === "string" ? toIpa(cmu[word]) : "";
  if (ipa) spoken++;
  put(word, alsoFormOf.has(word) ? [ipa, alsoFormOf.get(word), ...senses] : [ipa, ...senses]);
}
for (const [form, base] of [...aliases].sort()) put(form, base);

const files = {};
let bytes = 0;
if (!DRY) {
  mkdirSync(OUT, { recursive: true });
  for (const name of readdirSync(OUT)) if (/\.json(\.gz)?$/.test(name)) rmSync(path.join(OUT, name));
}
for (const key of [...shards.keys()].sort()) {
  const packed = gzipSync(JSON.stringify(shards.get(key)), { level: 9 });
  files[key] = packed.length;
  bytes += packed.length;
  if (!DRY) writeFileSync(path.join(OUT, `${key}.json.gz`), packed);
}
const index = { edition: EDITION, words: entries.size, bytes, files };
if (!DRY) writeFileSync(path.join(OUT, "index.json"), `${JSON.stringify(index)}\n`);
const largest = Object.entries(files).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} ${(v / 1024).toFixed(0)}KB`);
console.log(`${entries.size} words (${spoken} with a pronunciation), ${aliases.size} irregular forms`);
console.log(`${shards.size} files, ${(bytes / 1048576).toFixed(1)} MB; largest ${largest.join(", ")}`);
