// Builds dictionary/hi-3/, the Hindi beside the English dictionary.
//
//   node tools/build-hindi.mjs --langle=DIR --freedict=DIR [--out=DIR]
//   node tools/build-hindi.mjs ... --dry            (sizes only)
//   node tools/build-hindi.mjs ... --show=word,word (what those words get)
//
// Run by hand, once per edition of the sources, after tools/build-dictionary.mjs:
// it reads the English dictionary to know which meanings there are. Its output is
// committed, and nothing here ships to the browser. The sources are plain
// downloads, used as data:
//
//   --langle    package/ of `@langle/en-hi` 2027.101.0 on npm: the Hindi in the
//               English Wiktionary's translation tables and in its Hindi entries,
//               and, for words neither has, Hindi written by an AI
//   --freedict  usr/share/dictd of Ubuntu's `dict-freedict-eng-hin` 2018.10.21-3:
//               FreeDict's English–Hindi, which is IIIT Hyderabad's Shabdanjali
//
// and tools/hindi-written/, which is in this repository: the formal Hindi that none
// of those has, written by an AI and kept as lists to be read and put right. Its
// README.md says how.
//
// ── What comes out ─────────────────────────────────────────────────────────
//
// The same files as the English (tools/dictionary-files.mjs), divided by the same
// rule, with an edition of their own. In each:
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
//             from the word this is a form of; "ai=word" for both. With "f:" in
//             front it is about the formal words only, and the everyday ones are
//             a dictionary's: "f:ai"
//
// Missing trailing fields are left off. Change a word here and raise EDITION, in
// src/dictionary/hindi.js and sw.js too; tools/dictionary-check.mjs compares them.

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { LOOKUP_MAX_WORDS, baseFormsOf } from "../src/dictionary/lookup-text.js";
import { readWholeDictionary, writeDictionary } from "./dictionary-files.mjs";
import { isLoanOf, registerOf } from "./hindi-register.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, fallback = "") => (process.argv.find((a) => a.startsWith(`--${name}=`)) || "").slice(name.length + 3) || fallback;
const LANGLE = arg("langle");
const FREEDICT = arg("freedict");
const EDITION = "hi-3";
const OUT = path.resolve(arg("out", path.join(ROOT, `dictionary/${EDITION}`)));
const SHOW = arg("show").split(",").filter(Boolean);
const DRY = process.argv.includes("--dry") || SHOW.length > 0;
if (!LANGLE || !FREEDICT) {
  console.error("build-hindi: give --langle=DIR --freedict=DIR (see the top of this file).");
  process.exit(2);
}

const MAX_GROUPS = 5; // of one part of speech, from a dictionary that does not number them as the card does
const MAX_TERMS = 4; // of one register, in one group
const MAX_TERM_CHARS = 44;
const MAX_HINT_CHARS = 64;

// ── The English it goes beside ─────────────────────────────────────────────
const english = new Map(); // word → [{ pos, gloss, example, synonyms }]
for (const [word, row] of readWholeDictionary(path.join(ROOT, "dictionary/en-2"))) {
  if (!Array.isArray(row)) continue;
  english.set(word, row.slice(1).filter(Array.isArray).map(([pos, gloss, example = "", synonyms = ""]) => ({
    pos, gloss, example, synonyms: synonyms ? synonyms.split(", ") : []
  })));
}

// ── Cleaning a Hindi term ──────────────────────────────────────────────────
// Split at the commas that are not inside brackets.
const splitTerms = (text) => String(text || "").split(/[,;](?![^(]*\))/);

