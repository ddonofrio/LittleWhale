// The output-cut-recovery feature's Cordis plugin, at the root. Around every request an agent's loop makes
// (`llm/stream`, no purpose) it joins the step's attempts (stream.mjs): when an attempt ends on its token limit,
// the rules (rules.mjs) say whether to retry a cut thought with thinking off, continue a cut answer, or leave it.
// A continuation is a new model call through `ctx.llm.stream`, with the step's request and the messages the rules
// add, the gateway's `prefill` field for a prefilled answer, and this feature's field that turns thinking off
// (transforms.mjs); it is sent only when its prompt fits in the window. Each continuation, and each reply left cut,
// is a `plugin:littlewhale/output-cut-recovery` record; a reply left cut is reported with a notice, and a thought
// exhausted after its retries gives the turn's answer through a `turnEnd` record (host/answer.mjs).
//
// A reply the window cut, whatever it was writing, has no room to go on in. When the compaction-triggers feature can
// compact the agent, it does so at once, and the request ends in a failure of this feature's (WINDOW_CUT_CODE), which
// `agent/request-error` answers with a retry: the loop builds the step's request again from the compacted context,
// and this feature adds to it the text the reply had written and what the model is told (`resumes`). The cut attempt,
// with a tool call that never ran, stays in the log and out of the context. When that request fails, what it adds is
// kept for the loop's next retry, so a provider that is away for a while changes nothing of it.
import { importDsh } from "../../runtime/dsh.mjs";
import { isOverflow } from "../compaction-triggers/rules.mjs";
import { modelLimits } from "../output-token-cap/models.mjs";
import { estimatedRoom } from "../output-token-cap/rule.mjs";
import { textTokens } from "../token-budget/estimate.mjs";
import { continuationMessages, cutByWindow, decideCut, decideWindowCut, leavesMoreRoom, reportOf, WINDOW_CUT_CODE, WINDOW_CUT_MESSAGE } from "./rules.mjs";
import { after, joinAttempts } from "./stream.mjs";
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

/** On a request that asks for a step again after its reply was cut by the window: what the step had come to. */
const RESUMED = Symbol.for("littlewhale.output-cut-recovery.resumed");

