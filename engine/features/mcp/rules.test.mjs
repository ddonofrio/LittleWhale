import assert from "node:assert/strict";
import { test } from "node:test";
import {
  agentConfig, approvalOf, binaryText, defers, dynamicOf, failureText, IMAGE_OMITTED, localLaunch, NO_TIMEOUT_MS, resourceText, schemaTokens, searchAddedFor, serverNotes,
  serverOfTool, serversOf, structuredAddition, templatePattern, uriAllowed, withoutImages,
} from "./rules.mjs";

const OPTIONS = { mcpToolLoading: "auto-search", mcpSearchSharePercent: 5, mcpApproval: "risky-verbs", mcpCallTimeoutSeconds: 120, mcpStdio: true, mcpImageResults: true };
const DEFINITION = {
  agents: [
    { id: "lead", tools: ["read_mcp_resource"], mcpServers: ["files", "web", "off"], models: [{ providerId: "p", modelId: "m", contextWindow: 32000 }] },
    { id: "coder", tools: [], models: [] },
  ],
  mcpServers: [
    { name: "files", title: "Files", transport: "stdio", command: "node", args: ["s.mjs"], cwd: "tools", enabled: true },
    { name: "web", title: "web", transport: "http", url: "https://mcp.example.com/mcp", enabled: true },
    { name: "off", title: "off", transport: "http", url: "https://off.example.com", enabled: false },
  ],
};

test("an agent is given the enabled servers it names, local ones only while mcpStdio is on", () => {
  assert.deepEqual(serversOf(DEFINITION, DEFINITION.agents[0], OPTIONS).map((server) => server.name), ["files", "web"]);
  assert.deepEqual(serversOf(DEFINITION, DEFINITION.agents[0], { ...OPTIONS, mcpStdio: false }).map((server) => server.name), ["web"]);
  assert.deepEqual(serversOf(DEFINITION, DEFINITION.agents[1], OPTIONS), []);
});

test("an agent's plugin configuration resolves its servers' folders, its window, and its options", () => {
  const config = agentConfig({ definition: DEFINITION, agent: DEFINITION.agents[0], options: OPTIONS, paths: { environment: "/env" }, routes: { p: "lw-p" } });
  assert.deepEqual(config.servers, [
    { name: "files", title: "Files", transport: "stdio", command: "node", args: ["s.mjs"], cwd: "/env/tools" },
    { name: "web", title: "web", transport: "http", url: "https://mcp.example.com/mcp" },
  ]);
  assert.equal(config.preset, "lw-lead");
  assert.equal(config.window, 32000);
  assert.equal(config.route, "lw-p");
  assert.equal(config.callTimeoutMs, 120_000);
  assert.equal(config.searchTool, true);
  assert.equal(config.resourceTools, true);
  assert.equal(agentConfig({ definition: DEFINITION, agent: DEFINITION.agents[1], options: OPTIONS, paths: { environment: "/env" }, routes: {} }), null);
  const unlimited = agentConfig({ definition: DEFINITION, agent: DEFINITION.agents[0], options: { ...OPTIONS, mcpCallTimeoutSeconds: null, mcpToolLoading: "eager" }, paths: { environment: "/env" }, routes: {} });
  assert.equal(unlimited.callTimeoutMs, NO_TIMEOUT_MS);
  assert.equal(unlimited.searchTool, false);
});

test("each server's tools join the surface under its prefix, led by its title", () => {
  assert.deepEqual(dynamicOf([{ name: "files", title: "Files" }]), [{ prefix: "mcp__files__", label: "[Files] " }]);
});

test("mcp_tool_search is added for an agent whose tools may be deferred and that does not list it", () => {
  assert.equal(searchAddedFor({ tools: [] }, { loading: "auto-search" }), true);
  assert.equal(searchAddedFor({ tools: ["mcp_tool_search"] }, { loading: "on-demand" }), false);
  assert.equal(searchAddedFor({ tools: [] }, { loading: "eager" }), false);
  assert.equal(searchAddedFor({ tools: [] }, null), false);
});

test("a local server some agent names is noted when mcpStdio is off", () => {
  assert.deepEqual(serverNotes(DEFINITION, { mcpStdio: false }), ["The MCP server files is not started: it is a local command, and this harness does not start local MCP servers (mcpStdio is off)."]);
  assert.deepEqual(serverNotes(DEFINITION, { mcpStdio: true }), []);
});

test("tools are deferred always on demand, past the share of a known window under auto-search, and never eagerly", () => {
  assert.equal(defers({ loading: "on-demand", sharePercent: 5, window: null, tokens: 0 }), true);
  assert.equal(defers({ loading: "auto-search", sharePercent: 5, window: 32000, tokens: 1601 }), true);
  assert.equal(defers({ loading: "auto-search", sharePercent: 5, window: 32000, tokens: 1600 }), false);
  assert.equal(defers({ loading: "auto-search", sharePercent: 5, window: null, tokens: 99999 }), false);
  assert.equal(defers({ loading: "eager", sharePercent: 1, window: 100, tokens: 99999 }), false);
});

test("a tool's schema is priced at four characters a token", () => {
  assert.equal(schemaTokens([{ name: "a", description: "b", parameters: {} }]), Math.ceil(JSON.stringify({ name: "a", description: "b", parameters: {} }).length / 4));
});

