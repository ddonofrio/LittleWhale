// The mcp feature's rules around a call, through the public API: which MCP calls ask the user first under each value
// of mcpApproval, a program's MCP call under tool-presentation's programs, the call time-out at each class of its
// range, and the images an MCP tool returns, passed on or not.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";
import { FIXTURE_PATH } from "./fixture-server.mjs";
import { IMAGE_OMITTED } from "../rules.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["mcp"];

/** The fixture on stdio. */
const SERVERS = [{ name: "store", transport: "stdio", command: process.execPath, args: [FIXTURE_PATH, "stdio"] }];

/** A harness whose lead is given the fixture, with the mcp options given, and whose client allows every approval. */
function withStore(t, options, script, spec = {}) {
  return harness(t, {
    features: FEATURES,
    mcpServers: SERVERS,
    agents: [{ mcpServers: ["store"] }],
    options: { mcp: { mcpToolLoading: "eager", ...options } },
    client: { approvals: true },
    answer: (request) => (request.kind === "approval" ? { choice: "once" } : undefined),
    script,
    ...spec,
  });
}

/** The tools the client was asked about, in order. */
const asked = (h) => h.eventsOf("interaction").filter((event) => event.kind === "approval").map((event) => event.tool);

test("under risky-verbs, a listing tool runs without asking and a deleting one asks first", async (t) => {
  covers(t, "mcp.mcpApproval:risky-verbs");
  const h = await withStore(t, { mcpApproval: "risky-verbs" }, [call("mcp__store__list_items", {}), call("mcp__store__delete_item", { name: "pear" }), say("Deleted.")]);
  await h.send("Delete the pear.");
  assert.deepEqual(asked(h), ["mcp__store__delete_item"]);
  const [interaction] = h.eventsOf("interaction");
  assert.equal(interaction.reason, "mcp__store__delete_item calls the MCP server store, and its name does not say it only reads.");
  assert.equal(toolResults(h.requests()[1]).at(-1).text, "apple, pear");
  assert.equal(toolResults(h.requests()[2]).at(-1).text, "deleted pear");
});

test("under always, every MCP call asks first", async (t) => {
  covers(t, "mcp.mcpApproval:always");
  const h = await withStore(t, { mcpApproval: "always" }, [call("mcp__store__list_items", {}), say("Listed.")]);
  await h.send("List the items.");
  assert.deepEqual(asked(h), ["mcp__store__list_items"]);
  assert.equal(h.eventsOf("interaction")[0].reason, "mcp__store__list_items calls the MCP server store.");
  assert.equal(toolResults(h.requests()[1]).at(-1).text, "apple, pear");
});

test("under never, a deleting MCP call runs without asking", async (t) => {
  covers(t, "mcp.mcpApproval:never");
  const h = await withStore(t, { mcpApproval: "never" }, [call("mcp__store__delete_item", { name: "pear" }), say("Deleted.")]);
  await h.send("Delete the pear.");
  assert.deepEqual(asked(h), []);
  assert.equal(toolResults(h.requests()[1]).at(-1).text, "deleted pear");
});

test("a program's MCP call runs, and is asked about as a direct call would be", async (t) => {
  covers(t, "mcp#ptc-programs");
  const h = await harness(t, {
    features: [...FEATURES, "tool-presentation", "agent-definition"],
    mcpServers: SERVERS,
    agents: [{ mcpServers: ["store"] }],
    options: { mcp: { mcpToolLoading: "eager", mcpApproval: "always" }, "tool-presentation": { toolPresentation: "ptc" } },
    client: { approvals: true },
    answer: (request) => (request.kind === "approval" ? { choice: "once" } : undefined),
    script: [call("run_code", { code: "inspect(await tools.mcp__store__list_items({}))", description: "List the items" }), say("Listed.")],
  });
  await h.send("List the items.");
  assert.deepEqual(asked(h), ["mcp__store__list_items"]);
  assert.match(h.lastToolResult().text, /apple, pear/);
});

test("a call past the shortest time-out reads that it timed out after 1s", async (t) => {
  covers(t, "mcp.mcpCallTimeoutSeconds:min");
  const h = await withStore(t, { mcpApproval: "never", mcpCallTimeoutSeconds: 1 }, [call("mcp__store__slow", { ms: 3000 }), say("Too slow.")]);
  const answer = await h.send("Be slow.");
  assert.equal(answer.text, "Too slow.");
  assert.equal(toolResults(h.requests()[1]).at(-1).text, "Error: MCP tool 'mcp__store__slow' timed out after 1s");
});

test("a call past a time-out inside the range reads that it timed out", async (t) => {
  covers(t, "mcp.mcpCallTimeoutSeconds:typical");
  const h = await withStore(t, { mcpApproval: "never", mcpCallTimeoutSeconds: 2 }, [call("mcp__store__slow", { ms: 4000 }), say("Too slow.")]);
  await h.send("Be slow.");
  assert.equal(toolResults(h.requests()[1]).at(-1).text, "Error: MCP tool 'mcp__store__slow' timed out after 2s");
});

test("the longest time-out is accepted, and a call well within it answers", async (t) => {
  covers(t, "mcp.mcpCallTimeoutSeconds:max");
  const h = await withStore(t, { mcpApproval: "never", mcpCallTimeoutSeconds: 3600 }, [call("mcp__store__slow", { ms: 10 }), say("Done.")]);
  await h.send("Be quick.");
  assert.equal(toolResults(h.requests()[1]).at(-1).text, "done");
});

test("with no time-out, a call slower than the shortest one still answers", async (t) => {
  covers(t, "mcp.mcpCallTimeoutSeconds:unlimited");
  const h = await withStore(t, { mcpApproval: "never", mcpCallTimeoutSeconds: null }, [call("mcp__store__slow", { ms: 1500 }), say("Done.")]);
  await h.send("Be slow.");
  assert.equal(toolResults(h.requests()[1]).at(-1).text, "done");
});

/** Whether a request carries an image part in any message. */
const hasImage = (request) => request.body.messages.some((message) => Array.isArray(message.content) && message.content.some((part) => part?.type === "image_url"));

test("with images on, an MCP tool's image reaches a model that reads images", async (t) => {
  covers(t, "mcp.mcpImageResults:on");
  const h = await withStore(t, { mcpApproval: "never", mcpImageResults: true }, [call("mcp__store__image", {}), say("A pixel.")], {
    agents: [{ mcpServers: ["store"], input: ["text", "image"] }],
  });
  await h.send("Show me the image.");
  assert.equal(hasImage(h.requests()[1]), true);
  assert.match(toolResults(h.requests()[1]).at(-1).text, /Here is an image:/);
});

test("with images off, a note replaces an MCP tool's image even for a model that reads images", async (t) => {
  covers(t, "mcp.mcpImageResults:off");
  const h = await withStore(t, { mcpApproval: "never", mcpImageResults: false }, [call("mcp__store__image", {}), say("No image.")], {
    agents: [{ mcpServers: ["store"], input: ["text", "image"] }],
  });
  await h.send("Show me the image.");
  assert.equal(hasImage(h.requests()[1]), false);
  assert.equal(toolResults(h.requests()[1]).at(-1).text, `Here is an image:\n${IMAGE_OMITTED}`);
});
