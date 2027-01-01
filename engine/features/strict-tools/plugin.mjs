// The strict-tools feature's Cordis plugin, at the root. Before every request an agent's loop makes (`llm/stream`,
// no purpose) that offers a tool LittleWhale describes, it sets the request field `strictTools`, which the gateway
// transform turns into `strict: true` on those tools, unless the model is known not to take them. Under
// `adaptive`, a request with strict tools that a provider refuses with a 400 (`agent/request-error`, before the retry listeners) is sent
// again at once without them; when that request is answered (`session/event`, an assistant message), the model is
// remembered as not taking strict tools for the node's life, a `plugin:littlewhale/strict-tools` record says so,
// and the user is sent a notice. When it is refused too, the failure goes on down the chain and the model's next
// requests are strict again. The rules are rule.mjs.
import { importDsh } from "../../runtime/dsh.mjs";
import { afterAnswer, afterFailure, hasStrictTools, isBadRequest, REFUSED_NOTICE, sendsStrict } from "./rule.mjs";
import { FIELD } from "./transforms.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-strict-tools";

/** The bridge, for the request fields and the notice. */
export const inject = ["littlewhale"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/strict-tools";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ adaptive: boolean }} config  `adaptive`: a refused request is sent again without strict tools
 */
export async function apply(ctx, config) {
  const { appendPluginRecord } = await importDsh("core/session/lib/index.js");
  /** What each route and model is known to take (rule.mjs, `Learned`); absent: nothing yet. */
  const learned = new Map();
  /** Per session: the route and model of its latest request, whether its tools were strict, and the step tried again. */
  const sessions = new Map();
  const keyOf = (provider, model) => `${provider}\n${model}`;

  ctx.on("llm/stream", (options, next) => {
    if (options?.purpose !== undefined || options?.sessionId === undefined) return next();
    const session = String(options.sessionId);
    const key = keyOf(options.provider, options.model);
    const strict = hasStrictTools(options.tools) && sendsStrict(learned.get(key));
    sessions.set(session, { ...sessions.get(session), key, strict });
    if (strict) ctx.littlewhale.request(session, { [FIELD]: true });
    return next();
  });

  // Under `on` nothing is learned: a refusal is a failure like any other.
  if (!config.adaptive) return;

  ctx.on("agent/request-error", (payload, next) => {
    const { agent, turn, step, provider, failure } = payload;
    const session = String(agent.id);
    const sent = sessions.get(session);
    const at = `${turn}:${step}`;
    const key = keyOf(provider, agent.model.current()?.model ?? "");
    if (!sent || sent.key !== key) return next();
    // One try without strict per step, so a step that fails both ways is not tried again and again.
    const strict = sent.strict && sent.tried !== at;
    const result = afterFailure(learned.get(key) ?? null, { session, at, strict, badRequest: isBadRequest(failure) });
    if (result.learned) learned.set(key, result.learned);
    else learned.delete(key);
    if (!result.retry) return next();
    sent.tried = at;
    return { kind: "retry" };
  }, { prepend: true });

  ctx.on("session/event", (session, event) => {
    if (event?.type !== "assistant/message") return;
    const id = String(session.id);
    const key = sessions.get(id)?.key;
    if (key === undefined) return;
    const result = afterAnswer(learned.get(key) ?? null, id);
    if (!result.refused) return;
    learned.set(key, result.learned);
    const [provider, model] = key.split("\n");
    // A session refuses a record written while it publishes another, so this one is written after the event.
    setImmediate(() => {
      try {
        appendPluginRecord(session, RECORD, { kind: "refused", provider, model });
      } catch (error) {
        process.stderr.write(`littlewhale-strict-tools: could not record a refusal: ${error?.message ?? error}\n`);
      }
    });
    ctx.littlewhale.emit("notice", { level: "info", feature: "strict-tools", text: REFUSED_NOTICE });
  });

  ctx.on("session/disposed", (session) => sessions.delete(String(session?.id)));
}
