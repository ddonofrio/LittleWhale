// The option kinds a feature declares its options with, which values each kind accepts, and what is wrong with a
// feature's or a tool family's declaration. It does not check a definition's values against the features
// (check.mjs does) and does not know which features exist (features/index.mjs).

import { problemsOfArguments } from "./arguments.mjs";
import { PRESETS } from "./presets.mjs";

/** @typedef {import("./types.mjs").Option} Option */
/** @typedef {import("./types.mjs").Feature} Feature */
/** @typedef {import("./types.mjs").ToolFamily} ToolFamily */
/** @typedef {import("./types.mjs").Problem} Problem */

/** The kinds of option, in the order the documentation lists them. */
export const OPTION_KINDS = ["toggle", "select", "number", "slider", "text", "list", "rules"];

/** Where a class or a behavior is tested. */
export const TESTED_ON = ["scripted", "live", "manual"];

/**
 * The id of a feature, an option, a behavior, a tool family, a tool, a tool class, or a rules field. Class ids are
 * built as `<feature>.<option>:<class>`, `<feature>#<behavior>`, and `tool.<tool>:<class>`, so an id holds no dot,
 * colon, or hash.
 */
export const ID = /^[A-Za-z][A-Za-z0-9_-]*$/;

/**
 * The id of a tool: an `ID`, or several joined by dots, as the library names a toolset reached through another tool
 * (`unsloth_level_tools.LevelSaveTools`). Its class ids, `tool.<tool>:<class>`, still read unambiguously.
 */
export const TOOL_ID = /^[A-Za-z][A-Za-z0-9_-]*(?:\.[A-Za-z][A-Za-z0-9_-]*)*$/;

/** The id of a select's choice: it may start with a digit, since a choice may be a number such as "2". */
const CHOICE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** The kinds a field of a `rules` option may have: any kind but `rules` itself. */
const FIELD_KINDS = OPTION_KINDS.filter((kind) => kind !== "rules");

/** What each source project may name in an option's `from`. */
const SOURCES = ["deepseek", "kilo", "unsloth"];

const SHAPE_ID_TEXT = "must start with a letter and hold only letters, digits, hyphens, or underscores";

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isPositiveInteger = (value) => Number.isInteger(value) && value >= 1;
/** A value as a message quotes it. */
const shown = (value) => (value === undefined ? "missing" : JSON.stringify(value));
const quoted = (items) => items.map((item) => JSON.stringify(item)).join(", ");

/**
 * Whether a value fits an option (or a field of a `rules` option). An option of an unknown kind accepts nothing.
 * @param {Option | import("./types.mjs").RuleField} option
 * @param {unknown} value
 * @returns {boolean}
 */
export function validValue(option, value) {
  switch (option.kind) {
    case "toggle":
      return typeof value === "boolean";
    case "select":
      return Array.isArray(option.choices) && option.choices.some((choice) => choice?.id === value);
    case "number":
      if (value === null) return option.unlimited === true;
      return Number.isInteger(value) && value >= option.min && value <= option.max;
    case "slider":
      return Number.isInteger(value) && value >= option.min && value <= option.max;
    case "text":
      return typeof value === "string" && (option.maxLength === undefined || value.length <= option.maxLength);
    case "list":
      return (
        Array.isArray(value) &&
        (option.maxItems === undefined || value.length <= option.maxItems) &&
        value.every((item) => typeof item === "string" && (option.maxLength === undefined || item.length <= option.maxLength))
      );
    case "rules":
      return (
        Array.isArray(value) &&
        (option.maxItems === undefined || value.length <= option.maxItems) &&
        value.every((rule) => validRule(option.fields ?? [], rule))
      );
    default:
      return false;
  }
}

function validRule(fields, rule) {
  if (!isObject(rule)) return false;
  if (Object.keys(rule).some((key) => !fields.some((field) => field.id === key))) return false;
  return fields.every((field) => Object.hasOwn(rule, field.id) && validValue(field, rule[field.id]));
}

/**
 * The values an option accepts, in words, to finish a sentence such as "must be …".
 * @param {Option | import("./types.mjs").RuleField} option
 * @returns {string}
 */
