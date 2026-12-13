// A workflow's definition: labels kept unique, nodes and arrows checked.
import assert from "node:assert/strict";
import { test } from "node:test";
import { LIMITS, normalizeWorkflow, uniqueLabel } from "../public/workflow.js";

const HARNESS = "11111111-1111-4111-8111-111111111111";
const GONE = "22222222-2222-4222-8222-222222222222";

test("a label already taken gets the smallest free number", () => {
  assert.equal(uniqueLabel("Coders", []), "Coders");
  assert.equal(uniqueLabel("Coders", ["Coders"]), "Coders (1)");
  assert.equal(uniqueLabel("Coders", ["Coders", "Coders (1)"]), "Coders (2)");
  assert.equal(uniqueLabel("coders", ["Coders", "Coders (2)"]), "coders (1)");
  assert.equal(uniqueLabel("x".repeat(LIMITS.label), ["x".repeat(LIMITS.label)]).length, LIMITS.label);
});

test("a workflow keeps its nodes and arrows, and numbers repeated labels", () => {
  const workflow = normalizeWorkflow({
    name: " Review ",
    nodes: [
      { id: "n1", kind: "harness", harnessId: HARNESS, label: "Coders", x: 10.4, y: 20 },
      { id: "n2", kind: "harness", harnessId: HARNESS, label: "Coders", x: 200, y: 20 },
      { id: "n3", kind: "user", label: "", x: 0, y: 0 },
    ],
    edges: [
      { from: "n3", to: "n1" },
      { from: "n1", to: "n2" },
      { from: "n1", to: "n2" },
      { from: "n3", to: "n3" },
    ],
  });
  assert.equal(workflow.name, "Review");
  assert.deepEqual(workflow.nodes.map((node) => node.label), ["Coders", "Coders (1)", "User"]);
  assert.equal(workflow.nodes[0].x, 10);
  assert.equal("harnessId" in workflow.nodes[2], false);
  assert.equal(workflow.startId, "n1");
  assert.deepEqual(workflow.edges, [{ from: "n3", to: "n1" }, { from: "n1", to: "n2" }]);
});

test("nodes of a deleted harness leave with their arrows", () => {
  const workflow = normalizeWorkflow(
    {
      nodes: [
        { id: "n1", kind: "harness", harnessId: GONE, label: "Old" },
        { id: "n2", kind: "user", label: "User" },
      ],
      edges: [{ from: "n2", to: "n1" }],
    },
    { harnessIds: new Set([HARNESS]) },
  );
  assert.deepEqual(workflow.nodes.map((node) => node.id), ["n2"]);
  assert.deepEqual(workflow.edges, []);
});

test("a malformed workflow is rejected", () => {
  assert.equal(normalizeWorkflow(null), null);
  assert.equal(normalizeWorkflow({ nodes: [{ id: "n1", kind: "robot" }] }), null);
  assert.equal(normalizeWorkflow({ nodes: [{ id: "n1", kind: "harness" }] }), null);
  assert.equal(normalizeWorkflow({ startId: 5 }), null);
  assert.equal(normalizeWorkflow({ nodes: [{ id: "n1", kind: "user" }, { id: "n1", kind: "user" }] }), null);
  assert.equal(normalizeWorkflow({ nodes: [{ id: "n1", kind: "user" }], edges: [{ from: "n1", to: "n9" }] }), null);
  assert.equal(normalizeWorkflow({ nodes: [{ id: "n1", kind: "user", x: 1e9 }] }), null);
});

test("a workflow always starts at one of its nodes", () => {
  const nodes = [
    { id: "n1", kind: "harness", harnessId: HARNESS, label: "Main" },
    { id: "n2", kind: "user", label: "User" },
  ];
  assert.equal(normalizeWorkflow({ startId: "n2", nodes }).startId, "n2");
  assert.equal(normalizeWorkflow({ startId: "n9", nodes }).startId, "n1");
  assert.equal(normalizeWorkflow({ nodes }).startId, "n1");
  assert.equal(normalizeWorkflow({}).startId, null);
  // A start whose harness was deleted passes to the first node left.
  assert.equal(normalizeWorkflow({ startId: "n1", nodes }, { harnessIds: new Set() }).startId, "n2");
});

test("swarm nodes of the first draft are left out", () => {
  const workflow = normalizeWorkflow({
    nodes: [
      { id: "n1", kind: "swarm", swarmId: HARNESS, label: "Old" },
      { id: "n2", kind: "user", label: "User" },
    ],
    edges: [{ from: "n2", to: "n1" }],
  });
  assert.deepEqual(workflow.nodes.map((node) => node.id), ["n2"]);
  assert.deepEqual(workflow.edges, []);
});

