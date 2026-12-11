// The ask-user family: `ask_user_question`, registered by the family's plugin (plugin.mjs) in the agent's preset
// over DeepSeek Harness's user-questions service. The question reaches the client as an `interaction` event
// (host/node.mjs), so the tool is offered only when the client declared it answers questions; compile leaves it
// out with a note otherwise, and when the user-questions feature's `askUser` is off for the agent. The feature's
// other options, the time-out and what a dismissal does, are the plugin's configuration.
import { askRefusal, questionOptions } from "../../features/user-questions/rules.mjs";

/** The family's plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "ask-user",
  title: "Ask the user",
  tools: [
    {
      id: "ask_user_question", when: "the harness lets it ask the user (user-questions askUser)", readOnly: true,
      needs: { client: "questions" },
      classes: [
        { id: "valid", on: "scripted" },
        { id: "unavailable", on: "scripted" },
        // A subagent's question, refused by DeepSeek Harness.
        { id: "boundary", on: "scripted" },
        // No client follows the asking agent, so nobody can answer.
        { id: "failure", on: "scripted" },
        // The time-out of the user-questions feature.
        { id: "limits", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
  ],
  /**
   * The row of one agent's preset that registers the tool, or a note when the harness withholds it.
   * @param {{ definition: import("../../definition/types.mjs").Definition, agent: import("../../definition/types.mjs").Agent, tools: string[], options: Record<string, any> }} input
   */
  compile({ definition, agent, tools, options }) {
    const own = questionOptions(definition, agent, options);
    const reason = askRefusal(own);
    if (reason) return { notes: tools.map((id) => `The tool ${id} is not offered to ${agent.name}: ${reason}.`) };
    return {
      preset: [{ id: "littlewhale-ask-user", name: PLUGIN, config: { timeoutSeconds: own.askUserTimeoutSeconds, dismissEndsTurn: own.dismissEndsTurn } }],
      surface: Object.fromEntries(tools.map((id) => [id, { from: id }])),
    };
  },
};