export function allowedText(option) {
  switch (option.kind) {
    case "toggle":
      return "true or false";
    case "select":
      return `one of ${quoted((option.choices ?? []).map((choice) => choice.id))}`;
    case "number":
      return `an integer from ${option.min} to ${option.max}${option.unlimited ? ", or null for no limit" : ""}`;
    case "slider":
      return `an integer percent from ${option.min} to ${option.max}`;
    case "text":
      return option.maxLength === undefined ? "a string" : `a string of at most ${option.maxLength} characters`;
    case "list": {
      const items = option.maxItems === undefined ? "an array of strings" : `an array of at most ${option.maxItems} strings`;
      return option.maxLength === undefined ? items : `${items}, each of at most ${option.maxLength} characters`;
    }
    case "rules": {
      const items = option.maxItems === undefined ? "an array of objects" : `an array of at most ${option.maxItems} objects`;
      return `${items}, each with the fields ${quoted((option.fields ?? []).map((field) => field.id))}`;
    }
    default:
      return "nothing: its kind is unknown";
  }
}

/**
 * Everything wrong with a feature's declaration: its id and title, each option (id, kind, range, choices, fields,
 * limits, the value for each of the four presets, `perAgent`, `from`), each behavior, and `compile`.
 * @param {unknown} feature
 * @returns {Problem[]}
 */
export function problemsOfFeature(feature) {
  if (!isObject(feature)) return [{ path: "", message: "A feature must be an object with an id, a title, options, and compile." }];
  const problems = [];
  const report = (path, message) => problems.push({ path, message });
  if (typeof feature.id !== "string" || !ID.test(feature.id)) report("id", `Feature id ${shown(feature.id)} ${SHAPE_ID_TEXT}.`);
  if (typeof feature.title !== "string" || !feature.title.trim()) report("title", `Feature ${shown(feature.id)} has no title. Give it a short title for people.`);
  if (feature.summary !== undefined && typeof feature.summary !== "string") report("summary", `The summary of feature ${shown(feature.id)} must be a string.`);

  if (!Array.isArray(feature.options)) {
    report("options", `Feature ${shown(feature.id)} must list its options as an array; an empty array when it has none.`);
  } else {
    const seen = new Set();
    feature.options.forEach((option, index) => {
      const path = `options[${index}]`;
      if (isObject(option) && seen.has(option.id)) {
        report(`${path}.id`, `Option id ${shown(option.id)} is used twice in feature ${shown(feature.id)}. Give each option its own id.`);
        return;
      }
      if (isObject(option)) seen.add(option.id);
      problems.push(...problemsOfOption(option, path, "Option"));
    });
  }

  if (feature.behaviors !== undefined && !Array.isArray(feature.behaviors)) {
    report("behaviors", `Feature ${shown(feature.id)} must list its behaviors as an array.`);
  } else {
    const seen = new Set();
    (feature.behaviors ?? []).forEach((behavior, index) => {
      const path = `behaviors[${index}]`;
      if (!isObject(behavior)) return report(path, "A behavior must be an object: { id, text, on }.");
      if (typeof behavior.id !== "string" || !ID.test(behavior.id)) return report(`${path}.id`, `Behavior id ${shown(behavior.id)} ${SHAPE_ID_TEXT}.`);
      if (seen.has(behavior.id)) return report(`${path}.id`, `Behavior id ${shown(behavior.id)} is used twice in feature ${shown(feature.id)}. Give each behavior its own id.`);
      seen.add(behavior.id);
      if (typeof behavior.text !== "string" || !behavior.text.trim()) report(`${path}.text`, `Behavior ${shown(behavior.id)} has no text. Say what the harness does, as a sentence.`);
      if (!TESTED_ON.includes(behavior.on)) report(`${path}.on`, `Behavior ${shown(behavior.id)} is tested ${shown(behavior.on)}. Use one of ${TESTED_ON.join(", ")}.`);
    });
  }

  if (typeof feature.compile !== "function") report("compile", `Feature ${shown(feature.id)} has no compile function. Give it compile(input), which returns its rows.`);
  if (feature.declareTools !== undefined && typeof feature.declareTools !== "function") {
    report("declareTools", `Feature ${shown(feature.id)} gives declareTools that is not a function. Make it declareTools(input), which returns what each tool it registers for an agent declares.`);
  }
  return problems;
}

/**
 * Everything wrong with one option, or one field of a `rules` option (`noun` "Field"), which has no presets,
 * `perAgent`, or `from`.
 * @param {unknown} option
 * @param {string} path
 * @param {"Option" | "Field"} noun
 * @returns {Problem[]}
 */
