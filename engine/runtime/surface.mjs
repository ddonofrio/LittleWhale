// The tool surface of one agent preset, as pure functions: the model sees exactly the tools its agent was given,
// each under its library id, and a call by a library id runs the tool its family registered under another name.
// runtime/tool-surface.mjs wires these into DeepSeek Harness's tool executor.

/**
 * A surface: library id → the name the tool is registered under.
 * @typedef {Record<string, { from: string }>} Surface
 */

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
