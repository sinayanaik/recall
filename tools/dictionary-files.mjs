// Reading and writing the files in dictionary/, for the tools that make and check
// them: build-dictionary.mjs, build-hindi.mjs and dictionary-check.mjs.
//
// ── Why they are .js ───────────────────────────────────────────────────────
//
// They were one small .json.gz per first two letters. A network, an antivirus or a
// browser policy that refuses downloads of compressed files refused every one of
// them, and the card could only say it had no Hindi. What such a place does let
// through is what the app itself is made of, so that is what these are now: text, in
// files that end in .js. The app never runs one. It reads the text
// (src/dictionary/files.js), and packs it itself for keeping on the device.
//
//   dictionary/<edition>/part-07.js     export default {
//                                       "bowl":[...],
//                                       "bowler":[...]
//                                       };
//   dictionary/<edition>/index.js       export default {"edition":...,"words":...,
//                                       "files":{"part-07":[bytes, bytes packed]}};
//
// A word to a line, so that a change to one word is a change to one line. Which part
// a word is in is dictionaryPartOf's to say, in src/dictionary/lookup-text.js. The
// folder is named by the edition, and so is the cache: an app that is still running
// when a new edition comes out finds its own gone, and not another's in its place.

import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { dictionaryPartOf } from "../src/dictionary/lookup-text.js";

const OPENING = "export default ";
const textOf = (value) => `${OPENING}${value};\n`;

export function readDictionaryFile(file) {
  const text = readFileSync(file, "utf8");
  if (!text.startsWith(OPENING)) throw new Error(`${file} does not begin with "${OPENING}"`);
  return JSON.parse(text.slice(OPENING.length, text.lastIndexOf("}") + 1));
}

export const dictionaryParts = (dir) => readdirSync(dir).filter((name) => /^part-\d+\.js$/.test(name)).map((name) => name.slice(0, -3)).sort();

// Every word of a dictionary, in one Map: word → its row.
export function readWholeDictionary(dir) {
  return new Map(dictionaryParts(dir).flatMap((part) => Object.entries(readDictionaryFile(path.join(dir, `${part}.js`)))));
}

// `rows` is a Map of word → row. Replaces what is in `dir`, or with `dry` only
// measures. Returns { files: how many, bytes, packed }.
export function writeDictionary(dir, { edition, words, rows, dry = false }) {
  const parts = new Map();
  for (const word of [...rows.keys()].sort()) {
    const part = dictionaryPartOf(word);
    if (!part) throw new Error(`no part for "${word}"`);
    if (!parts.has(part)) parts.set(part, []);
    parts.get(part).push(`${JSON.stringify(word)}:${JSON.stringify(rows.get(word))}`);
  }
  if (!dry) {
    mkdirSync(dir, { recursive: true });
    for (const name of readdirSync(dir)) if (/^(part-\d+|index)\.js$/.test(name)) rmSync(path.join(dir, name));
  }
  const files = {};
  for (const part of [...parts.keys()].sort()) {
    const text = textOf(`{\n${parts.get(part).join(",\n")}\n}`);
    files[part] = [Buffer.byteLength(text), gzipSync(text, { level: 9 }).length];
    if (!dry) writeFileSync(path.join(dir, `${part}.js`), text);
  }
  if (!dry) writeFileSync(path.join(dir, "index.js"), textOf(JSON.stringify({ edition, words, files })));
  const sum = (i) => Object.values(files).reduce((total, size) => total + size[i], 0);
  return { files: parts.size, bytes: sum(0), packed: sum(1) };
}
