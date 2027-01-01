// The agents family's Cordis plugin, mounted in an agent's preset: it registers the family's tools the agent has,
// under their library ids, with the descriptions and parameters of the library (texts.mjs). Launching goes through
// the subagents feature's service, messaging through the agent-messaging feature's, and set_model records its
// choice through the agent-definition feature's, so that continuing the session keeps it. `structured_output` is
// not registered here: DeepSeek Harness registers it in a subagent launched with an output schema.
import { importDsh } from "../../runtime/dsh.mjs";
import { agentNeededText, REFUSAL, backgroundText, backgroundWaitingText, closestNames, labelOf, taskText, unknownModelText } from "../../features/subagents/rules.mjs";
import { agentListText, describeInstance } from "../../features/agent-messaging/rules.mjs";
import { effortSetText, libraryTool, MODEL_UNKNOWN_TEXT, modelSetText, notALevelText, notYourModelText, parametersOf, replaceAppendix, withEfforts, withModels, withoutLaunchLimit } from "./texts.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-agent-tools";

/** The tool registry, the model service, and the three features' services. */
export const inject = ["tools", "llm", "littlewhaleAgents", "littlewhaleSubagents", "littlewhaleMessaging"];

/** The launch tools, which an agent at the harness's delegation depth does not see. */
const LAUNCH_TOOLS = new Set(["subagent", "subagent_fork"]);

/**
 * The parameters the subagent tool keeps under the harness's options.
 * @param {{ resumeChild: boolean, childModelChoice: string, subagentResult: string, structured: boolean }} config
 * @returns {(name: string) => boolean}
 */
export function subagentParameters(config) {
  return (parameter) => {
    if (parameter === "task_id") return config.resumeChild;
    if (parameter === "model") return config.childModelChoice === "caller-may-pick";
    if (parameter === "background") return config.subagentResult === "model-chooses";
    if (parameter === "output_schema") return config.structured;
    return true;
  };
}

/**
 * The launch tools' optional text parameters. A small model often fills one it means to leave out with "".
 * description and agent are a launch's; a continuation (task_id) does not read them.
 */
export const OPTIONAL_TEXTS = ["task_id", "name", "model", "description", "agent"];

/**
 * The arguments with each of the named text parameters that is empty or only spaces left out, as if never sent.
 * Any other value, such as "none", is kept: it is a name the model wrote.
 * @param {Record<string, unknown>} args
 * @param {string[]} [names]
 * @returns {Record<string, unknown>}
 */
export function withoutBlanks(args, names = OPTIONAL_TEXTS) {
  return Object.fromEntries(Object.entries(args).filter(([key, value]) => !(names.includes(key) && typeof value === "string" && !value.trim())));
}

/**
 * The agent a launch names, or, when it names none, the one agent the caller may launch. Undefined when it names
 * none and the caller may launch several or none; the named one is checked against the list by the caller.
 * @param {string | undefined} agent  the agent argument
 * @param {{ agentId: string, code: string }[]} launchable
 * @returns {string | undefined}
 */
export function agentOfLaunch(agent, launchable) {
  if (agent !== undefined) return agent;
  return launchable.length === 1 ? launchable[0].code : undefined;
}

/**
 * The parameters the launch tool's declaration marks required that a call may still leave out. A small model leaves
 * out what a schema marks optional, so the model is told agent is required; a launch that leaves it out anyway goes
 * to the one agent the caller may launch or is told which there are (agentOfLaunch, agentNeededText), and a
 * continuation does not read it.
 */
export const SHOWN_REQUIRED = ["agent"];

/**
 * A library tool's parameters as a call's arguments are checked against them: the names given are not required.
 * @param {{ name: string, required?: boolean }[]} parameters
 * @param {string[]} names
 * @returns {{ name: string, required?: boolean }[]}
 */
export function leftOutAllowed(parameters, names) {
  return parameters.map((item) => (names.includes(item.name) ? { ...item, required: false } : item));
}

/**
 * A tool definition whose declaration, what the model is offered, also marks the names given required. DeepSeek
 * Harness's `defineTool` checks a call's arguments in `execute` against the schema it was given, so that check is
 * unchanged.
 * @param {{ parameters: { properties?: Record<string, unknown>, required?: string[] } }} definition
 * @param {string[]} names
 * @returns {object}
 */
