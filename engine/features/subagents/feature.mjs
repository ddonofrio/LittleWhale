// The subagents feature: an agent launches another agent of its swarm as a child session, within the swarm's
// limits (subagents allowed, which agents, how many in all; past how many at the same time, a launch waits its turn)
// and the harness's depth, and receives its answer in the tool result or later as a message. The swarm's limits are fields of the swarm
// (definition/README.md); this feature's options are the harness's. The rules are rules.mjs; plugin.mjs applies
// them; the agents tool family offers the tools.
import { CHILD_CONTEXTS, MODEL_CHOICES, PARALLEL_SCOPES, parseModelRef, RESULT_DELIVERIES } from "./rules.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/**
 * How many subagents DeepSeek Harness's own runtime lets one subagent tree run at once. The swarm's limits are
 * enforced by this feature, and one of them may be none, so the runtime's own is the largest it takes.
 */
export const RUNTIME_ACTIVE_LIMIT = Number.MAX_SAFE_INTEGER;

/**
 * A note for the user when `subagentModel` names no model of the definition.
 * @param {string} value
 * @returns {string}
 */
export function subagentModelNote(value) {
  return `The subagent model "${value}" is not "<provider id>/<model id>" of a provider of this harness, so launched agents without a model of their own cannot run.`;
}

