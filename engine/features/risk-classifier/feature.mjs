// The risk classifier: whether a tool call is high-risk, for the permission rules whose action is `classify` (the
// `auto` mode's base table, and the `off` mode's shells without OS isolation). A high-risk call asks; any other
// runs. The rule is rule.mjs; plugin.mjs provides it to the permission-rules feature as a service.
import { declaredTools } from "../environment/feature.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "risk-classifier",
  title: "Risk classifier",
  summary: "Which tool calls are risky enough to ask about when the permission mode lets ordinary work run.",
  options: [],
  behaviors: [
    { id: "shell-commands", text: "sudo ls, find . -delete, curl -X DELETE, and chmod -R 777 . ask; ls -la, curl https://x, and chmod 644 a run.", on: "scripted" },
    { id: "mcp-names", text: "An MCP tool named for dropping or deleting asks, one named for listing runs, and one with no recognized verb asks.", on: "scripted" },
    { id: "credential-paths", text: "A call whose arguments name a credential path (~/.aws/credentials) asks.", on: "scripted" },
    { id: "unsloth-cases", text: "A subset of Unsloth Studio's classifier cases (privilege, destruction, recursion, forwarding, uploads, piping into a shell) is judged as Studio judges it.", on: "scripted" },
  ],
  /**
   * The root row of the plugin, with the declarations of the agents' tools.
   * @param {{ definition: object, families?: object[] }} input
   */
  compile({ definition, families = [] }) {
    return { root: [{ id: "littlewhale-risk-classifier", name: PLUGIN, config: { tools: declaredTools(definition, families) } }] };
  },
};
