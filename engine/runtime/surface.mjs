// The tool surface of one agent preset, as pure functions: the model sees exactly the tools its agent was given,
// each under its library id, and a call by a library id runs the tool its family registered under another name.
// Tools that are not in the library and appear while the node runs (an MCP server's) join the surface by the prefix
// of their registered name (`withDynamic`); one that a visible tool defers (`DEFERS`) joins only once a copy marked
// `LOADED` is registered for the agent. runtime/tool-surface.mjs wires these into DeepSeek Harness's tool executor.

/**
 * A surface: library id → the name the tool is registered under.
 * @typedef {Record<string, { from: string }>} Surface
 */

/**
 * Tools registered while the node runs that join the surface: each registered tool whose name starts with `prefix`
 * is offered under its own name, its description led by `label` when one is given.
 * @typedef {{ prefix: string, label?: string }[]} Dynamic
 */

/**
 * Set on a tool definition that stands for others: the name prefixes whose tools it defers. While it is visible, a
 * dynamic tool under one of them is offered only as a copy marked `LOADED`.
 */
export const DEFERS = Symbol.for("littlewhale.surface.defers");

/** Set on the copy of a deferred tool registered for one agent once it loaded the tool. */
export const LOADED = Symbol.for("littlewhale.surface.loaded");

/**
 * The surface with the dynamic tools an agent sees now added, by registered name, after the listed tools. A name the
 * surface already lists keeps its entry. A tool under a prefix some visible surface tool defers is added only when it
 * is a loaded copy.
 * @template {{ name: string }} T
 * @param {Surface} surface
 * @param {Dynamic | undefined} dynamic
 * @param {readonly T[]} registered  the tools visible in the agent's scope
 * @returns {Record<string, { from: string, label?: string }>}
 */
export function withDynamic(surface, dynamic, registered) {
  if (!dynamic?.length) return surface;
  const byName = new Map(registered.map((tool) => [tool.name, tool]));
  const deferred = [];
  for (const { from } of Object.values(surface)) deferred.push(...(byName.get(from)?.[DEFERS] ?? []));
  const added = {};
  for (const tool of [...registered].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    if (Object.hasOwn(surface, tool.name)) continue;
    const entry = dynamic.find(({ prefix }) => tool.name.startsWith(prefix));
    if (!entry) continue;
    if (deferred.some((prefix) => tool.name.startsWith(prefix)) && !tool[LOADED]) continue;
    added[tool.name] = { from: tool.name, ...(entry.label ? { label: entry.label } : {}) };
  }
  return { ...surface, ...added };
}

/**
 * The registered tools the model is offered, each renamed to its library id, in the surface's order. A tool the
 * surface lists but nothing registered is left out.
 * @template {{ name: string }} T
 * @param {Surface} surface
 * @param {readonly T[]} registered  the tools visible in the agent's scope
 * @returns {{ id: string, tool: T }[]}
 */
export function offered(surface, registered) {
  const byName = new Map(registered.map((tool) => [tool.name, tool]));
  const list = [];
  for (const [id, { from }] of Object.entries(surface)) {
    const tool = byName.get(from);
    if (tool) list.push({ id, tool });
  }
  return list;
}

/**
 * The registered name a model's call runs, or undefined for a call to a tool the surface does not list, which the
 * pipeline answers with its unknown-tool error.
 * @param {Surface} surface
 * @param {string} called  the name the model called
 * @returns {string | undefined}
 */
export function registeredName(surface, called) {
  return Object.hasOwn(surface, called) ? surface[called].from : undefined;
}

/**
 * The registered definitions the surface offers, each under its library id: a definition whose registered name is
 * its library id is itself; another is a view of it whose `name` is the library id, so its schema, its execution,
 * and its policy hooks all see the name the model uses. Programs (tools/code/executor.mjs) bind these.
 * @template {{ name: string }} T
 * @param {Surface} surface
 * @param {readonly T[]} registered  the tools visible in the agent's scope
 * @returns {T[]}
 */
export function boundDefinitions(surface, registered) {
  return offered(surface, registered).map(({ id, tool }) =>
    tool.name === id ? tool : Object.create(tool, { name: { value: id, enumerable: true }, [ORIGIN]: { value: tool } }),
  );
}

/** Where a renamed view keeps the definition it shows. */
const ORIGIN = Symbol("littlewhale.surface.origin");

/** The registered definition behind a bound definition. */
const originOf = (tool) => (Object.hasOwn(tool, ORIGIN) ? tool[ORIGIN] : tool);

/**
 * Whether two lists of bound definitions name the same tools, built from the same registered definitions, in
 * the same order: then a program tool built over one serves the other.
 * @param {readonly { name: string }[]} a
 * @param {readonly { name: string }[]} b
 * @returns {boolean}
 */
export function sameDefinitions(a, b) {
  return a.length === b.length && a.every((tool, index) => tool.name === b[index].name && originOf(tool) === originOf(b[index]));
}

/**
 * An executor's schemas as DeepSeek Harness's prompt registry declares them to a model (system-prompt/src/index.ts
 * `assemble`): the same fields in the same order, detached, sorted by name. A list made here and one made there of the
 * same tools are equal, so the session's log records no change between them.
 * @param {readonly { name: string, description: string, parameters: object, deferLoading?: boolean }[]} schemas
 * @returns {{ name: string, description: string, parameters: object, deferLoading?: true }[]}
 */
export function declarationsOf(schemas) {
  return schemas
    .map(({ name, description, parameters, deferLoading }) => ({ name, description, parameters: structuredClone(parameters), ...(deferLoading === true ? { deferLoading } : {}) }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * A tool batch with the agent's own limit on calls running at once. The agent loop passes the root's limit with
 * every batch, and DeepSeek Harness's scheduler prefers it to the executor's, so the agent's limit replaces it.
 * @template {{ maxParallelToolCalls?: number }} T
 * @param {T} input
 * @param {number | undefined} limit  the agent's limit; undefined keeps the loop's
 * @returns {T}
 */
export function withParallelLimit(input, limit) {
  return limit === undefined ? input : { ...input, maxParallelToolCalls: limit };
}
