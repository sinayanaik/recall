// The dictionary: is it all there, and does it answer for the words on a page?
//
//   node tools/dictionary-check.mjs            (both halves)
//   node tools/dictionary-check.mjs --quick    (no browser)
//
// The first half is Node alone. It reads every file in dictionary/en-2/, so a
// truncated file, a word filed where the app will not look for it, or an edition
// that only two of its three owners agree on fails here rather than as "No entry"
// on somebody's phone. Then what a selection is turned into: the full stop after
// a word, the hyphen a PDF broke it with, the ending to take off.
//
// The same again for the Hindi in dictionary/hi-3/, and how much of it there is: the
// share of words with a formal Hindi word may not fall. Every word there is in either is
// then saved with everything it means, and read back. Then three lists gone through word by word:
// of ordinary English words, the formal Hindi each must have (tools/hindi-known-words.txt);
// of Hindi words, which are formal and which everyday; and of English ones, how each is
// said, in Hindi letters and in plain English.
//
// The second drives the app's own lookup in a browser: kept after the first use
// and answering with the network gone, the online dictionary asked only for what
// is not here and sent only the word, and what is said when nobody can be asked. Then
// a network that refuses compressed files, as some do: nothing may depend on one.
// dictionaryapi.dev is played by this file. What it really answers is the one
// thing nothing here can know.

import { spawn } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dictionaryParts, readDictionaryFile } from "./dictionary-files.mjs";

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
const { baseFormsOf, cleanLookupText, dictionaryPartOf, isLookupText, spellingsOf } = await load("src/dictionary/lookup-text.js");
const lookupSource = readFileSync(path.join(ROOT, "src/dictionary/lookup.js"), "utf8");
const edition = /DICTIONARY_EDITION = "([^"]+)"/.exec(lookupSource)?.[1];
const DIR = path.join(ROOT, "dictionary", edition);
const index = readDictionaryFile(path.join(DIR, "index.js"));
const onDisk = dictionaryParts(DIR);
check(same(onDisk, Object.keys(index.files).sort()), "index.js lists the files that are there", { disk: onDisk.length, listed: Object.keys(index.files).length });

const shards = {};
const broken = [];
const misfiled = [];
const dangling = [];
const odd = [];
let words = 0;
let bytes = 0;
for (const key of onDisk) {
  const file = path.join(DIR, `${key}.js`);
  const size = readFileSync(file).length;
  bytes += index.files[key]?.[1] || 0;
  if (size !== index.files[key]?.[0]) broken.push(`${key}: size`);
  try { shards[key] = readDictionaryFile(file); } catch (error) { broken.push(`${key}: ${error.message}`); shards[key] = {}; }
}
const row = (word) => shards[dictionaryPartOf(word)]?.[word];
for (const [key, entries] of Object.entries(shards)) {
  for (const [word, value] of Object.entries(entries)) {
    if (dictionaryPartOf(word) !== key) misfiled.push(word);
    const bases = typeof value === "string" ? [value] : value.slice(1).filter((v) => typeof v === "string");
    for (const base of bases) if (!Array.isArray(row(base))) dangling.push(`${word} → ${base}`);
    if (typeof value === "string") continue;
    words++;
    const senses = value.slice(1).filter(Array.isArray);
    if (!senses.length || senses.some(([pos, meaning]) => !"nvar".includes(pos) || !meaning)) odd.push(word);
  }
}
check(!broken.length, "every one can be read, at the size it is listed with", broken.slice(0, 5));
check(!misfiled.length, "every word is in the file the app looks for it in", misfiled.slice(0, 5));
check(!dangling.length, "every irregular form points at a word that is there", dangling.slice(0, 5));
check(!odd.length && words === index.words, "every word has a part of speech and a meaning", { odd: odd.slice(0, 5), words, listed: index.words });
check(bytes <= 10 * 1048576, "all of it is under 10 MB to download", `${(bytes / 1048576).toFixed(1)} MB`);

