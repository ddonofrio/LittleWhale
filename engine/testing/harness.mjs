// `harness(t, spec)`: an end-to-end test's node, in a few lines. It builds a definition from a short spec
// (`buildDefinition`, a pure function), starts the scripted model and an engine in temporary folders, places files
// in the environment, opens a node, and records what a test asserts on: answers, events, the requests each agent's
// model received, tool results, the environment's files, and interactions. Everything is closed and removed when
// the test ends. `liveHarness` does the same against a live model.
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { createEngine } from "../index.mjs";
import { features as registeredFeatures } from "../features/index.mjs";
import { families as registeredFamilies } from "../tools/index.mjs";
import { LIVE_MODELS } from "./live.mjs";
import { checkNamedOptions, mountedFamilies, mountedFeatures } from "./mounts.mjs";
import { startScriptedModel } from "./scripted-model/index.mjs";

/** The provider id and key of the scripted model in every harness definition. */
export const SCRIPTED = { provider: "scripted", key: "sk-littlewhale-scripted-test-key" };

/** The context window and output limit each scripted agent model declares. */
export const SCRIPTED_LIMITS = { contextWindow: 32000, maxOutput: 4096 };

/**
 * A definition from a harness spec. Agents default to one, `lead`; each later agent without an id is `agent-<n>`.
 * Each agent runs the model named by its id on `provider`, unless it gives `models`; `input` sets that model's inputs. The swarm holds every agent,
 * the first starting on launch, with the spec's `swarm` fields over it.
 * @param {{ agents?: object[], swarm?: object, options?: object, agentOptions?: object, preset?: string, name?: string, services?: Record<string, object> }} spec
 * @param {{ id: string, kind: string, api: string, baseURL: string }} provider
 * @param {(agent: { id: string }) => object} [modelFor]  the model entry of an agent; the scripted one by default
 * @returns {object}
 */
export function buildDefinition(spec, provider, modelFor = (agent) => ({ providerId: provider.id, modelId: agent.id, ...SCRIPTED_LIMITS })) {
  const given = spec.agents?.length ? spec.agents : [{}];
  const agents = given.map((agent, index) => {
    const id = agent.id ?? (index === 0 ? "lead" : `agent-${index + 1}`);
    const { models, input, ...rest } = agent;
    return { name: id[0].toUpperCase() + id.slice(1), prompt: `You are ${id}.`, tools: [], ...rest, id, models: models ?? [{ ...modelFor({ id }), ...(input ? { input } : {}) }] };
  });
  const swarm = { id: "main", name: "Main", agents: agents.map((agent, index) => ({ agentId: agent.id, startOnLaunch: index === 0 })), ...spec.swarm };
  return {
    version: 1,
    name: spec.name ?? "Test harness",
    ...(spec.preset ? { preset: spec.preset } : {}),
    providers: [provider],
    agents,
    swarms: spec.swarms ?? [swarm],
    ...(spec.options ? { options: spec.options } : {}),
    ...(spec.agentOptions ? { agentOptions: spec.agentOptions } : {}),
    ...(spec.mcpServers ? { mcpServers: spec.mcpServers } : {}),
    ...(spec.services ? { services: servicesOf(spec.services, provider) } : {}),
  };
}

/**
 * A definition's services from a harness spec's: each on the harness's provider unless it names another, with the
 * model `<service id>` unless it names one, so a test declares a service in a word: `services: { embeddings: {} }`.
 * @param {Record<string, object>} services
 * @param {{ id: string }} provider
 * @returns {Record<string, object>}
 */
export function servicesOf(services, provider) {
  return Object.fromEntries(Object.entries(services).map(([id, service]) => [id, { providerId: provider.id, modelId: id, ...service }]));
}

/**
 * The scripts of the scripted model, by model id: `script` is the first agent's, or an object of scripts by agent id.
 * @param {object} spec
 * @param {string[]} agentIds
 * @returns {Record<string, { contextWindow: number, maxOutput: number, script: unknown[] }>}
 */
export function scriptedModels(spec, agentIds) {
  const scripts = Array.isArray(spec.script) ? { [agentIds[0]]: spec.script } : { ...spec.script };
  return Object.fromEntries(agentIds.map((id) => [id, { ...SCRIPTED_LIMITS, script: scripts[id] ?? [] }]));
}

/** Every file under a folder, by path relative to it, with its text. */
async function readTree(folder) {
  const files = {};
  const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath ?? entry.path, entry.name);
    files[relative(folder, path).split("\\").join("/")] = await readFile(path, "utf8");
  }
  return files;
}

/**
 * The text of a tool result, as DeepSeek Harness records it in a `tool/result` event.
 * @param {any} data  the event's data
 * @returns {string}
 */
