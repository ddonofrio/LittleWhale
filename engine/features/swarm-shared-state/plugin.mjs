// The swarm-shared-state feature's Cordis plugin, at the root of a node. It provides the `littlewhaleSwarmState`
// service, through which the memory tool family reaches the swarm's episodic memory (store.mjs) and the other
// agents' conversations, named as the agents family names them (the `littlewhaleAgents` registry). Before each
// step of an agent it does two things: it puts a context another agent handed over in place of the agent's
// conversation, with a surface `replace` that never splits a tool call from its result and that is priced for the
// token meter by a `compaction/prune` event just before it; and, with `notices`, it tells an agent whose swarm lets
// it read the episodic memory what the memory holds (at its first step) and what other agents changed since. When
// an agent stops, its name, conversation, and plan are recorded in the node's folder (departed.mjs), and a context
// handed to it waits there too, so both outlive the node and come back when a node of the same id opens.
import { importDsh } from "../../runtime/dsh.mjs";
import { unknownAgentText } from "../agent-messaging/rules.mjs";
import { allows } from "./access.mjs";
import { handedText, receivedText, replacementSpan, RESET_TEXT, resetResultText, SELF_HANDOVER_TEXT, SELF_RESET_TEXT, SOURCE_KIND } from "./context.mjs";
import { memoryNotice } from "./memory.mjs";
import { createDeparted } from "./departed.mjs";
import { createStore } from "./store.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-swarm-state";

/** The live agents and the agent registry. */
export const inject = ["agents", "littlewhaleAgents"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ folder: string, nodeFolder: string, notices: boolean, access: Record<string, Record<string, Record<string, string>>> }} config
 */