const swName = /DICTIONARY_CACHE_NAME = "([^"]+)"/.exec(readFileSync(path.join(ROOT, "sw.js"), "utf8"))?.[1];
check(edition === index.edition && swName === `recall-dictionary-${edition}`, "the app, the service worker and the files are of one edition", { edition, files: index.edition, swName });
// What the worker steps aside for is the data, and not the code of the same name:
// unanswered offline, one module is an app that does not start.
const swSource = readFileSync(path.join(ROOT, "sw.js"), "utf8");
const asideText = /if \(isSameOrigin && \/(.+)\/\.test\(url\.pathname\)\) return;/.exec(swSource)?.[1] || "(?!)";
const aside = new RegExp(asideText);
check(aside.test(`/recall/dictionary/${edition}/part-01.js`) && aside.test(`/recall/dictionary/${/HINDI_EDITION = "([^"]+)"/.exec(readFileSync(path.join(ROOT, "src/dictionary/hindi.js"), "utf8"))?.[1]}/part-01.js`) && !aside.test("/recall/src/dictionary/lookup.js"), "the service worker leaves the words to the page, and still serves the code", asideText);
// Some networks refuse a compressed file whatever is in it, and every one of these used
// to be one. Only what the app itself is made of is sure to arrive.
const inDictionary = readdirSync(path.join(ROOT, "dictionary"), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name);
check(inDictionary.every((name) => /\.(js|txt)$/.test(name)), "no file here is of a kind a network may refuse", inDictionary.filter((name) => !/\.(js|txt)$/.test(name)).slice(0, 5));
const licence = readFileSync(path.join(ROOT, "dictionary/LICENSE.txt"), "utf8");
check(/Princeton University/.test(licence) && /Carnegie Mellon University/.test(licence), "both works' licences are beside them");

const first = (word) => { const e = row(word); return Array.isArray(e) ? e.find(Array.isArray) : null; };
check(first("run")?.[0] === "v" && first("book")?.[0] === "n", "a word opens with what it mostly is: run a verb, book a noun", [first("run"), first("book")]);
check(row("ephemeral")?.[0] === "ɪˈfɛmɚəl", "said as IPA, with the stress where it falls", row("ephemeral")?.[0]);

