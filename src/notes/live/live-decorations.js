// The DOM half of Live editing's preview: live-specs.js decides what is hidden,
// styled or drawn as something else, and this turns those specs into
// CodeMirror decorations and widgets.
//
//   • Inline and line decorations come from a ViewPlugin, for the visible part
//     of the note only, rebuilt when the text, the selection, the viewport or
//     the parse changes.
//   • Block widgets (tables, diagrams, $$ maths, HTML blocks, pictures on a
//     line of their own) come from a StateField, because CodeMirror only takes
//     block decorations from the state. They are drawn by the reading view's
//     own renderer — markdownToSafeHtml, then enhanceRenderedMarkdown and the
//     picture passes — so a table looks the same here as it does in reading,
//     and each drawing is kept by its source so typing elsewhere does not
//     redraw a diagram.
//
// CodeMirror arrives as an argument (`cm`, see live-cm.js) rather than by
// import: Live editing is loaded the first time it is opened, not at boot.

import { liveBlockSpecs, liveCodeTokenSpecs, liveGuessCodeLanguage, liveSpecs } from "./live-specs.js?v=__BUILD__";
import { configurePrismLanguages } from "../../render/code-language.js?v=__BUILD__";
import { codeCleanText } from "../../render/code-marks.js?v=__BUILD__";
import { liveToggleTask } from "./live-markup.js?v=__BUILD__";
import { healEscapedTex } from "../../render/math.js?v=__BUILD__";
import { markdownToSafeHtml } from "../../render/preprocess.js?v=__BUILD__";
import { noteLinkDisplayLabel } from "../../render/note-links.js?v=__BUILD__";
import { scanPreparedHeadings } from "../../render/block-cache.js?v=__BUILD__";
import { HEADING_NUMBER_MARK_CLASS, headingNumbersForLevels, typedHeadingNumbers } from "../heading-numbers.js?v=__BUILD__";

// ── Section numbers ────────────────────────────────────────────────────────
//
// Every heading's number, for the whole note, keyed by the start of its first
// line: Map(line start → { number, typedNumber }). Worked out from the same
// scan, with the same counting, as the contents drawer while editing
// (rawNotesHeadings in src/notes/toc.js), so the editor, the drawer and reading
// never disagree about which line is 2.3.
export function liveHeadingNumbers(text) {
  const scan = scanPreparedHeadings(text);
  const numbers = headingNumbersForLevels(scan.map((entry) => entry.level));
  const typed = typedHeadingNumbers(scan.map((entry) => entry.text));
  const map = new Map();
  scan.forEach((entry, i) => map.set(entry.offset, { number: numbers[i], typedNumber: typed[i] }));
  return map;
}

// Characters a line needs before it can be, end, or change a heading — an ATX
// mark, a setext underline, a fence, a comment, a quote, a list marker. An edit
// that stays inside one line with none of them, before or after, cannot change
// any heading, so the numbers only move with the text rather than being
// counted again over the whole note at every keystroke.
const LIVE_HEADING_STRUCTURE_RE = /[#`~=\-<>]/;
const LIVE_SETEXT_UNDERLINE_RE = /^ {0,3}(?:=+|-+)[ \t]*$/;

function liveHeadingEditIsPlain(tr) {
  let plain = true;
  tr.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
    if (!plain) return;
    if (inserted.lines > 1) { plain = false; return; }
    const before = tr.startState.doc;
    const oldLine = before.lineAt(fromA);
    if (toA > oldLine.to || LIVE_HEADING_STRUCTURE_RE.test(oldLine.text)) { plain = false; return; }
    const newLine = tr.state.doc.lineAt(fromB);
    if (LIVE_HEADING_STRUCTURE_RE.test(newLine.text)) { plain = false; return; }
    // The line above a setext underline is that heading's text.
    if (oldLine.number < before.lines && LIVE_SETEXT_UNDERLINE_RE.test(before.line(oldLine.number + 1).text)) plain = false;
  });
  return plain;
}

