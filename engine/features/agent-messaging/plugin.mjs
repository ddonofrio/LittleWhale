// The agent-messaging feature's Cordis plugin, at the root of a node. It provides the `littlewhaleMessaging`
// service, through which the agents family's messaging tools reach any instance of the node by name: a message
// steers the target (read at its next step; an idle target starts a turn), list_agents describes every instance,
// wait_agent waits for an agent's next answer, and interrupt_agent stops a target's turn when rules.mjs `canStop`
// allows it. A subagent that waits for a free place (the subagents feature's queue) is listed as waiting, and
// interrupt_agent stops it before it starts. With `notifyParentOfUserSteer`, a user's message to a subagent also
// reaches its parent as a notice.
import { importDsh } from "../../runtime/dsh.mjs";
import { notStartedText, WAITING_STATUS } from "../subagents/rules.mjs";
import { canStop, cannotStopText, deliveredText, goneText, messageHeader, SELF_MESSAGE_TEXT, steerNotice, unknownAgentText, waitTimeout } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-messaging";

/** The live agents, the subagent runtime, and the agent registry. */
export const inject = ["agents", "subagents", "littlewhaleAgents"];

/** The source kind the engine's API gives a user's message to an agent (runtime/live.mjs). */
export const USER_SOURCE = "littlewhale-user";

/** The text of a message's text blocks. */
function textOf(content) {
  return (content ?? []).filter((part) => part?.type === "text").map((part) => part.text).join("\n").trim();
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ notifyParentOfUserSteer: boolean }} config
 */
