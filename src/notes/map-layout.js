// ── Where the Map's boxes go ──────────────────────────────────────────────
//
// The file in the middle; its top-level branches to the right and to the left,
// split so the two sides are about as tall as each other; each side a tree
// that grows outward, every box's children stacked beside it and centred on it,
// so no two boxes overlap. A box the reader dragged keeps its own nudge
// (`offsets`, kept in meta.notesMap) — an offset from where it would be, not a
// place — and its branch moves with it. So a section added elsewhere shifts the
// picture rather than scrambling it.
//
// Pure: sizes in, places out. Map units are CSS pixels, y down.

export const MAP_GAP_X = 56;
export const MAP_GAP_Y = 14;
export const MAP_LEAF_GAP_Y = 8;

const MAP_RIGHT = 1;
const MAP_LEFT = -1;

// `model`: { byKey } from notesMapModel (src/notes/map-model.js).
// `sizes`: Map key → { w, h }, of every box to place.
// `visible`: (key) → whether the box is drawn (folded branches and hidden
//            leaves are not; their place goes to the rest).
// `offsets`: { key: [dx, dy] }.
// Answers { pos: Map key → { x, y, w, h, side, depth } (x, y the box's
// top-left corner), bounds: { minX, minY, maxX, maxY } }.
export function layoutMap(model, sizes, { visible = () => true, offsets = {}, rootKey = "root" } = {}) {
  const pos = new Map();
  const root = model.byKey.get(rootKey);
  if (!root || !sizes.has(rootKey)) return { pos, bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 } };
  const kids = (key) => (model.byKey.get(key)?.children || []).filter((k) => visible(k) && sizes.has(k));
  const gapAfter = (key) => {
    const node = model.byKey.get(key);
    return node && node.kind !== "heading" && node.kind !== "root" ? MAP_LEAF_GAP_Y : MAP_GAP_Y;
  };

  // How tall a branch is, laid out: its box, or its children stacked, whichever
  // is taller.
  const extent = new Map();
  const measure = (key) => {
    const own = sizes.get(key).h;
    const children = kids(key);
    let stack = 0;
    children.forEach((k, i) => {
      stack += measure(k);
      if (i < children.length - 1) stack += gapAfter(k);
    });
    const value = Math.max(own, stack);
    extent.set(key, value);
    return value;
  };

  const top = kids(rootKey);
  top.forEach(measure);

  // The sides: the branches in order, the first ones right, until the right
  // holds half the height.
  const total = top.reduce((sum, k) => sum + extent.get(k), 0);
  const right = [];
  const left = [];
  let acc = 0;
  top.forEach((k, i) => {
    if (top.length === 1 || acc < total / 2 || i === 0) {
      right.push(k);
      acc += extent.get(k);
    } else {
      left.push(k);
    }
  });

  const rootSize = sizes.get(rootKey);
  pos.set(rootKey, { x: -rootSize.w / 2, y: -rootSize.h / 2, w: rootSize.w, h: rootSize.h, side: 0, depth: 0 });

  // A branch: `key`'s box beside its parent's edge (`edgeX`), centred in the
  // band [bandTop, bandTop + extent].
  const place = (key, side, edgeX, bandTop, depth) => {
    const { w, h } = sizes.get(key);
    const band = extent.get(key);
    const x = side === MAP_RIGHT ? edgeX + MAP_GAP_X : edgeX - MAP_GAP_X - w;
    const y = bandTop + (band - h) / 2;
    pos.set(key, { x, y, w, h, side, depth });
    const children = kids(key);
    let stack = 0;
    children.forEach((k, i) => { stack += extent.get(k) + (i < children.length - 1 ? gapAfter(k) : 0); });
    let cursor = bandTop + (band - stack) / 2;
    const childEdge = side === MAP_RIGHT ? x + w : x;
    children.forEach((k) => {
      place(k, side, childEdge, cursor, depth + 1);
      cursor += extent.get(k) + gapAfter(k);
    });
  };

  const placeSide = (list, side) => {
    let height = 0;
    list.forEach((k, i) => { height += extent.get(k) + (i < list.length - 1 ? MAP_GAP_Y * 2 : 0); });
    let cursor = -height / 2;
    const edge = side === MAP_RIGHT ? rootSize.w / 2 : -rootSize.w / 2;
    list.forEach((k) => {
      place(k, side, edge, cursor, 1);
      cursor += extent.get(k) + MAP_GAP_Y * 2;
    });
  };
  placeSide(right, MAP_RIGHT);
  placeSide(left, MAP_LEFT);

  // The reader's nudges: each box moved by its own and by every ancestor's.
  const shiftBranch = (key, dx, dy) => {
    const own = offsets[key];
    const ox = dx + (Array.isArray(own) ? Number(own[0]) || 0 : 0);
    const oy = dy + (Array.isArray(own) ? Number(own[1]) || 0 : 0);
    const p = pos.get(key);
    if (p && (ox || oy)) { p.x += ox; p.y += oy; }
    kids(key).forEach((k) => shiftBranch(k, ox, oy));
  };
  shiftBranch(rootKey, 0, 0);

  return { pos, bounds: mapBounds(pos) };
}

