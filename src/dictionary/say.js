// How a word is said, in letters that can be read: इफ़ेमरल · ih-FEM-er-uhl.
//
// Made from the phonetic symbols the dictionary already has, so there is nothing
// more to download. Text in, text out: no DOM and no network, and
// tools/dictionary-check.mjs runs it in Node. Imports nothing.
//
// The symbols are American (CMUdict's), and the people reading the Hindi are not:
// written from the symbols alone, "hot" is हाट and "new" is नू. So the spelling is
// read beside them. Which letters each vowel was spelt with says whether it is the
// o of "hot" or the a of "father", and what an unstressed vowel — one grey sound in
// American — is called in India: the i of "possible", the e of "moment".
//
// A word with no symbols gets nothing. Said from its spelling it would be a guess,
// and a guess looks the same as an answer.

// Longest first, so that iː is not read as i and a colon. The second row of each is
// what other dictionaries write: the online one's symbols are British as often as not.
const VOWELS = ["ɑː", "aʊ", "aɪ", "ɔː", "ɔɪ", "ɝː", "eɪ", "iː", "oʊ", "uː", "æ", "ʌ", "ə", "ɛ", "ɚ", "ɪ", "i", "ʊ"];
const CONSONANTS = ["tʃ", "dʒ", "b", "d", "ð", "f", "ɡ", "h", "k", "l", "m", "n", "ŋ", "p", "r", "s", "ʃ", "t", "θ", "v", "w", "j", "z", "ʒ"];
const OTHER_WAYS = {
  "əʊ": "oʊ", "ɜː": "ɝː", "ɪə": "ɪə", "ɐ": "ʌ", "ɒ": "ɑː", "ɑ": "ɑː", "ɔ": "ɔː", "ɜ": "ɝː", "ɝ": "ɝː", "e": "ɛ", "a": "æ", "u": "uː", "ɨ": "ɪ", "ʉː": "uː", "o": "oʊ",
  "ɹ": "r", "ɾ": "t", "g": "ɡ", "ʍ": "w", "ɫ": "l"
};
const SYMBOLS = [...VOWELS, ...CONSONANTS, ...Object.keys(OTHER_WAYS)].sort((a, b) => b.length - a.length);
const IS_VOWEL = new Set(VOWELS);

// What an English syllable can begin with, of two consonants or three: where a
// cluster with no stress mark in it is divided.
const ONSETS = new Set(("bl br bj dr dw dj fl fr fj ɡl ɡr ɡw hj kl kr kw kj mj nj pl pr pj sf sk sl sm sn sp st sw ʃr tr tw tj θr θw vj "
  + "skr skw skj spl spr spj str stj").split(" "));

// The phonetic symbols as sounds: [{ sound, stress }], stress on a vowel being 2 for
// the strongest, 1 for the next, and `after` set where a stress mark says a syllable
// starts. null when there is something in them this does not know.
function readSymbols(ipa) {
  const text = String(ipa || "").normalize("NFC").replace(/[()./\s\u0361\u0329\u02b0\u0306\u032f\u0303]/g, "");
  const sounds = [];
  let stress = 0;
  let starts = false;
  for (let at = 0; at < text.length;) {
    if (text[at] === "ˈ" || text[at] === "ˌ") { stress = text[at] === "ˈ" ? 2 : 1; starts = true; at += 1; continue; }
    if (text[at] === "ː") { at += 1; continue; }
    const symbol = SYMBOLS.find((one) => text.startsWith(one, at));
    if (!symbol) return null;
    at += symbol.length;
    for (const sound of symbol === "ɪə" ? ["ɪ", "ə"] : [OTHER_WAYS[symbol] || symbol]) {
      const vowel = IS_VOWEL.has(sound);
      sounds.push({ sound, vowel, stress: vowel ? stress : 0, starts, letters: "", before: "" });
      starts = false;
      if (vowel) stress = 0;
    }
  }
  return sounds.some((s) => s.vowel) ? sounds : null;
}

