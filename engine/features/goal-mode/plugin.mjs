// The goal-mode feature's Cordis plugin, at the root of a node, beside DeepSeek Harness's goal round driver (its own
// row). It answers the client's `goal` command over the goal service; holds each round's first step for
// `goalRoundDelaySeconds`; follows each round's tool calls in the session log and, once the agent is idle, pauses
// a goal whose rounds made no progress (`goalStallRounds`) or suspends one whose round only armed a wait
// (`goalWaits`), resuming it after the next turn that is not a round; and refuses ask_user_question while a goal
// runs. Its decisions are recorded in the session's log (`plugin:littlewhale/goal-mode`) and reach the client as
// notices.
import { importDsh } from "../../runtime/dsh.mjs";
import { agentOptions } from "../token-budget/agents.mjs";
import { afterRound, armsWait, QUESTION_BLOCKED_TEXT, RECORD, roundOutcome, runGoalCommand, STALL_TEXT, WAITING_TEXT } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-goal-mode";

/** The bridge, DeepSeek Harness's goal service, the live agents, the presets, and the tool registry. */
export const inject = ["littlewhale", "goals", "agents", "agentPresets", "tools"];

/** A command's refusal, with a code the host passes on. */
function refusal(message, code) {
  return Object.assign(new Error(message), { code });
}

/** Whether a message's source is an automatic goal round's. */
function isRound(source) {
  return source?.kind === "goal" && Number(source.round) > 0;
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ table: { options: object, agents: Record<string, object> }, stallRounds: number | null, delaySeconds: number, waits: boolean }} config
 */
export async function apply(ctx, config) {
  const { appendPluginRecord } = await importDsh("core/session/lib/index.js");
  const optionsOf = agentOptions(ctx, config.table);
  /**
   * Per session id: the open turn's tool calls (by call id), whether it is a round, the rounds in a row without
   * progress, what to do once the agent is idle, and whether the goal waits.
   */
  const sessions = new Map();
  const stateOf = (id) => {
    let state = sessions.get(id);
    if (!state) sessions.set(id, (state = { calls: new Map(), round: false, stalls: 0, pending: null, waiting: false }));
    return state;
  };
  const record = (agent, data) => {
    try {
      appendPluginRecord(agent.session, RECORD, data);
    } catch (error) {
      process.stderr.write(`littlewhale-goal-mode: could not record ${data.kind}: ${error?.message ?? error}\n`);
    }
  };
  const tell = (text) => ctx.littlewhale.emit("notice", { level: "info", text, feature: "goal-mode" });
  const bound = (agent) => ({
    get: () => ctx.goals.get(agent),
    create: (request) => ctx.goals.create(agent, request),
    edit: (ref, request) => ctx.goals.edit(agent, ref, request),
    pause: (ref) => ctx.goals.pause(agent, ref),
    resume: (ref) => ctx.goals.resume(agent, ref),
    clear: (ref) => ctx.goals.clear(agent, ref),
  });

  const stop = ctx.littlewhale.command("goal", (params = {}) => {
    const agent = ctx.agents.get(String(params.session ?? ""));
    if (!agent) throw refusal(`No live agent has the session "${params.session}".`, "UNKNOWN_SESSION");
    if (!optionsOf(agent).goals) throw refusal("This agent does not hold goals (goals is off).", "REFUSED");
    const state = stateOf(String(agent.session.id));
    if (params.action === "resume" || params.action === "pause" || params.action === "clear") state.waiting = false;
    if (params.action === "resume") state.stalls = 0;
    try {
      return runGoalCommand(bound(agent), params);
    } catch (error) {
      // DeepSeek Harness's `/goal` answer to a goal error.
      if (error?.code && String(error.code).startsWith("GOAL_") && error.code !== "GOAL_STATE_CORRUPT") {
        return { ok: false, text: `The goal command is not valid for the current state: ${error.message}`, goal: null };
      }
      throw error;
    }
  });
  ctx.effect(() => stop, "littlewhale-goal-mode.command");

  ctx.on("session/event", (session, event) => {
    if (!session || !event) return;
    const id = String(session.id);
    const state = stateOf(id);
    if (event.type === "turn/start") {
      state.calls = new Map();
      state.round = false;
    } else if (event.type === "user/message" && isRound(event.data?.source)) {
      state.round = true;
    } else if (event.type === "tool/call") {
      let args = {};
      try {
        args = JSON.parse(event.data?.arguments ?? "{}") ?? {};
      } catch {
        // Arguments the tool could not read either; the call fails and counts as no progress.
      }
      state.calls.set(String(event.data?.callId), { tool: event.data?.name, ok: false, wait: armsWait(event.data?.name, args) });
    } else if (event.type === "tool/result") {
      const call = state.calls.get(String(event.data?.message?.toolCallId));
      if (call) call.ok = !event.data?.message?.isError;
    } else if (event.type === "turn/end") {
      const agent = ctx.agents.get(id);
      if (!agent || !optionsOf(agent).goals) return;
      if (state.round) {
        const outcome = roundOutcome([...state.calls.values()], { waits: config.waits });
        const next = afterRound(state.stalls, outcome, config.stallRounds);
        state.stalls = next.stalls;
        state.pending = outcome === "wait" ? "wait" : next.pause ? "pause" : null;
      } else if (state.waiting) {
        state.pending = "resume";
      }
    }
  });

  // Once the agent is idle, before the driver reads the goal (it awaits a checkpoint first), apply the round's outcome.
  ctx.on("agent/status", ({ agent, status }) => {
    if (status !== "idle") return;
    const state = sessions.get(String(agent.session.id));
    const pending = state?.pending;
    if (!pending) return;
    state.pending = null;
    const goal = ctx.goals.get(agent);
    if (!goal || goal.phase !== "active") return;
    try {
      if (pending === "pause") {
        ctx.goals.pause(agent, { id: goal.id, revision: goal.revision });
        state.stalls = 0;
        record(agent, { kind: "paused", reason: STALL_TEXT });
        tell(`The goal was paused: ${STALL_TEXT}`);
      } else if (pending === "wait") {
        ctx.goals.disarm(agent);
        state.waiting = true;
        record(agent, { kind: "waiting" });
        tell(WAITING_TEXT);
      } else if (pending === "resume" && goal.activation === "disarmed") {
        state.waiting = false;
        ctx.goals.resume(agent, { id: goal.id, revision: goal.revision });
        record(agent, { kind: "resumed" });
      }
    } catch (error) {
      process.stderr.write(`littlewhale-goal-mode: could not ${pending} the goal: ${error?.message ?? error}\n`);
    }
  });

  ctx.on("agent/disposed", ({ agent }) => sessions.delete(String(agent?.session?.id)));

  // The first step of a round waits goalRoundDelaySeconds, unless the turn is stopped meanwhile.
  if (config.delaySeconds > 0) {
    ctx.on("agent/pre-step", async (payload, next) => {
      if (!(payload.messages ?? []).some((message) => isRound(message?.source))) return next();
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, config.delaySeconds * 1000);
        payload.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          resolve();
        }, { once: true });
      });
      return next();
    });
  }

  // Questions to the user wait while a goal runs.
  ctx.on("tools/pre-execute", (exec, next) => {
    if (exec.name !== "ask_user_question" || !exec.agent) return next();
    let goal;
    try {
      goal = ctx.goals.get(exec.agent);
    } catch {
      goal = undefined;
    }
    if (goal?.phase === "active" && goal.activation === "armed") return { kind: "deny", reason: QUESTION_BLOCKED_TEXT };
    return next();
  });
}
