// The path of an arrow between two boxes on a canvas, shared by the workflow's canvas (workflows.js) and the run's
// (run-view.js): a straight line from border to border, shifted aside when another arrow runs between the same boxes,
// or, from a box to itself, a loop that leaves the box's right edge and comes back in at its top. This module only
// computes paths; the canvases draw them.

/** How far a loop reaches out from its box, in pixels. */
const LOOP_REACH = 52;
/** How far left of the box's right edge a loop comes back in at its top. */
const LOOP_INSET = 28;

/** A box's center. Boxes are `{ x, y, width, height }`. */
export function center(box) {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Where the line from a box's center toward a point leaves the box. */
export function border(box, toward) {
  const c = center(box);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (!dx && !dy) return c;
  const scale = Math.min(dx ? box.width / 2 / Math.abs(dx) : Infinity, dy ? box.height / 2 / Math.abs(dy) : Infinity);
  return { x: c.x + dx * scale, y: c.y + dy * scale };
}

/**
 * The SVG path of an arrow from box `a` to box `b`: a cubic loop when `a` is `b` (`self`), else a straight line,
 * shifted `shift` pixels to its left when another arrow runs beside it.
 * @param {{x: number, y: number, width: number, height: number}} a
 * @param {{x: number, y: number, width: number, height: number}} b
 * @param {{ self?: boolean, shift?: number }} [options]
 * @returns {string}
 */
export function arrowPath(a, b, { self = false, shift = 0 } = {}) {
  if (self) {
    const start = { x: a.x + a.width, y: a.y + a.height / 2 };
    const end = { x: a.x + a.width - LOOP_INSET, y: a.y };
    return `M${start.x} ${start.y}C${start.x + LOOP_REACH} ${start.y} ${end.x} ${end.y - LOOP_REACH} ${end.x} ${end.y}`;
  }
  let start = border(a, center(b));
  let end = border(b, center(a));
  if (shift) {
    const length = Math.hypot(end.x - start.x, end.y - start.y) || 1;
    const by = { x: (-(end.y - start.y) / length) * shift, y: ((end.x - start.x) / length) * shift };
    start = { x: start.x + by.x, y: start.y + by.y };
    end = { x: end.x + by.x, y: end.y + by.y };
  }
  return `M${start.x} ${start.y}L${end.x} ${end.y}`;
}
