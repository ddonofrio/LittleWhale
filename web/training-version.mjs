// A trained version: what Agent training changes of the workflow it trains, kept as a folder of files that the
// adjuster edits with its file tools and the trainer reads back. The version holds the workflow whole, every part in
// one form: its nodes and arrows (`workflow.json`), each harness its nodes run (`harnesses/<folder>/`: its name, its
// swarms, its options), each swarm of those harnesses (`swarms/<folder>/swarm.json`: its agents, which start, their
// memory, which are launched), and each agent of those swarms (`agents/<folder>/`, the same files for each). A part
// that existed and one the adjuster adds are written the same way; a folder deleted takes its part out. What stays
// fixed is what the workflow receives and gives back: its start and its ends (`checkVersion`). A version never changes
// a saved item: `applyVersion` returns copies of the items with what the version changes of them applied, and leaves
// every part whose files are as version 0 would write them as saved.
//
//   { workflow: { startId, nodes: [{ id, kind: "user" | "harness", label, harness?: "<harness folder>" }],
//                 edges: [{ from, to, on?: "plan", fresh?: true }] },
//     harnesses: { "<folder>": { harness: { name, swarms: ["<swarm folder>"] }, options: { "<feature>": { "<option>": value } } } },
//     swarms: { "<folder>": { swarm: { name, agents: [{ agent: "<agent folder>", starts, memory }], launches: ["<agent folder>"], parallel, serial } } },
//     agents: { "<folder>": {
//       prompt: "<text>",
//       agent: { name, toolDescription, tools: ["<library path>"], effort: "<level>" | null, sampling: { temperature, ... },
//                options: { "<feature>": { "<option>": value } } },
//       toolTexts: { "<tool id>": { description, parameters: { "<name>": "<text>" } } },
//       reminders: [{ when, text, tool?, percent? }], sanitizer: [{ where, tool?, match, replace }],
//       aliases: [{ name, description, parameters: <JSON Schema>, calls, arguments: { "<target argument>": "<template>" }, replaces }] } } }
//
// The last four of an agent are levers the engine has as features (`FEATURE_LEVERS`): each file is translated into its
// feature's flat rules and applied as that agent's own option of that feature, in every harness that holds the agent.
// A folder is named from its item's name (`foldersOf`).
//
// Every function here is pure but `readVersion` and `writeVersion`, which touch only the folder they are given.
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import outputSanitizer from "../engine/features/output-sanitizer/feature.mjs";
import { ruleProblems as sanitizerProblems, WHERE } from "../engine/features/output-sanitizer/rules.mjs";
import { aliasRuleProblems } from "../engine/features/permission-rules/rule.mjs";
import reminders from "../engine/features/reminders/feature.mjs";
import { WHEN } from "../engine/features/reminders/rules.mjs";
import toolAliases from "../engine/features/tool-aliases/feature.mjs";
import { declarationOf, readAliases } from "../engine/features/tool-aliases/rules.mjs";
import toolTexts from "../engine/features/tool-texts/feature.mjs";
import { families } from "../engine/tools/index.mjs";
import { promptText } from "./public/agent.js";
import { normalizeHarness } from "./public/harness.js";
import { SCALE } from "./public/reasoning-effort.js";
import { LIMITS as SWARM_LIMITS, MEMORY_TYPES, normalizeSwarm } from "./public/swarm.js";
import { LIMITS as WORKFLOW_LIMITS, normalizeWorkflow } from "./public/workflow.js";

/** The limits a version's texts and counts have: those the saved items already have (web/server.mjs, swarm.js, workflow.js). */
export const LIMITS = {
  prompt: 200_000,
  toolDescription: 1000,
  tools: 300,
  name: SWARM_LIMITS.name,
  agents: SWARM_LIMITS.agents,
  parallel: SWARM_LIMITS.parallel,
  serial: SWARM_LIMITS.serial,
  nodes: WORKFLOW_LIMITS.nodes,
  edges: WORKFLOW_LIMITS.edges,
  label: WORKFLOW_LIMITS.label,
};

/** The sampling fields a definition's model takes (engine/definition/types.mjs, `Sampling`); the engine checks ranges. */
const SAMPLING_FIELDS = ["temperature", "topP", "topK", "minP", "presencePenalty", "frequencyPenalty", "repetitionPenalty", "maxTokens"];

/** A folder's name. */
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** A workflow node's id, as workflow.js takes it. */
const NODE_ID = /^[a-z0-9-]{1,40}$/;
/** The kinds of folder a version holds, each with the noun a sentence names one by and what its folder is named from. */
export const KINDS = {
  harnesses: { noun: "harness", fallback: "harness" },
  swarms: { noun: "swarm", fallback: "swarm" },
  agents: { noun: "agent", fallback: "agent" },
};

const WANTED = "a change no file expresses goes in your answer's wanted";
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isOptionMap = (value) => isObject(value) && Object.values(value).every(isObject);
const isText = (value) => typeof value === "string";
const isTextList = (value) => Array.isArray(value) && value.every(isText);
const isSampling = (value) => isObject(value) && Object.values(value).every((n) => typeof n === "number" && Number.isFinite(n));
const count = (n) => n.toLocaleString("en-US");
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

const MEMORY_IDS = MEMORY_TYPES.map((type) => type.id);
const AGENT_FIELDS = {
  name: { check: isText, what: "a text" },
  toolDescription: { check: isText, what: "a text" },
  tools: { check: isTextList, what: 'a list of tool library paths, such as ["littlewhale/files/read.json"]' },
  effort: { check: (value) => value === null || isText(value), what: "null or a level of reasoning effort" },
  sampling: { check: isSampling, what: `an object of numbers, its fields among ${SAMPLING_FIELDS.join(", ")}`, fields: SAMPLING_FIELDS },
  options: { check: isOptionMap, what: 'an object of features, each an object of options, such as { "step-limit": { "maxSteps": 40 } }' },
};
const HARNESS_FIELDS = {
  name: { check: isText, what: "a text" },
  swarms: { check: isTextList, what: "a list of folders of version/swarms/" },
};
const MEMBER_FIELDS = {
  agent: { check: isText, what: "a folder of version/agents/" },
  starts: { check: (value) => typeof value === "boolean", what: "true or false" },
  memory: { check: (value) => isObject(value) && Object.values(value).every(isText), what: `an object of access, its fields ${MEMORY_IDS.join(", ")}` },
};
const SWARM_FIELDS = {
  name: { check: isText, what: "a text" },
  agents: { check: Array.isArray, what: 'a list of members, such as [{ "agent": "<agent folder>", "starts": true, "memory": { ... } }]' },
  launches: { check: isTextList, what: "a list of folders of version/agents/" },
  parallel: { check: Number.isInteger, what: "a whole number" },
  serial: { check: (value) => value === null || Number.isInteger(value), what: "a whole number, or null for no limit" },
};
const NODE_FIELDS = {
  id: { check: isText, what: "the node's id: lower-case letters, digits and hyphens" },
  kind: { check: (value) => value === "user" || value === "harness", what: "user or harness" },
  label: { check: isText, what: "a text" },
  harness: { check: isText, what: "a folder of version/harnesses/", optional: true },
};
const EDGE_FIELDS = {
  from: { check: isText, what: "a node's id" },
  to: { check: isText, what: "a node's id" },
  on: { check: (value) => value === "plan", what: '"plan", for an arrow that carries the plan its harness hands over', optional: true },
  fresh: { check: (value) => typeof value === "boolean", what: "true or false", optional: true },
};

const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const REMINDER_FIELDS = {
  when: { check: isText, what: `one of ${WHEN.join(", ")}` },
  text: { check: isText, what: "the text the model reads" },
  tool: { check: isText, what: "a tool's id", optional: true },
  percent: { check: isNumber, what: "a whole number from 0 to 100", optional: true },
};
const SANITIZER_FIELDS = {
  where: { check: isText, what: `one of ${WHERE.join(", ")}` },
  tool: { check: isText, what: "the name a call gives its tool", optional: true },
  match: { check: isText, what: "a regular expression, as a text" },
  replace: { check: isText, what: "the text each match is replaced with" },
};
const ALIAS_FIELDS = {
  name: { check: isText, what: "the tool's name the model is offered" },
  description: { check: isText, what: "what the model reads about the tool" },
  parameters: { check: isObject, what: 'a JSON Schema whose type is "object", as an object' },
  calls: { check: isText, what: "the id of a tool the agent has" },
  arguments: { check: isObject, what: 'an object of the target\'s argument names to templates such as "pages/{title}.md"' },
  replaces: { check: (value) => typeof value === "boolean", what: "true or false" },
};

/** JSON text parsed, or the sentence that says it is not JSON. */
function parsed(file, text) {
  try {
    return { value: JSON.parse(text) };
  } catch (error) {
    return { problems: [`version/${file} is not valid JSON: ${error.message}.`] };
  }
}

/**
 * The value of a JSON file of the version that holds a list of rules, each an object whose fields `spec` gives
 * (field → { check, what, optional? }): a value that is not a list, an unknown field, a missing one, and a value of
 * the wrong kind are each a sentence naming the rule by its number.
 */
