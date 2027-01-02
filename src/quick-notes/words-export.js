// A list of words as a file: for a spreadsheet, as Markdown, for Anki, and for the
// printer. Plain data in, text out; the dialog that asks is words-export-dialog.js.
//
// A row is what one word comes to, whatever it is being written as:
//   { word, pos, hindi, sayHindi, sayEnglish, symbols, meaning, more, sentence, files, mastered, saved }
// `pos`, `hindi` and `meaning` are its first meaning's, and `more` the others, each with the
// same three.
// `hindi` is { formal, everyday, ai, from, formalOnly } or null and `sentence`
// { before, word, after } or null. What was not asked for is empty in it, so no format has to ask again.

import { escapeHtml } from "../core/text.js?v=__BUILD__";
import { escapeWordText, hindiNote } from "./words.js?v=__BUILD__";

// The formal words and the everyday ones, with "(AI)" after the ones it is about.
function hindiParts(hindi, { formal, everyday, note }) {
  const said = hindiNote(hindi) && note(`(${hindiNote(hindi)})`);
  return [
    hindi.formal && `${formal(hindi.formal)}${hindi.formalOnly ? ` ${said}` : ""}`,
    hindi.everyday && (hindi.formal ? `Everyday: ${everyday(hindi.everyday)}` : formal(hindi.everyday)),
    !hindi.formalOnly && said
  ].filter(Boolean).join(" · ");
}
const asItIs = (text) => text;
// Another of a word's meanings, in one line: (noun) न्यायाधीश · a public official…
const otherMeaning = ({ pos, hindi, meaning }, draw, drawHindi) => [pos && draw(`(${pos})`), [hindi && drawHindi(hindi), meaning && draw(meaning)].filter(Boolean).join(" · ")].filter(Boolean).join(" ");
const sentenceText = (sentence) => (sentence ? `${sentence.before}${sentence.word}${sentence.after}` : "");
const saidParts = (row) => [row.sayHindi, row.sayEnglish, row.symbols && `/${row.symbols}/`].filter(Boolean);

// ── A spreadsheet ───────────────────────────────────────────────────────────

const CSV_COLUMNS = [
  ["Word", (row) => row.word],
  ["Part of speech", (row) => row.pos],
  ["Hindi", (row) => row.hindi?.formal, "hindi"],
  ["Hindi (everyday)", (row) => row.hindi?.everyday, "hindi"],
  ["Hindi note", (row) => [hindiNote(row.hindi), row.hindi?.formalOnly && "not the everyday words"].filter(Boolean).join("; "), "hindi"],
  ["Say it (Hindi)", (row) => row.sayHindi, "hindiSound"],
  ["Say it (English)", (row) => row.sayEnglish, "englishSound"],
  ["Phonetic symbols", (row) => row.symbols, "symbols"],
  ["Meaning", (row) => row.meaning],
  ["Other meanings", (row) => row.more.map((each) => otherMeaning(each, asItIs, (hindi) => hindiParts(hindi, { formal: asItIs, everyday: asItIs, note: asItIs }))).join("\n"), "meanings"],
  ["Sentence", (row) => sentenceText(row.sentence), "sentence"],
  ["File", (row) => row.files.join("; "), "files"],
  ["Status", (row) => (row.mastered ? "Mastered" : "Learning")],
  ["Saved on", (row) => row.saved]
];

// A cell that starts like a formula is run as one when the file is opened, and a
// sentence out of somebody's PDF is not ours to have run. The mark in front of it is
// the one spreadsheets use for "this is text".
export function csvCell(value) {
  const text = String(value ?? "");
  const safe = /^\s*[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

// The mark at the front is how Excel knows that the file is UTF-8. Without it the
// Hindi opens as rubbish.
export function wordsCsv(rows, parts) {
  const columns = CSV_COLUMNS.filter(([, , part]) => !part || parts[part]);
  return `\uFEFF${[columns.map(([name]) => name), ...rows.map((row) => columns.map(([, read]) => read(row)))]
    .map((line) => line.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

// ── Markdown ────────────────────────────────────────────────────────────────

export function wordsMarkdown(rows, title) {
  const hindiText = (hindi) => hindiParts(hindi, { formal: (text) => `**${escapeWordText(text)}**`, everyday: escapeWordText, note: escapeWordText });
  const blocks = rows.map((row) => [
    `## ${escapeWordText(row.word)}`,
    [row.pos && `*${escapeWordText(row.pos)}*`, ...saidParts(row).map(escapeWordText)].filter(Boolean).join(" · "),
    row.hindi && hindiText(row.hindi),
    escapeWordText(row.meaning),
    row.more.map((each) => `- ${otherMeaning(each, escapeWordText, hindiText)}`).join("\n"),
    row.sentence && `> ${escapeWordText(row.sentence.before)}${/\s$/.test(row.sentence.before) ? " " : ""}${row.sentence.word ? `**${escapeWordText(row.sentence.word)}**` : ""}${/^\s/.test(row.sentence.after) ? " " : ""}${escapeWordText(row.sentence.after)}`,
    row.files.length ? `— ${row.files.map(escapeWordText).join(", ")}` : ""
  ].filter(Boolean).join("\n\n"));
  return `# ${escapeWordText(title)}\n\n${blocks.join("\n\n")}\n`;
}