// ── The Hindi ──────────────────────────────────────────────────────────────
console.log("── the Hindi ──");
const { HINDI_EDITION, hindiLineFor, readHindiRow } = await load("src/dictionary/hindi.js");
const HINDI_DIR = path.join(ROOT, "dictionary", HINDI_EDITION);
const hindiIndex = readDictionaryFile(path.join(HINDI_DIR, "index.js"));
const hindi = {};
// Not a list of all there is, only of what the sources had and the build takes out.
const COARSE_HINDI = /(?:^|[\s,(-])(?:चोद|चुद|चूत|चूची|गाँड|रंडी|रण्डी|भोसड़|भड़ुआ|लौड़)|मादरचोद|हब्शी|नीग्रो/;
const hindiWrong = { unpacking: [], misfiled: [], empty: [], letters: [], orphans: [], meanings: [] };
let hindiWords = 0;
let hindiBytes = 0;
const coarse = [];
for (const key of dictionaryParts(HINDI_DIR)) {
  const file = path.join(HINDI_DIR, `${key}.js`);
  const size = readFileSync(file).length;
  hindiBytes += hindiIndex.files[key]?.[1] || 0;
  if (size !== hindiIndex.files[key]?.[0]) hindiWrong.unpacking.push(`${key}: size`);
  let entries = {};
  try { entries = readDictionaryFile(file); } catch (error) { hindiWrong.unpacking.push(`${key}: ${error.message}`); }
  for (const [word, value] of Object.entries(entries)) {
    hindiWords++;
    hindi[`=${word}`] = value;
    if (dictionaryPartOf(word) !== key) hindiWrong.misfiled.push(word);
    const lines = readHindiRow(value);
    if (!lines.length || lines.some((line) => !line.formal && !line.everyday)) hindiWrong.empty.push(word);
    // Hindi is in Hindi: a stray English letter is a gloss that got in with it.
    if (lines.some((line) => !/\p{Script=Devanagari}/u.test(line.formal + line.everyday) || /[<>{}|]|[a-z]{4,}/i.test(line.formal + line.everyday))) hindiWrong.letters.push(`${word}: ${lines.map((line) => line.formal + line.everyday).join(" / ")}`);
    const senses = (Array.isArray(row(word)) ? row(word) : []).filter(Array.isArray);
    for (const line of lines) if (line.sense && ({ n: "noun", v: "verb", a: "adjective", r: "adverb" })[senses[line.sense - 1]?.[0]] !== line.pos) hindiWrong.meanings.push(word);
    if (lines.some((line) => line.from && !line.from.trim()) || lines.some((line) => line.formalOnly && !(line.formal && line.everyday && (line.ai || line.from)))) hindiWrong.orphans.push(word);
    if (lines.some((line) => COARSE_HINDI.test(`${line.formal}, ${line.everyday}`))) coarse.push(word);
  }
}
const hindiRow = (word) => readHindiRow(hindi[`=${word}`]);
check(same(Object.keys(hindiIndex.files).sort(), dictionaryParts(HINDI_DIR)) && !hindiWrong.unpacking.length, "every file is listed and can be read, at the size it is listed with", hindiWrong.unpacking.slice(0, 5));
check(!hindiWrong.misfiled.length && hindiWords === hindiIndex.words, "every word is in the file the app looks for it in", { misfiled: hindiWrong.misfiled.slice(0, 5), hindiWords, listed: hindiIndex.words });
check(!hindiWrong.empty.length && !hindiWrong.letters.length, "every line has Hindi in it, and nothing but", [hindiWrong.empty.slice(0, 5), hindiWrong.letters.length, hindiWrong.letters.slice(0, 8)]);
check(!hindiWrong.meanings.length, "a line said to be for one meaning names one that is there, of its part of speech", hindiWrong.meanings.slice(0, 5));
check(!hindiWrong.orphans.length, "a note names the word the Hindi is from, and one about the formal words alone has both kinds beside it", hindiWrong.orphans.slice(0, 5));
check(!coarse.length, "no obscene word or slur stands for an ordinary one", coarse.slice(0, 5));
check(hindiWords > 95000 && hindiBytes < 14 * 1048576, "over 95,000 words, in under 14 MB", { hindiWords, mb: (hindiBytes / 1048576).toFixed(1) });
// Names of plants, animals, medicines, peoples and units are given the kind of thing they
// are ("एक औषधि"), which is some help and no translation: these do not count as having one.
const kindOnly = new Set(writtenWords("kinds.txt"));
const hasFormal = (word) => !kindOnly.has(word) && hindiRow(word).some((line) => line.formal);
const single = Object.values(shards).flatMap((entries) => Object.entries(entries)).filter(([word, value]) => Array.isArray(value) && /^[a-z]{2,}$/.test(word));
const said = Object.values(shards).flatMap((entries) => Object.entries(entries)).filter(([word, value]) => Array.isArray(value) && value[0] && !word.includes(" "));
const share = (list) => list.filter(([word]) => hasFormal(word)).length / list.length;
const shares = { commoner: share(said), all: share(single) };
const percent = (part) => `${(100 * part).toFixed(1)}%`;
check(shares.commoner >= 0.97, `97 in 100 of the commoner words have formal Hindi: ${percent(shares.commoner)} of ${said.length}`);
check(shares.all >= 0.85, `...and 85 in 100 of all single words: ${percent(shares.all)} of ${single.length}`);
const known = readFileSync(path.join(ROOT, "tools/hindi-known-words.txt"), "utf8").split("\n").filter((line) => /^[a-z]/.test(line)).map((line) => line.split(": "));
const unknown = known.filter(([word, wanted]) => !wanted.split(", ").some((want) => hindiRow(word).some((line) => line.formal.includes(want)))).map(([word]) => [word, hindiRow(word).map((line) => line.formal).join(" / ")]);
check(known.length >= 300 && !unknown.length, `${known.length} ordinary words have the formal Hindi chosen for them`, unknown);
const hindiSw = /HINDI_CACHE_NAME = "([^"]+)"/.exec(swSource)?.[1];
check(HINDI_EDITION === hindiIndex.edition && hindiSw === `recall-dictionary-${HINDI_EDITION}`, "the app, the service worker and the Hindi files are of one edition", { HINDI_EDITION, files: hindiIndex.edition, hindiSw });
check(/CC BY-SA|ShareAlike/.test(licence) && /FreeDict/.test(licence) && /GNU GENERAL PUBLIC LICENSE/.test(readFileSync(path.join(ROOT, "dictionary/GPL-3.txt"), "utf8")), "the Hindi works' licences are beside them");
const meant = [["ephemeral", "क्षणभंगुर"], ["justice", "न्याय"], ["constitution", "संविधान"], ["society", "समाज"], ["light", "प्रकाश"], ["knowledge", "ज्ञान"], ["freedom", "स्वतंत्रता"], ["hypothesis", "परिकल्पना"], ["with", "के साथ"]]
  .filter(([word, want]) => !hindiRow(word).some((line) => `${line.formal} ${line.everyday}`.includes(want))).map(([word]) => [word, hindiRow(word)]);