// Obscene words and slurs, which the sources have for "love" and "rear" as much as for
// what one would expect. The word beside them says the same and can be read aloud.
const COARSE = /(?:^|[\s(-])(?:चोद|चुद|चूत|चूची|गांड(?!ीव)|गाँड|लंड(?!न)|लुंड|लौड़|रंडी|रण्डी|भोसड़|भड़ुआ|कालू)|मादरचोद|बकचोद|हरामज|हब्शी|हब्शन|हबशी|हबसी|नीग्रो|^(?:बुर|मूत|मूतना)$/;
const MISSPELT = [["बिज्ञान", "विज्ञान"], ["ब्याकरण", "व्याकरण"], ["व्यहवार", "व्यवहार"]];

// What the sources have against a word and is not what it means.
const WRONG = new Map(Object.entries({
  fear: ["भद्दा दिखनेवाला व्यक्ति"], defeat: ["जीतना"], princess: ["रानी", "महारानी"], river: ["शैलजा"], motion: ["चलना"], weakness: ["शौक"], fell: ["गिराना"], mass: ["क्रीस्त याग"],
  slavonic: ["ऊरोप में दासवृत्ति करनेवाले लोगों की भाषा"]
}));
const notWrong = (word) => (term) => !WRONG.get(word)?.includes(term);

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
  if (COARSE.test(term)) return "";
  if (term.length > MAX_TERM_CHARS || term.replace(/[^\u0904-\u0939]/g, "").length < 1) return "";
  const open = (term.match(/\(/g) || []).length;
  return open === (term.match(/\)/g) || []).length ? MISSPELT.reduce((text, [wrong, right]) => text.replaceAll(wrong, right), term) : "";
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
        pos: POS[pos] || "", terms: splitTerms(text.replace(/^Hindi:/, "")).map(cleanTerm).filter(Boolean).filter(notWrong(word)), hint: readHint(gloss), gloss: String(gloss || ""), sense: 0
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
      pos, terms: splitTerms(part.split("\n")[0]).map(cleanTerm).filter(Boolean).filter(notWrong(word)), hint: "", gloss: "", sense: 0,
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

// ── Written here ───────────────────────────────────────────────────────────
// A line of tools/hindi-written/ is for one meaning, and says what its formal Hindi
// is: whatever stood there goes. The everyday words stay, being a dictionary's.
const WRITTEN = path.join(ROOT, "tools/hindi-written");
const written = []; // { word, sense, formal, everyday }
for (const file of readdirSync(WRITTEN).filter((name) => name.endsWith(".txt")).sort()) {
  readFileSync(path.join(WRITTEN, file), "utf8").split("\n").forEach((line, i) => {
    if (!line.trim() || line.startsWith("#")) return;
    const [, word, sense, formal = "", everyday = ""] = /^([a-z0-9][^:]*?) (\d+): ([^|]*)(?:\| (.*))?$/.exec(line) || [];
    const terms = [formal, everyday].map((text) => splitTerms(text).filter((term) => term.trim()));
    const clean = terms.map((list) => list.map(cleanTerm).filter(Boolean));
    const wrong = !word ? "is not `word number: formal | everyday`"
      : clean.flat().length !== terms.flat().length || !clean.flat().length ? "has something that is not a Hindi word"
        : Number(sense) ? !english.get(word)?.[sense - 1] && "is for a meaning the dictionary does not have"
          : english.get(word)?.length && "has no number, and the word has numbered meanings";
    if (wrong) { console.error(`build-hindi: ${file}:${i + 1} ${wrong}: ${line}`); process.exit(1); }
    written.push({ word, sense: Number(sense), formal: clean[0], everyday: clean[1] });
  });
}

// Where a line for this meaning goes: after those for the meanings before it.
function place(groups, group) {
  const at = groups.findIndex((g) => g.pos === group.pos && (!g.sense || g.sense > group.sense));
  const last = groups.findLastIndex((g) => g.pos === group.pos);
  groups.splice(at !== -1 ? at : last !== -1 ? last + 1 : groups.length, 0, group);
}

const byAi = (note) => /^(?:f:)?ai/.test(note);
const writtenFor = new Map(); // word → the senses written for
for (const { word, sense, formal, everyday } of written) {
  const groups = hindi.get(word) || [];
  const pos = sense ? english.get(word)[sense - 1].pos : "";
  const known = new Set(groups.filter((g) => !byAi(g.note)).flatMap((g) => [...g.formal, ...g.everyday]).map(sameWordKey));
  const old = groups.find((g) => g.pos === pos && g.sense === sense);
  const mine = new Set([...formal, ...everyday].map(sameWordKey));
  const theirs = (old && !byAi(old.note) ? [...old.everyday, ...(formal.length ? [] : old.formal)] : []).filter((term) => !formal.some((f) => sameWordKey(f) === sameWordKey(term)));
  const fromPeople = [...formal, ...(theirs.length ? [] : everyday)].every((term) => known.has(sameWordKey(term)));
  const group = { pos, formal, everyday: theirs.length ? theirs : everyday, hint: old?.hint || "", sense, note: fromPeople ? "" : theirs.length ? "f:ai" : "ai" };
  // The same words said again, for no meaning in particular, say nothing more. An AI's
  // guesses for the word at large are not wanted beside its words for the meaning.
  const rest = groups.filter((g) => g !== old && !(g.pos === pos && !g.sense && byAi(g.note))).map((g) => (g.sense || g.pos !== pos ? g : {
    ...g, formal: g.formal.filter((term) => !mine.has(sameWordKey(term))), everyday: g.everyday.filter((term) => !mine.has(sameWordKey(term)))
  })).filter((g) => g.formal.length || g.everyday.length);
  place(rest, group);
  hindi.set(word, rest);
  if (!writtenFor.has(word)) writtenFor.set(word, new Set());
  writtenFor.get(word).add(sense);
}
const direct = new Set(hindi.keys());

// ── Borrowed ───────────────────────────────────────────────────────────────
// From a word that means the same: WordNet lists them together under one meaning,
// so the meaning has to be the same one, and the Hindi has to be known to be for it.
// A dictionary's goes before an AI's; an AI's is for the meaning, and so for every
// word that has it, which is why those do not say what word they are from.
const meaningKey = (sense) => `${sense.pos}|${sense.gloss}`;
const formalFor = new Map(); // meaning → { from, group }
for (const word of direct) {
  const senses = english.get(word) || [];
  for (const group of hindi.get(word)) {
    const sense = senses[group.sense - 1];
    if (!sense || !group.formal.length) continue;
    const had = formalFor.get(meaningKey(sense));
    if (!had || (byAi(had.group.note) && !byAi(group.note))) formalFor.set(meaningKey(sense), { from: word, group });
  }
}

let bySynonym = 0;
for (const [word, senses] of english) {
  const groups = [...(hindi.get(word) || [])];
  const had = groups.length;
  let filled = 0;
  senses.forEach((sense, i) => {
    const at = groups.findIndex((g) => g.pos === sense.pos && g.sense === i + 1);
    const found = formalFor.get(meaningKey(sense));
    if (!found || groups[at]?.formal.length) return;
    const { from, group } = found;
    const note = byAi(group.note) ? "ai" : `=${from}`;
    if (at !== -1) {
      const formal = group.formal.filter((term) => !groups[at].everyday.some((e) => sameWordKey(e) === sameWordKey(term)));
      if (!formal.length) return;
      groups[at] = { ...groups[at], formal, note: groups[at].note ? note : `f:${note}` };
    } else place(groups, { pos: sense.pos, formal: group.formal, everyday: note === "ai" && !group.note.startsWith("ai") ? [] : group.everyday, hint: "", sense: i + 1, note });
    filled++;
  });
  if (filled) hindi.set(word, groups);
  if (filled && !had) bySynonym++;
}
const borrowedNote = (group, from) => (byAi(group.note) ? "ai" : "") + `=${from}`;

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

let byRoot = 0;
for (const word of english.keys()) {
  if (hindi.has(word) || word.includes(" ")) continue;
  const root = rootsOf(word).find((r) => direct.has(r));
  if (!root) continue;
  hindi.set(word, hindi.get(root).slice(0, 3).map((g) => ({ ...g, sense: 0, note: borrowedNote(g, root) })));
  byRoot++;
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

const made = writeDictionary(OUT, { edition: EDITION, words: hindi.size, rows: new Map([...hindi].map(([word, groups]) => [word, row(groups)])), dry: DRY });

const all = [...hindi.values()];
const single = [...english.keys()].filter((w) => !w.includes(" "));
console.log(`${hindi.size} words: ${direct.size} their own (${written.length} meanings of ${writtenFor.size} words from tools/hindi-written), ${bySynonym} by a word that means the same, ${byRoot} by the word they come from`);
console.log(`${all.filter((g) => g.some((x) => x.formal.length)).length} with a formal word; ${single.filter((w) => hindi.has(w)).length} of the ${single.length} single words in the English dictionary`);
console.log(`${made.files} files, ${(made.bytes / 1048576).toFixed(1)} MB, ${(made.packed / 1048576).toFixed(1)} MB packed`);
