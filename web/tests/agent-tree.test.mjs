// How a run's map lays out the agents of its harnesses: in the empty space of its area, below the edge only when
// they do not fit.
import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT, layoutMap, layoutTree } from "../public/agent-tree.js";

const NODE = { width: 168, height: 64 };
const user = { id: "user", kind: "user", x: 40, y: 80, ...NODE };
const harness = { id: "coder", kind: "harness", x: 320, y: 80, ...NODE };
const lead = { id: "lead", root: true, parent: null };
/** A lead with `count` subagents of its own. */
const team = (count) => [lead, ...Array.from({ length: count }, (_, n) => ({ id: `s${n + 1}`, parent: "lead" }))];
const mapOf = (count, area, { agents = team(count), nodes = [user, harness] } = {}) => layoutMap({ area, nodes, teams: [{ node: "coder", agents }] });

const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
function assertClear(map, nodes) {
  const boxes = [...nodes, ...map.agents.values()];
  for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) assert.ok(!overlap(a, b), `${JSON.stringify(a)} covers ${JSON.stringify(b)}`);
}
const inside = (map, area) => [...map.agents.values()].every((box) => box.x >= 0 && box.y >= 0 && box.x + box.width <= area.width && box.y + box.height <= area.height);
/** Whether agents launched one after another read from left to right and from top to bottom. */
const inOrder = (map, ids) => ids.every((id, n) => !n || map.agents.get(id).y > map.agents.get(ids[n - 1]).y || (map.agents.get(id).y === map.agents.get(ids[n - 1]).y && map.agents.get(id).x > map.agents.get(ids[n - 1]).x));

test("each agent sits over the subagents it launched, side by side while there is room; one whose parent is unknown hangs from the lead", () => {
  const tree = layoutTree([lead, { id: "a", parent: "lead" }, { id: "b", parent: "lead" }, { id: "a1", parent: "a" }, { id: "lost", parent: "gone" }], lead);
  const step = AGENT.width + AGENT.gapX;
  const level = AGENT.height + AGENT.gapY;
  assert.equal(tree.width, 3 * AGENT.width + 2 * AGENT.gapX);
  assert.equal(tree.height, 3 * AGENT.height + 2 * AGENT.gapY);
  assert.deepEqual(tree.at.get("a"), { x: 0, y: level });
  assert.deepEqual(tree.at.get("a1"), { x: 0, y: 2 * level });
  assert.deepEqual(tree.at.get("b"), { x: step, y: level });
  assert.deepEqual(tree.at.get("lost"), { x: 2 * step, y: level });
  assert.equal(tree.at.get("lead").x, (tree.width - AGENT.width) / 2);
});

test("subagents that do not fit side by side go on in rows under their agent, within the width, at every level", () => {
  const agents = [...team(7), ...Array.from({ length: 5 }, (_, n) => ({ id: `deep${n + 1}`, parent: "s2" }))];
  const tree = layoutTree(agents, lead, 560);
  assert.ok(tree.width <= 560);
  const boxes = [...tree.at.values()].map((at) => ({ ...at, width: AGENT.width, height: AGENT.height }));
  assert.equal(boxes.length, 13);
  for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) assert.ok(!overlap(a, b));
  for (let n = 1; n <= 5; n += 1) assert.ok(tree.at.get(`deep${n}`).y > tree.at.get("s2").y);
});

test("the agents stay inside the area while they fit, in the order they were launched, over nothing", () => {
  for (const area of [{ width: 657, height: 611 }, { width: 1000, height: 700 }, { width: 1400, height: 420 }]) {
    let fitted = 0;
    let done = false;
    for (let count = 0; count <= 40; count += 1) {
      const map = mapOf(count, area);
      assertClear(map, [user, harness]);
      assert.ok(inOrder(map, team(count).slice(1).map((agent) => agent.id)), `${count} in order`);
      if (inside(map, area)) {
        assert.ok(!done, `${count} fit where fewer did not`);
        fitted = count;
        assert.ok(map.width <= area.width && map.height <= area.height, "nothing to pan");
      } else done = true;
    }
    // Most of the room under the nodes is used before anything leaves the area.
    const columns = Math.floor((area.width - 48) / (AGENT.width + AGENT.gapX));
    const rows = Math.floor((area.height - 144 - 40 - AGENT.height - AGENT.gapY) / (AGENT.height + AGENT.rowGap));
    assert.ok(fitted >= columns * rows, `${fitted} of ${columns * rows} in ${area.width} x ${area.height}`);
  }
});

