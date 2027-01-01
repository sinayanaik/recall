// Builds dictionary/hi1/, the Hindi beside the English dictionary.
//
//   node tools/build-hindi.mjs --langle=DIR --freedict=DIR [--out=DIR]
//   node tools/build-hindi.mjs ... --dry            (sizes only)
//   node tools/build-hindi.mjs ... --show=word,word (what those words get)
//
// Run by hand, once per edition of the sources, after tools/build-dictionary.mjs:
// it reads dictionary/wn31/ to know which meanings there are. Its output is
// committed, and nothing here ships to the browser. The sources are plain
// downloads, used as data:
//
//   --langle    package/ of `@langle/en-hi` 2027.101.0 on npm: the Hindi in the
//               English Wiktionary's translation tables and in its Hindi entries,
//               and, for words neither has, Hindi written by an AI
//   --freedict  usr/share/dictd of Ubuntu's `dict-freedict-eng-hin` 2018.10.21-3:
//               FreeDict's English–Hindi, which is IIIT Hyderabad's Shabdanjali
//
// ── What comes out ─────────────────────────────────────────────────────────
//
// The same shape as the English: one gzipped JSON file per first two letters,
// filed by the same rule, with its own index.json and its own edition. In each:
//
//   { "cell": [[pos, formal, everyday, hint, sense, note], ...], ... }
//
//   pos       n v a r, or "" for what WordNet has no part of speech for ("with")
//   formal    Sanskrit-derived words, comma separated; see hindi-register.mjs
//   everyday  the others
//   hint      a few words of English saying which meaning, where there are several
//   sense     which of the English entry's meanings this is, counting from 1; 0
//             when it could not be told
//   note      "ai" for one an AI wrote; "=word" for one borrowed from a synonym or
//             from the word this is a form of; "ai=word" for both
//
// Missing trailing fields are left off. Change a word here and raise EDITION, in
// src/dictionary/hindi.js and sw.js too; tools/dictionary-check.mjs compares them.

import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { LOOKUP_MAX_WORDS, baseFormsOf, dictionaryShardOf } from "../src/dictionary/lookup-text.js";
import { isLoanOf, registerOf } from "./hindi-register.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, fallback = "") => (process.argv.find((a) => a.startsWith(`--${name}=`)) || "").slice(name.length + 3) || fallback;
const LANGLE = arg("langle");
const FREEDICT = arg("freedict");
const OUT = path.resolve(arg("out", path.join(ROOT, "dictionary/hi1")));
const SHOW = arg("show").split(",").filter(Boolean);
const DRY = process.argv.includes("--dry") || SHOW.length > 0;
const EDITION = "hi-1";
if (!LANGLE || !FREEDICT) {
  console.error("build-hindi: give --langle=DIR --freedict=DIR (see the top of this file).");
  process.exit(2);
}

const MAX_GROUPS = 5; // of one part of speech
const MAX_TERMS = 4; // of one register, in one group
const MAX_TERM_CHARS = 44;
const MAX_HINT_CHARS = 64;

// ── The English it goes beside ─────────────────────────────────────────────
const english = new Map(); // word → [{ pos, gloss, example, synonyms }]
const ENGLISH_DIR = path.join(ROOT, "dictionary/wn31");
for (const file of readdirSync(ENGLISH_DIR)) {
  if (!file.endsWith(".json.gz")) continue;
  for (const [word, row] of Object.entries(JSON.parse(gunzipSync(readFileSync(path.join(ENGLISH_DIR, file)))))) {
    if (!Array.isArray(row)) continue;
    english.set(word, row.slice(1).filter(Array.isArray).map(([pos, gloss, example = "", synonyms = ""]) => ({
      pos, gloss, example, synonyms: synonyms ? synonyms.split(", ") : []
    })));
  }
}

// ── Cleaning a Hindi term ──────────────────────────────────────────────────
// Split at the commas that are not inside brackets.
const splitTerms = (text) => String(text || "").split(/[,;](?![^(]*\))/);

