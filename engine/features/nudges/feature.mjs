// The nudges feature: a reply that announces an action without taking it is answered with a nudge to call a tool,
// a tool result that is an error gets a nudge to try another way, and one option decides where every notice the
// harness adds after a tool call goes. The rules are rules.mjs; notices.mjs is the placement other features
// import; plugin.mjs applies them in the runtime.
import { presetIdOf } from "../provider-connections/agent-models.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "nudges",
  title: "Nudges",
  summary: "Nudging a model that announces an action without taking it, or whose tool call failed, and where the harness's notices go.",
  options: [
    {
      id: "actNudge",
      kind: "toggle",
      label: "Nudge plans without action",
      help: "When a short reply says what the model will do (\"I'll search for the file\") but calls no tool, ask it to call one of its tools now or give its final answer. At most three times before a tool ran in the turn, once after. A reply that only stalls again after a nudge is not shown as the answer.",
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: true },
      from: { deepseek: "none", kilo: "none", unsloth: "nudge_tool_calls (off on the server, on in Studio's interface)" },
    },
    {
      id: "toolErrorNudge",
      kind: "toggle",
      label: "Nudge after a tool error",
      help: "When a tool result begins with an error (\"Error:\", \"Exit code\", \"Failed to fetch\", …), add a sentence asking the model to try a different approach.",
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: true },
      from: { deepseek: "none", kilo: "none", unsloth: "TOOL_ERROR_NUDGE on results with an error prefix" },
    },
    {
      id: "noticePlacement",
      kind: "select",
      label: "Where notices go",
      help: "Where the harness puts what it tells the model after a tool call (nudges, reminders, notes): appended to the last tool result, or as a separate user message. Several small models' chat templates break on two user messages in a row.",
      choices: [
        { id: "tool-result", label: "In the tool result", help: "Appended to the result of the tool call the notice follows." },
        { id: "user-message", label: "Separate message", help: "A user message after the step's tool results." },
      ],
      presets: { littlewhale: "tool-result", deepseek: "user-message", kilo: "user-message", unsloth: "tool-result" },
      from: { deepseek: "additionalContexts user messages", kilo: "reminders as user messages", unsloth: "_attach_internal_feedback_to_tool_result" },
    },
  ],
  behaviors: [
    { id: "act-nudge-sent", text: "A reply with no tool call that announces an action (\"I'll search for the file now.\") is followed by one more request whose last message is the act nudge naming the agent's tools.", on: "scripted" },
    { id: "stall-cap-before-tools", text: "A fourth stall in a row before any tool ran gets no nudge, and its text is the answer.", on: "scripted" },
    { id: "one-nudge-after-tools", text: "After a tool ran in the turn, a stall is nudged once; the next stall ends the turn.", on: "scripted" },
    { id: "no-nudge-refusal", text: "A reply that refuses (\"I will not do that.\") or hands back (\"Let me know if…\") gets no nudge.", on: "scripted" },
    { id: "no-nudge-long", text: "A reply of 2,000 characters or more gets no nudge.", on: "scripted" },
    { id: "stall-suppressed", text: "A reply after a nudge that only plans a tool call again is not shown as the answer: the answer is the reply before it, and a notice says so.", on: "scripted" },
    { id: "answer-kept", text: "A reply after a nudge that holds answer words (\"In summary, …\") is the answer.", on: "scripted" },
    { id: "error-nudge", text: "A tool result beginning with \"Error:\" is followed by the tool-error nudge, where noticePlacement says.", on: "scripted" },
    { id: "notice-not-nudged", text: "A harness notice in place of a tool result, such as a skipped repeat, gets no tool-error nudge.", on: "scripted" },
    { id: "no-double-user", text: "Under tool-result, no request holds two user messages in a row that the harness wrote.", on: "scripted" },
    { id: "nudges-not-counted", text: "A step that only produced a nudge does not advance the step limit's tool-round counter.", on: "scripted" },
  ],
  /**
   * The root row of the plugin, with each agent's tools by preset.
   * @param {{ definition: { agents: { id: string, tools: string[] }[] }, options: { actNudge: boolean, toolErrorNudge: boolean, noticePlacement: string } }} input
   */
  compile({ definition, options }) {
    const tools = Object.fromEntries(definition.agents.map((agent) => [presetIdOf(agent.id), [...agent.tools]]));
    return {
      root: [{ id: "littlewhale-nudges", name: PLUGIN, config: { actNudge: options.actNudge, toolErrorNudge: options.toolErrorNudge, placement: options.noticePlacement, tools } }],
    };
  },
};
