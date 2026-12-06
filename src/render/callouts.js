// Callouts, drawn: a quote whose first line is `[!type]` becomes a coloured box
// with a title. See src/render/callout-types.js for the syntax and the types.
//
// Done on the rendered DOM, after sanitising, from enhanceRenderedMarkdown — so
// the Notes, both Card faces, every export and print and the offline viewer
// all get it from one pass.
//
// The <blockquote> itself is KEPT and restructured in place rather than swapped
// for a new element. The incremental renderer (src/render/block-cache.js)
// remembers each block's top-level nodes; replacing one would leave it holding
// a detached node, and everything keyed on it (folding, paging, the reading
// position) would lose the block.
//
//   <blockquote class="callout" data-callout="warning" style="--callout-rgb:…">
//     <div class="callout-title"><span class="callout-icon">⚠</span>Title</div>
//     <div class="callout-content">…the rest of the quote…</div>
//   </blockquote>
//
// A foldable one (`[!tip]-` / `[!tip]+`) wraps the two in <details>, with the
// title as its <summary>.
//
// The icon, and a title the note never wrote ("Warning" for a bare
// `[!warning]`), are not text from the source: they carry the classes
// RENDERED_CHROME_SELECTOR (src/format/source-blocks.js) names, so selecting,
// highlighting and clozing inside a callout still find their way back to the
// Markdown.

import { parseCalloutMarker } from "./callout-types.js?v=__BUILD__";

const MARKER_PREFIX = /^[ \t]{0,3}\[![A-Za-z][\w-]*\][+-]?[ \t]*/;

function queryAll(scope, selector) {
  const out = [];
  for (const root of scope) {
    if (!root || root.nodeType !== 1) continue;
    if (root.matches?.(selector)) out.push(root);
    root.querySelectorAll?.(selector).forEach((node) => out.push(node));
  }
  return out;
}

export function enhanceCallout(quote) {
  if (!quote || quote.classList.contains("callout")) return false;
  const first = quote.firstElementChild;
  if (!first || first.tagName !== "P") return false;
  // The marker has to be the very first thing in the quote. Anything ahead of
  // it (whitespace between tags aside) means it is an ordinary quote that
  // happens to say [!x] somewhere.
  for (let node = quote.firstChild; node && node !== first; node = node.nextSibling) {
    if (node.nodeType !== 3 || node.data.trim()) return false;
  }
  const text = first.firstChild && first.firstChild.nodeType === 3 ? first.firstChild : null;
  if (!text) return false;

  // The title is everything in the first paragraph up to its first line break
  // (marked runs with breaks:true, so `> [!note] Title\n> body` is one <p>
  // with a <br> in it).
  const titleNodes = [];
  let brAfterTitle = null;
  for (let node = first.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 1 && node.tagName === "BR") { brAfterTitle = node; break; }
    // Under breaks:false the next source line is a "\n" inside a text node.
    const newline = node.nodeType === 3 ? node.data.indexOf("\n") : -1;
    if (newline >= 0) {
      const rest = node.splitText(newline);
      rest.data = rest.data.slice(1);
      titleNodes.push(node);
      break;
    }
    titleNodes.push(node);
  }
  const titleLine = titleNodes.map((node) => node.textContent).join("");
  // Only the first source line is the title: under breaks:false (the
  // offline viewer's own marked, an export) the next line arrives as "\n"
  // inside the same text node instead of a <br>.
  const info = parseCalloutMarker(titleLine.split("\n")[0]);
  if (!info) return false;
  const doc = quote.ownerDocument;

  text.data = text.data.replace(MARKER_PREFIX, "");
  const title = doc.createElement(info.fold ? "summary" : "div");
  title.className = "callout-title";
  const icon = doc.createElement("span");
  icon.className = "callout-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = info.icon;
  title.appendChild(icon);
  const label = doc.createElement("span");
  label.className = "callout-title-text";
  if (info.titleGiven) {
    titleNodes.forEach((node) => label.appendChild(node));
  } else {
    titleNodes.forEach((node) => node.remove());
    label.classList.add("callout-title-default");
    label.textContent = info.title;
  }
  title.appendChild(label);
  brAfterTitle?.remove();
  // A <br> marked leaves at the start of what follows, and an emptied <p>.
  while (first.firstChild && first.firstChild.nodeType === 3 && !first.firstChild.data.trim()) first.firstChild.remove();
  if (!first.firstChild) first.remove();

  const content = doc.createElement("div");
  content.className = "callout-content";
  while (quote.firstChild) content.appendChild(quote.firstChild);
  if (!content.textContent.trim() && !content.querySelector("img, svg, .math-display, .mermaid, table")) {
    content.classList.add("is-empty");
  }

  if (info.fold) {
    const details = doc.createElement("details");
    details.className = "callout-fold";
    if (info.fold === "+") details.open = true;
    details.append(title, content);
    quote.appendChild(details);
  } else {
    quote.append(title, content);
  }
  quote.classList.add("callout");
  quote.dataset.callout = info.type;
  if (info.fold) quote.dataset.calloutFold = info.fold === "+" ? "open" : "closed";
  quote.style.setProperty("--callout-rgb", info.color.join(", "));
  return true;
}

// Every callout under `scope` (an array of roots, as enhanceRenderedMarkdown
// passes). Outer quotes first, so a callout nested in another is reached after
// its parent has been rebuilt around it — it is moved, not copied, so the
// reference still holds.
export function enhanceCallouts(scope) {
  let count = 0;
  for (const quote of queryAll(scope, "blockquote")) {
    if (enhanceCallout(quote)) count += 1;
  }
  return count;
}
