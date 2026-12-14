// The option kinds: which values each accepts, and what is wrong with a feature's or a tool family's declaration.
import assert from "node:assert/strict";
import { test } from "node:test";
import { features } from "../features/index.mjs";
import { families } from "../tools/index.mjs";
import { OPTION_KINDS, allowedText, problemsOfFamily, problemsOfFeature, validValue } from "./options.mjs";

const presets = (value) => ({ littlewhale: value, deepseek: value, kilo: value, unsloth: value });
const compile = () => ({});

const toggle = { id: "on", kind: "toggle", presets: presets(true) };
const select = { id: "mode", kind: "select", choices: [{ id: "a" }, { id: "b" }], presets: presets("a") };
const number = { id: "limit", kind: "number", min: 1, max: 10, presets: presets(5) };
const unlimited = { ...number, unlimited: true, presets: presets(null) };
const slider = { id: "share", kind: "slider", min: 10, max: 90, presets: presets(50) };
const text = { id: "note", kind: "text", maxLength: 5, presets: presets("") };
const list = { id: "names", kind: "list", maxItems: 2, maxLength: 3, presets: presets([]) };
const rules = {
  id: "rules",
  kind: "rules",
  maxItems: 2,
  fields: [{ id: "tool", kind: "text" }, { id: "action", kind: "select", choices: [{ id: "allow" }, { id: "deny" }] }],
  presets: presets([]),
};

const feature = (extra = {}) => ({
  id: "sample",
  title: "Sample",
  summary: "A feature for tests.",
  options: [toggle, select, number, unlimited && { ...unlimited, id: "cap" }, slider, text, list, rules],
  behaviors: [{ id: "does-it", text: "It does it.", on: "scripted" }],
  compile,
  ...extra,
});

const family = (extra = {}) => ({
  id: "files",
  title: "Files",
  tools: [{ id: "read", classes: [{ id: "valid", on: "scripted" }, { id: "live", on: "live" }] }],
  compile,
  ...extra,
});

test("the option kinds are the seven the definition knows", () => {
  assert.deepEqual(OPTION_KINDS, ["toggle", "select", "number", "slider", "text", "list", "rules"]);
});

test("a toggle accepts only true and false", () => {
  assert.equal(validValue(toggle, true), true);
  assert.equal(validValue(toggle, false), true);
  assert.equal(validValue(toggle, 1), false);
  assert.equal(validValue(toggle, null), false);
});

test("a select accepts only the ids of its choices", () => {
  assert.equal(validValue(select, "b"), true);
  assert.equal(validValue(select, "c"), false);
  assert.equal(validValue(select, undefined), false);
});

test("a number accepts integers in its range and null only when it may be unlimited", () => {
  assert.equal(validValue(number, 1), true);
  assert.equal(validValue(number, 10), true);
  assert.equal(validValue(number, 0), false);
  assert.equal(validValue(number, 11), false);
  assert.equal(validValue(number, 2.5), false);
  assert.equal(validValue(number, "3"), false);
  assert.equal(validValue(number, null), false);
  assert.equal(validValue(unlimited, null), true);
});

test("a slider accepts integer percents in its range", () => {
  assert.equal(validValue(slider, 10), true);
  assert.equal(validValue(slider, 90), true);
  assert.equal(validValue(slider, 9), false);
  assert.equal(validValue(slider, 50.5), false);
  assert.equal(validValue(slider, null), false);
});

test("a text accepts strings up to its maximum length", () => {
  assert.equal(validValue(text, ""), true);
  assert.equal(validValue(text, "12345"), true);
  assert.equal(validValue(text, "123456"), false);
  assert.equal(validValue(text, 5), false);
  assert.equal(validValue({ id: "t", kind: "text" }, "x".repeat(10000)), true);
});

test("a list accepts arrays of strings within its item count and item length", () => {
  assert.equal(validValue(list, []), true);
  assert.equal(validValue(list, ["a", "abc"]), true);
  assert.equal(validValue(list, ["a", "b", "c"]), false);
  assert.equal(validValue(list, ["abcd"]), false);
  assert.equal(validValue(list, [1]), false);
  assert.equal(validValue(list, "a"), false);
});

