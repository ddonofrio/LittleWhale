import assert from "node:assert/strict";
import { test } from "node:test";
import { applyToolTexts, rulesTable, withoutParameter } from "./rules.mjs";

const READ_SCHEMA = () => ({
  type: "object",
  properties: {
    file_path: { type: "string", description: "The library's path text." },
    limit: { type: "integer", description: "The library's limit text." },
    edits: { type: "array", items: { type: "object", properties: { old_string: { type: "string", description: "The library's old text." } } } },
  },
});

const openai = () => ({ model: "m", tools: [
  { type: "function", function: { name: "read", description: "The library's read text.", parameters: READ_SCHEMA() } },
  { type: "function", function: { name: "write", description: "The library's write text.", parameters: { type: "object", properties: {} } } },
] });

const anthropic = () => ({ model: "m", tools: [
  { name: "read", description: "The library's read text.", input_schema: READ_SCHEMA() },
  { name: "write", description: "The library's write text.", input_schema: { type: "object", properties: {} } },
] });

test("a tool's rule replaces its description in the OpenAI shape, and leaves the other tools as they were", () => {
  const body = openai();
  const out = applyToolTexts(body, [{ tool: "read", parameter: "", text: "Trained read text." }]);
  assert.equal(out.tools[0].function.description, "Trained read text.");
  assert.deepEqual(out.tools[0].function.parameters, READ_SCHEMA());
  assert.deepEqual(out.tools[1], openai().tools[1]);
  assert.equal(body.tools[0].function.description, "The library's read text.", "the body given is not changed");
});

test("a tool's rule replaces its description in the Anthropic shape", () => {
  const out = applyToolTexts(anthropic(), [{ tool: "read", parameter: "", text: "Trained read text." }]);
  assert.equal(out.tools[0].description, "Trained read text.");
  assert.deepEqual(out.tools[0].input_schema, READ_SCHEMA());
  assert.deepEqual(out.tools[1], anthropic().tools[1]);
});

test("a parameter's rule changes that parameter's text only, in both shapes", () => {
  const rules = [{ tool: "read", parameter: "limit", text: "Trained limit text." }];
  const fromOpenai = applyToolTexts(openai(), rules).tools[0].function;
  const fromAnthropic = applyToolTexts(anthropic(), rules).tools[0];
  for (const [declaration, schema] of [[fromOpenai, fromOpenai.parameters], [fromAnthropic, fromAnthropic.input_schema]]) {
    assert.equal(declaration.description, "The library's read text.");
    assert.equal(schema.properties.limit.description, "Trained limit text.");
    assert.deepEqual({ ...schema, properties: { ...schema.properties, limit: READ_SCHEMA().properties.limit } }, READ_SCHEMA());
  }
});

test("a parameter inside another is named with dots, through an array's items", () => {
  const out = applyToolTexts(openai(), [{ tool: "read", parameter: "edits.old_string", text: "Trained old text." }]);
  assert.equal(out.tools[0].function.parameters.properties.edits.items.properties.old_string.description, "Trained old text.");
});

test("a rule for a tool or a parameter the request does not offer changes nothing", () => {
  const rules = [{ tool: "browse", parameter: "", text: "x" }, { tool: "read", parameter: "missing", text: "y" }, { tool: "read", parameter: "file_path.deeper", text: "z" }];
  assert.deepEqual(applyToolTexts(openai(), rules), openai());
});

test("of two rules for the same text, the later wins", () => {
  const out = applyToolTexts(anthropic(), [{ tool: "write", parameter: "", text: "First." }, { tool: "write", parameter: "", text: "Second." }]);
  assert.equal(out.tools[1].description, "Second.");
});

test("the Responses and Gemini shapes are rewritten too", () => {
  const rules = [{ tool: "read", parameter: "limit", text: "Trained limit." }, { tool: "read", parameter: "", text: "Trained read." }];
  const responses = applyToolTexts({ tools: [{ type: "function", name: "read", description: "d", parameters: READ_SCHEMA() }] }, rules);
  assert.equal(responses.tools[0].description, "Trained read.");
  assert.equal(responses.tools[0].parameters.properties.limit.description, "Trained limit.");
  const gemini = applyToolTexts({ tools: [{ functionDeclarations: [{ name: "read", description: "d", parametersJsonSchema: READ_SCHEMA() }] }] }, rules);
  assert.equal(gemini.tools[0].functionDeclarations[0].description, "Trained read.");
  assert.equal(gemini.tools[0].functionDeclarations[0].parametersJsonSchema.properties.limit.description, "Trained limit.");
});

test("a body without tools is returned as it is", () => {
  const body = { model: "m", messages: [] };
  assert.equal(applyToolTexts(body, [{ tool: "read", parameter: "", text: "x" }]), body);
});

test("the rules table holds only the agents that have rules, by preset", () => {
  const definition = { agents: [{ id: "lead" }, { id: "critic" }] };
  const own = { lead: [{ tool: "read", parameter: "", text: "x" }], critic: [] };
  assert.deepEqual(rulesTable({ definition, optionsFor: (agent) => ({ toolTexts: own[agent.id] }) }), { "lw-lead": own.lead });
});

test("a tool is offered without one of its parameters, in either shape, and the others stay as they were", () => {
  for (const [make, schemaOf] of [[openai, (tool) => tool.function.parameters], [anthropic, (tool) => tool.input_schema]]) {
    const body = make();
    const out = withoutParameter(body, "read", "limit");
    assert.deepEqual(Object.keys(schemaOf(out.tools[0]).properties), ["file_path", "edits"]);
    assert.deepEqual(out.tools[1], make().tools[1]);
    assert.deepEqual(body, make(), "the body given is not changed");
  }
  assert.deepEqual(withoutParameter({ model: "m" }, "read", "limit"), { model: "m" });
});