function readItems(file, text, { noun, example, spec }) {
  const { value, problems: bad } = parsed(file, text);
  if (bad) return { value: null, problems: bad };
  if (!Array.isArray(value)) return { value: null, problems: [`version/${file} must hold a JSON list, such as ${example}.`] };
  const problems = [];
  value.forEach((item, index) => {
    const at = `version/${file}: ${noun} ${index + 1}`;
    if (!isObject(item)) return problems.push(`${at} must be an object.`);
    for (const key of Object.keys(item)) {
      if (!Object.hasOwn(spec, key)) problems.push(`${at} has no field ${key}: its fields are ${Object.keys(spec).join(", ")}.`);
    }
    for (const [key, field] of Object.entries(spec)) {
      if (!Object.hasOwn(item, key)) {
        if (!field.optional) problems.push(`${at}: ${key} is missing; it is ${field.what}.`);
      } else if (!field.check(item[key])) problems.push(`${at}: ${key} must be ${field.what}.`);
    }
  });
  return { value: problems.length ? null : value, problems };
}

/** The value of tool-texts.json: tool id → `{ description?, parameters? }`, each text checked for its kind. */
function readToolTexts(file, text) {
  const { value, problems: bad } = parsed(file, text);
  if (bad) return { value: null, problems: bad };
  if (!isObject(value)) return { value: null, problems: [`version/${file} must hold one JSON object, such as { "read": { "description": "...", "parameters": { "file_path": "..." } } }.`] };
  const problems = [];
  for (const [tool, entry] of Object.entries(value)) {
    const at = `version/${file}: ${tool}`;
    if (!isObject(entry)) {
      problems.push(`${at} must be an object of description and parameters.`);
      continue;
    }
    const keys = Object.keys(entry);
    if (!keys.length) problems.push(`${at} holds no text: give it a description, parameters, or both, or take it out.`);
    for (const key of keys) if (key !== "description" && key !== "parameters") problems.push(`${at} has no field ${key}: its fields are description, parameters.`);
    if (Object.hasOwn(entry, "description") && !isText(entry.description)) problems.push(`${at}: description must be a text.`);
    if (Object.hasOwn(entry, "parameters") && !(isObject(entry.parameters) && Object.values(entry.parameters).every(isText))) problems.push(`${at}: parameters must be an object of parameter names to texts.`);
  }
  return { value: problems.length ? null : value, problems };
}

/** The value of options.json: an object of features, each an object of options. */
function readOptions(file, text) {
  const { value, problems: bad } = parsed(file, text);
  if (bad) return { value: null, problems: bad };
  if (!isOptionMap(value)) return { value: null, problems: [`version/${file} must hold an object of features, each an object of options, such as { "step-limit": { "maxSteps": 40 } }.`] };
  return { value, problems: [] };
}

/** The moments whose reminders name the tool they follow. */
const AFTER_CALL = ["after-tool", "after-tool-error"];

/**
 * The four levers the engine has as features, each a file of an agent's folder applied as that agent's own option of
 * that feature: `toRules` turns the file's value into the feature's flat rules, `fromRules` turns the rules back
 * (version 0 is made so from the place). The option's rules are the agent's whole value: the version holds what the
 * agent has, its own rules or else the place's.
 */
export const FEATURE_LEVERS = [
  {
    key: "toolTexts",
    file: "tool-texts.json",
    feature: toolTexts,
    option: "toolTexts",
    noun: "rule",
    toRules: (texts) =>
      Object.entries(texts).flatMap(([tool, entry]) => [
        ...(entry.description === undefined ? [] : [{ tool, parameter: "", text: entry.description }]),
        ...Object.entries(entry.parameters ?? {}).map(([parameter, text]) => ({ tool, parameter, text })),
      ]),
    fromRules: (rules) => {
      const texts = {};
      for (const { tool, parameter, text } of rules) {
        const entry = (texts[tool] ??= {});
        if (parameter) (entry.parameters ??= {})[parameter] = text;
        else entry.description = text;
      }
      return texts;
    },
  },
  {
    key: "reminders",
    file: "reminders.json",
    feature: reminders,
    option: "reminders",
    noun: "reminder",
    toRules: (list) => list.map((item) => ({ when: item.when, text: item.text, tool: item.tool ?? "", percent: item.percent ?? 0 })),
    fromRules: (rules) =>
      rules.map((rule) => ({ when: rule.when, text: rule.text, ...(AFTER_CALL.includes(rule.when) && rule.tool ? { tool: rule.tool } : {}), ...(rule.when === "context-over" ? { percent: rule.percent } : {}) })),
  },
  {
    key: "sanitizer",
    file: "sanitizer.json",
    feature: outputSanitizer,
    option: "rules",
    noun: "rule",
    toRules: (list) => list.map((item) => ({ where: item.where, tool: item.tool ?? "", match: item.match, replace: item.replace })),
    fromRules: (rules) => rules.map((rule) => ({ where: rule.where, ...(rule.tool ? { tool: rule.tool } : {}), match: rule.match, replace: rule.replace })),
  },
  {
    key: "aliases",
    file: "tool-aliases.json",
    feature: toolAliases,
    option: "aliases",
    noun: "alias",
    toRules: (list) => list.map((item) => ({ name: item.name, description: item.description, parameters: JSON.stringify(item.parameters), calls: item.calls, arguments: JSON.stringify(item.arguments), replaces: item.replaces })),
    fromRules: (rules) => rules.map((rule) => ({ name: rule.name, description: rule.description, parameters: JSON.parse(rule.parameters), calls: rule.calls, arguments: JSON.parse(rule.arguments), replaces: rule.replaces })),
  },
];

/** The four levers by their key. */
const BY_KEY = Object.fromEntries(FEATURE_LEVERS.map((lever) => [lever.key, lever]));

/** The feature's option a lever is applied as, with its rules' fields. */
const optionOf = (lever) => lever.feature.options.find((option) => option.id === lever.option);

/** The tool ids of the engine's families: an alias may not take one as its name. */
const FAMILY_TOOL_IDS = families.flatMap((family) => family.tools.map((tool) => tool.id));

/** A tool's id from its library path, as harnessDefinition takes it: the library's id, else the file's name. */
const idOf = (toolIds, path) => toolIds.get(path) ?? path.split("/").pop().replace(/\.json$/, "").replaceAll("-", "_");

/** An agent's value of a feature's option, its own over the place's, as the engine's compile reads it. */
const valueOf = (own, place, feature, option) => own?.[feature]?.[option] ?? place?.[feature]?.[option];
const ruleList = (value) => (Array.isArray(value) ? value.filter(isObject) : []);
const permissionRules = (value) => ruleList(value).filter((rule) => isText(rule.permission));

/**
 * What is wrong with one agent's aliases and the permission rules it runs under: each rule that the feature refuses
 * when the node opens, an alias whose target the agent does not have (when `offered` is known), and a permission
 * rule that names an alias by its own name, which the permission-rules feature refuses when the node opens.
 */
function aliasChecks({ aliasRules, aliasFile, offered = null, rules, rulesFile, who, toolsFile }) {
  const { aliases, problems } = readAliases(ruleList(aliasRules), { agent: { name: who }, toolIds: [...FAMILY_TOOL_IDS, ...(offered ?? [])] });
  const out = problems.map((problem) => `version/${aliasFile}: ${problem}`);
  for (const alias of offered ? aliases : []) {
    if (!offered.includes(alias.calls)) out.push(`version/${aliasFile}: the tool alias "${alias.name}" calls ${alias.calls}, which ${who} does not have; its tools are ${offered.join(", ")}. Make it call one of them, or give the agent that tool in ${toolsFile}.`);
  }
  const declarations = Object.fromEntries(aliases.map((alias) => [alias.name, declarationOf(alias)]));
  out.push(...aliasRuleProblems(permissionRules(rules), declarations, who).map((problem) => `version/${rulesFile}: ${problem}`));
  return out;
}

/** What is wrong with the reminders of a reminders.json beyond their shape, each naming the reminder by its number. */
function reminderChecks(file, list) {
  const problems = [];
  list.forEach((item, index) => {
    const at = `version/${file}: reminder ${index + 1}`;
    if (!WHEN.includes(item.when)) return problems.push(`${at}: when is "${item.when}"; it takes one of ${WHEN.join(", ")}.`);
    if (!item.text.trim()) problems.push(`${at}: its text is blank, and adds nothing.`);
    if (item.tool !== undefined && !AFTER_CALL.includes(item.when)) problems.push(`${at}: ${item.when} takes no tool; only ${AFTER_CALL.join(" and ")} do.`);
    if (item.when !== "context-over") {
      if (item.percent !== undefined) problems.push(`${at}: ${item.when} takes no percent; only context-over does.`);
    } else if (item.percent === undefined) problems.push(`${at}: context-over needs percent, the share of the window from 0 to 100.`);
    else if (!Number.isInteger(item.percent) || item.percent < 0 || item.percent > 100) problems.push(`${at}: percent is ${item.percent}; it takes a whole number from 0 to 100.`);
  });
  return problems;
}

/**
 * The value of a JSON file of the version, checked for its shape against `spec` (field → { check, what, fields?,
 * required? }, `required` mapping each inner field that must be present to what it is): an unknown field, a missing
 * one, and a value of the wrong kind are each a sentence.
 */
