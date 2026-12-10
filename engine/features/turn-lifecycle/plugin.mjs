// The turn-lifecycle feature's Cordis plugin, at the root, so it sees every agent. It applies rule.mjs through
// DeepSeek Harness's hooks: a user's message that reaches a working agent (`agent/inbox/inserted`) joins its turn at
// the next step, waits for the next turn, or supersedes the turn (`agent/pre-step` refuses the turn's next step and
// records why); the first step after a turn that was closed as interrupted gets the resumption notice; a user's message dismisses the agent's
// open question (`tools/execute` gives the call a signal of its own, `tools/post-execute` words its result); after a
// turn the user stopped (`session/event`), the agent's background jobs are stopped and its kept queue is taken up.
// It provides `littlewhaleCancelPolicy`, which tells the runtime's `stop` whether a stop keeps the agent's queue.
// The commands `queue`, `unqueue`, and `promote` show and change an agent's queue.
import { importDsh } from "../../runtime/dsh.mjs";
import {
  DISMISSED_TEXT, incomingAction, lastTurnInterrupted, isUserPrompt, JOB_STOP_REASON, jobsToStop, locate, QUESTION_TOOL, queueAfterStop, queueOf, RESUME_NOTICE,
  quietsNotice, stoppedByUser, SUPERSEDED_REASON, withNotice,
} from "./rule.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-turn-lifecycle";

/** The bridge (records, commands) and the live agents. */
export const inject = ["littlewhale", "agents"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/turn-lifecycle";

/** The source of the messages this feature adds. */
const SOURCE = { kind: "littlewhale-turn-lifecycle", form: "notice" };

/** Write a diagnostic line to stderr; stdout carries the SDK protocol. */
function warn(message) {
  process.stderr.write(`littlewhale-turn-lifecycle: ${message}\n`);
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ options: { incomingMessages: string, resumeNotice: boolean, promptDismissesQuestion: boolean, cancelKeepsQueue: boolean, cancelStopsJobs: boolean } }} config
 */
