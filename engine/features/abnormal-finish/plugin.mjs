// The abnormal-finish feature's Cordis plugin, at the root. Around every request an agent's loop makes
// (`llm/stream`, no purpose) it counts what the reply writes and reads its finish (rules.mjs): a reply the content
// filter stopped, and a reply with no usable output, end in a failure with this feature's code; a reply that only
// thought is shown as its answer, or ends as an empty reply, as `reasoningOnlyAnswer` says. On `agent/request-error`,
// registered before the retry features, it ends the turn on the content filter and asks again for an empty reply
// with its own counter per step. Each retry, give-up, promotion, and filtered reply is a
// `plugin:littlewhale/abnormal-finish` record.
import { importDsh } from "../../runtime/dsh.mjs";
import { classify, decide, EMPTY_CODE, INCOMPLETE_RESPONSE_TEXT, PROMOTED_NOTICE, rewrittenFinish } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-abnormal-finish";

/** The bridge, for notices. */
export const inject = ["littlewhale"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/abnormal-finish";

/** A failure as a record holds it. */
const shown = (failure) => ({ code: failure?.code, message: String(failure?.message ?? "").slice(0, 500) });

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ emptyResponseRetries: number | null, reasoningOnlyAnswer: string }} config
 */
export async function apply(ctx, config) {
  const [{ appendPluginRecord }, { LlmError }] = await Promise.all([importDsh("core/session/lib/index.js"), importDsh("llm/llm/lib/index.js")]);

  /** Per session: the step in flight and the empty replies asked for again in it. */
  const sessions = new Map();
  const stateOf = (id) => {
    let state = sessions.get(id);
    if (!state) sessions.set(id, (state = { turn: null, step: null, retries: 0 }));
    return state;
  };
  ctx.on("session/event", (session, event) => {
    if (event?.type !== "step/start") return;
    const state = stateOf(String(session.id));
    Object.assign(state, { turn: event.data?.turn ?? null, step: event.data?.step ?? null, retries: 0 });
  });
  ctx.on("session/disposed", (session) => sessions.delete(String(session?.id)));

  const record = (session, data) => {
    try {
      appendPluginRecord(session, RECORD, data);
    } catch (error) {
      process.stderr.write(`littlewhale-abnormal-finish: could not record ${data.kind}: ${error?.message ?? error}\n`);
    }
  };
  /** The session a request belongs to, for its records; agents are looked up lazily, as the service may be absent. */
  const sessionOf = (id) => ctx.get("agents")?.get?.(id)?.session ?? null;

  ctx.on("llm/stream", (options, next) => {
    if (options?.purpose !== undefined || options?.sessionId === undefined) return next();
    const id = String(options.sessionId);
    return (async function* () {
      const written = { text: "", reasoning: "", calls: 0, usage: null };
      const calls = new Set();
      let last = -1;
      for await (const chunk of next()) {
        if (typeof chunk?.index === "number") last = Math.max(last, chunk.index);
        if (chunk?.type === "text-delta") written.text += chunk.text ?? "";
        else if (chunk?.type === "reasoning-delta") written.reasoning += chunk.text ?? "";
        else if (chunk?.type === "usage") written.usage = chunk.usage ?? null;
        else if ((chunk?.type === "tool-call-delta" || (chunk?.type === "block-start" && chunk.blockType === "tool-call")) && !calls.has(chunk.index)) {
          calls.add(chunk.index);
          written.calls += 1;
        }
        if (chunk?.type !== "finish") {
          yield chunk;
          continue;
        }
        const kind = classify(chunk.reason, written);
        const state = stateOf(id);
        const where = { turn: state.turn, step: state.step };
        if (kind === "reasoning-only" && config.reasoningOnlyAnswer === "promote") {
          // The thought, as written, becomes the reply's text; the adapter's replay metadata no longer matches its blocks.
          const index = last + 1;
          const text = written.reasoning.trim();
          yield { type: "block-start", index, blockType: "text" };
          yield { type: "text-delta", index, text };
          yield { type: "block-end", index, block: { type: "text", text } };
          const session = sessionOf(options.sessionId);
          if (session) record(session, { kind: "promoted", ...where, characters: text.length });
          ctx.littlewhale.emit("notice", { level: "info", feature: "abnormal-finish", text: PROMOTED_NOTICE });
          const { replayState: _replay, ...finish } = chunk;
          yield finish;
          continue;
        }
        const reason = rewrittenFinish(chunk.reason, kind, config.reasoningOnlyAnswer);
        if (!reason) {
          yield chunk;
          continue;
        }
        if (kind === "filtered") {
          const session = sessionOf(options.sessionId);
          if (session) record(session, { kind: "filtered", ...where, failure: shown(chunk.reason.failure) });
        }
        const { replayState: _replay, ...rest } = chunk;
        yield { ...rest, reason };
      }
    })();
  });

  ctx.on(
    "agent/request-error",
    async (payload, next) => {
      const { agent, turn, step, failure } = payload;
      const state = stateOf(String(agent.id));
      const decision = decide(failure, state.retries, config.emptyResponseRetries);
      if (decision.kind === "pass") return next();
      if (decision.kind === "end") return undefined;
      if (decision.kind === "retry") {
        state.retries = decision.retry;
        record(agent.session, { kind: "retry", turn, step, retry: decision.retry, maxRetries: config.emptyResponseRetries, failure: shown(failure) });
        return { kind: "retry" };
      }
      record(agent.session, { kind: "give-up", turn, step, retries: state.retries, failure: shown(failure) });
      // With no retries the reply's own failure ends the turn; after retries, Kilo Code's words for the repeat.
      if (state.retries === 0) return undefined;
      throw LlmError.fromFailure({ message: INCOMPLETE_RESPONSE_TEXT, code: EMPTY_CODE });
    },
    { prepend: true },
  );
}