function cleanTerm(raw) {
  const term = raw
    .replace(/[~_]/g, " ")
    .replace(/\{[^}]*\}|\[[^\]]*\]/g, " ") // Shabdanjali's remarks to itself
    .replace(/^[\s.…]+|[\s.…|]+$/g, "")
    .replace(/:$/, "\u0903") // पुन: — a visarga typed as a colon
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .trim();
  // Hindi and nothing else. What the source's old encoding broke has Latin
  // letters left in the middle of it, and an English sentence has nothing but.
  if (!/^[\u0900-\u0963\u0970-\u097F][\u0900-\u0963\u0970-\u097F\s()\-/!]*$/.test(term)) return "";
  // A lone vowel sign at the start, or two in a row: broken by the same.
  if (/^[\u093e-\u094d\u0900-\u0903]/.test(term) || /[\u093e-\u094c]{2}/.test(term)) return "";
  if (term.length > MAX_TERM_CHARS || term.replace(/[^\u0904-\u0939]/g, "").length < 1) return "";
  const open = (term.match(/\(/g) || []).length;
  return open === (term.match(/\)/g) || []).length ? term : "";
}

// अंग्रेज़ी and अंग्रेजी, सम्बन्ध and संबंध, प्रकाश-संश्लेषण and प्रकाश संश्लेषण: one word.
const sameWordKey = (term) => term.normalize("NFD").replace(/\u093c/g, "").replace(/[ङञणनम]\u094d(?=[क-म])/g, "\u0902").replace(/\u0901/g, "\u0902").replace(/[\s\-]/g, "");

// A group as it is built: { pos, terms: [], hint, example, sense, note }.
const POS = { noun: "n", "proper noun": "n", abbreviation: "n", verb: "v", auxiliary: "v", adjective: "a", adverb: "r", N: "n", PropN: "n", V: "v", VT: "v", VI: "v", VTI: "v", PhrV: "v", PhrVT: "v", PhrVI: "v", VP: "v", AuxV: "v", MV: "v", Adj: "a", Adv: "r", "Adv.": "r", "N/Adj": "n" };

function readHint(gloss) {
  let hint = String(gloss || "").replace(/\s*[—-] see also .*$/, "").replace(/\s*\(cognates\)/, "").replace(/^synonym of .*/, "").replace(/\s+/g, " ").trim().replace(/[.;:]$/, "");
  if (hint.length > MAX_HINT_CHARS) hint = `${hint.slice(0, MAX_HINT_CHARS).replace(/[\s,;(]+\S*$/, "")}…`;
  return hint;
}

// ── Wiktionary's, and the AI's ─────────────────────────────────────────────
const fromWiktionary = new Map();
const fromAi = new Map();
const HINDI_ENTRIES = 1;
const WIKIDATA = 2;
for (const file of ["dict-1.json", "dict-2.json", "dict-3.json", "capital.json"]) {
  for (const [spelt, [senses, source]] of Object.entries(JSON.parse(readFileSync(path.join(LANGLE, file), "utf8")))) {
    const word = spelt.toLowerCase();
    // Wikidata's are the names of companies and albums.
    if (source === WIKIDATA || word.split(" ").length > LOOKUP_MAX_WORDS || !/^[a-z]/.test(word)) continue;
    // Which of them an AI wrote: in an entry said to be Wiktionary's Hindi half, none.
    // In the others, the ones without the English a translation table puts beside them.
    const byAi = ([, , gloss]) => source !== HINDI_ENTRIES && !gloss;
    for (const [to, mine] of [[fromWiktionary, senses.filter((s) => !byAi(s))], [fromAi, senses.filter(byAi)]]) {
      const groups = mine.map(([pos, text, gloss]) => ({
        pos: POS[pos] || "", terms: splitTerms(text.replace(/^Hindi:/, "")).map(cleanTerm).filter(Boolean), hint: readHint(gloss), gloss: String(gloss || ""), sense: 0
      })).filter((g) => g.terms.length);
      // "march" and "March" both: a month looked up is not a walk.
      if (groups.length) to.set(word, [...(to.get(word) || []), ...groups]);
    }
  }
}

// ── Shabdanjali's ──────────────────────────────────────────────────────────
const fromShabdanjali = new Map();
{
  const text = gunzipSync(readFileSync(path.join(FREEDICT, "freedict-eng-hin.dict.dz")));
  const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const number = (s) => [...s].reduce((sum, c) => sum * 64 + DIGITS.indexOf(c), 0);
  for (const line of readFileSync(path.join(FREEDICT, "freedict-eng-hin.index"), "utf8").split("\n")) {
    const [spelt, at, length] = line.split("\t");
    const word = String(spelt || "").toLowerCase();
    if (!length || !/^[a-z]/.test(word) || word.split(" ").length > LOOKUP_MAX_WORDS) continue;
    const entry = text.subarray(number(at), number(at) + number(length)).toString("utf8");
    const pos = POS[/<([^>]*)>/.exec(entry.split("\n")[0])?.[1]] || "";
    const groups = entry.split(/^\s*\d+\.\s*/m).slice(1).map((part) => ({
      pos, terms: splitTerms(part.split("\n")[0]).map(cleanTerm).filter(Boolean), hint: "", gloss: "", sense: 0,
      examples: [...part.matchAll(/"([^"]{6,})"/g)].map((m) => m[1])
    })).filter((g) => g.terms.length);
    if (groups.length) fromShabdanjali.set(word, [...(fromShabdanjali.get(word) || []), ...groups]);
  }
}