export function mapBounds(pos) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pos.values()) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x + p.w);
    maxY = Math.max(maxY, p.y + p.h);
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return { minX, minY, maxX, maxY };
}

// ── Lines ─────────────────────────────────────────────────────────────────

const mapRound = (n) => Math.round(n * 10) / 10;

// A tree line: from the parent's outer edge to the child's inner edge, leaving
// and arriving level.
export function treePath(parent, child) {
  const side = child.side || (child.x >= parent.x ? 1 : -1);
  const x1 = side === 1 ? parent.x + parent.w : parent.x;
  const y1 = parent.y + parent.h / 2;
  const x2 = side === 1 ? child.x : child.x + child.w;
  const y2 = child.y + child.h / 2;
  const dx = (x2 - x1) / 2;
  return `M${mapRound(x1)} ${mapRound(y1)} C${mapRound(x1 + dx)} ${mapRound(y1)} ${mapRound(x2 - dx)} ${mapRound(y2)} ${mapRound(x2)} ${mapRound(y2)}`;
}

// Where the line from a box's centre toward (tx, ty) leaves the box.
export function boxEdgePoint(box, tx, ty) {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const dx = tx - cx;
  const dy = ty - cy;
  if (!dx && !dy) return [cx, cy];
  const sx = dx ? (box.w / 2) / Math.abs(dx) : Infinity;
  const sy = dy ? (box.h / 2) / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy);
  return [cx + dx * s, cy + dy * s];
}

// A cross line — a link or a mention — between two boxes: an arc that bows
// away from the straight line between them, the same way for the same pair, so
// two links A→B and B→A are two arcs and not one line drawn twice. Answers
// { d, mid: [x, y] } — the path and the arc's middle, where a label sits.
export function crossPath(a, b, { bend = 0.22 } = {}) {
  const acx = a.x + a.w / 2;
  const acy = a.y + a.h / 2;
  const bcx = b.x + b.w / 2;
  const bcy = b.y + b.h / 2;
  const dx = bcx - acx;
  const dy = bcy - acy;
  const len = Math.hypot(dx, dy) || 1;
  // The perpendicular, to one side of the direction of travel.
  const nx = -dy / len;
  const ny = dx / len;
  const lift = Math.min(160, len * bend);
  const mx = (acx + bcx) / 2 + nx * lift;
  const my = (acy + bcy) / 2 + ny * lift;
  const [x1, y1] = boxEdgePoint(a, mx, my);
  const [x2, y2] = boxEdgePoint(b, mx, my);
  // A quadratic through (mx, my) at its middle has its control point at
  // 2·mid − (start + end) / 2.
  const cx = 2 * mx - (x1 + x2) / 2;
  const cy = 2 * my - (y1 + y2) / 2;
  return {
    d: `M${mapRound(x1)} ${mapRound(y1)} Q${mapRound(cx)} ${mapRound(cy)} ${mapRound(x2)} ${mapRound(y2)}`,
    mid: [mapRound((x1 + 2 * cx + x2) / 4), mapRound((y1 + 2 * cy + y2) / 4)]
  };
}