test("a tool belongs to the server whose prefix it carries", () => {
  assert.deepEqual(serverOfTool("mcp__files__read", [{ name: "web" }, { name: "files" }]), { name: "files" });
  assert.equal(serverOfTool("read", [{ name: "files" }]), null);
});

test("risky-verbs asks for a tool whose name does not only read; always asks for every one; never for none", () => {
  assert.equal(approvalOf({ tool: "mcp__db__list_tables", args: {}, approval: "risky-verbs", server: "db" }), null);
  assert.equal(approvalOf({ tool: "mcp__db__drop_table", args: {}, approval: "risky-verbs", server: "db" }), "mcp__db__drop_table calls the MCP server db, and its name does not say it only reads.");
  assert.equal(approvalOf({ tool: "mcp__db__list_tables", args: {}, approval: "always", server: "db" }), "mcp__db__list_tables calls the MCP server db.");
  assert.equal(approvalOf({ tool: "mcp__db__drop_table", args: {}, approval: "never", server: "db" }), null);
});

test("a server that does not answer and a time-out read in Unsloth Studio's words; other failures keep their text", () => {
  assert.equal(failureText({ tool: "mcp__a__x", code: "MCP_SERVER_UNAVAILABLE", timeoutSeconds: 60 }), "Error: MCP tool 'mcp__a__x' did not run: the MCP server is not reachable (nothing answered the connection). It is probably not running. Tell the user to start it; waiting or calling it again will not help until it runs.");
  assert.match(failureText({ tool: "mcp__a__x", code: "MCP_REQUEST_FAILED", message: "MCP tool failed: fetch failed: connect ECONNREFUSED 127.0.0.1:1", timeoutSeconds: 60 }), /did not run/);
  assert.equal(failureText({ tool: "mcp__a__x", code: "MCP_TIMEOUT", timeoutSeconds: 2 }), "Error: MCP tool 'mcp__a__x' timed out after 2s");
  assert.equal(failureText({ tool: "mcp__a__x", code: "MCP_TIMEOUT", timeoutSeconds: null }), "Error: MCP tool 'mcp__a__x' timed out");
  assert.equal(failureText({ tool: "mcp__a__x", code: "MCP_TOOL_ERROR", message: "Something went wrong", timeoutSeconds: 60 }), null);
});

test("structured content is added unless the text already is its JSON", () => {
  assert.equal(structuredAddition("Counted.", { count: 2 }), '{"count":2}');
  assert.equal(structuredAddition('{"count":2}', { count: 2 }), null);
  assert.equal(structuredAddition("[1,2]", { result: [1, 2] }), null);
  assert.equal(structuredAddition("Counted.", undefined), null);
});

test("a binary resource is described by its media type, and the rest of the result is kept", () => {
  assert.equal(binaryText("image/png"), "[binary image/png, not shown]");
  const value = { contents: [{ uri: "x://logo", mimeType: "image/png", blob: "iVBOR" }, { uri: "x://a", text: "hi" }] };
  assert.equal(resourceText("store", value), 'MCP server: store\n{"contents":[{"uri":"x://logo","mimeType":"image/png","blob":"[binary image/png, not shown]"},{"uri":"x://a","text":"hi"}]}');
});

test("a URI may be read when listed or matched by a template", () => {
  assert.equal(templatePattern("x://notes/{name}").test("x://notes/a"), true);
  assert.equal(templatePattern("x://notes/{name}").test("x://notes/a/b"), false);
  assert.equal(templatePattern("x://files/{+path}").test("x://files/a/b"), true);
  assert.equal(uriAllowed("x://a", [{ uri: "x://a" }], []), true);
  assert.equal(uriAllowed("x://notes/n", [], [{ uriTemplate: "x://notes/{name}" }]), true);
  assert.equal(uriAllowed("file:///etc/passwd", [{ uri: "x://a" }], [{ uriTemplate: "x://notes/{name}" }]), false);
});

test("images are replaced by a note joined to the text around them", () => {
  assert.deepEqual(withoutImages([{ type: "text", text: "Here:" }, { type: "image", attachment: {} }]), [{ type: "text", text: `Here:\n${IMAGE_OMITTED}` }]);
  assert.equal(withoutImages([{ type: "text", text: "none" }]), null);
});

test("a local server's launch unsets what the agent's processes would not get and keeps secrets out of its arguments", () => {
  const shaped = { clear: true, set: { PATH: "/bin", HOME: "/env" }, unset: [] };
  const launch = localLaunch({ command: "node", args: ["s.mjs"], inherited: ["PATH", "SHELL", "AWS_PROFILE"], shaped, prelude: 'ulimit -t 600; exec "$@"', secrets: { API_TOKEN: "t0ken" } });
  assert.deepEqual(launch, {
    command: "/usr/bin/env",
    args: ["-u", "SHELL", "-u", "AWS_PROFILE", "/bin/bash", "-c", 'ulimit -t 600; exec "$@"', "littlewhale-mcp", "node", "s.mjs"],
    env: { PATH: "/bin", HOME: "/env", API_TOKEN: "t0ken" },
  });
  assert.ok(!launch.args.includes("t0ken"));
  assert.deepEqual(localLaunch({ command: "node", args: [], inherited: ["PATH"], shaped: null, prelude: null, secrets: { A: "b" } }), { command: "node", args: [], env: { A: "b" } });
  assert.deepEqual(localLaunch({ command: "node", args: [], inherited: ["PATH"], shaped: { clear: false, set: {}, unset: [] }, prelude: null, secrets: {} }), { command: "node", args: [], env: {} });
});
