// The output-cut-recovery feature's Cordis plugin, at the root. Around every request an agent's loop makes
// (`llm/stream`, no purpose) it joins the step's attempts (stream.mjs): when an attempt ends on its token limit,
// the rules (rules.mjs) say whether to retry a cut thought with thinking off, continue a cut answer, or leave it.
// A continuation is a new model call through `ctx.llm.stream`, with the step's request and the messages the rules
// add, the gateway's `prefill` field for a prefilled answer, and this feature's field that turns thinking off
// (transforms.mjs); it is sent only when its prompt fits in the window. Each continuation, and each reply left cut,
// is a `plugin:littlewhale/output-cut-recovery` record; a reply left cut is reported with a notice, and a thought
// exhausted after its retries gives the turn's answer through a `turnEnd` record (host/answer.mjs).
import { importDsh } from "../../runtime/dsh.mjs";
import { modelLimits } from "../output-token-cap/models.mjs";
import { estimatedRoom } from "../output-token-cap/rule.mjs";
import { textTokens } from "../token-budget/estimate.mjs";
import { continuationMessages, cutByWindow, decideCut, reportOf } from "./rules.mjs";
import { joinAttempts } from "./stream.mjs";
import { FIELD } from "./transforms.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-output-cut-recovery";

/** The bridge (request fields, notices), the model runtime (continuations, windows), the agents. */
export const inject = ["littlewhale", "llm", "agents"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/output-cut-recovery";

/** The source of the user messages a continuation sends. */
const SOURCE = { kind: "littlewhale-output-cut-recovery", form: "notice" };

/** Marks a request this feature sent, so its own listener lets it through; a copy of the request keeps it. */
const CONTINUATION = Symbol.for("littlewhale.output-cut-recovery.continuation");

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ lengthContinuations: number | null, answerContinuation: string, models: Record<string, { contextWindow: number | null, maxOutput: number | null, catalog: boolean }> }} config
 */