test("a rules value is an array of objects that have every declared field, each valid", () => {
  assert.equal(validValue(rules, []), true);
  assert.equal(validValue(rules, [{ tool: "bash", action: "deny" }]), true);
  assert.equal(validValue(rules, [{ tool: "bash" }]), false);
  assert.equal(validValue(rules, [{ tool: "bash", action: "maybe" }]), false);
  assert.equal(validValue(rules, [{ tool: "bash", action: "deny", extra: 1 }]), false);
  assert.equal(validValue(rules, [{ tool: "a", action: "deny" }, { tool: "b", action: "deny" }, { tool: "c", action: "deny" }]), false);
  assert.equal(validValue(rules, [null]), false);
});

test("an option of an unknown kind accepts nothing", () => {
  assert.equal(validValue({ id: "x", kind: "color" }, "red"), false);
});

test("the allowed values are described in words", () => {
  assert.equal(allowedText(toggle), "true or false");
  assert.equal(allowedText(select), 'one of "a", "b"');
  assert.equal(allowedText(number), "an integer from 1 to 10");
  assert.equal(allowedText(unlimited), "an integer from 1 to 10, or null for no limit");
  assert.equal(allowedText(slider), "an integer percent from 10 to 90");
  assert.equal(allowedText(text), "a string of at most 5 characters");
  assert.equal(allowedText(list), "an array of at most 2 strings, each of at most 3 characters");
  assert.equal(allowedText(rules), 'an array of at most 2 objects, each with the fields "tool", "action"');
});

test("a well-formed feature has no problems", () => {
  assert.deepEqual(problemsOfFeature(feature()), []);
});

test("a feature that is not an object is one problem", () => {
  assert.deepEqual(problemsOfFeature(null), [{ path: "", message: "A feature must be an object with an id, a title, options, and compile." }]);
});

test("a feature with a malformed id, no title, and no compile reports each", () => {
  const problems = problemsOfFeature(feature({ id: "bad.id", title: "", compile: undefined }));
  assert.deepEqual(problems.map((problem) => problem.path), ["id", "title", "compile"]);
  assert.match(problems[0].message, /letter.*letters, digits, hyphens, or underscores/);
});

test("a feature's declareTools, when it has one, is a function", () => {
  assert.deepEqual(problemsOfFeature(feature({ declareTools: () => ({}) })), []);
  assert.deepEqual(problemsOfFeature(feature({ declareTools: {} })), [
    { path: "declareTools", message: 'Feature "sample" gives declareTools that is not a function. Make it declareTools(input), which returns what each tool it registers for an agent declares.' },
  ]);
});

test("duplicate and malformed option ids are problems", () => {
  const problems = problemsOfFeature(feature({ options: [toggle, { ...toggle }, { ...toggle, id: "has:colon" }] }));
  assert.deepEqual(problems, [
    { path: "options[1].id", message: 'Option id "on" is used twice in feature "sample". Give each option its own id.' },
    { path: "options[2].id", message: 'Option id "has:colon" must start with a letter and hold only letters, digits, hyphens, or underscores.' },
  ]);
});

test("an option of an unknown kind is a problem", () => {
  const problems = problemsOfFeature(feature({ options: [{ id: "x", kind: "color", presets: presets("red") }] }));
  assert.deepEqual(problems, [{ path: "options[0].kind", message: 'Option "x" has kind "color". Use one of toggle, select, number, slider, text, list, rules.' }]);
});

test("a range that makes no sense is a problem", () => {
  const problems = problemsOfFeature(feature({ options: [{ ...number, min: 10, max: 1, presets: presets(5) }, { ...slider, min: 0, max: 120 }, { ...number, id: "f", min: 0.5 }] }));
  assert.deepEqual(problems.map((problem) => problem.path), ["options[0].max", "options[1].max", "options[2].min"]);
  assert.match(problems[0].message, /min 10 is above its max 1/);
  assert.match(problems[1].message, /percent from 0 to 100/);
  assert.match(problems[2].message, /The min of option "f" must be an integer/);
});

test("a select without choices, or with repeated choices, is a problem", () => {
  const problems = problemsOfFeature(feature({ options: [{ ...select, choices: [] }, { ...select, id: "twice", choices: [{ id: "a" }, { id: "a" }] }] }));
  assert.deepEqual(problems.map((problem) => problem.path), ["options[0].choices", "options[1].choices[1].id"]);
});

test("a preset value missing or invalid for any of the four presets is a problem", () => {
  const problems = problemsOfFeature(feature({ options: [{ ...number, presets: { littlewhale: 5, deepseek: 0, unsloth: 5 } }] }));
  assert.deepEqual(problems, [
    { path: "options[0].presets.deepseek", message: 'The deepseek value of option "limit" must be an integer from 1 to 10; it is 0.' },
    { path: "options[0].presets.kilo", message: 'Option "limit" has no value for the kilo preset. Give it one: an integer from 1 to 10.' },
  ]);
});

