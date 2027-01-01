// The strict-tools feature's Cordis plugin, at the root. Before every request that offers a tool LittleWhale describes
// (`llm/stream`), an agent's loop's or one a part of the engine makes beside it (runtime/side-request.mjs), it sets the
// request field `strictTools`, which the gateway transform turns into `strict: true` on those tools, unless the model
// is known not to take them. Under `adaptive`, a request with strict tools that a provider refuses with a 400
// (`agent/request-error` or SIDE_ERROR, before the retry listeners) is sent again at once without them; when that
// request is answered (`session/event`, an assistant message, or SIDE_END), the model is remembered as not taking strict
// tools for the node's life, whoever asks it, a `plugin:littlewhale/strict-tools` record says so, and the user is sent a
// notice. When it is refused too, the failure goes on down the chain and the model's next requests are strict again.
// The rules are rule.mjs.
import { importDsh } from "../../runtime/dsh.mjs";
import { SIDE_END, SIDE_ERROR } from "../../runtime/side-request.mjs";
import { afterAnswer, afterFailure, afterGivenUp, hasStrictTools, isBadRequest, REFUSED_NOTICE, sendsStrict, sideSession } from "./rule.mjs";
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
  /** Per session: the route and model of its loop's latest request, whether its tools were strict, and the step tried again. */
  const sessions = new Map();
  /** Per session: the route and model of the latest request with tools made beside its loop, and whether they were strict. */
  const sides = new Map();
  /** The route and model of each side request tried again without strict, by the side request's id. */
  const sideTries = new Map();
  const keyOf = (provider, model) => `${provider}\n${model}`;

  ctx.on("llm/stream", (options, next) => {
    if (options?.sessionId === undefined) return next();
    const side = options.purpose !== undefined;
    const offered = hasStrictTools(options.tools);
    // One without tools is no try of strict tools, and may run beside one that is.
    if (side && !offered) return next();
    const session = String(options.sessionId);
    const key = keyOf(options.provider, options.model);
    const strict = offered && sendsStrict(learned.get(key));
    if (side) sides.set(session, { key, strict });
    else sessions.set(session, { ...sessions.get(session), key, strict });
    if (strict) ctx.littlewhale.request(session, { [FIELD]: true });
    return next();
  });

  // Under `on` nothing is learned: a refusal is a failure like any other.
  if (!config.adaptive) return;

  /** Keep what a rule learned of a model. */
  const learn = (key, value) => (value ? learned.set(key, value) : learned.delete(key));

  /** Read an answer; when it was the try's, the model takes no strict tools, which the session and the user are told. */
  const answered = (session, asker, key) => {
    const result = afterAnswer(learned.get(key) ?? null, asker);
    if (!result.refused) return;
    learn(key, result.learned);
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
  };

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
    learn(key, result.learned);
    if (!result.retry) return next();
    sent.tried = at;
    return { kind: "retry" };
  }, { prepend: true });

  // An agent's request was answered: its answer was committed as an assistant message.
  ctx.on("session/event", (session, event) => {
    if (event?.type !== "assistant/message") return;
    const id = String(session.id);
    const key = sessions.get(id)?.key;
    if (key !== undefined) answered(session, id, key);
  });

  ctx.on(SIDE_ERROR, ({ asker, provider, model, tools, failure }, next) => {
    const sent = sides.get(String(asker.session.id));
    const key = keyOf(provider, model);
    if (!hasStrictTools(tools) || sent?.key !== key) return next();
    // One try without strict per side request, as per step of a loop.
    const strict = sent.strict && !sideTries.has(asker.id);
    const result = afterFailure(learned.get(key) ?? null, { session: sideSession(asker.id), at: asker.id, strict, badRequest: isBadRequest(failure) });
    learn(key, result.learned);
    if (!result.retry) return next();
    sideTries.set(asker.id, key);
    return { kind: "retry" };
  }, { prepend: true });

  ctx.on(SIDE_END, ({ asker, answered: wasAnswered }) => {
    const key = sideTries.get(asker.id);
    if (key === undefined) return;
    sideTries.delete(asker.id);
    if (wasAnswered) answered(asker.session, sideSession(asker.id), key);
    else learn(key, afterGivenUp(learned.get(key), sideSession(asker.id)));
  });

  ctx.on("session/disposed", (session) => {
    sessions.delete(String(session?.id));
    sides.delete(String(session?.id));
  });
}
