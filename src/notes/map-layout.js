// ── Where the Map's boxes go ──────────────────────────────────────────────
//
// The centre in the middle; its top-level branches to the right and to the
// left, split so the two sides are about as tall as each other; each side a
// tree that grows outward, every box's children stacked beside it and the box
// centred on them.
//
// Stacked by their OUTLINES, not their bands. A branch used to take a band as
// tall as all of it, and the next branch started under the band: a branch with
// one deep, tall arm pushed its sibling down past a column of nothing, and the
// Map spread tall and empty. Now each sibling goes only as far down as its own
// boxes need to clear the boxes already placed that share columns with them
// (as Reingold and Tilford's tidy trees do) — so a short branch tucks in beside
// a tall one, and still nothing overlaps.
//
// A box the reader dragged keeps its own nudge (`offsets`, kept in
// meta.notesMap) — an offset from where it would be, not a place — and its
// branch moves with it. So a section added elsewhere shifts the picture rather
// than scrambling it. A nudge that drops a box on another, or boxes measured
// bigger on the Canvas than on screen, are then settled: whatever overlaps
// what is above it is moved down until it clears it (settleOverlaps).
//
// Pure: sizes in, places out. Map units are CSS pixels, y down.

export const MAP_GAP_X = 64;
export const MAP_GAP_Y = 14;
export const MAP_LEAF_GAP_Y = 8;

const MAP_RIGHT = 1;
const MAP_LEFT = -1;