// ── Which letters a vowel was spelt with ────────────────────────────────────

const SPELT = {
  "ɑː": "a o ea ah e au", "æ": "a au ai", "ʌ": "u o ou oo oe", "ə": "a e i o u y io ia ou iou eou ai ei oi eo ie ea", "ɔː": "a o au aw ou oa oo", "aʊ": "ou ow au",
  "aɪ": "i y ie ye ei ey ai ui uy eye", "ɛ": "e ea a ai ie ei u eo ay", "ɝː": "e i u o ea ou y eu", "ɚ": "e o a u i ou y eu ia", "eɪ": "a ai ay ei ey ea e ee", "ɪ": "i y e a u ui ie ee ea ei o ai ia",
  "iː": "e ee ea y i ie ei ey eo ae oe ay", "i": "y i e ie ey ee ea", "oʊ": "o oa ow oe ou ew au eau oo", "ɔɪ": "oi oy", "ʊ": "u oo ou o eu", "uː": "u oo ou ew ue ui o oe eu ieu eau iew"
};
const SPELLINGS = Object.fromEntries(Object.entries(SPELT).map(([sound, text]) => [sound, new Set(text.split(" "))]));

// Gives each vowel its letters, by the best way of dealing the word's vowel letters
// out to its vowel sounds in order. A letter may go to none (the e of "make").
// Returns whether it could be done.
function spellVowels(word, sounds) {
  const letters = [];
  [...word].forEach((ch, at) => {
    const next = word[at + 1] || "";
    const vowel = /[aeiou]/.test(ch) ? !(ch === "u" && word[at - 1] === "q")
      : ch === "y" ? at > 0
      : ch === "w" && /[aeo]/.test(word[at - 1] || "") && !/[aeiouy]/.test(next);
    if (vowel) letters.push({ ch, at });
  });
  const vowels = sounds.filter((s) => s.vowel);
  const best = new Map();
  const deal = (v, l) => {
    if (v === vowels.length) return { score: -letters.slice(l).reduce((sum, { ch }) => sum + (ch === "e" ? 0.2 : 2), 0), take: null };
    if (l >= letters.length) return { score: -Infinity, take: null };
    const key = v * 100 + l;
    if (best.has(key)) return best.get(key);
    const skipped = deal(v, l + 1);
    let found = { score: skipped.score - (letters[l].ch === "e" ? 0.5 : 2), take: { from: l, to: l, then: [v, l + 1] } };
    let text = "";
    for (let to = l; to < Math.min(letters.length, l + 4); to++) {
      if (to > l && letters[to].at !== letters[to - 1].at + 1) break;
      text += letters[to].ch;
      const rest = deal(v + 1, to + 1);
      const score = rest.score + (SPELLINGS[vowels[v].sound].has(text) ? 3 : 0) + text.length * 0.1;
      if (score > found.score) found = { score, take: { from: l, to: to + 1, then: [v + 1, to + 1], text } };
    }
    best.set(key, found);
    return found;
  };
  if (deal(0, 0).score === -Infinity) return false;
  for (let [v, l] = [0, 0]; v < vowels.length;) {
    const { take } = deal(v, l);
    if (!take) return false;
    if (take.text) { vowels[v].letters = take.text; vowels[v].before = word.slice(0, letters[take.from].at); vowels[v].after = word.slice(letters[take.to - 1].at + 1); }
    [v, l] = take.then;
  }
  return true;
}

// The a of "class" and "dance", which is that of "father" everywhere but America.
const LONG_A = new RegExp(`^(?:un|re|out|over|for|broad|fore|by|sub|photo|tele|para|auto)?(?:ask|task|mask|flask|bask|cask|basket|class|glass|grass|brass|pass|past|last|fast|cast|vast|mast|master|plaster|blast|castle|nasty|disaster|bath|path|after|craft|draft|raft|shaft|staff|half|calf|laugh|draught|aunt|dance|chance|glance|advance|enhance|plant|grant|slant|chant|branch|example|sample|answer|command|demand|can't|rather|graph|advantage|trance|lance)`
  + `(?:s|es|ed|d|ing|er|ers|or|room|rooms|work|word|words|port|ports|ly|noon|ward|wards|math|y|time|mate|mates|ful)?$`);