export async function apply(ctx, config) {
  const [{ createUserMessage, HarnessError }, { estimateMessage }, { toolPairingBalancedBefore, toolPairingBalancedAfter }] = await Promise.all([
    importDsh("llm/llm/lib/index.js"),
    importDsh("llm/token-meter/lib/types/estimate.js"),
    importDsh("compaction/compaction/lib/index.js"),
  ]);
  const toolError = (code, message) => new HarnessError(message, code);
  const registry = ctx.littlewhaleAgents;
  const store = createStore(config.folder);
  /** The memory version each agent last heard of, by session. */
  const seen = new Map();
  /** A context handed to an agent and not yet taken, by session: `{ kind: "full" | "compacted" | "reset", from, text }`. */
  const pending = new Map();
  /** The conversations of disposed agents, by session. */
  const kept = new Map();
  /** What stopped agents left in the node's folder, and the contexts handed to agents that have not taken them. */
  const departed = createDeparted(config.nodeFolder);
  for (const [session, handed] of await departed.load()) pending.set(session, handed);

  const nameOf = (agent) => registry.instanceOf(agent)?.name ?? String(agent.id);
  const tableOf = (instance, swarmId = instance?.swarmId) => (instance?.agentId ? config.access[swarmId]?.[instance.agentId] : undefined);

  /**
   * The swarm whose memory an agent uses: the one it runs in, or, when that swarm does not give it the access, the
   * first of its swarms that does.
   * @param {{ id: string }} agent
   * @param {string} memory
   * @param {"read" | "write"} operation
   * @returns {string | null}
   */
  function swarmFor(agent, memory, operation) {
    const instance = registry.instanceOf(agent);
    if (!instance?.agentId) return null;
    if (instance.swarmId && allows(tableOf(instance)?.[memory], operation)) return instance.swarmId;
    return Object.keys(config.access).find((swarmId) => allows(tableOf(instance, swarmId)?.[memory], operation)) ?? null;
  }

  /** The instance a name stands for; throws a sentence the model reads when there is none. */
  function target(targetName) {
    const instance = registry.byName(targetName) ?? recordedInstance(departed.byName(targetName));
    if (!instance) throw toolError("UNKNOWN_AGENT", unknownAgentText(targetName));
    return instance;
  }

  /** A recorded agent as an instance of the registry: it is not running. */
  function recordedInstance(record) {
    if (!record || registry.instanceOf(record.session)) return undefined;
    return { session: record.session, name: record.name, agentId: record.agentId, swarmId: record.swarmId, parent: null, recorded: true };
  }

  /** Record an agent as it stopped: its name, conversation, and plan. */
  function record(agent, messages = agent.session.deriveMessages()) {
    const instance = registry.instanceOf(agent);
    if (!instance) return;
    let plan = null;
    try {
      plan = ctx.get("littlewhaleTodos")?.of(instance.session) ?? null;
    } catch {
      plan = null;
    }
    void departed
      .save({ session: instance.session, name: instance.name, agentId: instance.agentId ?? null, swarmId: instance.swarmId ?? null, messages, plan, stoppedAt: new Date().toISOString() })
      .catch(() => {});
  }

  const running = (instance) => ctx.agents.get(instance.session)?.status === "running";

  /** An instance's messages: live, or as it left them. */
  function messagesOf(instance) {
    const live = ctx.agents.get(instance.session);
    if (live) return live.session.deriveMessages();
    return kept.get(instance.session) ?? departed.get(instance.session)?.messages ?? [];
  }

  /**
   * Put a handed context, or the reset text, in place of an agent's conversation after its system prompt.
   * @returns {"replaced" | "empty" | "wait"}
   */
  function replaceConversation(agent, handed) {
    const { session } = agent;
    const nodes = session.surface.nodes;
    const head = session.surface.systemNodes[0];
    const systemHead = nodes.length > 0 && head?.seq === nodes[0];
    const span = replacementSpan(nodes, systemHead, {
      before: (seq) => toolPairingBalancedBefore(session, seq),
      after: (seq) => toolPairingBalancedAfter(session, seq),
    });
    if (span.kind !== "replace") return span.kind;
    // The shadow price is the token meter's own estimate of the replaced messages (the system prompt aside).
    const replaced = session.deriveMessages().slice(systemHead && !head.isEmpty ? 1 : 0);
    const shadowedTokenCount = replaced.reduce((sum, message) => sum + estimateMessage(message), 0);
    const text = handed.kind === "reset" ? RESET_TEXT : receivedText(handed.from, handed.kind, handed.text);
    const message = createUserMessage({
      content: [{ type: "text", text }],
      source: { kind: SOURCE_KIND, form: "context", summary: handed.kind === "reset" ? "Conversation reset" : `Context handed over by ${handed.from}` },
    });
    session.append([
      ["compaction/prune", { shadowedRange: { start: span.startSeq, end: span.endSeq }, shadowedSeqs: span.shadowedSeqs, shadowedTokenCount }],
      ["user/message", message, { surfaceOp: { op: "replace", startSeq: span.startSeq, endSeq: span.endSeq }, sourceEventSeqs: span.shadowedSeqs }],
    ]);
    return "replaced";
  }

  const notice = (text) => createUserMessage({ content: [{ type: "text", text }], source: { kind: SOURCE_KIND, form: "notice", summary: text.split("\n")[0].slice(0, 100) } });

  ctx.on("agent/pre-step", async (payload, next) => {
    const decision = await next();
    if (decision.kind !== "enter") return decision;
    const { agent } = payload;
    const id = String(agent.id);
    const added = [];

    const handed = pending.get(id);
    if (handed) {
      const outcome = replaceConversation(agent, handed);
      if (outcome !== "wait") {
        pending.delete(id);
        void departed.taken(id).catch(() => {});
      }
      // An empty conversation has nothing to replace: the handed context comes in as a message.
      if (outcome === "empty" && handed.kind !== "reset") added.push(createUserMessage({ content: [{ type: "text", text: receivedText(handed.from, handed.kind, handed.text) }], source: { kind: SOURCE_KIND, form: "context" } }));
    }

    if (config.notices) {
      const instance = registry.instanceOf(agent);
      if (instance?.swarmId && allows(tableOf(instance)?.episodic, "read")) {
        const memory = await store.read(instance.swarmId);
        const text = memoryNotice(memory, seen.get(id), instance.name);
        seen.set(id, memory.version);
        if (text) added.push(notice(text));
      }
    }
    if (!added.length) return decision;
    return { ...decision, messages: [...added, ...decision.messages] };
  });

  ctx.on("agent/status", ({ agent, status }) => {
    if (status !== "idle") return;
    try {
      record(agent);
    } catch {
      // A session already detached has nothing more to record.
    }
  });

  ctx.on("agent/disposed", ({ agent }) => {
    const id = String(agent.id);
    seen.delete(id);
    try {
      const messages = agent.session.deriveMessages();
      kept.set(id, messages);
      record(agent, messages);
    } catch {
      // A session already detached has nothing more to keep.
    }
  });

  /**
   * Hand a context to an agent by name, from its next step.
   * @param {{ id: string }} caller
   * @param {string} targetName
   * @param {"full" | "compacted"} kind
   * @param {string} text
   * @returns {string}  what the caller is told
   */
  function hand(caller, targetName, kind, text) {
    const instance = target(targetName);
    if (instance.session === String(caller.id)) throw toolError("SELF_HANDOVER", SELF_HANDOVER_TEXT);
    const handed = { kind, from: nameOf(caller), text };
    pending.set(instance.session, handed);
    void departed.hand(instance.session, handed).catch(() => {});
    return handedText(targetName, kind, running(instance));
  }

  /**
   * Return an agent by name to its original context, from its next step.
   * @param {{ id: string }} caller
   * @param {string} targetName
   * @returns {string}
   */
  function reset(caller, targetName) {
    const instance = target(targetName);
    if (instance.session === String(caller.id)) throw toolError("SELF_RESET", SELF_RESET_TEXT);
    const handed = { kind: "reset", from: nameOf(caller), text: "" };
    pending.set(instance.session, handed);
    void departed.hand(instance.session, handed).catch(() => {});
    return resetResultText(targetName, running(instance));
  }

  ctx.provide("littlewhaleSwarmState", {
    nameOf,
    swarmFor,
    target,
    messagesOf,
    /** The agents a node of this id recorded as they stopped: `byName(name)`, `get(session)`, `list()`. */
    departed: { byName: (name) => departed.byName(name), get: (session) => departed.get(session), list: () => departed.list() },
    hand,
    reset,
    /** The episodic memory of a swarm. */
    readMemory: (swarmId) => store.read(swarmId),
    /** Set (a string) or remove (null) a key of a swarm's memory, as an agent. */
    changeMemory: (swarmId, key, value, agent) => store.change(swarmId, key, value, nameOf(agent)),
  });
}
