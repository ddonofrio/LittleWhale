// The date-time feature's Cordis plugin, mounted in each agent's preset. It tells the agent the date where its
// `datePlacement` says: Unsloth Studio's date line as the first section of the system prompt (with any date line in
// other sections removed), Kilo Code's `Today's date:` line in the environment block, or DeepSeek Harness's clock
// messages before steps, at most once per refresh interval. A changed date reaches the model as DeepSeek Harness's
// update of that one section. The texts and the refresh rule are rules.mjs; time comes from clock.mjs.
import { importDsh } from "../../runtime/dsh.mjs";
import { SECTIONS } from "../system-prompt-assembly/sections.mjs";
import { createClock } from "./clock.mjs";
import { clockMessageDue, clockMessageText, dateLine, envBlock, envDateLine, intoEnvBlock, resolveTimeZone, stripDateLines } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-date-time";

/** DeepSeek Harness's prompt registry. */
export const inject = ["systemPrompt"];

/** The source of a clock message in the session log. */
export const SOURCE_KIND = "littlewhale-date-time";

/** Session events after which the model has something new to read: what a clock message's elapsed time counts from. */
const VISIBLE = new Set(["user/message", "assistant/message", "tool/result"]);

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx  the agent preset's context
 * @param {{ placement: string, refreshMs: number, timeZone: string, clockFile?: string }} config
 */
export async function apply(ctx, config) {
  if (config.placement === "off") return;
  const clock = createClock(config.clockFile);
  const timeZone = resolveTimeZone(config.timeZone ?? "");

  if (config.placement === "system-first-line") {
    ctx.systemPrompt.section({ name: SECTIONS.date.name, order: SECTIONS.date.order, interpolate: false, text: () => dateLine(clock.now(), timeZone) });
    ctx.on("system-prompt/assemble", async (assembly, context, next) => {
      const out = await next();
      // One date line in the prompt: this section's.
      for (const section of out.sections) if (section.name !== SECTIONS.date.name && !section.retire) section.text = stripDateLines(section.text);
      return out;
    });
    return;
  }

  if (config.placement === "env-block") {
    ctx.systemPrompt.section({ name: SECTIONS.date.name, order: SECTIONS.date.order, interpolate: false, text: () => envBlock(envDateLine(clock.now(), timeZone)) });
    ctx.on("system-prompt/assemble", async (assembly, context, next) => {
      const out = await next();
      // When the environment feature wrote an `<env>` block, the date joins it, as in Kilo Code's.
      const environment = out.sections.find((section) => section.name === SECTIONS.environment.name && !section.retire);
      const own = out.sections.find((section) => section.name === SECTIONS.date.name);
      const joined = environment && own ? intoEnvBlock(environment.text, envDateLine(clock.now(), timeZone)) : null;
      if (joined !== null) {
        environment.text = joined;
        own.text = "";
      }
      return out;
    });
    return;
  }

  // clock-messages: DeepSeek Harness's time-context, per session, before each step that is due.
  const { createUserMessage } = await importDsh("llm/llm/lib/index.js");
  /** Per session id: when the model last had something new, the last clock message, the last one in the open turn, and that turn. */
  const sessions = new Map();
  const stateOf = (id) => {
    let state = sessions.get(id);
    if (!state) sessions.set(id, (state = { lastMessage: null, lastInjection: null, lastTurnInjection: null, turn: null }));
    return state;
  };
  ctx.on("session/event", (session, event) => {
    if (!session || !event) return;
    const state = stateOf(String(session.id));
    if (event.type === "turn/start") {
      state.turn = event.data?.turn ?? null;
      state.lastTurnInjection = null;
    }
    if (VISIBLE.has(event.type) && event.data?.source?.kind !== SOURCE_KIND && event.data?.message?.source?.kind !== SOURCE_KIND) state.lastMessage = clock.now();
  });
  ctx.on("agent/disposed", ({ agent }) => sessions.delete(String(agent?.session?.id)));
  ctx.on("agent/pre-step", async (payload, next) => {
    const decision = await next();
    if (decision.kind === "reject" || payload.signal?.aborted) return decision;
    const state = stateOf(String(payload.agent.session.id));
    const now = clock.now();
    if (!clockMessageDue({ now, lastInjection: state.lastInjection, refreshMs: config.refreshMs })) return decision;
    const previous = payload.step === 1 ? (state.lastMessage ?? undefined) : (state.lastTurnInjection ?? undefined);
    const text = clockMessageText({ now, turn: payload.turn, step: payload.step, previous, timeZone });
    state.lastInjection = now;
    state.lastTurnInjection = now;
    const message = createUserMessage({ content: [{ type: "text", text }], source: { kind: SOURCE_KIND, form: "snapshot", sections: [{ name: SOURCE_KIND, text }] } });
    return { ...decision, messages: [...decision.messages, message] };
  });
}
