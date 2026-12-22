// The subagents feature's Cordis plugin, at the root of a node. It provides the `littlewhaleSubagents` service,
// through which the agents family's launch tools start a subagent: it admits the launch against the caller's swarm
// (rules.mjs `admitLaunch`), names the new instance, starts it on DeepSeek Harness's subagent runtime with its
// agent's preset and model, and, in the foreground, waits for its answer. It counts each swarm's launches and the
// subagents running now; a launch, or a continuation, that finds the swarm running as many as may run at once waits
// its turn in a queue, and starts when a place is free. It hides the tools `childDeniedTools` names from every
// launched agent, and stops a caller's running and waiting subagents when the caller's turn is stopped.
import { randomUUID } from "node:crypto";
import { importDsh } from "../../runtime/dsh.mjs";
import { admitLaunch, childModel, emptyResultText, launchableOf, noModelText, notStartedText, placeFor, REFUSAL, startFailedText, stateOf, stoppedWaitingText, unknownTaskText, waitIsStuck } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-subagents";

/** The live agents, DeepSeek Harness's subagent runtime, the tool registry, the agent registry, and the bridge. */
export const inject = ["agents", "subagents", "tools", "littlewhaleAgents", "littlewhale"];

/** The feature event that tells the client a launch waits for a place, then started, or was cancelled. */
export const WAITING_EVENT = "subagent-waiting";

/** The text of a message's text blocks. */
function textOf(content) {
  return (content ?? []).filter((part) => part?.type === "text").map((part) => part.text).join("\n").trim();
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ maxDepth: number, parallelScope: string, childDeniedTools: string[], resumeChild: boolean, subagentModel: { provider: string, model: string, effort?: string | null } | null }} config
 */
