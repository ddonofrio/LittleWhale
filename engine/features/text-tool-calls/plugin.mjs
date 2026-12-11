// The text-tool-calls feature's Cordis plugin, at the root, so it sees every agent. The gateway transform turns
// calls written as text into tool calls (transforms.mjs); this plugin does the two things that need the runtime.
// A step whose answer holds more calls from text than `maxTextCallsPerStep` (`session/event`) has the calls past
// the limit refused at `tools/pre-execute`, each with Unsloth Studio's note naming every call that did not run. A
// request the server refused because it could not parse the answer as tool calls (`agent/request-error`) is asked
// once more for the same step with tools not enforced (`tool_choice: "none"`, set on the retry's `llm/stream`), so
// the transform reads the answer's text instead.
import { RETRY_FIELD } from "./transforms.mjs";
import { isToolParseRejection, overLimitText, REJECTION_NOTICE, TEXT_CALL_PREFIX } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-text-tool-calls";

/** The bridge, for the retry's request fields. */
export const inject = ["littlewhale"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ maxTextCallsPerStep: number | null }} config
 */
export function apply(ctx, config) {
  const limit = config.maxTextCallsPerStep;
  /** Per session: the calls of the current step refused for the limit (id → note), the step asked again, a pending retry. */
  const sessions = new Map();
  const stateOf = (id) => {
    let state = sessions.get(id);
    if (!state) sessions.set(id, (state = { refused: new Map(), retried: null, retry: false }));
    return state;
  };

  ctx.on("session/event", (session, event) => {
    if (event?.type !== "assistant/message") return;
    const state = stateOf(String(session.id));
    state.refused = new Map();
    if (limit === null || limit === undefined) return;
    const fromText = (event.data?.message?.content ?? []).filter((block) => block?.type === "tool-call" && String(block.id).startsWith(TEXT_CALL_PREFIX));
    if (fromText.length <= limit) return;
    const skipped = fromText.slice(limit);
    const note = overLimitText(skipped.map((block) => ({ name: block.name, arguments: String(block.arguments ?? "") })), limit);
    for (const block of skipped) state.refused.set(String(block.id), note);
  });

  ctx.on("tools/pre-execute", (exec, next) => {
    const note = exec.agent ? sessions.get(String(exec.agent.session.id))?.refused.get(String(exec.callId)) : undefined;
    return note === undefined ? next() : { kind: "deny", reason: note };
  });

  ctx.on("agent/request-error", (payload, next) => {
    const { agent, turn, step, failure } = payload;
    const state = stateOf(String(agent.id));
    const key = `${turn}:${step}`;
    if (!isToolParseRejection(failure) || state.retried === key) return next();
    state.retried = key;
    state.retry = true;
    ctx.littlewhale.emit("notice", { level: "info", feature: "text-tool-calls", text: REJECTION_NOTICE });
    return { kind: "retry" };
  });

  ctx.on("llm/stream", (request, next) => {
    const state = request?.sessionId === undefined ? undefined : sessions.get(String(request.sessionId));
    if (state?.retry) {
      state.retry = false;
      ctx.littlewhale.request(String(request.sessionId), { toolChoice: "none", [RETRY_FIELD]: true });
    }
    return next();
  });

  ctx.on("session/disposed", (session) => sessions.delete(String(session?.id)));
}