export function toolResultText(data) {
  const content = data?.message?.content ?? [];
  if (typeof content === "string") return content;
  return content.map((part) => (part?.type === "text" ? part.text : "")).join("");
}

/**
 * What a test's engine mounts (mounts.mjs): exactly the features the spec names, and the tool families its agents'
 * tools need plus those it names. Throws at once when the spec sets options for a feature it does not name.
 * @param {object} spec
 * @param {{ agents: object[] }} definition
 * @returns {{ features: object[], families: object[] }}
 */
export function mountsOf(spec, definition) {
  const features = mountedFeatures(spec.features, registeredFeatures);
  checkNamedOptions(spec, features);
  return { features, families: mountedFamilies(spec.families, definition.agents, registeredFamilies) };
}

/**
 * Open a node on an engine in temporary folders and record what a test asserts on.
 * @param {import("node:test").TestContext} t
 * @param {object} spec
 * @param {{ definition: object, secrets: Record<string, string>, mounts: { features: object[], families: object[] }, model?: object }} setup
 */
async function openHarness(t, spec, { definition, secrets, mounts, model }) {
  // The real path, which is what the engine reports: a system's temporary folder may be a link (macOS's `/var`).
  const root = await realpath(await mkdtemp(join(tmpdir(), "lw-e2e-")));
  const folder = join(root, "env");
  const closers = [];
  t.after(async () => {
    for (const close of closers.reverse()) await close().catch(() => {});
    await model?.close();
    await rm(root, { recursive: true, force: true });
  });
  await mkdir(folder, { recursive: true });
  for (const [path, text] of Object.entries(spec.files ?? {})) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), text);
  }
  const engine = await createEngine({
    home: join(root, "home"),
    log: spec.log,
    features: mounts.features,
    families: mounts.families,
    ...(spec.clock ? { clock: spec.clock } : {}),
  });
  closers.push(() => engine.close());

  const h = {
    engine,
    definition,
    folder,
    home: join(root, "home"),
    root,
    model,
    /** Every event of the harness's nodes so far, in order. */
    events: [],
    /** The answers of `send`, in order. */
    answers: [],
    node: null,
    /** The request every node of the harness is opened with; `open` overrides fields. */
    request: (overrides = {}) => ({ definition, environment: { folder }, secrets, client: spec.client, ...overrides }),
    /**
     * Open another node of this engine: the spec's definition and environment, with `overrides`.
     * @param {object} [overrides]  such as `{ session }`
     */
    async open(overrides = {}) {
      const node = await engine.open(h.request(overrides));
      closers.push(() => node.close());
      node.on("*", (event) => h.events.push({ node: node.id, ...event }));
      if (typeof spec.answer === "function") {
        node.on("interaction", async (request) => {
          const response = await spec.answer(request, h);
          if (response !== undefined) node.answer(request.id, response);
        });
      }
      return node;
    },
    /**
     * Send the lead a message on the harness's node and record the answer.
     * @param {string | { text: string, images?: object[] }} message
     */
    async send(message) {
      const answer = await h.node.send(typeof message === "string" ? { text: message } : message);
      h.answers.push(answer);
      return answer;
    },
    /** The events of one type, of the harness's first node unless `all`. */
    eventsOf(type, { all = false } = {}) {
      return h.events.filter((event) => event.type === type && (all || event.node === h.node.id));
    },
    /** The session log entries of one session (the lead's by default). */
    sessionEvents(session = h.node.session) {
      return h.events.filter((event) => event.type === "session" && event.session === session).map((event) => event.event);
    },
    /** The requests one agent's model received, the first agent's by default. */
    requests(agentId = definition.agents[0].id) {
      return model ? model.requestsFor(agentId) : [];
    },
    /** The last tool result of a session (the lead's by default): the tool's name, its text, and whether it is an error. */
    lastToolResult(session = h.node.session) {
      const events = h.sessionEvents(session);
      const event = events.findLast((item) => item.type === "tool/result");
      if (!event) return null;
      const callId = event.data?.message?.toolCallId;
      const called = events.find((item) => item.type === "tool/call" && item.data?.callId === callId);
      return { name: called?.data?.name ?? null, text: toolResultText(event.data), error: Boolean(event.data?.message?.isError), data: event.data };
    },
    /**
     * Resolve once one agent's model has received `count` requests: a model's stream starts before its request
     * reaches the model, so a test that acts on a request in flight waits for it here.
     * @param {number} count
     * @param {string} [agentId]
     * @param {number} [timeoutMs]
     */
    async requested(count, agentId = definition.agents[0].id, timeoutMs = 20_000) {
      const deadline = Date.now() + timeoutMs;
      while (h.requests(agentId).length < count) {
        if (Date.now() > deadline) throw new Error(`The model of ${agentId} received ${h.requests(agentId).length} requests, not ${count}, within ${timeoutMs} ms.`);
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    },
    /** Every file of the environment, by relative path, with its text. */
    files: () => readTree(folder),
    /** Answer an interaction by hand. */
    answer: (id, response) => h.node.answer(id, response),
    /**
     * The next event of a type that matches, waiting for it when none has come yet.
     * @param {string} type
     * @param {(event: object) => boolean} [match]
     * @param {number} [timeoutMs]
     */
    next(type, match = () => true, timeoutMs = 20_000) {
      return h.seen(type, match, timeoutMs, h.events.length);
    },
    /**
     * The first event of a type that matches, of any node of the harness, whether it has come already or not: what a
     * scripted step's `until` waits for when the event may come before the step is chosen.
     * @param {string} type
     * @param {(event: object) => boolean} [match]
     * @param {number} [timeoutMs]
     * @param {number} [from]  the index in `h.events` to look from; the start by default
     */
    seen(type, match = () => true, timeoutMs = 20_000, from = 0) {
      const seen = from;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          clearInterval(poll);
          reject(new Error(`No ${type} event came within ${timeoutMs} ms.`));
        }, timeoutMs);
        const poll = setInterval(() => {
          const found = h.events.slice(seen).find((event) => event.type === type && match(event));
          if (!found) return;
          clearTimeout(timer);
          clearInterval(poll);
          resolve(found);
        }, 5);
      });
    },
  };
  h.node = await h.open({ ...(spec.id ? { id: spec.id } : {}), ...(spec.session ? { session: spec.session } : {}) });
  return h;
}

