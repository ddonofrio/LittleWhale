// The ask-user family: `ask_user_question`, on DeepSeek Harness's own `tool-ask-user` plugin, mounted in the agent's
// preset. The question reaches the client as an `interaction` event (host/node.mjs), so the tool is offered only
// when the client declared it answers questions; compile leaves it out with a note otherwise.

export default {
  id: "ask-user",
  title: "Ask the user",
  tools: [
    { id: "ask_user_question", needs: { client: "questions" }, classes: [{ id: "valid", on: "scripted" }, { id: "unavailable", on: "scripted" }] },
  ],
  /**
   * The row of one agent's preset that mounts the tool.
   * @param {{ tools: string[] }} input
   */
  compile({ tools }) {
    return {
      preset: [{ id: "tool-ask-user", name: "@deepseek-ai/dsh-tool-ask-user" }],
      surface: Object.fromEntries(tools.map((id) => [id, { from: id }])),
    };
  },
};