check(!meant.length, "well-known words mean what they mean", meant);
const justice = hindiRow("justice");
check(justice[hindiLineFor(justice, "noun", 1)]?.formal === "न्याय" && hindiLineFor([{ pos: "noun", sense: 2 }, { pos: "noun", sense: 0 }], "noun", 3) === -1 && hindiLineFor([{ pos: "verb", sense: 0 }, { pos: "noun", sense: 0 }], "noun", 3) === 1, "a meaning is given its own Hindi, or the word's when none is tied to a meaning, or none");
check(hindiLineFor([{ pos: "noun", sense: 3 }, { pos: "noun", sense: 0 }], "noun", 1, true) === 1 && hindiLineFor([{ pos: "noun", sense: 3 }], "noun", 1, true) === 0, "...and a main meaning with none of its own the word's, before that of another meaning");
const light = hindiRow("light");
check(/प्रकाश/.test(light[hindiLineFor(light, "noun", 1, true)]?.formal), "...and a word's main meaning the main Hindi", light);

const { registerOf } = await import("./hindi-register.mjs");
const FORMAL_WORDS = "न्याय संविधान समाज प्रकाश ज्ञान स्वतंत्रता परिकल्पना क्षणिक क्षणभंगुर सिद्धांत विज्ञान प्रयोग परिणाम अनुसंधान विश्लेषण संस्कृति सभ्यता अर्थव्यवस्था राजनीति लोकतंत्र अधिकार कर्तव्य दायित्व न्यायालय न्यायाधीश विधि अधिनियम संशोधन विधेयक संसद राष्ट्र राष्ट्रीय अंतरराष्ट्रीय प्रशासन मंत्रालय निर्वाचन मतदान प्रतिनिधि पर्यावरण प्रदूषण जलवायु वातावरण पृथ्वी ग्रह नक्षत्र ब्रह्मांड गुरुत्वाकर्षण ऊर्जा द्रव्यमान वेग त्वरण घनत्व तापमान रसायन अभिक्रिया परमाणु अणु कोशिका ऊतक जीवाणु विषाणु रोग चिकित्सा उपचार औषधि शल्यचिकित्सा हृदय मस्तिष्क रक्त श्वसन पाचन साहित्य कविता उपन्यास व्याकरण वाक्य शब्द अक्षर भाषा इतिहास भूगोल".split(" ");
const EVERYDAY_WORDS = "किताब दुनिया ज़िंदगी आदमी औरत दोस्त दुश्मन मुश्किल आसान ज़रूरत कोशिश मदद इंतज़ार फ़ैसला अदालत वकील जज कानून सरकार हुकूमत ताक़त कमज़ोर मज़बूत खूबसूरत बदसूरत अमीर ग़रीब मालिक नौकर मज़दूर किसान बाज़ार दुकान क़ीमत सस्ता पैसा हिसाब क़र्ज़ मकान दरवाज़ा खिड़की दीवार रास्ता सफ़र जहाज़ हवा बारिश बर्फ़ आग रोशनी अंधेरा सुबह शाम रोज़ हफ़्ता महीना साल वक़्त जल्दी देर शुरू ख़त्म बीमारी दवा डॉक्टर अस्पताल दर्द".split(" ");
const wrongly = [...FORMAL_WORDS.map((w) => [w, "formal"]), ...EVERYDAY_WORDS.map((w) => [w, "everyday"])].filter(([word, want]) => registerOf(word) !== want).map(([word, want]) => `${word} is ${want}`);
check(wrongly.length <= 4, `formal Hindi is told from everyday: ${FORMAL_WORDS.length + EVERYDAY_WORDS.length - wrongly.length} of ${FORMAL_WORDS.length + EVERYDAY_WORDS.length}`, wrongly);

