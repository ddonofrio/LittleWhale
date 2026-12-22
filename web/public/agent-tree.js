// How a run's map lays out the agents of its harnesses: each harness's as a tree of boxes that wraps to the width it
// has, in the nearest empty space of the map's area with room for it, over no node and no other tree. What does not
// fit goes on downward, so the map is panned one way. The workflow's nodes stay where the user placed them. No DOM, so
// the tests can use it. See run-view.js.

/**
 * An agent's box on the map, and the gaps of its tree: between boxes side by side, under an agent, and between the
 * rows of what one agent launched; `gutter` is the strip left of those rows that their line goes down.
 */
export const AGENT = { width: 156, height: 54, gapX: 16, gapY: 40, rowGap: 20, gutter: 16 };
const EDGE = 16; // between a tree and the edge of the area
const CLEAR = 24; // between a tree and a node or another tree
const AROUND = 40; // around the workflow's nodes, where the map is looked at first
const ROOM = 12; // the subagents a space must have room for, so that a tree seldom moves to another as it grows

/**
 * A harness's agents laid out as a tree at most `width` wide, from its own agent down: each agent over the subagents
 * it launched, side by side in the order they were launched while they fit, else in rows. A tree is wider than
 * `width` only when that is too narrow for its depth. Returns each agent's corner in the tree, the rows under each
 * agent that launched some, and the tree's size.
 */
export function layoutTree(agents, root, width = Infinity) {
  const known = new Set(agents.map((agent) => agent.id));
  const children = new Map();
  for (const agent of agents) {
    if (agent.root || agent === root) continue;
    const parent = known.has(agent.parent) ? agent.parent : root.id;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(agent);
  }
  const at = new Map();
  const rows = new Map();
  // An agent with all under it, as a block: its size, and what puts it at a corner.
  const blockOf = (agent, room) => {
    const kids = children.get(agent.id) ?? [];
    children.delete(agent.id); // each agent once, whatever a broken trace says of its parent
    if (!kids.length) return { width: AGENT.width, height: AGENT.height, put: (x, y) => at.set(agent.id, { x, y }) };
    const inner = Math.max(AGENT.width, kids.length > 1 ? room - AGENT.gutter : room);
    const blocks = kids.map((kid) => blockOf(kid, inner));
    const beside = (line) => line.reduce((sum, block) => sum + block.width + AGENT.gapX, -AGENT.gapX);
    let lines = [blocks];
    if (beside(blocks) > room && blocks.length > 1) {
      lines = [];
      for (const block of blocks) {
        const line = lines.at(-1);
        if (line && beside([...line, block]) <= inner) line.push(block);
        else lines.push([block]);
      }
    }
    const gutter = lines.length > 1 ? AGENT.gutter : 0;
    const wide = gutter + Math.max(...lines.map(beside));
    const heights = lines.map((line) => Math.max(...line.map((block) => block.height)));
    return {
      width: wide,
      height: AGENT.height + AGENT.gapY + heights.reduce((sum, height) => sum + height + AGENT.rowGap, -AGENT.rowGap),
      put(x, y) {
        at.set(agent.id, { x: x + (wide - AGENT.width) / 2, y });
        let top = y + AGENT.height + AGENT.gapY;
        rows.set(agent.id, { left: x, tops: [], kids: kids.map((kid) => kid.id) });
        for (const [n, line] of lines.entries()) {
          rows.get(agent.id).tops.push(top);
          let left = x + gutter;
          for (const block of line) {
            block.put(left, top);
            left += block.width + AGENT.gapX;
          }
          top += heights[n] + AGENT.rowGap;
        }
      },
    };
  };
  const tree = blockOf(root, width);
  tree.put(0, 0);
  return { at, rows, width: tree.width, height: tree.height };
}

const clamp = (value, low, high) => Math.max(low, Math.min(value, high));

/**
 * The empty rectangles between `taken` boxes in `window`, which has no bottom, each as large as it can be. One that
 * nothing closes below has an infinite `bottom`.
 */
