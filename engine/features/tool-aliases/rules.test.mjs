import assert from "node:assert/strict";
import { test } from "node:test";
import { aliasesOf, aliasProblems, hiddenOf, mapArguments, withoutTools } from "./rules.mjs";

/** An alias rule as the option holds it, with the given fields over a valid one. */
const rule = (own = {}) => ({
  name: "open_page",
  description: "Open a page of the book.",
  parameters: JSON.stringify({ type: "object", properties: { title: { type: "string" }, line: { type: "integer" } }, required: ["title"] }),
  calls: "read",
  arguments: JSON.stringify({ file_path: "pages/{title}.md", offset: "{line}" }),
  replaces: false,
  ...own,
});

const AGENT = { name: "lead", tools: ["read", "write"] };

test("a valid rule becomes an alias with its parameters and templates parsed", () => {
  assert.deepEqual(aliasesOf([rule()], { agent: AGENT, toolIds: ["read", "write"] }), [
    {
      name: "open_page",
      description: "Open a page of the book.",
      parameters: { type: "object", properties: { title: { type: "string" }, line: { type: "integer" } }, required: ["title"] },
      calls: "read",
      arguments: { file_path: "pages/{title}.md", offset: "{line}" },
      replaces: false,
    },
  ]);
});

test("a rule whose parameters text is not JSON is refused, the alias and the agent named", () => {
  assert.throws(() => aliasesOf([rule({ parameters: "{type: object" })], { agent: AGENT, toolIds: [] }), /^Error: The tool alias "open_page" of lead: its parameters are not JSON \(.+\)\. Write them as a JSON Schema whose type is "object"\.$/);
});

test("a rule whose arguments text is not JSON is refused", () => {
  assert.throws(() => aliasesOf([rule({ arguments: "file_path: {title}" })], { agent: AGENT, toolIds: [] }), /its arguments are not JSON/);
});

test("parameters that are not an object schema are refused", () => {
  for (const parameters of ['{"type":"string"}', "[]", '{"type":"object","properties":[]}']) {
    assert.deepEqual(aliasProblems([rule({ parameters })], { agent: AGENT, toolIds: [] }), [`The tool alias "open_page" of lead: its parameters are not a JSON Schema whose type is "object". Write them as one, with each parameter under "properties".`]);
  }
});

test("arguments that are not a JSON object are refused", () => {
  assert.match(aliasProblems([rule({ arguments: '["{title}"]' })], { agent: AGENT, toolIds: [] })[0], /its arguments are not a JSON object/);
});

test("a template naming a parameter the alias does not declare is refused", () => {
  assert.deepEqual(aliasProblems([rule({ arguments: '{"file_path":"{page}"}' })], { agent: AGENT, toolIds: [] }), [`The tool alias "open_page" of lead: the argument file_path names {page}, which its parameters do not declare. Declare page under "properties", or take it out of the template.`]);
});

test("a name that is not a tool name, or that a tool of the engine has, is refused", () => {
  assert.match(aliasProblems([rule({ name: "open page" })], { agent: AGENT, toolIds: [] })[0], /is not a tool name/);
  assert.match(aliasProblems([rule({ name: "write" })], { agent: AGENT, toolIds: ["read", "write"] })[0], /an engine tool is named write/);
  assert.match(aliasProblems([rule({ name: "run_code" })], { agent: AGENT, toolIds: [] })[0], /an engine tool is named run_code/);
  assert.match(aliasProblems([rule({ name: "mcp__x__y" })], { agent: AGENT, toolIds: [] })[0], /an engine tool is named mcp__x__y/);
});

test("two aliases of one name are refused", () => {
  assert.match(aliasProblems([rule(), rule()], { agent: AGENT, toolIds: [] })[0], /is declared twice/);
});

test("an alias that calls itself or another alias is refused", () => {
  assert.match(aliasProblems([rule({ calls: "open_page" })], { agent: AGENT, toolIds: [] })[0], /calls a tool alias/);
  assert.match(aliasProblems([rule(), rule({ name: "page", calls: "open_page" })], { agent: AGENT, toolIds: [] })[0], /calls a tool alias/);
});

test("a whole-value template keeps the argument's type; a template in a text puts the value in it", () => {
  assert.deepEqual(mapArguments({ file_path: "pages/{title}.md", offset: "{line}", limit: 40 }, { title: "intro", line: 12 }), { file_path: "pages/intro.md", offset: 12, limit: 40 });
  assert.deepEqual(mapArguments({ data: "{options}", note: "with {options}" }, { options: { deep: true } }), { data: { deep: true }, note: 'with {"deep":true}' });
});

test("a target argument whose template names an argument the call left out is left out", () => {
  assert.deepEqual(mapArguments({ file_path: "pages/{title}.md", offset: "{line}" }, { title: "intro" }), { file_path: "pages/intro.md" });
  assert.deepEqual(mapArguments({ file_path: "pages/{title}.md" }, {}), {});
});

test("the tools an agent's aliases replace are hidden; others are not", () => {
  const aliases = aliasesOf([rule({ replaces: true }), rule({ name: "save", calls: "write", arguments: "{}", replaces: false })], { agent: AGENT, toolIds: ["read", "write"] });
  assert.deepEqual(hiddenOf(aliases), ["read"]);
});

test("a request leaves out the hidden tools, in OpenAI's and Anthropic's shapes", () => {
  const openai = { tools: [{ type: "function", function: { name: "read" } }, { type: "function", function: { name: "open_page" } }] };
  assert.deepEqual(withoutTools(openai, ["read"]).tools.map((tool) => tool.function.name), ["open_page"]);
  const anthropic = { tools: [{ name: "read", input_schema: {} }, { name: "open_page", input_schema: {} }] };
  assert.deepEqual(withoutTools(anthropic, ["read"]).tools.map((tool) => tool.name), ["open_page"]);
  assert.deepEqual(withoutTools({ messages: [] }, ["read"]), { messages: [] });
});