// An unstressed vowel is one grey sound in American. What it is called in India, by
// how it is spelt and what comes after it: "ə" where it stays what it is.
function greyVowel(s, last, next, afterNext) {
  if (!next) return s.sound;
  const letter = s.letters;
  if (last?.vowel) return last.sound === "oʊ" && letter === "e" ? "ɛ" : s.sound; // poem
  const closes = !next.vowel && !afterNext; // the word ends with the consonant after it
  const first = !s.before;
  if (letter === "e" && first && !next.vowel && afterNext && !afterNext.vowel && next.sound !== "ŋ") return "ɛ"; // example, enjoy
  if (/^[ae]$/.test(letter) && next.sound === "n" && /^[ts]$/.test(afterNext?.sound || "")) return "ɛ"; // moment, distance
  if (letter === "a") return (closes && next.sound === "dʒ") || /^t(?:e|es|ely|ive|ives)$/.test(s.after || "") || s.sound === "ɪ" ? "ɛ" : "ə"; // village, private, negative
  if (letter === "e") {
    if (closes) return /^[lmnrɫ]$/.test(next.sound) ? "ə" : /^e?s$/.test(s.after || "") && next.sound === "z" ? "ɪ" : "ɛ"; // problem, boxes, market
    return !next.vowel && afterNext && !afterNext.vowel && !/^[rlwj]$/.test(afterNext.sound) ? "ɛ" : "ɪ"; // celebrate
  }
  if (/^[iy]$/.test(letter)) return "ɪ"; // possible, analysis
  if (letter === "o" && first && !/^o[^aeiouy][aeiouy]/.test(`o${s.after}`)) return "ɒ"; // observe, official
  if (letter === "u" && /^(?:j|dʒ|tʃ)$/.test(last?.sound || "")) return "ʊ"; // regular, education
  return s.sound;
}

// What a word can have added to it, which is said and written as a piece of its own:
// स्टेटमेंट, not स्टेट्मेंट.
const ADDED = /^(.{3,})(ment|ness|less|ful|man|men|land|ship|hood|work|ware|ward|time|day|(?<=.{4})ly)s?$/;

// American to what is said in India, where the spelling shows which.
function soundIndian(word, sounds, spelt) {
  const vowels = sounds.filter((s) => s.vowel);
  if (vowels.length === 1) vowels[0].stress = 2;
  const out = [];
  sounds.forEach((s, i) => {
    const last = sounds[i - 1];
    const next = sounds[i + 1];
    let sound = s.sound;
    if (sound === "æ" && (LONG_A.test(word) || last?.vowel)) sound = "ɑː";
    else if (sound === "ɑː") {
      // "hot", "problem"; and "watch", "quality", where the w rounds it.
      const rounded = spelt ? /^(?:o|ou|au|ow|e)$/.test(s.letters) || (s.letters === "a" && /(?:w|wh|qu)$/.test(s.before)) : !word.includes("a");
      if (rounded) sound = "ɒ";
    } else if (sound === "ɛ" && s.letters === "a" && /^r[rao]/.test(s.after || "")) sound = "æ"; // carry, paradox; not area
    else if (spelt && !s.stress && (sound === "ə" || sound === "ɪ")) sound = greyVowel(s, last, next, sounds[i + 2]);
    else if (sound === "i" && !next && /day$/.test(word)) sound = "eɪ"; // Wednesday
    // "new", "duty", "constitution": the y America has dropped. Not after st.
    if ((sound === "uː" || (sound === "ʊ" && next?.sound === "r")) && /^[tdn]$/.test(last?.sound || "") && /^(?:u|ue|ew|eu|ui|iew)$/.test(s.letters) && !(last.sound === "t" && sounds[i - 2]?.sound === "s")) {
      out.push({ sound: "j", vowel: false, stress: 0, starts: false, letters: "" });
    }
    out.push({ ...s, sound });
  });
  // "hope-less", not "ho-pless" — unless the stress says it is one word ("apply").
  const added = ADDED.exec(word)?.[2][0];
  const at = out.findLastIndex((s) => s.vowel) - 1;
  if (added && vowels.length > 1 && vowels.at(-1).stress !== 2 && out[at]?.sound === (added === "s" ? "ʃ" : added)) Object.assign(out[at], { starts: true, apart: true });
  return out;
}

