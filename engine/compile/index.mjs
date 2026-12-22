// Compile: a checked definition, with the node's paths, the gateway's URL for each provider, the bridge's address,
// and what the client can do, becomes what a node starts with: the Cordis patch rows over DeepSeek Harness's `sdk`
// profile, the child's environment variables, the lead's route, the presets, notes for the user, and the gateway
// transforms. It merges what each feature and tool family returns and knows none of them by name. It is pure: the
// same input gives the same output, and it touches no file. Starting anything is the host's job (host/).
import { toolDeclarations } from "../definition/arguments.mjs";
import { leadOf } from "../definition/check.mjs";
import { requestFieldsTransform } from "../gateway/request-fields.mjs";
import { platformRows, presetId, presetRow, runtimeRows } from "./baseline.mjs";
import { GATEWAY_KEY, GATEWAY_KEY_ENV, runtimeRoutes, serviceRoutes } from "./providers.mjs";

/** @typedef {import("../definition/types.mjs").Definition} Definition */
/** @typedef {import("../definition/types.mjs").Agent} Agent */
/** @typedef {import("../definition/types.mjs").Feature} Feature */
/** @typedef {import("../definition/types.mjs").ToolFamily} ToolFamily */

/** The kinds of show event a client may draw (`client.shows`), as a note names them. */
const SHOWN_KINDS = { chart: "charts", html: "HTML pages", file: "files" };

/**
 * What a node lacks that a tool may need, as the sentence a note gives after "it needs …".
 * Sent to the client as a note when the node opens.
 */
const NEED_TEXT = {
  client: (what) => `a client that answers ${what}, and this node's client does not`,
  shows: (kind) => `a client that shows ${SHOWN_KINDS[kind] ?? kind} (client.shows "${kind}"), and this node's client does not`,
  platform: (what, platform) => `the ${what} platform, and this node runs on ${platform}`,
  binary: (names) => `${names.length > 1 ? `one of the programs ${names.join(", ")}` : `the program ${names[0]}`}, and this machine has none on its PATH`,
  service: (id) => `the ${id} service, and the harness's definition names no model for it (services.${id})`,
};

/**
 * Why a node cannot run a tool, or null when it can.
 * @param {{ needs?: object }} tool
 * @param {{ client: Record<string, unknown>, platform: string, binaries?: (name: string) => boolean, services?: Record<string, unknown> }} node  `binaries` says
 *   whether a program is on the PATH; a node without it has every program. `services`: the definition's services
 * @returns {string | null}  what is missing, as NEED_TEXT words it
 */
export function missingNeed(tool, { client, platform, binaries = () => true, services = {} }) {
  const needs = tool.needs ?? {};
  if (needs.service && !services?.[needs.service]) return NEED_TEXT.service(needs.service);
  if (needs.client && !client?.[needs.client]) return NEED_TEXT.client(needs.client);
  if (needs.shows && !(client?.shows ?? []).includes(needs.shows)) return NEED_TEXT.shows(needs.shows);
  if (needs.platform) {
    const fits = needs.platform === "posix" ? platform !== "win32" : platform === needs.platform;
    if (!fits) return NEED_TEXT.platform(needs.platform, platform);
  }
  if (needs.binary) {
    // A list names programs any one of which will do, such as the language servers of several languages.
    const names = [needs.binary].flat();
    if (!names.some((name) => binaries(name))) return NEED_TEXT.binary(names);
  }
  return null;
}

/**
 * The longest time-out a runtime route takes, in milliseconds (Node's largest timer). Routes get it when a feature
 * sets the gateway's time-outs, so the adapter's own timers never end an answer the gateway still allows.
 */
export const ROUTE_TIMEOUT_MAX_MS = 2_147_483_647;

/** Whether two JSON values are equal. */
function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * A set of rows keyed by id that refuses a second row with the same id from another contribution.
 * @param {string} where  for error messages: "the root" or "the preset of <agent>"
 */