// ── How a word is said ─────────────────────────────────────────────────────
console.log("── how a word is said ──");
const { sayIt } = await load("src/dictionary/say.js");
const SAID = [["ephemeral", "इफ़ेमरल", "ih-FEM-er-uhl"], ["hypothesis", "हाइपॉथिसिस", "hy-POTH-ih-sis"], ["constitution", "कॉन्स्टिट्यूशन"], ["problem", "प्रॉब्लम"], ["market", "मार्केट"], ["photograph", "फ़ोटोग्राफ़"], ["society", "सोसायटी"], ["poem", "पोएम"], ["statement", "स्टेटमेंट"], ["near", "नियर"], ["care", "केयर"], ["class", "क्लास"], ["watch", "वॉच"], ["new", "न्यू"]]
  .map(([word, inHindi, inEnglish]) => [word, inHindi, inEnglish, sayIt(word, row(word)?.[0])])
  .filter(([, inHindi, inEnglish, got]) => got?.hindi !== inHindi || (inEnglish && got.english !== inEnglish));
check(!SAID.length, "words are said as an Indian speaker of English says them", SAID);
const unsaid = said.filter(([word, value]) => !sayIt(word, value[0])).map(([word]) => word);
check(said.length > 30000 && unsaid.length <= 2, "every pronunciation there is can be written out", { of: said.length, not: unsaid.slice(0, 5) });
const badly = said.map(([word, value]) => [word, sayIt(word, value[0])]).filter(([, got]) => got && (!/^[\u0900-\u097F\u200C\u200D -]+$/u.test(got.hindi) || !/^[a-zA-Z' -]+$/.test(got.english) || /^[\u093E-\u094D]/u.test(got.hindi)));
check(!badly.length, "...in Hindi letters and in plain ones, with no mark left standing by itself", badly.slice(0, 5));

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
const { findSavedWord, meaningsKept, practiceRound, readWordAnswer, remarkedAnswer, wholeWordAnswer, wordAnswer } = await load("src/quick-notes/words.js");
const { meaningsWithHindi } = await load("src/dictionary/hindi.js");
check(same(sentenceAround("One. It is an exam-\nple of ", "ephemeral", " joys. Two."), { before: "It is an example of ", word: "ephemeral", after: " joys." }), "one sentence, with its line breaks healed");
check(sentenceAround("", "ephemeral", "") === null, "a word alone has no sentence");
const long = sentenceAround("word ".repeat(200), "ephemeral", " word".repeat(200));
check(long.before.length + long.after.length < 300 && /^…/.test(long.before) && /…$/.test(long.after), "one with no end is cut to the words nearest", [long.before.length, long.after.length]);
const kept = { pos: "adjective", ipa: "ɪˈfɛm", hindi: null, meaning: "a <b>bold</b> $x$ *claim* | [1]", example: "", synonyms: "", sentence: { before: "Costs $5 & *more*, an ", word: "ephemeral", after: " one_off > two." }, fits: false, more: [] };
check(same(readWordAnswer(wordAnswer(kept)), kept), "what is kept reads back exactly, whatever characters it holds", readWordAnswer(wordAnswer(kept)));
const keptHindi = [{ formal: "उज्ज्वल, दीप्त", everyday: "चमकीला", ai: false, from: "" }, { formal: "", everyday: "रोशन", ai: true, from: "" }, { formal: "निराशाजनक", everyday: "", ai: true, from: "to frustrate" },
  { formal: "गुल्फ", everyday: "टखना", ai: true, from: "", formalOnly: true }, { formal: "व्यायामशाला", everyday: "जिम", ai: false, from: "gymnasium", formalOnly: true }, { formal: "पुत्र, सुत", everyday: "बेटा", ai: true, from: "son", formalOnly: true }]
  .map((each) => ({ ...each, formalOnly: Boolean(each.formalOnly) })).map((each) => ({ ...kept, hindi: each })).filter((each) => !same(readWordAnswer(wordAnswer(each)), each)).map((each) => readWordAnswer(wordAnswer(each)));
check(!keptHindi.length, "...and the Hindi with it, and where that was from", keptHindi);
check(readWordAnswer("my own words").meaning === "my own words" && readWordAnswer("").meaning === "", "a card rewritten by hand still reads");
const before = readWordAnswer("*noun* · /ˈdʒʌstɪs/\n\nहिन्दी: न्याय\n\nthe quality of being just or fair\n\n> He sought **justice**.");
check(before.meaning === "the quality of being just or fair" && before.hindi.formal === "न्याय" && before.sentence.word === "justice" && !before.more.length && !before.fits, "so does one kept when a word was kept with one meaning", before);

// Every word there is, kept whole: with nothing marked, and with its last meaning marked.
const senseNames = { n: "noun", v: "verb", a: "adjective", r: "adverb" };
const tidied = (text) => String(text || "").replace(/\s+/g, " ").trim();
const whole = { words: 0, longest: 0 };
const unlike = [];
const lineLost = [];
for (const word of new Set([...Object.values(shards).flatMap(Object.keys), ...Object.keys(hindi).map((key) => key.slice(1))])) {
  const english = row(word);
  const senses = Array.isArray(english) ? english.filter(Array.isArray).map(([p, meaning, example, synonyms]) => ({ pos: senseNames[p], meaning: tidied(meaning), example: tidied(example), synonyms: tidied(synonyms) })) : [];
  const lines = hindiRow(word);
  const meanings = meaningsWithHindi(senses, lines);
  if (!meanings.length) continue;
  if (meanings.filter((each) => each.hindi).length !== lines.length || meanings.length < senses.length) lineLost.push(word);
  // The marks an answer is written with, in the dictionary's own words: read as what they say.
  if (lines.some((line) => /बोलचाल/.test(line.formal))) continue;
  whole.words += 1;
  for (const marked of [-1, meanings.length - 1]) {
    const answer = wholeWordAnswer({ ipa: "x", sentence: kept.sentence, meanings, marked });
    whole.longest = Math.max(whole.longest, answer.length);
    const read = readWordAnswer(answer);
    const first = meanings[Math.max(0, marked)];
    if (!same(meaningsKept(read), [first, ...meanings.filter((each) => each !== first)]) || read.fits !== marked >= 0 || !same(read.sentence, kept.sentence)) unlike.push([word, marked]);
  }
}
check(!lineLost.length, "every line of Hindi is with one meaning or is one, and none is lost or there twice", lineLost.slice(0, 10));
check(!unlike.length && whole.words > 120000, `each of ${whole.words} words is kept with everything it means, and reads back exactly`, unlike.slice(0, 10));
check(whole.longest < 5000, "...in less than five thousand characters for the longest", whole.longest);
const three = ["one", "- two", "Also: three"].map((meaning) => ({ pos: "noun", hindi: null, meaning, example: "“so” it *is*", synonyms: "a, b" }));
const remarked = (answer, at) => { const read = readWordAnswer(remarkedAnswer(answer, three, at)); return [read.fits, ...meaningsKept(read).map((each) => each.meaning)]; };
const unmarkedAnswer = wholeWordAnswer({ meanings: three });
check(same(remarked(unmarkedAnswer, 2), [true, "Also: three", "one", "- two"]) && same(remarked(remarkedAnswer(unmarkedAnswer, three, 2), -1), [false, "one", "- two", "Also: three"]), "a mark puts its meaning first, and taken off puts it back", [remarked(unmarkedAnswer, 2)]);
check(same(remarked("*noun*\n\nmy own", 1), [true, "- two", "my own", "one", "Also: three"]) && same(remarked("*noun*\n\none", 1), [true, "- two", "one", "Also: three"]), "...and what somebody wrote there is kept", remarked("*noun*\n\nmy own", 1));
// The Hindi switched off: the card shows none, so none of it is in what it is marked with.
const inHindi = three.map((each, i) => ({ ...each, hindi: i === 1 ? null : { formal: `ह${i}`, everyday: "", ai: false, from: "", formalOnly: false } }));
const looseHindi = { pos: "noun", hindi: { ...inHindi[0].hindi, formal: "और" }, meaning: "", example: "", synonyms: "" };
const withoutHindi = readWordAnswer(remarkedAnswer(wholeWordAnswer({ meanings: [...inHindi, looseHindi], marked: 2 }), three, -1));
check(!withoutHindi.fits && same(meaningsKept(withoutHindi), [...inHindi, looseHindi]), "...and with the Hindi switched off, the Hindi a word was saved with stays where it was", meaningsKept(withoutHindi));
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
      await page.goto(`${server.base}/dictionary/${edition}/index.js`, { waitUntil: "domcontentloaded" });
      const seen = await page.evaluate(async () => {
        document.head.innerHTML = '<base href="/">';
        const { lookUp, dictionaryOnThisDevice, downloadDictionary, DICTIONARY_CACHE_NAME } = { ...(await import("/src/dictionary/lookup.js?v=__BUILD__")), ...(await import("/src/dictionary/download.js?v=__BUILD__")) };
        const { HINDI_CACHE_NAME, HINDI_EDITION, hindiFor, hindiForText } = await import("/src/dictionary/hindi.js?v=__BUILD__");
        await caches.delete(DICTIONARY_CACHE_NAME);
        await caches.delete(HINDI_CACHE_NAME);
        const real = window.fetch.bind(window);
        // The download is done on this page, where what it asks for can be seen and cut
        // off. A worker runs the same code: words-check ("itself") has it done there.
        window.Worker = class { constructor() { throw new Error("not here"); } };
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
        out.hindi = { ephemeral: (await hindiFor("ephemeral"))[0]?.formal, none: (await hindiFor("zzqx")).length, with: (await hindiForText("With,"))?.word };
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
        out.offlineNever = brief(await again.lookUp("nebula"));
        online = true;
        const before = await dictionaryOnThisDevice();
        let last = null;
        // Cut off half-way, and then asked again.
        let allowed = 20;
        const whole = window.fetch;
        window.fetch = (url, options) => { if (allowed-- > 0) return whole(url, options); online = false; return Promise.reject(new TypeError("gone")); };
        const cutOff = await downloadDictionary();
        online = true;
        window.fetch = whole;
        const half = await dictionaryOnThisDevice();
        const askedBefore = asked.length;
        const problems = await downloadDictionary((done, of) => { last = [done, of]; });
        const askedAgain = asked.length - askedBefore;
        const failed = problems.length;
        const packed = new Uint8Array(await (await (await caches.open(HINDI_CACHE_NAME)).match(new URL(`dictionary/${HINDI_EDITION}/part-08.js`, document.baseURI).href)).arrayBuffer());
        const after = await dictionaryOnThisDevice();
        online = false;
        out.download = { missingBefore: before.missing, failed, last, missingAfter: after.missing, bytesAfter: after.bytes, now: brief(await again.lookUp("quixotic")), cutOff: [cutOff.length, cutOff[0]], half: half.missing, askedAgain, packed: [packed[0], packed[1], packed.length] };
        const { hindiFor: hindiAgain } = await import("/src/dictionary/hindi.js?fresh=1");
        out.hindiOffline = (await hindiAgain("quixotic")).length;
        online = true;
        // A Hindi file that cannot be had is told, and is not "no Hindi" — and why, which
        // is for the card to say. Each from a fresh copy of the module, with nothing kept.
        const whyNot = async (name, answer) => {
          await caches.delete(HINDI_CACHE_NAME);
          let times = 0;
          window.fetch = (url, options) => { times += 1; return answer(options, url); };
          const copy = await import(`/src/dictionary/files.js?fresh=${name}`);
          const files = copy.dictionaryFolder(HINDI_EDITION, HINDI_CACHE_NAME);
          let why = "";
          let rows = null;
          try { rows = await files.rowFor("ephemeral"); } catch (error) { why = error.why; }
          const keptOnes = (await (await caches.open(HINDI_CACHE_NAME)).keys()).length;
          return { why, rows, times, said: copy.dictionaryProblemText(why).length > 20, kept: keptOnes };
        };
        const page = (status, body = "<html>Sign in to Hotel WiFi</html>") => () => Promise.resolve(new Response(body, { status }));
        out.why = {
          failed: await whyNot("failed", () => Promise.reject(new TypeError("refused"))),
          blocked: await whyNot("blocked", page(403)),
          outdated: await whyNot("outdated", page(404)),
          busy: await whyNot("busy", page(503)),
          replaced: await whyNot("replaced", page(200)),
          cut: await whyNot("cut", page(200, 'export default {\n"a":[["n","'))
        };
        let first = true;
        out.passing = await whyNot("passing", (options, url) => { if (first) { first = false; return Promise.reject(new TypeError("a blip")); } return real(url, options); });
        // One that stops coming half-way is given up on; one that is only slow is not.
        const trickle = (chunks, everyMs, options) => Promise.resolve(new Response(new ReadableStream({
          async start(controller) {
            options.signal.addEventListener("abort", () => controller.error(options.signal.reason));
            for (const chunk of chunks) { controller.enqueue(new TextEncoder().encode(chunk)); await new Promise((resolve) => { setTimeout(resolve, everyMs); }); }
            if (chunks.length > 1) controller.close();
          }
        })));
        const began = performance.now();
        out.why.slow = await whyNot("slow", (options) => trickle(["export default {"], 10, options));
        out.why.slow.after = Math.round(performance.now() - began);
        out.trickled = await whyNot("trickled", (options) => trickle(["export default ", '{\n"ephemeral":', '[["n","क्षणभंगुर"]]', "\n};\n"], 4000, options));
        const { hindiFor: hindiBroken } = await import("/src/dictionary/hindi.js?fresh=2");
        await caches.delete(HINDI_CACHE_NAME);
        window.fetch = page(403);
        let told = "";
        out.hindiBroken = { lines: (await hindiBroken("ephemeral", (why) => { told = why; })).length, told };
        // The same of the English: a sign-in page with a 200 is not kept as the dictionary.
        await caches.delete(DICTIONARY_CACHE_NAME);
        window.fetch = page(200);
        const hotel = await import("/src/dictionary/lookup.js?fresh=2");
        out.hotel = (await hotel.lookUpHere("ephemeral")).problem;
        out.hotelKept = (await (await caches.open(DICTIONARY_CACHE_NAME)).keys()).length;
        out.asked = asked.filter((a) => a.url.includes("/dictionary/") && !a.url.includes("dictionaryapi")).map((a) => a.url);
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
      check(seen.download.missingBefore > 60 && seen.download.failed === 0 && seen.download.missingAfter === 0 && seen.download.bytesAfter === 0, "Download fetches every file that is missing", seen.download);
      check(seen.download.cutOff[1] === "offline" && seen.download.cutOff[0] === seen.download.half && seen.download.half < seen.download.missingBefore && seen.download.askedAgain === seen.download.half, "...and, cut off half-way, goes on from there", seen.download);
      check(seen.download.packed[0] === 0x1f && seen.download.packed[1] === 0x8b && seen.download.packed[2] < 120000, "...and keeps them packed", seen.download.packed);
      check(seen.download.now.word === "quixotic", "...and then any word works offline", seen.download.now);
      check(seen.hindi.ephemeral?.includes("क्षणभंगुर") && seen.hindi.none === 0 && seen.hindi.with === "with", "the Hindi is found with it, and for a word with no English entry", seen.hindi);
      check(seen.hindiOffline > 0, "...and after the download it is there offline too", seen.hindiOffline);
      check(seen.hindiBroken.lines === 0 && seen.hindiBroken.told === "blocked", "Hindi that could not be fetched is said, not called a no", seen.hindiBroken);
      const whys = Object.entries(seen.why);
      check(whys.every(([name, got]) => got.why === (name === "cut" ? "replaced" : name) && got.said && !got.kept), "...and why: no way through, refused, gone, busy, another page in its place, or stopped coming", seen.why);
      check(whys.every(([name, got]) => got.times === (["failed", "busy"].includes(name) ? 2 : 1)) && seen.passing.rows && seen.passing.kept === 1, "what may pass is asked for twice, and what will not once", [seen.why, seen.passing.times]);
      check(seen.why.slow.after < 20000 && seen.trickled.rows?.[0]?.[1] === "क्षणभंगुर", "one that stops coming is given up on, and one that is only slow is not", [seen.why.slow, seen.trickled]);
      check(seen.hotelKept === 0 && seen.hotel === "replaced", "a Wi-Fi sign-in page is never kept as the dictionary", [seen.hotel, seen.hotelKept]);
      check(seen.asked.length > 60 && seen.asked.every((url) => /\/(part-\d+|index)\.js$/.test(url)), "only .js files are ever asked for, which is what the app itself is made of", seen.asked.find((url) => !/\.js$/.test(url)));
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

// The words that one of the lists in tools/hindi-written/ is about.
function writtenWords(file) {
  return readFileSync(path.join(ROOT, "tools/hindi-written", file), "utf8").split("\n").map((line) => /^([^#:][^:]*) \d+: /.exec(line)?.[1]).filter(Boolean);
}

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
