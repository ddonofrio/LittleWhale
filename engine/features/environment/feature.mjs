// The environment feature: the folder a node's agents work in, and what happens when a tool call reaches outside
// it. Its one option, `outside`, refuses such a call, asks the user, or lets reads through and refuses writes.
// The rule is rule.mjs; plugin.mjs applies it in the runtime.

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "environment",
  title: "Environment",
  summary: "The folder the agents work in, and what happens when a tool call reaches outside it.",
  options: [
    {
      id: "outside",
      kind: "select",
      label: "Outside the folder",
      help: "What happens when a tool call names a path outside the environment's folder.",
      choices: [
        { id: "refuse", label: "Refuse", help: "The call is refused with a sentence naming the folder." },
        { id: "ask", label: "Ask", help: "The user is asked to allow the call once, or refuse it." },
        { id: "allow-reads", label: "Allow reads", help: "Reads pass; writes are refused." },
      ],
      presets: { littlewhale: "refuse", deepseek: "allow-reads", kilo: "ask", unsloth: "ask" },
      from: {
        deepseek: "workspace-write sandbox: reads anywhere, writes inside the workspace",
        kilo: "external directory permission (ask)",
        unsloth: "tool approval",
      },
    },
  ],
  behaviors: [
    { id: "inside-allowed", text: "A tool call inside the folder runs without asking, under every value of outside.", on: "scripted" },
  ],
  /**
   * The root row that applies the rule.
   * @param {{ options: { outside: string }, paths: { environment: string } }} input
   */
  compile({ options, paths }) {
    return { root: [{ id: "littlewhale-environment", name: PLUGIN, config: { folder: paths.environment, outside: options.outside } }] };
  },
};
