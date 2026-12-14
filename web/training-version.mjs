// A trained version: what Agent training changes around a model, kept as a small folder of files that the adjuster
// edits with its file tools and the trainer reads back. Each file is one lever (`LEVERS`): the trained agent's prompt,
// its fields, the harness's options for the place and for the agent, its swarm, the helpers it is split into, each
// tool's texts as it reads them, reminders, the rules that clean what the model writes, and tools made to its measure.
// A version never changes a saved item: `applyVersion` returns copies of the place's items with the version applied.
//
//   { prompt: "<text>",
//     agent: { toolDescription, tools: ["<library path>"], effort: "<level>" | null, sampling: { temperature, ... } },
//     options: { agent: { "<feature>": { "<option>": value } }, place: { "<feature>": { "<option>": value } } },
//     swarm: { launches: ["<agent id>" | "<helper slug>"], parallel, serial, memory: { "<memory type>": "<access>" } },
//     helpers: { "<slug>": { prompt: "<text>", agent: { name, toolDescription, tools, effort, sampling, options } } },
//     toolTexts: { "<tool id>": { description, parameters: { "<name>": "<text>" } } },
//     reminders: [{ when, text, tool?, percent? }], sanitizer: [{ where, tool?, match, replace }],
//     aliases: [{ name, description, parameters: <JSON Schema>, calls, arguments: { "<target argument>": "<template>" }, replaces }] }
//
// The last four are levers the engine has as features (`FEATURE_LEVERS`): each file is translated into its feature's
// flat rules and applied as the trained agent's own option of that feature.
//
// Every function here is pure but `readVersion` and `writeVersion`, which touch only the folder they are given.
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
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
import { LIMITS as SWARM_LIMITS, MEMORY_TYPES, TOOLS, normalizeSwarm } from "./public/swarm.js";

/** The limits a version's texts and counts have: those the place's items already have (web/server.mjs, swarm.js). */
export const LIMITS = { prompt: 200_000, toolDescription: 1000, tools: 300, name: SWARM_LIMITS.name, agents: SWARM_LIMITS.agents, parallel: SWARM_LIMITS.parallel, serial: SWARM_LIMITS.serial };

/** The sampling fields a definition's model takes (engine/definition/types.mjs, `Sampling`); the engine checks ranges. */
const SAMPLING_FIELDS = ["temperature", "topP", "topK", "minP", "presencePenalty", "frequencyPenalty", "repetitionPenalty", "maxTokens"];

/** A helper's folder name. */
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const WANTED = "a change no file expresses goes in your answer's wanted";
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isOptionMap = (value) => isObject(value) && Object.values(value).every(isObject);
const isText = (value) => typeof value === "string";
const isTextList = (value) => Array.isArray(value) && value.every(isText);
const isSampling = (value) => isObject(value) && Object.values(value).every((n) => typeof n === "number" && Number.isFinite(n));
const count = (n) => n.toLocaleString("en-US");
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

const OPTION_MAP = { check: isOptionMap, what: 'an object of features, each an object of options, such as { "step-limit": { "maxSteps": 40 } }' };
const AGENT_FIELDS = {
  toolDescription: { check: isText, what: "a text" },
  tools: { check: isTextList, what: 'a list of tool library paths, such as ["littlewhale/files/read.json"]' },
  effort: { check: (value) => value === null || isText(value), what: "null or a level of reasoning effort" },
  sampling: { check: isSampling, what: `an object of numbers, its fields among ${SAMPLING_FIELDS.join(", ")}`, fields: SAMPLING_FIELDS },
};
const HELPER_FIELDS = { name: { check: isText, what: "a text" }, ...AGENT_FIELDS, options: OPTION_MAP };
const MEMORY_IDS = MEMORY_TYPES.map((type) => type.id);
const SWARM_FIELDS = {
  launches: { check: isTextList, what: "a list of agent ids and helper slugs" },
  parallel: { check: Number.isInteger, what: "a whole number" },
  serial: { check: Number.isInteger, what: "a whole number" },
  memory: { check: (value) => isObject(value) && Object.values(value).every(isText), what: `an object of access, its fields ${MEMORY_IDS.join(", ")}`, fields: MEMORY_IDS,
    required: Object.fromEntries(MEMORY_TYPES.map((type) => [type.id, `one of ${["none", ...type.access].join(", ")}`])) },
};
const OPTIONS_FIELDS = { agent: OPTION_MAP, place: OPTION_MAP };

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

