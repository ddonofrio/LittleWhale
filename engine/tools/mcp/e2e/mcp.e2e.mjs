// The mcp family through the public API, on the mcp feature's fixture server: the resource tools list, read, and
// refuse what the server does not offer; a binary resource is described, not shown; and mcp_tool_search refuses an
// empty query, says when nothing matches, and refuses matches too large for the window.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";
import { FIXTURE_PATH } from "../../../features/mcp/e2e/fixture-server.mjs";

/** The features this file's harnesses mount: the family's tools need the mcp feature, which starts the servers. */
const FEATURES = ["mcp"];

const SERVERS = [{ name: "store", transport: "stdio", command: process.execPath, args: [FIXTURE_PATH, "stdio"] }];

/** A harness whose lead has the given tools and the fixture server. */
function withStore(t, tools, script, spec = {}) {
  return harness(t, { features: FEATURES, mcpServers: SERVERS, agents: [{ mcpServers: ["store"], tools }], options: { mcp: { mcpToolLoading: "eager", mcpApproval: "never" } }, script, ...spec });
}

/** The result the model read after its n-th request. */
const resultAfter = (h, n) => toolResults(h.requests()[n]).at(-1).text;

test("list_mcp_resources lists the server's resources", async (t) => {
  covers(t, "tool.list_mcp_resources:valid");
  const h = await withStore(t, ["list_mcp_resources"], [call("list_mcp_resources", { server: "store" }), say("Listed.")]);
  await h.send("List the resources.");
  const text = resultAfter(h, 1);
  assert.match(text, /^MCP server: store\n/);
  assert.match(text, /fixture:\/\/notes\/readme/);
  assert.match(text, /fixture:\/\/notes\/logo/);
});

test("list_mcp_resources of a server the agent is not given fails with a sentence naming it", async (t) => {
  covers(t, "tool.list_mcp_resources:failure");
  const h = await withStore(t, ["list_mcp_resources"], [call("list_mcp_resources", { server: "elsewhere" }), say("No such server.")]);
  await h.send("List the resources.");
  assert.match(resultAfter(h, 1), /^Error: .*MCP resource server "elsewhere" is unavailable in this agent's scope/);
});

test("list_mcp_resource_templates lists the server's templates", async (t) => {
  covers(t, "tool.list_mcp_resource_templates:valid");
  const h = await withStore(t, ["list_mcp_resource_templates"], [call("list_mcp_resource_templates", { server: "store" }), say("Listed.")]);
  await h.send("List the templates.");
  assert.match(resultAfter(h, 1), /fixture:\/\/notes\/\{name\}/);
});

test("read_mcp_resource reads a listed resource and one a template matches, and describes a binary one", async (t) => {
  covers(t, "tool.read_mcp_resource:valid", "mcp#binary-resource");
  const h = await withStore(t, ["read_mcp_resource"], [
    call("read_mcp_resource", { server: "store", uri: "fixture://notes/readme" }),
    call("read_mcp_resource", { server: "store", uri: "fixture://notes/shopping" }),
    call("read_mcp_resource", { server: "store", uri: "fixture://notes/logo" }),
    say("Read."),
  ]);
  await h.send("Read the notes.");
  assert.match(resultAfter(h, 1), /The store sells fruit\./);
  assert.match(resultAfter(h, 2), /The note shopping\./);
  const logo = resultAfter(h, 3);
  assert.match(logo, /"blob":"\[binary image\/png, not shown\]"/);
  assert.doesNotMatch(logo, /iVBOR/);
});

test("read_mcp_resource of a URI the server neither lists nor matches with a template is refused", async (t) => {
  covers(t, "tool.read_mcp_resource:boundary", "mcp#unlisted-resource");
  const h = await withStore(t, ["read_mcp_resource"], [call("read_mcp_resource", { server: "store", uri: "file:///etc/passwd" }), say("Refused.")]);
  await h.send("Read it.");
  assert.equal(
    resultAfter(h, 1),
    "Error: read_mcp_resource was refused: the MCP server store lists no resource file:///etc/passwd, and none of its templates matches it. Read a URI list_mcp_resources gives, or fill in a template list_mcp_resource_templates gives.",
  );
});

test("read_mcp_resource of a resource the server fails to read reports the server's error", async (t) => {
  covers(t, "tool.read_mcp_resource:failure");
  const h = await withStore(t, ["read_mcp_resource"], [call("read_mcp_resource", { server: "store", uri: "fixture://broken/today" }), say("It failed.")]);
  await h.send("Read it.");
  assert.match(resultAfter(h, 1), /^Error: .*This note cannot be read\./);
});

test("mcp_tool_search with an empty query is refused with a sentence asking for one", async (t) => {
  covers(t, "tool.mcp_tool_search:invalid-arguments");
  const h = await withStore(t, ["mcp_tool_search"], [call("mcp_tool_search", { query: "  " }), say("I need a query.")]);
  await h.send("Search.");
  assert.equal(resultAfter(h, 1), "Error: mcp_tool_search needs a query naming the action you need.");
});

test("mcp_tool_search that matches nothing says so and points at the listing", async (t) => {
  covers(t, "tool.mcp_tool_search:failure");
  const h = await withStore(t, ["mcp_tool_search"], [call("mcp_tool_search", { query: "zeppelin" }), say("Nothing.")]);
  await h.send("Search.");
  assert.equal(resultAfter(h, 1), "No MCP tool matched 'zeppelin'. Try other keywords, or one of the tool names listed in the mcp_tool_search description.");
});

test("mcp_tool_search refuses matches too large for the model's window, and loads no more than its limit", async (t) => {
  covers(t, "tool.mcp_tool_search:limits");
  const tiny = await harness(t, {
    features: FEATURES,
    mcpServers: SERVERS,
    agents: [{ mcpServers: ["store"], models: [{ providerId: "scripted", modelId: "lead", contextWindow: 60, maxOutput: 16 }] }],
    options: { mcp: { mcpToolLoading: "on-demand", mcpApproval: "never" } },
    script: [call("mcp_tool_search", { query: "delete_item" }), say("Too large.")],
  });
  await tiny.send("Search.");
  assert.equal(resultAfter(tiny, 1), "Error: the matching MCP tools (mcp__store__delete_item) are too large for this model's context window.");
  const h = await harness(t, {
    features: FEATURES,
    mcpServers: SERVERS,
    agents: [{ mcpServers: ["store"] }],
    options: { mcp: { mcpToolLoading: "on-demand", mcpApproval: "never" } },
    script: [call("mcp_tool_search", { query: "items store", limit: 1 }), say("One.")],
  });
  await h.send("Search.");
  assert.match(resultAfter(h, 1), /^Loaded 1 MCP tool\./);
  assert.equal(toolNames(h.requests()[1]).filter((name) => name.startsWith("mcp__")).length, 1);
});