test("what does not fit goes on downward only, and one agent more moves none of those there", () => {
  const area = { width: 657, height: 420 };
  for (const count of [20, 50, 300]) {
    const map = mapOf(count, area);
    const next = mapOf(count + 1, area);
    assertClear(map, [user, harness]);
    assert.ok(map.width <= area.width, "never to the side");
    assert.ok(map.height > area.height);
    for (const [id, box] of map.agents) assert.deepEqual(next.agents.get(id), box);
  }
});

test("a tree goes to the nearest empty space with room for it: beside its harness when nodes fill what is under it", () => {
  const area = { width: 1100, height: 520 };
  const nodes = [user, harness, { id: "low", x: 40, y: 260, ...NODE }, { id: "lower", x: 320, y: 260, ...NODE }, { id: "lowest", x: 40, y: 420, ...NODE }];
  const map = mapOf(8, area, { nodes });
  assertClear(map, nodes);
  assert.ok(inside(map, area));
  for (const box of map.agents.values()) assert.ok(box.x > harness.x + harness.width);
});

test("each harness's agents are clear of the others'", () => {
  const nodes = [user, harness, { id: "other", x: 600, y: 80, ...NODE }];
  const other = Array.from({ length: 6 }, (_, n) => ({ id: `o${n}`, root: n === 0, parent: n ? "o0" : null }));
  for (const width of [500, 900, 1400]) {
    const map = layoutMap({ area: { width, height: 700 }, nodes, teams: [{ node: "coder", agents: team(9) }, { node: "other", agents: other }] });
    assert.equal(map.agents.size, 16);
    assertClear(map, nodes);
  }
});

test("a workflow wider than the area keeps its nodes, and each harness has its agents near it", () => {
  const far = { ...harness, x: 1900 };
  const area = { width: 600, height: 600 };
  const map = mapOf(4, area, { nodes: [user, far] });
  assertClear(map, [user, far]);
  for (const box of map.agents.values()) assert.ok(box.x > far.x + far.width - area.width && box.x + box.width < far.x + far.width + 60);
  assert.ok(map.width >= far.x + far.width && map.width < far.x + far.width + 60);
  assert.ok(map.home.x <= far.x && map.home.x + area.width >= far.x + far.width, "it is looked at where its agents come in");
  assert.ok([...map.agents.values()].every((box) => box.x >= map.home.x && box.x + box.width <= map.home.x + area.width));
  // A workflow drawn far from the corner is looked at where it is.
  const away = [{ ...user, x: 2040, y: 1500 }, { ...harness, x: 2320, y: 1500 }];
  const { home } = mapOf(4, area, { nodes: away });
  assert.ok(home.x <= 2040 && home.x + area.width >= 2320 + NODE.width);
  assert.ok(home.y <= 1500 && home.y + area.height >= 1500 + NODE.height);
});

test("an area narrower than an agent, or a deep tree in it, still lays every agent out over nothing", () => {
  const chain = [lead, ...Array.from({ length: 30 }, (_, n) => ({ id: `c${n}`, parent: n < 2 ? "lead" : `c${n - 2}` }))];
  for (const agents of [team(12), chain]) {
    const map = mapOf(0, { width: 120, height: 200 }, { agents });
    assert.equal(map.agents.size, agents.length);
    assertClear(map, [user, harness]);
  }
});

test("one line joins each agent to all it launched, and passes over no agent", () => {
  const agents = [...team(9), { id: "deep", parent: "s4" }];
  const map = mapOf(0, { width: 657, height: 420 }, { agents });
  assert.deepEqual(map.lines.map((line) => line.agent), ["lead", "s4"]);
  for (const { path } of map.lines) {
    for (const [, x, y, way, to] of path.matchAll(/M(\S+) (\S+)([HV])(\S+)/g)) {
      const [from, end] = [Number(way === "H" ? x : y), Number(to)].sort((a, b) => a - b);
      const line = way === "H" ? { x: from, y: Number(y), width: end - from, height: 0 } : { x: Number(x), y: from, width: 0, height: end - from };
      for (const [id, box] of map.agents) assert.ok(!overlap(line, box), `a line passes over ${id}`);
    }
  }
});

test("three hundred agents are laid out in a moment", () => {
  const from = performance.now();
  mapOf(300, { width: 657, height: 611 });
  assert.ok(performance.now() - from < 500);
});