// ── In easy English ─────────────────────────────────────────────────────────

const ENGLISH_CONSONANTS = { "ð": "th", "θ": "th", "ɡ": "g", "ŋ": "ng", "ʃ": "sh", "tʃ": "ch", "dʒ": "j", "ʒ": "zh", j: "y" };
// [at the end of a syllable, with a consonant after it in the same one]
const ENGLISH_VOWELS = {
  "ɑː": ["ah", "ah"], "ɒ": ["o", "o"], "æ": ["a", "a"], "ʌ": ["uh", "u"], "ə": ["uh", "u"], "ɔː": ["aw", "aw"], "aʊ": ["ow", "ow"], "aɪ": ["y", "y"], "ɛ": ["eh", "e"], "ɝː": ["ur", "ur"], "ɚ": ["er", "er"],
  "eɪ": ["ay", "ay"], "ɪ": ["ih", "i"], "i": ["ee", "ee"], "iː": ["ee", "ee"], "oʊ": ["oh", "oh"], "ɔɪ": ["oy", "oy"], "ʊ": ["uu", "uu"], "uː": ["oo", "oo"]
};
const BEFORE_R = { "ɛ": "ai", "ɪ": "ee", "ɑː": "a", "ɔː": "o", "ɒ": "o", "ʊ": "oo" };
// A short vowel with the stress keeps a consonant after it: FEM-er, not FEH-mer.
const KEEPS_NEXT = new Set(["æ", "ʌ", "ɛ", "ɪ", "ʊ", "ɒ"]);

// [{ head: [sound], vowel, tail: [sound], stress }]
function syllablesOf(sounds) {
  const syllables = [];
  let waiting = []; // the consonants since the last vowel
  for (const sound of sounds) {
    if (!sound.vowel) { waiting.push(sound); continue; }
    let from = 0;
    if (syllables.length) {
      const marked = waiting.findIndex((s) => s.starts);
      from = waiting.length;
      for (let n = 1; n <= waiting.length; n++) if (n === 1 ? waiting.at(-1).sound !== "ŋ" : ONSETS.has(waiting.slice(-n).map((s) => s.sound).join(""))) from = waiting.length - n;
      if (marked !== -1) from = marked;
      else if (sound.starts) from = waiting.length;
      const last = syllables.at(-1);
      if (from === 0 && marked === -1 && waiting.length && last.stress && KEEPS_NEXT.has(last.vowel.sound)) from = 1;
      if (from === 0 && marked === -1 && waiting[0]?.sound === "r" && BEFORE_R[last.vowel.sound]) from = 1;
      last.tail.push(...waiting.slice(0, from).map((s) => s.sound));
    }
    syllables.push({ head: waiting.slice(from).map((s) => s.sound), vowel: sound, tail: [], stress: sound.stress });
    waiting = [];
  }
  syllables.at(-1).tail.push(...waiting.map((s) => s.sound));
  return syllables;
}

