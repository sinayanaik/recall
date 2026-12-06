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

import { liveBlockSpecs, liveSpecs } from "./live-specs.js?v=__BUILD__";
import { liveToggleTask } from "./live-markup.js?v=__BUILD__";
import { healEscapedTex } from "../../render/math.js?v=__BUILD__";
import { markdownToSafeHtml } from "../../render/preprocess.js?v=__BUILD__";
import { noteLinkDisplayLabel } from "../../render/note-links.js?v=__BUILD__";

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

  // A press on something drawn in place of text puts the caret into that
  // text, which shows it as Markdown again.
  function caretInto(view, dom, offset = 0) {
    let pos;
    try { pos = view.posAtDOM(dom); } catch { return; }
    view.dispatch({ selection: { anchor: Math.min(view.state.doc.length, pos + offset) }, scrollIntoView: false });
    view.focus();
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

  // Drawn by the reading renderer, inline: a picture in a line of text.
  class LiveImageWidget extends WidgetType {
    constructor(source) {
      super();
      this.source = source;
    }
    eq(other) { return other.source === this.source; }
    toDOM() {
      const span = document.createElement("span");
      span.className = "cm-live-image rendered";
      span.innerHTML = markdownToSafeHtml(this.source).replace(/^\s*<p>|<\/p>\s*$/g, "");
      hooks.enhance?.(span)?.catch?.(() => {});
      return span;
    }
    ignoreEvent() { return false; }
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
      if (wrap && wrap.isConnected) wrap = wrap.cloneNode(true);
      if (!wrap) {
        wrap = document.createElement("div");
        wrap.className = `cm-live-block rendered cm-live-block-${this.block}`;
        wrap.innerHTML = markdownToSafeHtml(this.source);
        const source = this.source;
        Promise.resolve(hooks.enhance?.(wrap)).catch(() => {}).then(() => {
          if (wrap.isConnected) {
            liveBlockHeights.set(source, wrap.getBoundingClientRect().height);
            view.requestMeasure();
          }
        });
        liveCachePut(this.source, wrap);
      }
      wrap.title = "Press to edit";
      if (!wrap.dataset.liveBound) {
        wrap.dataset.liveBound = "1";
        wrap.addEventListener("mousedown", (event) => {
          // A link inside a table still opens with Ctrl or ⌘.
          if ((event.ctrlKey || event.metaKey) && event.target.closest?.("a[href]")) return;
          event.preventDefault();
          const host = wrap.closest(".cm-editor");
          const target = host ? EditorView.findFromDOM(host) : null;
          if (target) caretInto(target, wrap);
        });
      }
      return wrap;
    }
    ignoreEvent(event) { return event.type === "mousedown"; }
  }

  function widgetFor(spec) {
    const w = spec.widget;
    if (w.type === "bullet") return new LiveBulletWidget();
    if (w.type === "checkbox") return new LiveCheckboxWidget(w.checked);
    if (w.type === "notelink") return new LiveNoteLinkWidget(w.title, w.target);
    if (w.type === "math") return new LiveMathWidget(w.tex, w.display);
    if (w.type === "callout-icon") return new LiveCalloutIconWidget(w.icon, w.label);
    if (w.type === "image") return new LiveImageWidget(w.source);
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

  function buildInline(view) {
    const { state } = view;
    const tree = syntaxTree(state);
    const ranges = state.selection.ranges;
    const out = [];
    for (const visible of view.visibleRanges) {
      const specs = liveSpecs({ doc: state.doc, tree, ranges, from: visible.from, to: visible.to });
      for (const spec of specs) {
        if (spec.kind === "line") out.push(lineFor(spec.cls, spec.attrs).range(spec.at));
        else if (spec.kind === "mark") { if (spec.to > spec.from) out.push(markFor(spec.cls, spec.attrs).range(spec.from, spec.to)); }
        else if (spec.kind === "hide") { if (spec.to > spec.from) out.push(hidden.range(spec.from, spec.to)); }
        else if (spec.kind === "widget") {
          const widget = widgetFor(spec);
          if (widget) out.push(Decoration.replace({ widget }).range(spec.from, spec.to));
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
      if (update.docChanged || update.viewportChanged || update.selectionSet
          || syntaxTree(update.state) !== syntaxTree(update.startState)
          || update.transactions.some(wantsRedraw)) {
        this.decorations = buildInline(update.view);
      }
    }
  }, { decorations: (plugin) => plugin.decorations });

  function buildBlocks(state) {
    const tree = syntaxTree(state);
    const out = [];
    for (const spec of liveBlockSpecs({ doc: state.doc, tree, ranges: state.selection.ranges })) {
      const lines = state.doc.lineAt(spec.to).number - state.doc.lineAt(spec.from).number + 1;
      out.push(Decoration.replace({ widget: new LiveBlockWidget(spec.source, spec.block, lines), block: true }).range(spec.from, spec.to));
    }
    return Decoration.set(out, true);
  }

  const blockField = StateField.define({
    create: buildBlocks,
    update(value, tr) {
      if (tr.docChanged || tr.selection || syntaxTree(tr.state) !== syntaxTree(tr.startState) || wantsRedraw(tr)) return buildBlocks(tr.state);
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

  const extensions = [inlinePlugin, blockField, linkClicks];
  extensions.redrawEffect = redraw;
  return extensions;
}
