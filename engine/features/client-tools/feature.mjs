// The client-tools feature: tools the client declares when it opens a node, offered to the model and run by the
// client. Under `round-trip` a call waits for the client's answer, an `interaction` of kind `tool`, up to the
// time-out; under `end-turn` the call ends the turn, the client gets the call, and its answer reaches the agent with
// its next turn. The rules are rules.mjs; plugin.mjs registers the tools in each agent's preset.
import { clientToolPlan } from "./rules.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "client-tools",
  title: "Client tools",
  summary: "Tools the client declares and runs itself, offered to the model beside the engine's.",
  options: [
    {
      id: "clientToolMode",
      kind: "select",
      label: "Client tools",
      help: "Whether the tools a client declares are offered, and how their calls go to the client.",
      choices: [
        { id: "off", label: "Off", help: "The client's tools are not offered; a note says so." },
        { id: "end-turn", label: "End the turn", help: "A call ends the turn and goes to the client; its answer reaches the agent with its next message." },
        { id: "round-trip", label: "Wait for the client", help: "A call waits for the client's answer, which becomes its result." },
      ],
      presets: { littlewhale: "round-trip", deepseek: "off", kilo: "off", unsloth: "end-turn" },
      from: { unsloth: "client tools passed through (a call ends the turn); browser tools wait for the client's result" },
    },
    {
      id: "clientToolTimeoutSeconds",
      kind: "number",
      min: 30,
      max: 3600,
      when: { option: "clientToolMode", is: ["round-trip"] },
      label: "Client answer time-out (seconds)",
      help: "How long a call waits for the client's answer before the model is told the client did not answer.",
      presets: { littlewhale: 600, deepseek: 600, kilo: 600, unsloth: 600 },
      from: { unsloth: "browser action result time-out (600 s)" },
    },
  ],
  behaviors: [
    { id: "offered", text: "A tool the client declares is in the tool list of the agents it names, the lead by default.", on: "scripted" },
    { id: "end-turn-reports", text: "Under end-turn, a call ends the turn, and the client gets the call as an interaction of kind tool.", on: "scripted" },
    { id: "end-turn-result-next", text: "Under end-turn, the client's answer reaches the agent with its next message, paired with the call by its id.", on: "scripted" },
    { id: "round-trip-result", text: "Under round-trip, the call waits for the client's answer, which becomes the tool's result; an answer marked error is an error.", on: "scripted" },
    { id: "final-answer", text: "Under round-trip, an answer marked finalAnswer makes the agent's next request the final pass, without tools, once every call of the step is answered; an answer without it changes nothing.", on: "scripted" },
    { id: "second-answer-refused", text: "A second answer to the same call is refused.", on: "scripted" },
    { id: "timeout", text: "Under round-trip, with no answer within the time-out, the result says the client did not answer.", on: "scripted" },
    { id: "collision", text: "A client tool named like a tool of the engine is not offered, and a note tells the client.", on: "scripted" },
  ],
  /**
   * The plugin in the preset of each agent offered a client tool, those tools on its surface, and notes for the
   * tools left out.
   * @param {{ definition: import("../../definition/types.mjs").Definition, options: Record<string, any>, client?: { tools?: unknown }, families?: object[] }} input
   */
  compile({ definition, options, client = {}, families = [] }) {
    const { byAgent, notes } = clientToolPlan({ definition, tools: client.tools, mode: options.clientToolMode, families });
    return {
      preset: (agent) => {
        const tools = byAgent.get(agent.id);
        return tools ? [{ id: "littlewhale-client-tools", name: PLUGIN, config: { mode: options.clientToolMode, timeoutSeconds: options.clientToolTimeoutSeconds, tools } }] : [];
      },
      tools: (agent) => Object.fromEntries((byAgent.get(agent.id) ?? []).map((tool) => [tool.name, { from: tool.name }])),
      notes,
    };
  },
};
