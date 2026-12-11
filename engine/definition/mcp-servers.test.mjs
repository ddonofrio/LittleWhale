import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDefinition } from "./check.mjs";

/** A definition with one agent and the given MCP servers and agent fields. */
function definitionWith(mcpServers, agent = {}) {
  return {
    version: 1,
    providers: [{ id: "p", kind: "openai", api: "openai", baseURL: "" }],
    agents: [{ id: "lead", name: "Lead", models: [{ providerId: "p", modelId: "m" }], ...agent }],
    swarms: [{ id: "s", agents: [{ agentId: "lead", startOnLaunch: true }] }],
    ...(mcpServers === undefined ? {} : { mcpServers }),
  };
}

const problems = (value) => checkDefinition(value).problems;

test("a definition without MCP servers is completed without them", () => {
  const { ok, definition } = checkDefinition(definitionWith(undefined));
  assert.equal(ok, true);
  assert.equal(Object.hasOwn(definition, "mcpServers"), false);
  assert.equal(Object.hasOwn(definition.agents[0], "mcpServers"), false);
});

test("a stdio and an http server are completed with their defaults, and an agent names the servers it is given", () => {
  const { ok, definition } = checkDefinition(
    definitionWith([{ name: "files", transport: "stdio", command: "node", args: ["server.mjs"] }, { name: "web", title: "The Web", transport: "http", url: "https://mcp.example.com/mcp" }], { mcpServers: ["web", "files"] }),
  );
  assert.equal(ok, true);
  assert.deepEqual(definition.mcpServers, [
    { name: "files", title: "files", transport: "stdio", enabled: true, command: "node", args: ["server.mjs"], cwd: "" },
    { name: "web", title: "The Web", transport: "http", enabled: true, url: "https://mcp.example.com/mcp" },
  ]);
  assert.deepEqual(definition.agents[0].mcpServers, ["web", "files"]);
});

test("a server name that cannot be a tool namespace, or is used twice, is a problem", () => {
  assert.deepEqual(problems(definitionWith([{ name: "my server", transport: "http", url: "http://x" }])).map((problem) => problem.path), ["mcpServers[0].name"]);
  assert.deepEqual(problems(definitionWith([{ name: "a", transport: "http", url: "http://x" }, { name: "a", transport: "http", url: "http://y" }])), [
    { path: "mcpServers[1].name", message: 'The MCP server name "a" is used twice. Give each server its own name.' },
  ]);
});

test("each transport needs its own fields and refuses the other's", () => {
  assert.deepEqual(problems(definitionWith([{ name: "a", transport: "stdio" }])).map((problem) => problem.path), ["mcpServers[0].command"]);
  assert.deepEqual(problems(definitionWith([{ name: "a", transport: "http", url: "ftp://x", command: "node" }])).map((problem) => problem.path), ["mcpServers[0].url", "mcpServers[0].command"]);
  assert.deepEqual(problems(definitionWith([{ name: "a", transport: "sse", url: "http://x" }])).map((problem) => problem.path), ["mcpServers[0].transport"]);
});

test("a server's environment or headers in the definition is refused and sent to engine.open's secrets", () => {
  assert.deepEqual(problems(definitionWith([{ name: "gh", transport: "http", url: "http://x", headers: { Authorization: "Bearer x" } }])), [
    { path: "mcpServers[0].headers", message: 'A definition holds no secrets. Remove headers from MCP server "gh" and give it to engine.open in secrets, under "mcp:gh": { headers: { … } }.' },
  ]);
});

test("an agent naming a server the definition does not have, or one twice, is a problem", () => {
  const servers = [{ name: "a", transport: "http", url: "http://x" }];
  assert.deepEqual(problems(definitionWith(servers, { mcpServers: ["b"] })), [{ path: "agents[0].mcpServers[0]", message: 'There is no MCP server "b". Name one of the definition\'s mcpServers: a.' }]);
  assert.deepEqual(problems(definitionWith(servers, { mcpServers: ["a", "a"] })).map((problem) => problem.path), ["agents[0].mcpServers[1]"]);
  assert.deepEqual(problems(definitionWith(servers, { mcpServers: "a" })).map((problem) => problem.path), ["agents[0].mcpServers"]);
});