// `model`: { byKey } from notesMapModel (src/notes/map-model.js).
// `sizes`: Map key → { w, h }, of every box to place.
// `visible`: (key) → whether the box is drawn (folded branches and hidden
//            leaves are not; their place goes to the rest).
// `offsets`: { key: [dx, dy] }.
// `sides`: { key: 1 | -1 }, the side a top-level branch is held to, right or
//          left; one not named goes where it evens the two out.
// Answers { pos: Map key → { x, y, w, h, side, depth } (x, y the box's
// top-left corner), bounds: { minX, minY, maxX, maxY }, sides: { key: 1 | -1 }
// — which side every top-level branch went }.
export function layoutMap(model, sizes, { visible = () => true, offsets = {}, sides = {}, rootKey = "root" } = {}) {
  const pos = new Map();
  const root = model.byKey.get(rootKey);
  if (!root || !sizes.has(rootKey)) return { pos, bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 }, sides: {} };
  const kids = (key) => (model.byKey.get(key)?.children || []).filter((k) => visible(k) && sizes.has(k));
  const isLeaf = (key) => {
    const node = model.byKey.get(key);
    return Boolean(node && node.kind !== "heading" && node.kind !== "root");
  };

  // A branch laid out on its own, in its own frame: u outward from the edge
  // it hangs off (its own box at u = 0), v down from its top. Answers
  // { rects: [{ key, u, v, w, h, depth }], height, mid } — `mid` the middle of
  // its own box, where the line from its parent arrives.
  const branch = (key, depth) => {
    const { w, h } = sizes.get(key);
    const children = kids(key);
    if (!children.length) return { rects: [{ key, u: 0, v: 0, w, h, depth }], height: h, mid: h / 2 };
    const stacked = mapStackBranches(children.map((k) => branch(k, depth + 1)), w + MAP_GAP_X, isLeaf, MAP_GAP_Y);
    // Centred on its children: between the first one's middle and the last's.
    const v = (stacked.firstMid + stacked.lastMid) / 2 - h / 2;
    const rects = [{ key, u: 0, v, w, h, depth }, ...stacked.rects];
    return mapNormalise(rects, v + h / 2);
  };

  const top = kids(rootKey);
  const branches = new Map(top.map((k) => [k, branch(k, 1)]));

  // The sides: the branches in order, the first ones right, until the right
  // holds half the height. That is worked out afresh from the heights, so on its
  // own one bullet more could tip a whole branch over to the other side — and
  // every box moved by hand in it then moved the wrong way. So the caller hands
  // back the sides it was given (`sides`), and once any branch is held to one, a
  // branch that is not goes to the shorter side.
  const heightOf = (list) => list.reduce((sum, k) => sum + branches.get(k).height, 0);
  const held = (k) => (sides[k] === MAP_RIGHT || sides[k] === MAP_LEFT ? sides[k] : 0);
  const sideOf = {};
  if (top.some(held)) {
    const tall = { [MAP_RIGHT]: heightOf(top.filter((k) => held(k) === MAP_RIGHT)), [MAP_LEFT]: heightOf(top.filter((k) => held(k) === MAP_LEFT)) };
    top.forEach((k) => {
      sideOf[k] = held(k) || (tall[MAP_RIGHT] <= tall[MAP_LEFT] ? MAP_RIGHT : MAP_LEFT);
      if (!held(k)) tall[sideOf[k]] += branches.get(k).height;
    });
  } else {
    const total = heightOf(top);
    let acc = 0;
    top.forEach((k, i) => {
      sideOf[k] = top.length === 1 || acc < total / 2 || i === 0 ? MAP_RIGHT : MAP_LEFT;
      if (sideOf[k] === MAP_RIGHT) acc += branches.get(k).height;
    });
  }
  const right = top.filter((k) => sideOf[k] === MAP_RIGHT);
  const left = top.filter((k) => sideOf[k] === MAP_LEFT);

  const rootSize = sizes.get(rootKey);
  pos.set(rootKey, { x: -rootSize.w / 2, y: -rootSize.h / 2, w: rootSize.w, h: rootSize.h, side: 0, depth: 0 });

  const placeSide = (list, side) => {
    if (!list.length) return;
    // Top-level branches keep a wider gap between them than boxes inside one.
    const stacked = mapStackBranches(list.map((k) => branches.get(k)), 0, isLeaf, MAP_GAP_Y * 2);
    const all = mapNormalise(stacked.rects, 0);
    // The side's boxes centred on the centre box, top to bottom.
    const dv = -all.height / 2;
    const edge = side === MAP_RIGHT ? rootSize.w / 2 + MAP_GAP_X : -rootSize.w / 2 - MAP_GAP_X;
    all.rects.forEach((r) => {
      const x = side === MAP_RIGHT ? edge + r.u : edge - r.u - r.w;
      pos.set(r.key, { x, y: r.v + dv, w: r.w, h: r.h, side, depth: r.depth });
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
  settleOverlaps(pos, rootKey);

  return { pos, bounds: mapBounds(pos), sides: sideOf };
}

// Branches (each in its own frame) stacked top to bottom, each one as high as
// its boxes allow: below every box already placed that shares any of its
// columns, by `gap` (a leaf under a leaf by the smaller MAP_LEAF_GAP_Y), and
// never above the one before it. `u0` moves them all outward.
function mapStackBranches(list, u0, isLeaf, gap) {
  const placed = [];
  let firstMid = 0;
  let lastMid = 0;
  let prevOwn = null;
  list.forEach((b, i) => {
    let dv = 0;
    if (i > 0) {
      dv = -Infinity;
      const own = b.rects[0];
      // Never above the branch before it: its own box under the last one's.
      dv = Math.max(dv, prevOwn.v + prevOwn.h + (isLeaf(prevOwn.key) && isLeaf(own.key) ? MAP_LEAF_GAP_Y : gap) - own.v);
      for (const q of b.rects) {
        const qu = q.u + u0;
        for (const p of placed) {
          if (p.u >= qu + q.w || qu >= p.u + p.w) continue;
          const g = isLeaf(p.key) && isLeaf(q.key) ? MAP_LEAF_GAP_Y : gap;
          const need = p.v + p.h + g - q.v;
          if (need > dv) dv = need;
        }
      }
    }
    b.rects.forEach((r) => placed.push({ ...r, u: r.u + u0, v: r.v + dv }));
    const own = placed[placed.length - b.rects.length];
    prevOwn = own;
    if (i === 0) firstMid = own.v + own.h / 2;
    lastMid = own.v + own.h / 2;
  });
  return { rects: placed, firstMid, lastMid };
}

// Rects moved so the highest is at v = 0.
function mapNormalise(rects, mid) {
  let top = Infinity;
  let bottom = -Infinity;
  rects.forEach((r) => { top = Math.min(top, r.v); bottom = Math.max(bottom, r.v + r.h); });
  return { rects: rects.map((r) => ({ ...r, v: r.v - top })), height: bottom - top, mid: mid - top };
}

// No box on another. Taken from the top down (ties by x, then key, so every
// device settles the same way), a box that overlaps one already settled —
// columns and rows both — goes down until it clears it, and again until it
// clears them all. Only a nudge, or a box measured bigger than it was laid
// out at, can make one overlap; otherwise this moves nothing.
export function settleOverlaps(pos, rootKey = "root") {
  const order = [...pos.entries()]
    .filter(([key]) => key !== rootKey)
    .sort((a, b) => a[1].y - b[1].y || a[1].x - b[1].x || (a[0] < b[0] ? -1 : 1));
  const root = pos.get(rootKey);
  const settled = root ? [root] : [];
  const gap = MAP_LEAF_GAP_Y;
  order.forEach(([, p]) => {
    for (let guard = 0; guard < 200; guard += 1) {
      const hit = settled.find((s) => p.x < s.x + s.w && s.x < p.x + p.w && p.y < s.y + s.h + gap && s.y < p.y + p.h + gap);
      if (!hit) break;
      p.y = hit.y + hit.h + gap;
    }
    settled.push(p);
  });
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

// ── Lines that go round the boxes ─────────────────────────────────────────
//
// "The links hide behind the boxes": a link was one fixed arc between two
// middles, through whatever box was in the way, drawn under the boxes, with its
// label at the arc's middle whatever was there. routeCross tries a few ways
// from one box to the other — arcs bowed one way or the other, by more or
// less, and when the straight way is blocked, curves over, under, or round the
// side of what blocks it — and takes the one that crosses the fewest boxes,
// then the shortest, bowed least. Its label goes at the first point along it
// that is clear of every box and every label placed before it.
//
// Where every one of those crosses a box, or has no clear place for its label, there is
// a second round: curves that leave one box by any of its sides and reach the other by
// any of its, farther out each time, until one is clear. A link that is clear without it
// is not put through it.
//
// Every candidate is tried in a fixed order and a later one must be strictly
// better, so the same Map is routed the same way every time.

const ROUTE_SAMPLES = 24;
const ROUTE_BOX_PAD = 6;
const ROUTE_DETOUR = 28;
const ROUTE_LIFTS = [0.22, -0.22, 0, 0.4, -0.4, 0.65, -0.65];
const ROUTE_LABEL_TS = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74];
const ROUTE_LABEL_PAD = 3;

const routeCubicAt = (p, t) => {
  const s = 1 - t;
  const a = s * s * s;
  const b = 3 * s * s * t;
  const c = 3 * s * t * t;
  const d = t * t * t;
  return [a * p[0][0] + b * p[1][0] + c * p[2][0] + d * p[3][0], a * p[0][1] + b * p[1][1] + c * p[2][1] + d * p[3][1]];
};

// A quadratic as the cubic it is.
const routeQuadToCubic = (p0, q, p1) => [p0, [p0[0] + (2 / 3) * (q[0] - p0[0]), p0[1] + (2 / 3) * (q[1] - p0[1])], [p1[0] + (2 / 3) * (q[0] - p1[0]), p1[1] + (2 / 3) * (q[1] - p1[1])], p1];

function routeSegmentHitsRect(x1, y1, x2, y2, r) {
  const minX = r.x;
  const maxX = r.x + r.w;
  const minY = r.y;
  const maxY = r.y + r.h;
  if (Math.max(x1, x2) < minX || Math.min(x1, x2) > maxX || Math.max(y1, y2) < minY || Math.min(y1, y2) > maxY) return false;
  if ((x1 >= minX && x1 <= maxX && y1 >= minY && y1 <= maxY) || (x2 >= minX && x2 <= maxX && y2 >= minY && y2 <= maxY)) return true;
  // Liang–Barsky: whether any part of the segment is inside.
  let t0 = 0;
  let t1 = 1;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const clip = (p, q) => {
    if (p === 0) return q >= 0;
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
    return true;
  };
  return clip(-dx, x1 - minX) && clip(dx, maxX - x1) && clip(-dy, y1 - minY) && clip(dy, maxY - y1) && t0 <= t1;
}

function routeRectsOverlap(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

// Whether `rect` lies on any of the boxes (not inflated), by the grid.
function routeRectOnAny(rect, boxes, grid) {
  for (let cx = Math.floor(rect.x / ROUTE_CELL); cx <= Math.floor((rect.x + rect.w) / ROUTE_CELL); cx += 1) {
    for (let cy = Math.floor(rect.y / ROUTE_CELL); cy <= Math.floor((rect.y + rect.h) / ROUTE_CELL); cy += 1) {
      const list = grid.cells.get(routeCell(cx, cy));
      if (list && list.some((k) => routeRectsOverlap(rect, boxes[k]))) return true;
    }
  }
  return false;
}

const routeInflate = (r, by) => ({ x: r.x - by, y: r.y - by, w: r.w + by * 2, h: r.h + by * 2 });

// The boxes of a Map in a grid of ROUTE_CELL-sized cells, built once per set
// of boxes (one paint) and asked by every line: a line looks only at the boxes
// in the cells it passes through, not at every box of a Map of hundreds.
const ROUTE_CELL = 160;
// A cell's key, a number: two far-off cells that came to the same one would only be
// looked in together, as every box found is then measured.
const routeCell = (cx, cy) => cx * 65536 + cy;
const routeGrids = new WeakMap();

function routeGridOf(boxes) {
  let grid = routeGrids.get(boxes);
  if (grid) return grid;
  const rects = boxes.map((r) => routeInflate(r, ROUTE_BOX_PAD));
  const cells = new Map();
  rects.forEach((r, i) => {
    for (let cx = Math.floor(r.x / ROUTE_CELL); cx <= Math.floor((r.x + r.w) / ROUTE_CELL); cx += 1) {
      for (let cy = Math.floor(r.y / ROUTE_CELL); cy <= Math.floor((r.y + r.h) / ROUTE_CELL); cy += 1) {
        const key = routeCell(cx, cy);
        const list = cells.get(key);
        if (list) list.push(i); else cells.set(key, [i]);
      }
    }
  });
  grid = { boxes, rects, cells };
  routeGrids.set(boxes, grid);
  return grid;
}

// The boxes a path's points pass through or within ROUTE_BOX_PAD of (but `skip`, its
// own two ends), how many of those it is really in, and its length. Not finished, and
// null, once that is more than `most` boxes.
function routeScorePath(points, grid, skip, most = Infinity) {
  const hit = new Set();
  const into = new Set();
  let length = 0;
  for (let i = 2; i < points.length; i += 2) {
    const x1 = points[i - 2];
    const y1 = points[i - 1];
    const x2 = points[i];
    const y2 = points[i + 1];
    length += Math.hypot(x2 - x1, y2 - y1);
    for (let cx = Math.floor(Math.min(x1, x2) / ROUTE_CELL); cx <= Math.floor(Math.max(x1, x2) / ROUTE_CELL); cx += 1) {
      for (let cy = Math.floor(Math.min(y1, y2) / ROUTE_CELL); cy <= Math.floor(Math.max(y1, y2) / ROUTE_CELL); cy += 1) {
        const list = grid.cells.get(routeCell(cx, cy));
        if (!list) continue;
        for (const k of list) {
          if (into.has(k) || skip.has(k) || !routeSegmentHitsRect(x1, y1, x2, y2, grid.rects[k])) continue;
          hit.add(k);
          if (hit.size > most) return null;
          if (routeSegmentHitsRect(x1, y1, x2, y2, grid.boxes[k])) into.add(k);
        }
      }
    }
  }
  return { hits: hit.size, into: into.size, length, blockers: [...hit].map((k) => grid.rects[k]) };
}

// The points along a curve, x, y, x, y… — in one array used again for the next curve, as
// a Map of hundreds of boxes tries tens of thousands of them.
const routePoints = new Float64Array((ROUTE_SAMPLES + 1) * 2);
const ROUTE_WEIGHTS = Array.from({ length: ROUTE_SAMPLES + 1 }, (_, i) => {
  const t = i / ROUTE_SAMPLES;
  const s = 1 - t;
  return [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
});
function routeSample([p0, p1, p2, p3]) {
  for (let i = 0; i <= ROUTE_SAMPLES; i += 1) {
    const w = ROUTE_WEIGHTS[i];
    routePoints[i * 2] = w[0] * p0[0] + w[1] * p1[0] + w[2] * p2[0] + w[3] * p3[0];
    routePoints[i * 2 + 1] = w[0] * p0[1] + w[1] * p1[1] + w[2] * p2[1] + w[3] * p3[1];
  }
  return routePoints;
}

// A curve from box `a` to box `b` that passes through (mx, my) at its middle.
function routeCurveThrough(a, b, mx, my) {
  const [x1, y1] = boxEdgePoint(a, mx, my);
  const [x2, y2] = boxEdgePoint(b, mx, my);
  return routeQuadToCubic([x1, y1], [2 * mx - (x1 + x2) / 2, 2 * my - (y1 + y2) / 2], [x2, y2]);
}

// How far out of a box a way round goes before it turns, nearest first.
const ROUTE_ROUNDS = [40, 80, 130, 200, 300, 450, 650];
const ROUTE_BALANCE = [[1, 1], [1, 0.4], [0.4, 1]];
// Where a line can leave a box: [along, down, and the way out], from its middle and, as
// boxes are wide, from near the ends of its top and bottom.
const ROUTE_DOORS = [[0.5, 0, 0, -1], [0.5, 1, 0, 1], [0, 0.5, -1, 0], [1, 0.5, 1, 0], [0.12, 0, 0, -1], [0.88, 0, 0, -1], [0.12, 1, 0, 1], [0.88, 1, 0, 1]];

// Whether a curve comes back over `r`, the box it left or the one it is going to.
function routeComesBackOver(points, r) {
  for (let i = 2; i < points.length - 2; i += 2) {
    if (points[i] > r.x && points[i] < r.x + r.w && points[i + 1] > r.y && points[i + 1] < r.y + r.h) return true;
  }
  return false;
}

// The ways from `a` to `b` that go `out` before they turn: [{ cubic, bend, round }].
function routeWaysRound(a, b, out) {
  const ways = [];
  for (const [au, av, anx, any] of ROUTE_DOORS) {
    const p0 = [a.x + a.w * au, a.y + a.h * av];
    for (const [bu, bv, bnx, bny] of ROUTE_DOORS) {
      const p3 = [b.x + b.w * bu, b.y + b.h * bv];
      for (const [fromA, fromB] of ROUTE_BALANCE) {
        const cubic = [p0, [p0[0] + anx * out * fromA, p0[1] + any * out * fromA], [p3[0] + bnx * out * fromB, p3[1] + bny * out * fromB], p3];
        const [mx, my] = routeCubicAt(cubic, 0.5);
        ways.push({ cubic, bend: Math.hypot(mx - (p0[0] + p3[0]) / 2, my - (p0[1] + p3[1]) / 2), round: true });
      }
    }
  }
  return ways;
}

// `a`, `b`: the two boxes. `boxes`: every box drawn, the two ends among them
// or not. `labels`: label rects already placed (added to by this one).
// `labelSize`: { w, h } of this one's label, or null for none. `avoid`: the
// cubics already drawn between the same two boxes, which this one should not
// lie on. `quick`: only the first round, for a line that is being dragged.
// Answers { d, cubic, mid, label: [x, y] | null, hits }.
export function routeCross(a, b, { boxes = [], labels = [], labelSize = null, avoid = [], quick = false } = {}) {
  const grid = routeGridOf(boxes);
  const same = (r, q) => r === q || (r.x === q.x && r.y === q.y && r.w === q.w && r.h === q.h);
  const skip = new Set();
  boxes.forEach((r, i) => { if (same(r, a) || same(r, b)) skip.add(i); });
  const acx = a.x + a.w / 2;
  const acy = a.y + a.h / 2;
  const bcx = b.x + b.w / 2;
  const bcy = b.y + b.h / 2;
  const dx = bcx - acx;
  const dy = bcy - acy;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const cands = ROUTE_LIFTS.map((k) => {
    const lift = Math.sign(k) * Math.min(360, len * Math.abs(k));
    return { cubic: routeCurveThrough(a, b, (acx + bcx) / 2 + nx * lift, (acy + bcy) / 2 + ny * lift), bend: Math.abs(lift) };
  });
  // The straight way blocked: round what blocks it, over, under, or by a side.
  const straight = routeScorePath(routeSample(cands[2].cubic), grid, skip);
  if (straight.hits) {
    const u = straight.blockers.reduce((acc, r) => ({ minX: Math.min(acc.minX, r.x), minY: Math.min(acc.minY, r.y), maxX: Math.max(acc.maxX, r.x + r.w), maxY: Math.max(acc.maxY, r.y + r.h) }), { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
    const midX = (acx + bcx) / 2;
    const midY = (acy + bcy) / 2;
    [[midX, u.minY - ROUTE_DETOUR], [midX, u.maxY + ROUTE_DETOUR], [u.minX - ROUTE_DETOUR, midY], [u.maxX + ROUTE_DETOUR, midY]].forEach(([mx, my]) => {
      cands.push({ cubic: routeCurveThrough(a, b, mx, my), bend: Math.hypot(mx - midX, my - midY) });
    });
  }
  const placeLabel = (cubic) => {
    if (!labelSize) return null;
    for (const t of ROUTE_LABEL_TS) {
      const [x, y] = routeCubicAt(cubic, t);
      const rect = { x: x - labelSize.w / 2 - ROUTE_LABEL_PAD, y: y - labelSize.h / 2 - ROUTE_LABEL_PAD, w: labelSize.w + ROUTE_LABEL_PAD * 2, h: labelSize.h + ROUTE_LABEL_PAD * 2 };
      if (!routeRectOnAny(rect, boxes, grid) && !labels.some((r) => routeRectsOverlap(rect, r))) return { at: [x, y], rect };
    }
    return null;
  };
  const onAnother = (cubic) => avoid.some((other) => {
    const m1 = routeCubicAt(cubic, 0.5);
    const m2 = routeCubicAt(other, 0.5);
    return Math.hypot(m1[0] - m2[0], m1[1] - m2[1]) < 18;
  });
  let best = null;
  const consider = (cand) => {
    const points = routeSample(cand.cubic);
    if (cand.round && (routeComesBackOver(points, a) || routeComesBackOver(points, b))) return;
    const path = routeScorePath(points, grid, skip, best ? best.hits : Infinity);
    if (!path) return;
    const { hits, into, length } = path;
    // Close by a box is better than through it.
    const bare = hits * 1000 + into * 500 + (onAnother(cand.cubic) ? 500 : 0) + length + cand.bend * 0.3;
    if (best && bare >= best.score - 1e-6) return;
    const label = placeLabel(cand.cubic);
    const score = bare + (labelSize && !label ? 300 : 0);
    if (!best || score < best.score - 1e-6) best = { ...cand, hits, label, score };
  };
  cands.forEach(consider);
  const wanting = () => best.hits || (labelSize && !best.label);
  for (let i = 0; !quick && wanting() && i < ROUTE_ROUNDS.length; i += 1) routeWaysRound(a, b, ROUTE_ROUNDS[i]).forEach(consider);
  const c = best.cubic;
  const r1 = (n) => Math.round(n * 10) / 10;
  let labelAt = null;
  if (labelSize) {
    const placed = best.label || { at: routeCubicAt(c, 0.5), rect: null };
    labelAt = placed.at.map(r1);
    const [x, y] = placed.at;
    labels.push(placed.rect || { x: x - labelSize.w / 2 - ROUTE_LABEL_PAD, y: y - labelSize.h / 2 - ROUTE_LABEL_PAD, w: labelSize.w + ROUTE_LABEL_PAD * 2, h: labelSize.h + ROUTE_LABEL_PAD * 2 });
  }
  return {
    d: `M${r1(c[0][0])} ${r1(c[0][1])} C${r1(c[1][0])} ${r1(c[1][1])} ${r1(c[2][0])} ${r1(c[2][1])} ${r1(c[3][0])} ${r1(c[3][1])}`,
    cubic: c,
    mid: routeCubicAt(c, 0.5).map(r1),
    label: labelAt,
    hits: best.hits
  };
}
