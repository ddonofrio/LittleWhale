// The output-sanitizer feature: rules, set for one agent or for all, that clean what a model writes before the
// runtime reads it: the answer's text, a tool call's name, or a tool call's arguments, each by a regular expression
// and its replacement. Each rule that changed something leaves a record in the agent's session. The rules are
// rules.mjs, the stream stage stream.mjs, and plugin.mjs applies them to each answer of an agent that has rules.
import { presetIdOf } from "../provider-connections/agent-models.mjs";
import { ruleProblems, usableRules, WHERE } from "./rules.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The labels of the places a rule cleans, in WHERE's order. */
const WHERE_LABELS = {
  text: { label: "Answer's text", help: "The text of the answer, not its reasoning." },
  "tool-name": { label: "Tool call's name", help: "The name a tool call gives, before the tool is looked up." },
  "tool-arguments": { label: "Tool call's arguments", help: "The arguments of a tool call, as the JSON text the model wrote." },
};

/** The note that a rule is left out of an agent's rules. */
export const skippedNote = (agent, problem) => `The output sanitizer of ${agent} does not apply a rule: ${problem}`;

export default {
  id: "output-sanitizer",
  title: "Output sanitizer",
  summary: "Rules that clean what a model writes before it is read: its text, a tool call's name, or its arguments.",
  options: [
    {
      id: "rules",
      kind: "rules",
      perAgent: true,
      label: "Cleaning rules",
      help: "Each rule replaces every match of a regular expression in what the model writes, before the answer is read: in its text, in a tool call's name, or in a tool call's arguments, for one tool or for all (leave Tool empty). Name rules run before argument rules, and the rules of each place run in their order. A block a rule may clean reaches the screen once it is whole. Each change is recorded in the session.",
      fields: [
        { id: "where", kind: "select", label: "Where", choices: WHERE.map((id) => ({ id, ...WHERE_LABELS[id] })) },
        { id: "tool", kind: "text", label: "Tool" },
        { id: "match", kind: "text", label: "Pattern" },
        { id: "replace", kind: "text", label: "Replace with" },
      ],
      presets: { littlewhale: [], deepseek: [], kilo: [], unsloth: [] },
      from: { deepseek: "none", kilo: "none", unsloth: "none" },
    },
  ],
  behaviors: [
    { id: "cleans-text", text: "A text rule that removes <|im_end|>: an answer Done.<|im_end|> is read, logged, and returned as Done.", on: "scripted" },
    { id: "cleans-tool-name", text: "A name rule that removes the prefix functions.: a call of functions.write runs write.", on: "scripted" },
    { id: "cleans-tool-arguments", text: "An argument rule for write that renames \"path\" to \"file_path\": a call of write with path writes the file. A rule for write leaves a call of read as written. A call written as text is read by text-tool-calls before any rule, so a rule cleans the call it made.", on: "scripted" },
    { id: "other-agent-untouched", text: "A rule set for another agent changes nothing in this agent's answers.", on: "scripted" },
    { id: "application-noted", text: "Each rule that changed an answer leaves a plugin:littlewhale/output-sanitizer record in the agent's session, with the rule's number, where, the tool, what it found, and a sentence.", on: "scripted" },
  ],
  /**
   * The plugin's root row with each agent's usable rules, when some agent has one; a note for each rule left out.
   * @param {{ definition: { agents: { id: string, name: string }[] }, options: { rules: object[] }, optionsFor: (agent: object) => { rules: object[] } }} input
   */
  compile({ definition, options, optionsFor }) {
    const notes = new Set();
    const usable = (rules, name) => {
      for (const problem of ruleProblems(rules)) notes.add(skippedNote(name, problem.text));
      return usableRules(rules);
    };
    const agents = Object.fromEntries(definition.agents.map((agent) => [presetIdOf(agent.id), { rules: usable(optionsFor(agent).rules, agent.name) }]));
    const table = { options: { rules: usableRules(options.rules) }, agents };
    const any = [table.options, ...Object.values(agents)].some((entry) => entry.rules.length);
    if (!any && !notes.size) return {};
    return { ...(any ? { root: [{ id: "littlewhale-output-sanitizer", name: PLUGIN, config: { table } }] } : {}), notes: [...notes] };
  },
};
