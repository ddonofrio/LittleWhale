// The strict-tools feature through the public API, on the scripted model: tools declared strict, a provider's
// refusal learned from the request sent again without strict, a refusal for another reason, a refusal under always, and the option off.
import assert from "node:assert/strict";
import { covers, fail, harness, say, test } from "../../../testing/index.mjs";
import { FIXTURE_PATH } from "../../mcp/e2e/fixture-server.mjs";
import { REFUSED_NOTICE } from "../rule.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["model-request-retry", "strict-tools"];

/** No retry of a failed request but this feature's own. */
const NO_RETRY = { "model-request-retry": { modelRetries: 0, retryBadRequest: false } };

const AGENTS = [{ tools: ["read"] }];

/** Whether each tool of a request is declared strict, by its name. */
const strictOf = (request) => Object.fromEntries((request.body.tools ?? []).map((tool) => [tool.function.name, tool.function.strict === true]));

/** Whether a request declares any tool strict. */
const isStrict = (request) => Object.values(strictOf(request)).some(Boolean);

test("a tool LittleWhale describes is declared strict, and a tool of an MCP server is not", async (t) => {
  covers(t, "strict-tools#declared-strict", "strict-tools.strictTools:adaptive");
  const h = await harness(t, {
    features: ["strict-tools", "mcp"],
    agents: [{ tools: ["read"], mcpServers: ["store"] }],
    mcpServers: [{ name: "store", transport: "stdio", command: process.execPath, args: [FIXTURE_PATH, "stdio"] }],
    options: { mcp: { mcpToolLoading: "eager", mcpApproval: "never" } },
    script: [say("Done.")],
  });
  await h.send("Hello.");
  const declared = strictOf(h.model.requests[0]);
  const own = Object.keys(declared).filter((name) => !name.startsWith("mcp__"));
  const foreign = Object.keys(declared).filter((name) => name.startsWith("mcp__"));
  assert.ok(own.includes("read"));
  assert.ok(foreign.length > 0, "the MCP server offered no tool");
  assert.deepEqual(own.filter((name) => !declared[name]), []);
  assert.deepEqual(foreign.filter((name) => declared[name]), []);
});

test("a 400 to strict tools is followed by the same request without strict, and later requests are not strict", async (t) => {
  covers(t, "strict-tools#refusal-learned");
  const answer = (request) => (isStrict(request) ? fail(400, { message: "Invalid schema for function 'read': 'additionalProperties' is required to be supplied and to be false." }) : say("Done."));
  const h = await harness(t, { features: FEATURES, agents: AGENTS, options: NO_RETRY, script: [], routes: [{ match: () => true, respond: answer }] });
  assert.equal((await h.send("Hello.")).text, "Done.");
  assert.equal((await h.send("Again.")).text, "Done.");
  assert.deepEqual(h.model.requests.map(isStrict), [true, false, false]);
  const records = h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/strict-tools");
  assert.deepEqual(records.map((event) => event.data.kind), ["refused"]);
  assert.deepEqual(h.eventsOf("notice").filter((event) => event.feature === "strict-tools").map((event) => event.text), [REFUSED_NOTICE]);
});

test("a 400 that the request without strict gets too goes on as a failure, and the next request is strict again", async (t) => {
  covers(t, "strict-tools#other-refusal-stays-strict");
  let refused = 2;
  const answer = () => (refused-- > 0 ? fail(400, { message: "This model's maximum context length is 8192 tokens." }) : say("Done."));
  const h = await harness(t, { features: FEATURES, agents: AGENTS, options: NO_RETRY, script: [], routes: [{ match: () => true, respond: answer }] });
  assert.equal((await h.send("Hello.")).error, true);
  assert.equal((await h.send("Again.")).text, "Done.");
  assert.deepEqual(h.model.requests.map(isStrict), [true, false, true]);
  assert.deepEqual(h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/strict-tools"), []);
});

test("under always, a 400 to strict tools is a failure, and the next request is strict", async (t) => {
  covers(t, "strict-tools#always-not-sent-again", "strict-tools.strictTools:on");
  let refused = 1;
  const answer = () => (refused-- > 0 ? fail(400, { message: "Invalid schema for function 'read'." }) : say("Done."));
  const h = await harness(t, { features: FEATURES, agents: AGENTS, options: { ...NO_RETRY, "strict-tools": { strictTools: "on" } }, script: [], routes: [{ match: () => true, respond: answer }] });
  assert.equal((await h.send("Hello.")).error, true);
  assert.equal((await h.send("Again.")).text, "Done.");
  assert.deepEqual(h.model.requests.map(isStrict), [true, true]);
});

test("with the option off, no tool is declared strict", async (t) => {
  covers(t, "strict-tools#off-not-declared", "strict-tools.strictTools:off");
  const h = await harness(t, { features: FEATURES, agents: AGENTS, options: { ...NO_RETRY, "strict-tools": { strictTools: "off" } }, script: [say("Done.")] });
  await h.send("Hello.");
  assert.equal(h.model.requests.length, 1);
  assert.equal(isStrict(h.model.requests[0]), false);
});