test("perAgent must be a boolean and from may only hold strings for the three source projects", () => {
  const problems = problemsOfFeature(feature({ options: [{ ...toggle, perAgent: "yes", from: { deepseek: 1, other: "x" } }] }));
  assert.deepEqual(problems.map((problem) => problem.path), ["options[0].perAgent", "options[0].from.deepseek", "options[0].from.other"]);
});

test("a text, list, or rules limit must be a positive integer", () => {
  const problems = problemsOfFeature(feature({ options: [{ ...text, maxLength: 0 }, { ...list, maxItems: -1 }] }));
  assert.deepEqual(problems.map((problem) => problem.path), ["options[0].maxLength", "options[1].maxItems"]);
});

test("rules fields are checked as options of their kind", () => {
  const problems = problemsOfFeature(feature({
    options: [{ ...rules, fields: [{ id: "tool", kind: "text" }, { id: "tool", kind: "select", choices: [] }, { id: "inner", kind: "rules" }] }],
  }));
  assert.deepEqual(problems.map((problem) => problem.path), ["options[0].fields[1].id", "options[0].fields[1].choices", "options[0].fields[2].kind"]);
});

test("a rules option without fields is a problem", () => {
  const problems = problemsOfFeature(feature({ options: [{ ...rules, fields: [] }] }));
  assert.deepEqual(problems.map((problem) => problem.path), ["options[0].fields"]);
});

test("a behavior without text, with an unknown on, or a repeated id is a problem", () => {
  const problems = problemsOfFeature(feature({
    behaviors: [
      { id: "a", text: "", on: "scripted" },
      { id: "b", text: "B.", on: "sometimes" },
      { id: "b", text: "B again.", on: "live" },
      { id: "c", text: "C.", on: "manual" },
    ],
  }));
  assert.deepEqual(problems.map((problem) => problem.path), ["behaviors[0].text", "behaviors[1].on", "behaviors[2].id"]);
  assert.equal(problems[1].message, 'Behavior "b" is tested "sometimes". Use one of scripted, live, manual.');
});

test("a well-formed tool family has no problems", () => {
  assert.deepEqual(problemsOfFamily(family()), []);
});

test("a tool id may join parts with dots, and a malformed part is a problem", () => {
  const classes = [{ id: "valid", on: "scripted" }];
  assert.deepEqual(problemsOfFamily(family({ tools: [{ id: "unsloth_level_tools.LevelSaveTools", classes }] })), []);
  const problems = problemsOfFamily(family({ tools: [{ id: "a..b", classes }, { id: "a.1b", classes }, { id: ".a", classes }] }));
  assert.deepEqual(problems.map((problem) => problem.path), ["tools[0].id", "tools[1].id", "tools[2].id"]);
  assert.equal(problems[0].message, 'Tool id "a..b" must start with a letter and hold only letters, digits, hyphens, or underscores, in parts joined by dots.');
});

test("a tool without classes is a problem", () => {
  const problems = problemsOfFamily(family({ tools: [{ id: "read", classes: [] }] }));
  assert.deepEqual(problems, [{ path: "tools[0].classes", message: 'Tool "read" declares no classes. List the classes it is tested in, such as { id: "valid", on: "scripted" }.' }]);
});

test("repeated tools, repeated classes, and classes with an unknown on are problems", () => {
  const problems = problemsOfFamily(family({
    tools: [
      { id: "read", classes: [{ id: "valid", on: "scripted" }, { id: "valid", on: "live" }, { id: "x y", on: "never" }] },
      { id: "read", classes: [{ id: "valid", on: "scripted" }] },
    ],
  }));
  assert.deepEqual(problems.map((problem) => problem.path), ["tools[0].classes[1].id", "tools[0].classes[2].id", "tools[0].classes[2].on", "tools[1].id"]);
});

test("a family with a malformed id, no title, no tools, and no compile reports each", () => {
  const problems = problemsOfFamily({ id: "", tools: "read" });
  assert.deepEqual(problems.map((problem) => problem.path), ["id", "title", "tools", "compile"]);
});

test("the registered features and tool families have no problems", () => {
  for (const item of features) assert.deepEqual(problemsOfFeature(item), [], `feature ${item.id}`);
  for (const item of families) assert.deepEqual(problemsOfFamily(item), [], `family ${item.id}`);
});
