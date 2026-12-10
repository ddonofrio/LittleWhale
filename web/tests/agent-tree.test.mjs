// How a run's canvas lays out a harness's agents: a tree beside the harness, where it covers nothing else.
import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT, freeSpot, layoutTree } from "../public/agent-tree.js";

const agents = [
  { id: "lead", root: true, parent: null },
  { id: "a", parent: "lead" },
  { id: "b", parent: "lead" },
  { id: "a1", parent: "a" },
  { id: "lost", parent: "gone" },
];

test("each agent sits over the subagents it launched, side by side; one whose parent is unknown hangs from the lead", () => {
  const tree = layoutTree(agents, agents[0]);
  const step = AGENT.width + AGENT.gapX;
  assert.equal(tree.width, 3 * AGENT.width + 2 * AGENT.gapX);
  assert.equal(tree.height, 3 * AGENT.height + 2 * AGENT.gapY);
  assert.deepEqual(tree.at.get("a"), { x: 0, y: AGENT.height + AGENT.gapY });
  assert.deepEqual(tree.at.get("a1"), { x: 0, y: 2 * (AGENT.height + AGENT.gapY) });
  assert.deepEqual(tree.at.get("b"), { x: step, y: AGENT.height + AGENT.gapY });
  assert.deepEqual(tree.at.get("lost"), { x: 2 * step, y: AGENT.height + AGENT.gapY });
  assert.equal(tree.at.get("lead").x, (tree.width - AGENT.width) / 2);
});

test("a tree goes under its harness, else where it covers no node, else further down", () => {
  const harness = { x: 400, y: 100, width: 168, height: 64 };
  const tree = { width: 156, height: 54 };
  const under = freeSpot(harness, tree, [harness]);
  assert.deepEqual(under, { x: 400 + 84 - 78, y: 100 + 64 + AGENT.gapY });
  // A node under the harness sends the tree above it.
  const below = { x: 400, y: 220, width: 168, height: 64 };
  assert.equal(freeSpot(harness, tree, [harness, below]).y, 100 - AGENT.gapY - 54);
  // Nodes all around: the tree goes down until it is clear of them.
  const around = [harness, below, { x: 400, y: 0, width: 168, height: 64 }, { x: 600, y: 100, width: 168, height: 64 }, { x: 200, y: 100, width: 168, height: 64 }];
  const spot = freeSpot(harness, tree, around);
  assert.ok(spot.y >= 220 + 64 + AGENT.margin);
});
