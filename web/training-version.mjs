// A trained version: what Agent training changes of the node it trains, kept as a small folder of files that the
// adjuster edits with its file tools and the trainer reads back. The version holds the node whole: the harness's options
// for the node, the swarm of the trained agent, and every agent of that swarm, each in a folder of its own with the
// same files (`LEVERS`), whether it is the trained agent, an agent it launches, or one the adjuster adds. Deleting an
// agent's folder takes the agent out of the node; adding one adds an agent; an agent whose files are as they were runs
// as saved. A version never changes a saved item: `applyVersion` returns copies of the place's items with the version
// applied.
//
//   { options: { "<feature>": { "<option>": value } },
//     swarm: { launches: ["<agent folder>"], parallel, serial },
//     agents: { "<agent folder>": {
//       prompt: "<text>",
//       agent: { name, toolDescription, tools: ["<library path>"], effort: "<level>" | null, sampling: { temperature, ... },
//                memory: { "<memory type>": "<access>" }, options: { "<feature>": { "<option>": value } } },
//       toolTexts: { "<tool id>": { description, parameters: { "<name>": "<text>" } } },
//       reminders: [{ when, text, tool?, percent? }], sanitizer: [{ where, tool?, match, replace }],
//       aliases: [{ name, description, parameters: <JSON Schema>, calls, arguments: { "<target argument>": "<template>" }, replaces }] } } }
//
// The last four of an agent are levers the engine has as features (`FEATURE_LEVERS`): each file is translated into its
// feature's flat rules and applied as that agent's own option of that feature. An agent's folder is named from its
// name (`agentFolders`); an agent that starts when the node opens takes the node's input and gives its output, so its
// folder stays and no added agent starts with the node.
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

/** The limits a version's texts and counts have: those the place's items already have (web/server.mjs, swarm.js). */
export const LIMITS = { prompt: 200_000, toolDescription: 1000, tools: 300, name: SWARM_LIMITS.name, agents: SWARM_LIMITS.agents, parallel: SWARM_LIMITS.parallel, serial: SWARM_LIMITS.serial };

/** The sampling fields a definition's model takes (engine/definition/types.mjs, `Sampling`); the engine checks ranges. */
const SAMPLING_FIELDS = ["temperature", "topP", "topK", "minP", "presencePenalty", "frequencyPenalty", "repetitionPenalty", "maxTokens"];