export async function apply(ctx, config) {
  const { HarnessError, createUserMessage } = await importDsh("llm/llm/lib/index.js");
  const registry = ctx.littlewhaleAgents;
  const toolError = (code, message) => new HarnessError(message, code);
  /** The last answer of each session, by session id. */
  const answers = new Map();
  /** Sessions whose agent ended for good. */
  const ended = new Set();
  /** Waiters for a turn end, by session id. */
  const turnWaiters = new Map();

  const wake = (session) => {
    const waiting = turnWaiters.get(session);
    turnWaiters.delete(session);
    for (const resolve of waiting ?? []) resolve(session);
  };
  const onTurnEnd = (session) => new Promise((resolve) => {
    if (!turnWaiters.has(session)) turnWaiters.set(session, new Set());
    turnWaiters.get(session).add(resolve);
  });

  ctx.on("session/event", (session, event) => {
    const id = String(session.id);
    if (event?.type === "assistant/message") {
      const text = textOf(event.data?.message?.content);
      if (text) answers.set(id, text);
    } else if (event?.type === "turn/end") {
      wake(id);
    }
  });
  ctx.on("agent/disposed", ({ agent }) => {
    ended.add(String(agent.id));
    wake(String(agent.id));
  });

  // A user's message to a subagent is also a notice to its parent.
  ctx.on("agent/inbox/inserted", ({ agent, message }) => {
    if (!config.notifyParentOfUserSteer || message?.source?.kind !== USER_SOURCE) return;
    const instance = registry.instanceOf(agent);
    if (!instance?.parent) return;
    const parent = ctx.agents.get(instance.parent);
    if (!parent) return;
    parent.inject(createUserMessage({ content: [{ type: "text", text: steerNotice(instance.name, textOf(message.content)) }], source: { kind: "littlewhale-steer-notice", summary: `The user messaged ${instance.name}` } }));
  });

  const statusOf = (instance) => {
    if (ended.has(instance.session)) return "finished";
    const agent = ctx.agents.get(instance.session);
    if (!agent) return "finished";
    return agent.status === "running" ? "running" : "idle";
  };
  const entryOf = (instance, caller) => ({
    name: instance.name,
    agentName: registry.agents[instance.agentId]?.name ?? "Agent",
    status: statusOf(instance),
    launchedBy: instance.launchedBy,
    label: instance.label,
    answer: answers.get(instance.session),
    self: instance.session === String(caller?.id),
  });
  const callerOf = (agent) => registry.instanceOf(agent) ?? null;
  /** The launches and continuations waiting for a place, from the subagents feature when it is mounted. */
  const waitingNow = () => ctx.get("littlewhaleSubagents")?.waiting?.() ?? [];

  const target = (name_) => {
    // A subagent waiting for a place has no turn to message or wait on yet, nor, for a new launch, an instance.
    if (waitingNow().some((entry) => entry.name === name_)) throw toolError("NOT_STARTED", notStartedText(name_));
    const instance = registry.byName(name_);
    if (!instance) throw toolError("UNKNOWN_AGENT", unknownAgentText(name_));
    return instance;
  };

  /**
   * Send a message to an instance by name.
   * @param {{ caller: object, to: string, message: string, signal: AbortSignal }} input
   * @returns {Promise<string>}
   */
  async function send({ caller, to, message, signal }) {
    const from = callerOf(caller);
    const instance = target(to);
    if (instance.session === String(caller.id)) throw toolError("SELF_MESSAGE", SELF_MESSAGE_TEXT);
    const sameTree = from && from.tree === instance.tree;
    const live = ctx.agents.get(instance.session);
    if (!live && !sameTree) throw toolError("AGENT_ENDED", goneText(to));
    const status = live?.status === "running" ? "running" : "idle";
    const content = [{ type: "text", text: message }];
    if (sameTree) {
      // Within one subagent tree, DeepSeek Harness delivers, and continues a subagent that is no longer loaded.
      await ctx.subagents.sendMessage(caller, instance.session, content, { signal, delivery: "steer" });
    } else {
      live.steer(createUserMessage({ content: [{ type: "text", text: messageHeader(from?.name ?? "unknown") }, ...content], source: { kind: "littlewhale-agent", sender: String(caller.id), summary: `Message from ${from?.name ?? "an agent"}` } }));
    }
    return deliveredText(to, status);
  }

  /**
   * Every instance of the node, then the launches that wait for a place and have no instance yet.
   * @param {{ caller: object }} input
   */
  function list({ caller }) {
    const waiting = waitingNow();
    const held = new Set(waiting.map((entry) => entry.session));
    const entries = registry.list().map((instance) => ({ ...entryOf(instance, caller), ...(held.has(instance.session) ? { status: WAITING_STATUS } : {}) }));
    const fresh = waiting.filter((entry) => !entry.registered).map((entry) => ({ name: entry.name, agentName: registry.agents[entry.agentId]?.name ?? "Agent", status: WAITING_STATUS, launchedBy: entry.launchedBy, label: entry.label }));
    return [...entries, ...fresh];
  }

  /**
   * Wait until one of the named agents (or, with none named, any agent the caller launched) ends a turn, or the
   * caller receives a message, or the timeout passes.
   * @param {{ caller: object, names?: string[], timeoutMs?: number, signal: AbortSignal }} input
   * @returns {Promise<{ timedOut: boolean, entries: object[] }>}
   */
  async function wait({ caller, names, timeoutMs, signal }) {
    const self = String(caller.id);
    const watched = names?.length ? names.map((name_) => target(name_)) : registry.list().filter((instance) => instance.parent === self);
    if (!watched.length) return { timedOut: false, entries: [] };
    const settled = watched.filter((instance) => statusOf(instance) !== "running");
    if (names?.length && settled.length) return { timedOut: false, entries: settled.map((instance) => entryOf(instance, caller)) };
    const timeout = waitTimeout(timeoutMs);
    let timer;
    let offInbox = () => {};
    const outcome = await Promise.race([
      ...watched.map((instance) => onTurnEnd(instance.session).then(() => ({ timedOut: false, which: instance }))),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve({ timedOut: true }), timeout);
      }),
      new Promise((resolve) => {
        offInbox = ctx.on("agent/inbox/inserted", ({ agent }) => {
          if (String(agent.id) === self) resolve({ timedOut: false });
        });
      }),
      new Promise((_, reject) => {
        if (signal.aborted) reject(signal.reason);
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      }),
    ]).finally(() => {
      clearTimeout(timer);
      offInbox();
    });
    const entries = (outcome.which ? [outcome.which] : watched).map((instance) => entryOf(instance, caller));
    return { timedOut: outcome.timedOut, entries };
  }

  /**
   * Stop the current turn of an instance the caller may stop; its queued messages stay.
   * @param {{ caller: object, name: string }} input
   * @returns {string}
   */
  function interrupt({ caller, name: targetName }) {
    const from = callerOf(caller);
    const swarm = registry.swarm(from?.swarmId ?? null);
    const waiting = waitingNow().find((entry) => entry.name === targetName);
    if (waiting) {
      if (!from || !canStop(from, { name: waiting.name, launchedBy: waiting.launchedBy }, swarm?.subagents ?? { stopOthers: false })) throw toolError("NOT_ALLOWED", cannotStopText(targetName, false));
      ctx.get("littlewhaleSubagents").stopWaiting(targetName, from.name);
      return `Stopped ${targetName} before it started; nothing of it ran.`;
    }
    const instance = target(targetName);
    if (!from || !canStop(from, instance, swarm?.subagents ?? { stopOthers: false })) {
      throw toolError("NOT_ALLOWED", cannotStopText(targetName, instance.launchedBy === null && instance.name !== from?.name));
    }
    const live = ctx.agents.get(instance.session);
    if (!live || live.status !== "running") return `${targetName} is not working; there is nothing to stop.`;
    let ancestor = false;
    for (let cursor = instance; cursor?.parent; cursor = registry.instanceOf(cursor.parent)) {
      if (cursor.parent === String(caller.id)) ancestor = true;
    }
    if (ancestor) ctx.subagents.interrupt(instance.session, { kind: "ancestor", agent: caller });
    else live.cancel({ kind: "user" }, { keepInbox: true });
    return `Stopped ${targetName}'s current turn. Messages queued for it are kept; send_message gives it new work.`;
  }

  ctx.provide("littlewhaleMessaging", { send, list, wait, interrupt });
}