function inEnglish(sounds) {
  const syllables = syllablesOf(sounds);
  const letters = (sound) => ENGLISH_CONSONANTS[sound] || sound;
  return syllables.map(({ head, vowel, tail, stress }, i) => {
    const { sound } = vowel;
    let middle = ENGLISH_VOWELS[sound][tail.length ? 1 : 0];
    if (tail[0] === "r" && BEFORE_R[sound]) middle = BEFORE_R[sound];
    else if (sound === "aɪ" && !head.length) middle = "eye";
    else if (sound === "ə" && tail[0] === "l") middle = "uh";
    else if (sound === "ʌ" && !tail.length) middle = "uh";
    const end = tail.map((s, t) => (s === "ŋ" && /^[kɡ]$/.test(tail[t + 1] || "") ? "n" : letters(s))).join("");
    const text = head.map(letters).join("") + middle + end;
    return stress === 2 && syllables.length > 1 ? text.toUpperCase() : text;
  }).join("-");
}

// ── In Hindi ────────────────────────────────────────────────────────────────

const HALANT = "\u094d";
const HINDI_CONSONANTS = { "tʃ": "च", "dʒ": "ज", b: "ब", d: "ड", "ð": "द", f: "फ़", "ɡ": "ग", h: "ह", k: "क", l: "ल", m: "म", n: "न", p: "प", r: "र", s: "स", "ʃ": "श", t: "ट", "θ": "थ", v: "व", w: "व", j: "य", z: "ज़", "ʒ": "ज़" };
// [on its own, after a consonant]
const HINDI_VOWELS = {
  a: ["अ", ""], "ɑː": ["आ", "ा"], "ɒ": ["ऑ", "ॉ"], "ɔː": ["ऑ", "ॉ"], "æ": ["ऐ", "ै"], "ɛ": ["ए", "े"], "eɪ": ["ए", "े"], "ɪ": ["इ", "ि"], "iː": ["ई", "ी"], "oʊ": ["ओ", "ो"], "ʊ": ["उ", "ु"], "uː": ["ऊ", "ू"]
};
const TAKES_NASAL = new Set(["tʃ", "dʒ", "b", "d", "ð", "f", "ɡ", "k", "p", "s", "ʃ", "t", "θ", "v", "z", "ʒ"]);

// Sounds to the sounds Hindi writes: an r of its own in "bird", and अ or nothing for
// the two sounds it has no other letter for.
function toHindiSounds(sounds) {
  const out = [];
  sounds.forEach((s, i) => {
    const next = sounds[i + 1];
    const then = sounds[i + 2];
    const { sound } = s;
    if (!s.vowel) { if (s.apart) out.push("-"); out.push(sound); return; }
    if (sound === "ɝː" || sound === "ɚ") { out.push("a", "r"); return; }
    // "camera": a last अ is not said in Hindi, and would be lost.
    if (sound === "ʌ") { out.push("a"); return; }
    if (sound === "ə") { out.push(next ? namedVowel(s, out) : "ɑː"); return; }
    if (sound === "i") { out.push("iː"); return; }
    if (next?.sound === "r") {
      const more = then?.vowel;
      // care, near, sure: केयर, नियर, शुअर; and "serious", with the long ee.
      if (!more && sound === "ɛ") { out.push("ɛ", "j", "a"); return; }
      if (!more && (sound === "ɪ" || (sound === "iː"))) { out.push("ɪ", "j", "a"); return; }
      if (!more && (sound === "ʊ" || (sound === "uː" && s.letters !== "u"))) { out.push("ʊ", "a"); return; }
      if (sound === "ɪ" && /^(?:e|ea|ee|ie|ei)$/.test(s.letters)) { out.push("iː"); return; }
      if (sound === "ʊ" && sounds[i - 1]?.sound === "j") { out.push("uː"); return; }
      // for and more: फ़ॉर, मोर.
      if (sound === "ɔː" && (/^(?:oa|ou|oo)$/.test(s.letters) || /^re/.test(s.after || ""))) { out.push("oʊ"); return; }
    }
    out.push(sound);
  });
  return out;
}

