// The provider-connections feature's Cordis plugin, at the root. When a provider rejects a request because of the
// name of its output cap (`max_tokens` or `max_completion_tokens`), it sends the request again, once, with the
// other name, and every later request to that model uses it (transforms.mjs). Registered before the retry
// listeners; every other failure goes on down the chain. A refit is a `plugin:littlewhale/provider-connections`
// record.
import { importDsh } from "../../runtime/dsh.mjs";
import { tokenFieldRefit } from "./rule.mjs";
import { FIELD } from "./transforms.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-provider-connections";

/** The bridge, for the request fields. */
export const inject = ["littlewhale"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/provider-connections";

/** @param {import("@deepseek-ai/cordis").Context} ctx */
export async function apply(ctx) {
  const { appendPluginRecord } = await importDsh("core/session/lib/index.js");
  /** The output cap's name each route and model takes, once learned. */
  const tokenFields = new Map();
  const key = (provider, model) => `${provider}\n${model}`;

  ctx.on("llm/stream", (options, next) => {
    const field = options?.sessionId === undefined ? undefined : tokenFields.get(key(options.provider, options.model));
    if (field) ctx.littlewhale.request(String(options.sessionId), { [FIELD]: field });
    return next();
  });

  ctx.on("agent/request-error", (payload, next) => {
    const { agent, turn, step, provider, failure } = payload;
    const refit = tokenFieldRefit(failure);
    const model = agent.model.current()?.model ?? "";
    if (!refit || tokenFields.has(key(provider, model))) return next();
    tokenFields.set(key(provider, model), refit);
    try {
      appendPluginRecord(agent.session, RECORD, { kind: "token-field", turn, step, provider, model, field: refit });
    } catch (error) {
      process.stderr.write(`littlewhale-provider-connections: could not record a refit: ${error?.message ?? error}\n`);
    }
    return { kind: "retry" };
  }, { prepend: true });
}
