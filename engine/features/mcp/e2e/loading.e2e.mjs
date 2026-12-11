// How the mcp feature offers a server's tools, through the public API: on demand behind mcp_tool_search, all at once
// while their schemas fit a share of the window and behind the search past it, the tools a search finds joining the
// next request, and the search's listing kept the same for the whole session.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolNames } from "../../../testing/index.mjs";
import { FIXTURE_PATH } from "./fixture-server.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["mcp"];

/** The fixture on stdio; `many` adds twenty tools, about 2,000 tokens of schemas in all (against 32,000 of window). */
const servers = (many = false) => [{ name: "store", transport: "stdio", command: process.execPath, args: [FIXTURE_PATH, "stdio", ...(many ? ["--many"] : [])] }];

/** A harness whose lead is given the fixture. */
function withStore(t, { many = false, options, script }) {
  return harness(t, { features: FEATURES, mcpServers: servers(many), agents: [{ mcpServers: ["store"] }], options: { mcp: { mcpApproval: "never", ...options } }, script });
}

/** The description of mcp_tool_search in a request. */
const searchDescription = (request) => request.body.tools.find((tool) => tool.function.name === "mcp_tool_search").function.description;

test("on demand, only mcp_tool_search is offered, and the tools it finds are in the next request", async (t) => {
  covers(t, "mcp.mcpToolLoading:on-demand", "mcp#search-loads", "tool.mcp_tool_search:valid");
  const h = await withStore(t, {
    options: { mcpToolLoading: "on-demand" },
    script: [call("mcp_tool_search", { query: "delete an item", limit: 1 }), call("mcp__store__delete_item", { name: "pear" }), say("Deleted.")],
  });
  await h.send("Delete the pear.");
  const [first, second, third] = h.requests();
  assert.deepEqual(toolNames(first), ["mcp_tool_search"]);
  assert.match(searchDescription(first), /^Find and load MCP tools\. .* Tools:\nstore:\n- list_items: List the items in the store\.\n- delete_item: Delete an item from the store by its name\./s);
  assert.deepEqual(toolNames(second).sort(), ["mcp__store__delete_item", "mcp_tool_search"]);
  assert.equal(
    second.body.messages.at(-1).content,
    "Loaded 1 MCP tool. They are in your tool list now: call the one that fits directly, with the parameters in its schema:\n- mcp__store__delete_item: Delete an item from the store by its name.",
  );
  assert.match(JSON.stringify(third.body.messages.at(-1)), /deleted pear/);
});

test("under auto-search at the smallest share, the tools are found by searching", async (t) => {
  covers(t, "mcp.mcpToolLoading:auto-search", "mcp.mcpSearchSharePercent:min");
  const h = await withStore(t, { options: { mcpToolLoading: "auto-search", mcpSearchSharePercent: 1 }, script: [say("Ready.")] });
  await h.send("Hello.");
  assert.deepEqual(toolNames(h.requests()[0]), ["mcp_tool_search"]);
});

test("under auto-search at littlewhale's share, many tools are found by searching", async (t) => {
  covers(t, "mcp.mcpSearchSharePercent:typical", "preset:littlewhale");
  const h = await harness(t, { features: FEATURES, mcpServers: servers(true), agents: [{ mcpServers: ["store"] }], script: [say("Ready.")] });
  await h.send("Hello.");
  assert.deepEqual(toolNames(h.requests()[0]), ["mcp_tool_search"]);
  assert.match(searchDescription(h.requests()[0]), /- send_email: Send an email message to one or more recipients, with a subject and a body\./);
});

test("under auto-search, tools whose schemas fit the share are all listed, and the search hides none", async (t) => {
  covers(t, "mcp#under-threshold", "mcp.mcpSearchSharePercent:max");
  const h = await withStore(t, { many: true, options: { mcpToolLoading: "auto-search", mcpSearchSharePercent: 100 }, script: [say("Ready.")] });
  await h.send("Hello.");
  const names = toolNames(h.requests()[0]);
  assert.ok(names.includes("mcp_tool_search"));
  assert.ok(names.includes("mcp__store__send_email"));
  assert.equal(names.filter((name) => name.startsWith("mcp__store__")).length, 29);
});

test("the search's listing stays the same, byte for byte, after a server adds a tool", async (t) => {
  covers(t, "mcp#listing-stable");
  const h = await withStore(t, {
    options: { mcpToolLoading: "on-demand" },
    script: [call("mcp_tool_search", { query: "add_tool" }), call("mcp__store__add_tool", {}), say("Added."), call("mcp_tool_search", { query: "added_later" }), say("Found it.")],
  });
  await h.send("Add a tool.");
  await h.send("Find the new tool.");
  const requests = h.requests();
  const first = searchDescription(requests[0]);
  for (const request of requests.slice(1)) assert.equal(searchDescription(request), first);
  assert.doesNotMatch(first, /\n- added_later/);
  // The new tool is not listed, but a search finds it.
  assert.ok(toolNames(requests.at(-1)).includes("mcp__store__added_later"));
});
