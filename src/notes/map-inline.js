// ── A Map box's words, drawn the way the Notes draw them ──────────────────
//
// The Map (src/notes/map-view.js) keeps each box's title and summary as
// Markdown (src/notes/map-model.js). This turns that Markdown into HTML with
// the same inline elements the Notes show: maths in every delimiter the Notes
// read ($…$, $$…$$, \(…\), \[…\]), bold, italics, strike, code, highlights in
// their colours, coloured and underlined words, sup / sub / kbd, escapes, and
// a cloze's words. Links are read as their words — a press on a box goes to
// its place in the Notes, so nothing inside it may be a link of its own — and
// pictures and footnote marks are left out: a box is a line or two of words.
//
// It runs marked's inline parser and DOMPurify, never the Notes' full
// renderer, and remembers every string it has drawn: a keystroke in the Notes
// draws again only the boxes whose words changed.

import { escapeHtml } from "../core/text.js?v=__BUILD__";
import { healEscapedTex, mathSpanAt } from "../render/math.js?v=__BUILD__";
import { SANITIZE_CONFIG } from "../render/preprocess.js?v=__BUILD__";

const MAP_INLINE_CACHE_MAX = 4000;
const mapInlineCache = new Map();

// A formula's place while marked reads the words round it: characters marked
// and DOMPurify pass through untouched and no Markdown rule reads.
const MATH_OPEN = "";
const MATH_CLOSE = "";
const MATH_SLOT_RE = /(\d+)/g;

const MAP_INLINE_SANITIZE = {
  ...SANITIZE_CONFIG,
  FORBID_TAGS: ["a", "img", "picture", "video", "audio", "iframe", "input", "button", "br", "p", "div", "table"],
  KEEP_CONTENT: true
};

function mapInlineKatex(tex) {
  const source = healEscapedTex(String(tex || "").trim());
  try {
    if (typeof window !== "undefined" && window.katex) {
      return window.katex.renderToString(source, { throwOnError: false, displayMode: false });
    }
  } catch { /* drawn as its source below */ }
  return `<code class="map-math-source">${escapeHtml(source)}</code>`;
}

// Words outside code spans: formulas out of the way first (a TeX "[0,1](x)"
// is no link), then [[links]], links, pictures, cloze and footnote marks.
function mapInlinePrepareText(text, formulas) {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const next = text.slice(i).search(/[$\\]/);
    if (next === -1) { out += text.slice(i); break; }
    const at = i + next;
    const span = mathSpanAt(text, at);
    if (!span) {
      // An escaped character stays escaped for marked; step over both.
      out += text.slice(i, at + (text[at] === "\\" ? 2 : 1));
      i = at + (text[at] === "\\" ? 2 : 1);
      continue;
    }
    out += text.slice(i, at);
    const raw = text.slice(span[0], span[1]);
    const width = raw.startsWith("\\begin{") ? 0 : raw.startsWith("$$") || raw.startsWith("\\") ? 2 : 1;
    formulas.push(raw.slice(width, raw.length - width));
    out += `${MATH_OPEN}${formulas.length - 1}${MATH_CLOSE}`;
    i = span[1];
  }
  return out
    .replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, "")
    .replace(/<img\b[^>]*>/gi, "")
    .replace(/\[\^[^\]\n]+\]/g, "")
    .replace(/\[\[([^[\]\n|]+?)(?:\|[^[\]\n]*?)?\]\]/g, (m, title) => title.replace(/^#/, "").trim())
    .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/\{\{(?:c\d+::)?([\s\S]+?)(?:::[^}]*)?\}\}/g, '<span class="map-cloze">$1</span>');
}

// The Markdown with its formulas swapped for slots; code spans as written.
function mapInlinePrepare(markdown, formulas) {
  const text = String(markdown || "").replace(/\s*\n\s*/g, " ");
  let out = "";
  let i = 0;
  while (i < text.length) {
    const tick = text.indexOf("`", i);
    if (tick === -1) { out += mapInlinePrepareText(text.slice(i), formulas); break; }
    let ticks = 0;
    while (text[tick + ticks] === "`") ticks += 1;
    const fence = "`".repeat(ticks);
    let close = -1;
    for (let at = text.indexOf(fence, tick + ticks); at !== -1; at = text.indexOf(fence, at + 1)) {
      if (text[at + ticks] === "`") { at += ticks; continue; }
      close = at;
      break;
    }
    if (close === -1) {
      out += mapInlinePrepareText(text.slice(i, tick + ticks), formulas);
      i = tick + ticks;
      continue;
    }
    out += mapInlinePrepareText(text.slice(i, tick), formulas) + text.slice(tick, close + ticks);
    i = close + ticks;
  }
  return out;
}

// Without marked or DOMPurify (a library that failed to load, or Node): the
// few rules a box needs, on escaped words.
function mapInlineFallback(prepared) {
  return escapeHtml(prepared)
    .replace(/&lt;span class=&quot;map-cloze&quot;&gt;([\s\S]*?)&lt;\/span&gt;/g, '<span class="map-cloze">$1</span>')
    .replace(/&lt;\/?[a-z][^&]*?&gt;/gi, "")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/(\*\*|__)(?=\S)(.+?\S)\1/g, "<strong>$2</strong>")
    .replace(/(^|[^*\w])[*_](?=\S)([^*_]+?\S)[*_](?![*\w])/g, "$1<em>$2</em>")
    .replace(/~~(.+?)~~/g, "<s>$1</s>")
    .replace(/\\([\\`*_{}[\]()#+\-.!~|$<>])/g, "$1");
}

function mapInlineRender(markdown) {
  const formulas = [];
  const prepared = mapInlinePrepare(markdown, formulas);
  let html;
  const libs = typeof marked !== "undefined" && typeof marked.parseInline === "function"
    && typeof DOMPurify !== "undefined" && typeof DOMPurify.sanitize === "function";
  if (libs) {
    try {
      html = DOMPurify.sanitize(marked.parseInline(prepared), MAP_INLINE_SANITIZE);
    } catch {
      html = mapInlineFallback(prepared);
    }
  } else {
    html = mapInlineFallback(prepared);
  }
  return html.replace(MATH_SLOT_RE, (m, n) => (formulas[Number(n)] != null ? mapInlineKatex(formulas[Number(n)]) : ""));
}

// `markdown` as the HTML a box shows. Remembered by the string; a formula
// drawn before KaTeX had loaded is drawn again once it has.
export function mapInlineHtml(markdown) {
  const key = String(markdown || "");
  if (!key) return "";
  const katexReady = typeof window !== "undefined" && Boolean(window.katex);
  const cached = mapInlineCache.get(key);
  if (cached && (cached.katex || !katexReady)) return cached.html;
  const html = mapInlineRender(key);
  if (mapInlineCache.size >= MAP_INLINE_CACHE_MAX) mapInlineCache.clear();
  mapInlineCache.set(key, { html, katex: katexReady });
  return html;
}