// ── Which meaning is meant ─────────────────────────────────────────────────
// The two dictionaries word a meaning differently, so they are matched on the
// words they share, each worth more the rarer it is. Only a clear winner counts:
// told nothing, the card shows the Hindi for the part of speech, which is true;
// told the wrong meaning, it would be saved with the wrong Hindi.
const STOP = new Set("a an the of or and to in on for with by is are be as at from that which who it its his her one someone something somebody person used especially usually not no any some into than such other etc e g being having state quality act used make made".split(" "));
const stems = (text) => new Set(String(text || "").toLowerCase().replace(/[^a-z ]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)).map((w) => w.replace(/(?:ations?|ing|ed|es|s|ly|ity|ness)$/, "").slice(0, 7)));
const seen = new Map();
for (const senses of english.values()) for (const s of senses) for (const w of stems(s.gloss)) seen.set(w, (seen.get(w) || 0) + 1);
const weight = (w) => Math.log(1 + 120000 / (1 + (seen.get(w) || 0)));

function matchSense(word, group) {
  const senses = (english.get(word) || []).map((sense, i) => ({ ...sense, at: i + 1 })).filter((sense) => sense.pos === group.pos);
  if (senses.length === 1) return senses[0].at;
  if (!senses.length) return 0;
  const plain = (text) => text.toLowerCase().replace(/[^a-z ]/g, "").trim();
  for (const example of group.examples || []) {
    const hit = senses.find((sense) => sense.example && plain(sense.example) === plain(example));
    if (hit) return hit.at;
  }
  const want = stems(group.gloss);
  for (const w of stems(word)) want.delete(w);
  if (!want.size) return 0;
  const total = [...want].reduce((sum, w) => sum + weight(w), 0);
  const scored = senses.map((sense) => {
    const has = stems(`${sense.gloss} ${sense.synonyms.join(" ")}`);
    return { at: sense.at, score: [...want].filter((w) => has.has(w)).reduce((sum, w) => sum + weight(w), 0) / total };
  }).sort((a, b) => b.score - a.score);
  return scored[0].score >= 0.3 && scored[0].score >= 1.4 * (scored[1]?.score || 0) ? scored[0].at : 0;
}

// ── Put together ───────────────────────────────────────────────────────────
const hindi = new Map(); // word → groups
const isLoan = (word, term) => word.split(" ").some((part) => isLoanOf(term, part));

function packed(word, groups, note) {
  const out = [];
  const have = new Set(); // "n" + the word's key: said once per part of speech
  const count = {};
  for (const group of groups) {
    const fresh = group.terms.filter((term) => {
      const key = group.pos + sameWordKey(term);
      if (have.has(key)) return false;
      have.add(key);
      return true;
    });
    if (!fresh.length || (count[group.pos] = (count[group.pos] || 0) + 1) > MAX_GROUPS) continue;
    const formal = fresh.filter((term) => registerOf(term) === "formal" && !isLoan(word, term)).slice(0, MAX_TERMS);
    const everyday = fresh.filter((term) => registerOf(term) !== "formal" || isLoan(word, term)).slice(0, MAX_TERMS);
    out.push({ pos: group.pos, formal, everyday, hint: group.hint, sense: matchSense(word, group), note });
  }
  // Two lines for one meaning are one line, and so are two that nothing tells apart.
  const joined = [];
  const add = (have, more) => [...have, ...more].slice(0, MAX_TERMS);
  for (const group of out) {
    const same = joined.find((g) => g.pos === group.pos && g.sense === group.sense && (group.sense || (!g.hint && !group.hint)));
    if (!same) { joined.push(group); continue; }
    same.formal = add(same.formal, group.formal);
    same.everyday = add(same.everyday, group.everyday);
  }
  return joined;
}

for (const word of new Set([...fromWiktionary.keys(), ...fromShabdanjali.keys(), ...fromAi.keys()])) {
  const people = [...(fromWiktionary.get(word) || []), ...(fromShabdanjali.get(word) || [])];
  // An AI's only where no dictionary has the word at all.
  const groups = people.length ? packed(word, people, "") : packed(word, fromAi.get(word), "ai");
  if (groups.length) hindi.set(word, groups);
}
const direct = new Set(hindi.keys());