test("an arrow carries a harness's answers, or with `on: \"plan\"` the plan it hands over when the user approves it", () => {
  const workflow = normalizeWorkflow({
    name: "Plan then code",
    nodes: [
      { id: "u", kind: "user" },
      { id: "p", kind: "harness", harnessId: HARNESS, label: "Plan" },
      { id: "c", kind: "harness", harnessId: HARNESS, label: "Code" },
    ],
    edges: [
      { from: "u", to: "p" },
      { from: "p", to: "u" },
      { from: "p", to: "c", on: "plan" },
      { from: "p", to: "c", on: "answer" },
      { from: "p", to: "c", on: "plan" },
    ],
  });
  assert.deepEqual(workflow.edges, [
    { from: "u", to: "p" },
    { from: "p", to: "u" },
    { from: "p", to: "c", on: "plan" },
    { from: "p", to: "c" },
  ]);
  assert.equal(normalizeWorkflow({ nodes: [{ id: "u", kind: "user" }, { id: "p", kind: "harness", harnessId: HARNESS }], edges: [{ from: "p", to: "u", on: "maybe" }] }), null);
});

test("a harness may have an arrow to itself, for its answers only; a user may not", () => {
  const workflow = normalizeWorkflow({
    name: "Loop",
    startId: "h",
    nodes: [
      { id: "h", kind: "harness", harnessId: HARNESS, label: "Worker" },
      { id: "u", kind: "user", label: "User" },
    ],
    edges: [
      { from: "h", to: "h", fresh: true },
      { from: "h", to: "h" },
      { from: "h", to: "h", on: "plan" },
      { from: "u", to: "u" },
      { from: "u", to: "h" },
    ],
  });
  assert.deepEqual(workflow.edges, [
    { from: "h", to: "h", fresh: true },
    { from: "u", to: "h" },
  ]);
});

test("an arrow that starts a new conversation says `fresh`, only when it carries answers to a harness", () => {
  const workflow = normalizeWorkflow({
    name: "Fresh",
    nodes: [
      { id: "u", kind: "user" },
      { id: "a", kind: "harness", harnessId: HARNESS, label: "A" },
      { id: "b", kind: "harness", harnessId: HARNESS, label: "B" },
    ],
    edges: [
      { from: "u", to: "a", fresh: true },
      { from: "a", to: "b", fresh: false },
      { from: "a", to: "b", on: "plan", fresh: true },
      { from: "b", to: "u", fresh: true },
      { from: "b", to: "a", fresh: "yes" },
    ],
  });
  assert.deepEqual(workflow.edges, [
    { from: "u", to: "a", fresh: true },
    { from: "a", to: "b" },
    { from: "a", to: "b", on: "plan" },
    { from: "b", to: "u" },
    { from: "b", to: "a" },
  ]);
  // `fresh` is not part of an arrow's identity: two answer arrows between the same nodes are still one.
  const twice = normalizeWorkflow({ nodes: [{ id: "a", kind: "harness", harnessId: HARNESS }, { id: "b", kind: "harness", harnessId: HARNESS }], edges: [{ from: "a", to: "b" }, { from: "a", to: "b", fresh: true }] });
  assert.deepEqual(twice.edges, [{ from: "a", to: "b" }]);
});

test("an arrow's path runs border to border, shifts aside beside another, and loops from a box's right edge to its top", async () => {
  const { arrowPath, border } = await import("../public/arrows.js");
  const a = { x: 0, y: 0, width: 100, height: 40 };
  const b = { x: 200, y: 0, width: 100, height: 40 };
  assert.equal(arrowPath(a, b), "M100 20L200 20");
  assert.deepEqual(border(a, { x: 50, y: 20 }), { x: 50, y: 20 });
  // Shifted to one side; the arrow back between the same boxes runs on the other.
  assert.equal(arrowPath(a, b, { shift: 6 }), "M100 26L200 26");
  assert.equal(arrowPath(b, a, { shift: 6 }), "M200 14L100 14", "the arrow back runs on the other side");
  const loop = arrowPath(a, a, { self: true });
  assert.match(loop, /^M100 20C/, "it leaves the right edge at mid-height");
  assert.match(loop, / 72 0$/, "it comes back in at the top, inside the right edge");
});
