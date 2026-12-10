// The tool families the engine can run. A family is a set of tools that share an implementation: a folder here
// with a `family.mjs` that declares it (see docs/contributing.md, "Adding a tool family"). A tool of the library
// that no family lists cannot be given to an agent.

/** @type {import("../definition/types.mjs").ToolFamily[]} */
export const families = [];