// ── Anki, and the printer ───────────────────────────────────────────────────

const sentenceMarked = (sentence) => (sentence ? `${escapeHtml(sentence.before)}${sentence.word ? `<b>${escapeHtml(sentence.word)}</b>` : ""}${escapeHtml(sentence.after)}` : "");

function hindiHtml(hindi) {
  return hindi ? hindiParts(hindi, {
    formal: (text) => `<b lang="hi">${escapeHtml(text)}</b>`,
    everyday: (text) => `<span lang="hi">${escapeHtml(text)}</span>`,
    note: (text) => `<small>${escapeHtml(text)}</small>`
  }) : "";
}

// The others as a list that goes on from the first.
const moreHtml = (row) => (row.more.length ? `<ol start="2">${row.more.map((each) => `<li>${otherMeaning(each, escapeHtml, hindiHtml)}</li>`).join("")}</ol>` : "");

// Anki's own text format: two fields, for the note type it comes with, and a tag for
// each file. The lines at the top are its directions, so nothing has to be chosen in
// the window that imports it.
export function wordsAnki(rows) {
  const field = (html) => html.replace(/[\t\r\n]+/g, " ");
  const tag = (file) => file.trim().replace(/\s+/g, "_");
  const lines = rows.map((row) => {
    const back = [
      saidParts(row).map(escapeHtml).join(" · "),
      hindiHtml(row.hindi),
      [row.pos && `<i>${escapeHtml(row.pos)}</i>`, escapeHtml(row.meaning)].filter(Boolean).join(" "),
      moreHtml(row),
      row.sentence && `<small>${sentenceMarked(row.sentence)}</small>`
    ].filter(Boolean).join("<br>");
    return [escapeHtml(row.word), back, row.files.map(tag).join(" ")].map(field).join("\t");
  });
  return `#separator:tab\n#html:true\n#notetype:Basic\n#tags column:3\n${lines.join("\n")}\n`;
}

// A page to print or keep as a PDF. `fontFaces` is the CSS of a Devanagari face, for a
// device that has none of its own.
export function wordsPrintHtml(rows, { title, note = "", fontFaces = "" }) {
  const items = rows.map((row) => `<article>
    <h2>${escapeHtml(row.word)}${row.pos ? ` <i>${escapeHtml(row.pos)}</i>` : ""}</h2>
    ${saidParts(row).length ? `<p class="say">${saidParts(row).map(escapeHtml).join(" · ")}</p>` : ""}
    ${row.hindi ? `<p class="hindi">${hindiHtml(row.hindi)}</p>` : ""}
    ${row.meaning ? `<p>${escapeHtml(row.meaning)}</p>` : ""}
    ${moreHtml(row)}
    ${row.sentence ? `<p class="met">${sentenceMarked(row.sentence)}</p>` : ""}
    ${row.files.length ? `<p class="file">${escapeHtml(row.files.join(", "))}</p>` : ""}
  </article>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
    ${fontFaces}
    @page { margin: 16mm 14mm; }
    body { margin: 0; color: #111; background: #fff; font: 10.5pt/1.42 "Noto Sans", "Segoe UI", Arial, "Words Hindi", "Noto Sans Devanagari", "Nirmala UI", "Kohinoor Devanagari", Mangal, sans-serif; }
    h1 { margin: 0; font-size: 16pt; }
    .note { margin: 2pt 0 12pt; color: #555; font-size: 9pt; }
    .words { columns: 2; column-gap: 9mm; column-rule: 0.5pt solid #ccc; }
    article { break-inside: avoid; padding: 0 0 6pt; margin: 0 0 6pt; border-bottom: 0.5pt solid #ddd; }
    h2 { margin: 0; font-size: 12.5pt; }
    h2 i { color: #555; font-size: 9pt; font-weight: 400; }
    p { margin: 1.5pt 0 0; }
    .say, .met, .file { color: #444; font-size: 9pt; }
    .hindi { font-size: 11.5pt; }
    ol { margin: 1.5pt 0 0; padding-left: 14pt; font-size: 9.5pt; }
    .file { color: #777; font-size: 8pt; }
    small { color: #666; }
  </style></head><body><h1>${escapeHtml(title)}</h1><p class="note">${escapeHtml(note)}</p><div class="words">${items}</div>
  <script>
    addEventListener("load", () => {
      const ready = document.fonts ? document.fonts.load('10pt "Words Hindi"', "\\u0915").catch(() => {}).then(() => document.fonts.ready) : Promise.resolve();
      Promise.race([ready, new Promise((done) => setTimeout(done, 4000))]).then(() => setTimeout(() => window.print(), 150));
    });
  <\/script></body></html>`;
}