function readJson(file, text, spec) {
  const { value, problems: bad } = parsed(file, text);
  if (bad) return { value: null, problems: bad };
  if (!isObject(value)) return { value: null, problems: [`version/${file} must hold one JSON object.`] };
  const names = Object.keys(spec);
  const problems = [];
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(spec, key)) problems.push(`version/${file} has no field ${key}: its fields are ${names.join(", ")}; ${WANTED}.`);
  }
  for (const [key, field] of Object.entries(spec)) {
    if (!Object.hasOwn(value, key)) problems.push(`version/${file}: ${key} is missing; it is ${field.what}.`);
    else if (!field.check(value[key])) problems.push(`version/${file}: ${key} must be ${field.what}.`);
    else if (field.fields) {
      for (const inner of Object.keys(value[key])) {
        if (!field.fields.includes(inner)) problems.push(`version/${file}: ${key} has no field ${inner}: its fields are ${field.fields.join(", ")}.`);
      }
      for (const [inner, what] of Object.entries(field.required ?? {})) {
        if (!Object.hasOwn(value[key], inner)) problems.push(`version/${file}: ${key}.${inner} is missing; it is ${what}.`);
      }
    }
  }
  return { value: problems.length ? null : value, problems };
}


/** What is wrong with a list of objects of a file, each named `<noun> <n>`: as `readItems` checks a file's list. */
function itemProblems(file, noun, list, spec) {
  const problems = [];
  list.forEach((item, index) => {
    const at = `version/${file}: ${noun} ${index + 1}`;
    if (!isObject(item)) return problems.push(`${at} must be an object.`);
    for (const key of Object.keys(item)) {
      if (!Object.hasOwn(spec, key)) problems.push(`${at} has no field ${key}: its fields are ${Object.keys(spec).join(", ")}.`);
    }
    for (const [key, field] of Object.entries(spec)) {
      if (!Object.hasOwn(item, key)) {
        if (!field.optional) problems.push(`${at}: ${key} is missing; it is ${field.what}.`);
      } else if (!field.check(item[key])) problems.push(`${at}: ${key} must be ${field.what}.`);
    }
  });
  return problems;
}

/** The value of workflow.json: the start, the nodes and the arrows, each node and arrow checked for its shape. */
function readWorkflowFile(file, text) {
  const spec = {
    startId: { check: isText, what: "the id of the node where the workflow starts" },
    nodes: { check: Array.isArray, what: 'a list of nodes, such as [{ "id": "u", "kind": "user", "label": "User" }]' },
    edges: { check: Array.isArray, what: 'a list of arrows, such as [{ "from": "u", "to": "h" }]' },
  };
  const read = readJson(file, text, spec);
  if (!read.value) return read;
  const problems = [...itemProblems(file, "node", read.value.nodes, NODE_FIELDS), ...itemProblems(file, "arrow", read.value.edges, EDGE_FIELDS)];
  return { value: problems.length ? null : read.value, problems };
}

/** The value of a swarm.json: its fields, and each member's. */
function readSwarmFile(file, text) {
  const read = readJson(file, text, SWARM_FIELDS);
  if (!read.value) return read;
  const problems = itemProblems(file, "member", read.value.agents, MEMBER_FIELDS);
  return { value: problems.length ? null : read.value, problems };
}

/**
 * The levers of a version, one file each, in the order the README lists them and `readVersion` reads them. A lever
 * with `kind` is a file of each folder of that kind, `<kind>/<slug>/`, and its `key` is the field of that folder's
 * entry; one without is a file at the version's top. `read` turns a file's text into its value with the problems of its
 * shape; `write` turns the value back into text.
 */
export const LEVERS = [
  {
    file: "workflow.json",
    key: "workflow",
    lever: "The workflow's nodes and arrows: which harness each node runs, which node's answer goes where.",
    shape: '`{ "startId": "<node id>", "nodes": [{ "id": "u", "kind": "user", "label": "User" }, { "id": "h", "kind": "harness", "label": "...", "harness": "<harness folder>" }], "edges": [{ "from": "u", "to": "h" }, { "from": "h", "to": "u" }] }`; an arrow may say `"on": "plan"` (it carries the plan its harness hands over) or `"fresh": true` (each message it carries starts a new conversation).',
    limits: `The start and every end (a user node with no arrow out) stay as they are; every node is reached by arrows from the start; at most ${LIMITS.nodes} nodes and ${LIMITS.edges} arrows; a node's id is lower-case letters, digits and hyphens.`,
    read: (text, file) => readWorkflowFile(file, text),
    write: json,
  },
  {
    file: "harnesses/<slug>/harness.json",
    kind: "harnesses",
    key: "harness",
    lever: "A harness's name and the swarms it runs.",
    shape: '`{ "name": "...", "swarms": ["<swarm folder>"] }`.',
    limits: "Each node of kind harness names one harness folder; a folder no node names is refused.",
    read: (text, file) => readJson(file, text, HARNESS_FIELDS),
    write: json,
  },
  {
    file: "harnesses/<slug>/options.json",
    kind: "harnesses",
    key: "options",
    lever: "A harness's options for all its agents: limits, repairs, nudges, reminders on or off, structured output, ...",
    shape: '`{ "<feature>": { "<option>": <value> } }`, merged over the harness\'s own values.',
    limits: "Each option, its range and whether it is per agent: place/options.md.",
    read: (text, file) => readOptions(file, text),
    write: json,
  },
  {
    file: "swarms/<slug>/swarm.json",
    kind: "swarms",
    key: "swarm",
    lever: "A swarm's agents, which of them start with the node, their access to the swarm's memories, which may be launched, how many at once and in all.",
    shape: `\`{ "name": "...", "agents": [{ "agent": "<agent folder>", "starts": true, "memory": { ${MEMORY_IDS.map((id) => `"${id}": "<access>"`).join(", ")} } }], "launches": ["<agent folder>"], "parallel": 1, "serial": 4 }\`. An agent launches others only with the subagent tool, littlewhale/agents/subagent.json, among its tools.`,
    limits: `access none, read, write or readwrite (dialogue: none or read); launches names agents of this swarm; at most ${LIMITS.agents} agents; parallel ${LIMITS.parallel.min} to ${LIMITS.parallel.max}; serial ${LIMITS.serial.min} to ${LIMITS.serial.max}, or null for no limit.`,
    read: (text, file) => readSwarmFile(file, text),
    write: json,
  },
  {
    file: "agents/<slug>/prompt.md",
    kind: "agents",
    key: "prompt",
    lever: "The agent's whole prompt, a text of its own: the prompt library is never changed.",
    shape: "Markdown text. `<slug>` is lower-case letters, digits and hyphens.",
    limits: `At most ${count(LIMITS.prompt)} characters.`,
    read: (text) => ({ value: text, problems: [] }),
    write: (value) => value,
  },
  {
    file: "agents/<slug>/agent.json",
    kind: "agents",
    key: "agent",
    lever: "The agent's name, what its callers read about it, its tools, reasoning effort, sampling, and its own values of options marked per agent, in every harness that holds it.",
    shape: '`{ "name": "...", "toolDescription": "...", "tools": ["<tool library path>"], "effort": "<level>" | null, "sampling": { "temperature": 0.6 }, "options": { "<feature>": { "<option>": <value> } } }`. `effort` null keeps the model\'s own; `sampling` is set over the model\'s, field by field.',
    limits: `name at most ${LIMITS.name} characters; toolDescription at most ${count(LIMITS.toolDescription)}; at most ${LIMITS.tools} tools, each one the tool library holds; effort one of ${SCALE.join(", ")}. An agent no swarm names is refused.`,
    read: (text, file) => readJson(file, text, AGENT_FIELDS),
    write: json,
  },
  {
    file: "agents/<slug>/tool-texts.json",
    kind: "agents",
    key: "toolTexts",
    lever: "Each tool's description, and its parameters', as this agent reads them, a board's tools included; other agents keep theirs.",
    shape: '`{ "<tool id>": { "description": "...", "parameters": { "<name>": "..." } } }`, either text left out to keep the library\'s; a parameter inside another is named with dots (`todos.content`).',
    limits: "A tool the agent is not offered changes nothing.",
    read: (text, file) => readToolTexts(file, text),
    write: json,
  },
  {
    file: "agents/<slug>/reminders.json",
    kind: "agents",
    key: "reminders",
    lever: "Texts of your own put before the agent's model at a chosen moment: the session's start, after a call or a failed one, few steps left, the context past a share of the window.",
    shape: `\`[ { "when": "after-tool", "text": "...", "tool": "<tool id>" } ]\`, \`when\` one of ${WHEN.join(", ")}; \`tool\` only after a call (left out: every tool); \`percent\` only for context-over.`,
    limits: "steps-left needs the step limit's stepsLeftNotice; where a text after a call goes is nudges.noticePlacement in the harness's options.json.",
    read: (text, file) => readItems(file, text, { noun: "reminder", example: '[ { "when": "session-start", "text": "..." } ]', spec: REMINDER_FIELDS }),
    write: json,
  },
  {
    file: "agents/<slug>/sanitizer.json",
    kind: "agents",
    key: "sanitizer",
    lever: "Rules that clean what the agent's model writes before it is read: its text, a call's tool name, or a call's arguments as written.",
    shape: `\`[ { "where": "${WHERE.join(" | ")}", "tool": "<name>", "match": "<regex>", "replace": "..." } ]\`, in order; \`tool\` only for a call (left out: every tool).`,
    limits: "match is a JavaScript regular expression, every match replaced; replace takes $1.",
    read: (text, file) => readItems(file, text, { noun: "rule", example: '[ { "where": "text", "match": "<regex>", "replace": "" } ]', spec: SANITIZER_FIELDS }),
    write: json,
  },
  {
    file: "agents/<slug>/tool-aliases.json",
    kind: "agents",
    key: "aliases",
    lever: "Tools made to the model's measure: a tool under the name and parameters the model reaches for, whose call runs a tool the agent has.",
    shape: '`[ { "name": "open_page", "description": "...", "parameters": { "type": "object", "properties": { "title": { "type": "string" } } }, "calls": "<tool id>", "arguments": { "file_path": "pages/{title}.md" }, "replaces": true } ]`; `replaces` leaves the target out of the tools offered.',
    limits: "calls names a tool the agent has; name 1 to 64 letters, digits, - or _, no engine tool's; a permission rule names the target's permission, never the alias.",
    read: (text, file) => readItems(file, text, { noun: "alias", example: '[ { "name": "...", "description": "...", "parameters": {}, "calls": "...", "arguments": {}, "replaces": false } ]', spec: ALIAS_FIELDS }),
    write: json,
  },
];