// ── Borrowed ───────────────────────────────────────────────────────────────
const borrowedNote = (group, from) => `${group.note === "ai" ? "ai" : ""}=${from}`;

// From a word that means the same: WordNet lists them together under one meaning,
// so the meaning has to be the same one, and the Hindi has to be known to be for it.
function fromSynonym(word) {
  const groups = [];
  english.get(word).forEach((sense, i) => {
    for (const other of sense.synonyms) {
      const from = other.toLowerCase();
      if (!direct.has(from) || from === word) continue;
      const at = (english.get(from) || []).findIndex((s) => s.pos === sense.pos && s.gloss === sense.gloss) + 1;
      const hit = at && hindi.get(from).find((g) => g.sense === at);
      if (!hit) continue;
      groups.push({ ...hit, sense: i + 1, hint: "", note: borrowedNote(hit, from) });
      return;
    }
  });
  return groups;
}

// From the word it is made of: "frustrated" has an entry of its own in WordNet, as
// an adjective, and Hindi only as "frustrate". The card says which word it is from.
function rootsOf(word) {
  const roots = [...baseFormsOf(word)];
  if (/ily$/.test(word)) roots.push(`${word.slice(0, -3)}y`);
  if (/ally$/.test(word)) roots.push(word.slice(0, -2), word.slice(0, -4));
  else if (/ly$/.test(word)) roots.push(word.slice(0, -2), `${word.slice(0, -1)}e`);
  if (/iness$/.test(word)) roots.push(`${word.slice(0, -5)}y`);
  else if (/ness$/.test(word)) roots.push(word.slice(0, -4));
  return roots.filter((root) => root.length > 3);
}

let bySynonym = 0;
let byRoot = 0;
for (const word of english.keys()) {
  if (direct.has(word)) continue;
  let groups = fromSynonym(word);
  if (groups.length) bySynonym++;
  else if (!word.includes(" ")) {
    const root = rootsOf(word).find((r) => direct.has(r));
    if (root) {
      groups = hindi.get(root).slice(0, 3).map((g) => ({ ...g, sense: 0, note: borrowedNote(g, root) }));
      byRoot++;
    }
  }
  if (groups.length) hindi.set(word, groups.slice(0, MAX_GROUPS));
}

// ── Written out ────────────────────────────────────────────────────────────
function row(groups) {
  // A hint is for telling lines apart; one line of its kind needs none.
  const many = (group) => groups.filter((g) => g.pos === group.pos).length > 1;
  return groups.map((g) => {
    const out = [g.pos, g.formal.join(", "), g.everyday.join(", "), many(g) ? g.hint : "", g.sense, g.note];
    while (!out[out.length - 1]) out.pop();
    return out;
  });
}

for (const word of SHOW) console.log(word, JSON.stringify(hindi.has(word) ? row(hindi.get(word)) : null));

const shards = new Map();
for (const word of [...hindi.keys()].sort()) {
  const key = dictionaryShardOf(word);
  if (!shards.has(key)) shards.set(key, {});
  shards.get(key)[word] = row(hindi.get(word));
}
const files = {};
let bytes = 0;
if (!DRY) {
  mkdirSync(OUT, { recursive: true });
  for (const name of readdirSync(OUT)) if (/\.json(\.gz)?$/.test(name)) rmSync(path.join(OUT, name));
}
for (const key of [...shards.keys()].sort()) {
  const data = gzipSync(JSON.stringify(shards.get(key)), { level: 9 });
  files[key] = data.length;
  bytes += data.length;
  if (!DRY) writeFileSync(path.join(OUT, `${key}.json.gz`), data);
}
if (!DRY) writeFileSync(path.join(OUT, "index.json"), `${JSON.stringify({ edition: EDITION, words: hindi.size, bytes, files })}\n`);

const all = [...hindi.values()];
const single = [...english.keys()].filter((w) => !w.includes(" "));
console.log(`${hindi.size} words: ${direct.size} their own (${all.filter((g) => g[0].note === "ai").length} by an AI), ${bySynonym} by a synonym, ${byRoot} by the word they come from`);
console.log(`${all.filter((g) => g.some((x) => x.formal.length)).length} with a formal word; ${single.filter((w) => hindi.has(w)).length} of the ${single.length} single words in the English dictionary`);
console.log(`${shards.size} files, ${(bytes / 1048576).toFixed(1)} MB`);
