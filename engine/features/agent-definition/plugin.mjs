// The agent-definition feature's Cordis plugin, at the root of a node. It provides the `littlewhaleAgents` service:
// what the runtime knows of each agent and swarm of the definition, and the registry of the node's running
// instances, each with its unique name, its agent, the swarm it runs in, and who launched it. It starts the agents
// that run when their swarm starts (rules.mjs `rootsToStart`) as root agents of their own, each on its agent's
// preset, with the lead's first message; and when the lead's session is continued, it puts the lead back on the
// model `set_model` last chose, which the SDK's resume would otherwise replace. Launching subagents and messaging
// are the subagents and agent-messaging features'; this plugin only names and records.
import { randomUUID } from "node:crypto";
import { importDsh } from "../../runtime/dsh.mjs";
import { ownStart } from "../session-store/rules.mjs";
import { instanceName, LEAD_NAME } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-agents";

/** The live agents and their factory, the preset registry, session projections, and the bridge. */
export const inject = ["agents", "agentPresets", "sessionProjections", "littlewhale"];

/** The type of this feature's records in a session log. */
export const RECORD = "plugin:littlewhale/agent-definition";

/** The source of the first message a started root agent receives: the lead's first message, from the user. */
const SOURCE = { kind: "littlewhale-user" };

/** What a started root agent receives when the lead's first message has no text or image to pass on. */
export const EMPTY_FIRST_MESSAGE = "Begin.";

/**
 * Sent to the user when an agent that runs when its swarm starts could not be started.
 * @param {string} agentName
 * @param {string} swarmName
 * @param {string} reason
 * @returns {string}
 */
export function startFailedText(agentName, swarmName, reason) {
  return `${agentName} of the swarm ${swarmName} did not start: ${reason}`;
}

/**
 * The model choice a session's log records last, folded from this feature's records.
 * @param {{ provider: string, model: string, reasoningEffort?: string } | null} state
 * @param {{ type: string, data?: any }} record  a plugin record, or null for another event
 * @returns {{ provider: string, model: string, reasoningEffort?: string } | null}
 */
export function foldModelChoice(state, record) {
  if (record?.type !== RECORD || record.data?.kind !== "model-choice") return state;
  const { provider, model, reasoningEffort } = record.data.selection ?? {};
  if (typeof provider !== "string" || typeof model !== "string") return state;
  return { provider, model, ...(typeof reasoningEffort === "string" ? { reasoningEffort } : {}) };
}

/**
 * @typedef {object} Instance
 * @property {string} session  its session id
 * @property {string} name  unique in the node
 * @property {string | null} agentId  the definition's agent it runs, when known
 * @property {string | null} swarmId  the swarm it runs in
 * @property {string | null} parent  the session that launched it; null for a root agent
 * @property {string | null} launchedBy  the name of the instance that launched it; null for a root agent
 * @property {string} tree  the session of its subagent tree's root
 * @property {string | null} label  the short description it was launched with
 * @property {boolean} [restored]  registered again from its tree root's log when that session was continued
 * @property {boolean} [inherited]  launched in the conversation a branch was cut from, before the branch's fork
 */

/**
 * The instances launched in a tree, as its root's log records them, folded from this feature's records. At the
 * marker a branch's own events start after (session-store's `ownStart`), every launch before it is marked
 * inherited: it was the saved conversation's, not the branch's.
 * @param {Instance[]} state
 * @param {{ type: string, data?: any } | null} record  a plugin record, or null for another event
 * @param {{ type: string, data?: any }} event  the log's event
 * @returns {Instance[]}
 */
export function foldLaunched(state, record, event) {
  if (ownStart([event]) === 1) return state.map((item) => ({ ...item, inherited: true }));
  if (record?.type !== RECORD || record.data?.kind !== "launched" || typeof record.data.instance?.session !== "string") return state;
  return [...state.filter((item) => item.session !== record.data.instance.session), record.data.instance];
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ agents: Record<string, object>, swarms: object[], lead: { agentId: string, swarmId: string }, roots: { agentId: string, swarmId: string }[], environment: string }} config
 */