export async function apply(ctx, config) {
  const [{ createUserMessage }, { appendPluginRecord }] = await Promise.all([importDsh("llm/llm/lib/index.js"), importDsh("core/session/lib/index.js")]);
  const options = config.options;
  /** Sessions whose current turn a newer message supersedes. */
  const superseding = new Set();
  /** Sessions whose queue is taken up once they are idle. */
  const toWake = new Set();
  /** Per session: the open questions' own abort controllers, by call id. */
  const questions = new Map();
  /** Calls whose question the user dismissed. */
  const dismissed = new Set();
  /** Per session: how many completion notices of jobs a stop ended are still to come. */
  const quiet = new Map();
  /** Per session: those notices, held until the user's next message. */
  const heldNotices = new Map();

  /**
   * Whether the turn before the current one was closed as interrupted: DeepSeek Harness closes a dead runtime's open
   * turn so when the session is continued, seeding the closers without publishing them as events.
   */
  const resumesInterrupted = (session) => {
    const events = session.ownEvents();
    for (let index = events.length - 1; index >= 0; index--) {
      if (events[index].type === "turn/end") return lastTurnInterrupted(events[index]);
    }
    return false;
  };

  const inboxOf = (agent) => ({ "next-turn": agent.inbox.nextTurn, "next-step": agent.inbox.nextStep });

  /** Move a pending message to the end of the next-step list, where the turn's next step takes it up. */
  const joinTurn = (agent, id) => {
    const where = locate(inboxOf(agent), id);
    if (!where || where.list !== "next-turn") return;
    try {
      const removed = agent.inbox.splice("next-turn", where.index, 1, []);
      agent.inbox.splice("next-step", agent.inbox.nextStep.length, 0, removed);
    } catch (error) {
      warn(`could not move a message into the current turn: ${error?.message ?? error}`);
    }
  };

  /** Take up an idle agent's kept queue: put each message back in order, the last one waking the agent. */
  const wake = (agent) => {
    const steps = agent.inbox.splice("next-step", 0, agent.inbox.nextStep.length, []);
    const turns = agent.inbox.splice("next-turn", 0, agent.inbox.nextTurn.length, []);
    const all = [...steps.map((message) => ["next-step", message]), ...turns.map((message) => ["next-turn", message])];
    all.forEach(([list, message], index) => agent.send(message, list, index === all.length - 1));
  };

  ctx.on("agent/inbox/inserted", ({ agent, message }) => {
    const id = String(agent.session.id);
    const running = agent.status === "running";
    if (quietsNotice({ message, running, expected: quiet.get(id) ?? 0 })) {
      // The notice of a job the user's stop ended does not wake the agent: taken out before the wake claims it, so
      // the woken turn finds nothing to do and ends without a model call, and held for the user's next message.
      quiet.set(id, quiet.get(id) - 1);
      const where = locate(inboxOf(agent), message.id);
      if (where) {
        agent.inbox.splice(where.list, where.index, 1, []);
        if (!heldNotices.has(id)) heldNotices.set(id, []);
        heldNotices.get(id).push(message);
      }
      return;
    }
    if (isUserPrompt(message) && heldNotices.has(id)) {
      const held = heldNotices.get(id);
      heldNotices.delete(id);
      for (const notice of held) agent.inject(createUserMessage({ content: notice.content, source: notice.source }));
    }
    if (running && options.promptDismissesQuestion && isUserPrompt(message)) {
      for (const [callId, controller] of questions.get(id) ?? []) {
        dismissed.add(callId);
        controller.abort(new Error(DISMISSED_TEXT));
      }
    }
    const action = incomingAction({ policy: options.incomingMessages, message, running });
    if (action === "join-turn") queueMicrotask(() => joinTurn(agent, message.id));
    else if (action === "supersede") superseding.add(id);
  });

  ctx.on("agent/pre-step", async (payload, next) => {
    const id = String(payload.agent.session.id);
    if (payload.step === 1) {
      superseding.delete(id);
      if (options.resumeNotice && resumesInterrupted(payload.agent.session)) {
        const decision = await next();
        if (decision.kind !== "enter") return decision;
        const notice = createUserMessage({ content: [{ type: "text", text: RESUME_NOTICE }], source: { ...SOURCE, summary: "Task resumption" } });
        return { ...decision, messages: withNotice(decision.messages, notice) };
      }
      return next();
    }
    if (superseding.delete(id)) {
      try {
        appendPluginRecord(payload.agent.session, RECORD, { kind: "superseded", turn: payload.turn, step: payload.step, turnEnd: { reason: SUPERSEDED_REASON } });
      } catch (error) {
        warn(`could not record the superseded turn: ${error?.message ?? error}`);
      }
      // A refused step ends the loop's driver without taking up the queue: the newer message is woken once idle.
      toWake.add(id);
      return { kind: "reject" };
    }
    return next();
  });

  ctx.on("session/event", (session, event) => {
    if (event?.type !== "turn/end") return;
    const id = String(session.id);
    const reason = event.data?.reason;
    if (!stoppedByUser(reason)) return;
    // Not inside the log's own publication: the stop's consequences run once this append has settled.
    setImmediate(() => {
      const agent = ctx.agents.get(id);
      if (options.cancelStopsJobs) {
        const jobs = ctx.get("jobs");
        try {
          for (const job of jobsToStop(jobs?.list(session.id) ?? [])) {
            quiet.set(id, (quiet.get(id) ?? 0) + 1);
            jobs.kill(job, session.id, JOB_STOP_REASON);
          }
        } catch (error) {
          warn(`could not stop the jobs of ${id}: ${error?.message ?? error}`);
        }
      }
      if (!agent) return;
      // Messages steered into the stopped turn stay for whenever the agent is next woken; queued ones wake it.
      const pending = agent.inbox.nextTurn.length;
      if (queueAfterStop({ keepQueue: options.cancelKeepsQueue, pending }) !== "wake") return;
      if (agent.status === "idle") wake(agent);
      else toWake.add(id);
    });
  });

  ctx.provide("littlewhaleCancelPolicy", {
    /** Whether a stop by the user keeps the agent's queued messages (the runtime clears them otherwise). */
    keepQueue: () => options.cancelKeepsQueue,
  });

  ctx.on("agent/status", ({ agent, status }) => {
    const id = String(agent.session.id);
    if (status !== "idle" || !toWake.delete(id)) return;
    setImmediate(() => {
      if (agent.status === "idle" && agent.inbox.hasPending) wake(agent);
    });
  });

  // An open question gets a signal of its own, so that a new message can dismiss it without stopping the turn.
  ctx.on("tools/execute", async (exec, next) => {
    if (!options.promptDismissesQuestion || exec.name !== QUESTION_TOOL || !exec.agent) return next();
    const id = String(exec.agent.session.id);
    const callId = String(exec.callId);
    const controller = new AbortController();
    if (!questions.has(id)) questions.set(id, new Map());
    questions.get(id).set(callId, controller);
    const upstream = exec.signal;
    exec.signal = AbortSignal.any([upstream, controller.signal]);
    try {
      return await next();
    } finally {
      exec.signal = upstream;
      questions.get(id)?.delete(callId);
    }
  });
  ctx.on("tools/post-execute", (exec, result, next) => {
    if (!dismissed.delete(String(exec.callId))) return next();
    return { kind: "block", feedback: [{ type: "text", text: DISMISSED_TEXT }] };
  });

  ctx.on("agent/disposed", ({ agent }) => {
    const id = String(agent.session.id);
    superseding.delete(id);
    toWake.delete(id);
    questions.delete(id);
    quiet.delete(id);
    heldNotices.delete(id);
  });

  const agentOf = (session) => {
    const agent = ctx.agents.get(String(session ?? ""));
    if (!agent) throw Object.assign(new Error(`No agent of this node runs the session ${session}; pass { session } with node.session or an agent's session.`), { code: "UNKNOWN_SESSION" });
    return agent;
  };
  const offs = [
    ctx.littlewhale.command("queue", ({ session }) => ({ queue: queueOf(inboxOf(agentOf(session))) })),
    ctx.littlewhale.command("unqueue", ({ session, id }) => ({ removed: agentOf(session).inbox.remove(id) })),
    ctx.littlewhale.command("promote", ({ session, id }) => {
      const agent = agentOf(session);
      const where = locate(inboxOf(agent), id);
      if (!where || where.list !== "next-turn") return { promoted: false };
      // A promoted message is steered: it enters the current turn at its next step, and wakes an idle agent.
      const [message] = agent.inbox.splice("next-turn", where.index, 1, []);
      agent.steer(message);
      return { promoted: true };
    }),
  ];
  ctx.effect(() => () => {
    for (const off of offs) off();
  }, "littlewhale-turn-lifecycle.commands");
}
