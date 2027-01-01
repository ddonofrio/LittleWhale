// The strict-tools feature: the tools LittleWhale describes are declared `strict` to the provider, so a server
// that holds a model's calls to its strict tools lets the model call only the tools it is offered. Under `adaptive`, a
// provider that refuses them is sent the same request without, and its model's tools are not declared strict again in the run.
// The rules are rule.mjs; plugin.mjs marks the requests and learns from a refusal; transforms.mjs writes the field.
import { strictToolsTransform } from "./transforms.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "strict-tools",
  title: "Strict tools",
  summary: "Declaring tools strict, so a server that holds a model to its strict tools lets it call only the tools it is offered.",
  options: [
    {
      id: "strictTools",
      kind: "select",
      label: "Declare tools strict",
      help: "Whether each tool LittleWhale describes is declared strict to the provider, so a server that holds a model to its strict tools, such as LWIE, lets the model write only the name and parameters of a tool it is offered. Tools of MCP servers are never declared strict.",
      choices: [
        { id: "adaptive", label: "Adaptive", help: "Tools are declared strict. A provider that refuses them is sent the same request without, once, and that model's tools are not declared strict again in the run." },
        { id: "on", label: "Always", help: "Tools are always declared strict. A provider that refuses them fails the request." },
        { id: "off", label: "Off", help: "No tool is declared strict." },
      ],
      presets: { littlewhale: "adaptive", deepseek: "adaptive", kilo: "adaptive", unsloth: "adaptive" },
      from: { deepseek: "none", kilo: "none", unsloth: "none" },
    },
  ],
  behaviors: [
    { id: "declared-strict", text: "Under adaptive and always, a request of an agent's loop declares each tool LittleWhale describes with strict true, and a tool of an MCP server without it.", on: "scripted" },
    { id: "refusal-learned", text: "Under adaptive, a 400 to a request with strict tools is followed at once by the same request without strict; when that one is answered, later requests to the model are not strict, the session records it, and the user reads a notice.", on: "scripted" },
    { id: "other-refusal-stays-strict", text: "When the request without strict is refused with a 400 too, the failure goes on to the other features and the model's next request is strict again.", on: "scripted" },
    { id: "always-not-sent-again", text: "Under always, a 400 to a request with strict tools is not followed by a request without strict: the failure goes on to the other features, and the next request is strict.", on: "scripted" },
    { id: "side-declared-strict", text: "Under adaptive and always, a request made beside an agent's loop that offers tools, such as a planner's, declares them strict as the loop's requests do.", on: "scripted" },
    { id: "side-refusal-learned", text: "Under adaptive, a 400 to a strict request made beside an agent's loop is followed by the same request without strict, once; when that one is answered, no later request to the model is strict, whoever makes it, the session records it, and the user reads a notice.", on: "scripted" },
    { id: "side-failure-stays-strict", text: "When a request made beside an agent's loop fails without strict too, the failure goes on to the other features and the model's next request is strict again.", on: "scripted" },
    { id: "off-not-declared", text: "With the option off, no tool is declared strict.", on: "scripted" },
  ],
  /**
   * The plugin's root row and its transform, unless the option is off.
   * @param {{ options: { strictTools: "adaptive" | "on" | "off" } }} input
   */
  compile({ options }) {
    if (options.strictTools === "off") return {};
    return { root: [{ id: "littlewhale-strict-tools", name: PLUGIN, config: { adaptive: options.strictTools === "adaptive" } }], gateway: [strictToolsTransform] };
  },
};
