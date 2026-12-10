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