export async function apply(ctx, config) {
  const { HarnessError, createUserMessage } = await importDsh("llm/llm/lib/index.js");
  const registry = ctx.littlewhaleAgents;
  /** Launches each swarm made, by swarm id. */
  const launched = new Map();
  /** Subagents running now, by the key of the limit they count against (a swarm, a tree's root, or whoever launched them). */
  const running = new Map();
  /** The key each running subagent counts against, by session. */
  const runningKey = new Map();
  /** Waiters for a subagent's next answer, by session. */
  const waiters = new Map();
  /**
   * Launches and continuations waiting for a place, by the key of the limit they count against, in the order they
   * were made. Each: `{ key, parallel, session, name, agentId, label, caller, launchedBy, background, grant, cancel }`.
   */
  const queues = new Map();

  const toolError = (code, message) => new HarnessError(message, code);
  /** Launches a swarm made: counted in this node, from those of a continued root's log when it has made none here. */
  const launchesOf = (swarmId) => launched.get(swarmId) ?? registry.restoredOf?.(swarmId).length ?? 0;
  /** The key of the limit a subagent counts against, from an instance of its swarm and tree and its caller's session. */
  const keyOf = (instance, caller) => ({ tree: `tree:${instance.tree}`, caller: `caller:${caller}` })[config.parallelScope] ?? `swarm:${instance.swarmId}`;
  const perCaller = config.parallelScope === "caller";
  const depthOf = (agent) => agent.session.header?.delegationDepth ?? 0;
  const emit = (data) => ctx.littlewhale.emit(WAITING_EVENT, { feature: "subagents", ...data });

  /** Count a session as running against a limit's key. */
  const occupy = (key, session) => {
    if (!running.has(key)) running.set(key, new Set());
    running.get(key).add(session);
    runningKey.set(session, key);
  };
  /** Give the free places of a key to the launches waiting there, first come first served. */
  const pump = (key) => {
    const queue = queues.get(key) ?? [];
    while (queue.length && (running.get(key)?.size ?? 0) < queue[0].parallel) {
      const entry = queue.shift();
      occupy(key, entry.session);
      emit({ session: entry.caller, name: entry.name, agentId: entry.agentId, label: entry.label, change: "started" });
      entry.grant();
    }
    if (!queue.length) queues.delete(key);
  };
  const finish = (session, outcome) => {
    const key = runningKey.get(session);
    if (key) running.get(key)?.delete(session);
    runningKey.delete(session);
    const waiting = waiters.get(session);
    waiters.delete(session);
    for (const resolve of waiting ?? []) resolve(outcome);
    if (key) pump(key);
  };
  const nextAnswer = (session) => new Promise((resolve) => {
    if (!waiters.has(session)) waiters.set(session, new Set());
    waiters.get(session).add(resolve);
  });

  /** Every waiting entry, of every key. */
  const allWaiting = () => [...queues.values()].flat();
  /** Whether a wait in a key could never end with one more launch from `caller` waiting for its answer. */
  const stuckFor = (key, caller, background) =>
    waitIsStuck({
      running: [...(running.get(key) ?? [])],
      waitingCallers: [...(queues.get(key) ?? []).filter((entry) => !entry.background).map((entry) => entry.caller), ...(background ? [] : [caller])],
      parentOf: (session) => registry.instanceOf(session)?.parent ?? null,
    });

  /**
   * Hold an entry in its key's queue until a place is given to it (resolves) or it is cancelled (rejects). A signal
   * that aborts cancels it with its reason.
   * @param {object} entry
   * @param {AbortSignal} signal
   * @returns {Promise<void>}
   */
  const waitTurn = (entry, signal) =>
    new Promise((resolve, reject) => {
      const onAbort = () => entry.cancel(signal.reason);
      const done = () => signal.removeEventListener("abort", onAbort);
      entry.grant = () => {
        done();
        resolve();
      };
      entry.cancel = (reason) => {
        const queue = queues.get(entry.key) ?? [];
        const at = queue.indexOf(entry);
        if (at < 0) return;
        queue.splice(at, 1);
        if (!queue.length) queues.delete(entry.key);
        done();
        emit({ session: entry.caller, name: entry.name, agentId: entry.agentId, label: entry.label, change: "cancelled" });
        reject(reason);
      };
      if (signal.aborted) return reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
      if (!queues.has(entry.key)) queues.set(entry.key, []);
      queues.get(entry.key).push(entry);
      emit({ session: entry.caller, name: entry.name, agentId: entry.agentId, label: entry.label, change: "waiting" });
    });

  /** Cancel the waiting entries that match, with an error made for each. */
  const cancelWaiting = (match, reasonOf) => {
    for (const entry of allWaiting().filter(match)) entry.cancel(reasonOf(entry));
  };

  /** Tell a caller that a background launch it made, which waited, could not start. */
  const tellCaller = (callerSession, text) => {
    const caller = ctx.agents.get(callerSession);
    if (!caller) return;
    caller.inject(createUserMessage({ content: [{ type: "text", text }], source: { kind: "littlewhale-subagent-start-failed", summary: "A waiting subagent could not start" } }));
  };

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

  // Stopping a caller's turn stops the subagents it is running, and cancels those it waits to start.
  ctx.on("session/event", (session, event) => {
    if (event.type !== "turn/end" || event.data?.reason?.kind !== "aborted") return;
    const id = String(session.id);
    cancelWaiting((entry) => entry.caller === id, () => new Error("The caller's turn was stopped."));
    const caller = ctx.agents.get(session.id);
    if (!caller) return;
    for (const instance of registry.list()) {
      if (instance.parent !== id || !runningKey.has(instance.session)) continue;
      try {
        ctx.subagents.interrupt(instance.session, { kind: "ancestor", agent: caller });
      } catch {
        // A subagent that already ended has nothing to stop.
      }
    }
  });
  // A caller that ends for good leaves nothing waiting; nor does the node when it closes.
  ctx.on("agent/disposed", ({ agent }) => {
    const id = String(agent.id);
    cancelWaiting((entry) => entry.caller === id, () => new Error("The caller ended."));
  });
  ctx.effect(() => () => cancelWaiting(() => true, () => new Error("The session closed.")), "littlewhale-subagents.waiting");

  /**
   * Take a place for a session now, or wait for one in the queue of its key. Resolves once the session holds a
   * place; rejects when the wait is cancelled (the signal aborts, or `cancel` is called on the entry). Neither the
   * wait nor the subagent's work has a time limit: a foreground launch's call is freed from the one tool calls have.
   * @param {{ key: string, parallel: number, session: string, name: string, agentId: string, label: string | null, caller: string, launchedBy: string, background: boolean, wait: boolean }} spot
   * @param {AbortSignal} signal
   * @param {object} [call]  the tool call's execution, when a tool launches
   * @returns {Promise<void>}
   */
  const takePlace = async (spot, signal, call) => {
    // The call lasts as long as the subagent works, so the tool-call-timeout feature's limit, when mounted, is not
    // for it. A background launch's call returns at once and needs no exemption.
    if (call && !spot.background) ctx.get("littlewhaleToolTimeout")?.delegates(call);
    if (!spot.wait) return occupy(spot.key, spot.session);
    const { wait: _wait, ...entry } = spot;
    await waitTurn(entry, signal);
  };

  /**
   * Start a subagent: now, or, when the swarm already runs as many as may run at once, once a place is free.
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
   * @param {object} [input.call]  the tool call's execution, when a tool launches
   * @returns {Promise<{ taskId: string, state: "running" | "waiting" | "completed" | "error", text: string, parallel?: number, perCaller?: boolean, structured?: unknown }>}
   */
  async function launch({ caller, agentId, prompt, label, name: requested, background, fork, picked = null, outputSchema, signal, call }) {
    const callerInstance = registry.instanceOf(caller);
    const swarm = registry.swarm(callerInstance?.swarmId ?? null);
    if (!callerInstance || !swarm) throw toolError("SUBAGENTS_DISABLED", "You run in no swarm, so you cannot launch subagents.");
    const target = fork ? callerInstance.agentId : agentId;
    const record = registry.agents[target];
    // A fork is a copy of its caller, not one of the agents it chooses among.
    const launchable = fork && record ? [{ agentId: target, code: record.code }] : launchableOf(swarm, registry.agents, registry.agents[callerInstance.agentId]);
    if (!record) throw toolError("AGENT_NOT_LAUNCHABLE", REFUSAL.AGENT_NOT_LAUNCHABLE(target, launchable.map((entry) => entry.code)));
    const key = keyOf(callerInstance, String(caller.id));
    const decision = admitLaunch(swarm, {
      agentId: target,
      wanted: record.code,
      launchable,
      depth: depthOf(caller),
      maxDepth: config.maxDepth,
      launched: launchesOf(swarm.id),
      running: running.get(key)?.size ?? 0,
      parallel: swarm.subagents.parallel,
      waiting: queues.get(key)?.length ?? 0,
      stuck: stuckFor(key, String(caller.id), background),
    });
    if (!decision.ok) throw toolError(decision.code, decision.message);
    const model = childModel({ picked, agentModels: record.models, subagentModel: config.subagentModel });
    if (!model) throw toolError("NO_MODEL", noModelText(record.name));
    const reservation = registry.reserveName(target, requested);
    if (!reservation.ok) throw toolError(reservation.code, reservation.message);

    // The launch counts toward the swarm's limit in all from now, waiting or not; one cancelled before it started
    // gives its count back, as one that failed to start does.
    launched.set(swarm.id, launchesOf(swarm.id) + 1);
    const childId = randomUUID();
    const giveBack = () => {
      reservation.release();
      launched.set(swarm.id, launchesOf(swarm.id) - 1);
    };
    // A launch in the background waits on a signal of its own: its tool call has returned.
    const waiting = decision.wait && background ? new AbortController() : null;
    const placed = takePlace(
      { key, parallel: swarm.subagents.parallel, session: childId, name: reservation.name, agentId: target, label, caller: String(caller.id), launchedBy: callerInstance.name, background, wait: decision.wait },
      waiting?.signal ?? signal,
      call,
    );

    const begin = async (startSignal) => {
      registry.register({
        session: childId,
        name: reservation.name,
        agentId: target,
        swarmId: swarm.id,
        parent: String(caller.id),
        launchedBy: callerInstance.name,
        tree: callerInstance.tree,
        label,
      });
      try {
        return await ctx.subagents.startActivation({
          parent: caller,
          provider: fork ? "fork" : "spawn",
          label,
          signal: startSignal,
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
    };
    const settleInBackground = (activation) =>
      activation.result.then(
        (result) => finish(childId, { stopReason: result.stopReason, text: textOf(result.output) }),
        () => finish(childId, { stopReason: "error", text: "" }),
      );

    if (waiting) {
      placed.then(
        () =>
          begin(waiting.signal).then(settleInBackground, (error) => tellCaller(String(caller.id), startFailedText(reservation.name, error?.message ?? String(error)))),
        giveBack,
      );
      return { taskId: reservation.name, state: "waiting", text: "", parallel: swarm.subagents.parallel, perCaller };
    }
    try {
      await placed;
    } catch (error) {
      giveBack();
      throw error;
    }
    const activation = await begin(signal);
    if (background) {
      settleInBackground(activation);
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
   * Continue a subagent the caller launched, with a new prompt: now, or once a place is free; in the foreground,
   * wait for its next answer.
   * @param {{ caller: object, taskId: string, prompt: string, background: boolean, signal: AbortSignal, call?: object }} input
   *   `call`: the tool call's execution, when a tool continues it
   * @returns {Promise<{ taskId: string, state: "running" | "waiting" | "completed" | "error", text: string, parallel?: number, perCaller?: boolean }>}
   */
  async function resume({ caller, taskId, prompt, background, signal, call }) {
    if (!config.resumeChild) throw toolError("RESUME_DISABLED", "This harness does not let a finished subagent be continued; launch a new one.");
    const pending = allWaiting().find((entry) => entry.name === taskId && entry.caller === String(caller.id));
    if (pending) throw toolError("TASK_WAITING", notStartedText(taskId, { caller: true }));
    const instance = registry.launchedByName?.(taskId) ?? registry.byName(taskId);
    if (!instance || instance.parent !== String(caller.id)) throw toolError("UNKNOWN_TASK", unknownTaskText(taskId));
    if (runningKey.has(instance.session)) throw toolError("TASK_RUNNING", `${taskId} is still working. Wait for its answer, or send it a message with send_message.`);
    const swarm = registry.swarm(instance.swarmId ?? null);
    const key = keyOf(instance, String(caller.id));
    const parallel = swarm?.subagents.parallel ?? Infinity;
    const decision = placeFor({ running: running.get(key)?.size ?? 0, parallel, waiting: queues.get(key)?.length ?? 0, stuck: stuckFor(key, String(caller.id), background) });
    if (!decision.ok) throw toolError(decision.code, decision.message);

    // A continuation in the background waits on a signal of its own: its tool call has returned.
    const waiting = decision.wait && background ? new AbortController() : null;
    const placed = takePlace(
      { key, parallel, session: instance.session, name: taskId, agentId: instance.agentId, label: instance.label, caller: String(caller.id), launchedBy: instance.launchedBy, background, wait: decision.wait },
      waiting?.signal ?? signal,
      call,
    );
    /** Give the subagent its prompt; resolves with `{ next }`, the promise of its next answer (wrapped, not awaited). */
    const go = async (sendSignal) => {
      resumed.add(instance.session);
      lastText.delete(instance.session);
      const next = nextAnswer(instance.session);
      try {
        await ctx.subagents.sendMessage(caller, instance.session, [{ type: "text", text: prompt }], { signal: sendSignal, delivery: "queue" });
      } catch (error) {
        resumed.delete(instance.session);
        finish(instance.session, null);
        throw error;
      }
      return { next };
    };
    if (waiting) {
      placed.then(
        () => go(waiting.signal).catch((error) => tellCaller(String(caller.id), startFailedText(taskId, error?.message ?? String(error)))),
        () => {},
      );
      return { taskId, state: "waiting", text: "", parallel, perCaller };
    }
    await placed;
    const { next: answer } = await go(signal);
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

  /**
   * Stop a launch or continuation that waits for a place, before it starts, as interrupt_agent stops a running one.
   * @param {string} name  the waiting subagent's name
   * @param {string} by  the name of the agent that stops it
   * @returns {boolean}  whether a waiting entry was stopped
   */
  function stopWaiting(name, by) {
    const entry = allWaiting().find((item) => item.name === name);
    if (!entry) return false;
    entry.cancel(toolError("STOPPED_WAITING", stoppedWaitingText(name, by)));
    return true;
  }

  ctx.provide("littlewhaleSubagents", {
    launch,
    resume,
    stopWaiting,
    /** The deepest an agent may launch from, for hiding the launch tool. */
    maxDepth: config.maxDepth,
    depthOf,
    /** Whether a subagent is running now. */
    isRunning: (session) => runningKey.has(String(session)),
    /**
     * The launches and continuations waiting for a place, in the order they were made: their name, agent, label,
     * the session of a continued subagent (a new launch has none yet), and who launched them.
     * @returns {{ name: string, agentId: string, label: string | null, session: string, launchedBy: string, registered: boolean }[]}
     */
    waiting: () => allWaiting().map((entry) => ({ name: entry.name, agentId: entry.agentId, label: entry.label, session: entry.session, launchedBy: entry.launchedBy, registered: Boolean(registry.instanceOf(entry.session)) })),
  });
}
