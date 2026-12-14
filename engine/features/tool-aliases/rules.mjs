// The tool-aliases feature's rules, as plain functions: reading an agent's alias rules (their parameters and
// arguments texts parsed and checked, with a sentence for each problem), filling a call's target arguments from the
// templates, and leaving the tools an alias replaces out of a request. It registers nothing and runs no tool
// (plugin.mjs does), and does not decide which agent has which rules (feature.mjs does).

/** The request field the plugin sets for an agent whose aliases replace tools: `{ hide: string[] }`. */
export const FIELD = "toolAliases";

/** A tool name the runtime registers and a provider accepts: 1 to 64 letters, digits, `-`, `_`, a letter first. */
export const TOOL_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

/** The engine's own tool names an alias may not take beside the families' tools: the program tool and MCP tools. */
const ENGINE_NAMES = [(name) => name === "run_code", (name) => name.startsWith("mcp__")];

/** A placeholder of a template: `{name}`, a parameter of the alias. */
const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_-]*)\}/g;

/** A template that is one placeholder and nothing else, whose value keeps its type. */
const WHOLE = /^\{([A-Za-z_][A-Za-z0-9_-]*)\}$/;

/**
 * One alias of an agent, its texts parsed.
 * @typedef {object} Alias
 * @property {string} name  the tool the model is offered
 * @property {string} description
 * @property {object} parameters  a JSON Schema whose type is "object"
 * @property {string} calls  the tool a call runs, by its library id
 * @property {Record<string, unknown>} arguments  target argument → template (a string) or a constant value
 * @property {boolean} replaces  whether the target is left out of what the agent is offered
 */

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** The start of every sentence about one alias. */
const about = (name, agent) => `The tool alias ${JSON.stringify(String(name))} of ${agent.name ?? agent.id}`;

/**
 * Refusal sentences, said to the person or the training that wrote the rule when the node opens.
 */
export const REFUSALS = {
  name: (name, agent) => `${about(name, agent)}: its name is not a tool name. Use 1 to 64 letters, digits, "-" or "_", starting with a letter.`,
  taken: (name, agent) => `${about(name, agent)}: an engine tool is named ${name}. Give the alias another name.`,
  twice: (name, agent) => `${about(name, agent)}: an alias of that name is declared twice. Keep one.`,
  callsAlias: (name, agent, calls) => `${about(name, agent)}: it calls a tool alias, ${calls}. Make it call the tool that alias calls.`,
  noTarget: (name, agent) => `${about(name, agent)}: it names no tool to call. Set calls to the id of a tool the agent has.`,
  parametersJson: (name, agent, error) => `${about(name, agent)}: its parameters are not JSON (${error}). Write them as a JSON Schema whose type is "object".`,
  parametersShape: (name, agent) => `${about(name, agent)}: its parameters are not a JSON Schema whose type is "object". Write them as one, with each parameter under "properties".`,
  argumentsJson: (name, agent, error) => `${about(name, agent)}: its arguments are not JSON (${error}). Write them as a JSON object of the target's argument names to templates such as "{title}".`,
  argumentsShape: (name, agent) => `${about(name, agent)}: its arguments are not a JSON object. Write them as a JSON object of the target's argument names to templates such as "{title}".`,
  undeclared: (name, agent, argument, parameter) => `${about(name, agent)}: the argument ${argument} names {${parameter}}, which its parameters do not declare. Declare ${parameter} under "properties", or take it out of the template.`,
};

/** A JSON text parsed, or the parser's message. */
function parse(text) {
  try {
    return { value: JSON.parse(String(text)) };
  } catch (error) {
    return { error: String(error?.message ?? error) };
  }
}

/**
 * Read one agent's alias rules: each parsed, or a sentence for each problem.
 * @param {object[]} rules  the option's rules: `{ name, description, parameters, calls, arguments, replaces }`, the two texts unparsed
 * @param {{ agent: { id?: string, name?: string }, toolIds: string[] }} context  the agent, and every tool id of the engine's families
 * @returns {{ aliases: Alias[], problems: string[] }}
 */