function emptySpaces(window, taken) {
  const boxes = taken.filter((box) => box.left < window.right && box.right > window.left && box.bottom > window.top).sort((a, b) => a.top - b.top);
  const edges = [...new Set([window.left, window.right, ...boxes.flatMap((box) => [box.left, box.right])])].filter((x) => x >= window.left && x <= window.right).sort((a, b) => a - b);
  const spaces = [];
  for (const [n, left] of edges.entries()) {
    for (const right of edges.slice(n + 1)) {
      if (right - left < AGENT.width) continue;
      let top = window.top;
      for (const box of [...boxes, { left, right, top: Infinity, bottom: Infinity }]) {
        if (box.left >= right || box.right <= left) continue;
        if (box.top - top >= AGENT.height) spaces.push({ left, right, top, bottom: box.top });
        top = Math.max(top, box.bottom);
      }
    }
  }
  const holds = (a, b) => a.left <= b.left && a.right >= b.right && a.top <= b.top && a.bottom >= b.bottom;
  return spaces.filter((space) => !spaces.some((other) => other !== space && holds(other, space)));
}

/** Where a harness's tree goes, laid out for that place: `{x, y, tree}`. `window` is what the map's area shows there. */
function placeTree(harness, agents, root, window, taken) {
  const kids = agents.length - 1;
  let need = ROOM;
  while (need < kids) need *= 2;
  const under = harness.y + harness.height;
  const trees = new Map(); // width -> the tree laid out in it
  const options = emptySpaces(window, taken).map((space) => {
    const width = space.right - space.left;
    if (!trees.has(width)) trees.set(width, layoutTree(agents, root, width));
    const tree = trees.get(width);
    const bottom = Math.min(space.bottom, window.bottom);
    const x = clamp(harness.x + harness.width / 2 - tree.width / 2, space.left, Math.max(space.left, space.right - tree.width));
    const y = space.top >= under ? space.top : Math.max(space.top, space.bottom <= harness.y ? bottom - tree.height : Math.min(harness.y, bottom - tree.height));
    const lead = clamp(harness.x + harness.width / 2 - AGENT.width / 2, x, x + tree.width - AGENT.width);
    const far = Math.hypot(Math.max(0, lead - harness.x - harness.width, harness.x - lead - AGENT.width), Math.max(0, y - under, harness.y - y - AGENT.height));
    const columns = Math.floor((width - AGENT.gutter + AGENT.gapX) / (AGENT.width + AGENT.gapX));
    const lines = Math.floor((bottom - space.top - AGENT.height - AGENT.gapY + AGENT.rowGap) / (AGENT.height + AGENT.rowGap));
    return {
      x,
      y,
      tree,
      holds: tree.width <= width && y + tree.height <= space.bottom,
      fits: tree.width <= width && y + tree.height <= bottom,
      roomy: columns * lines >= need,
      far,
      // Of two as near: under the harness, then above it, right of it, left of it.
      side: space.top >= under ? 0 : space.bottom <= harness.y ? 1 : x >= harness.x ? 2 : 3,
    };
  });
  const near = (a, b) => a.far - b.far || a.side - b.side;
  const fitting = options.filter((option) => option.fits).sort((a, b) => b.roomy - a.roomy || near(a, b));
  // None fits: the one that ends highest up, so there is the least to pan.
  const best = fitting[0] ?? options.filter((option) => option.holds).sort((a, b) => a.y + a.tree.height - b.y - b.tree.height || near(a, b))[0];
  if (best) return best;
  return { x: window.left, y: Math.max(window.top, ...taken.map((box) => box.bottom)), tree: layoutTree(agents, root, window.right - window.left) };
}

/** Where a part of the map as large as the area starts, from `start`, moved no more than it takes to show from `low` to `high`. */
const shown = (start, size, low, high) => (low >= start && high <= start + size ? start : Math.max(0, low < start || high - low > size ? low : high - size));

/**
 * The lines from an agent to all it launched, as one SVG path of straight pieces: down from the agent, along over
 * each row, down into each box, and, with more than one row, down the strip left of them.
 */
