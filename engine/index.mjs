// The engine's public interface (docs/api.md): `createEngine` starts the gateway and the bridge server once, and
// `engine.open` checks a definition, registers the node at the gateway, compiles it, starts its runtime child, and
// hands back the node (host/node.mjs). Nothing else under engine/ is a public interface.
import { randomBytes } from "node:crypto";
import { mkdir, realpath } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { compile } from "./compile/index.mjs";
import { gatewayRoutes } from "./compile/providers.mjs";
import { checkDefinition } from "./definition/check.mjs";
import { PRESETS, presetValues } from "./definition/presets.mjs";
import { SERVICES } from "./definition/services.mjs";
import { EngineError } from "./errors.mjs";
import { features as registeredFeatures, groupOf } from "./features/index.mjs";
import { pullRequestSettings } from "./features/pull-requests/settings.mjs";
import { startGateway } from "./gateway/index.mjs";
import { startBridgeServer } from "./host/bridge-server.mjs";
import { createEventHub } from "./host/events.mjs";
import { createExchangeLedger } from "./host/exchanges.mjs";
import { readImage } from "./host/images.mjs";
import { createSessionStore } from "./host/sessions.mjs";
import { sessionApi } from "./host/session-api.mjs";
import { wireNode } from "./host/node.mjs";
import { prepareChild } from "./host/process.mjs";
import { onPath } from "./host/programs.mjs";
import { createPullRequests } from "./host/pull-requests.mjs";
import { createScheduler, systemClock } from "./host/schedules.mjs";
import { BUILD_COMMAND, catalogChatModels, DEFAULT_VENDOR, importDsh, isBuilt } from "./runtime/dsh.mjs";
import { families as registeredFamilies } from "./tools/index.mjs";

export { EngineError } from "./errors.mjs";

/**
 * The secrets of one of the definition's MCP servers, as the runtime asks for them when it starts the server: the
 * environment values and headers given to `engine.open` under `mcp:<name>` (api.md, "MCP servers"), strings only.
 * @param {Record<string, unknown>} secrets
 * @param {{ mcpServers?: { name: string }[] }} definition
 * @param {unknown} server  the server's name
 * @returns {{ env: Record<string, string>, headers: Record<string, string> }}
 */
function mcpSecrets(secrets, definition, server) {
  const strings = (value) => Object.fromEntries(Object.entries(value ?? {}).filter(([, item]) => typeof item === "string"));
  if (!(definition.mcpServers ?? []).some((entry) => entry.name === server)) return { env: {}, headers: {} };
  const entry = secrets[`mcp:${server}`];
  return { env: strings(entry?.env), headers: strings(entry?.headers) };
}

/** The form a node id takes: a short name. */
const NODE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** The longest session id `engine.open` takes. The ids the engine makes are 40 characters; a far longer one is no id, and an error message would repeat it whole. */
const SESSION_ID_MAX = 200;

