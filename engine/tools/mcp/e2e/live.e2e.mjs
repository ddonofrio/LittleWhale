// The mcp family on a live small model: asked in plain words, the model finds an MCP tool with mcp_tool_search and
// calls it, and lists and reads an MCP server's resources. Runs with LITTLEWHALE_E2E=live or all, and is skipped
// without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";
import { FIXTURE_PATH } from "../../../features/mcp/e2e/fixture-server.mjs";

/** The features these harnesses mount: the mcp feature starts the server. */
const FEATURES = ["mcp"];

/** The fixture with its twenty extra tools, so the one asked for has to be found. */
const SERVERS = [{ name: "store", title: "Store", transport: "stdio", command: process.execPath, args: [FIXTURE_PATH, "stdio", "--many"] }];

/** The tool calls of a harness's lead, by name. */
const calledTools = (h) => h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);

liveTest("a live small model finds an MCP tool with mcp_tool_search and calls it", async (t, live) => {
  covers(t, "tool.mcp_tool_search:live");
  const h = await liveHarness(
    t,
    {
      features: FEATURES,
      mcpServers: SERVERS,
      agents: [{ mcpServers: ["store"], prompt: "You run errands for the user with the tools of the connected MCP servers." }],
      options: { mcp: { mcpToolLoading: "on-demand", mcpApproval: "never" } },
    },
    live,
  );
  const answer = await h.send("Use the store's MCP tools to delete the item named pear from the store.");
  assert.equal(answer.error, false, answer.text);
  const called = calledTools(h);
  assert.ok(called.includes("mcp_tool_search"), called.join(", "));
  assert.ok(called.includes("mcp__store__delete_item"), called.join(", "));
});

liveTest("a live small model lists an MCP server's resources and templates, and reads one", async (t, live) => {
  covers(t, "tool.list_mcp_resources:live", "tool.list_mcp_resource_templates:live", "tool.read_mcp_resource:live");
  const h = await liveHarness(
    t,
    {
      features: FEATURES,
      mcpServers: SERVERS,
      agents: [{ mcpServers: ["store"], tools: ["list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource"], prompt: "You answer questions from the resources of the connected MCP servers." }],
      options: { mcp: { mcpToolLoading: "eager", mcpApproval: "never" } },
    },
    live,
  );
  const answer = await h.send("List the resources and the resource templates of the MCP server store, then read its readme and tell me what the store sells.");
  assert.equal(answer.error, false, answer.text);
  const called = calledTools(h);
  for (const tool of ["list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource"]) assert.ok(called.includes(tool), `${tool} was not called: ${called.join(", ")}`);
  assert.match(answer.text, /fruit/i);
});
