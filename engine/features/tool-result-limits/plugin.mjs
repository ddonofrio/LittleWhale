// The tool-result-limits feature's Cordis plugin, at the root. On `tools/post-execute`, the one place a result's text
// can change, it moves the files a shell saved its long streams to into the environment, cuts a result over its
// agent's limits (rules.mjs), saves the whole result inside the environment (spill.mjs), and adds the notice where
// `nudges.noticePlacement` says. It runs outermost (`prepend`) and after the inner listeners, so it cuts the tool's
// own text and keeps the notes other features appended to it. It also provides the `littlewhaleToolResultLimits`
// service: `fit`, which cuts any text to a given room under an agent's limits, and `roomSource`, which lets the
// context features say how much room a result has. State is per session: the last answer's usage and model.
import { modelEntry, presetOf } from "../provider-connections/agent-models.mjs";
import { importDsh } from "../../runtime/dsh.mjs";
import { isNoticeResult, withNotice } from "../nudges/notices.mjs";
import { noRoomNote, roomFor } from "../tool-result-notes/rules.mjs";
import { limitResult } from "./rules.mjs";
import { moveShellSpills, saveResult } from "./spill.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-tool-result-limits";

/** The tool pipeline's hooks, and the presets, to know whose result it is. */
export const inject = ["tools", "agentPresets"];

/** The `info.name` DeepSeek Harness gives a call refused at approval, which never ran. */
const APPROVAL_ERROR_NAME = "ApprovalError";

/** The source of a notice placed as a user message. */
const SOURCE = { kind: "littlewhale-tool-result-limits", form: "notice", summary: "Tool result cut" };

/** The text of content blocks, or null when one of them is not text (an image is left to media-in-context). */
function textOf(content) {
  if (!Array.isArray(content) || !content.every((block) => block?.type === "text")) return null;
  return content.map((block) => block.text ?? "").join("");
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ environment: string, placement: "tool-result" | "user-message",
 *   agents: Record<string, { agentId: string, limits: import("./rules.mjs").Limits, readers: import("./rules.mjs").Readers }>,
 *   models: Record<string, import("../provider-connections/agent-models.mjs").ModelEntry[]> }} config
 */
export async function apply(ctx, config) {
  const { createUserMessage } = await importDsh("llm/llm/lib/index.js");
  const message = (text) => createUserMessage({ content: [{ type: "text", text }], source: SOURCE });

  /** Per session: the last answer's usage and the model of the last request. */
  const sessions = new Map();
  const of = (id) => {
    let entry = sessions.get(id);
    if (!entry) sessions.set(id, (entry = { usage: null, model: null }));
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

  /** A function the context features set that gives a call's room, in place of the estimate below. */
  let roomSource = null;

  /** The agent's model's window, from the last request's model or the agent's first model. */
  const windowOf = (preset, entry) => {
    const found = entry.model ? modelEntry(config.models, preset, entry.model.provider, entry.model.model) : null;
    return found?.entry.contextWindow ?? config.models[preset]?.[0]?.contextWindow ?? null;
  };

  /** The room a call's result has: from the context features when they say, else the window less the last answer's request and answer. */
  const roomOf = (exec, preset, entry) => {
    const given = roomSource?.(exec);
    if (given) return given;
    const tokens = roomFor({ contextWindow: windowOf(preset, entry), inputTokens: entry.usage?.inputTokens, outputTokens: entry.usage?.outputTokens });
    return tokens === null ? null : { tokens, measured: false };
  };

  /**
   * Cut a text under an agent's limits, saving the whole of it when cut.
   * @returns {Promise<{ content: string, notice: string | null, starved: boolean } | null>}
   */
  async function limit({ agent, tool, callId, text, window, room }) {
    const input = { text, tool, limits: agent.limits, window, room, readers: agent.readers };
    // The cut is planned with the path the file will have; the path is dropped when the file cannot be written.
    const planned = limitResult({ ...input, spill: { path: "", complete: true } });
    if (!planned) return null;
    const spill = await saveResult({ environment: config.environment, agentId: agent.agentId, callId, text });
    return limitResult({ ...input, spill });
  }

  ctx.on(
    "tools/post-execute",
    async (exec, result, next) => {
      const decision = await next();
      if (!exec.agent || exec.parent !== undefined || decision?.kind === "block") return decision;
      if (isNoticeResult(result) || result?.error?.info?.name === APPROVAL_ERROR_NAME) return decision;
      const preset = presetOf(ctx, exec.agent);
      const agent = config.agents[preset];
      if (!agent) return decision;
      const own = textOf(result?.content);
      const current = textOf(decision?.content ?? result?.content);
      if (own === null || current === null) return decision;
      // What inner listeners appended to the tool's text stays after the cut; a text they replaced is cut whole.
      const appended = decision?.content && current.startsWith(own) ? current.slice(own.length) : "";
      const base = decision?.content && !appended && current !== own ? current : own;

      const callId = String(exec.callId);
      const moved = await moveShellSpills({ environment: config.environment, agentId: agent.agentId, callId, text: base });
      const entry = of(String(exec.agent.session.id));
      const out = await limit({ agent, tool: exec.name, callId, text: moved, window: windowOf(preset, entry), room: agent.limits.fitToRoom ? roomOf(exec, preset, entry) : null });
      if (!out && moved === base) return decision;
      const text = `${out ? out.content : moved}${appended}`;
      let changed = { ...(decision ?? {}), kind: "accept", content: [{ type: "text", text }] };
      if (out?.notice) changed = withNotice({ decision: changed, result, text: out.notice, placement: config.placement, message });
      if (out?.starved) changed = withNotice({ decision: changed, result, text: noRoomNote(exec.name), placement: config.placement, message });
      return changed;
    },
    { prepend: true },
  );

  ctx.provide("littlewhaleToolResultLimits", {
    /**
     * Cut a text to a room under an agent's limits, saving the whole of it inside the environment when cut: for a
     * context feature that finds a result has no room. The notice is appended to the text.
     * @param {{ agent: { ctx: unknown }, tool: string, callId: string, text: string, room: { tokens: number, measured: boolean } | null }} input
     * @returns {Promise<{ text: string, cut: boolean, starved: boolean }>}  the text unchanged when it fits or the agent has no limits here
     */
    async fit({ agent, tool, callId, text, room }) {
      const preset = presetOf(ctx, agent);
      const limits = config.agents[preset];
      if (!limits) return { text, cut: false, starved: false };
      const entry = agent?.session ? of(String(agent.session.id)) : { usage: null, model: null };
      const out = await limit({ agent: { ...limits, limits: { ...limits.limits, fitToRoom: room !== null } }, tool, callId: String(callId), text, window: windowOf(preset, entry), room });
      if (!out) return { text, cut: false, starved: false };
      return { text: `${out.content}${out.notice ?? ""}`, cut: true, starved: out.starved };
    },
    /**
     * Say how much room a call's result has, in place of this plugin's estimate from the last answer.
     * @param {(exec: object) => { tokens: number, measured: boolean } | null} source  null to use the estimate for that call
     * @returns {() => void}  removes the source
     */
    roomSource(source) {
      roomSource = source;
      return () => {
        if (roomSource === source) roomSource = null;
      };
    },
  });
}
