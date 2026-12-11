import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import mcp from "./family.mjs";

const DEFINITION = { mcpServers: [{ name: "store", transport: "http", url: "http://x", enabled: true }, { name: "local", transport: "stdio", command: "node", args: [], enabled: true }] };

test("the mcp family is a sound declaration", () => {
  assert.deepEqual(problemsOfFamily(mcp), []);
});

test("an agent given a server that starts has the tools it lists on its surface", () => {
  const agent = { name: "Lead", mcpServers: ["store"] };
  assert.deepEqual(mcp.compile({ definition: DEFINITION, agent, tools: ["read_mcp_resource", "mcp_tool_search"], options: { mcp: { mcpStdio: true } } }), {
    surface: { read_mcp_resource: { from: "read_mcp_resource" }, mcp_tool_search: { from: "mcp_tool_search" } },
  });
});

test("an agent given no server that starts gets a note for each tool instead", () => {
  const notes = mcp.compile({ definition: DEFINITION, agent: { name: "Lead", mcpServers: ["local"] }, tools: ["list_mcp_resources"], options: { mcp: { mcpStdio: false } } }).notes;
  assert.deepEqual(notes, ["The tool list_mcp_resources is not offered to Lead: it is given no MCP server that this harness starts."]);
  assert.equal(mcp.compile({ definition: {}, agent: { name: "Lead" }, tools: ["mcp_tool_search"], options: {} }).notes.length, 1);
});
