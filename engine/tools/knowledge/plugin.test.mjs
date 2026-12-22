import assert from "node:assert/strict";
import { test } from "node:test";
import archive, { SEARCH_ROW } from "../../features/conversation-archive/feature.mjs";
import { apply } from "./plugin.mjs";
import { searchDescription, searchParameters } from "./texts.mjs";

/** What the plugin registers under a configuration: each tool's name, and the options it was registered with. */
async function registered(config, archive) {
  const out = [];
  await apply({ littlewhaleKnowledge: {}, get: () => archive, tools: { register: (tool, options) => out.push({ name: tool.name, options }) } }, config);
  return out;
}

test("a search of files is offered with no condition; one of the conversation alone once the agent was compacted", async () => {
  for (const scopes of [undefined, ["files"]]) {
    const [{ name, options }] = await registered({ tools: ["knowledge_search"], scopes });
    assert.equal(name, "knowledge_search");
    assert.equal(options?.when, undefined);
  }
  const only = { tools: ["knowledge_search"], scopes: ["conversation"] };
  const [{ options }] = await registered(only, { compacted: (agent) => agent === "compacted" });
  assert.equal(options.when({ agent: "whole" }), false);
  assert.equal(options.when({ agent: "compacted" }), true);
  const [without] = await registered(only);
  assert.equal(without.options.when({ agent: "compacted" }), false, "no archive, nothing to search");
});

test("an agent with a searchable archive is given the search of its conversation when it does not list the tool", () => {
  const rows = (tools, conversationArchive) => {
    const own = { conversationArchive };
    return archive.compile({ definition: { agents: [] }, options: own, optionsFor: () => own, paths: { environment: "/e", node: "/n" } }).preset({ tools });
  };
  assert.deepEqual(rows(["read"], "searchable").map((row) => [row.id, row.config]), [[SEARCH_ROW, { tools: ["knowledge_search"], scopes: ["conversation"] }]]);
  assert.deepEqual(rows(["knowledge_search"], "searchable"), []);
  assert.deepEqual(rows(["read"], "off"), []);
});

test("a search of the conversation alone says nothing of files, nor that there may be nothing to find", () => {
  const said = `${searchDescription(["conversation"])} ${JSON.stringify(searchParameters(["conversation"]))}`;
  assert.doesNotMatch(said, /files|folder/);
  assert.doesNotMatch(said, /[Uu]ntil|none to find/);
  assert.deepEqual(Object.keys(searchParameters(["conversation"])), ["query", "scope", "top_k"]);
  assert.match(searchParameters().scope.description, /"files" \(the default\)/);
});