function problemsOfOption(option, path, noun) {
  const problems = [];
  const report = (where, message) => problems.push({ path: where, message });
  if (!isObject(option)) return [{ path, message: `An ${noun.toLowerCase()} must be an object with an id and a kind.` }];
  if (typeof option.id !== "string" || !ID.test(option.id)) {
    report(`${path}.id`, `${noun} id ${shown(option.id)} ${SHAPE_ID_TEXT}.`);
    return problems;
  }
  const name = `${noun} ${shown(option.id)}`;
  const kinds = noun === "Field" ? FIELD_KINDS : OPTION_KINDS;
  if (!kinds.includes(option.kind)) {
    const message = noun === "Field" && option.kind === "rules"
      ? `${name} cannot be of kind "rules": a rule's fields hold plain values. Use one of ${kinds.join(", ")}.`
      : `${name} has kind ${shown(option.kind)}. Use one of ${kinds.join(", ")}.`;
    report(`${path}.kind`, message);
    return problems;
  }

  if (option.kind === "number" || option.kind === "slider") {
    for (const bound of ["min", "max"]) {
      if (!Number.isInteger(option[bound])) report(`${path}.${bound}`, `The ${bound} of ${name.toLowerCase()} must be an integer; it is ${shown(option[bound])}.`);
    }
    if (!problems.length && option.kind === "slider" && (option.min < 0 || option.max > 100)) {
      report(`${path}.${option.min < 0 ? "min" : "max"}`, `Slider ${shown(option.id)} must range within percent from 0 to 100; it ranges from ${option.min} to ${option.max}.`);
    }
    if (!problems.length && option.min >= option.max) {
      const relation = option.min === option.max ? `its min equals its max ${option.max}` : `its min ${option.min} is above its max ${option.max}`;
      report(`${path}.max`, `${name} cannot range from ${option.min} to ${option.max}: ${relation}. Make min less than max.`);
    }
    if (option.unlimited !== undefined && (option.kind === "slider" || typeof option.unlimited !== "boolean")) {
      report(`${path}.unlimited`, `${name}: unlimited must be true or false, and only a number may be unlimited.`);
    }
  }

  if (option.kind === "select") {
    if (!Array.isArray(option.choices) || !option.choices.length) {
      report(`${path}.choices`, `${name} is a select without choices. List its choices as [{ id, label }].`);
    } else {
      const seen = new Set();
      option.choices.forEach((choice, index) => {
        const where = `${path}.choices[${index}].id`;
        if (!isObject(choice) || typeof choice.id !== "string" || !CHOICE_ID.test(choice.id)) {
          report(where, `Choice id ${shown(choice?.id)} of ${name.toLowerCase()} must hold only letters, digits, hyphens, or underscores.`);
        } else if (seen.has(choice.id)) {
          report(where, `Choice ${shown(choice.id)} is listed twice in ${name.toLowerCase()}. List each choice once.`);
        } else {
          seen.add(choice.id);
        }
      });
    }
  }

  const limits = { text: ["maxLength"], list: ["maxItems", "maxLength"], rules: ["maxItems"] }[option.kind] ?? [];
  for (const limit of limits) {
    if (option[limit] !== undefined && !isPositiveInteger(option[limit])) {
      report(`${path}.${limit}`, `The ${limit} of ${name.toLowerCase()} must be an integer of 1 or more; it is ${shown(option[limit])}.`);
    }
  }

  if (option.kind === "rules") {
    if (!Array.isArray(option.fields) || !option.fields.length) {
      report(`${path}.fields`, `${name} is a rules option without fields. Declare each field of a rule as [{ id, kind }].`);
    } else {
      const seen = new Set();
      option.fields.forEach((field, index) => {
        const where = `${path}.fields[${index}]`;
        if (isObject(field) && seen.has(field.id)) {
          report(`${where}.id`, `Field id ${shown(field.id)} is used twice in ${name.toLowerCase()}. Give each field its own id.`);
        } else if (isObject(field)) {
          seen.add(field.id);
        }
        problems.push(...problemsOfOption(field, where, "Field"));
      });
    }
  }

  if (noun === "Field") return problems;
  const declarationIsSound = !problems.length;

  if (option.perAgent !== undefined && typeof option.perAgent !== "boolean") report(`${path}.perAgent`, `${name}: perAgent must be true or false.`);
  if (option.from !== undefined) {
    if (!isObject(option.from)) {
      report(`${path}.from`, `${name}: from must be an object naming what ${SOURCES.join(", ")} call the option.`);
    } else {
      for (const [source, text] of Object.entries(option.from)) {
        if (!SOURCES.includes(source)) report(`${path}.from.${source}`, `${name}: from names ${shown(source)}, which is not a source project. Use ${SOURCES.join(", ")}.`);
        else if (typeof text !== "string") report(`${path}.from.${source}`, `${name}: what ${source} calls it must be a string.`);
      }
    }
  }

  if (!isObject(option.presets)) {
    report(`${path}.presets`, `${name} has no presets. Give it presets: { ${PRESETS.map((preset) => preset.id).join(", ")} }.`);
  } else if (declarationIsSound) {
    for (const preset of PRESETS) {
      if (!Object.hasOwn(option.presets, preset.id)) {
        report(`${path}.presets.${preset.id}`, `${name} has no value for the ${preset.id} preset. Give it one: ${allowedText(option)}.`);
      } else if (!validValue(option, option.presets[preset.id])) {
        report(`${path}.presets.${preset.id}`, `The ${preset.id} value of ${name.toLowerCase()} must be ${allowedText(option)}; it is ${shown(option.presets[preset.id])}.`);
      }
    }
    for (const key of Object.keys(option.presets)) {
      if (!PRESETS.some((preset) => preset.id === key)) report(`${path}.presets.${key}`, `${name} has a value for ${shown(key)}, which is not a preset. Use ${PRESETS.map((preset) => preset.id).join(", ")}.`);
    }
  }
  return problems;
}

