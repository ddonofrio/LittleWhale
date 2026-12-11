// The conversation-reminders feature: a reminder in the conversation when the agent or the model answering a
// session changes, naming both and saying what the agent may now do, so a small model stops acting as the one
// before. The texts are texts.mjs; plugin.mjs applies them at the root.
import { presetIdOf } from "../provider-connections/agent-models.mjs";
import { promptStyleOf } from "../system-prompt-assembly/style.mjs";
import { isWritable } from "./texts.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "conversation-reminders",
  title: "Conversation reminders",
  summary: "A reminder in the conversation when the agent or model answering a session changes.",
  options: [
    {
      id: "agentSwitchReminder",
      kind: "toggle",
      label: "Remind the model of a switch",
      help: "When another agent or another model takes over a session (set_model, for one), tell the model which one it is now and whether it can change files. Small models otherwise keep acting as the one before.",
      presets: { littlewhale: true, deepseek: false, kilo: true, unsloth: false },
      from: { deepseek: "none (a model-change notice of its own on some steps)", kilo: "agent-switch reminder", unsloth: "none" },
    },
  ],
  behaviors: [
    { id: "switch-reminded", text: "After set_model moves a session to another model, the next request holds one reminder naming the agent with both models.", on: "scripted" },
    { id: "second-switch", text: "A second switch adds a new reminder that says it supersedes earlier ones; the first stays in the history.", on: "scripted" },
    { id: "readonly-line", text: "An agent with no tool that changes files or runs commands gets the read-only line.", on: "scripted" },
    { id: "no-switch-no-reminder", text: "Steps with the same agent and model get no reminder.", on: "scripted" },
  ],
  /**
   * The root row, with each agent's name, wording, and capability by preset.
   * @param {{ definition: { agents: { id: string, name: string, tools: string[] }[] }, options: { agentSwitchReminder: boolean } }} input
   */
  compile({ definition, options }) {
    if (!options.agentSwitchReminder) return {};
    const presets = Object.fromEntries(definition.agents.map((agent) => [presetIdOf(agent.id), { name: agent.name, style: promptStyleOf(definition, agent), writable: isWritable(agent.tools ?? []) }]));
    return { root: [{ id: "littlewhale-conversation-reminders", name: PLUGIN, config: { presets } }] };
  },
};