function rowSet(where) {
  const rows = new Map();
  return {
    /**
     * @param {object[]} list
     * @param {string} owner  who contributed them, such as `feature environment`
     */
    add(list, owner) {
      for (const row of list ?? []) {
        if (typeof row?.id !== "string" || !row.id) throw new Error(`${owner} returned a row without an id for ${where}; give every row an id.`);
        const known = rows.get(row.id);
        if (known) {
          // The same family gives the same root row for each agent it serves, and features and families may give
          // the same row of a service they share (the knowledge index); a row given identically is mounted once.
          if (same(known.row, row)) continue;
          throw new Error(`${known.owner} and ${owner} both set the row "${row.id}" in ${where}. Give one of them another id.`);
        }
        rows.set(row.id, { row, owner });
      }
    },
    has: (id) => rows.has(id),
    list: () => [...rows.values()].map((entry) => entry.row),
  };
}

/** An option's values for one agent: the definition's, with the agent's own over them. */
function optionsFor(definition, featureId, agent) {
  return { ...definition.options[featureId], ...definition.agentOptions?.[agent.id]?.[featureId] };
}

/**
 * What each agent's tools declare about their arguments (definition/arguments.mjs), by agent id: the families' tools
 * it has, and the tools features register for it and declare with `declareTools`, such as an alias declared as the
 * tool it runs. Every feature reads them before any compiles, so a feature's tool is judged as a library tool is,
 * whatever the order of the features.
 * @param {Definition} definition
 * @param {Feature[]} features
 * @param {ToolFamily[]} families
 * @returns {Map<string, Record<string, import("../definition/arguments.mjs").Declaration>>}
 */
export function agentDeclarations(definition, features, families) {
  const library = toolDeclarations(families);
  const table = new Map();
  for (const agent of definition.agents) {
    const own = {};
    const owners = {};
    for (const id of agent.tools) {
      if (!library[id]) continue;
      own[id] = library[id];
      owners[id] = `the tool family "${families.find((family) => family.tools.some((tool) => tool.id === id)).id}"`;
    }
    for (const feature of features) {
      if (typeof feature.declareTools !== "function") continue;
      const declared = feature.declareTools({ definition, optionsFor: (one) => optionsFor(definition, feature.id, one), families, agent }) ?? {};
      for (const [id, declaration] of Object.entries(declared)) {
        if (Object.hasOwn(own, id)) throw new Error(`The feature "${feature.id}" declares the tool ${id} for agent "${agent.id}", which ${owners[id]} declares. Give the feature's tool another id.`);
        own[id] = declaration;
        owners[id] = `the feature "${feature.id}"`;
      }
    }
    table.set(agent.id, own);
  }
  return table;
}

/**
 * Compile a checked definition.
 * @param {object} input
 * @param {Definition} input.definition  completed by checkDefinition
 * @param {Feature[]} input.features
 * @param {ToolFamily[]} input.families
 * @param {{ environment: string, node: string, swarmMemory: string }} input.paths
 * @param {string} input.node  the node's id
 * @param {Record<string, string>} input.baseURLs  the gateway's URL for each provider id
 * @param {{ address: string, token: string }} input.bridge
 * @param {{ questions?: boolean, approvals?: boolean, shows?: string[] }} [input.client]
 * @param {Record<string, string>} [input.variables]  what every process the node's tools start gets in its environment
 * @param {string} [input.platform]  `process.platform` by default
 * @param {(name: string) => boolean} [input.binaries]  whether a program is on the PATH; every program by default
 * @param {string} [input.vendor]  the DeepSeek Harness folder the runtime loads; left out of the environment when absent
 * @param {(kind: string) => Map<string, string> | null} [input.catalog]  the installed model catalog
 * @returns {{ rows: object[], env: Record<string, string>, lead: { agentId: string, preset: string, provider: string, model: string, effort: string | null },
 *   presets: Record<string, { agentId: string, name: string }>, notes: string[], transforms: object[],
 *   timeouts: { firstByteTimeoutMs: number | null, idleTimeoutMs: number | null } | null }}
 */
