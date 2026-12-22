// The continue-after-compaction feature's Cordis plugin, at the root. After an automatic compaction that left the
// request ending with the summary or a drop's marker (no user message entering, no tool result awaiting an
// answer), it adds Kilo Code's continue message to the step, as a harness notice, so the model resumes the work
// instead of answering the summary. An overflow's re-send keeps the user's message last, so it never needs one.
import { importDsh } from "../../runtime/dsh.mjs";
import { agentOptions } from "../token-budget/agents.mjs";
import { isDropMarker, isSummary, roleOf, turnStartOf } from "../compaction-strategy/surface.mjs";
import { CONTINUE_TEXT, needsContinue } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-continue-after-compaction";

/** The preset registry. */
export const inject = ["agentPresets"];

/** The source of the continue message: a harness notice. */
export const SOURCE = { kind: "littlewhale-continue-after-compaction", form: "notice", summary: "Continue after compaction" };

/** The compactions after which a step may need the message: automatic ones the next step's request follows. */
const AUTOMATIC = new Set(["pressure", "cut-thought", "payload", "model-switch"]);

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ table: { options: object, agents: Record<string, object> } }} config
 */
export async function apply(ctx, config) {
  const { createUserMessage } = await importDsh("llm/llm/lib/index.js");
  const optionsOf = agentOptions(ctx, config.table);
  /** Sessions whose latest automatic compaction no step has looked at yet. */
  const compacted = new Set();

  ctx.on("session/event", (session, event) => {
    if (event?.type === "plugin:littlewhale/compaction-strategy" && event.data?.changed && AUTOMATIC.has(event.data.reason)) compacted.add(String(session.id));
  });

  ctx.on("agent/pre-step", async (payload, next) => {
    const decision = await next();
    const id = String(payload.agent.session.id);
    if (!compacted.delete(id) || decision?.kind !== "enter" || !optionsOf(payload.agent).continueAfterCompaction) return decision;
    const messages = payload.agent.session.deriveMessages();
    const last = messages.at(-1) ?? null;
    const ending = { role: roleOf(last), marker: isSummary(last) || isDropMarker(last) || last === null };
    if (!needsContinue({ entering: decision.messages, ending, startsTurn: turnStartOf(payload.agent) })) return decision;
    return { ...decision, messages: [...decision.messages, createUserMessage({ content: [{ type: "text", text: CONTINUE_TEXT }], source: SOURCE })] };
  });
  ctx.on("session/disposed", (session) => compacted.delete(String(session?.id)));
}
