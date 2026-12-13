// A workflow's definition, shared by the server and the browser. A workflow is a canvas of nodes joined by
// arrows: each node is a configured harness (harness.js) or the user, and a harness may appear several times.
// The arrows say where each node's output goes. One node, a harness or the user, is the start: where the workflow
// begins. An arrow carries the node's answers; an arrow `on: "plan"` carries instead the plan its harness hands over
// when the user approves it for a new session (the engine's plan-mode feature), as Kilo Code's Plan agent hands its
// plan to Code. An arrow that carries answers to a harness may say `fresh: true`: the harness starts a new conversation
// with each message it carries. A harness may have an arrow to itself, which carries its answers back to it: a loop.
// Every node has a label of its own, unique in the workflow: a node added with a label already taken gets " (1)",
// " (2)", and so on. See web/README.md, "Workflows".

export const LIMITS = { name: 80, label: 80, nodes: 64, edges: 256, coordinate: 20000 };
export const NODE_KINDS = ["harness", "user"];
/** What an arrow carries: the node's answers, or the plan its harness hands over once approved. */
export const EDGE_KINDS = ["answer", "plan"];
export const USER_LABEL = "User";

const UUID = /^[a-f0-9-]{36}$/;
const NODE_ID = /^[a-z0-9-]{1,40}$/;
// The first draft of workflows placed swarms; such nodes are left out when an old workflow is read.
const RETIRED_KINDS = ["swarm"];

/**
 * The label a new node takes: `base` itself while no other node has it, otherwise `base (n)` with the smallest n
 * from 1 that is free. `labels` are the labels already taken.
 */
export function uniqueLabel(base, labels) {
  const taken = new Set([...labels].map((label) => label.toLowerCase()));
  const name = base.trim().slice(0, LIMITS.label) || USER_LABEL;
  if (!taken.has(name.toLowerCase())) return name;
  for (let n = 1; ; n++) {
    const suffix = ` (${n})`;
    const label = `${name.slice(0, LIMITS.label - suffix.length)}${suffix}`;
    if (!taken.has(label.toLowerCase())) return label;
  }
}

/** A new, empty workflow. */
export function newWorkflow() {
  return { name: "", startId: null, nodes: [], edges: [] };
}

/**
 * Check a workflow and complete its fields, or return null when it is malformed. With `known.harnessIds`, nodes
 * of harnesses that no longer exist are left out, with their arrows. Labels repeated by hand get a number, so
 * every label stays unique; arrows to a missing node or repeated are left out, and so are arrows from a node to
 * itself unless the node is a harness and the arrow carries its answers. An arrow carries answers unless it says
 * `on: "plan"`; two nodes may have one arrow of each kind. `fresh: true` is kept on an arrow that carries answers to
 * a harness, and is not part of the arrow's identity. A workflow with nodes always has a start: when `startId` names
 * no node, the first node is the start.
 */
export function normalizeWorkflow(value, known = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { name = "", startId = null, nodes = [], edges = [] } = value;
  if (typeof name !== "string" || name.length > LIMITS.name) return null;
  if (startId !== null && typeof startId !== "string") return null;
  if (!Array.isArray(nodes) || nodes.length > LIMITS.nodes) return null;
  if (!Array.isArray(edges) || edges.length > LIMITS.edges) return null;

  const kept = [];
  const ids = new Set();
  for (const node of nodes) {
    if (!node || typeof node !== "object" || Array.isArray(node)) return null;
    const { id, kind, harnessId = null, label = "", x = 0, y = 0 } = node;
    if (typeof id !== "string" || !NODE_ID.test(id) || ids.has(id)) return null;
    ids.add(id);
    if (RETIRED_KINDS.includes(kind)) continue;
    if (!NODE_KINDS.includes(kind)) return null;
    if (kind === "harness" && (typeof harnessId !== "string" || !UUID.test(harnessId))) return null;
    if (typeof label !== "string" || label.length > LIMITS.label) return null;
    if (![x, y].every((n) => Number.isFinite(n) && Math.abs(n) <= LIMITS.coordinate)) return null;
    if (kind === "harness" && known.harnessIds && !known.harnessIds.has(harnessId)) continue;
    kept.push({ id, kind, ...(kind === "harness" ? { harnessId } : {}), label: label.trim(), x: Math.round(x), y: Math.round(y) });
  }
  const labels = [];
  for (const node of kept) {
    node.label = uniqueLabel(node.label || (node.kind === "user" ? USER_LABEL : "Harness"), labels);
    labels.push(node.label);
  }

  const kinds = new Map(kept.map((node) => [node.id, node.kind]));
  const links = [];
  const seen = new Set();
  for (const edge of edges) {
    if (!edge || typeof edge !== "object" || Array.isArray(edge)) return null;
    const { from, to, on = "answer", fresh = false } = edge;
    if (typeof from !== "string" || typeof to !== "string" || !ids.has(from) || !ids.has(to)) return null;
    if (!EDGE_KINDS.includes(on)) return null;
    const key = `${from}>${to}>${on}`;
    if (seen.has(key) || !kinds.has(from) || !kinds.has(to)) continue;
    if (from === to && !isLoop({ from, to, on }, kinds)) continue;
    seen.add(key);
    const freshKept = fresh === true && on === "answer" && kinds.get(to) === "harness";
    links.push({ from, to, ...(on === "plan" ? { on } : {}), ...(freshKept ? { fresh: true } : {}) });
  }

  const start = kinds.has(startId) ? startId : (kept[0]?.id ?? null);
  return { name: name.trim() || "New Workflow", startId: start, nodes: kept, edges: links };
}

/**
 * Whether an arrow is a loop a workflow keeps: from a harness to itself, carrying its answers. `kinds` maps node ids
 * to their kinds.
 */
export function isLoop(edge, kinds) {
  return edge.from === edge.to && edge.on !== "plan" && kinds.get(edge.from) === "harness";
}
