// ── Find on the Map, and where the Notes are on it ────────────────────────
//
// Which boxes hold the words typed, what has to be opened to show one, and
// which heading's section a place in the Notes is in. Pure: no DOM, no state —
// src/notes/map-view.js draws the answers, tools/notes-map-check.mjs runs this
// in Node.

import { foldForSearch, parseLibraryQuery } from "../library/library-search.js?v=__BUILD__";
import { MAP_KIND_HEADING, MAP_KIND_ROOT, MAP_LEAF_KINDS, MAP_ROOT_KEY, mapSubtreeKeys, mapSummaryShown } from "./map-model.js?v=__BUILD__";

// The keys of the boxes that hold every word of `query`, in any order, in their
// title or their summary; case and accents never matter (the library's own
// search has the same rule). In the order the Map hangs them, folded away or
// not. Only what a box would show counts: with `leaves` off there are no items
// to find, with `summaries` off no summaries — and a summary that only repeats
// the item boxes beside it is left to them.
export function mapFindMatches(model, query, { leaves = true, summaries = true } = {}) {
  const { tokens } = parseLibraryQuery(query);
  if (!model || !tokens.length) return [];
  const drawable = (key) => leaves || !MAP_LEAF_KINDS.includes(model.byKey.get(key)?.kind);
  return mapSubtreeKeys(model, MAP_ROOT_KEY).filter((key) => {
    const node = model.byKey.get(key);
    if (!drawable(key)) return false;
    const root = node.kind === MAP_KIND_ROOT;
    const summary = summaries && (root ? node.summary : mapSummaryShown(node, model, drawable) && node.summary);
    const words = foldForSearch(`${root ? "" : node.plain} ${summary || ""}`);
    return tokens.every((token) => words.includes(token));
  });
}

// The folded branches a box is inside of: what has to be open for it to show.
export function mapFoldsOver(model, folds, key) {
  const over = [];
  let node = model.byKey.get(model.byKey.get(key)?.parent);
  while (node) {
    if (folds.has(node.key)) over.push(node.key);
    node = model.byKey.get(node.parent);
  }
  return over;
}

// The heading whose section `offset` (in the Notes' markdown) is in: the last
// one that starts at or before it. Before the first heading, the Map's centre.
const mapHeadingsOf = new WeakMap();

export function mapSectionAt(model, offset) {
  if (!mapHeadingsOf.has(model)) {
    mapHeadingsOf.set(model, model.nodes.filter((node) => node.kind === MAP_KIND_HEADING).sort((a, b) => a.start - b.start));
  }
  const headings = mapHeadingsOf.get(model);
  let low = 0;
  let high = headings.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (headings[mid].start <= offset) low = mid + 1;
    else high = mid;
  }
  return low ? headings[low - 1].key : model.centerKey;
}