export function readAliases(rules, { agent, toolIds }) {
  const aliases = [];
  const problems = [];
  const names = new Set((rules ?? []).map((item) => item?.name));
  const seen = new Set();
  for (const item of rules ?? []) {
    const { name } = item;
    const own = [];
    if (typeof name !== "string" || !TOOL_NAME.test(name)) own.push(REFUSALS.name(name, agent));
    else if (toolIds.includes(name) || ENGINE_NAMES.some((taken) => taken(name))) own.push(REFUSALS.taken(name, agent));
    else if (seen.has(name)) own.push(REFUSALS.twice(name, agent));
    seen.add(name);
    if (typeof item.calls !== "string" || !item.calls) own.push(REFUSALS.noTarget(name, agent));
    else if (names.has(item.calls)) own.push(REFUSALS.callsAlias(name, agent, item.calls));

    const parameters = parse(item.parameters);
    if (parameters.error) own.push(REFUSALS.parametersJson(name, agent, parameters.error));
    else if (!isObject(parameters.value) || parameters.value.type !== "object" || (parameters.value.properties !== undefined && !isObject(parameters.value.properties))) own.push(REFUSALS.parametersShape(name, agent));
    const templates = parse(item.arguments);
    if (templates.error) own.push(REFUSALS.argumentsJson(name, agent, templates.error));
    else if (!isObject(templates.value)) own.push(REFUSALS.argumentsShape(name, agent));

    if (!own.length) {
      const declared = Object.keys(parameters.value.properties ?? {});
      for (const [argument, template] of Object.entries(templates.value)) {
        if (typeof template !== "string") continue;
        for (const [, parameter] of template.matchAll(PLACEHOLDER)) {
          if (!declared.includes(parameter)) own.push(REFUSALS.undeclared(name, agent, argument, parameter));
        }
      }
    }
    if (own.length) problems.push(...own);
    else aliases.push({ name, description: String(item.description ?? ""), parameters: parameters.value, calls: item.calls, arguments: templates.value, replaces: item.replaces === true });
  }
  return { aliases, problems };
}

/**
 * The sentences for everything wrong with one agent's alias rules; none when they all read.
 * @param {object[]} rules
 * @param {{ agent: { id?: string, name?: string }, toolIds: string[] }} context
 * @returns {string[]}
 */
export function aliasProblems(rules, context) {
  return readAliases(rules, context).problems;
}

/**
 * One agent's aliases, or an error whose message is every problem's sentence, one per line.
 * @param {object[]} rules
 * @param {{ agent: { id?: string, name?: string }, toolIds: string[] }} context
 * @returns {Alias[]}
 * @throws {Error} when a rule does not read
 */
export function aliasesOf(rules, context) {
  const { aliases, problems } = readAliases(rules, context);
  if (problems.length) throw new Error(problems.join("\n"));
  return aliases;
}

/**
 * The target's arguments for one call of an alias. A template that is one placeholder takes the call's value as it
 * is, whatever its type; a placeholder inside a longer text takes the value as text (JSON for an object); a value
 * that is not a string is a constant. A target argument whose template names an argument the call left out is left
 * out.
 * @param {Record<string, unknown>} templates
 * @param {Record<string, unknown>} args  the alias call's arguments
 * @returns {Record<string, unknown>}
 */
export function mapArguments(templates, args) {
  const given = isObject(args) ? args : {};
  const has = (parameter) => Object.hasOwn(given, parameter) && given[parameter] !== undefined;
  const out = {};
  for (const [argument, template] of Object.entries(templates)) {
    if (typeof template !== "string") {
      out[argument] = structuredClone(template);
      continue;
    }
    const whole = WHOLE.exec(template);
    if (whole) {
      if (has(whole[1])) out[argument] = structuredClone(given[whole[1]]);
      continue;
    }
    const named = [...template.matchAll(PLACEHOLDER)].map((match) => match[1]);
    if (!named.every(has)) continue;
    out[argument] = template.replace(PLACEHOLDER, (_, parameter) => (typeof given[parameter] === "string" ? given[parameter] : JSON.stringify(given[parameter])));
  }
  return out;
}

/**
 * The tools an agent's aliases replace, each once.
 * @param {Alias[]} aliases
 * @returns {string[]}
 */
export function hiddenOf(aliases) {
  return [...new Set(aliases.filter((alias) => alias.replaces).map((alias) => alias.calls))];
}

/**
 * A request body without the named tools, in OpenAI's shape (`tools[].function.name`) and Anthropic's
 * (`tools[].name`). A body without tools is left as it is.
 * @param {Record<string, unknown>} body  changed in place
 * @param {string[]} names
 * @returns {Record<string, unknown>}
 */
export function withoutTools(body, names) {
  if (!Array.isArray(body.tools)) return body;
  body.tools = body.tools.filter((tool) => !names.includes(tool?.function?.name ?? tool?.name));
  return body;
}
