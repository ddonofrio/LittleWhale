// A workflow's definition, shared by the server and the browser. A workflow is a canvas of nodes joined by
// arrows: each node is a configured swarm (swarm.js) or the user, and a swarm may appear several times. Every
// node has a label of its own, unique in the workflow: a node added with a label already taken gets " (1)",
// " (2)", and so on. See web/README.md, "Workflows".

export const LIMITS = { name: 80, label: 80, nodes: 64, edges: 256, coordinate: 20000 };
export const NODE_KINDS = ["swarm", "user"];
export const USER_LABEL = "User";

const UUID = /^[a-f0-9-]{36}$/;
const NODE_ID = /^[a-z0-9-]{1,40}$/;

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
  return { name: "", nodes: [], edges: [] };
}

/**
 * Check a workflow and complete its fields, or return null when it is malformed. With `known.swarmIds`, nodes of
 * swarms that no longer exist are left out, with their arrows. Labels repeated by hand get a number, so every
 * label stays unique; arrows to a missing node, from a node to itself, or repeated are left out.
 */
export function normalizeWorkflow(value, known = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { name = "", nodes = [], edges = [] } = value;
  if (typeof name !== "string" || name.length > LIMITS.name) return null;
  if (!Array.isArray(nodes) || nodes.length > LIMITS.nodes) return null;
  if (!Array.isArray(edges) || edges.length > LIMITS.edges) return null;

  const kept = [];
  const ids = new Set();
  for (const node of nodes) {
    if (!node || typeof node !== "object" || Array.isArray(node)) return null;
    const { id, kind, swarmId = null, label = "", x = 0, y = 0 } = node;
    if (typeof id !== "string" || !NODE_ID.test(id) || ids.has(id)) return null;
    if (!NODE_KINDS.includes(kind)) return null;
    if (kind === "swarm" && (typeof swarmId !== "string" || !UUID.test(swarmId))) return null;
    if (typeof label !== "string" || label.length > LIMITS.label) return null;
    if (![x, y].every((n) => Number.isFinite(n) && Math.abs(n) <= LIMITS.coordinate)) return null;
    ids.add(id);
    if (kind === "swarm" && known.swarmIds && !known.swarmIds.has(swarmId)) continue;
    kept.push({ id, kind, ...(kind === "swarm" ? { swarmId } : {}), label: label.trim(), x: Math.round(x), y: Math.round(y) });
  }
  const labels = [];
  for (const node of kept) {
    node.label = uniqueLabel(node.label || (node.kind === "user" ? USER_LABEL : "Swarm"), labels);
    labels.push(node.label);
  }

  const present = new Set(kept.map((node) => node.id));
  const links = [];
  const seen = new Set();
  for (const edge of edges) {
    if (!edge || typeof edge !== "object" || Array.isArray(edge)) return null;
    const { from, to } = edge;
    if (typeof from !== "string" || typeof to !== "string" || !ids.has(from) || !ids.has(to)) return null;
    const key = `${from}>${to}`;
    if (from === to || seen.has(key) || !present.has(from) || !present.has(to)) continue;
    seen.add(key);
    links.push({ from, to });
  }

  return { name: name.trim() || "New Workflow", nodes: kept, edges: links };
}
