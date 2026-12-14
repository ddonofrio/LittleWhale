// The reminders feature: texts of the harness's own, set per agent, put before the model at a chosen moment: the
// start of the agent's session, after a call of a tool, after a failed call, when the step limit warns that steps
// are few, or at the first call that takes the context past a share of its window. It holds no text itself; the
// rules are rules.mjs, and plugin.mjs puts the texts where `nudges.noticePlacement` says.
import { placementOf } from "../nudges/notices.mjs";
import { presetIdOf } from "../provider-connections/agent-models.mjs";
import { PER_AGENT } from "../step-limit/rule.mjs";
import { WHEN } from "./rules.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** What each moment of WHEN means, for the form. */
const WHEN_CHOICES = {
  "session-start": ["Session start", "With the first message of the agent's session."],
  "after-tool": ["After a call", "After every call of the tool that did not fail."],
  "after-tool-error": ["After a failed call", "After every call of the tool that failed."],
  "steps-left": ["Steps few", "When the step limit warns that steps are few (its stepsLeftNotice), once per turn."],
  "context-over": ["Context over a share", "At the first call after which the context is over the share of the window, once per session."],
};

/**
 * The step limit's options as its rule reads them, the harness's and each agent's own, by preset id; null when the
 * definition has no step limit, so no steps are counted.
 * @param {{ agents: { id: string }[], options?: Record<string, object>, agentOptions?: Record<string, Record<string, object>> }} definition
 * @returns {{ options: object, agents: Record<string, object> } | null}
 */
function stepsOf(definition) {
  const options = definition.options?.["step-limit"];
  if (!options) return null;
  const agents = Object.fromEntries(definition.agents.map((agent) => {
    const own = definition.agentOptions?.[agent.id]?.["step-limit"] ?? {};
    return [presetIdOf(agent.id), Object.fromEntries(PER_AGENT.filter((id) => Object.hasOwn(own, id)).map((id) => [id, own[id]]))];
  }));
  return { options: { ...options }, agents };
}

export default {
  id: "reminders",
  title: "Reminders",
  summary: "Texts of your own put before an agent's model at a chosen moment.",
  options: [
    {
      id: "reminders",
      kind: "rules",
      perAgent: true,
      label: "Reminders",
      help: "Each reminder is a text the model reads at a moment: the start of the agent's session, after a call of a tool, after a failed call, when steps are few, or when the context passes a share of the window. Reminders of the same moment are joined in their order. They go where the notices go (nudges, Where notices go).",
      fields: [
        { id: "when", kind: "select", label: "When", help: "The moment the text is put before the model.", choices: WHEN.map((id) => ({ id, label: WHEN_CHOICES[id][0], help: WHEN_CHOICES[id][1] })) },
        { id: "text", kind: "text", label: "Text", help: "What the model reads." },
        { id: "tool", kind: "text", label: "Tool", help: "After a call or a failed call: the tool, by name; empty for every tool. Other moments ignore it." },
        { id: "percent", kind: "slider", min: 0, max: 100, label: "Share of the window (%)", help: "Context over a share: the share of the window the context must pass. Other moments ignore it." },
      ],
      presets: { littlewhale: [], deepseek: [], kilo: [], unsloth: [] },
      from: { deepseek: "none: its reminders' texts are code", kilo: "none: its reminders' texts are code", unsloth: "none: its notices' texts are code" },
    },
  ],
  behaviors: [
    { id: "session-start", text: "A session-start reminder ends the first message of the agent's session, and no later one.", on: "scripted" },
    { id: "after-tool", text: "An after-tool reminder ends the result of each call of its tool that did not fail, and not the result of another tool's call; with no tool, of every call.", on: "scripted" },
    { id: "after-tool-error", text: "An after-tool-error reminder ends the result of each failed call of its tool, and not the result of a call that did not fail.", on: "scripted" },
    { id: "steps-left", text: "A steps-left reminder ends the result of the step after which exactly stepsLeftNotice steps remain, once per turn, and never without a step limit.", on: "scripted" },
    { id: "context-over-once", text: "A context-over reminder ends the result of the call that takes the context past its share of the window, and no later call's.", on: "scripted" },
    { id: "user-message-placement", text: "Under nudges.noticePlacement user-message, a reminder after a call is a user message of its own, and the result is left as the tool wrote it.", on: "scripted" },
  ],
  /**
   * The root row, with each agent's reminders by preset id, the harness's for an agent it cannot place, where notices
   * go, and the step limit's options; nothing when no agent has a reminder.
   * @param {{ definition: { agents: { id: string }[], options?: object, agentOptions?: object }, options: { reminders: import("./rules.mjs").Reminder[] },
   *   optionsFor: (agent: object) => { reminders: import("./rules.mjs").Reminder[] } }} input
   */
  compile({ definition, options, optionsFor }) {
    const rules = options.reminders ?? [];
    const agents = Object.fromEntries(definition.agents.map((agent) => [presetIdOf(agent.id), optionsFor(agent).reminders ?? []]));
    if (!rules.length && Object.values(agents).every((own) => !own.length)) return {};
    return { root: [{ id: "littlewhale-reminders", name: PLUGIN, config: { rules, agents, placement: placementOf(definition), steps: stepsOf(definition) } }] };
  },
};