/**
 * Everything wrong with a tool family's declaration: its id and title, each tool (id, `needs`, classes), and
 * `compile`.
 * @param {unknown} family
 * @returns {Problem[]}
 */
export function problemsOfFamily(family) {
  if (!isObject(family)) return [{ path: "", message: "A tool family must be an object with an id, a title, tools, and compile." }];
  const problems = [];
  const report = (path, message) => problems.push({ path, message });
  if (typeof family.id !== "string" || !ID.test(family.id)) report("id", `Family id ${shown(family.id)} ${SHAPE_ID_TEXT}.`);
  if (typeof family.title !== "string" || !family.title.trim()) report("title", `Family ${shown(family.id)} has no title. Give it a short title for people.`);
  if (!Array.isArray(family.tools) || !family.tools.length) {
    report("tools", `Family ${shown(family.id)} must list its tools as a non-empty array of { id, needs, classes }.`);
  } else {
    const seen = new Set();
    family.tools.forEach((tool, index) => {
      const path = `tools[${index}]`;
      if (!isObject(tool)) return report(path, "A tool must be an object: { id, needs, classes }.");
      if (typeof tool.id !== "string" || !TOOL_ID.test(tool.id)) return report(`${path}.id`, `Tool id ${shown(tool.id)} ${SHAPE_ID_TEXT}, in parts joined by dots.`);
      if (seen.has(tool.id)) return report(`${path}.id`, `Tool ${shown(tool.id)} is listed twice in family ${shown(family.id)}. List each tool once.`);
      seen.add(tool.id);
      if (tool.needs !== undefined && !isObject(tool.needs)) report(`${path}.needs`, `What tool ${shown(tool.id)} needs must be an object: { binary, platform, provider, service, client, shows }.`);
      problems.push(...problemsOfArguments(tool, path));
      if (!Array.isArray(tool.classes) || !tool.classes.length) {
        report(`${path}.classes`, `Tool ${shown(tool.id)} declares no classes. List the classes it is tested in, such as { id: "valid", on: "scripted" }.`);
        return;
      }
      const classes = new Set();
      tool.classes.forEach((item, at) => {
        const where = `${path}.classes[${at}]`;
        if (!isObject(item)) return report(where, `A class of tool ${shown(tool.id)} must be an object: { id, on }.`);
        if (typeof item.id !== "string" || !ID.test(item.id)) report(`${where}.id`, `Class id ${shown(item.id)} of tool ${shown(tool.id)} ${SHAPE_ID_TEXT}.`);
        else if (classes.has(item.id)) report(`${where}.id`, `Class ${shown(item.id)} is listed twice for tool ${shown(tool.id)}. List each class once.`);
        else classes.add(item.id);
        if (!TESTED_ON.includes(item.on)) report(`${where}.on`, `Class ${shown(item.id)} of tool ${shown(tool.id)} is tested ${shown(item.on)}. Use one of ${TESTED_ON.join(", ")}.`);
      });
    });
  }
  if (typeof family.compile !== "function") report("compile", `Family ${shown(family.id)} has no compile function. Give it compile(input), which returns its rows.`);
  return problems;
}