/**
 * Start the scripted model and an engine in temporary folders, and open a node. Cleanup is registered on `t`.
 * The engine mounts exactly the features the spec names (`features`: ids of the registry or feature objects, or
 * `"all"`; none when left out), and the tool families of its agents' tools plus those named in `families` (or
 * `"all"`), so that a module's tests do not change when another module's default does.
 * @param {import("node:test").TestContext} t
 * @param {object} [spec]  `agents`, `swarm`, `options`, `agentOptions`, `preset`, `script` (one, or by agent id),
 *   `routes`, `client`, `mcpServers`, `services` (by id, each on the scripted provider with the model `<id>` unless it says
 *   otherwise), `endpoints` (the scripted model's answers of its other endpoints, such as embeddings), `secrets` (besides
 *   the provider's key), `files`, `features`, `families`, `answer(request, h)`, `onExhausted`, `clock` (the engine's, which
 *   times its schedules), `providerURL(baseURL)`, which returns the address the provider is reached at instead of
 *   the scripted model's own, such as a proxy's, and `providerKind`, the kind of the scripted provider (`custom` by
 *   default; `openai` makes it OpenAI's own API, called on the Responses route)
 */
export async function harness(t, spec = {}) {
  const definition = buildDefinition(spec, { id: SCRIPTED.provider, kind: spec.providerKind ?? "custom", api: "openai", baseURL: "" });
  const mounts = mountsOf(spec, definition);
  const model = await startScriptedModel({ models: scriptedModels(spec, definition.agents.map((agent) => agent.id)), routes: spec.routes ?? [], apiKey: SCRIPTED.key, onExhausted: spec.onExhausted, ...(spec.endpoints ? { endpoints: spec.endpoints } : {}) });
  definition.providers[0].baseURL = spec.providerURL ? spec.providerURL(model.baseURL) : model.baseURL;
  return openHarness(t, spec, { definition, secrets: { ...spec.secrets, [SCRIPTED.provider]: SCRIPTED.key }, mounts, model });
}

/**
 * Open a node whose agents run a live model on OpenRouter, with the key `liveTest` found.
 * @param {import("node:test").TestContext} t
 * @param {object} spec  as `harness`, without scripts
 * @param {{ key: string, model: string }} live
 */
export async function liveHarness(t, spec, { key, model }) {
  const provider = { id: "openrouter", kind: "openrouter", api: "openai", baseURL: "" };
  // A live embeddings service runs the live embeddings model unless the spec names another.
  const services = spec.services?.embeddings ? { ...spec.services, embeddings: { modelId: LIVE_MODELS.embeddings, ...spec.services.embeddings } } : spec.services;
  const definition = buildDefinition({ ...spec, ...(services ? { services } : {}) }, provider, () => ({ providerId: provider.id, modelId: model }));
  return openHarness(t, spec, { definition, secrets: { ...spec.secrets, openrouter: key }, mounts: mountsOf(spec, definition) });
}