const topLevers = (levers) => levers.filter((lever) => !lever.kind);
const kindLevers = (levers, kind) => levers.filter((lever) => lever.kind === kind);
const fileOf = (kind, slug, file) => `${kind}/${slug}/${file}`;
const fileName = (lever) => lever.file.split("/").pop();

/**
 * The README the trainer writes in the version folder: what the folder is, then each file, the lever it is, its
 * shape, its limits. It lists exactly the files `readVersion` takes with the same levers.
 * @param {typeof LEVERS} [levers]
 * @returns {string}
 */
export function versionReadme(levers = LEVERS) {
  const cell = (text) => text.replaceAll("|", "\\|").replaceAll("\n", " ");
  return [
    "# version/",
    "",
    "The workflow you train, whole, which you edit: its nodes and arrows (`workflow.json`), each harness a node runs (`harnesses/`), each swarm of those harnesses (`swarms/`), and each agent of those swarms (`agents/`), every one alike: the agent you train (place/agent.md names its folder) and all the others. Add a folder to add a harness, a swarm or an agent, written as the others are; delete one to take it out; split one by making two of it. What the workflow receives and gives back stays: its start and its ends. A part whose files you leave as they are runs as saved. This README is written by the trainer and is not read back.",
    "",
    `A file not listed here is refused; ${WANTED}, where the person reads it.`,
    "",
    "| File | Lever | Shape | Limits |",
    "|---|---|---|---|",
    ...levers.map((lever) => `| \`${lever.file}\` | ${cell(lever.lever)} | ${cell(lever.shape)} | ${cell(lever.limits)} |`),
    "",
  ].join("\n");
}

/** Every file of a version as text, path → text, in path order. */
export function versionFiles(version, levers = LEVERS) {
  const files = new Map();
  for (const lever of topLevers(levers)) files.set(lever.file, lever.write(version[lever.key]));
  for (const kind of Object.keys(KINDS)) {
    for (const slug of Object.keys(version[kind] ?? {})) {
      for (const lever of kindLevers(levers, kind)) files.set(fileOf(kind, slug, fileName(lever)), lever.write(version[kind][slug][lever.key]));
    }
  }
  return new Map([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * Make `folder` hold exactly the version: its files and the README, nothing else.
 * @param {string} folder
 * @param {object} version
 * @param {typeof LEVERS} [levers]
 */
export async function writeVersion(folder, version, levers = LEVERS) {
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "README.md"), versionReadme(levers));
  for (const [path, text] of versionFiles(version, levers)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), text);
  }
}

/**
 * Read a version folder back: each file parsed and checked for its shape. An unknown file, a missing one, JSON that
 * does not parse, an unknown field, and a value of the wrong kind are each a problem, a sentence addressed to the
 * adjuster. The version holds null for a file with a problem.
 * @param {string} folder
 * @param {typeof LEVERS} [levers]
 * @returns {Promise<{ version: object, problems: string[] }>}
 */
