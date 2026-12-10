// How a run's canvas lays out the agents of a harness: a tree of boxes beside the harness, placed where it covers no
// node and no other tree. No DOM, so the tests can use it. See run-view.js.

/** An agent's box on the canvas, and the gaps of its tree. */
export const AGENT = { width: 156, height: 54, gapX: 16, gapY: 40, margin: 24 };

/**
 * A harness's agents laid out as a tree, from its own agent down: each agent over the subagents it launched, which
 * sit side by side in the order they were launched. Returns each agent's corner in the tree, and the tree's size.
 */
export function layoutTree(agents, root) {
  const children = new Map();
  for (const agent of agents) {
    if (agent.root || agent === root) continue;
    const parent = agents.some((each) => each.id === agent.parent) ? agent.parent : root.id;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(agent);
  }
  const at = new Map();
  let depth = 0;
  // Places an agent's subtree with its left edge at `left`, and returns the subtree's width.
  const place = (agent, left, level, seen) => {
    depth = Math.max(depth, level);
    const kids = (children.get(agent.id) ?? []).filter((kid) => !seen.has(kid.id));
    for (const kid of kids) seen.add(kid.id);
    let width = 0;
    for (const kid of kids) width += (width ? AGENT.gapX : 0) + place(kid, left + width + (width ? AGENT.gapX : 0), level + 1, seen);
    width = Math.max(width, AGENT.width);
    at.set(agent.id, { x: left + (width - AGENT.width) / 2, y: level * (AGENT.height + AGENT.gapY) });
    return width;
  };
  const width = place(root, 0, 0, new Set([root.id]));
  return { at, width, height: (depth + 1) * AGENT.height + depth * AGENT.gapY };
}

/**
 * Where a harness's tree goes, given the harness's box and the boxes already taken: the first of under, above,
 * right of, or left of the harness that covers nothing taken, else under it, as far down as it takes.
 */
export function freeSpot(harness, tree, taken) {
  const overlaps = (spot) =>
    spot.x < 0 ||
    spot.y < 0 ||
    taken.some((box) => spot.x < box.x + box.width + AGENT.margin && box.x < spot.x + tree.width + AGENT.margin && spot.y < box.y + box.height + AGENT.margin && box.y < spot.y + tree.height + AGENT.margin);
  const centered = harness.x + harness.width / 2 - tree.width / 2;
  const candidates = [
    { x: centered, y: harness.y + harness.height + AGENT.gapY },
    { x: centered, y: harness.y - AGENT.gapY - tree.height },
    { x: harness.x + harness.width + AGENT.gapY * 2, y: harness.y },
    { x: harness.x - AGENT.gapY * 2 - tree.width, y: harness.y },
  ];
  const free = candidates.find((spot) => !overlaps(spot));
  if (free) return free;
  const below = { x: Math.max(0, centered), y: harness.y + harness.height + AGENT.gapY };
  for (let tries = 0; tries < 200 && overlaps(below); tries += 1) below.y += AGENT.height;
  return below;
}
