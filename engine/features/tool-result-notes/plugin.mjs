// The tool-result-notes feature's Cordis plugin, at the root. On `tools/post-execute` it adds, where
// `nudges.noticePlacement` says, the "no room" note to a result that had no room in the window and the "it will not
// change" note to the result a tool that only reads returned the same `identicalResultLimit` times in a row
// (rules.mjs). A call that acts gets no such note and starts the count over, as what is read after it may differ. The
// room is the agent's model's context window less the request that asked for the call and the answer that made it, read
// from the session log (`assistant/message` usage) and the model of the agent's last request (`llm/stream`). Calls that
// never ran, harness notices, and calls made by a program are left alone, and a job still running is not counted.
// State is per agent.
import { modelEntry, presetOf } from "../provider-connections/agent-models.mjs";
import { importDsh } from "../../runtime/dsh.mjs";
import { isNoticeResult, resultText, withNotice } from "../nudges/notices.mjs";
import { countResult, identicalResultNote, isStarved, noRoomNote, onlyReads, resultKey, roomFor } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-tool-result-notes";

/** The tool pipeline's hooks, and the presets that say which agent a call is of. */
export const inject = ["tools", "agentPresets"];

/** The `info.name` DeepSeek Harness gives a call refused at approval, which never ran. */
const APPROVAL_ERROR_NAME = "ApprovalError";

/** The source of a note placed as a user message. */
const SOURCE = { kind: "littlewhale-tool-result-notes", form: "notice" };

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ identicalResultLimit: number | null, noRoomNote: boolean, placement: "tool-result" | "user-message",
 *   models: Record<string, import("../provider-connections/agent-models.mjs").ModelEntry[]>,
 *   declarations: Record<string, Record<string, import("../../definition/arguments.mjs").Declaration>> }} config
 *   `declarations`: what each agent's tools declare, by its preset
 */
export async function apply(ctx, config) {
  const { createUserMessage } = await importDsh("llm/llm/lib/index.js");
  const message = (text) => createUserMessage({ content: [{ type: "text", text }], source: { ...SOURCE, summary: "Tool result note" } });

  /** Per session: the identical-result counter, the last answer's usage, and the model of the last request. */
  const sessions = new Map();
  const of = (id) => {
    let entry = sessions.get(id);
    if (!entry) sessions.set(id, (entry = { counter: { lastKey: null, runs: 0 }, usage: null, model: null }));
    return entry;
  };
  ctx.on("session/disposed", (session) => sessions.delete(String(session?.id)));
  ctx.on("session/event", (session, event) => {
    if (event?.type === "assistant/message" && event.data?.usage) of(String(session.id)).usage = event.data.usage;
  });
  ctx.on("llm/stream", (options, next) => {
    if (options?.sessionId !== undefined) of(String(options.sessionId)).model = { provider: options.provider, model: options.model };
    return next();
  });

  /** The room the agent's last answer left in its model's window, or null when unknown. */
  const roomOf = (entry) => {
    const found = entry.model ? modelEntry(config.models, undefined, entry.model.provider, entry.model.model) : null;
    return roomFor({ contextWindow: found?.entry.contextWindow ?? null, inputTokens: entry.usage?.inputTokens, outputTokens: entry.usage?.outputTokens });
  };

  ctx.on("tools/post-execute", async (exec, result, next) => {
    const decision = await next();
    if (!exec.agent || exec.parent !== undefined || isNoticeResult(result) || result?.error?.info?.name === APPROVAL_ERROR_NAME) return decision;
    const entry = of(String(exec.agent.session.id));
    const text = resultText(undefined, result);
    let out = decision;
    const starved = config.noRoomNote && isStarved({ room: roomOf(entry), text });
    if (starved) out = withNotice({ decision: out, result, text: noRoomNote(exec.name), placement: config.placement, message });
    if (!onlyReads(config.declarations[presetOf(ctx, exec.agent)] ?? {}, exec.name, exec.arguments)) {
      entry.counter = { lastKey: null, runs: 0 };
      return out;
    }
    // Of a job still running the result will change, however often it reads the same.
    if (["running", "stopping"].includes(result?.value?.job?.status)) return out;
    const times = countResult(entry.counter, resultKey({ tool: exec.name, text, args: exec.arguments, starved }), config.identicalResultLimit);
    if (times !== null) out = withNotice({ decision: out, result, text: identicalResultNote(exec.name, times), placement: config.placement, message });
    return out;
  });
}