/**
 * What a step cut by the window had come to, for the request that asks for it again.
 * @typedef {object} Resume
 * @property {number} turn
 * @property {number} step
 * @property {string} text  the text the step had written, which its reply keeps
 * @property {{ role: "assistant" | "user", text: string }[]} added  the messages the request adds after the session's
 * @property {{ role: "assistant" | "user", text: string }[]} thought  those of them a cut thought left, which later requests keep
 * @property {number} continued  the continuations the step has used
 * @property {number} prompt  the prompt's tokens after the compaction
 * @property {string | null} prefill  the partial answer, when it is continued by prefill
 */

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
  /** Steps to ask for again after a compaction, by session: set when a request ends, taken by the loop's retry. */
  const resumes = new Map();

  ctx.on("session/event", (session, event) => {
    const id = String(session.id);
    if (event?.type === "step/start") {
      positions.set(id, { turn: event.data?.turn ?? null, step: event.data?.step ?? null });
      // A step after the one that was left cut: the turn goes on, and that step's report is not the turn's answer.
      endings.delete(id);
      resumes.delete(id);
    }
  });
  ctx.on("session/disposed", (session) => {
    const id = String(session?.id);
    positions.delete(id);
    endings.delete(id);
    prefills.delete(id);
    resumes.delete(id);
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

  /** What cut a request's reply: the window or its cap, with both. */
  async function cutOf(agent, options, usage) {
    const session = String(agent.id);
    let window = null;
    try {
      window = (await modelLimits(ctx.llm, config.models, options)).window;
    } catch {
      window = null;
    }
    const caps = ctx.get("littlewhaleOutputTokenCap");
    const cap = caps?.last?.(session) ?? null;
    return { byWindow: cutByWindow({ usage, window, cap, capIsRoom: caps?.isRoom?.(session) ?? false }), window, cap };
  }

  /**
   * After a reply the window cut: compact the agent and leave what the step had come to for the loop's retry.
   * @returns {Promise<"resumed" | "no-room" | null>}  `no-room` when asking again would end the same way; null when the agent's context is not compacted
   */
  async function compactAndResume(agent, options, { plan, output, thought, continued, prompt }) {
    const at = positions.get(String(agent.id));
    const triggers = ctx.get("littlewhaleCompactionTriggers");
    if (!at || !triggers?.compactForReply) return null;
    const compacted = await triggers.compactForReply(agent, { turn: at.turn, step: at.step, signal: options.signal });
    if (!compacted) return null;
    if (!leavesMoreRoom({ before: prompt, after: compacted.after })) return "no-room";
    const messages = continuationMessages(plan, output);
    const kept = plan.kind === "thought" ? messages : thought;
    const added = plan.kind === "thought" ? messages : [...thought, ...messages];
    const prefill = plan.kind === "answer" && plan.mode === "prefill" ? output.text : null;
    const room = await roomLeft(agent, { ...options, messages: [...agent.session.deriveMessages(), ...added.map((item) => messageOf(item, options))] }, prefill);
    if (room !== null && room <= 0) return "no-room";
    resumes.set(String(agent.id), { ...at, text: output.text, added, thought: kept, continued: continued + 1, prompt: compacted.after, prefill });
    record(agent, {
      kind: "continued",
      what: plan.kind,
      ...(plan.kind === "answer" ? { mode: plan.mode } : {}),
      continuation: continued + 1,
      compacted: true,
      ...(kept.length ? { thinking: false } : {}),
      messages: added,
      ...(prefill ? { prefill: prefill.length } : {}),
    });
    return "resumed";
  }

  /** Leave a cut reply as it is: record it, tell the client, and keep the turn's answer for a thought exhausted. */
  async function leave(agent, { why, output, cut }) {
    const session = String(agent.id);
    const report = reportOf({ output, why, ...cut });
    record(agent, { kind: "left-cut", why, text: output.text.length, reasoning: output.reasoning.length, calls: output.calls });
    if (!report) return;
    ctx.littlewhale.emit("notice", { level: "warn", feature: "output-cut-recovery", text: report.notice });
    if (report.answer !== null) endings.set(session, { turn: positions.get(session)?.turn ?? null, text: report.answer });
  }

  /** The room a continuation leaves, its prefill priced; null when it cannot be told. */
  async function roomLeft(agent, request, prefill) {
    const session = String(agent.id);
    if (prefill) prefills.set(session, prefill);
    try {
      return await roomOf(agent, request, prefill);
    } catch {
      return null;
    } finally {
      prefills.delete(session);
    }
  }

  /** A step's request without what turns thinking on: the adapter would turn a named reasoning effort back into it. */
  const withoutEffort = ({ reasoningEffort: _effort, ...rest }) => rest;

  /** Send a continuation, with the request fields it needs; its prefill is priced until its stream ends. */
  function send(session, request, { prefill, thinkingOff }) {
    if (prefill) prefills.set(session, prefill);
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
  }

  /** The stream of a resumed request, which leaves what it resumes for the next try when the request itself failed. */
  async function* keptOnFailure(session, resume, stream) {
    for await (const chunk of stream) {
      const failure = chunk?.type === "finish" && chunk.reason?.kind === "error" ? chunk.reason.failure : null;
      // A reply the window cut again has left its own; a prompt too long is compacted for, and asked for anew.
      if (failure && failure.code !== WINDOW_CUT_CODE && !isOverflow(failure)) resumes.set(session, resume);
      yield chunk;
    }
  }

  // The loop's retry of a step the window cut, sent with what the step had come to. It is a request of its own, which
  // passes every listener below as any other, so nothing else sees the one it replaces.
  ctx.on(
    "llm/stream",
    (options, next) => {
      const session = options?.sessionId === undefined ? null : String(options.sessionId);
      const resume = options?.purpose === undefined && session ? resumes.get(session) : undefined;
      if (!resume) return next();
      resumes.delete(session);
      const agent = ctx.agents.get(options.sessionId);
      const thinkingOff = resume.thought.length > 0;
      const request = { ...(thinkingOff ? withoutEffort(options) : options), messages: [...options.messages, ...resume.added.map((item) => messageOf(item, options))], [RESUMED]: resume };
      return agent ? keptOnFailure(session, resume, send(session, request, { prefill: resume.prefill, thinkingOff })) : next();
    },
    { prepend: true },
  );

  ctx.on(
    "agent/request-error",
    ({ agent, failure }, next) => (failure?.code === WINDOW_CUT_CODE && resumes.has(String(agent.id)) ? { kind: "retry" } : next()),
    { prepend: true },
  );

  ctx.on("llm/stream", (options, next) => {
    if (options?.purpose !== undefined || options?.sessionId === undefined || options[CONTINUATION]) return next();
    const agent = ctx.agents.get(options.sessionId);
    if (!agent) return next();
    const session = String(options.sessionId);
    /** @type {Resume | null} */
    const resumed = options[RESUMED] ?? null;
    let continued = resumed?.continued ?? 0;
    /** The thought's progress and the act-now message, once a thought was retried; later requests keep them. */
    let thought = resumed?.thought ?? [];
    /** The step's own messages, without those a resumed request added. */
    const own = resumed ? options.messages.slice(0, options.messages.length - resumed.added.length) : options.messages;
    return joinAttempts(resumed ? after(resumed.text, next()) : next(), async ({ finish, usage, output }) => {
      if (finish.reason?.kind !== "max-tokens") return null;
      const cut = await cutOf(agent, options, usage);
      const again = cut.byWindow ? decideWindowCut({ output, continued, limit: config.lengthContinuations, answerContinuation: config.answerContinuation }) : null;
      const outcome = again && again.kind !== "stop" ? await compactAndResume(agent, options, { plan: again, output, thought, continued, prompt: resumed?.prompt ?? null }) : null;
      if (outcome === "no-room") {
        await leave(agent, { why: "no-room", output, cut });
        return null;
      }
      if (outcome === "resumed") {
        return { finish: { type: "finish", reason: { kind: "error", failure: { code: WINDOW_CUT_CODE, message: WINDOW_CUT_MESSAGE } } } };
      }
      const plan = decideCut({ output, continued, limit: config.lengthContinuations, answerContinuation: config.answerContinuation });
      if (plan.kind === "stop") {
        await leave(agent, { why: plan.why, output, cut });
        return null;
      }
      const added = plan.kind === "thought" ? continuationMessages(plan, output) : [...thought, ...continuationMessages(plan, output)];
      const prefill = plan.kind === "answer" && plan.mode === "prefill" ? output.text : null;
      const thinkingOff = plan.kind === "thought" || thought.length > 0;
      // A retry of a cut thought names no reasoning effort; the gateway's transform turns thinking off (transforms.mjs).
      const request = { ...(thinkingOff ? withoutEffort(options) : options), messages: [...own, ...added.map((item) => messageOf(item, options))], [CONTINUATION]: true };
      const room = await roomLeft(agent, request, prefill);
      if (room !== null && room <= 0) {
        await leave(agent, { why: "no-room", output, cut });
        return null;
      }
      continued += 1;
      if (plan.kind === "thought") thought = added;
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
      return send(session, request, { prefill, thinkingOff });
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