export default {
  id: "subagents",
  title: "Subagents",
  summary: "How agents launch other agents of their swarm, how deep, with what context and model, and how the answer comes back.",
  options: [
    {
      id: "maxDepth",
      kind: "number",
      min: 0,
      max: 8,
      label: "Delegation depth",
      help: "How many levels of subagents may launch subagents of their own. 1 lets root agents launch, and their subagents not; 0 lets no agent launch. Small models lose track past one level.",
      presets: { littlewhale: 1, deepseek: 1, kilo: 1, unsloth: 0 },
      from: { deepseek: "subagent maxDepth", kilo: "subagent_depth", unsloth: "no subagents" },
    },
    {
      id: "parallelScope",
      kind: "select",
      advanced: true,
      label: "Running-at-once limit applies to",
      help: "What a swarm's “at the same time” number counts. Each swarm: all the subagents of the swarm together. Each root agent's tree: those under one root agent, at any depth. Each agent that launches: only those that agent launched itself. A subagent that waits for one of its own still counts in the first two, so with one at a time only the third lets subagents launch.",
      choices: [
        { id: "swarm", label: "Each swarm", help: "All the subagents of a swarm share the number. Two swarms each have their own." },
        { id: "tree", label: "Each root agent's tree", help: "The subagents under one root agent, at any depth, share the number." },
        { id: "caller", label: "Each agent that launches", help: "Each agent has the number for the subagents it launches itself, and each of those has it again for its own." },
      ],
      presets: { littlewhale: "swarm", deepseek: "tree", kilo: "tree", unsloth: "tree" },
      from: { deepseek: "maxActiveSubagents, shared by a subagent tree", kilo: "none: no limit", unsloth: "no subagents" },
    },
    {
      id: "childContext",
      kind: "select",
      label: "Subagent context",
      help: "What a launched agent sees first: only its own prompt and the task (fresh), the caller's finished turns too (fork), or either, chosen by the caller with subagent or subagent_fork. A forked context overflows small windows.",
      choices: [
        { id: "fresh", label: "Fresh", help: "The subagent sees its prompt and the task." },
        { id: "fork", label: "Fork", help: "The subagent is a copy of the caller that also sees its finished turns." },
        { id: "model-chooses", label: "Caller chooses", help: "subagent starts fresh; subagent_fork forks." },
      ],
      presets: { littlewhale: "fresh", deepseek: "model-chooses", kilo: "fresh", unsloth: "fresh" },
      from: { deepseek: "subagent (spawn) and subagent_fork (fork)", kilo: "task: always a fresh session", unsloth: "no subagents" },
    },
    {
      id: "subagentResult",
      kind: "select",
      label: "Subagent answer",
      help: "Whether the launch tool waits and returns the subagent's answer (foreground), returns at once with the answer arriving later as a message (background), or lets the caller choose each time. Small models forget to wait for a later answer.",
      choices: [
        { id: "foreground", label: "Wait for it", help: "The tool returns the subagent's answer." },
        { id: "background", label: "Arrives later", help: "The tool returns at once; the answer arrives as a message." },
        { id: "model-chooses", label: "Caller chooses", help: "The tool takes a background parameter, waiting by default." },
      ],
      presets: { littlewhale: "foreground", deepseek: "background", kilo: "model-chooses", unsloth: "foreground" },
      from: { deepseek: "subagent completion notice (always background)", kilo: "task background parameter", unsloth: "no subagents" },
    },
    {
      id: "childModelChoice",
      kind: "select",
      label: "Subagent model",
      help: "Whether a launched agent always runs its own model, or the caller may pick another of the harness's models for it.",
      choices: [
        { id: "agent", label: "The agent's own", help: "A subagent runs its agent's first model." },
        { id: "caller-may-pick", label: "Caller may pick", help: "The launch tool takes a model parameter; list_subagent_models lists the choices." },
      ],
      presets: { littlewhale: "agent", deepseek: "agent", kilo: "caller-may-pick", unsloth: "agent" },
      from: { deepseek: "tool-subagent modelSelection", kilo: "task model and provider parameters", unsloth: "no subagents" },
    },
    {
      id: "subagentModel",
      kind: "text",
      maxLength: 300,
      advanced: true,
      label: "Model for agents without one",
      help: "“<provider id>/<model id>”, the model a launched agent runs when its agent has no model of its own. Empty: such an agent cannot be launched.",
      presets: { littlewhale: "", deepseek: "", kilo: "", unsloth: "" },
      from: { deepseek: "tool-subagent agentOptions", kilo: "subagent_model", unsloth: "no subagents" },
    },
    {
      id: "childDeniedTools",
      kind: "list",
      maxItems: 64,
      maxLength: 128,
      label: "Tools subagents never get",
      help: "Tool ids hidden from every launched agent, whatever its own tools.",
      presets: { littlewhale: ["ask_user_question"], deepseek: ["ask_user_question"], kilo: ["todo_write", "ask_user_question"], unsloth: [] },
      from: { deepseek: "DELEGATED_CALLER: subagents cannot ask the user", kilo: "subagent permissions: todowrite, question, suggest denied", unsloth: "no subagents" },
    },
    {
      id: "resumeChild",
      kind: "toggle",
      label: "Continue a finished subagent",
      help: "Whether the launch tool takes a task_id that continues a subagent the caller launched before, with its conversation.",
      presets: { littlewhale: true, deepseek: true, kilo: true, unsloth: false },
      from: { deepseek: "send_message to an idle child starts a turn", kilo: "task task_id", unsloth: "no subagents" },
    },
  ],
  behaviors: [
    { id: "disabled-hides-launch", text: "When a swarm does not allow subagents, no agent of it is offered the launch tool.", on: "scripted" },
    { id: "description-lists-agents", text: "The launch tool's description lists exactly the agents the caller may launch, one line each, code then description.", on: "scripted" },
    { id: "not-launchable-refused", text: "Launching an agent the swarm does not list is refused with AGENT_NOT_LAUNCHABLE and a line that names those the caller may launch, and no session starts.", on: "scripted" },
    { id: "launches-per-agent", text: "An agent whose definition says which agents it may launch is offered those of its swarm alone, and its launch of another is refused; one whose definition leaves it no agent is not offered the launch tool.", on: "scripted" },
    { id: "depth-limit", text: "An agent at the maximum depth is not offered the launch tool, and a call to it is refused.", on: "scripted" },
    { id: "serial-limit", text: "A launch past the swarm's limit in all is refused at once, even after the earlier subagents finished, and while others wait for a place.", on: "scripted" },
    { id: "no-serial-limit", text: "A swarm with no limit in all launches as many subagents as its agents ask for, one after another.", on: "scripted" },
    { id: "fork-counts-own-launches", text: "A branch of a saved session counts against the swarm's limit in all only the subagents launched after its fork, not those of the conversation it was cut from.", on: "scripted" },
    { id: "parallel-limit-waits", text: "A launch past the swarm's limit at the same time waits for a place, starts once one ends, and returns its answer as if it had started at once; waiting launches start in the order they were made.", on: "scripted" },
    { id: "waiting-cancelled", text: "Stopping a caller's turn cancels the launches it waits to start: none of them runs.", on: "scripted" },
    { id: "continuation-waits", text: "A continuation of a finished subagent into a full swarm waits for a place as a launch does.", on: "scripted" },
    { id: "waits-on-itself", text: "A launch whose wait could never end, every place being held by its caller or by agents that themselves wait, is refused with WAITS_ON_ITSELF, and nothing waits.", on: "scripted" },
    { id: "background-waiting", text: "A launch in the background into a full swarm returns at once saying it waits for a free place, starts by itself when one is free, and its answer arrives later as a message.", on: "scripted" },
    { id: "waiting-listed", text: "list_agents lists a launch that waits as waiting for a free place, and interrupt_agent stops it before it starts.", on: "scripted" },
    { id: "parallel-per-swarm", text: "Two swarms with a limit of one at a time each run one subagent at the same time.", on: "scripted" },
    { id: "parallel-per-caller", text: "With the limit per caller and one at a time, a subagent launches one of its own while its caller waits for it; a second launch of any one agent waits for its first.", on: "scripted" },
    { id: "error-resume", text: "A subagent that fails is reported in an error state with a hint naming its id, and the launch tool with that task_id continues the same session.", on: "scripted" },
    { id: "continue-with-prompt-only", text: "A continuation reads only task_id and prompt: whatever agent it names, or none, it continues the subagent named and launches no other.", on: "scripted" },
    { id: "label-from-prompt", text: "A launch without description, or with a blank one, runs, and its label is the first words of its prompt.", on: "scripted" },
    { id: "agent-shown-required", text: "The launch tool's declaration marks prompt and agent required, and description not.", on: "scripted" },
    { id: "agent-shown-closed", text: "The launch tool's declaration closes agent to the codes of the agents the caller may launch, in the order its description lists them; a call is not checked against them, so an agent's id still launches it.", on: "scripted" },
    { id: "agent-left-out", text: "A launch without agent, or with a blank one, though the declaration marks it required, goes to the one agent the caller may launch; where it may launch several, it is refused with INVALID_ARGS and a text that names them, and no session starts.", on: "scripted" },
    { id: "empty-optional-is-absent", text: "A task_id, name, or model sent empty or blank is read as left out: the call launches a new subagent, named and run on its agent's model as if it had been omitted.", on: "scripted" },
    { id: "unknown-task-refused", text: "A task_id that names no subagent the caller launched, such as none, is refused with UNKNOWN_TASK, and nothing is launched.", on: "scripted" },
    { id: "no-model-refused", text: "Launching an agent without a model, with no subagent model set, is refused with a reason, and no session starts.", on: "scripted" },
    { id: "cancel-cascades", text: "Stopping a caller stops the subagents it is running.", on: "scripted" },
    { id: "child-session-header", text: "A subagent's session is its own, and its header records its parent, its depth, and the origin subagent.", on: "scripted" },
  ],
  /**
   * The root row that admits and starts subagents, and the subagent runtime's own limits.
   * @param {{ definition: import("../../definition/types.mjs").Definition, options: Record<string, any>, routes: Record<string, string> }} input
   */
  compile({ definition, options, routes = {} }) {
    const notes = [];
    let subagentModel = null;
    const ref = parseModelRef(options.subagentModel);
    if (options.subagentModel) {
      if (ref && routes[ref.providerId]) subagentModel = { provider: routes[ref.providerId], model: ref.modelId, effort: null };
      else notes.push(subagentModelNote(options.subagentModel));
    }
    void definition;
    return {
      patch: [{ id: "subagent", config: { maxActiveSubagents: RUNTIME_ACTIVE_LIMIT, maxDepth: options.maxDepth } }],
      root: [
        {
          id: "littlewhale-subagents",
          name: PLUGIN,
          config: {
            maxDepth: options.maxDepth,
            parallelScope: options.parallelScope,
            childDeniedTools: [...options.childDeniedTools],
            resumeChild: options.resumeChild,
            subagentModel,
          },
        },
      ],
      notes,
    };
  },
};

export { CHILD_CONTEXTS, MODEL_CHOICES, PARALLEL_SCOPES, RESULT_DELIVERIES };