export async function apply(ctx, config) {
  const [{ createUserMessage }, { appendPluginRecord, pluginRecordOf }] = await Promise.all([importDsh("llm/llm/lib/index.js"), importDsh("core/session/lib/index.js")]);

  const choices = await ctx.sessionProjections.register({
    key: "littlewhaleModelChoice",
    stateVersion: 1,
    stateSchema: { parse: (value) => (value === null || (typeof value === "object" && typeof value.provider === "string") ? value : null) },
    init: () => null,
    apply: (state, event) => foldModelChoice(state, pluginRecordOf(event) ?? null),
  });

  // The subagents launched in each tree, recorded in its root's log, so a continued root knows them by name again.
  const launches = await ctx.sessionProjections.register({
    key: "littlewhaleLaunched",
    stateVersion: 1,
    stateSchema: { parse: (value) => (Array.isArray(value) ? value.filter((item) => typeof item?.session === "string" && typeof item?.name === "string") : []) },
    init: () => [],
    apply: (state, event) => foldLaunched(state, pluginRecordOf(event) ?? null, event),
  });

  /** @type {Map<string, Instance>} the node's instances by session, running or finished */
  const instances = new Map();
  /**
   * Subagents a continued root's log records as launched before, by session, until they run again in this node: not
   * live, so not listed, but their names stay taken and a task_id finds them.
   * @type {Map<string, Instance>}
   */
  const restored = new Map();
  /** Names reserved for launches still starting. */
  const reserved = new Set();
  /** Sessions this plugin created as root agents. */
  const ownRoots = new Set();
  const handles = [];
  let rootsStarted = false;

  const presetOf = (agent) => ctx.agentPresets.composedPreset(agent.ctx) ?? ctx.agentPresets.presetForSession(agent.session) ?? agent.session.header?.agentPreset ?? null;
  const agentIdOfPreset = (preset) => Object.entries(config.agents).find(([, record]) => record.preset === preset)?.[0] ?? null;
  const takenNames = () => [...[...instances.values(), ...restored.values()].map((instance) => instance.name), ...reserved];

  const service = {
    /** What the runtime knows of each agent, by agent id. */
    agents: config.agents,
    /** The definition's swarms. */
    swarms: config.swarms,
    /** The lead's agent and swarm. */
    lead: config.lead,
    /**
     * A swarm by id.
     * @param {string | null} swarmId
     */
    swarm: (swarmId) => config.swarms.find((swarm) => swarm.id === swarmId) ?? null,
    /**
     * The definition's agent a live agent runs, from its preset.
     * @param {{ ctx: object, session: object }} agent
     * @returns {string | null}
     */
    agentIdOf: (agent) => agentIdOfPreset(presetOf(agent)),
    /**
     * An instance by session id or live agent.
     * @param {string | { id: string }} agentOrSession
     * @returns {Instance | undefined}
     */
    instanceOf: (agentOrSession) => instances.get(String(typeof agentOrSession === "string" ? agentOrSession : agentOrSession.id)),
    /**
     * An instance by name.
     * @param {string} instanceName
     * @returns {Instance | undefined}
     */
    byName: (instanceName_) => [...instances.values()].find((instance) => instance.name === instanceName_),
    /** Every instance of the node, in the order they started. */
    list: () => [...instances.values()],
    /**
     * Reserve a unique name for a new instance of an agent: the one asked for, or `<code>-<n>`.
     * @param {string} agentId
     * @param {string} [requested]
     * @returns {{ ok: true, name: string, release: () => void } | { ok: false, code: string, message: string }}
     */
    reserveName(agentId, requested) {
      const result = instanceName(config.agents[agentId]?.code ?? "agent", takenNames(), requested);
      if (!result.ok) return result;
      reserved.add(result.name);
      return { ...result, release: () => reserved.delete(result.name) };
    },
    /**
     * Record an instance; its reserved name is released.
     * @param {Instance} instance
     */
    register(instance) {
      reserved.delete(instance.name);
      instances.set(instance.session, instance);
      // A launch (one with the description it was launched with) is recorded in its tree root's log.
      const root = instance.parent && typeof instance.label === "string" ? ctx.agents.get(instance.tree)?.session : null;
      if (root) {
        try {
          appendPluginRecord(root, RECORD, { kind: "launched", instance: { ...instance } });
        } catch {
          // The root's log takes no record now; the launch is known for this node only.
        }
      }
      return instance;
    },
    /**
     * The instances registered again from a continued root's log, of one swarm, launched in this conversation: a
     * branch's own, without those of the conversation it was cut from.
     * @param {string} swarmId
     * @returns {Instance[]}
     */
    restoredOf: (swarmId) => [...restored.values(), ...instances.values()].filter((instance) => instance.restored && !instance.inherited && instance.swarmId === swarmId),
    /**
     * A subagent a continued root's log records, by name, live or not: what a task_id names.
     * @param {string} instanceName_
     * @returns {Instance | undefined}
     */
    launchedByName: (instanceName_) => service.byName(instanceName_) ?? [...restored.values()].find((instance) => instance.name === instanceName_),
    /**
     * Forget an instance whose launch failed.
     * @param {string} session
     */
    forget(session) {
      instances.delete(String(session));
    },
    /**
     * Record in an agent's session the model it chose, which continuing the session restores.
     * @param {{ session: object }} agent
     * @param {{ provider: string, model: string, reasoningEffort?: string }} selection
     */
    recordModelChoice(agent, selection) {
      appendPluginRecord(agent.session, RECORD, { kind: "model-choice", selection });
    },
  };
  ctx.provide("littlewhaleAgents", service);

  /** Register a live agent that no launch registered: the lead, a resumed root, or a child another tool started. */
  const adopt = (agent) => {
    const session = String(agent.id);
    if (instances.has(session)) return instances.get(session);
    // A subagent the continued root launched before runs again under its name.
    if (restored.has(session)) {
      const known = restored.get(session);
      restored.delete(session);
      instances.set(session, known);
      return known;
    }
    const header = agent.session.header ?? {};
    const agentId = service.agentIdOf(agent) ?? (header.parentSession ? null : config.lead.agentId);
    const code = config.agents[agentId]?.code ?? "agent";
    if (!header.parentSession) {
      // A node's first root is the lead; a root resumed beside it is named after its agent.
      const lead = !takenNames().includes(LEAD_NAME);
      const swarmId = agentId === config.lead.agentId ? config.lead.swarmId : (config.swarms.find((swarm) => swarm.agents.some((member) => member.agentId === agentId))?.id ?? null);
      const named = lead ? { name: LEAD_NAME } : instanceName(code, takenNames());
      return service.register({ session, name: named.name, agentId, swarmId, parent: null, launchedBy: null, tree: session, label: null });
    }
    const parent = instances.get(String(header.parentSession));
    let dshName = null;
    try {
      dshName = ctx.get("subagents")?.namesOf(agent).self.split("/").pop() ?? null;
    } catch {
      dshName = null;
    }
    const named = instanceName(code, takenNames(), dshName && !takenNames().includes(dshName) && dshName !== LEAD_NAME ? dshName : undefined);
    return service.register({
      session,
      name: named.ok ? named.name : session,
      agentId,
      swarmId: parent?.swarmId ?? null,
      parent: String(header.parentSession),
      launchedBy: parent?.name ?? null,
      tree: parent?.tree ?? String(header.parentSession),
      label: null,
    });
  };

  ctx.on("agent/created", async ({ agent, source }) => {
    if (ownRoots.has(String(agent.id))) return;
    const instance = adopt(agent);
    // A continued root registers again the subagents its tree launched, with their names, so a task_id still finds one.
    if (source === "resume" && !agent.session.header?.parentSession) {
      let launched = [];
      try {
        launched = launches.stateOf(agent.session);
      } catch {
        launched = [];
      }
      for (const item of launched) if (!instances.has(item.session) && !takenNames().includes(item.name)) restored.set(item.session, { ...item, restored: true });
    }
    // The SDK resumes a session on the route it was initialized with, the lead's; the choice set_model recorded wins.
    // A session of another agent than the lead runs that agent's first model.
    if (source === "resume") {
      const models = config.agents[instance.agentId]?.models ?? [];
      const has = (route) => route && models.some((model) => model.provider === route.provider && model.model === route.model);
      const choice = choices.stateOf(agent.session);
      if (has(choice)) agent.model.select(choice);
      else if (models.length && !has(agent.model.current())) {
        const [first] = models;
        agent.model.select({ provider: first.provider, model: first.model, ...(first.effort ? { reasoningEffort: first.effort } : {}) });
      }
    }
  });

  // The lead's first step starts the other agents that run when their swarm starts, with the same message.
  ctx.on("agent/pre-step", async (payload, next) => {
    const decision = await next();
    if (rootsStarted || !config.roots.length || decision.kind !== "enter") return decision;
    const instance = instances.get(String(payload.agent.id));
    if (instance?.name !== LEAD_NAME) return decision;
    rootsStarted = true;
    if (payload.turn !== 1 || payload.step !== 1) return decision;
    // The user's own message, without the context the runtime added for the lead.
    const content = decision.messages.filter((message) => message.source?.kind === "user").flatMap((message) => message.content ?? []).filter((part) => part.type === "text" || part.type === "image");
    for (const root of config.roots) void startRoot(root, content);
    return decision;
  });

  /** Start one agent as a root agent of its own and give it the lead's first message. */
  async function startRoot({ agentId, swarmId }, content) {
    const record = config.agents[agentId];
    const swarm = service.swarm(swarmId);
    const model = record.models[0];
    const name_ = service.reserveName(agentId);
    const session = `session-${randomUUID().replaceAll("-", "")}`;
    ownRoots.add(session);
    service.register({ session, name: name_.name, agentId, swarmId, parent: null, launchedBy: null, tree: session, label: null });
    try {
      const handle = await ctx.agents.create({
        sessionId: session,
        meta: { cwd: config.environment, agentPreset: record.preset },
        agentOptions: { provider: model.provider, model: model.model, ...(model.effort ? { reasoningEffort: model.effort } : {}) },
        setup: async (agentCtx) => {
          await ctx.agentPresets.mount(agentCtx, record.preset);
        },
      });
      handles.push(handle);
      await ctx.agentPresets.select(handle.agent, record.preset);
      handle.agent.followup(createUserMessage({ content: content.length ? content : [{ type: "text", text: EMPTY_FIRST_MESSAGE }], source: { ...SOURCE, summary: "The lead's first message" } }));
    } catch (error) {
      instances.delete(session);
      ctx.littlewhale.emit("notice", { level: "warn", feature: "agent-definition", text: startFailedText(record.name, swarm?.name ?? swarmId, error?.message ?? String(error)) });
    }
  }

  ctx.effect(() => () => {
    for (const handle of handles) void handle.dispose().catch(() => {});
    instances.clear();
    restored.clear();
  }, "littlewhale-agents.roots");
}
