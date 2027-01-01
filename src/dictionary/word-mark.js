// The word being looked up, kept lit while its card is open.
//
// Pressing the book lets the selection go — the bar, the handles and the
// browser's own highlight are for choosing, and the choosing is done — and the
// word used to be lost with it. So its place is taken first and painted until the
// card closes.
//
// A Range is painted with the CSS Custom Highlight API, as the app's own
// selection is (src/notes/touch-selection.js): nothing is put into the note. Where
// there is no such API, and in a text box, whose letters no Range can reach, boxes
// are laid over the word and follow it when something scrolls.

const WORD_MARK = "recall-dict-word";
let markedPlace = null; // { range } or { rects: () => [DOMRect] }
let boxFrame = 0;

export const canPaintRanges = () => typeof CSS !== "undefined" && Boolean(CSS.highlights) && typeof Highlight === "function";
const boxLayer = () => document.getElementById("dictWordBoxes");

// `range` for text on the page; `rects`, a function, for anything else.
export function keepWordLit({ range = null, rects = null } = {}) {
  letWordGo();
  if (range && !range.collapsed) {
    markedPlace = { range };
    if (canPaintRanges()) { CSS.highlights.set(WORD_MARK, new Highlight(range)); return; }
  } else if (rects) markedPlace = { rects };
  else return;
  const layer = document.createElement("div");
  layer.id = "dictWordBoxes";
  layer.setAttribute("aria-hidden", "true");
  document.body.appendChild(layer);
  window.addEventListener("scroll", drawBoxesSoon, true);
  window.addEventListener("resize", drawBoxesSoon);
  drawBoxes();
}

export function letWordGo() {
  markedPlace = null;
  if (canPaintRanges()) CSS.highlights.delete(WORD_MARK);
  cancelAnimationFrame(boxFrame);
  boxFrame = 0;
  boxLayer()?.remove();
  window.removeEventListener("scroll", drawBoxesSoon, true);
  window.removeEventListener("resize", drawBoxesSoon);
}

// Where the word is on the screen now, or null when it has gone — the file was
// closed under it, or the page it is on was drawn again.
export function litWordRect() {
  if (!markedPlace) return null;
  if (markedPlace.range) {
    if (!markedPlace.range.startContainer.isConnected) return null;
    const rect = markedPlace.range.getBoundingClientRect();
    return rect.width || rect.height ? rect : null;
  }
  return markedPlace.rects()[0] || null;
}

export const litWordElement = () => {
  const node = markedPlace?.range?.startContainer;
  return node?.isConnected ? (node.nodeType === Node.TEXT_NODE ? node.parentElement : node) : null;
};

function drawBoxesSoon() {
  boxFrame ||= requestAnimationFrame(() => { boxFrame = 0; drawBoxes(); });
}

function drawBoxes() {
  const layer = boxLayer();
  if (!layer || !markedPlace) return;
  const rects = markedPlace.range ? [...markedPlace.range.getClientRects()] : markedPlace.rects();
  layer.replaceChildren(...rects.filter((rect) => rect && rect.width && rect.height).map((rect) => {
    const box = document.createElement("span");
    box.style.cssText = `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px`;
    return box;
  }));
}