export function declaredRequired(definition, names) {
  const { properties = {}, required = [] } = definition.parameters;
  return { ...definition, parameters: { ...definition.parameters, required: Object.keys(properties).filter((name) => required.includes(name) || names.includes(name)) } };
}

/**
 * A tool definition whose declaration also closes a text parameter to the values given, so that a server that holds a
 * model to its strict tools holds it to them. A call's arguments are checked as with `declaredRequired`, without the
 * values, so one outside them still reaches the tool, whose refusal says which there are.
 * @param {{ parameters: { properties?: Record<string, object> } }} definition
 * @param {string} name  the parameter
 * @param {string[]} values  none leaves it open
 * @returns {object}
 */
export function declaredEnum(definition, name, values) {
  if (!values.length) return definition;
  const { properties = {} } = definition.parameters;
  return { ...definition, parameters: { ...definition.parameters, properties: { ...properties, [name]: { ...properties[name], enum: values } } } };
}

/**
 * A launch's label: its description, or the first words of its prompt when it gives none.
 * @param {{ description?: string, prompt?: string }} args
 * @returns {string}
 */
export function labelOfLaunch(args) {
  return args.description ?? labelOf(args.prompt);
}

/**
 * Whether a launch runs in the background.
 * @param {string} subagentResult
 * @param {boolean | undefined} asked  the background argument
 * @returns {boolean}
 */