export async function readVersion(folder, levers = LEVERS) {
  const paths = (await readdir(folder, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .sort();
  const own = new Set(topLevers(levers).map((lever) => lever.file));
  const problems = [];
  const slugs = Object.fromEntries(Object.keys(KINDS).map((kind) => [kind, new Set()]));
  for (const path of paths) {
    if (path === "README.md" || own.has(path)) continue;
    const parts = path.split("/");
    if (parts.length === 3 && Object.hasOwn(KINDS, parts[0]) && kindLevers(levers, parts[0]).some((lever) => fileName(lever) === parts[2])) {
      if (SLUG.test(parts[1])) slugs[parts[0]].add(parts[1]);
      else if (!problems.some((problem) => problem.startsWith(`version/${parts[0]}/${parts[1]}/ `))) problems.push(`version/${parts[0]}/${parts[1]}/ is not a folder's name: a folder is named with lower-case letters, digits and hyphens.`);
      continue;
    }
    problems.push(`version/ has no file ${path}: the levers are listed in version/README.md; ${WANTED}.`);
  }
  const present = new Set(paths);
  const take = async (lever, path) => {
    if (!present.has(path)) {
      problems.push(`version/${path} is missing: version/README.md says what it holds.`);
      return null;
    }
    const read = lever.read(await readFile(join(folder, path), "utf8"), path);
    problems.push(...read.problems);
    return read.value;
  };
  const version = {};
  for (const lever of topLevers(levers)) version[lever.key] = await take(lever, lever.file);
  for (const kind of Object.keys(KINDS)) {
    version[kind] = {};
    for (const slug of [...slugs[kind]].sort()) {
      const entry = {};
      for (const lever of kindLevers(levers, kind)) entry[lever.key] = await take(lever, fileOf(kind, slug, fileName(lever)));
      version[kind][slug] = entry;
    }
  }
  return { version, problems };
}

/** A folder's name from an item's name: lower-case letters, digits and hyphens; `fallback` when none is left. */
export function slugOf(name, fallback = "agent") {
  return (
    String(name ?? "")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/, "") || fallback
  );
}

/**
 * The folder of each item, in the order given: its name's slug, with `-2`, `-3`, ... when an item before it took that
 * slug. A Map folder → item id.
 * @param {{ id: string, name: string }[]} items
 * @param {string} [fallback]
 */
export function foldersOf(items, fallback = "agent") {
  const folders = new Map();
  for (const item of items) {
    const base = slugOf(item.name ?? item.id, fallback);
    let slug = base;
    for (let n = 2; folders.has(slug); n += 1) slug = `${base}-${n}`;
    folders.set(slug, item.id);
  }
  return folders;
}

/**
 * The items a workflow runs, from all the saved ones: the harness of each of its harness nodes, once, in the nodes'
 * order; their swarms, once, in the harnesses' order; and the agents of those swarms, once, in the swarms' order. An
 * id no item has is left out. Pure.
 * @param {{ nodes: object[] }} workflow
 * @param {{ harnesses: object[], swarms: object[], agents: object[] }} items
 * @returns {{ harnesses: object[], swarms: object[], agents: object[] }}
 */
export function workflowItems(workflow, { harnesses, swarms, agents }) {
  const once = (list) => [...new Set(list.filter(Boolean))];
  const placeHarnesses = once(workflow.nodes.filter((node) => node.kind === "harness").map((node) => harnesses.find((item) => item.id === node.harnessId)));
  const placeSwarms = once(placeHarnesses.flatMap((harness) => harness.swarmIds.map((id) => swarms.find((item) => item.id === id))));
  const placeAgents = once(placeSwarms.flatMap((swarm) => swarm.agents.map((member) => agents.find((item) => item.id === member.agentId))));
  return { harnesses: placeHarnesses, swarms: placeSwarms, agents: placeAgents };
}

/** The first of `harnesses` whose swarms hold an agent, or null. */
function harnessOf(agentId, harnesses, swarms) {
  return harnesses.find((harness) => harness.swarmIds.some((id) => swarms.find((swarm) => swarm.id === id)?.agents.some((member) => member.agentId === agentId))) ?? null;
}

/** An agent's own options without the four levers, which its own files hold. */
function withoutLevers(options) {
  const own = structuredClone(options ?? {});
  for (const lever of FEATURE_LEVERS) {
    const feature = lever.feature.id;
    if (!own[feature]) continue;
    delete own[feature][lever.option];
    if (!Object.keys(own[feature]).length) delete own[feature];
  }
  return own;
}

/**
 * One agent as a version holds it: its prompts joined as harnessDefinition joins them, its fields, its own options in
 * `harness` (the first that holds it), and the four levers' rules it runs with there, its own or else the harness's.
 */
function agentEntry(agent, { harness, prompts, effort }) {
  const own = harness?.agentOptions?.[agent.id] ?? {};
  return {
    prompt: agent.prompts.map((item) => promptText(item, prompts.get(item.path)).trim()).filter(Boolean).join("\n\n"),
    agent: { name: agent.name, toolDescription: agent.toolDescription ?? "", tools: [...agent.tools], effort, sampling: {}, options: withoutLevers(own) },
    ...Object.fromEntries(FEATURE_LEVERS.map((lever) => [lever.key, lever.fromRules(structuredClone(valueOf(own, harness?.options, lever.feature.id, lever.option) ?? []))])),
  };
}

/** A workflow's arrow as a version holds it. */
const edgeEntry = (edge) => ({ from: edge.from, to: edge.to, ...(edge.on === "plan" ? { on: "plan" } : {}), ...(edge.fresh === true ? { fresh: true } : {}) });

/** The folder of each harness, swarm and agent a workflow runs, by kind: Map folder → id. */
function placeFolders(place) {
  return Object.fromEntries(Object.entries(KINDS).map(([kind, { fallback }]) => [kind, foldersOf(place[kind], fallback)]));
}

/** A Map's entries reversed. */
const inverse = (map) => new Map([...map].map(([key, value]) => [value, key]));

/**
 * Version 0, the workflow as it is: its nodes and arrows, each harness it runs with its options, each swarm of those,
 * and each agent of those swarms in its folder. Sampling starts empty: the model's own, from the person's model
 * settings. The trained agent's effort is the one given; every other agent's is its own model's, or none.
 * @param {object} input
 * @param {object} input.workflow  the saved workflow
 * @param {object[]} input.harnesses  the saved harnesses (those the workflow runs among them)
 * @param {object[]} input.swarms  the saved swarms
 * @param {object[]} input.agents  the saved agents
 * @param {Map<string, string>} input.prompts  prompt library path → text
 * @param {string} input.agentId  the trained agent
 * @param {string | null} [input.effort]  the trained agent's reasoning effort
 */
export function startVersion({ workflow, harnesses, swarms, agents, prompts, agentId, effort = null }) {
  const place = workflowItems(workflow, { harnesses, swarms, agents });
  const folders = placeFolders(place);
  const slugOfId = Object.fromEntries(Object.entries(folders).map(([kind, map]) => [kind, inverse(map)]));
  const byId = (kind, id) => place[kind].find((item) => item.id === id);
  const version = {
    workflow: {
      startId: workflow.startId,
      nodes: workflow.nodes.map((node) => ({ id: node.id, kind: node.kind, label: node.label, ...(node.kind === "harness" ? { harness: slugOfId.harnesses.get(node.harnessId) } : {}) })),
      edges: workflow.edges.map(edgeEntry),
    },
    harnesses: {},
    swarms: {},
    agents: {},
  };
  for (const [slug, id] of folders.harnesses) {
    const harness = byId("harnesses", id);
    version.harnesses[slug] = { harness: { name: harness.name, swarms: harness.swarmIds.filter((swarmId) => slugOfId.swarms.has(swarmId)).map((swarmId) => slugOfId.swarms.get(swarmId)) }, options: structuredClone(harness.options ?? {}) };
  }
  for (const [slug, id] of folders.swarms) {
    const swarm = byId("swarms", id);
    const members = swarm.agents.filter((member) => slugOfId.agents.has(member.agentId));
    version.swarms[slug] = {
      swarm: {
        name: swarm.name,
        agents: members.map((member) => ({ agent: slugOfId.agents.get(member.agentId), starts: member.startOnLaunch === true, memory: structuredClone(member.memory) })),
        launches: swarm.subagents?.enabled ? swarm.subagents.agentIds.filter((agent) => members.some((member) => member.agentId === agent)).map((agent) => slugOfId.agents.get(agent)) : [],
        parallel: swarm.subagents?.parallel ?? LIMITS.parallel.default,
        serial: swarm.subagents?.serial === undefined ? LIMITS.serial.default : swarm.subagents.serial,
      },
    };
  }
  for (const [slug, id] of folders.agents) {
    const agent = byId("agents", id);
    version.agents[slug] = agentEntry(agent, { harness: harnessOf(id, place.harnesses, place.swarms), prompts, effort: id === agentId ? effort : (agent.models?.[0]?.effort ?? null) });
  }
  return version;
}

/**
 * An added item's id: a UUID made from the training's id, the kind of folder and the folder's name, the same in every
 * round.
 * @param {string} trainingId
 * @param {string} kind  harnesses, swarms or agents
 * @param {string} slug
 */
export function addedId(trainingId, kind, slug) {
  const hex = createHash("sha256").update(`${trainingId}\n${kind}\n${slug}`).digest("hex");
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * The id of each folder of a version, by kind: a part of the workflow as saved by its folder (`foldersOf`), one the
 * version adds by `addedId`. `{ harnesses, swarms, agents }`, each a Map folder → id.
 * @param {object} version
 * @param {{ workflow: object, harnesses: object[], swarms: object[], agents: object[], trainingId: string }} given
 */
export function folderIds(version, { workflow, harnesses, swarms, agents, trainingId }) {
  const existing = placeFolders(workflowItems(workflow, { harnesses, swarms, agents }));
  return Object.fromEntries(Object.keys(KINDS).map((kind) => [kind, new Map(Object.keys(version[kind] ?? {}).map((slug) => [slug, existing[kind].get(slug) ?? addedId(trainingId, kind, slug)]))]));
}

/** The fields of a swarm.json a change is made of, each applied on its own. */
const SWARM_PARTS = ["name", "agents", "launches", "parallel", "serial"];

/**
 * What a version changes of a workflow as given, each change with the key two versions are compared by: the nodes and
 * arrows; each harness, swarm and agent it adds; of each it keeps, a harness's name and swarms, each of its options
 * whose value differs, each field of a swarm.json that differs, and each agent whose folder differs from what version 0
 * would write (the trained agent always). Pure.
 * @param {object} version
 * @param {{ workflow: object, harnesses: object[], swarms: object[], agents: object[], prompts?: Map<string, string | null>, trainingId: string, agentId: string }} given
 * @returns {{ ids: { harnesses: Map<string, string>, swarms: Map<string, string>, agents: Map<string, string> }, baseline: object,
 *   changes: { key: string, kind: string, slug?: string, part?: string, feature?: string, option?: string, added?: boolean, value: unknown, file: string, says: string }[] }}
 */
export function versionChanges(version, { workflow, harnesses, swarms, agents, prompts = new Map(), trainingId, agentId }) {
  const baseline = startVersion({ workflow, harnesses, swarms, agents, prompts, agentId });
  const ids = folderIds(version, { workflow, harnesses, swarms, agents, trainingId });
  const changes = [];
  if (!isDeepStrictEqual(version.workflow, baseline.workflow)) changes.push({ key: "workflow", kind: "workflow", value: version.workflow, file: "workflow.json", says: "changes the nodes and arrows" });
  for (const [slug, entry] of Object.entries(version.harnesses)) {
    const id = ids.harnesses.get(slug);
    const base = baseline.harnesses[slug];
    const file = (name) => fileOf("harnesses", slug, name);
    if (!base) {
      changes.push({ key: `harness ${id}`, kind: "harnesses", slug, added: true, value: entry, file: `harnesses/${slug}/`, says: "adds this harness" });
      continue;
    }
    if (!isDeepStrictEqual(entry.harness, base.harness)) changes.push({ key: `harness ${id}`, kind: "harnesses", slug, part: "harness", value: entry.harness, file: file("harness.json"), says: "changes its name or swarms" });
    for (const [feature, options] of Object.entries(entry.options ?? {})) {
      for (const [option, value] of Object.entries(options ?? {})) {
        if (!isDeepStrictEqual(value, base.options?.[feature]?.[option])) changes.push({ key: `harness ${id} ${feature}.${option}`, kind: "harnesses", slug, part: "options", feature, option, value, file: file("options.json"), says: `sets ${feature}.${option}` });
      }
    }
  }
  for (const [slug, entry] of Object.entries(version.swarms)) {
    const id = ids.swarms.get(slug);
    const base = baseline.swarms[slug];
    if (!base) {
      changes.push({ key: `swarm ${id}`, kind: "swarms", slug, added: true, value: entry, file: `swarms/${slug}/`, says: "adds this swarm" });
      continue;
    }
    for (const part of SWARM_PARTS) {
      if (!isDeepStrictEqual(entry.swarm[part], base.swarm[part])) changes.push({ key: `swarm ${id} ${part}`, kind: "swarms", slug, part, value: entry.swarm[part], file: fileOf("swarms", slug, "swarm.json"), says: `sets ${part}` });
    }
  }
  for (const [slug, entry] of Object.entries(version.agents)) {
    const id = ids.agents.get(slug);
    const base = baseline.agents[slug];
    if (!base || id === agentId || !isDeepStrictEqual(entry, base)) changes.push({ key: `agent ${id}`, kind: "agents", slug, added: !base, value: entry, file: `agents/${slug}/`, says: base ? "changes this agent" : "adds this agent" });
  }
  return { ids, baseline, changes };
}

/** Feature-by-feature merge of option maps: `over`'s values replace `base`'s, option by option. */
function mergeOptions(base, over) {
  const merged = structuredClone(base ?? {});
  for (const [feature, options] of Object.entries(over ?? {})) merged[feature] = { ...merged[feature], ...structuredClone(options) };
  return merged;
}

/** A swarm as LittleWhale saves it, with none of its own yet: an added swarm starts from it. */
const blankSwarm = (id) => ({ id, name: "", agents: [], switchModel: true, switchEffort: true, subagents: { enabled: false, agentIds: [], parallel: LIMITS.parallel.default, serial: LIMITS.serial.default, stopOthers: false }, messaging: true });

/**
 * The items with a version applied, as copies; the items given are untouched. Only what the version changes of the
 * workflow as given (`versionChanges`, against `given`, the saved items) is applied, so the versions of several
 * trainings apply one over another: the nodes and arrows; each harness, swarm and agent added; a harness's name and
 * swarms, and each option it sets; each field of a swarm.json; and each agent changed or added, with its folder's
 * prompt as a text of its own, its name, toolDescription and tools, and its own options with the four levers' rules in
 * every harness that holds it. An added agent runs on the trained agent's models. Effort and sampling are no saved
 * item's: they come back in `models`, by agent id, for the definition: the trained agent's always, an added agent's,
 * and another agent's when the version sets them otherwise than its own.
 * @param {{ workflow: object, harnesses: object[], swarms: object[], agents: object[] }} items  the workflow and every
 *   harness, swarm and agent, as earlier trainings may have left them
 * @param {object} version
 * @param {{ trainingId: string, agentId: string, given?: { workflow: object, harnesses: object[], swarms: object[], agents: object[] }, prompts?: Map<string, string | null> }} training
 * @returns {{ workflow: object, harnesses: object[], swarms: object[], agents: object[], models: Record<string, { effort: string | null, sampling: object }>,
 *   ids: { harnesses: Record<string, string>, swarms: Record<string, string>, agents: Record<string, string> }, changes: object[],
 *   touched: { harnesses: string[], swarms: string[], agents: string[] } }}
 */
export function applyVersion(items, version, { trainingId, agentId, given = items, prompts = new Map() }) {
  const { ids, baseline, changes } = versionChanges(version, { ...given, prompts, trainingId, agentId });
  const idOf = (kind, slug) => ids[kind].get(slug) ?? slug;
  let workflow = structuredClone(items.workflow);
  const harnesses = structuredClone(items.harnesses);
  const swarms = structuredClone(items.swarms);
  const agents = structuredClone(items.agents);
  const touched = { harnesses: new Set(), swarms: new Set(), agents: new Set() };

  // Agents: a changed one takes its folder's fields; an added one runs on the trained agent's models.
  const trained = items.agents.find((agent) => agent.id === agentId);
  const made = (base, entry) => ({ ...structuredClone(base), name: entry.agent.name, toolDescription: entry.agent.toolDescription, prompts: [{ text: entry.prompt }], tools: [...new Set(entry.agent.tools)] });
  for (const change of changes.filter((item) => item.kind === "agents")) {
    const id = idOf("agents", change.slug);
    const at = agents.findIndex((agent) => agent.id === id);
    if (at >= 0) agents[at] = made(agents[at], change.value);
    else agents.push(made({ id, description: "", models: structuredClone(trained?.models ?? []) }, change.value));
    touched.agents.add(id);
  }

  // Swarms: each field changed, or the whole of one added.
  const swarmChanges = new Map();
  for (const change of changes.filter((item) => item.kind === "swarms")) {
    const id = idOf("swarms", change.slug);
    const parts = swarmChanges.get(id) ?? { slug: change.slug, fields: new Set() };
    for (const part of change.added ? SWARM_PARTS : [change.part]) parts.fields.add(part);
    swarmChanges.set(id, parts);
  }
  for (const [id, { slug, fields }] of swarmChanges) {
    const entry = version.swarms[slug].swarm;
    let at = swarms.findIndex((swarm) => swarm.id === id);
    if (at < 0) at = swarms.push(blankSwarm(id)) - 1;
    const swarm = swarms[at];
    if (fields.has("name")) swarm.name = entry.name;
    if (fields.has("agents")) swarm.agents = entry.agents.map((member) => ({ agentId: idOf("agents", member.agent), startOnLaunch: member.starts, memory: structuredClone(member.memory) }));
    const members = new Set(swarm.agents.map((member) => member.agentId));
    if (fields.has("launches")) {
      const launches = [...new Set(entry.launches.map((slugOfAgent) => idOf("agents", slugOfAgent)))].filter((agent) => members.has(agent));
      swarm.subagents = { ...swarm.subagents, enabled: launches.length > 0, agentIds: launches.length ? launches : swarm.subagents.agentIds.filter((agent) => members.has(agent)) };
    } else swarm.subagents = { ...swarm.subagents, agentIds: swarm.subagents.agentIds.filter((agent) => members.has(agent)) };
    if (fields.has("parallel")) swarm.subagents.parallel = entry.parallel;
    if (fields.has("serial")) swarm.subagents.serial = entry.serial;
    touched.swarms.add(id);
  }

  // Harnesses: an added one whole; of one kept, its name and swarms, and each option set.
  for (const change of changes.filter((item) => item.kind === "harnesses")) {
    const id = idOf("harnesses", change.slug);
    const entry = version.harnesses[change.slug];
    const swarmIds = entry.harness.swarms.map((slug) => idOf("swarms", slug));
    let harness = harnesses.find((item) => item.id === id);
    if (change.added) {
      harness = { id, name: entry.harness.name, swarmIds, options: structuredClone(entry.options), agentOptions: {}, services: {}, mcpServers: [] };
      harnesses.push(harness);
    } else if (change.part === "harness") Object.assign(harness, { name: entry.harness.name, swarmIds });
    else harness.options = mergeOptions(harness.options, { [change.feature]: { [change.option]: change.value } });
    touched.harnesses.add(id);
  }

  // The nodes and arrows: each node keeps where it was drawn; a node added is drawn at the origin.
  const workflowChange = changes.find((item) => item.kind === "workflow");
  if (workflowChange) {
    const drawn = new Map(items.workflow.nodes.map((node) => [node.id, node]));
    workflow = {
      ...workflow,
      startId: version.workflow.startId,
      nodes: version.workflow.nodes.map((node) => ({ id: node.id, kind: node.kind, ...(node.kind === "harness" ? { harnessId: idOf("harnesses", node.harness) } : {}), label: node.label, x: drawn.get(node.id)?.x ?? 0, y: drawn.get(node.id)?.y ?? 0 })),
      edges: version.workflow.edges.map(edgeEntry),
    };
  }

  // Each agent changed or added takes its own options, with the four levers' rules, in every harness that holds it.
  const slugOfAgent = inverse(ids.agents);
  for (const id of touched.agents) {
    const entry = version.agents[slugOfAgent.get(id)];
    const own = structuredClone(entry.agent.options);
    for (const lever of FEATURE_LEVERS) own[lever.feature.id] = { ...own[lever.feature.id], [lever.option]: lever.toRules(entry[lever.key]) };
    for (const harness of harnesses) {
      if (!harness.swarmIds.some((swarmId) => swarms.find((swarm) => swarm.id === swarmId)?.agents.some((member) => member.agentId === id))) continue;
      harness.agentOptions = { ...structuredClone(harness.agentOptions ?? {}), [id]: structuredClone(own) };
    }
  }

  const models = {};
  for (const id of touched.agents) {
    const slug = slugOfAgent.get(id);
    const { effort, sampling } = version.agents[slug].agent;
    const before = baseline.agents[slug]?.agent;
    if (id === agentId || !before || effort !== before.effort || Object.keys(sampling).length) models[id] = { effort, sampling: { ...sampling } };
  }
  const shown = (kind) => Object.fromEntries(ids[kind]);
  return {
    workflow,
    harnesses,
    swarms,
    agents,
    models,
    ids: { harnesses: shown("harnesses"), swarms: shown("swarms"), agents: shown("agents") },
    changes,
    touched: { harnesses: [...touched.harnesses], swarms: [...touched.swarms], agents: [...touched.agents] },
  };
}

/** The ends of a workflow: its user nodes no arrow leaves. */
const endsOf = (workflow) => workflow.nodes.filter((node) => node.kind === "user" && !workflow.edges.some((edge) => edge.from === node.id));

/** A node as a sentence names it. */
const nodeName = (node) => `"${node.id}" (${node.label})`;

/**
 * What is wrong with a version's nodes and arrows: a node or an arrow the workflow cannot hold, a harness folder no
 * folder holds, the start moved or changed, an end taken out or given an arrow out, and a node no arrow reaches from
 * the start. `saved` is the workflow as saved, whose start and ends stay.
 */
function workflowChecks(version, saved) {
  const problems = [];
  const at = "version/workflow.json";
  const { nodes, edges, startId } = version.workflow;
  const ids = new Set();
  if (nodes.length > LIMITS.nodes) problems.push(`${at} holds ${nodes.length} nodes; a workflow holds at most ${LIMITS.nodes}.`);
  if (edges.length > LIMITS.edges) problems.push(`${at} holds ${edges.length} arrows; a workflow holds at most ${LIMITS.edges}.`);
  for (const node of nodes) {
    if (!NODE_ID.test(node.id)) problems.push(`${at}: the node "${node.id}" has an id the workflow cannot hold: 1 to 40 lower-case letters, digits and hyphens.`);
    else if (ids.has(node.id)) problems.push(`${at}: two nodes have the id "${node.id}"; each node's id is its own.`);
    ids.add(node.id);
    if (node.label.length > LIMITS.label) problems.push(`${at}: the label of the node "${node.id}" has ${count(node.label.length)} characters; the limit is ${LIMITS.label}.`);
    if (node.kind === "harness" && node.harness === undefined) problems.push(`${at}: the node ${nodeName(node)} runs a harness and names none: give it "harness", a folder of version/harnesses/.`);
    else if (node.kind === "harness" && !version.harnesses[node.harness]) problems.push(`${at}: the node ${nodeName(node)} names the harness "${node.harness}", which is no folder of version/harnesses/.`);
    if (node.kind === "user" && node.harness !== undefined) problems.push(`${at}: the node ${nodeName(node)} is a user, which runs no harness; take its "harness" out.`);
  }
  for (const edge of edges) {
    for (const end of [edge.from, edge.to]) if (!ids.has(end)) problems.push(`${at}: an arrow from "${edge.from}" to "${edge.to}" names "${end}", which is no node.`);
  }
  const start = saved.nodes.find((node) => node.id === saved.startId);
  const startNow = nodes.find((node) => node.id === startId);
  if (start && (startId !== start.id || startNow?.kind !== start.kind)) problems.push(`${at}: the start is the node ${nodeName(start)}, a ${start.kind}, where the workflow receives its input; it stays the start, as it is.`);
  for (const end of endsOf(saved)) {
    const now = nodes.find((node) => node.id === end.id);
    if (!now || now.kind !== "user" || edges.some((edge) => edge.from === end.id)) problems.push(`${at}: the node ${nodeName(end)} is an end, where the workflow gives back its result; it stays, a user with no arrow out.`);
  }
  if (startNow) {
    const reached = new Set([startId]);
    const queue = [startId];
    while (queue.length) {
      const from = queue.shift();
      for (const edge of edges) {
        if (edge.from !== from || reached.has(edge.to)) continue;
        reached.add(edge.to);
        queue.push(edge.to);
      }
    }
    for (const node of nodes) if (!reached.has(node.id) && ids.has(node.id)) problems.push(`${at}: no arrow reaches the node ${nodeName(node)} from the start; every node is reached from it.`);
  }
  return problems;
}

/**
 * Every check of a version that the server's validators would make without a sentence, made first with one: the nodes
 * and arrows (`workflowChecks`), each folder named by another and each folder no other names, each tool path against
 * the tool library, each launch against its swarm's agents, each text and count against its limit, the limit named.
 * Pure; the version is one `readVersion` read without problems. The four levers of the engine's features are checked
 * too, for every agent: each file's rules as the feature reads them, its texts against the feature's limits, an alias
 * whose target the agent does not have, and a permission rule that names an alias by its own name (the engine refuses
 * both when the node opens), with the options of each harness that holds the agent.
 * @param {object} version
 * @param {{ toolPaths: Set<string>, workflow: object, toolIds?: Map<string, string>, clientTools?: string[] }} place
 *   the tool library's paths; the workflow as saved, whose start and ends stay; the tool library's path → id, by which
 *   an alias names its target (without it, a tool's id is its file's name, as harnessDefinition falls back to); and the
 *   names of the tools the client offers the workflow's runs, such as a board's
 * @returns {string[]}
 */
export function checkVersion(version, { toolPaths, workflow, toolIds = new Map(), clientTools = [] }) {
  const problems = workflowChecks(version, workflow);
  const length = (file, field, text, limit) => {
    if (text.length > limit) problems.push(`version/${file}: ${field} has ${count(text.length)} characters; the limit is ${count(limit)}.`);
  };
  const usedHarnesses = new Set(version.workflow.nodes.map((node) => node.harness).filter(Boolean));
  for (const [slug, entry] of Object.entries(version.harnesses)) {
    const file = fileOf("harnesses", slug, "harness.json");
    if (!usedHarnesses.has(slug)) problems.push(`version/harnesses/${slug}/ is run by no node of version/workflow.json: delete it, or give a node this harness.`);
    length(file, "name", entry.harness.name, LIMITS.name);
    for (const swarm of entry.harness.swarms) if (!version.swarms[swarm]) problems.push(`version/${file}: swarms names "${swarm}", which is no folder of version/swarms/.`);
  }
  const usedSwarms = new Set(Object.values(version.harnesses).flatMap((entry) => entry.harness.swarms));
  for (const [slug, { swarm }] of Object.entries(version.swarms)) {
    const file = fileOf("swarms", slug, "swarm.json");
    if (!usedSwarms.has(slug)) problems.push(`version/swarms/${slug}/ is run by no harness of version/harnesses/: delete it, or name it in a harness's swarms.`);
    length(file, "name", swarm.name, LIMITS.name);
    if (swarm.agents.length > LIMITS.agents) problems.push(`version/${file} holds ${swarm.agents.length} agents; a swarm holds at most ${LIMITS.agents}.`);
    const members = new Set();
    swarm.agents.forEach((member, index) => {
      if (!version.agents[member.agent]) problems.push(`version/${file}: member ${index + 1} names "${member.agent}", which is no folder of version/agents/.`);
      else if (members.has(member.agent)) problems.push(`version/${file}: "${member.agent}" is a member twice.`);
      members.add(member.agent);
      for (const type of MEMORY_TYPES) {
        const access = member.memory[type.id];
        const takes = ["none", ...type.access];
        if (access === undefined) problems.push(`version/${file}: member ${index + 1}: memory.${type.id} is missing; it is one of ${takes.join(", ")}.`);
        else if (!takes.includes(access)) problems.push(`version/${file}: member ${index + 1}: memory.${type.id} is "${access}"; it takes ${takes.join(", ")}.`);
      }
      for (const key of Object.keys(member.memory)) if (!MEMORY_IDS.includes(key)) problems.push(`version/${file}: member ${index + 1}: memory has no field ${key}: its fields are ${MEMORY_IDS.join(", ")}.`);
    });
    for (const launch of new Set(swarm.launches)) {
      if (!members.has(launch)) problems.push(`version/${file}: launches names "${launch}", which is no agent of this swarm.`);
    }
    for (const field of ["parallel", "serial"]) {
      const { min, max, unlimited = false } = LIMITS[field];
      const value = swarm[field];
      if (value === null ? !unlimited : value < min || value > max) problems.push(`version/${file}: ${field} is ${value}; it takes a whole number from ${min} to ${max}${unlimited ? ", or null for no limit" : ""}.`);
    }
  }
  const usedAgents = new Set(Object.values(version.swarms).flatMap(({ swarm }) => swarm.agents.map((member) => member.agent)));
  for (const slug of Object.keys(version.agents).sort()) {
    const entry = version.agents[slug];
    const file = fileOf("agents", slug, "agent.json");
    const { agent } = entry;
    if (!usedAgents.has(slug)) problems.push(`version/agents/${slug}/ is in no swarm of version/swarms/: delete it, or make it a member of a swarm.`);
    if (entry.prompt.length > LIMITS.prompt) problems.push(`version/${fileOf("agents", slug, "prompt.md")} has ${count(entry.prompt.length)} characters; the limit is ${count(LIMITS.prompt)}.`);
    if (!agent.name.trim()) problems.push(`version/${file}: name is blank; give the agent a name.`);
    length(file, "name", agent.name, LIMITS.name);
    length(file, "toolDescription", agent.toolDescription, LIMITS.toolDescription);
    if (agent.tools.length > LIMITS.tools) problems.push(`version/${file}: tools has ${count(agent.tools.length)} tools; the limit is ${LIMITS.tools}.`);
    for (const path of new Set(agent.tools)) {
      if (!toolPaths.has(path)) problems.push(`version/${file}: tools names "${path}", which the tool library does not hold.`);
    }
    if (agent.effort !== null && !SCALE.includes(agent.effort)) problems.push(`version/${file}: effort is "${agent.effort}"; it takes null or one of ${SCALE.join(", ")}.`);
    // The four levers the engine has as features, each the agent's own option, held by its own file.
    for (const lever of FEATURE_LEVERS) {
      if (agent.options[lever.feature.id]?.[lever.option] !== undefined) {
        problems.push(`version/${file}: options sets ${lever.feature.id}, which version/${fileOf("agents", slug, lever.file)} holds for this agent; write it there.`);
      }
    }
    problems.push(...reminderChecks(fileOf("agents", slug, "reminders.json"), entry.reminders));
    problems.push(...sanitizerProblems(BY_KEY.sanitizer.toRules(entry.sanitizer)).map((problem) => `version/${fileOf("agents", slug, "sanitizer.json")}: ${problem.text}`));
    for (const lever of FEATURE_LEVERS) {
      const fields = optionOf(lever).fields.filter((field) => field.maxLength !== undefined);
      lever.toRules(entry[lever.key]).forEach((rule, index) => {
        for (const field of fields) {
          if (typeof rule[field.id] === "string" && rule[field.id].length > field.maxLength) {
            const asJson = isText(entry[lever.key][index][field.id]) ? "" : " as JSON text";
            problems.push(`version/${fileOf("agents", slug, lever.file)}: ${lever.noun} ${index + 1}: ${field.id} has ${count(rule[field.id].length)} characters${asJson}; the limit is ${count(field.maxLength)}.`);
          }
        }
      });
    }
    // The aliases, with the permission rules the agent runs under in each harness that holds it.
    const own = agent.options["permission-rules"]?.permissionRules !== undefined;
    const holders = Object.entries(version.harnesses).filter(([, harness]) => harness.harness.swarms.some((swarm) => version.swarms[swarm]?.swarm.agents.some((member) => member.agent === slug)));
    const seen = new Set();
    for (const [harnessSlug, harness] of holders.length ? holders : [[null, { options: {} }]]) {
      for (const problem of aliasChecks({
        aliasRules: BY_KEY.aliases.toRules(entry.aliases),
        aliasFile: fileOf("agents", slug, "tool-aliases.json"),
        offered: [...new Set(agent.tools.map((path) => idOf(toolIds, path))), ...clientTools],
        rules: valueOf(agent.options, harness.options, "permission-rules", "permissionRules"),
        rulesFile: own || !harnessSlug ? file : fileOf("harnesses", harnessSlug, "options.json"),
        who: agent.name,
        toolsFile: file,
      })) {
        if (!seen.has(problem)) problems.push(problem);
        seen.add(problem);
      }
    }
  }
  return problems;
}

/**
 * The last guard on an applied version: the copies checked with the validators the server uses for saving, each
 * problem a sentence naming the version's file. The agent and option checks are passed in, since they live with the
 * server: `agentFields(value)` answers an agent's fields or null (the server's `toAgentFields`), and
 * `optionProblems({ options, agentOptions })` answers the engine's `{ path, message }` for each value it refuses.
 * Only what the version touched is checked: the workflow when it changed, the agents, swarms and harnesses it changed
 * or added, and each harness that holds one of those.
 * @param {ReturnType<typeof applyVersion>} applied
 * @param {{ agentFields: (value: object) => object | null, optionProblems: (fields: { options: object, agentOptions: object }) => { path: string, message: string }[] }} checks
 * @returns {string[]}
 */
export function checkApplied(applied, { agentFields, optionProblems }) {
  const problems = [];
  const slugs = Object.fromEntries(Object.keys(KINDS).map((kind) => [kind, inverse(new Map(Object.entries(applied.ids[kind])))]));
  const agentFile = (id) => (slugs.agents.has(id) ? fileOf("agents", slugs.agents.get(id), "agent.json") : null);
  const optionsFile = (harness) => fileOf("harnesses", slugs.harnesses.get(harness.id) ?? harness.id, "options.json");
  if (applied.changes.some((change) => change.kind === "workflow")) {
    const normalized = normalizeWorkflow(applied.workflow, { harnessIds: new Set(applied.harnesses.map((harness) => harness.id)) });
    if (!normalized || normalized.nodes.length !== applied.workflow.nodes.length || normalized.edges.length !== applied.workflow.edges.length) problems.push("version/workflow.json does not make a valid workflow.");
  }
  for (const id of applied.touched.agents) {
    if (!agentFields(applied.agents.find((item) => item.id === id))) problems.push(`version/${agentFile(id)} does not make a valid agent.`);
  }
  for (const id of applied.touched.swarms) {
    if (!normalizeSwarm(applied.swarms.find((swarm) => swarm.id === id))) problems.push(`version/${fileOf("swarms", slugs.swarms.get(id), "swarm.json")} does not make a valid swarm.`);
  }
  const used = [...new Set(applied.workflow.nodes.filter((node) => node.kind === "harness").map((node) => node.harnessId))].map((id) => applied.harnesses.find((harness) => harness.id === id)).filter(Boolean);
  const membersOf = (harness) => harness.swarmIds.flatMap((id) => applied.swarms.find((swarm) => swarm.id === id)?.agents ?? []);
  for (const harness of used) {
    const members = membersOf(harness);
    const concerned = applied.touched.harnesses.includes(harness.id) || harness.swarmIds.some((id) => applied.touched.swarms.includes(id)) || members.some((member) => applied.touched.agents.includes(member.agentId));
    if (!concerned) continue;
    const file = optionsFile(harness);
    if (!normalizeHarness(harness)) problems.push(`version/${fileOf("harnesses", slugs.harnesses.get(harness.id) ?? harness.id, "harness.json")} does not make a valid harness.`);
    for (const problem of optionProblems({ options: harness.options, agentOptions: harness.agentOptions ?? {} })) {
      // The engine names an agent's value `agentOptions["<agent id>"]...` (engine/definition/check.mjs, `at`).
      const match = /^agentOptions(?:\["([^"]+)"\]|\.([^.[]+))/.exec(problem.path);
      const owner = match?.[1] ?? match?.[2];
      problems.push(`version/${(owner && agentFile(owner)) || file}: ${problem.message}`);
    }
    // A permission rule that names an alias by its own name stops the node from opening, for any agent of it: the
    // harness's rules reach every agent without rules of its own.
    for (const member of members) {
      const own = harness.agentOptions?.[member.agentId];
      const aliasRules = valueOf(own, harness.options, "tool-aliases", "aliases");
      if (!ruleList(aliasRules).length) continue;
      const who = applied.agents.find((item) => item.id === member.agentId)?.name ?? member.agentId;
      const ownFile = agentFile(member.agentId) ?? file;
      const aliasFile = own?.["tool-aliases"]?.aliases !== undefined && slugs.agents.has(member.agentId) ? fileOf("agents", slugs.agents.get(member.agentId), "tool-aliases.json") : file;
      problems.push(...aliasChecks({ aliasRules, aliasFile, rules: valueOf(own, harness.options, "permission-rules", "permissionRules"), rulesFile: own?.["permission-rules"]?.permissionRules !== undefined ? ownFile : file, who, toolsFile: ownFile }));
    }
  }
  return [...new Set(problems)];
}

/** The lines of a text, without the empty one after a last line break. */
function lines(text) {
  if (!text) return [];
  const all = text.split("\n");
  return all.at(-1) === "" ? all.slice(0, -1) : all;
}

/** The shortest edit script from `a` to `b` (Myers), as `[op, line]` with op " ", "-" or "+". */
function editScript(a, b) {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const offset = max + 1;
  let v = new Int32Array(2 * max + 3);
  const trace = [];
  search: for (let d = 0; d <= max; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) break search;
    }
  }
  const ops = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0; d--) {
    v = trace[d];
    const k = x - y;
    const prevK = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? k + 1 : k - 1;
    const prevX = v[offset + prevK];
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push([" ", a[x - 1]]);
      x--;
      y--;
    }
    if (d > 0) {
      if (x === prevX) ops.push(["+", b[y - 1]]);
      else ops.push(["-", a[x - 1]]);
    }
    x = prevX;
    y = prevY;
  }
  return ops.reverse();
}

