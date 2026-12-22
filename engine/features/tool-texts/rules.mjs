// The tool-texts feature's rules: which agents have texts of their own, and a model request's tool list with those
// texts in place of the library's. A rule `{ tool, parameter, text }` replaces the description of the tool named
// `tool` (an empty `parameter`) or of one of its parameters (`parameter`, dots naming one inside another). The
// rewrite reads every wire shape the gateway forwards: OpenAI Chat Completions and Responses, Anthropic Messages,
// and Gemini. It does not decide which agent a request belongs to (plugin.mjs) nor when it runs (transforms.mjs).
import { presetIdOf } from "../provider-connections/agent-models.mjs";

/** @typedef {{ tool: string, parameter: string, text: string }} ToolTextRule */

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * The rules of each agent that has some, by the preset the runtime composes it on.
 * @param {{ definition: { agents: { id: string }[] }, optionsFor: (agent: object) => { toolTexts?: ToolTextRule[] } }} input
 * @returns {Record<string, ToolTextRule[]>}
 */
export function rulesTable({ definition, optionsFor }) {
  const table = {};
  for (const agent of definition.agents) {
    const rules = optionsFor(agent).toolTexts ?? [];
    if (rules.length) table[presetIdOf(agent.id)] = rules;
  }
  return table;
}

/**
 * The declaration of each tool in one entry of a request's `tools`, with the key that holds its JSON schema:
 * `function` (Chat Completions), `functionDeclarations` (Gemini), or the entry itself (Responses, Anthropic).
 * @param {object} entry  a copy, which the caller may change
 * @returns {{ declaration: object, schemaKey: string }[]}
 */
function declarationsOf(entry) {
  const list = isObject(entry.function) ? [entry.function] : Array.isArray(entry.functionDeclarations) ? entry.functionDeclarations.filter(isObject) : [entry];
  return list.map((declaration) => ({ declaration, schemaKey: ["parameters", "input_schema", "parametersJsonSchema"].find((key) => isObject(declaration[key])) ?? "parameters" }));
}

/**
 * The schema of a parameter named by a dotted path, descending through an array's `items`; null when the schema
 * has none.
 * @param {unknown} schema
 * @param {string} path
 * @returns {object | null}
 */
function propertyAt(schema, path) {
  let node = schema;
  for (const name of path.split(".")) {
    while (isObject(node) && !isObject(node.properties) && isObject(node.items)) node = node.items;
    node = isObject(node) && isObject(node.properties) ? node.properties[name] : undefined;
    if (!isObject(node)) return null;
  }
  return node;
}

/**
 * A request body whose tool `tool` is offered without one of its own parameters. The body given is not changed.
 * @param {Record<string, unknown>} body
 * @param {string} tool
 * @param {string} parameter
 * @returns {Record<string, unknown>}
 */
export function withoutParameter(body, tool, parameter) {
  if (!Array.isArray(body?.tools)) return body;
  const tools = body.tools.map((entry) => {
    if (!isObject(entry)) return entry;
    const copy = structuredClone(entry);
    const schemas = declarationsOf(copy).filter(({ declaration }) => declaration.name === tool).map(({ declaration, schemaKey }) => declaration[schemaKey]).filter((schema) => isObject(schema?.properties) && Object.hasOwn(schema.properties, parameter));
    for (const schema of schemas) {
      delete schema.properties[parameter];
      if (Array.isArray(schema.required)) schema.required = schema.required.filter((name) => name !== parameter);
    }
    return schemas.length ? copy : entry;
  });
  return { ...body, tools };
}

/**
 * A request body whose tools carry the rules' texts. Rules apply in order, so a later rule for the same text wins;
 * a rule whose tool or parameter the request does not offer changes nothing. The body given is not changed.
 * @param {Record<string, unknown>} body
 * @param {ToolTextRule[]} rules
 * @returns {Record<string, unknown>}
 */
export function applyToolTexts(body, rules) {
  if (!Array.isArray(body?.tools) || !rules.length) return body;
  const tools = body.tools.map((entry) => {
    if (!isObject(entry)) return entry;
    const copy = structuredClone(entry);
    let changed = false;
    for (const { declaration, schemaKey } of declarationsOf(copy)) {
      for (const rule of rules) {
        if (rule.tool !== declaration.name) continue;
        const target = rule.parameter ? propertyAt(declaration[schemaKey], rule.parameter) : declaration;
        if (!target) continue;
        target.description = rule.text;
        changed = true;
      }
    }
    return changed ? copy : entry;
  });
  return { ...body, tools };
}
