// Builds tools/hindi-in-use.txt: Hindi words that people are known to write.
//
//   node tools/build-hindi-in-use.mjs --wordfreq=FILE --hunspell=FILE
//
// Run by hand, and hardly ever. Its output is committed, and tools/hindi-in-use.mjs
// holds every word an AI wrote for the dictionary against it. The sources are plain
// downloads, used as data:
//
//   --wordfreq  wordfreq/data/small_hi.msgpack.gz of `wordfreq` 3.1.1 on PyPI: every
//               word met at least once in a million, in Hindi Wikipedia, the web,
//               Twitter and Reddit
//   --hunspell  usr/share/hunspell/hi_IN.dic of Ubuntu's `hunspell-hi` 24.2.1: the
//               janabhaaratii team's spelling list

import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const arg = (name) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || "").slice(name.length + 3);
if (!arg("wordfreq") || !arg("hunspell")) {
  console.error("build-hindi-in-use: give --wordfreq=FILE --hunspell=FILE (see the top of this file).");
  process.exit(2);
}

// MessagePack, as much of it as a wordfreq file has: a list whose first item is a small
// map, and each after that a list of words, a hundredth of a power of ten rarer each.
function unpack(bytes) {
  let at = 0;
  const take = (n) => { at += n; return bytes.subarray(at - n, at); };
  const size = (n) => take(n).readUIntBE(0, n);
  const text = (n) => take(n).toString("utf8");
  const list = (n) => Array.from({ length: n }, read);
  const map = (n) => Object.fromEntries(Array.from({ length: n }, () => [read(), read()]));
  function read() {
    const type = size(1);
    if (type < 0x80) return type;
    if (type < 0x90) return map(type & 15);
    if (type < 0xa0) return list(type & 15);
    if (type < 0xc0) return text(type & 31);
    if (type === 0xd9) return text(size(1));
    if (type === 0xda) return text(size(2));
    if (type === 0xdc) return list(size(2));
    if (type === 0xdd) return list(size(4));
    throw new Error(`MessagePack: unexpected 0x${type.toString(16)} at ${at - 1}`);
  }
  return read();
}

const HINDI = /^[\u0900-\u0963\u0970-\u097f][\u0900-\u0963\u0970-\u097f-]*$/;
const [, ...byRarity] = unpack(gunzipSync(readFileSync(arg("wordfreq"))));
const met = byRarity.flat();
const spelt = readFileSync(arg("hunspell"), "utf8").split("\n").slice(1).map((line) => line.split("/")[0].trim());
const words = [...new Set([...met, ...spelt].map((word) => word.normalize("NFC")))].filter((word) => HINDI.test(word)).sort();

writeFileSync(new URL("./hindi-in-use.txt", import.meta.url), `# Hindi words that people are known to write. Made by tools/build-hindi-in-use.mjs from
# wordfreq 3.1.1 (Robyn Speer; CC BY-SA 4.0) and hunspell-hi 24.2.1 (the janabhaaratii
# team; GPL 2 or later), and read by tools/hindi-in-use.mjs. Not by hand: a word added
# here because it ought to be a word is what this list is there to stop.
${words.join("\n")}
`);
console.log(`${words.length} words: ${met.length} met in real text, ${spelt.length} from the spelling list`);
