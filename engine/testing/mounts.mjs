// What an end-to-end test's engine mounts: exactly the features the test names, and the tool families its agents'
// tools need plus those it names. A module's tests must not change when another module's default does, so a
// feature the test does not name is not mounted, and options set for one fail the test at once. It does not start
// anything (harness.mjs) and does not check class ids (covers.mjs).

/** @typedef {import("../definition/types.mjs").Feature} Feature */
/** @typedef {import("../definition/types.mjs").ToolFamily} ToolFamily */

/**
 * Entries named by id or given as objects, resolved against a registry: `"all"` is the whole registry, and nothing
 * named is none.
 * @template {{ id: string }} T
 * @param {"all" | (string | T)[] | undefined} named
 * @param {T[]} registry
 * @param {string} what  `feature` or `tool family`, for error messages
 * @returns {T[]}
 */
function resolve(named, registry, what) {
  if (named === undefined) return [];
  if (named === "all") return [...registry];
  if (!Array.isArray(named)) throw new Error(`A harness spec's ${what === "feature" ? "features" : "families"} must be "all" or a list of ids and objects; it is ${JSON.stringify(named)}.`);
  const resolved = [];
  for (const entry of named) {
    const item = typeof entry === "string" ? registry.find((candidate) => candidate.id === entry) : entry;
    if (!item || typeof item.id !== "string") {
      throw new Error(`The harness spec names the ${what} ${JSON.stringify(entry)}, which is not registered. Registered: ${registry.map((candidate) => candidate.id).join(", ") || "none"}.`);
    }
    if (resolved.some((known) => known.id === item.id)) throw new Error(`The harness spec names the ${what} "${item.id}" twice. Name it once.`);
    resolved.push(item);
  }
  return resolved;
}

/**
 * The features a test's engine mounts: those the spec names, by id of the registry or as feature objects, in the
 * registry's order (as a full engine runs them), then the objects the registry does not hold, in the order named;
 * `"all"` mounts the whole registry; left out, none.
 * @param {"all" | (string | Feature)[] | undefined} named  the spec's `features`
 * @param {Feature[]} registry
 * @returns {Feature[]}
 */
export function mountedFeatures(named, registry) {
  const resolved = resolve(named, registry, "feature");
  const rank = (feature) => {
    const index = registry.findIndex((item) => item.id === feature.id);
    return index === -1 ? registry.length : index;
  };
  return resolved.map((feature, index) => ({ feature, index })).sort((a, b) => rank(a.feature) - rank(b.feature) || a.index - b.index).map((entry) => entry.feature);
}

/**
 * The tool families a test's engine mounts: every family of the registry that lists a tool some agent has, then the
 * families the spec names (by id or as objects) that are not among them; `"all"` mounts the whole registry.
 * @param {"all" | (string | ToolFamily)[] | undefined} named  the spec's `families`
 * @param {{ tools?: string[] }[]} agents  the definition's agents
 * @param {ToolFamily[]} registry
 * @returns {ToolFamily[]}
 */
export function mountedFamilies(named, agents, registry) {
  if (named === "all") return [...registry];
  const given = resolve(named, registry, "tool family");
  const tools = new Set(agents.flatMap((agent) => agent.tools ?? []));
  const needed = registry.filter((family) => family.tools.some((tool) => tools.has(tool.id)) && !given.some((item) => item.id === family.id));
  return [...needed, ...given];
}

/**
 * Fail when the spec sets options, for the harness or one agent, of a feature it does not mount.
 * @param {{ options?: object, agentOptions?: Record<string, object> }} spec
 * @param {{ id: string }[]} features  the mounted features
 * @throws {Error}  naming each such feature and saying to name it
 */
export function checkNamedOptions(spec, features) {
  const mounted = new Set(features.map((feature) => feature.id));
  const set = [...Object.keys(spec.options ?? {}), ...Object.values(spec.agentOptions ?? {}).flatMap((values) => Object.keys(values ?? {}))];
  const unnamed = [...new Set(set.filter((id) => !mounted.has(id)))];
  if (!unnamed.length) return;
  const list = unnamed.map((id) => `"${id}"`).join(", ");
  throw new Error(`The test sets options for ${list}, which it does not mount. An end-to-end test runs exactly the features it names: add ${unnamed.length > 1 ? "them" : "it"} to the spec's features, as in harness(t, { features: [${list}], … }).`);
}