export async function apply(ctx, config) {
  const [{ createAssistantMessage, createUserMessage }, { appendPluginRecord }] = await Promise.all([importDsh("llm/llm/lib/index.js"), importDsh("core/session/lib/index.js")]);

  /** Each session's turn and step, followed from its log. */
  const positions = new Map();
  /** A turn's answer to give when the turn ends, by session: a thought exhausted after its retries. */
  const endings = new Map();
  /** The prefilled answer of each session's continuation in flight, which the token budget prices. */
  const prefills = new Map();

  ctx.on("session/event", (session, event) => {
    const id = String(session.id);
    if (event?.type === "step/start") {
      positions.set(id, { turn: event.data?.turn ?? null, step: event.data?.step ?? null });
      // A step after the one that was left cut: the turn goes on, and that step's report is not the turn's answer.
      endings.delete(id);
    }
  });
  ctx.on("session/disposed", (session) => {
    const id = String(session?.id);
    positions.delete(id);
    endings.delete(id);
    prefills.delete(id);
  });

  // The token budget prices a prefilled answer, which the gateway adds to the request after it is measured.
  const priced = new WeakSet();
  const removers = [];
  ctx.effect(() => () => {
    for (const remove of removers.splice(0)) remove();
  }, "littlewhale-output-cut-recovery.pricing");
  const budgetOf = () => {
    const budget = ctx.get("littlewhaleTokenBudget");
    if (budget?.addition && !priced.has(budget)) {
      priced.add(budget);
      removers.push(budget.addition((agent, _messages, estimator) => {
        const text = prefills.get(String(agent.id));
        return text ? textTokens(text, estimator) : 0;
      }));
    }
    return budget;
  };

  const record = (agent, data) => {
    try {
      appendPluginRecord(agent.session, RECORD, { ...positions.get(String(agent.id)), ...data });
    } catch (error) {
      process.stderr.write(`littlewhale-output-cut-recovery: could not record ${data.kind}: ${error?.message ?? error}\n`);
    }
  };

  /** A message of the continuation's request. */
  const messageOf = ({ role, text }, options) =>
    role === "assistant"
      ? createAssistantMessage({ content: [{ type: "text", text }], source: { provider: options.provider, model: options.model } })
      : createUserMessage({ content: [{ type: "text", text }], source: { ...SOURCE, summary: text.slice(0, 100) } });

  /** The room a continuation's prompt leaves in the window: the token budget's, or an estimate; null when unknown. */
  async function roomOf(agent, request, prefill) {
    const messages = prefill ? [...request.messages, messageOf({ role: "assistant", text: prefill }, request)] : request.messages;
    const budget = budgetOf();
    if (budget?.reply) {
      try {
        // The budget prices the prefill through its addition, set before this is called.
        return (await budget.reply(agent, request, request.signal)).room;
      } catch {
        // Fall through to the estimate.
      }
    }
    const { window } = await modelLimits(ctx.llm, config.models, request);
    return estimatedRoom({ window, messages, tools: request.tools });
  }

  /** Leave a cut reply as it is: record it, tell the client, and keep the turn's answer for a thought exhausted. */
  async function leave(agent, options, { why, output, usage }) {
    const session = String(agent.id);
    let window = null;
    try {
      window = (await modelLimits(ctx.llm, config.models, options)).window;
    } catch {
      window = null;
    }
    const cap = ctx.get("littlewhaleOutputTokenCap")?.last?.(session) ?? null;
    const report = reportOf({ output, why, byWindow: cutByWindow({ usage, window, cap }), window, cap });
    record(agent, { kind: "left-cut", why, text: output.text.length, reasoning: output.reasoning.length, calls: output.calls });
    if (!report) return;
    ctx.littlewhale.emit("notice", { level: "warn", feature: "output-cut-recovery", text: report.notice });
    if (report.answer !== null) endings.set(session, { turn: positions.get(session)?.turn ?? null, text: report.answer });
  }

  ctx.on("llm/stream", (options, next) => {
    if (options?.purpose !== undefined || options?.sessionId === undefined || options[CONTINUATION]) return next();
    const agent = ctx.agents.get(options.sessionId);
    if (!agent) return next();
    const session = String(options.sessionId);
    let continued = 0;
    /** The thought's progress and the act-now message, once a thought was retried; later requests keep them. */
    let thought = [];
    return joinAttempts(next(), async ({ finish, usage, output }) => {
      if (finish.reason?.kind !== "max-tokens") return null;
      const plan = decideCut({ output, continued, limit: config.lengthContinuations, answerContinuation: config.answerContinuation });
      if (plan.kind === "stop") {
        await leave(agent, options, { why: plan.why, output, usage });
        return null;
      }
      const added = plan.kind === "thought" ? continuationMessages(plan, output) : [...thought, ...continuationMessages(plan, output)];
      const prefill = plan.kind === "answer" && plan.mode === "prefill" ? output.text : null;
      const thinkingOff = plan.kind === "thought" || thought.length > 0;
      // A retry of a cut thought names no reasoning effort, which the adapter would turn back into thinking; the
      // gateway's transform turns thinking off (transforms.mjs).
      const { reasoningEffort: _effort, ...withoutEffort } = options;
      const request = { ...(thinkingOff ? withoutEffort : options), messages: [...options.messages, ...added.map((item) => messageOf(item, options))], [CONTINUATION]: true };
      if (prefill) prefills.set(session, prefill);
      let room;
      try {
        room = await roomOf(agent, request, prefill);
      } catch {
        room = null;
      }
      if (room !== null && room <= 0) {
        prefills.delete(session);
        await leave(agent, options, { why: "no-room", output, usage });
        return null;
      }
      continued += 1;
      if (plan.kind === "thought") thought = continuationMessages(plan, output);
      record(agent, {
        kind: "continued",
        what: plan.kind,
        ...(plan.kind === "answer" ? { mode: plan.mode } : {}),
        continuation: continued,
        ...(thinkingOff ? { thinking: false } : {}),
        messages: added,
        ...(prefill ? { prefill: prefill.length } : {}),
        ...(usage ? { usage } : {}),
      });
      const fields = {};
      if (prefill) fields.prefill = prefill;
      if (thinkingOff) fields[FIELD] = { thinking: false };
      if (Object.keys(fields).length) ctx.littlewhale.request(session, fields);
      const stream = ctx.llm.stream(request);
      return (async function* () {
        try {
          yield* stream;
        } finally {
          prefills.delete(session);
        }
      })();
    });
  });

  ctx.on("agent/turn-stopping", ({ agent, turn }) => {
    const id = String(agent.id);
    const ending = endings.get(id);
    if (!ending) return;
    endings.delete(id);
    if (ending.turn !== null && ending.turn !== turn) return;
    record(agent, { kind: "exhausted", turn, turnEnd: { reason: "max-tokens", text: ending.text } });
  });
}