function linesUnder(agent, { left, tops, kids }, boxOf) {
  const from = boxOf(agent);
  const middle = (box) => box.x + AGENT.width / 2;
  const over = tops.map((top, n) => top - (n ? AGENT.rowGap : AGENT.gapY) / 2);
  const trunk = left + AGENT.gutter / 2;
  let path = `M${middle(from)} ${from.y + AGENT.height}V${over[0]}`;
  if (tops.length > 1) path += `M${trunk} ${over[0]}V${over.at(-1)}`;
  for (const [n, top] of tops.entries()) {
    const ends = kids.map(boxOf).filter((box) => box.y === top).map(middle);
    const all = [...ends, ...(n ? [] : [middle(from)]), ...(tops.length > 1 ? [trunk] : [])];
    path += `M${Math.min(...all)} ${over[n]}H${Math.max(...all)}`;
    for (const x of ends) path += `M${x} ${over[n]}V${top}`;
  }
  return path;
}

/**
 * The map of a run: where each agent goes, given the size of the map's area, the workflow's nodes as boxes
 * `{id, kind, x, y, width, height}`, and the agents of each harness node that has some, `[{node, agents}]`. Returns
 * `agents`, each agent's box by its id; `lines`, for each agent that launched others the path that joins them; the map's
 * `width` and `height`; and `home`, where the area starts when the map is first looked at: on the whole workflow, or,
 * when that is larger than the area, on its first harness, whose agents come in there.
 */
export function layoutMap({ area, nodes, teams }) {
  const first = nodes.find((node) => node.kind === "harness");
  const start = (from, size) => {
    if (!nodes.length) return 0;
    const low = Math.min(...nodes.map((node) => node[from])) - AROUND;
    const high = Math.max(...nodes.map((node) => node[from] + node[size])) + AROUND;
    const at = shown(0, area[size], low, high);
    return first && high - low > area[size] ? shown(at, area[size], first[from] - EDGE, first[from] + first[size] + EDGE) : at;
  };
  const home = { x: start("x", "width"), y: start("y", "height") };
  const taken = nodes.map((node) => ({ id: node.id, left: node.x - CLEAR, top: node.y - CLEAR, right: node.x + node.width + CLEAR, bottom: node.y + node.height + CLEAR }));
  const boxes = new Map();
  const lines = [];
  for (const { node, agents } of teams) {
    const harness = nodes.find((each) => each.id === node);
    const root = agents.find((agent) => agent.root);
    if (!harness || !root) continue;
    // The part of the map this harness is looked at in: the first one, unless it is outside it.
    const x = shown(home.x, area.width, harness.x - EDGE, harness.x + harness.width + EDGE);
    const y = shown(home.y, area.height, harness.y - EDGE, harness.y + harness.height + EDGE);
    const window = { left: x + EDGE, top: y + EDGE, right: x + Math.max(area.width - EDGE, EDGE + AGENT.width + AGENT.gutter), bottom: y + area.height - EDGE };
    // Its own agent hangs from it by an arrow, which needs more room than what lies beside.
    const own = { left: harness.x - AGENT.gapY, top: harness.y - AGENT.gapY, right: harness.x + harness.width + AGENT.gapY, bottom: harness.y + harness.height + AGENT.gapY };
    const { tree, ...spot } = placeTree(harness, agents, root, window, taken.map((box) => (box.id === node ? own : box)));
    taken.push({ left: spot.x - CLEAR, top: spot.y - CLEAR, right: spot.x + tree.width + CLEAR, bottom: spot.y + tree.height + CLEAR });
    for (const [id, at] of tree.at) boxes.set(id, { x: spot.x + at.x, y: spot.y + at.y, width: AGENT.width, height: AGENT.height });
    // The harness's own agent sits as near under or over its harness as its tree lets it.
    boxes.get(root.id).x = clamp(harness.x + harness.width / 2 - AGENT.width / 2, spot.x, spot.x + tree.width - AGENT.width);
    for (const [id, rows] of tree.rows) lines.push({ agent: id, path: linesUnder(id, { ...rows, left: rows.left + spot.x, tops: rows.tops.map((top) => top + spot.y) }, (each) => boxes.get(each)) });
  }
  const end = (from, size) => Math.max(0, ...nodes.map((node) => node[from] + node[size] + AROUND), ...[...boxes.values()].map((box) => box[from] + box[size] + EDGE));
  return { agents: boxes, lines, width: end("x", "width"), height: end("y", "height"), home };
}
