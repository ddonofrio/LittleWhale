// The mcp feature through the public API: a server's tools reach the agents that name it under their namespaced
// names and titles, with its instructions; results that fail, carry structured content, or come from a server that
// stopped answering read as the rules say; a tool a server adds joins the next request; a server that cannot be
// reached is told to the user; local servers are started or not as mcpStdio says, get their secrets over the bridge
// and the environment process-environment gives; a remote server gets its headers.
import assert from "node:assert/strict";
import { readFile, realpath } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { call, covers, harness, say, systemText, test, toolNames, toolResults } from "../../../testing/index.mjs";
import { FIXTURE_PATH, startHttpFixture } from "./fixture-server.mjs";
import { stdioOffNote } from "../rules.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["mcp"];

/** The fixture served on stdio under a name. */
const stdio = (name = "store", extra = {}) => ({ name, transport: "stdio", command: process.execPath, args: [FIXTURE_PATH, "stdio"], ...extra });

/** Every tool loaded at once, so a test sees the server's tools in the first request. */
const EAGER = { mcp: { mcpToolLoading: "eager", mcpApproval: "never" } };

/** An address nothing listens on. */
async function closedURL() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${port}/mcp`;
}

/** The tool schemas of a request. */
const schemasOf = (request) => (request.body.tools ?? []).map((tool) => tool.function);

test("a server's tools reach the agent as mcp__<server>__<tool>, led by the server's title, with a hash for an invalid name, and its instructions join the prompt", async (t) => {
  covers(t, "mcp#namespaced-names", "mcp#server-instructions", "mcp.mcpToolLoading:eager", "mcp.mcpStdio:on", "preset:deepseek");
  const h = await harness(t, {
    features: FEATURES,
    preset: "deepseek",
    mcpServers: [stdio("store", { title: "Fruit store" })],
    agents: [{ mcpServers: ["store"] }],
    script: [say("Ready.")],
  });
  await h.send("Hello.");
  const [request] = h.requests();
  const names = toolNames(request);
  assert.ok(names.includes("mcp__store__list_items"));
  assert.ok(names.some((name) => /^mcp__store__create_issue_[0-9a-f]{12}$/.test(name)), names.join(", "));
  const listItems = schemasOf(request).find((tool) => tool.name === "mcp__store__list_items");
  assert.equal(listItems.description, "[Fruit store] List the items in the store.");
  assert.match(systemText(request), /FIXTURE_INSTRUCTIONS: list the items before you delete one\./);
});

test("an agent is offered the tools of the servers it names and no others", async (t) => {
  covers(t, "mcp#agent-servers");
  const h = await harness(t, {
    features: [...FEATURES, "agent-definition"],
    mcpServers: [stdio("store"), stdio("other")],
    agents: [{ mcpServers: ["store"] }, { id: "coder" }],
    swarm: { agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "coder", startOnLaunch: true }] },
    options: { ...EAGER, "agent-definition": { startAgents: "all-marked" } },
    script: { lead: [say("Lead.")], coder: [say("Coder.")] },
  });
  await h.send("Hello.");
  await h.requested(1, "coder");
  const lead = toolNames(h.requests("lead")[0]);
  assert.ok(lead.includes("mcp__store__list_items"));
  assert.ok(!lead.some((name) => name.startsWith("mcp__other__")));
  assert.deepEqual(toolNames(h.requests("coder")[0]), []);
  assert.doesNotMatch(systemText(h.requests("coder")[0]), /FIXTURE_INSTRUCTIONS/);
});

test("a result the server marks isError reads Error: and its text, and the turn goes on", async (t) => {
  covers(t, "mcp#is-error");
  const h = await harness(t, { features: FEATURES, mcpServers: [stdio()], agents: [{ mcpServers: ["store"] }], options: EAGER, script: [call("mcp__store__fail", {}), say("It failed.")] });
  const answer = await h.send("Try it.");
  assert.equal(answer.text, "It failed.");
  assert.equal(toolResults(h.requests()[1]).at(-1).text, "Error: Something went wrong");
});

test("structured content that does not repeat the text is added to the result as JSON", async (t) => {
  covers(t, "mcp#structured-content");
  const h = await harness(t, { features: FEATURES, mcpServers: [stdio()], agents: [{ mcpServers: ["store"] }], options: EAGER, script: [call("mcp__store__count_items", {}), say("Two.")] });
  await h.send("Count them.");
  assert.equal(toolResults(h.requests()[1]).at(-1).text, 'Counted the items.\n{"count":2}');
});

test("a tool a server adds while the node runs is in the next request", async (t) => {
  covers(t, "mcp#list-changed");
  const h = await harness(t, {
    features: FEATURES,
    mcpServers: [stdio()],
    agents: [{ mcpServers: ["store"] }],
    options: EAGER,
    script: [call("mcp__store__add_tool", {}), say("Added."), say("I see it.")],
  });
  await h.send("Add a tool.");
  assert.ok(!toolNames(h.requests()[0]).includes("mcp__store__added_later"));
  await h.send("Look again.");
  assert.ok(toolNames(h.requests().at(-1)).includes("mcp__store__added_later"));
});

test("a server that cannot be reached is named to the user, and its agent runs without its tools", async (t) => {
  covers(t, "mcp#start-failure");
  const h = await harness(t, {
    features: FEATURES,
    mcpServers: [{ name: "down", transport: "http", url: await closedURL() }, stdio()],
    agents: [{ mcpServers: ["down", "store"] }],
    options: EAGER,
    script: [say("Ready.")],
  });
  const answer = await h.send("Hello.");
  assert.equal(answer.error, false);
  const names = toolNames(h.requests()[0]);
  assert.ok(names.includes("mcp__store__list_items"));
  assert.ok(!names.some((name) => name.startsWith("mcp__down__")));
  const notice = h.eventsOf("notice").find((event) => event.feature === "mcp");
  assert.match(notice.text, /^The MCP server down could not be reached, so its tools are not offered: /);
});

test("a call to a server that stopped answering says it is not reachable and to tell the user, and the turn goes on", async (t) => {
  covers(t, "mcp#unreachable");
  const fixture = await startHttpFixture();
  t.after(() => fixture.close().catch(() => {}));
  const h = await harness(t, {
    features: FEATURES,
    mcpServers: [{ name: "store", transport: "http", url: fixture.url }],
    agents: [{ mcpServers: ["store"] }],
    options: EAGER,
    script: [call("mcp__store__list_items", {}, { until: () => fixture.close() }), say("It is down.")],
  });
  const answer = await h.send("List the items.");
  assert.equal(answer.text, "It is down.");
  assert.equal(
    toolResults(h.requests()[1]).at(-1).text,
    "Error: MCP tool 'mcp__store__list_items' did not run: the MCP server is not reachable (nothing answered the connection). It is probably not running. Tell the user to start it; waiting or calling it again will not help until it runs.",
  );
});

test("with mcpStdio off, a local server is not started, and a note says so", async (t) => {
  covers(t, "mcp.mcpStdio:off", "preset:unsloth");
  const h = await harness(t, { features: FEATURES, preset: "unsloth", mcpServers: [stdio()], agents: [{ mcpServers: ["store"] }], script: [say("Ready.")] });
  await h.send("Hello.");
  assert.deepEqual(toolNames(h.requests()[0]), []);
  assert.ok(h.node.notes.includes(stdioOffNote("store")));
});

test("a server's environment values and headers from engine.open reach it, and neither the patch nor the runtime's environment", async (t) => {
  covers(t, "mcp#secrets-over-bridge");
  const fixture = await startHttpFixture();
  t.after(() => fixture.close());
  const h = await harness(t, {
    features: FEATURES,
    mcpServers: [stdio("local"), { name: "remote", transport: "http", url: fixture.url }],
    agents: [{ mcpServers: ["local", "remote"] }],
    options: EAGER,
    secrets: { "mcp:local": { env: { FIXTURE_SECRET: "env-secret-4721" } }, "mcp:remote": { headers: { Authorization: "Bearer header-secret-9133" } } },
    script: [call("mcp__local__show_env", {}), call("mcp__remote__show_env", {}), say("Seen.")],
  });
  await h.send("Show the environments.");
  const local = JSON.parse(toolResults(h.requests()[1]).at(-1).text);
  const remote = JSON.parse(toolResults(h.requests()[2]).at(-1).text);
  assert.equal(local.env.FIXTURE_SECRET, "env-secret-4721");
  assert.equal(remote.headers.authorization, "Bearer header-secret-9133");
  const patch = await readFile(join(h.home, "nodes", h.node.id, "patch.cordis.yml"), "utf8");
  assert.ok(!patch.includes("env-secret-4721") && !patch.includes("header-secret-9133"));
  assert.ok(!JSON.stringify(h.definition).includes("secret-"));
});

test("a local server runs with the environment process-environment gives the agent's processes", async (t) => {
  covers(t, "mcp#process-environment");
  const h = await harness(t, {
    features: [...FEATURES, "process-environment"],
    mcpServers: [stdio()],
    agents: [{ mcpServers: ["store"] }],
    options: { ...EAGER, "process-environment": { childEnvironment: "allowlist" } },
    script: [call("mcp__store__show_env", {}), say("Seen.")],
  });
  await h.send("Show the environment.");
  const { env } = JSON.parse(toolResults(h.requests()[1]).at(-1).text);
  const folder = await realpath(h.folder);
  assert.equal(env.HOME, `${folder}/.littlewhale/home`);
  assert.ok(env.TMPDIR.startsWith(folder), env.TMPDIR);
  assert.equal(env.GITHUB_TOKEN, null);
});
