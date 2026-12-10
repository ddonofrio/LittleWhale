// The conversation-reminders feature's Cordis plugin, at the root. Before each step of any agent it compares who
// answers now (the agent's preset and the model's route) with the last speaker its records hold for the session; on
// a change it tells the model in a persisted reminder, appended as a text part to the human message the step enters
// (as Kilo Code does) or as a user message of its own, and records the new speaker. The first step only records.
// The last speaker is a session projection of this feature's records, so a resumed session carries on. The texts
// and the rule are texts.mjs.
import { importDsh } from "../../runtime/dsh.mjs";
import { presetOf } from "../provider-connections/agent-models.mjs";
import { reminderText, switched } from "./texts.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-conversation-reminders";

/** Session projections (the last speaker) and the preset registry (which agent a session runs). */
export const inject = ["sessionProjections", "agentPresets"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/conversation-reminders";

/** The source of a reminder message of its own. */
const SOURCE = { kind: "littlewhale-agent-switch", form: "notice" };

/**
 * The last speaker a record names, or the state before it.
 * @param {object | null} state
 * @param {{ type?: string, data?: { speaker?: object } } | null} record
 * @returns {object | null}
 */
export function foldSpeaker(state, record) {
  if (record?.type !== RECORD || typeof record.data?.speaker?.preset !== "string") return state;
  return record.data.speaker;
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ presets: Record<string, { name: string, style: string, writable: boolean }> }} config  each agent's name, wording style, and
 *   whether it can change files, by preset id
 */
export async function apply(ctx, config) {
  const [{ createUserMessage }, { appendPluginRecord, pluginRecordOf }] = await Promise.all([importDsh("llm/llm/lib/index.js"), importDsh("core/session/lib/index.js")]);
  const speakers = await ctx.sessionProjections.register({
    key: "littlewhaleLastSpeaker",
    stateVersion: 1,
    stateSchema: { parse: (value) => (value === null || (typeof value === "object" && typeof value.preset === "string") ? value : null) },
    init: () => null,
    apply: (state, event) => foldSpeaker(state, pluginRecordOf(event) ?? null),
  });

  ctx.on("agent/pre-step", async (payload, next) => {
    const decision = await next();
    if (decision.kind === "reject" || payload.signal?.aborted) return decision;
    const preset = presetOf(ctx, payload.agent);
    const agent = config.presets[preset];
    const route = payload.modelSelection;
    if (!agent || !route) return decision;
    const now = { preset, name: agent.name, route: `${route.provider}/${route.model}`, model: route.model };
    const session = payload.agent.session;
    const last = speakers.stateOf(session);
    if (last && !switched(last, now)) return decision;
    appendPluginRecord(session, RECORD, { speaker: now });
    if (!last) return decision;
    const text = reminderText({ style: agent.style, last, now, writable: agent.writable });
    const messages = [...decision.messages];
    const human = messages.findLastIndex((message) => message.source?.kind === "user");
    if (human >= 0) {
      const message = messages[human];
      messages[human] = createUserMessage({ content: [...message.content, { type: "text", text: `\n\n${text}` }], source: message.source });
    } else {
      messages.push(createUserMessage({ content: [{ type: "text", text }], source: SOURCE }));
    }
    return { ...decision, messages };
  });
}
