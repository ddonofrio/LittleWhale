import assert from "node:assert/strict";
import { test } from "node:test";
import archive, { SEARCH_ROW } from "../../features/conversation-archive/feature.mjs";
import { apply } from "./plugin.mjs";
import { searchDescription, searchParameters } from "./texts.mjs";

/** What the plugin registers under a configuration: each tool's name, and the options it was registered with. */
async function registered(config) {
  const out = [];
  await apply({ littlewhaleKnowledge: {}, get: () => undefined, tools: { register: (tool, options) => out.push({ name: tool.name, options }) } }, config);
  return out;
}

test("knowledge_search is offered with no condition, whatever it searches", async () => {
  for (const scopes of [undefined, ["conversation"], ["files"]]) {
    const [{ name, options }] = await registered({ tools: ["knowledge_search"], scopes });
    assert.equal(name, "knowledge_search");
    assert.equal(options?.when, undefined, "a condition would change the offered tools in the middle of a turn");
  }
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

test("a search of the conversation alone says nothing of files, and that there may be nothing to find yet", () => {
  const said = `${searchDescription(["conversation"])} ${JSON.stringify(searchParameters(["conversation"]))}`;
  assert.doesNotMatch(said, /files|folder/);
  assert.match(said, /Until that happens there are none to find\./);
  assert.deepEqual(Object.keys(searchParameters(["conversation"])), ["query", "scope", "top_k"]);
  assert.match(searchParameters().scope.description, /"files" \(the default\)/);
});