// Drawn blocks, by source. Enough for a long note's worth of tables and
// diagrams; the oldest is let go first.
const LIVE_BLOCK_CACHE_MAX = 80;
const liveBlockCache = new Map();
const liveBlockHeights = new Map();

function liveCacheGet(key) {
  const hit = liveBlockCache.get(key);
  if (!hit) return null;
  liveBlockCache.delete(key);
  liveBlockCache.set(key, hit);
  return hit;
}

function liveCachePut(key, node) {
  liveBlockCache.set(key, node);
  while (liveBlockCache.size > LIVE_BLOCK_CACHE_MAX) {
    const oldest = liveBlockCache.keys().next().value;
    liveBlockCache.delete(oldest);
    liveBlockHeights.delete(oldest);
  }
}

export function clearLiveBlockCache() {
  liveBlockCache.clear();
  liveBlockHeights.clear();
}

// hooks: {
//   discreteEdit(label)     before an edit made by a click (a to-do's box)
//   followNoteLink(anchor)  a [[link]] was clicked
//   revealOnlyFocused       the Markdown shows only while the editor has the focus
//   enhance(container)      → Promise; the reading view's passes over a drawn block
// }
export function createLiveDecorations(cm, hooks) {
  const { Decoration, EditorView, ViewPlugin, WidgetType } = cm.view;
  const { StateEffect, StateField } = cm.state;
  const { syntaxTree } = cm.language;
  // Dispatched when what the text MEANS changed while the text did not — a
  // custom callout's logo or colour (src/notes/callout-store.js): everything
  // is drawn again. refreshLiveDecorations in live-editor.js sends it.
  const redraw = StateEffect.define();
  const wantsRedraw = (tr) => tr.effects.some((effect) => effect.is(redraw));

  // ── Holding still while the mouse is down ────────────────────────────────
  //
  // A press moves the caret, and the caret decides what shows as Markdown: the
  // line pressed would show its marks and a table being written would fold
  // back into a drawn table — at once, under the mouse, so a drag that went on
  // from there was measured against a page that had moved since it started
  // and ended lines away from the pointer. While the button is down, what is
  // shown is decided by the selection from just before the press; when it
  // comes up, by the one the press made. A plain click looks the same.
  const livePress = StateEffect.define();
  const pressField = StateField.define({
    create: () => null,
    update(held, tr) {
      for (const effect of tr.effects) if (effect.is(livePress)) held = effect.value;
      if (held && tr.docChanged) held = held.map((range) => range.map(tr.changes));
      return held;
    }
  });
  // Whether the editor has the focus — asked only by one that shows no
  // Markdown without it (a highlight's note, opened to be read as often as to
  // be written). Kept in the state because block widgets are decided there.
  const focusChange = StateEffect.define();
  const focusField = StateField.define({
    create: () => false,
    update(focused, tr) {
      for (const effect of tr.effects) if (effect.is(focusChange)) focused = effect.value;
      return focused;
    }
  });
  const focusWatch = hooks.revealOnlyFocused
    ? [focusField, EditorView.focusChangeEffect.of((_state, focused) => focusChange.of(focused))]
    : [];
  // What the caret is in, as far as showing Markdown goes: nothing, in an
  // editor that is waiting to be pressed.
  const ownRanges = (state) => (state.field(focusField, false) === false ? [] : state.selection.ranges);
  // The selection what is shown follows: the one from before the press while
  // the mouse is held, the real one otherwise.
  const revealRanges = (state) => state.field(pressField, false) || ownRanges(state);
  // Something other than the text or the selection decided what is shown.
  const revealChanged = (tr) => tr.effects.some((effect) => effect.is(livePress) || effect.is(focusChange));

  const pressHandlers = EditorView.domEventHandlers({
    mousedown(event, view) {
      if (event.button !== 0 || event.altKey) return false;
      if (!view.state.field(pressField, false)) {
        view.dispatch({ effects: livePress.of(ownRanges(view.state)) });
      }
      const win = view.dom.ownerDocument.defaultView || window;
      const release = () => {
        win.removeEventListener("mouseup", release, true);
        win.removeEventListener("pointercancel", release, true);
        win.removeEventListener("dragend", release, true);
        win.removeEventListener("blur", release);
        // After CodeMirror's own mouseup has set the selection the press made.
        setTimeout(() => {
          if (view.dom.isConnected && view.state.field(pressField, false)) view.dispatch({ effects: livePress.of(null) });
        }, 0);
      };
      win.addEventListener("mouseup", release, true);
      win.addEventListener("pointercancel", release, true);
      // Dragging the selection away ends in dragend, with no mouseup.
      win.addEventListener("dragend", release, true);
      win.addEventListener("blur", release);
      return false;
    }
  });

  // CodeMirror watches its scroller's size, not the note's: a picture that
  // loads, a diagram that finishes drawing or a font that arrives changes how
  // tall the note is without it knowing, and until the next scroll a click is
  // measured against the old heights. Any change in the content's size asks
  // it to measure again.
  const resizeWatch = ViewPlugin.fromClass(class {
    constructor(view) {
      this.observer = typeof ResizeObserver === "function" ? new ResizeObserver(() => view.requestMeasure()) : null;
      this.observer?.observe(view.contentDOM);
    }
    destroy() {
      this.observer?.disconnect();
    }
  });

  // A press on something drawn in place of text puts the caret into that
  // text, which shows it as Markdown again.
  function caretInto(view, dom, offset = 0) {
    let pos;
    try { pos = view.posAtDOM(dom); } catch { return; }
    view.dispatch({ selection: { anchor: Math.min(view.state.doc.length, pos + offset) }, scrollIntoView: false });
    view.focus();
  }

  // Where a heading's number goes: an empty span, as in reading
  // (setHeadingNumberMark), whose ::before styles/86-heading-numbers.css draws
  // only while ◐ Notes → Number headings is on — so the switch needs no redraw,
  // and the number is never text the caret or a copy can reach.
  class LiveHeadingNumberWidget extends WidgetType {
    constructor(number) {
      super();
      this.number = number;
    }
    eq(other) { return other.number === this.number; }
    toDOM() {
      const span = document.createElement("span");
      span.className = `${HEADING_NUMBER_MARK_CLASS} cm-live-heading-number`;
      span.setAttribute("aria-hidden", "true");
      span.dataset.headingNumber = this.number;
      return span;
    }
    ignoreEvent() { return false; }
  }

  class LiveBulletWidget extends WidgetType {
    eq() { return true; }
    toDOM() {
      const span = document.createElement("span");
      span.className = "cm-live-bullet";
      span.setAttribute("aria-hidden", "true");
      span.textContent = "•";
      return span;
    }
    ignoreEvent() { return false; }
  }

  class LiveCheckboxWidget extends WidgetType {
    constructor(checked) {
      super();
      this.checked = checked;
    }
    eq(other) { return other.checked === this.checked; }
    toDOM(view) {
      const box = document.createElement("span");
      box.className = `cm-live-checkbox${this.checked ? " is-checked" : ""}`;
      box.setAttribute("role", "checkbox");
      box.setAttribute("aria-checked", this.checked ? "true" : "false");
      box.setAttribute("aria-label", this.checked ? "Done — press to mark not done" : "To do — press to mark done");
      box.addEventListener("mousedown", (event) => {
        event.preventDefault();
        let pos;
        try { pos = view.posAtDOM(box); } catch { return; }
        const edit = liveToggleTask(view.state.doc.sliceString(0, Math.min(view.state.doc.length, pos + 4)), pos + 1);
        if (!edit) return;
        hooks.discreteEdit?.(edit.insert === "x" ? "tick a to-do" : "untick a to-do");
        view.dispatch({ changes: edit, userEvent: "input.toggle" });
      });
      return box;
    }
    ignoreEvent(event) { return event.type === "mousedown" || event.type === "click"; }
  }

  class LiveNoteLinkWidget extends WidgetType {
    constructor(title, target) {
      super();
      this.title = title;
      this.target = target;
    }
    eq(other) { return other.title === this.title && other.target === this.target; }
    toDOM() {
      const link = document.createElement("a");
      link.className = "note-link cm-live-notelink";
      link.setAttribute("role", "link");
      link.setAttribute("tabindex", "-1");
      link.setAttribute("data-note-target", this.target);
      link.setAttribute("data-note-title", this.title);
      link.textContent = this.target ? this.title : noteLinkDisplayLabel(this.title);
      link.title = "Open — or move the caret here with the arrow keys to edit the link";
      link.addEventListener("mousedown", (event) => event.preventDefault());
      link.addEventListener("click", (event) => {
        event.preventDefault();
        hooks.followNoteLink?.(link);
      });
      return link;
    }
    ignoreEvent(event) { return event.type === "mousedown" || event.type === "click"; }
  }

  class LiveMathWidget extends WidgetType {
    constructor(tex, display) {
      super();
      this.tex = tex;
      this.display = display;
    }
    eq(other) { return other.tex === this.tex && other.display === this.display; }
    toDOM() {
      const span = document.createElement("span");
      span.className = "cm-live-math math-inline";
      try {
        if (typeof katex === "undefined") throw new Error("KaTeX is not loaded");
        katex.render(healEscapedTex(this.tex.trim()), span, { displayMode: this.display, throwOnError: false });
      } catch {
        span.textContent = this.tex;
      }
      return span;
    }
    ignoreEvent() { return false; }
  }

  class LiveCalloutIconWidget extends WidgetType {
    constructor(icon, label) {
      super();
      this.icon = icon;
      this.label = label;
    }
    eq(other) { return other.icon === this.icon && other.label === this.label; }
    toDOM() {
      const span = document.createElement("span");
      span.className = "cm-live-callout-marker";
      const icon = document.createElement("span");
      icon.className = "cm-live-callout-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = this.icon;
      span.appendChild(icon);
      if (this.label) {
        const label = document.createElement("span");
        label.className = "cm-live-callout-default";
        label.textContent = this.label;
        span.appendChild(label);
      }
      return span;
    }
    ignoreEvent() { return false; }
  }

  // The parts of a drawing that are its own buttons — Copy on a code block, a
  // picture's grip, delete and edit, the Zoom pill. A press on one of them is
  // theirs, not a request to show the Markdown.
  const OWN_CONTROLS = ".code-copy-btn, .notes-img-resize-handle, .notes-img-delete-btn, .notes-img-edit-btn, .diagram-zoom, .notes-img-size-badge";
  const onOwnControl = (event) => Boolean(event.target?.closest?.(OWN_CONTROLS));

  // Where in a drawn code block a press landed, as an offset into the block's
  // source — so the caret goes to the line and column pressed rather than the
  // top of the block. Counted over the code's text up to the point pressed,
  // past the fence's first line.
  function codeOffsetAt(wrap, source, event) {
    const code = wrap.querySelector("pre code");
    if (!code || !code.contains(event.target)) return 0;
    let node = null;
    let offset = 0;
    if (document.caretPositionFromPoint) {
      const at = document.caretPositionFromPoint(event.clientX, event.clientY);
      if (at) { node = at.offsetNode; offset = at.offset; }
    } else if (document.caretRangeFromPoint) {
      const at = document.caretRangeFromPoint(event.clientX, event.clientY);
      if (at) { node = at.startContainer; offset = at.startOffset; }
    }
    if (!node || !code.contains(node)) return 0;
    let count = 0;
    const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      // A note badge's digit sits in the code's text but not in the source.
      if (text.parentElement?.closest?.(".hl-note-badge, .highlight-note-badge")) continue;
      if (text === node) { count += offset; break; }
      count += text.data.length;
    }
    const firstBreak = source.indexOf("\n");
    if (firstBreak < 0) return 0;
    const body = source.slice(firstBreak + 1);
    // The fence's indentation is not in the drawn code; one line's worth of it
    // is enough to land on the right line.
    const indent = (source.match(/^[ \t]*/) || [""])[0].length;
    let pos = 0;
    let left = count;
    for (const line of body.split("\n")) {
      const skip = Math.min(indent, (line.match(/^[ \t]*/) || [""])[0].length);
      const visible = line.length - skip;
      if (left <= visible) return firstBreak + 1 + pos + skip + left;
      left -= visible + 1;
      pos += line.length + 1;
    }
    return firstBreak + 1;
  }

  // Drawn by the reading renderer, inline: a picture in a line of text.
  class LiveImageWidget extends WidgetType {
    constructor(source) {
      super();
      this.source = source;
    }
    eq(other) { return other.source === this.source; }
    toDOM(view) {
      const span = document.createElement("span");
      span.className = "cm-live-image rendered";
      span.innerHTML = markdownToSafeHtml(this.source).replace(/^\s*<p>|<\/p>\s*$/g, "");
      const source = this.source;
      Promise.resolve(hooks.enhance?.(span)).catch(() => {}).then(() => {
        if (span.isConnected) hooks.controls?.(span, view, source);
      });
      return span;
    }
    ignoreEvent(event) { return onOwnControl(event); }
  }

  class LiveBlockWidget extends WidgetType {
    constructor(source, block, lines) {
      super();
      this.source = source;
      this.block = block;
      this.lines = lines;
    }
    eq(other) { return other.source === this.source; }
    get estimatedHeight() {
      return liveBlockHeights.get(this.source) ?? this.lines * 24;
    }
    toDOM(view) {
      let wrap = liveCacheGet(this.source);
      // A cached drawing is cloned rather than moved when it is already on the
      // page; a clone has none of its listeners, so they are bound again below.
      let cloned = false;
      if (wrap && wrap.isConnected) {
        wrap = wrap.cloneNode(true);
        cloned = true;
      }
      const source = this.source;
      const block = this.block;
      if (!wrap) {
        wrap = document.createElement("div");
        wrap.className = `cm-live-block rendered cm-live-block-${block}`;
        wrap.innerHTML = markdownToSafeHtml(source);
        const drawn = wrap;
        drawn.liveEnhanced = Promise.resolve(hooks.enhance?.(drawn)).catch(() => {}).then(() => {
          if (drawn.isConnected) {
            liveBlockHeights.set(source, drawn.getBoundingClientRect().height);
            view.requestMeasure();
          }
        });
        liveCachePut(source, wrap);
      }
      wrap.title = block === "code" ? "" : "Press to edit";
      if (!wrap.liveBound) {
        wrap.liveBound = true;
        // Copy on a code block was bound to the original; a clone's is dead.
        if (cloned) {
          wrap.querySelectorAll(".code-copy-btn").forEach((button) => {
            button.addEventListener("click", (event) => {
              event.stopPropagation();
              const code = button.closest("pre")?.querySelector("code");
              if (code) navigator.clipboard?.writeText?.(codeCleanText(code))?.catch?.(() => {});
            });
          });
        }
        wrap.addEventListener("mousedown", (event) => {
          if (onOwnControl(event)) return;
          // A link inside a table still opens with Ctrl or ⌘.
          if ((event.ctrlKey || event.metaKey) && event.target.closest?.("a[href]")) return;
          event.preventDefault();
          const host = wrap.closest(".cm-editor");
          const target = host ? EditorView.findFromDOM(host) : null;
          if (!target) return;
          const offset = wrap.classList.contains("cm-live-block-code") ? codeOffsetAt(wrap, wrap.liveSource || "", event) : 0;
          caretInto(target, wrap, offset);
        });
      }
      wrap.liveSource = source;
      // A picture's grip, delete and edit, and a diagram's width grip: bound to
      // this block's slice of the note once it has been drawn.
      if (block === "image" || block === "html" || block === "diagram" || block === "table") {
        const drawn = wrap;
        Promise.resolve(wrap.liveEnhanced).then(() => {
          if (drawn.isConnected) hooks.controls?.(drawn, view, source);
        });
      }
      return wrap;
    }
    ignoreEvent(event) { return event.type === "mousedown" || onOwnControl(event); }
  }

  function widgetFor(spec) {
    const w = spec.widget;
    if (w.type === "bullet") return new LiveBulletWidget();
    if (w.type === "checkbox") return new LiveCheckboxWidget(w.checked);
    if (w.type === "notelink") return new LiveNoteLinkWidget(w.title, w.target);
    if (w.type === "math") return new LiveMathWidget(w.tex, w.display);
    if (w.type === "callout-icon") return new LiveCalloutIconWidget(w.icon, w.label);
    if (w.type === "image") return new LiveImageWidget(w.source);
    if (w.type === "heading-number") return new LiveHeadingNumberWidget(w.number);
    return null;
  }

  const hidden = Decoration.replace({});
  const markCache = new Map();
  const lineCache = new Map();
  function markFor(cls, attrs) {
    const key = attrs ? `${cls}|${JSON.stringify(attrs)}` : cls;
    let deco = markCache.get(key);
    if (!deco) {
      deco = Decoration.mark(attrs ? { class: cls, attributes: attrs } : { class: cls });
      if (markCache.size < 500) markCache.set(key, deco);
    }
    return deco;
  }
  function lineFor(cls, attrs) {
    const key = attrs ? `${cls}|${JSON.stringify(attrs)}` : cls;
    let deco = lineCache.get(key);
    if (!deco) {
      deco = Decoration.line(attrs ? { class: cls, attributes: attrs } : { class: cls });
      if (lineCache.size < 500) lineCache.set(key, deco);
    }
    return deco;
  }

  // ── Code being written, coloured by Prism ────────────────────────────────
  //
  // Prism is the page's global (index.html loads it, as reading uses it). A
  // grammar it has not loaded yet is asked of its autoloader once, and the
  // note is drawn again when it arrives; until then the code is plain.
  const tokenCache = new Map();
  const grammarAsked = new Set();
  function codeTokens(prism, lang, code) {
    const key = `${lang}\u0000${code}`;
    let hit = tokenCache.get(key);
    if (hit) {
      tokenCache.delete(key);
      tokenCache.set(key, hit);
      return hit;
    }
    hit = liveCodeTokenSpecs(prism.tokenize(code, prism.languages[lang]), 0);
    tokenCache.set(key, hit);
    while (tokenCache.size > 60) tokenCache.delete(tokenCache.keys().next().value);
    return hit;
  }
  function askForGrammar(prism, lang, view) {
    const loader = prism.plugins?.autoloader;
    if (!loader || grammarAsked.has(lang)) return;
    grammarAsked.add(lang);
    try {
      loader.loadLanguages([lang], () => {
        if (!view.dom.isConnected) return;
        view.dispatch({ effects: redraw.of(null) });
      }, () => {});
    } catch { /* no such grammar: the code stays plain */ }
  }
  function codeMarks(view, spec, out) {
    const prism = globalThis.Prism;
    if (!prism?.tokenize || !prism.languages) return;
    configurePrismLanguages();
    const code = view.state.doc.sliceString(spec.from, spec.to);
    const lang = spec.lang || liveGuessCodeLanguage(code);
    if (!lang || lang === "text" || lang === "plain" || lang === "txt") return;
    if (!prism.languages[lang]) {
      askForGrammar(prism, lang, view);
      return;
    }
    let tokens;
    try { tokens = codeTokens(prism, lang, code); } catch { return; }
    for (const token of tokens) out.push(markFor(token.cls).range(spec.from + token.from, spec.from + token.to));
  }

  // The numbers for the whole note (liveHeadingNumbers), counted again only
  // when an edit could have changed a heading.
  const headingField = StateField.define({
    create: (state) => liveHeadingNumbers(state.doc.toString()),
    update(value, tr) {
      if (!tr.docChanged) return value;
      if (!liveHeadingEditIsPlain(tr)) return liveHeadingNumbers(tr.state.doc.toString());
      const moved = new Map();
      for (const [at, entry] of value) moved.set(tr.changes.mapPos(at, -1), entry);
      return moved;
    }
  });

  function buildInline(view) {
    const { state } = view;
    const tree = syntaxTree(state);
    const ranges = revealRanges(state);
    const headings = state.field(headingField, false) || null;
    const out = [];
    for (const visible of view.visibleRanges) {
      const specs = liveSpecs({ doc: state.doc, tree, ranges, from: visible.from, to: visible.to, headings });
      for (const spec of specs) {
        if (spec.kind === "line") out.push(lineFor(spec.cls, spec.attrs).range(spec.at));
        else if (spec.kind === "mark") { if (spec.to > spec.from) out.push(markFor(spec.cls, spec.attrs).range(spec.from, spec.to)); }
        else if (spec.kind === "hide") { if (spec.to > spec.from) out.push(hidden.range(spec.from, spec.to)); }
        else if (spec.kind === "code") codeMarks(view, spec, out);
        else if (spec.kind === "widget") {
          const widget = widgetFor(spec);
          if (!widget) continue;
          if (spec.to === spec.from) out.push(Decoration.widget({ widget, side: -1 }).range(spec.from));
          else out.push(Decoration.replace({ widget }).range(spec.from, spec.to));
        }
      }
    }
    try {
      return Decoration.set(out, true);
    } catch (error) {
      console.warn("Live editing could not draw this part of the note", error);
      return Decoration.none;
    }
  }

  const inlinePlugin = ViewPlugin.fromClass(class {
    constructor(view) {
      this.decorations = buildInline(view);
    }
    update(update) {
      // While the mouse is held a moved selection changes nothing shown.
      const selectionShows = update.selectionSet && !update.state.field(pressField, false);
      if (update.docChanged || update.viewportChanged || selectionShows
          || syntaxTree(update.state) !== syntaxTree(update.startState)
          || update.transactions.some((tr) => wantsRedraw(tr) || revealChanged(tr))) {
        this.decorations = buildInline(update.view);
      }
    }
  }, { decorations: (plugin) => plugin.decorations });

  function buildBlocks(state) {
    const tree = syntaxTree(state);
    const out = [];
    for (const spec of liveBlockSpecs({ doc: state.doc, tree, ranges: revealRanges(state) })) {
      const lines = state.doc.lineAt(spec.to).number - state.doc.lineAt(spec.from).number + 1;
      out.push(Decoration.replace({ widget: new LiveBlockWidget(spec.source, spec.block, lines), block: true }).range(spec.from, spec.to));
    }
    return Decoration.set(out, true);
  }

  const blockField = StateField.define({
    create: buildBlocks,
    update(value, tr) {
      const selectionShows = tr.selection && !tr.state.field(pressField, false);
      if (tr.docChanged || selectionShows || syntaxTree(tr.state) !== syntaxTree(tr.startState)
          || wantsRedraw(tr) || revealChanged(tr)) return buildBlocks(tr.state);
      return value;
    },
    provide: (field) => EditorView.decorations.from(field)
  });

  // Ctrl or ⌘ and a press on a web link opens it, as it does in most editors;
  // a plain press puts the caret there to edit it.
  const linkClicks = EditorView.domEventHandlers({
    mousedown(event) {
      if (!(event.ctrlKey || event.metaKey) || event.button !== 0) return false;
      const link = event.target.closest?.(".cm-live-link[data-href]");
      if (!link) return false;
      const href = link.getAttribute("data-href") || "";
      if (!/^(?:https?:|mailto:)/i.test(href)) return false;
      event.preventDefault();
      window.open(href, "_blank", "noopener");
      return true;
    }
  });

  const extensions = [pressField, ...focusWatch, headingField, pressHandlers, resizeWatch, inlinePlugin, blockField, linkClicks];
  extensions.redrawEffect = redraw;
  return extensions;
}