/**
 * The value of a JSON file of the version that holds a list of rules, each an object whose fields `spec` gives
 * (field → { check, what, optional? }): a value that is not a list, an unknown field, a missing one, and a value of
 * the wrong kind are each a sentence naming the rule by its number.
 */
function readItems(file, text, { noun, example, spec }) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { value: null, problems: [`version/${file} is not valid JSON: ${error.message}.`] };
  }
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
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { value: null, problems: [`version/${file} is not valid JSON: ${error.message}.`] };
  }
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

/** The moments whose reminders name the tool they follow. */
const AFTER_CALL = ["after-tool", "after-tool-error"];

/**
 * The four levers the engine has as features, each a file of the version applied as the trained agent's own option
 * of that feature: `toRules` turns the file's value into the feature's flat rules, `fromRules` turns the rules back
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
function aliasChecks({ aliasRules, aliasFile, offered = null, rules, rulesFile, who }) {
  const { aliases, problems } = readAliases(ruleList(aliasRules), { agent: { name: who }, toolIds: [...FAMILY_TOOL_IDS, ...(offered ?? [])] });
  const out = problems.map((problem) => `version/${aliasFile}: ${problem}`);
  for (const alias of offered ? aliases : []) {
    if (!offered.includes(alias.calls)) out.push(`version/${aliasFile}: the tool alias "${alias.name}" calls ${alias.calls}, which ${who} does not have; its tools are ${offered.join(", ")}. Make it call one of them, or give the agent that tool in ${aliasFile === "tool-aliases.json" ? "agent.json" : aliasFile}.`);
  }
  const declarations = Object.fromEntries(aliases.map((alias) => [alias.name, declarationOf(alias)]));
  out.push(...aliasRuleProblems(permissionRules(rules), declarations, who).map((problem) => `version/${rulesFile}: ${problem}`));
  return out;
}

/** What is wrong with the reminders of reminders.json beyond their shape, each naming the reminder by its number. */
function reminderChecks(list) {
  const problems = [];
  list.forEach((item, index) => {
    const at = `version/reminders.json: reminder ${index + 1}`;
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
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { value: null, problems: [`version/${file} is not valid JSON: ${error.message}.`] };
  }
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
 * with `helper` is a file of each helper's folder, `helpers/<slug>/`. `read` turns a file's text into its value with
 * the problems of its shape; `write` turns the value back into text.
 */
export const LEVERS = [
  {
    file: "prompt.md",
    key: "prompt",
    lever: "The trained agent's whole prompt, a text of its own: the prompt library is never changed.",
    shape: "Markdown text.",
    limits: `At most ${count(LIMITS.prompt)} characters.`,
    read: (text) => ({ value: text, problems: [] }),
    write: (value) => value,
  },
  {
    file: "agent.json",
    key: "agent",
    lever: "What callers read about the agent when they may launch it, the tools it is given, its reasoning effort and its sampling.",
    shape: '`{ "toolDescription": "...", "tools": ["<tool library path>"], "effort": "<level>" | null, "sampling": { "temperature": 0.6 } }`. `effort` null keeps the model\'s own; `sampling` is set over the model\'s, field by field.',
    limits: `toolDescription at most ${count(LIMITS.toolDescription)} characters; at most ${LIMITS.tools} tools, each one the tool library holds; effort one of ${SCALE.join(", ")}; sampling fields ${SAMPLING_FIELDS.join(", ")}.`,
    read: (text, file) => readJson(file, text, AGENT_FIELDS),
    write: json,
  },
  {
    file: "options.json",
    key: "options",
    lever: "The harness's options: `place` for the whole place (limits, repairs, nudges, reminders on or off, structured output, ...), `agent` for this agent alone, only options marked per agent.",
    shape: '`{ "agent": { "<feature>": { "<option>": <value> } }, "place": { "<feature>": { "<option>": <value> } } }`. Each is merged over the place\'s own values.',
    limits: "Each option, its range and whether it is per agent: place/options.md.",
    read: (text, file) => readJson(file, text, OPTIONS_FIELDS),
    write: json,
  },
  {
    file: "swarm.json",
    key: "swarm",
    lever: "Which agents the trained agent may launch, how many at once and in all, and its access to the swarm's memories.",
    shape: `\`{ "launches": ["<agent id>" | "<helper slug>"], "parallel": 1, "serial": 4, "memory": { ${MEMORY_IDS.map((id) => `"${id}": "<access>"`).join(", ")} } }\`. A helper of helpers/ can always be launched.`,
    limits: `launches names agents of the place's swarm or helpers; parallel ${LIMITS.parallel.min} to ${LIMITS.parallel.max}; serial ${LIMITS.serial.min} to ${LIMITS.serial.max}; access none, read, write or readwrite (dialogue: none or read).`,
    read: (text, file) => readJson(file, text, SWARM_FIELDS),
    write: json,
  },
  {
    file: "tool-texts.json",
    key: "toolTexts",
    lever: "Each tool's description, and its parameters', as this agent reads them; other agents keep the library's.",
    shape: '`{ "<tool id>": { "description": "...", "parameters": { "<name>": "..." } } }`, either text left out to keep the library\'s; a parameter inside another is named with dots (`todos.content`).',
    limits: "A tool the agent is not offered changes nothing.",
    read: (text, file) => readToolTexts(file, text),
    write: json,
  },
  {
    file: "reminders.json",
    key: "reminders",
    lever: "Texts of your own put before the model at a chosen moment: the session's start, after a call or a failed one, few steps left, the context past a share of the window.",
    shape: `\`[ { "when": "after-tool", "text": "...", "tool": "<tool id>" } ]\`, \`when\` one of ${WHEN.join(", ")}; \`tool\` only after a call (left out: every tool); \`percent\` only for context-over.`,
    limits: "steps-left needs the step limit's stepsLeftNotice; where a text after a call goes is nudges.noticePlacement in options.json.",
    read: (text, file) => readItems(file, text, { noun: "reminder", example: '[ { "when": "session-start", "text": "..." } ]', spec: REMINDER_FIELDS }),
    write: json,
  },
  {
    file: "sanitizer.json",
    key: "sanitizer",
    lever: "Rules that clean what the model writes before it is read: its text, a call's tool name, or a call's arguments as written.",
    shape: `\`[ { "where": "${WHERE.join(" | ")}", "tool": "<name>", "match": "<regex>", "replace": "..." } ]\`, in order; \`tool\` only for a call (left out: every tool).`,
    limits: "match is a JavaScript regular expression, every match replaced; replace takes $1.",
    read: (text, file) => readItems(file, text, { noun: "rule", example: '[ { "where": "text", "match": "<regex>", "replace": "" } ]', spec: SANITIZER_FIELDS }),
    write: json,
  },
  {
    file: "tool-aliases.json",
    key: "aliases",
    lever: "Tools made to the model's measure: a tool under the name and parameters the model reaches for, whose call runs a tool the agent has.",
    shape: '`[ { "name": "open_page", "description": "...", "parameters": { "type": "object", "properties": { "title": { "type": "string" } } }, "calls": "<tool id>", "arguments": { "file_path": "pages/{title}.md" }, "replaces": true } ]`; `replaces` leaves the target out of the tools offered.',
    limits: "calls names a tool the agent has; name 1 to 64 letters, digits, - or _, no engine tool's; a permission rule names the target's permission, never the alias.",
    read: (text, file) => readItems(file, text, { noun: "alias", example: '[ { "name": "...", "description": "...", "parameters": {}, "calls": "...", "arguments": {}, "replaces": false } ]', spec: ALIAS_FIELDS }),
    write: json,
  },
  {
    file: "helpers/<slug>/prompt.md",
    key: "prompt",
    helper: true,
    lever: "The prompt of a helper the agent is split into; the trained agent stays the lead and launches it.",
    shape: "Markdown text. `<slug>` is lower-case letters, digits and hyphens.",
    limits: `At most ${count(LIMITS.prompt)} characters.`,
    read: (text) => ({ value: text, problems: [] }),
    write: (value) => value,
  },
  {
    file: "helpers/<slug>/agent.json",
    key: "agent",
    helper: true,
    lever: "The helper's name, what its caller reads about it, its tools, effort, sampling, and its own values of options marked per agent.",
    shape: '`{ "name": "...", "toolDescription": "...", "tools": [...], "effort": null, "sampling": {}, "options": { "<feature>": { "<option>": <value> } } }`.',
    limits: `name at most ${LIMITS.name} characters; the rest as agent.json; at most ${LIMITS.agents} agents in the swarm, helpers included.`,
    read: (text, file) => readJson(file, text, HELPER_FIELDS),
    write: json,
  },
];

/**
 * The README the trainer writes in the version folder: each file, the lever it is, its shape, its limits. It lists
 * exactly the files `readVersion` takes with the same levers.
 * @param {typeof LEVERS} [levers]
 * @returns {string}
 */
export function versionReadme(levers = LEVERS) {
  const cell = (text) => text.replaceAll("|", "\\|").replaceAll("\n", " ");
  return [
    "# version/",
    "",
    "The version you edit: every file is one lever, applied to the agent in its place. Edit the files; add or remove a helper's folder. This README is written by the trainer and is not read back.",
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
  for (const lever of levers.filter((item) => !item.helper)) files.set(lever.file, lever.write(version[lever.key]));
  for (const slug of Object.keys(version.helpers ?? {}).sort()) {
    for (const lever of levers.filter((item) => item.helper)) files.set(lever.file.replace("<slug>", slug), lever.write(version.helpers[slug][lever.key]));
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
  const own = new Set(levers.filter((lever) => !lever.helper).map((lever) => lever.file));
  const helperFiles = new Set(levers.filter((lever) => lever.helper).map((lever) => lever.file.replace("helpers/<slug>/", "")));
  const problems = [];
  const slugs = new Set();
  for (const path of paths) {
    if (path === "README.md" || own.has(path)) continue;
    const parts = path.split("/");
    if (parts.length === 3 && parts[0] === "helpers" && helperFiles.has(parts[2])) {
      if (SLUG.test(parts[1])) slugs.add(parts[1]);
      else if (!problems.some((problem) => problem.startsWith(`version/helpers/${parts[1]}/ `))) problems.push(`version/helpers/${parts[1]}/ is not a helper's name: a helper's folder is named with lower-case letters, digits and hyphens.`);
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
  const version = { helpers: {} };
  for (const lever of levers.filter((item) => !item.helper)) version[lever.key] = await take(lever, lever.file);
  for (const slug of [...slugs].sort()) {
    const helper = {};
    for (const lever of levers.filter((item) => item.helper)) helper[lever.key] = await take(lever, lever.file.replace("<slug>", slug));
    version.helpers[slug] = helper;
  }
  return { version, problems };
}

/**
 * Every check of a version that the server's validators would make without a sentence, made first with one: each
 * tool path against the tool library, each launch against the swarm's members and the version's helpers, each text
 * and count against its limit, the limit named. Pure; the version is one `readVersion` read without problems.
 * The four levers of the engine's features are checked too: each file's rules as the feature reads them, its texts
 * against the feature's limits, an alias whose target the agent does not have, and a permission rule that names an
 * alias by its own name (the engine refuses both when the node opens).
 * @param {object} version
 * @param {{ toolPaths: Set<string>, members: Iterable<string>, toolIds?: Map<string, string>, clientTools?: string[] }} place
 *   the tool library's paths; the agent ids of the place's swarm (the swarm the trained agent belongs to); the tool
 *   library's path → id, by which an alias names its target (without it, a tool's id is its file's name, as
 *   harnessDefinition falls back to); and the names of the tools the client offers the place, such as a board's
 * @returns {string[]}
 */
export function checkVersion(version, { toolPaths, members, toolIds = new Map(), clientTools = [] }) {
  const problems = [];
  const memberIds = [...members];
  const length = (file, field, text, limit) => {
    if (text.length > limit) problems.push(`version/${file}: ${field} has ${count(text.length)} characters; the limit is ${count(limit)}.`);
  };
  const agentChecks = (file, agent) => {
    if (agent.name !== undefined) length(file, "name", agent.name, LIMITS.name);
    length(file, "toolDescription", agent.toolDescription, LIMITS.toolDescription);
    if (agent.tools.length > LIMITS.tools) problems.push(`version/${file}: tools has ${count(agent.tools.length)} tools; the limit is ${LIMITS.tools}.`);
    for (const path of new Set(agent.tools)) {
      if (!toolPaths.has(path)) problems.push(`version/${file}: tools names "${path}", which the tool library does not hold.`);
    }
    if (agent.effort !== null && !SCALE.includes(agent.effort)) problems.push(`version/${file}: effort is "${agent.effort}"; it takes null or one of ${SCALE.join(", ")}.`);
  };
  const promptCheck = (file, text) => {
    if (text.length > LIMITS.prompt) problems.push(`version/${file} has ${count(text.length)} characters; the limit is ${count(LIMITS.prompt)}.`);
  };

  promptCheck("prompt.md", version.prompt);
  agentChecks("agent.json", version.agent);
  const slugs = Object.keys(version.helpers ?? {}).sort();
  for (const slug of slugs) {
    promptCheck(`helpers/${slug}/prompt.md`, version.helpers[slug].prompt);
    agentChecks(`helpers/${slug}/agent.json`, version.helpers[slug].agent);
  }
  if (memberIds.length + slugs.length > LIMITS.agents) {
    problems.push(`version/helpers/ adds ${slugs.length} helpers to a swarm of ${memberIds.length} agents; a swarm holds at most ${LIMITS.agents}.`);
  }
  for (const launch of new Set(version.swarm.launches)) {
    if (!memberIds.includes(launch) && !slugs.includes(launch)) {
      problems.push(`version/swarm.json: launches names "${launch}", which is neither an agent of the place's swarm nor a helper of version/helpers/; the place's agents are in place/helpers.md.`);
    }
  }
  for (const field of ["parallel", "serial"]) {
    const { min, max } = LIMITS[field];
    const value = version.swarm[field];
    if (value < min || value > max) problems.push(`version/swarm.json: ${field} is ${value}; it takes a whole number from ${min} to ${max}.`);
  }
  for (const type of MEMORY_TYPES) {
    const access = version.swarm.memory[type.id];
    const takes = ["none", ...type.access];
    if (!takes.includes(access)) problems.push(`version/swarm.json: memory.${type.id} is "${access}"; it takes ${takes.join(", ")}.`);
  }

  // The four levers the engine has as features, each the trained agent's own option, held by its own file.
  for (const lever of FEATURE_LEVERS) {
    if (version.options.agent[lever.feature.id]?.[lever.option] !== undefined) {
      problems.push(`version/options.json: agent sets ${lever.feature.id}, which version/${lever.file} holds for the trained agent; write it there.`);
    }
  }
  problems.push(...reminderChecks(version.reminders));
  problems.push(...sanitizerProblems(BY_KEY.sanitizer.toRules(version.sanitizer)).map((problem) => `version/sanitizer.json: ${problem.text}`));
  for (const lever of FEATURE_LEVERS) {
    const fields = optionOf(lever).fields.filter((field) => field.maxLength !== undefined);
    lever.toRules(version[lever.key]).forEach((rule, index) => {
      for (const field of fields) {
        if (typeof rule[field.id] === "string" && rule[field.id].length > field.maxLength) {
          const asJson = isText(version[lever.key][index][field.id]) ? "" : " as JSON text";
          problems.push(`version/${lever.file}: ${lever.noun} ${index + 1}: ${field.id} has ${count(rule[field.id].length)} characters${asJson}; the limit is ${count(field.maxLength)}.`);
        }
      }
    });
  }
  const launches = version.swarm.launches.length > 0 || slugs.length > 0;
  const offered = (tools, own) => [...new Set([...tools, ...(own && launches ? [TOOLS.subagent] : [])].map((path) => idOf(toolIds, path))), ...clientTools];
  const place = version.options.place;
  problems.push(
    ...aliasChecks({
      aliasRules: BY_KEY.aliases.toRules(version.aliases),
      aliasFile: "tool-aliases.json",
      offered: offered(version.agent.tools, true),
      rules: valueOf(version.options.agent, place, "permission-rules", "permissionRules"),
      rulesFile: "options.json",
      who: "the trained agent",
    }),
  );
  for (const slug of slugs) {
    const own = version.helpers[slug].agent.options;
    const file = `helpers/${slug}/agent.json`;
    problems.push(
      ...aliasChecks({
        aliasRules: valueOf(own, place, "tool-aliases", "aliases"),
        aliasFile: own["tool-aliases"]?.aliases !== undefined ? file : "options.json",
        offered: offered(version.helpers[slug].agent.tools, false),
        rules: valueOf(own, place, "permission-rules", "permissionRules"),
        rulesFile: own["permission-rules"]?.permissionRules !== undefined ? file : "options.json",
        who: `the helper ${slug}`,
      }),
    );
  }
  return problems;
}

/**
 * Version 0, from the place as it is: the agent's prompts joined as harnessDefinition joins them, and every other
 * file holding the place's current values. Sampling starts empty: the model's own, from the person's model settings.
 * @param {object} input
 * @param {object} input.agent  the trained agent, as saved
 * @param {object} input.swarm  the swarm it belongs to in the place
 * @param {object} input.harness  the node's harness, its options complete
 * @param {Map<string, string>} input.prompts  prompt library path → text
 * @param {{ effort?: string | null } | null} input.model  the model the agent runs on
 */
export function startVersion({ agent, swarm, harness, prompts, model }) {
  const member = swarm.agents.find((item) => item.agentId === agent.id);
  const own = harness.agentOptions?.[agent.id] ?? {};
  const agentOptions = structuredClone(own);
  for (const lever of FEATURE_LEVERS) {
    const feature = lever.feature.id;
    if (!agentOptions[feature]) continue;
    delete agentOptions[feature][lever.option];
    if (!Object.keys(agentOptions[feature]).length) delete agentOptions[feature];
  }
  const levers = Object.fromEntries(FEATURE_LEVERS.map((lever) => [lever.key, lever.fromRules(structuredClone(valueOf(own, harness.options, lever.feature.id, lever.option) ?? []))]));
  return {
    prompt: agent.prompts.map((item) => promptText(item, prompts.get(item.path)).trim()).filter(Boolean).join("\n\n"),
    agent: { toolDescription: agent.toolDescription ?? "", tools: [...agent.tools], effort: model?.effort ?? null, sampling: {} },
    options: { agent: agentOptions, place: structuredClone(harness.options ?? {}) },
    swarm: {
      launches: swarm.subagents?.enabled ? [...swarm.subagents.agentIds] : [],
      parallel: swarm.subagents?.parallel ?? LIMITS.parallel.default,
      serial: swarm.subagents?.serial ?? LIMITS.serial.default,
      memory: structuredClone(member.memory),
    },
    helpers: {},
    ...levers,
  };
}

/**
 * A helper's agent id: a UUID made from the training's id and the helper's slug, the same in every round.
 * @param {string} trainingId
 * @param {string} slug
 */
export function helperId(trainingId, slug) {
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
 * The place's items with a version applied, as copies; the saved items are untouched. The trained agent gets the
 * version's prompt as a text of its own, its tools and toolDescription; `options.place` is merged over the harness's
 * options and `options.agent` over the agent's `agentOptions`; the agent's swarm takes its member's memory and
 * `subagents` from swarm.json; each helper becomes an agent of that swarm, not started on launch, launchable, on the
 * trained agent's models, with no memory access, its options in `agentOptions` under its id; and the trained agent
 * gets the subagent tool when it may launch and lacks it. Effort and sampling are no saved item's: they come back in
 * `models`, by agent id, for the definition; `helpers` maps each helper's slug to its agent id.
 * @param {{ harness: object, swarms: object[], agents: object[] }} items  the node's harness, every saved swarm and agent
 * @param {string} agentId  the trained agent
 * @param {object} version
 * @param {{ trainingId: string }} training
 * @returns {{ harness: object, swarms: object[], agents: object[], models: Record<string, { effort: string | null, sampling: object }>, helpers: Record<string, string> }}
 */
export function applyVersion({ harness, swarms, agents }, agentId, version, { trainingId }) {
  const swarmId = harness.swarmIds.find((id) => swarms.find((swarm) => swarm.id === id)?.agents.some((member) => member.agentId === agentId));
  if (!swarmId) throw new Error(`The agent ${agentId} is in no swarm of the harness ${harness.id}.`);
  const trained = agents.find((agent) => agent.id === agentId);
  const slugs = Object.keys(version.helpers ?? {}).sort();
  const helperIds = new Map(slugs.map((slug) => [slug, helperId(trainingId, slug)]));
  const none = Object.fromEntries(MEMORY_IDS.map((id) => [id, "none"]));

  const original = swarms.find((swarm) => swarm.id === swarmId);
  const launchable = [...new Set([...version.swarm.launches.map((launch) => helperIds.get(launch) ?? launch), ...helperIds.values()])];
  const swarm = {
    ...structuredClone(original),
    agents: [
      ...original.agents.map((member) => (member.agentId === agentId ? { ...structuredClone(member), memory: structuredClone(version.swarm.memory) } : structuredClone(member))),
      ...[...helperIds.values()].map((id) => ({ agentId: id, startOnLaunch: false, memory: { ...none } })),
    ],
    subagents: {
      ...structuredClone(original.subagents),
      enabled: launchable.length > 0,
      agentIds: launchable.length ? launchable : [...original.subagents.agentIds],
      parallel: version.swarm.parallel,
      serial: version.swarm.serial,
    },
  };

  const tools = [...new Set(version.agent.tools)];
  if (swarm.subagents.enabled && !tools.includes(TOOLS.subagent)) tools.push(TOOLS.subagent);
  const agent = { ...structuredClone(trained), toolDescription: version.agent.toolDescription, prompts: [{ text: version.prompt }], tools };
  const helpers = slugs.map((slug) => {
    const own = version.helpers[slug];
    return { id: helperIds.get(slug), name: own.agent.name, description: "", toolDescription: own.agent.toolDescription, models: structuredClone(trained.models), prompts: [{ text: own.prompt }], tools: [...new Set(own.agent.tools)] };
  });

  const agentOptions = structuredClone(harness.agentOptions ?? {});
  agentOptions[agentId] = mergeOptions(agentOptions[agentId], version.options.agent);
  for (const lever of FEATURE_LEVERS) {
    const feature = lever.feature.id;
    agentOptions[agentId][feature] = { ...agentOptions[agentId][feature], [lever.option]: lever.toRules(version[lever.key]) };
  }
  for (const slug of slugs) {
    if (Object.keys(version.helpers[slug].agent.options).length) agentOptions[helperIds.get(slug)] = structuredClone(version.helpers[slug].agent.options);
  }
  const models = { [agentId]: { effort: version.agent.effort, sampling: { ...version.agent.sampling } } };
  for (const slug of slugs) models[helperIds.get(slug)] = { effort: version.helpers[slug].agent.effort, sampling: { ...version.helpers[slug].agent.sampling } };

  return {
    harness: { ...structuredClone(harness), options: mergeOptions(harness.options, version.options.place), agentOptions },
    swarms: swarms.map((item) => (item.id === swarmId ? swarm : structuredClone(item))),
    agents: [...agents.map((item) => (item.id === agentId ? agent : structuredClone(item))), ...helpers],
    models,
    helpers: Object.fromEntries(helperIds),
  };
}

/**
 * The last guard on an applied version: the copies checked with the validators the server uses for saving, each
 * problem a sentence naming the version's file. The agent and option checks are passed in, since they live with the
 * server: `agentFields(value)` answers an agent's fields or null (the server's `toAgentFields`), and
 * `optionProblems({ options, agentOptions })` answers the engine's `{ path, message }` for each value it refuses.
 * @param {{ harness: object, swarms: object[], agents: object[], helpers: Record<string, string> }} applied  what
 *   `applyVersion` returned
 * @param {string} agentId  the trained agent
 * @param {{ agentFields: (value: object) => object | null, optionProblems: (fields: { options: object, agentOptions: object }) => { path: string, message: string }[] }} checks
 * @returns {string[]}
 */
export function checkApplied(applied, agentId, { agentFields, optionProblems }) {
  const problems = [];
  const helperFiles = new Map(Object.entries(applied.helpers).map(([slug, id]) => [id, `helpers/${slug}/agent.json`]));
  const swarm = applied.swarms.find((item) => applied.harness.swarmIds.includes(item.id) && item.agents.some((member) => member.agentId === agentId));
  for (const id of [agentId, ...helperFiles.keys()]) {
    if (!agentFields(applied.agents.find((item) => item.id === id))) problems.push(`version/${helperFiles.get(id) ?? "agent.json"} does not make a valid agent.`);
  }
  if (!normalizeSwarm(swarm)) problems.push("version/swarm.json does not make a valid swarm.");
  if (!normalizeHarness(applied.harness)) problems.push("version/options.json does not make a valid harness.");
  for (const problem of optionProblems({ options: applied.harness.options, agentOptions: applied.harness.agentOptions })) {
    // The engine names an agent's value `agentOptions["<agent id>"]...` (engine/definition/check.mjs, `at`).
    const match = /^agentOptions(?:\["([^"]+)"\]|\.([^.[]+))/.exec(problem.path);
    const owner = match?.[1] ?? match?.[2];
    problems.push(`version/${helperFiles.get(owner) ?? "options.json"}: ${problem.message}`);
  }
  // A permission rule that names an alias by its own name stops the node from opening, for any agent of the place:
  // the version's place rules reach every agent without rules of its own, and its aliases are the trained agent's.
  const { options, agentOptions } = applied.harness;
  const slugs = new Map(Object.entries(applied.helpers).map(([slug, id]) => [id, slug]));
  for (const member of swarm.agents) {
    const own = agentOptions?.[member.agentId];
    const helper = helperFiles.get(member.agentId);
    const who = member.agentId === agentId ? "the trained agent" : helper ? `the helper ${slugs.get(member.agentId)}` : (applied.agents.find((item) => item.id === member.agentId)?.name ?? member.agentId);
    const aliasRules = valueOf(own, options, "tool-aliases", "aliases");
    if (!ruleList(aliasRules).length) continue;
    const rulesFile = helper && own?.["permission-rules"]?.permissionRules !== undefined ? helper : "options.json";
    problems.push(...aliasChecks({ aliasRules, aliasFile: member.agentId === agentId ? "tool-aliases.json" : helper ?? "options.json", rules: valueOf(own, options, "permission-rules", "permissionRules"), rulesFile, who }));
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
