// The subagents feature's Cordis plugin, at the root of a node. It provides the `littlewhaleSubagents` service,
// through which the agents family's launch tools start a subagent: it admits the launch against the caller's swarm
// (rules.mjs `admitLaunch`), names the new instance, starts it on DeepSeek Harness's subagent runtime with its
// agent's preset and model, and, in the foreground, waits for its answer. It counts each swarm's launches and the
// subagents running now, hides the tools `childDeniedTools` names from every launched agent, and stops a caller's
// running subagents when the caller's turn is stopped.
import { randomUUID } from "node:crypto";
import { importDsh } from "../../runtime/dsh.mjs";
import { admitLaunch, childModel, emptyResultText, noModelText, stateOf, unknownTaskText } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-subagents";

/** The live agents, DeepSeek Harness's subagent runtime, the tool registry, and the agent registry. */
export const inject = ["agents", "subagents", "tools", "littlewhaleAgents"];

/** The text of a message's text blocks. */
function textOf(content) {
  return (content ?? []).filter((part) => part?.type === "text").map((part) => part.text).join("\n").trim();
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ maxDepth: number, parallelScope: string, childDeniedTools: string[], resumeChild: boolean, subagentModel: { provider: string, model: string, effort?: string | null } | null }} config
 */
export async function apply(ctx, config) {
  const { HarnessError } = await importDsh("llm/llm/lib/index.js");
  const registry = ctx.littlewhaleAgents;
  /** Launches each swarm made, by swarm id. */
  const launched = new Map();
  /** Subagents running now, by the key of the limit they count against (a swarm, or a tree's root). */
  const running = new Map();
  /** The key each running subagent counts against, by session. */
  const runningKey = new Map();
  /** Waiters for a subagent's next answer, by session. */
  const waiters = new Map();

  const toolError = (code, message) => new HarnessError(message, code);
  /** Launches a swarm made: counted in this node, from those of a continued root's log when it has made none here. */
  const launchesOf = (swarmId) => launched.get(swarmId) ?? registry.restoredOf?.(swarmId).length ?? 0;
  const keyOf = (instance) => (config.parallelScope === "tree" ? `tree:${instance.tree}` : `swarm:${instance.swarmId}`);
  const depthOf = (agent) => agent.session.header?.delegationDepth ?? 0;

  const start = (instance) => {
    const key = keyOf(instance);
    if (!running.has(key)) running.set(key, new Set());
    running.get(key).add(instance.session);
    runningKey.set(instance.session, key);
  };
  const finish = (session, outcome) => {
    const key = runningKey.get(session);
    if (key) running.get(key)?.delete(session);
    runningKey.delete(session);
    const waiting = waiters.get(session);
    waiters.delete(session);
    for (const resolve of waiting ?? []) resolve(outcome);
  };
  const nextAnswer = (session) => new Promise((resolve) => {
    if (!waiters.has(session)) waiters.set(session, new Set());
    waiters.get(session).add(resolve);
  });

  /** Subagents continued with a new prompt, whose turn's end is their answer. */
  const resumed = new Set();
  /** The last answer of each subagent, by session. */
  const lastText = new Map();

  ctx.on("subagent/end", (info) => {
    if (resumed.has(String(info.id))) return;
    finish(String(info.id), { stopReason: info.stopReason, text: textOf(info.lastAssistantMessage) });
  });
  ctx.on("agent/disposed", ({ agent }) => {
    const id = String(agent.id);
    if (runningKey.has(id) && !resumed.has(id)) finish(id, { stopReason: "aborted", text: "" });
  });
  /** Subagents continued in the foreground, whose completion notice to the caller the tool result replaces. */
  const swallow = new Set();
  /** Sessions whose last model answer called tools, so their next step carries the results. */
  const awaitingResults = new Set();

  ctx.on("session/event", (session, event) => {
    const id = String(session.id);
    if (event.type === "tool/call") awaitingResults.add(id);
    if (event.type === "assistant/message") {
      awaitingResults.delete(id);
      const text = textOf(event.data?.message?.content);
      if (text) lastText.set(id, text);
    } else if (event.type === "turn/end" && resumed.has(id)) {
      resumed.delete(id);
      const kind = event.data?.reason?.kind;
      finish(id, { stopReason: kind === "completed" ? "completed" : kind === "aborted" ? "aborted" : "error", text: kind === "completed" ? (lastText.get(id) ?? "") : "" });
    }
  });

  // DeepSeek Harness tells a caller when a subagent it continued finishes; in the foreground the tool result has
  // already given the answer, so that notice is dropped, and a step it alone would start is not taken.
  ctx.on("agent/pre-step", async (payload, next) => {
    const decision = await next();
    if (decision.kind !== "enter" || !swallow.size) return decision;
    const kept = decision.messages.filter((message) => {
      const sender = message.source?.kind === "subagent-settled" ? String(message.source.senderSessionId) : null;
      if (!sender || !swallow.has(sender)) return true;
      swallow.delete(sender);
      return false;
    });
    if (kept.length === decision.messages.length) return decision;
    if (!kept.length && !awaitingResults.has(String(payload.agent.id))) return { kind: "reject" };
    return { ...decision, messages: kept };
  });

  // A launched agent does not see the tools the harness keeps from subagents.
  ctx.on("agent/created", ({ agent }) => {
    if (agent.session.header?.origin !== "subagent" || !config.childDeniedTools.length) return;
    // Families register each tool under its library id; restrict throws for a name nothing registered.
    for (const tool of config.childDeniedTools) {
      try {
        agent.ctx.tools.restrict({ deny: [tool] });
      } catch {
        // The child has no such tool.
      }
    }
  });

  // Stopping a caller's turn stops the subagents it is running.
  ctx.on("session/event", (session, event) => {
    if (event.type !== "turn/end" || event.data?.reason?.kind !== "aborted") return;
    const caller = ctx.agents.get(session.id);
    if (!caller) return;
    for (const instance of registry.list()) {
      if (instance.parent !== String(session.id) || !runningKey.has(instance.session)) continue;
      try {
        ctx.subagents.interrupt(instance.session, { kind: "ancestor", agent: caller });
      } catch {
        // A subagent that already ended has nothing to stop.
      }
    }
  });

  /**
   * Start a subagent.
   * @param {object} input
   * @param {object} input.caller  the calling agent
   * @param {string} [input.agentId]  the agent to launch; the caller's own agent when forking
   * @param {string} input.prompt
   * @param {string} input.label  the short description
   * @param {string} [input.name]  a requested instance name
   * @param {boolean} input.background
   * @param {boolean} input.fork  seed it with the caller's completed turns
   * @param {{ provider: string, model: string, effort?: string | null } | null} [input.picked]  a model the caller chose
   * @param {object} [input.outputSchema]
   * @param {AbortSignal} input.signal
   * @returns {Promise<{ taskId: string, state: "running" | "completed" | "error", text: string, structured?: unknown }>}
   */
  async function launch({ caller, agentId, prompt, label, name: requested, background, fork, picked = null, outputSchema, signal }) {
    const callerInstance = registry.instanceOf(caller);
    const swarm = registry.swarm(callerInstance?.swarmId ?? null);
    if (!callerInstance || !swarm) throw toolError("SUBAGENTS_DISABLED", "You run in no swarm, so you cannot launch subagents.");
    const target = fork ? callerInstance.agentId : agentId;
    const record = registry.agents[target];
    if (!record) throw toolError("AGENT_NOT_LAUNCHABLE", "This swarm does not let that agent be launched as a subagent.");
    const key = keyOf(callerInstance);
    const decision = admitLaunch(fork ? { subagents: { ...swarm.subagents, agentIds: [target] } } : swarm, {
      agentId: target,
      mode: fork ? "all" : record.mode,
      depth: depthOf(caller),
      maxDepth: config.maxDepth,
      launched: launchesOf(swarm.id),
      running: running.get(key)?.size ?? 0,
      parallel: swarm.subagents.parallel,
    });
    if (!decision.ok) throw toolError(decision.code, decision.message);
    const model = childModel({ picked, agentModels: record.models, subagentModel: config.subagentModel });
    if (!model) throw toolError("NO_MODEL", noModelText(record.name));
    const reservation = registry.reserveName(target, requested);
    if (!reservation.ok) throw toolError(reservation.code, reservation.message);

    const childId = randomUUID();
    const instance = registry.register({
      session: childId,
      name: reservation.name,
      agentId: target,
      swarmId: swarm.id,
      parent: String(caller.id),
      launchedBy: callerInstance.name,
      tree: callerInstance.tree,
      label,
    });
    launched.set(swarm.id, launchesOf(swarm.id) + 1);
    start(instance);
    let activation;
    try {
      activation = await ctx.subagents.startActivation({
        parent: caller,
        provider: fork ? "fork" : "spawn",
        label,
        signal,
        delivery: background ? "parent" : "caller",
        prompt: [{ type: "text", text: prompt }],
        name: reservation.name,
        childId,
        ...(fork ? {} : { agentPreset: record.preset }),
        agentOptions: model,
        maxDepth: config.maxDepth,
        ...(outputSchema ? { outputSchema } : {}),
      });
    } catch (error) {
      registry.forget(childId);
      launched.set(swarm.id, launchesOf(swarm.id) - 1);
      finish(childId, null);
      throw error;
    }
    if (background) {
      activation.result.then(
        (result) => finish(childId, { stopReason: result.stopReason, text: textOf(result.output) }),
        () => finish(childId, { stopReason: "error", text: "" }),
      );
      return { taskId: reservation.name, state: "running", text: "" };
    }
    const onAbort = () => {
      try {
        ctx.subagents.interrupt(childId, { kind: "ancestor", agent: caller });
      } catch {
        // The subagent already ended.
      }
    };
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      const result = await activation.result;
      finish(childId, { stopReason: result.stopReason, text: textOf(result.output) });
      const text = textOf(result.output) || (result.structured !== undefined ? JSON.stringify(result.structured) : result.diagnostic || emptyResultText(result.stopReason));
      return { taskId: reservation.name, state: stateOf(result.stopReason), text, ...(result.structured !== undefined ? { structured: result.structured } : {}) };
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  }

  /**
   * Continue a subagent the caller launched, with a new prompt; in the foreground, wait for its next answer.
   * @param {{ caller: object, taskId: string, prompt: string, background: boolean, signal: AbortSignal }} input
   * @returns {Promise<{ taskId: string, state: "running" | "completed" | "error", text: string }>}
   */
  async function resume({ caller, taskId, prompt, background, signal }) {
    const instance = registry.launchedByName?.(taskId) ?? registry.byName(taskId);
    if (!config.resumeChild) throw toolError("RESUME_DISABLED", "This harness does not let a finished subagent be continued; launch a new one.");
    if (!instance || instance.parent !== String(caller.id)) throw toolError("UNKNOWN_TASK", unknownTaskText(taskId));
    if (runningKey.has(instance.session)) throw toolError("TASK_RUNNING", `${taskId} is still working. Wait for its answer, or send it a message with send_message.`);
    start(instance);
    resumed.add(instance.session);
    lastText.delete(instance.session);
    const answer = nextAnswer(instance.session);
    try {
      await ctx.subagents.sendMessage(caller, instance.session, [{ type: "text", text: prompt }], { signal, delivery: "queue" });
    } catch (error) {
      resumed.delete(instance.session);
      finish(instance.session, null);
      throw error;
    }
    if (background) return { taskId, state: "running", text: "" };
    const onAbort = () => {
      try {
        ctx.subagents.interrupt(instance.session, { kind: "ancestor", agent: caller });
      } catch {
        // The subagent already ended.
      }
    };
    signal.addEventListener("abort", onAbort, { once: true });
    swallow.add(instance.session);
    try {
      const outcome = (await answer) ?? { stopReason: "error", text: "" };
      return { taskId, state: stateOf(outcome.stopReason), text: outcome.text || emptyResultText(outcome.stopReason) };
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  }

  ctx.provide("littlewhaleSubagents", {
    launch,
    resume,
    /** The deepest an agent may launch from, for hiding the launch tool. */
    maxDepth: config.maxDepth,
    depthOf,
    /**
     * Launches a swarm made, and subagents running in the caller's limit, with that limit.
     * @param {object} caller
     * @returns {{ launched: number, serial: number, running: number, parallel: number } | null}
     */
    capacityOf(caller) {
      const instance = registry.instanceOf(caller);
      const swarm = registry.swarm(instance?.swarmId ?? null);
      if (!instance || !swarm) return null;
      return { launched: launchesOf(swarm.id), serial: swarm.subagents.serial, running: running.get(keyOf(instance))?.size ?? 0, parallel: swarm.subagents.parallel };
    },
    /** Whether a subagent is running now. */
    isRunning: (session) => runningKey.has(String(session)),
  });
}