/** Whether a value is environment variables by name: names a shell takes, each with a text. */
const isVariables = (value) => value !== null && typeof value === "object" && !Array.isArray(value) && Object.entries(value).every(([name, text]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && typeof text === "string");

/**
 * Start an engine.
 * @param {object} options
 * @param {string} options.home  the folder the engine keeps its state in
 * @param {string} [options.vendor]  the built DeepSeek Harness; the vendored one by default
 * @param {(level: string, message: string, detail?: unknown) => void} [options.log]
 * @param {import("./definition/types.mjs").Feature[]} [options.features]  the registry by default
 * @param {import("./definition/types.mjs").ToolFamily[]} [options.families]  the registry by default
 * @param {{ now: () => number, setTimeout: Function, clearTimeout: Function }} [options.clock]  times the schedules; the system's by default
 * @returns {Promise<object>}  the engine
 */
export async function createEngine({ home, vendor = DEFAULT_VENDOR, log = () => {}, features = registeredFeatures, families = registeredFamilies, clock = systemClock } = {}) {
  if (typeof home !== "string" || !home) throw new EngineError("INVALID_REQUEST", "createEngine needs `home`: the folder the engine keeps its state in.");
  const vendorRoot = resolve(vendor);
  if (!isBuilt(vendorRoot)) {
    const build = vendorRoot === resolve(DEFAULT_VENDOR) ? `${BUILD_COMMAND} (in the LittleWhale repository)` : "pnpm install && pnpm run build:artifacts (in that folder)";
    throw new EngineError("RUNTIME_UNAVAILABLE", `DeepSeek Harness is not built in ${vendorRoot}. Build it with: ${build}`);
  }
  const root = resolve(home);
  await mkdir(join(root, "nodes"), { recursive: true });
  await mkdir(join(root, "swarm-memory"), { recursive: true });
  const gateway = await startGateway({ log });
  const bridge = await startBridgeServer({ log });
  // The engine's own events (api.md, "Engine events"), and its schedules (host/schedules.mjs), which outlive nodes.
  const engineEvents = createEventHub();
  const { RRule } = await importDsh("util/time/lib/index.js", vendorRoot);
  const scheduler = createScheduler({ file: join(root, "schedules.json"), clock, parseRule: (expression) => RRule.parse(expression), emit: (type, data) => engineEvents.emit(type, data), log });
  // The internal pull requests' records and deliveries (host/pull-requests.mjs), one store for every node, so the
  // pull requests of one repository are made one at a time whichever node makes them.
  const pullRequests = createPullRequests({ log });
  const nodes = new Map();
  let closing = null;
  const catalog = (kind) => catalogChatModels(kind, vendorRoot);

  const check = (definition) => checkDefinition(definition, { features, families });
  // The sessions kept in the engine's home: listing, reading, removing, sweeping, importing (host/session-api.mjs).
  const sessionStore = createSessionStore({ root: join(root, "dsh", "sessions") });
  const sessions = sessionApi({
    store: sessionStore,
    openSessions: () => new Set([...nodes.values()].filter(Boolean).map((node) => node.session)),
    check,
    mounted: (featureId) => features.some((feature) => feature.id === featureId),
    open: (request) => open(request),
    log,
  });

  /**
   * Start a node (api.md, "engine.open").
   * @param {object} request
   * @returns {Promise<object>}
   */
  async function open(request = {}) {
    if (closing) throw new EngineError("INVALID_REQUEST", "The engine is closed.");
    const checked = check(request.definition);
    const problems = [...checked.problems];
    const folder = request.environment?.folder;
    if (typeof folder !== "string" || !folder) problems.push({ path: "environment.folder", message: "environment.folder is required: the folder the node's agents work in." });
    else if (!isAbsolute(folder)) problems.push({ path: "environment.folder", message: `environment.folder must be an absolute path; it is ${JSON.stringify(folder)}.` });
    const variables = request.environment?.variables ?? {};
    if (!isVariables(variables)) problems.push({ path: "environment.variables", message: "environment.variables must be an object of environment variables: names of letters, digits, and \"_\", each with a text." });
    const routes = checked.ok ? gatewayRoutes(checked.definition) : { routes: [], problems: [] };
    for (const message of routes.problems) problems.push({ path: "providers", message });
    if (problems.length) throw new EngineError("DEFINITION_INVALID", `The definition has ${problems.length} problem${problems.length > 1 ? "s" : ""}: ${problems.map((problem) => problem.message).join(" ")}`, { problems });
    const definition = checked.definition;

    const id = request.id ?? `node-${randomBytes(4).toString("hex")}`;
    if (!NODE_ID.test(id)) throw new EngineError("INVALID_REQUEST", `The node id ${JSON.stringify(id)} must be a short name of letters, digits, "-" and "_".`);
    if (nodes.has(id)) throw new EngineError("INVALID_REQUEST", `A node "${id}" is already open in this engine.`);
    if (request.session !== undefined && (typeof request.session !== "string" || !request.session)) throw new EngineError("INVALID_REQUEST", "session must be the id of a session, a string.");
    if (typeof request.session === "string" && request.session.length > SESSION_ID_MAX) throw new EngineError("INVALID_REQUEST", `session must be the id of a session; this one is ${request.session.length} characters long, past ${SESSION_ID_MAX}.`);
    if (request.fork !== undefined && typeof request.fork !== "boolean") throw new EngineError("INVALID_REQUEST", "fork must be true or false.");
    if (request.fork && request.session === undefined) throw new EngineError("INVALID_REQUEST", "fork needs session: the id of the saved session to branch.");
    // Tools the client runs itself are offered as the client-tools feature says (api.md, "Client tools").
    const client = { questions: Boolean(request.client?.questions), approvals: Boolean(request.client?.approvals), shows: [...(request.client?.shows ?? [])], tools: Array.isArray(request.client?.tools) ? structuredClone(request.client.tools) : [] };
    const secrets = { ...request.secrets };

    await mkdir(resolve(folder), { recursive: true });
    // The tools resolve links, so the rules compare paths with the folder's real path.
    const environment = await realpath(resolve(folder));
    const paths = { environment, node: join(root, "nodes", id), swarmMemory: join(root, "swarm-memory") };
    await mkdir(paths.node, { recursive: true });
    // The session-store feature's retention: the folder's sessions idle past it go before the node opens.
    await sessions.retain({ definition, folder: environment, keep: request.session }).catch((error) => log("warn", `The session sweep of ${environment} failed: ${error?.message ?? error}`, error));
    nodes.set(id, null);

    let access;
    let bridgeEntry;
    let detachSchedules = () => {};
    // The gateway's reports of this node's requests, which the runtime asks for by the id it gave each (cost-accounting).
    const exchanges = createExchangeLedger({});
    const release = async () => {
      nodes.delete(id);
      detachSchedules();
      pullRequests.release(id);
      exchanges.close();
      bridgeEntry?.close();
      await access?.close();
    };
    try {
      access = gateway.register({ node: id, routes: routes.routes.map((route) => ({ ...route, apiKey: secrets[route.id], headers: {} })) });
      access.on("request", (summary) => log("debug", `node ${id}: model request ${summary.status} ${summary.route} ${summary.path}`, summary));
      access.on("request", (summary) => exchanges.record(summary));
      const handlers = {};
      bridgeEntry = bridge.register(id, {
        onNotification: (method, params) => handlers.onNotification?.(method, params),
        onRequest: (method, params) => {
          if (!handlers.onRequest) throw Object.assign(new Error(`The host does not answer "${method}" yet.`), { code: "UNKNOWN_METHOD" });
          return handlers.onRequest(method, params);
        },
        onClose: () => handlers.onClose?.(),
      });
      const baseURLs = Object.fromEntries(routes.routes.map((route) => [route.id, access.baseURL(route.id)]));
      const compiled = compile({ definition, features, families, paths, node: id, baseURLs, bridge: { address: bridge.address, token: bridgeEntry.token }, client, variables, binaries: (name) => onPath(name), vendor: vendorRoot, catalog });
      access.setTransforms(compiled.transforms);
      access.setTimeouts(compiled.timeouts ?? {});
      let child;
      try {
        child = await prepareChild({ vendor: vendorRoot, dshHome: join(root, "dsh"), nodeFolder: paths.node, rows: compiled.rows, env: compiled.env, secrets });
      } catch (error) {
        throw new EngineError("RUNTIME_UNAVAILABLE", `The runtime could not be prepared: ${error?.message ?? error}`, { cause: error });
      }
      const hub = createEventHub();
      // What the gateway's transforms note about a request, such as a field it could not send, reaches the client
      // once per text as a notice.
      const noted = new Set();
      access.on("request", (summary) => {
        for (const text of summary.notes ?? []) {
          if (noted.has(text)) continue;
          noted.add(text);
          hub.emit("notice", { level: "warn", text, feature: null });
        }
      });
      const models = Object.fromEntries(definition.agents.map((agent) => [agent.id, agent.models[0]?.modelId ?? null]));
      const node = await wireNode({
        id,
        client: child,
        bridge: bridgeEntry,
        setBridgeHandlers: (next) => Object.assign(handlers, next),
        hub,
        route: { cwd: environment, provider: compiled.lead.provider, model: compiled.lead.model, ...(compiled.lead.effort ? { reasoningEffort: compiled.lead.effort } : {}) },
        capabilities: client,
        notes: compiled.notes,
        session: request.session,
        fork: request.fork === true,
        // A branch the runtime wrote but could not continue is removed from the engine's home.
        discard: async (session) => {
          const entry = (await sessionStore.all()).find((item) => item.header.id === session);
          if (entry) await sessionStore.remove([entry.dir]);
        },
        context: typeof request.context === "string" && request.context.trim() ? request.context : undefined,
        models,
        release,
        hostRequests: {
          schedule: (params) => scheduler.request(id, params),
          usage: (params) => exchanges.take(params),
          "mcp-secrets": (params) => mcpSecrets(secrets, definition, params?.server),
          // The pull-requests family's requests: the repository and the folder come from the definition's options and
          // the node's environment, never from the runtime.
          "pull-requests": (params) => pullRequests.request({ node: id, environment, settings: pullRequestSettings(definition.options["pull-requests"], { home: root, environment }) }, params),
        },
        hostNotifications: { "schedule-done": (params) => scheduler.done(params) },
      });
      detachSchedules = scheduler.attach(id, {
        session: () => node.session,
        deliver: (params) => bridgeEntry.request("command", { name: "scheduling-fire", params }),
        stop: (session) => bridgeEntry.request("stop", { session }),
      });
      // The client holds a node's scheduled deliveries while it takes none, such as while its run is paused.
      node.holdSchedules = (held = true) => scheduler.hold(id, held);
      nodes.set(id, node);
      for (const text of compiled.notes) setImmediate(() => hub.emit("notice", { level: "info", text, feature: null }));
      log("info", `node ${id} opened`, { session: node.session });
      return node;
    } catch (error) {
      await release().catch(() => {});
      throw error;
    }
  }

  return {
    open,
    check,
    sessions: (options) => sessions.list(options),
    session: (id) => sessions.read(id),
    removeSession: (id) => sessions.remove(id),
    sweepSessions: (options) => sessions.sweep(options),
    importSession: (request) => sessions.importTranscript(request),
    image: (id) => readImage(join(root, "dsh"), id),
    options: () => features.map((feature) => ({ id: feature.id, group: groupOf(feature.id), title: feature.title, summary: feature.summary, options: feature.options, behaviors: feature.behaviors ?? [] })),
    presets: () => PRESETS.map((preset) => ({ ...preset, values: presetValues(features, preset.id) })),
    tools: () => families.map((family) => ({ id: family.id, title: family.title, tools: family.tools.map((tool) => ({ id: tool.id, needs: tool.needs ?? {}, ...(tool.when ? { when: tool.when } : {}) })) })),
    services: () => SERVICES.map((service) => ({ ...service })),
    schedules: () => scheduler.list(),
    cancelSchedule: (id) => ({ cancelled: scheduler.cancel(id) }),
    on: (type, listener) => engineEvents.on(type, listener),
    close() {
      closing ??= (async () => {
        scheduler.close();
        await Promise.all([...nodes.values()].filter(Boolean).map((node) => node.close()));
        await bridge.close();
        await gateway.close();
      })();
      return closing;
    },
  };
}