/** An agent's folder name. */
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Where an agent's files are, `<slug>` its folder. */
const AGENT_DIR = "agents/<slug>/";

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
  memory: { check: (value) => isObject(value) && Object.values(value).every(isText), what: `an object of access, its fields ${MEMORY_IDS.join(", ")}`, fields: MEMORY_IDS,
    required: Object.fromEntries(MEMORY_TYPES.map((type) => [type.id, `one of ${["none", ...type.access].join(", ")}`])) },
  options: { check: isOptionMap, what: 'an object of features, each an object of options, such as { "step-limit": { "maxSteps": 40 } }' },
};
const SWARM_FIELDS = {
  launches: { check: isTextList, what: "a list of folders of version/agents/" },
  parallel: { check: Number.isInteger, what: "a whole number" },
  serial: { check: Number.isInteger, what: "a whole number" },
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

/**
 * The levers of a version, one file each, in the order the README lists them and `readVersion` reads them. A lever
 * with `agent` is a file of each agent's folder, `agents/<slug>/`. `read` turns a file's text into its value with
 * the problems of its shape; `write` turns the value back into text.
 */
export const LEVERS = [
  {
    file: "options.json",
    key: "options",
    lever: "The harness's options for the whole node: limits, repairs, nudges, reminders on or off, structured output, ...",
    shape: '`{ "<feature>": { "<option>": <value> } }`, merged over the harness\'s own values.',
    limits: "Each option, its range and whether it is per agent: place/options.md.",
    read: (text, file) => readOptions(file, text),
    write: json,
  },
  {
    file: "swarm.json",
    key: "swarm",
    lever: "Which agents of the node may be launched, how many at once and in all.",
    shape: '`{ "launches": ["<agent folder>"], "parallel": 1, "serial": 4 }`. An agent launches others only with the subagent tool, littlewhale/agents/subagent.json, among its tools.',
    limits: `launches names folders of agents/; parallel ${LIMITS.parallel.min} to ${LIMITS.parallel.max}; serial ${LIMITS.serial.min} to ${LIMITS.serial.max}.`,
    read: (text, file) => readJson(file, text, SWARM_FIELDS),
    write: json,
  },
  {
    file: `${AGENT_DIR}prompt.md`,
    key: "prompt",
    agent: true,
    lever: "The agent's whole prompt, a text of its own: the prompt library is never changed.",
    shape: "Markdown text. `<slug>` is lower-case letters, digits and hyphens.",
    limits: `At most ${count(LIMITS.prompt)} characters.`,
    read: (text) => ({ value: text, problems: [] }),
    write: (value) => value,
  },
  {
    file: `${AGENT_DIR}agent.json`,
    key: "agent",
    agent: true,
    lever: "The agent's name, what its callers read about it, its tools, reasoning effort, sampling, access to the swarm's memories, and its own values of options marked per agent.",
    shape: `\`{ "name": "...", "toolDescription": "...", "tools": ["<tool library path>"], "effort": "<level>" | null, "sampling": { "temperature": 0.6 }, "memory": { ${MEMORY_IDS.map((id) => `"${id}": "<access>"`).join(", ")} }, "options": { "<feature>": { "<option>": <value> } } }\`. \`effort\` null keeps the model's own; \`sampling\` is set over the model's, field by field.`,
    limits: `name at most ${LIMITS.name} characters; toolDescription at most ${count(LIMITS.toolDescription)}; at most ${LIMITS.tools} tools, each one the tool library holds; effort one of ${SCALE.join(", ")}; access none, read, write or readwrite (dialogue: none or read); at most ${LIMITS.agents} agents.`,
    read: (text, file) => readJson(file, text, AGENT_FIELDS),
    write: json,
  },
  {
    file: `${AGENT_DIR}tool-texts.json`,
    key: "toolTexts",
    agent: true,
    lever: "Each tool's description, and its parameters', as this agent reads them, a board's tools included; other agents keep theirs.",
    shape: '`{ "<tool id>": { "description": "...", "parameters": { "<name>": "..." } } }`, either text left out to keep the library\'s; a parameter inside another is named with dots (`todos.content`).',
    limits: "A tool the agent is not offered changes nothing.",
    read: (text, file) => readToolTexts(file, text),
    write: json,
  },
  {
    file: `${AGENT_DIR}reminders.json`,
    key: "reminders",
    agent: true,
    lever: "Texts of your own put before the agent's model at a chosen moment: the session's start, after a call or a failed one, few steps left, the context past a share of the window.",
    shape: `\`[ { "when": "after-tool", "text": "...", "tool": "<tool id>" } ]\`, \`when\` one of ${WHEN.join(", ")}; \`tool\` only after a call (left out: every tool); \`percent\` only for context-over.`,
    limits: "steps-left needs the step limit's stepsLeftNotice; where a text after a call goes is nudges.noticePlacement in options.json.",
    read: (text, file) => readItems(file, text, { noun: "reminder", example: '[ { "when": "session-start", "text": "..." } ]', spec: REMINDER_FIELDS }),
    write: json,
  },
  {
    file: `${AGENT_DIR}sanitizer.json`,
    key: "sanitizer",
    agent: true,
    lever: "Rules that clean what the agent's model writes before it is read: its text, a call's tool name, or a call's arguments as written.",
    shape: `\`[ { "where": "${WHERE.join(" | ")}", "tool": "<name>", "match": "<regex>", "replace": "..." } ]\`, in order; \`tool\` only for a call (left out: every tool).`,
    limits: "match is a JavaScript regular expression, every match replaced; replace takes $1.",
    read: (text, file) => readItems(file, text, { noun: "rule", example: '[ { "where": "text", "match": "<regex>", "replace": "" } ]', spec: SANITIZER_FIELDS }),
    write: json,
  },
  {
    file: `${AGENT_DIR}tool-aliases.json`,
    key: "aliases",
    agent: true,
    lever: "Tools made to the model's measure: a tool under the name and parameters the model reaches for, whose call runs a tool the agent has.",
    shape: '`[ { "name": "open_page", "description": "...", "parameters": { "type": "object", "properties": { "title": { "type": "string" } } }, "calls": "<tool id>", "arguments": { "file_path": "pages/{title}.md" }, "replaces": true } ]`; `replaces` leaves the target out of the tools offered.',
    limits: "calls names a tool the agent has; name 1 to 64 letters, digits, - or _, no engine tool's; a permission rule names the target's permission, never the alias.",
    read: (text, file) => readItems(file, text, { noun: "alias", example: '[ { "name": "...", "description": "...", "parameters": {}, "calls": "...", "arguments": {}, "replaces": false } ]', spec: ALIAS_FIELDS }),
    write: json,
  },
];

const nodeLevers = (levers) => levers.filter((lever) => !lever.agent);
const agentLevers = (levers) => levers.filter((lever) => lever.agent);
const agentFile = (slug, file) => `agents/${slug}/${file}`;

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
    "The node you train, whole, which you edit: the harness's options, its swarm, and one folder per agent in `agents/`, every agent alike: the one you train (place/agent.md names its folder), those it launches, and those you add. Delete a folder to take an agent out; add one to add an agent, which is launched and never starts with the node; split an agent by making two of it. An agent that starts with the node keeps its folder: it takes the node's input and gives its output. An agent whose files you leave as they are runs as saved. This README is written by the trainer and is not read back.",
    "",
    `A file not listed here is refused; the workflow's other nodes and its arrows are not here; ${WANTED}, where the person reads it.`,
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
  for (const lever of nodeLevers(levers)) files.set(lever.file, lever.write(version[lever.key]));
  for (const slug of Object.keys(version.agents ?? {}).sort()) {
    for (const lever of agentLevers(levers)) files.set(lever.file.replace("<slug>", slug), lever.write(version.agents[slug][lever.key]));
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
  const own = new Set(nodeLevers(levers).map((lever) => lever.file));
  const perAgent = new Set(agentLevers(levers).map((lever) => lever.file.replace(AGENT_DIR, "")));
  const problems = [];
  const slugs = new Set();
  for (const path of paths) {
    if (path === "README.md" || own.has(path)) continue;
    const parts = path.split("/");
    if (parts.length === 3 && parts[0] === "agents" && perAgent.has(parts[2])) {
      if (SLUG.test(parts[1])) slugs.add(parts[1]);
      else if (!problems.some((problem) => problem.startsWith(`version/agents/${parts[1]}/ `))) problems.push(`version/agents/${parts[1]}/ is not an agent's folder name: it is named with lower-case letters, digits and hyphens.`);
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
  for (const lever of nodeLevers(levers)) version[lever.key] = await take(lever, lever.file);
  version.agents = {};
  for (const slug of [...slugs].sort()) {
    const entry = {};
    for (const lever of agentLevers(levers)) entry[lever.key] = await take(lever, lever.file.replace("<slug>", slug));
    version.agents[slug] = entry;
  }
  return { version, problems };
}

/** An agent's folder name from its name: lower-case letters, digits and hyphens. */
export function slugOf(name) {
  return (
    String(name ?? "")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/, "") || "agent"
  );
}

/**
 * The folder of each agent of a swarm, in the swarm's order: its name's slug, with `-2`, `-3`, ... when an agent
 * before it took that slug. A Map folder → agent id.
 * @param {{ agents: { agentId: string }[] }} swarm
 * @param {{ id: string, name: string }[]} agents
 */
export function agentFolders(swarm, agents) {
  const folders = new Map();
  for (const member of swarm.agents) {
    const base = slugOf(agents.find((agent) => agent.id === member.agentId)?.name ?? member.agentId);
    let slug = base;
    for (let n = 2; folders.has(slug); n += 1) slug = `${base}-${n}`;
    folders.set(slug, member.agentId);
  }
  return folders;
}

/** The swarm of a harness that holds an agent. */
function swarmOf({ harness, swarms }, agentId) {
  return harness.swarmIds.map((id) => swarms.find((swarm) => swarm.id === id)).find((swarm) => swarm?.agents.some((member) => member.agentId === agentId)) ?? null;
}

/**
 * The agent id of each folder of a version: an agent of the place's swarm by its folder (`agentFolders`), an agent
 * the version adds by `addedId`. A Map folder → agent id.
 */
export function folderIds(version, { swarm, agents, trainingId }) {
  const existing = agentFolders(swarm, agents);
  return new Map(Object.keys(version.agents ?? {}).map((slug) => [slug, existing.get(slug) ?? addedId(trainingId, slug)]));
}

/**
 * Every check of a version that the server's validators would make without a sentence, made first with one: each
 * tool path against the tool library, each launch against the version's agents, each text and count against its
 * limit, the limit named; the agents that start with the node kept. Pure; the version is one `readVersion` read
 * without problems. The four levers of the engine's features are checked too, for every agent: each file's rules as
 * the feature reads them, its texts against the feature's limits, an alias whose target the agent does not have, and
 * a permission rule that names an alias by its own name (the engine refuses both when the node opens).
 * @param {object} version
 * @param {{ toolPaths: Set<string>, swarm: object, agents: object[], toolIds?: Map<string, string>, clientTools?: string[] }} place
 *   the tool library's paths; the trained agent's swarm as saved and the saved agents; the tool library's path → id,
 *   by which an alias names its target (without it, a tool's id is its file's name, as harnessDefinition falls back
 *   to); and the names of the tools the client offers the place, such as a board's
 * @returns {string[]}
 */
export function checkVersion(version, { toolPaths, swarm, agents, toolIds = new Map(), clientTools = [] }) {
  const problems = [];
  const length = (file, field, text, limit) => {
    if (text.length > limit) problems.push(`version/${file}: ${field} has ${count(text.length)} characters; the limit is ${count(limit)}.`);
  };
  const slugs = Object.keys(version.agents).sort();
  const existing = agentFolders(swarm, agents);
  for (const [slug, id] of existing) {
    const member = swarm.agents.find((item) => item.agentId === id);
    const name = agents.find((agent) => agent.id === id)?.name ?? id;
    if (member.startOnLaunch === true && !version.agents[slug]) problems.push(`version/agents/${slug}/ is missing: ${name} starts with the node, so it takes the node's input and gives its output; its folder stays.`);
  }
  if (slugs.length > LIMITS.agents) problems.push(`version/agents/ holds ${slugs.length} agents; a swarm holds at most ${LIMITS.agents}.`);

  for (const slug of slugs) {
    const entry = version.agents[slug];
    const file = agentFile(slug, "agent.json");
    const { agent } = entry;
    if (entry.prompt.length > LIMITS.prompt) problems.push(`version/${agentFile(slug, "prompt.md")} has ${count(entry.prompt.length)} characters; the limit is ${count(LIMITS.prompt)}.`);
    if (!agent.name.trim()) problems.push(`version/${file}: name is blank; give the agent a name.`);
    length(file, "name", agent.name, LIMITS.name);
    length(file, "toolDescription", agent.toolDescription, LIMITS.toolDescription);
    if (agent.tools.length > LIMITS.tools) problems.push(`version/${file}: tools has ${count(agent.tools.length)} tools; the limit is ${LIMITS.tools}.`);
    for (const path of new Set(agent.tools)) {
      if (!toolPaths.has(path)) problems.push(`version/${file}: tools names "${path}", which the tool library does not hold.`);
    }
    if (agent.effort !== null && !SCALE.includes(agent.effort)) problems.push(`version/${file}: effort is "${agent.effort}"; it takes null or one of ${SCALE.join(", ")}.`);
    for (const type of MEMORY_TYPES) {
      const access = agent.memory[type.id];
      const takes = ["none", ...type.access];
      if (!takes.includes(access)) problems.push(`version/${file}: memory.${type.id} is "${access}"; it takes ${takes.join(", ")}.`);
    }
    // The four levers the engine has as features, each the agent's own option, held by its own file.
    for (const lever of FEATURE_LEVERS) {
      if (agent.options[lever.feature.id]?.[lever.option] !== undefined) {
        problems.push(`version/${file}: options sets ${lever.feature.id}, which version/${agentFile(slug, lever.file)} holds for this agent; write it there.`);
      }
    }
    problems.push(...reminderChecks(agentFile(slug, "reminders.json"), entry.reminders));
    problems.push(...sanitizerProblems(BY_KEY.sanitizer.toRules(entry.sanitizer)).map((problem) => `version/${agentFile(slug, "sanitizer.json")}: ${problem.text}`));
    for (const lever of FEATURE_LEVERS) {
      const fields = optionOf(lever).fields.filter((field) => field.maxLength !== undefined);
      lever.toRules(entry[lever.key]).forEach((rule, index) => {
        for (const field of fields) {
          if (typeof rule[field.id] === "string" && rule[field.id].length > field.maxLength) {
            const asJson = isText(entry[lever.key][index][field.id]) ? "" : " as JSON text";
            problems.push(`version/${agentFile(slug, lever.file)}: ${lever.noun} ${index + 1}: ${field.id} has ${count(rule[field.id].length)} characters${asJson}; the limit is ${count(field.maxLength)}.`);
          }
        }
      });
    }
    const own = agent.options["permission-rules"]?.permissionRules !== undefined;
    problems.push(
      ...aliasChecks({
        aliasRules: BY_KEY.aliases.toRules(entry.aliases),
        aliasFile: agentFile(slug, "tool-aliases.json"),
        offered: [...new Set(agent.tools.map((path) => idOf(toolIds, path))), ...clientTools],
        rules: valueOf(agent.options, version.options, "permission-rules", "permissionRules"),
        rulesFile: own ? file : "options.json",
        who: agent.name,
        toolsFile: file,
      }),
    );
  }
  for (const launch of new Set(version.swarm.launches)) {
    if (!slugs.includes(launch)) problems.push(`version/swarm.json: launches names "${launch}", which is no folder of version/agents/.`);
  }
  for (const field of ["parallel", "serial"]) {
    const { min, max } = LIMITS[field];
    const value = version.swarm[field];
    if (value < min || value > max) problems.push(`version/swarm.json: ${field} is ${value}; it takes a whole number from ${min} to ${max}.`);
  }
  return problems;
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
 * One agent of the place as a version holds it: its prompts joined as harnessDefinition joins them, its fields, its
 * memory, its own options, and the four levers' rules it runs with, its own or else the place's.
 */
function agentEntry(agent, { member, harness, prompts, effort }) {
  const own = harness.agentOptions?.[agent.id] ?? {};
  return {
    prompt: agent.prompts.map((item) => promptText(item, prompts.get(item.path)).trim()).filter(Boolean).join("\n\n"),
    agent: { name: agent.name, toolDescription: agent.toolDescription ?? "", tools: [...agent.tools], effort, sampling: {}, memory: structuredClone(member.memory), options: withoutLevers(own) },
    ...Object.fromEntries(FEATURE_LEVERS.map((lever) => [lever.key, lever.fromRules(structuredClone(valueOf(own, harness.options, lever.feature.id, lever.option) ?? []))])),
  };
}

/**
 * Version 0, the node as it is: the harness's options, the trained agent's swarm, and every agent of that swarm in its
 * folder. Sampling starts empty: the model's own, from the person's model settings. The trained agent's effort is the
 * one given; every other agent's is its own model's, or none.
 * @param {object} input
 * @param {string} input.agentId  the trained agent
 * @param {object} input.harness  the node's harness, its options complete
 * @param {object[]} input.swarms  the swarms (the trained agent's among them)
 * @param {object[]} input.agents  the saved agents
 * @param {Map<string, string>} input.prompts  prompt library path → text
 * @param {string | null} [input.effort]  the trained agent's reasoning effort
 */
export function startVersion({ agentId, harness, swarms, agents, prompts, effort = null }) {
  const swarm = swarmOf({ harness, swarms }, agentId);
  const folders = agentFolders(swarm, agents);
  const slugOfId = new Map([...folders].map(([slug, id]) => [id, slug]));
  const entries = {};
  for (const [slug, id] of folders) {
    const agent = agents.find((item) => item.id === id);
    const member = swarm.agents.find((item) => item.agentId === id);
    entries[slug] = agentEntry(agent, { member, harness, prompts, effort: id === agentId ? effort : (agent.models?.[0]?.effort ?? null) });
  }
  return {
    options: structuredClone(harness.options ?? {}),
    swarm: {
      launches: swarm.subagents?.enabled ? swarm.subagents.agentIds.filter((id) => slugOfId.has(id)).map((id) => slugOfId.get(id)) : [],
      parallel: swarm.subagents?.parallel ?? LIMITS.parallel.default,
      serial: swarm.subagents?.serial ?? LIMITS.serial.default,
    },
    agents: entries,
  };
}

/**
 * An added agent's id: a UUID made from the training's id and the agent's folder, the same in every round.
 * @param {string} trainingId
 * @param {string} slug
 */
export function addedId(trainingId, slug) {
  const hex = createHash("sha256").update(`${trainingId}\n${slug}`).digest("hex");
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Feature-by-feature merge of option maps: `over`'s values replace `base`'s, option by option. */
function mergeOptions(base, over) {
  const merged = structuredClone(base ?? {});
  for (const [feature, options] of Object.entries(over ?? {})) merged[feature] = { ...merged[feature], ...structuredClone(options) };
  return merged;
}

/**
 * What a version changes of the agents of the place as given: each agent of the swarm whose folder differs from what
 * version 0 would hold for it (the trained agent always), each one it takes out, and each one it adds. Pure.
 * @param {object} version
 * @param {{ agentId: string, harness: object, swarms: object[], agents: object[], prompts?: Map<string, string>, trainingId: string }} given
 * @returns {{ ids: Map<string, string>, changed: string[], removed: string[], added: string[], baseline: object }}
 *   `ids` folder → agent id for every folder of the version; the others are agent ids
 */
export function agentChanges(version, { agentId, harness, swarms, agents, prompts = new Map(), trainingId }) {
  const swarm = swarmOf({ harness, swarms }, agentId);
  const existing = agentFolders(swarm, agents);
  const baseline = startVersion({ agentId, harness, swarms, agents, prompts });
  const ids = folderIds(version, { swarm, agents, trainingId });
  const changed = [];
  const added = [];
  for (const [slug, id] of ids) {
    if (!existing.has(slug)) added.push(id);
    else if (id === agentId || !isDeepStrictEqual(version.agents[slug], baseline.agents[slug])) changed.push(id);
  }
  const removed = [...existing].filter(([slug]) => !version.agents[slug]).map(([, id]) => id);
  return { ids, changed, removed, added, baseline };
}

/**
 * The place's items with a version applied, as copies; the saved items are untouched. Every agent the version changes
 * or adds (`agentChanges`, against `given`, the place as saved) gets its folder's prompt as a text of its own, its
 * name, toolDescription and tools, its memory in the swarm, and its own options with the four levers' rules; an agent
 * the version takes out leaves the swarm; an added agent joins it, launched and never started with the node, on the
 * trained agent's models; every other agent stays as it is. `options` is merged over the harness's options; the
 * swarm's launches and limits come from swarm.json (a launch is a folder, or an agent id as `rebased` gives it).
 * Effort and sampling are no saved item's: they come back in `models`, by agent id, for the definition: the trained
 * agent's always, an added agent's, and another agent's when the version sets them otherwise than its own.
 * @param {{ harness: object, swarms: object[], agents: object[] }} items  the node's harness, every swarm and agent
 * @param {string} agentId  the trained agent
 * @param {object} version
 * @param {{ trainingId: string, given?: { harness: object, swarms: object[], agents: object[] }, prompts?: Map<string, string> }} training
 * @returns {{ harness: object, swarms: object[], agents: object[], models: Record<string, { effort: string | null, sampling: object }>,
 *   ids: Record<string, string>, changed: string[], removed: string[], added: string[] }}
 */
export function applyVersion({ harness, swarms, agents }, agentId, version, { trainingId, given = { harness, swarms, agents }, prompts = new Map() }) {
  const original = swarmOf({ harness, swarms }, agentId);
  if (!original) throw new Error(`The agent ${agentId} is in no swarm of the harness ${harness.id}.`);
  const { ids, changed, removed, added, baseline } = agentChanges(version, { agentId, ...given, prompts, trainingId });
  const entryOf = new Map([...ids].map(([slug, id]) => [id, version.agents[slug]]));
  const touched = new Set([...changed, ...added]);
  const trained = agents.find((agent) => agent.id === agentId);

  const members = original.agents.filter((member) => !removed.includes(member.agentId)).map((member) => (touched.has(member.agentId) ? { ...structuredClone(member), memory: structuredClone(entryOf.get(member.agentId).agent.memory) } : structuredClone(member)));
  for (const id of added) members.push({ agentId: id, startOnLaunch: false, memory: structuredClone(entryOf.get(id).agent.memory) });
  const memberIds = new Set(members.map((member) => member.agentId));
  const launches = [...new Set(version.swarm.launches.map((launch) => ids.get(launch) ?? launch))].filter((id) => memberIds.has(id));
  const swarm = {
    ...structuredClone(original),
    agents: members,
    subagents: {
      ...structuredClone(original.subagents),
      enabled: launches.length > 0,
      agentIds: launches.length ? launches : original.subagents.agentIds.filter((id) => memberIds.has(id)),
      parallel: version.swarm.parallel,
      serial: version.swarm.serial,
    },
  };

  const made = (base, entry) => ({ ...structuredClone(base), name: entry.agent.name, toolDescription: entry.agent.toolDescription, prompts: [{ text: entry.prompt }], tools: [...new Set(entry.agent.tools)] });
  const copies = agents.map((agent) => (touched.has(agent.id) ? made(agent, entryOf.get(agent.id)) : structuredClone(agent)));
  for (const id of added) copies.push(made({ id, description: "", models: structuredClone(trained.models) }, entryOf.get(id)));

  const agentOptions = structuredClone(harness.agentOptions ?? {});
  for (const id of removed) delete agentOptions[id];
  for (const id of touched) {
    const entry = entryOf.get(id);
    const own = structuredClone(entry.agent.options);
    for (const lever of FEATURE_LEVERS) own[lever.feature.id] = { ...own[lever.feature.id], [lever.option]: lever.toRules(entry[lever.key]) };
    agentOptions[id] = own;
  }
  const slugOfId = new Map([...ids].map(([slug, id]) => [id, slug]));
  const models = {};
  for (const id of touched) {
    const { effort, sampling } = entryOf.get(id).agent;
    const before = baseline.agents[slugOfId.get(id)]?.agent;
    if (id === agentId || added.includes(id) || effort !== before.effort || Object.keys(sampling).length) models[id] = { effort, sampling: { ...sampling } };
  }

  return {
    harness: { ...structuredClone(harness), options: mergeOptions(harness.options, version.options), agentOptions },
    swarms: swarms.map((item) => (item.id === original.id ? swarm : structuredClone(item))),
    agents: copies,
    models,
    ids: Object.fromEntries(ids),
    changed,
    removed,
    added,
  };
}

/**
 * The last guard on an applied version: the copies checked with the validators the server uses for saving, each
 * problem a sentence naming the version's file. The agent and option checks are passed in, since they live with the
 * server: `agentFields(value)` answers an agent's fields or null (the server's `toAgentFields`), and
 * `optionProblems({ options, agentOptions })` answers the engine's `{ path, message }` for each value it refuses.
 * @param {{ harness: object, swarms: object[], agents: object[], ids: Record<string, string>, changed: string[], added: string[] }} applied
 *   what `applyVersion` returned
 * @param {string} agentId  the trained agent
 * @param {{ agentFields: (value: object) => object | null, optionProblems: (fields: { options: object, agentOptions: object }) => { path: string, message: string }[] }} checks
 * @returns {string[]}
 */
export function checkApplied(applied, agentId, { agentFields, optionProblems }) {
  const problems = [];
  const folderOf = new Map(Object.entries(applied.ids).map(([slug, id]) => [id, slug]));
  const fileOf = (id, file) => (folderOf.has(id) ? agentFile(folderOf.get(id), file) : "options.json");
  const swarm = swarmOf(applied, agentId);
  for (const id of [...applied.changed, ...applied.added]) {
    if (!agentFields(applied.agents.find((item) => item.id === id))) problems.push(`version/${fileOf(id, "agent.json")} does not make a valid agent.`);
  }
  if (!normalizeSwarm(swarm)) problems.push("version/swarm.json does not make a valid swarm.");
  if (!normalizeHarness(applied.harness)) problems.push("version/options.json does not make a valid harness.");
  for (const problem of optionProblems({ options: applied.harness.options, agentOptions: applied.harness.agentOptions })) {
    // The engine names an agent's value `agentOptions["<agent id>"]...` (engine/definition/check.mjs, `at`).
    const match = /^agentOptions(?:\["([^"]+)"\]|\.([^.[]+))/.exec(problem.path);
    const owner = match?.[1] ?? match?.[2];
    problems.push(`version/${owner ? fileOf(owner, "agent.json") : "options.json"}: ${problem.message}`);
  }
  // A permission rule that names an alias by its own name stops the node from opening, for any agent of the place:
  // the version's place rules reach every agent without rules of its own.
  const { options, agentOptions } = applied.harness;
  for (const member of swarm.agents) {
    const own = agentOptions?.[member.agentId];
    const aliasRules = valueOf(own, options, "tool-aliases", "aliases");
    if (!ruleList(aliasRules).length) continue;
    const who = applied.agents.find((item) => item.id === member.agentId)?.name ?? member.agentId;
    const rulesFile = own?.["permission-rules"]?.permissionRules !== undefined ? fileOf(member.agentId, "agent.json") : "options.json";
    problems.push(...aliasChecks({ aliasRules, aliasFile: own?.["tool-aliases"]?.aliases !== undefined ? fileOf(member.agentId, "tool-aliases.json") : "options.json", rules: valueOf(own, options, "permission-rules", "permissionRules"), rulesFile, who, toolsFile: fileOf(member.agentId, "agent.json") }));
  }
  return problems;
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