export function compile({ definition, features, families, paths, node, baseURLs, bridge, client = {}, variables = {}, platform = process.platform, binaries = () => true, vendor, catalog = () => null }) {
  const notes = [];
  // The request-fields transform comes first, so features' own transforms see the body with the fields applied.
  const transforms = [requestFieldsTransform];
  /** The gateway's time-outs, once a feature sets them, and the feature that did. */
  let timeouts = null;
  const routes = runtimeRoutes(definition, { baseURLs, catalog });

  const lead = leadOf(definition);
  if (!lead) throw new Error("The definition has no lead agent: no agent that starts on launch has a model. Check it with checkDefinition first.");
  const leadModel = lead.models[0];
  const leadRoute = routes.names[leadModel.providerId];
  if (!leadRoute) throw new Error(`The lead's provider "${leadModel.providerId}" has no gateway URL. Register it at the gateway before compiling.`);

  // Features: root rows, per-agent preset rows, gateway transforms, notes.
  const root = rowSet("the root");
  // Changes to the configuration of platform rows (rows of the `sdk` profile that stay on), such as the subagent
  // service's limits: `{ id, config }`, applied after the platform baseline.
  const patch = rowSet("the platform rows");
  const perAgent = new Map(definition.agents.map((agent) => [agent.id, { rows: rowSet(`the preset of agent "${agent.id}"`), surface: {}, executor: {}, executorOwners: {}, featureTools: [] }]));
  const declared = agentDeclarations(definition, features, families);
  for (const feature of features) {
    const out = feature.compile({
      definition,
      options: { ...definition.options[feature.id] },
      optionsFor: (agent) => optionsFor(definition, feature.id, agent),
      paths,
      variables: { ...variables },
      client,
      platform,
      routes: { ...routes.names },
      baseURLs: { ...baseURLs },
      // The tool families' declarations, so a feature reads what a tool's arguments are (definition/arguments.mjs).
      families,
      // What each agent's tools declare, its feature-registered tools' included, by name (agentDeclarations).
      declarations: (agent) => structuredClone(declared.get(agent.id) ?? {}),
    }) ?? {};
    const owner = `The feature "${feature.id}"`;
    if (out.timeouts) {
      if (timeouts) throw new Error(`${timeouts.owner} and ${owner} both set the gateway's time-outs. Let one feature own them.`);
      timeouts = { owner, firstByteTimeoutMs: out.timeouts.firstByteTimeoutMs ?? null, idleTimeoutMs: out.timeouts.idleTimeoutMs ?? null };
    }
    root.add(out.root, owner);
    patch.add(out.patch, owner);
    for (const agent of definition.agents) {
      const own = perAgent.get(agent.id);
      const rows = typeof out.preset === "function" ? out.preset(agent) : out.preset;
      own.rows.add(rows, owner);
      // Settings of the agent's tool executor (runtime/tool-surface.mjs), such as how many calls run at once.
      const settings = (typeof out.executor === "function" ? out.executor(agent) : out.executor) ?? {};
      for (const [key, value] of Object.entries(settings)) {
        if (key === "tools") throw new Error(`${owner} set the tool executor's "tools" for agent "${agent.id}"; the tool families own the surface.`);
        if (Object.hasOwn(own.executor, key)) throw new Error(`${own.executorOwners[key]} and ${owner} both set the tool executor's "${key}" for agent "${agent.id}". Let one feature own it.`);
        own.executor[key] = value;
        own.executorOwners[key] = owner;
      }
      // Tools a feature registers itself (not library tools), offered to this agent after the families' tools.
      const added = (typeof out.tools === "function" ? out.tools(agent) : out.tools) ?? {};
      for (const [id, entry] of Object.entries(added)) own.featureTools.push({ id, from: entry.from, owner });
    }
    transforms.push(...(out.gateway ?? []));
    notes.push(...(out.notes ?? []));
  }

  // Families: for each agent, the tools of the family it has and the node can run.
  for (const agent of definition.agents) {
    const own = perAgent.get(agent.id);
    for (const family of families) {
      const tools = [];
      for (const tool of family.tools) {
        if (!agent.tools.includes(tool.id)) continue;
        const missing = missingNeed(tool, { client, platform, binaries, services: definition.services });
        if (missing) notes.push(`The tool ${tool.id} is not offered to ${agent.name}: it needs ${missing}.`);
        else tools.push(tool.id);
      }
      if (!tools.length) continue;
      const out = family.compile({ definition, agent, tools, options: definition.options, paths, client, platform, binaries, vendor, routes: { ...routes.names } }) ?? {};
      const owner = `The tool family "${family.id}"`;
      root.add(out.root, owner);
      own.rows.add(out.preset, owner);
      for (const [id, entry] of Object.entries(out.surface ?? {})) {
        if (!tools.includes(id)) throw new Error(`${owner} put ${id} on the tool surface of agent "${agent.id}", which was not asked for. Return only the tools it was given.`);
        own.surface[id] = { from: entry.from };
      }
      notes.push(...(out.notes ?? []));
    }
    for (const { id, from, owner } of own.featureTools) {
      if (Object.hasOwn(own.surface, id)) {
        const family = families.find((item) => item.tools.some((tool) => tool.id === id));
        throw new Error(`${owner} added the tool ${id} to agent "${agent.id}", which the tool family "${family?.id ?? "unknown"}" offers. Give the feature's tool another id.`);
      }
      own.surface[id] = { from };
    }
  }

  const presets = {};
  const presetRows = definition.agents.map((agent) => {
    presets[presetId(agent.id)] = { agentId: agent.id, name: agent.name };
    const own = perAgent.get(agent.id);
    return presetRow(agent, { surface: own.surface, executor: own.executor, rows: own.rows.list() });
  });
  const contributed = root.list();
  const engine = runtimeRows({
    paths,
    lead: presetId(lead.id),
    presets,
    expected: { rows: [], presets: Object.keys(presets) },
    services: serviceRoutes(definition, baseURLs),
  });
  const inserted = [...engine.before, ...presetRows, ...engine.after, ...contributed];
  for (const row of [...engine.before, ...engine.after]) {
    if (root.has(row.id)) throw new Error(`The engine's runtime and a contribution both set the row "${row.id}". Give the contribution another id.`);
  }
  // The health report expects every row the engine inserts at the root, its own included.
  engine.before[1].config.rows = inserted.map((row) => row.id);

  if (timeouts) {
    for (const route of Object.values(routes.routes)) Object.assign(route, { timeoutMs: ROUTE_TIMEOUT_MAX_MS, streamIdleTimeoutMs: ROUTE_TIMEOUT_MAX_MS });
  }
  const rows = [...platformRows({ routes: routes.routes, environment: paths.environment }), ...patch.list(), { insert: inserted }];
  const env = {
    DSH_PERMISSION_MODE: "workspace-write",
    DSH_MAX_TOKENS_AS_SUCCESS: "false",
    [GATEWAY_KEY_ENV]: GATEWAY_KEY,
    LITTLEWHALE_BRIDGE: bridge.address,
    LITTLEWHALE_BRIDGE_TOKEN: bridge.token,
    LITTLEWHALE_NODE: node,
    ...(vendor ? { LITTLEWHALE_DSH: vendor } : {}),
  };
  return {
    rows,
    env,
    lead: { agentId: lead.id, preset: presetId(lead.id), provider: leadRoute, model: leadModel.modelId, effort: leadModel.effort === "none" ? "off" : (leadModel.effort ?? null) },
    presets,
    notes,
    transforms,
    timeouts: timeouts ? { firstByteTimeoutMs: timeouts.firstByteTimeoutMs, idleTimeoutMs: timeouts.idleTimeoutMs } : null,
  };
}