export function inBackground(subagentResult, asked) {
  if (subagentResult === "background") return true;
  if (subagentResult === "model-chooses") return asked === true;
  return false;
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {object} config  see family.mjs
 */
export async function apply(ctx, config) {
  const [{ defineTool }, { HarnessError }] = await Promise.all([importDsh("core/tools/lib/index.js"), importDsh("llm/llm/lib/index.js")]);
  const toolError = (code, message) => new HarnessError(message, code);
  const agents = ctx.littlewhaleAgents;
  const subagents = ctx.littlewhaleSubagents;
  const messaging = ctx.littlewhaleMessaging;

  const effortsOf = async (model, signal) => {
    if (!model) return [];
    try {
      return ((await ctx.llm.resolveModelInfo(model.provider, model.model, signal)).reasoning?.efforts ?? []).map((level) => level.id);
    } catch {
      return [];
    }
  };

  const pickModel = (wanted) => {
    if (wanted === undefined) return null;
    const choice = config.harnessModels.find((model) => model.id === wanted || `${model.providerId}/${model.model}` === wanted);
    if (!choice) throw toolError("UNKNOWN_MODEL", unknownModelText(wanted, closestNames(wanted, config.harnessModels.map((model) => model.id))));
    return choice;
  };

  const launchResult = (outcome) => {
    if (outcome.state === "waiting") return backgroundWaitingText(outcome.taskId, outcome.parallel, outcome);
    return outcome.state === "running" ? backgroundText(outcome.taskId) : taskText({ ...outcome, resumable: config.resumeChild });
  };

  const run = {
    async subagent(sent, exec) {
      const args = withoutBlanks(sent);
      const background = inBackground(config.subagentResult, args.background);
      // A continuation needs only task_id and the prompt; whatever else it carries is a launch's and is not read.
      if (args.task_id !== undefined) {
        if (!config.resumeChild) throw toolError("RESUME_DISABLED", "This harness does not let a finished subagent be continued; launch a new one.");
        return launchResult(await subagents.resume({ caller: exec.agent, taskId: args.task_id, prompt: args.prompt, background, signal: exec.signal, call: exec }));
      }
      const agent = agentOfLaunch(args.agent, config.launchable);
      if (agent === undefined && config.launchable.length > 1) throw toolError("INVALID_ARGS", agentNeededText(config.launchable.map((entry) => entry.code), config.resumeChild));
      const target = config.launchable.find((entry) => entry.code === agent || entry.agentId === agent);
      if (!target) throw toolError("AGENT_NOT_LAUNCHABLE", REFUSAL.AGENT_NOT_LAUNCHABLE(agent ?? "an agent", config.launchable.map((entry) => entry.code)));
      const fork = config.childContext === "fork";
      const outcome = await subagents.launch({
        caller: exec.agent,
        agentId: target.agentId,
        prompt: args.prompt,
        label: labelOfLaunch(args),
        name: args.name,
        background,
        fork,
        picked: config.childModelChoice === "caller-may-pick" ? pickModel(args.model) : null,
        outputSchema: args.output_schema,
        signal: exec.signal,
        call: exec,
      });
      return launchResult(outcome);
    },
    async subagent_fork(sent, exec) {
      const args = withoutBlanks(sent);
      const outcome = await subagents.launch({
        caller: exec.agent,
        prompt: args.prompt,
        label: labelOfLaunch(args),
        name: args.name,
        background: inBackground(config.subagentResult, args.background),
        fork: true,
        signal: exec.signal,
        call: exec,
      });
      return launchResult(outcome);
    },
    async list_subagent_models() {
      return config.harnessModels.map((model) => `${model.id}: ${model.name} (${model.provider})`).join("\n") || "No models.";
    },
    async send_message(args, exec) {
      return messaging.send({ caller: exec.agent, to: args.agent, message: args.message, signal: exec.signal });
    },
    async list_agents(_args, exec) {
      return agentListText(messaging.list({ caller: exec.agent }));
    },
    async wait_agent(args, exec) {
      const { timedOut, entries } = await messaging.wait({ caller: exec.agent, names: args.agents, timeoutMs: args.timeout_ms, signal: exec.signal });
      if (timedOut) return `The wait timed out. Still working:\n${entries.map(describeInstance).join("\n")}`;
      if (!entries.length) return "You have launched no subagents, so there is nothing to wait for; a message for you is pending, if any.";
      return entries.map(describeInstance).join("\n");
    },
    async interrupt_agent(args, exec) {
      return messaging.interrupt({ caller: exec.agent, name: args.agent });
    },
    async set_model(args, exec) {
      const choice = config.models.find((item) => item.id === args.model);
      if (!choice) throw toolError("UNKNOWN_MODEL", notYourModelText(args.model, config.models.map((item) => item.id)));
      const selection = { provider: choice.provider, model: choice.model, ...(choice.effort ? { reasoningEffort: choice.effort } : {}) };
      exec.agent.model.select(selection);
      agents.recordModelChoice(exec.agent, selection);
      return modelSetText(choice.name, choice.provider);
    },
    async set_reasoning_effort(args, exec) {
      const route = exec.agent.model.current();
      if (!route) throw toolError("MODEL_UNKNOWN", MODEL_UNKNOWN_TEXT);
      const levels = await effortsOf(route, exec.signal);
      if (!levels.includes(args.effort)) throw toolError("UNKNOWN_LEVEL", notALevelText(args.effort, levels));
      const selection = { provider: route.provider, model: route.model, reasoningEffort: args.effort };
      exec.agent.model.select(selection);
      agents.recordModelChoice(exec.agent, selection);
      return effortSetText(args.effort);
    },
  };

  for (const id of config.tools) {
    const execute = run[id];
    if (!execute) continue;
    const library = libraryTool(id);
    let description = library.description;
    let parameters = parametersOf(library.parameters);
    if (id === "subagent") {
      description = replaceAppendix(config.launchLimit ? description : withoutLaunchLimit(description), config.launchableText);
      // The description lists the agents; a name outside it is refused with the swarm's reason rather than a schema error,
      // so the schema a call is checked against does not close agent to them; only the declaration does.
      parameters = parametersOf(leftOutAllowed(library.parameters, SHOWN_REQUIRED), subagentParameters(config));
    }
    if (id === "set_model") description = withModels(description, config.models, config.models[0]?.id);
    if (id === "set_reasoning_effort") description = withEfforts(description, await effortsOf(config.models[0]), config.models[0]?.effort);
    if (id === "subagent_fork") parameters = parametersOf(library.parameters, (parameter) => parameter !== "background" || config.subagentResult === "model-chooses");
    const definition = defineTool({
      name: id,
      description,
      parameters,
      output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
      // Launches run at once, as DeepSeek Harness's subagent tool runs them; the swarm's limits admit, hold, or refuse each.
      isConcurrencySafe: () => id !== "set_model" && id !== "set_reasoning_effort",
      async execute(args, exec) {
        if (!exec.agent) throw toolError("NO_AGENT", `${id} needs a calling agent.`);
        return await execute(args ?? {}, exec);
      },
    });
    ctx.tools.register(
      id === "subagent" ? declaredEnum(declaredRequired(definition, SHOWN_REQUIRED), "agent", config.launchable.map((entry) => entry.code)) : definition,
      LAUNCH_TOOLS.has(id) ? { when: ({ agent }) => subagents.depthOf(agent) < config.maxDepth } : {},
    );
  }
}