/** A unified diff of two texts, with three lines of context; empty when they are equal. */
function unified(path, before, after) {
  if (before === after) return "";
  const ops = editScript(lines(before ?? ""), lines(after ?? ""));
  const CONTEXT = 3;
  const changed = ops.flatMap(([op], i) => (op === " " ? [] : [i]));
  if (!changed.length) return "";
  const ranges = [];
  for (const i of changed) {
    const last = ranges.at(-1);
    if (last && i - CONTEXT <= last[1]) last[1] = Math.min(ops.length, i + CONTEXT + 1);
    else ranges.push([Math.max(0, i - CONTEXT), Math.min(ops.length, i + CONTEXT + 1)]);
  }
  const span = (start, size) => (size === 1 ? `${start}` : `${size === 0 ? start - 1 : start},${size}`);
  const out = [before === null ? "--- /dev/null" : `--- a/${path}`, after === null ? "+++ /dev/null" : `+++ b/${path}`];
  for (const [from, to] of ranges) {
    const head = ops.slice(0, from);
    const oldStart = head.filter(([op]) => op !== "+").length + 1;
    const newStart = head.filter(([op]) => op !== "-").length + 1;
    const body = ops.slice(from, to);
    const oldSize = body.filter(([op]) => op !== "+").length;
    const newSize = body.filter(([op]) => op !== "-").length;
    out.push(`@@ -${span(oldStart, oldSize)} +${span(newStart, newSize)} @@`, ...body.map(([op, line]) => `${op}${line}`));
  }
  return `${out.join("\n")}\n`;
}

/**
 * A unified diff of two versions, file by file in path order, for the sheet and the adjuster; empty when they are
 * the same. A file only one version has is diffed against /dev/null.
 * @param {object} a  the version before
 * @param {object} b  the version after
 * @param {typeof LEVERS} [levers]
 * @returns {string}
 */
export function diffVersions(a, b, levers = LEVERS) {
  const before = versionFiles(a, levers);
  const after = versionFiles(b, levers);
  const paths = [...new Set([...before.keys(), ...after.keys()])].sort();
  return paths.map((path) => unified(path, before.get(path) ?? null, after.get(path) ?? null)).join("");
}