// An unstressed vowel Hindi still gives its full name to.
function namedVowel(s, said) {
  const rest = s.letters + (s.after || "");
  if (/^to$/.test(s.before + s.letters) && /^o(?:gether|day|morrow|ward)/.test(rest)) return "ʊ";
  // The first o of "potato" and "society", and the one after another: photograph.
  if (/^o[b-df-hj-np-tv-z][aeiouy]/.test(rest) && !/[aeiou]/.test(s.before)) return "oʊ";
  if (s.letters === "o" && said.findLast(isVowelSound) === "oʊ") return "oʊ";
  // paragraph, metaphor, infrastructure
  return s.letters === "a" && /^(?:par|met|dat|meg|alph|ultr|extr|infr|intr|tetr|hept|hex|pent)$/.test(s.before) ? "ɑː" : "a";
}

const isVowelSound = (sound) => sound === "a" || sound === "ɒ" || IS_VOWEL.has(sound);

function inHindi(sounds) {
  const list = toHindiSounds(sounds);
  let out = "";
  // Whether what was written last is a consonant still waiting for its vowel.
  let open = false;
  let joined = true;
  const consonant = (letter) => { out += (open && joined ? HALANT : "") + letter; open = true; joined = true; };
  const vowel = (sound) => { out += HINDI_VOWELS[sound][open ? 1 : 0]; open = false; };
  for (let i = 0; i < list.length; i++) {
    const sound = list[i];
    const next = list[i + 1];
    if (sound === "-") { joined = false; continue; }
    if (!isVowelSound(sound)) {
      // ं, except after ऑ, where it would sit on top of the other mark: कॉन्टेंट.
      const rounded = /[ऑ\u0949]$/.test(out);
      const nasal = sound === "ŋ" || (sound === "n" && TAKES_NASAL.has(next)) || (sound === "m" && (next === "p" || next === "b"));
      if (!nasal || !out || open) {
        if (sound === "ŋ") { consonant("न"); if (next !== "k" && next !== "ɡ") consonant("ग"); } else consonant(HINDI_CONSONANTS[sound]);
        continue;
      }
      if (rounded) consonant(sound === "m" ? "म" : "न");
      else { out += "\u0902"; open = false; }
      if (sound === "ŋ" && next !== "k" && next !== "ɡ") consonant("ग");
      continue;
    }
    const beforeVowel = next !== undefined && isVowelSound(next);
    // A vowel on a vowel is joined by the glide between them: लायन, पावर, एरिया.
    if (sound === "aɪ" || sound === "aʊ" || sound === "ɔɪ") {
      vowel(sound === "ɔɪ" ? "ɒ" : "ɑː");
      if (beforeVowel) consonant(sound === "aʊ" ? "व" : "य");
      else if (next === undefined && sound === "ɔɪ") consonant("य"); // enjoy
      else out += sound === "aʊ" ? "उ" : next === undefined ? "ई" : "इ"; // now; why; time
      continue;
    }
    if (beforeVowel && (sound === "iː" || sound === "ɪ")) {
      vowel("ɪ");
      if (!/^(?:eɪ|ɛ|ɪ|iː)$/.test(next)) consonant("य");
      continue;
    }
    if (beforeVowel && sound === "uː") { vowel("ʊ"); continue; }
    if (beforeVowel && sound === "eɪ" && next === "a") { vowel("eɪ"); consonant("य"); continue; }
    // अ after a consonant is the consonant's own, and writes nothing.
    vowel(sound);
  }
  return out.normalize("NFC");
}

// { hindi, english } for a word and its phonetic symbols; null without them, or when
// there is a symbol in them this does not know.
export function sayIt(word, ipa) {
  const sounds = readSymbols(ipa);
  if (!sounds) return null;
  const plain = String(word || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z']/g, "");
  const spelt = spellVowels(plain, sounds);
  const said = soundIndian(plain, sounds, spelt);
  return { hindi: inHindi(said), english: inEnglish(said) };
}
