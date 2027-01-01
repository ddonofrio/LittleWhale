// The strict-tools feature through the public API, on the scripted model: tools declared strict, a provider's
// refusal learned from the request sent again without strict, a refusal for another reason, a refusal under always, and
// the option off; and the same of a request made beside an agent's loop, a planner's.
import assert from "node:assert/strict";
import { covers, fail, harness, say, test } from "../../../testing/index.mjs";
import { FIXTURE_PATH } from "../../mcp/e2e/fixture-server.mjs";
import { isPlanner, plan, plannerRequests, routesOf, supervise, work } from "../../smart-planner/e2e/scripts.mjs";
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

/** What a harness whose lead has a planner answers: two steps of work and a text. */
const LEAD = [work("a"), work("b"), say("Made.")];

/** The first planner requests are answered with `failures`, and every other request from the queues. */
const plannerFails = (failures) => {
  const [{ respond }] = routesOf({ agent: { lead: LEAD }, planner: { lead: [plan([])] } });
  return [{ match: () => true, respond: (request) => (isPlanner(request) && failures.length ? failures.shift() : respond(request)) }];
};

/** Each request of a run in order: whose it was, `P` the planner's and `A` its agent's, with `+` when its tools are strict. */
const order = (h) => h.model.requests.map((request) => `${isPlanner(request) ? "P" : "A"}${isStrict(request) ? "+" : ""}`);

const recordsIn = (h) => h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/strict-tools").map((event) => event.data.kind);
const noticesIn = (h) => h.eventsOf("notice").filter((event) => event.feature === "strict-tools").map((event) => event.text);

test("a planner's request declares its tools strict", async (t) => {
  covers(t, "strict-tools#side-declared-strict");
  const h = await supervise(t, { lead: LEAD, planner: [plan([])] }, { features: ["strict-tools"] });
  assert.equal((await h.send("Make it.")).text, "Made.");
  const requests = plannerRequests(h);
  assert.ok(requests.length > 0, "the planner made no request");
  for (const request of requests) {
    const declared = Object.values(strictOf(request));
    assert.ok(declared.length > 0);
    assert.deepEqual(declared.filter((strict) => !strict), []);
  }
});

test("a 400 to a planner's strict tools is followed by the same request without strict, and later requests of anyone are not strict", async (t) => {
  covers(t, "strict-tools#side-refusal-learned");
  const h = await supervise(t, {}, { features: ["strict-tools"], routes: plannerFails([fail(400, { message: "Invalid schema for function 'set_goal'." })]) });
  assert.equal((await h.send("Make it.")).text, "Made.");
  const [first, second, third, ...later] = order(h);
  assert.deepEqual([first, second, third], ["A+", "P+", "P"]);
  assert.deepEqual([...new Set(later)].sort(), ["A", "P"]);
  const [refused, again] = plannerRequests(h).map((request) => request.body.messages);
  assert.deepEqual(again, refused);
  assert.deepEqual(recordsIn(h), ["refused"]);
  assert.deepEqual(noticesIn(h), [REFUSED_NOTICE]);
});

test("a 400 that a planner's request without strict gets too ends that request, and the next requests are strict again", async (t) => {
  covers(t, "strict-tools#side-failure-stays-strict");
  const no = () => fail(400, { message: "no such thing" });
  const h = await supervise(t, {}, { features: ["strict-tools"], routes: plannerFails([no(), no()]) });
  assert.equal((await h.send("Make it.")).text, "Made.");
  assert.deepEqual(order(h).slice(0, 4), ["A+", "P+", "P", "A+"]);
  assert.deepEqual(recordsIn(h), []);
});

test("a planner's request without strict that fails for another reason teaches nothing, and the next requests are strict again", async (t) => {
  covers(t, "strict-tools#side-failure-stays-strict");
  const h = await supervise(t, {}, { features: ["strict-tools"], routes: plannerFails([fail(400, { message: "no such thing" }), fail(500, { message: "internal error" })]) });
  assert.equal((await h.send("Make it.")).text, "Made.");
  assert.deepEqual(order(h).slice(0, 4), ["A+", "P+", "P", "A+"]);
  assert.deepEqual(recordsIn(h), []);
});

test("under always, a 400 to a planner's strict tools is not followed by a request without strict", async (t) => {
  covers(t, "strict-tools#always-not-sent-again");
  const h = await supervise(t, {}, { features: ["strict-tools"], options: { "strict-tools": { strictTools: "on" } }, routes: plannerFails([fail(400, { message: "Invalid schema for function 'set_goal'." })]) });
  assert.equal((await h.send("Make it.")).text, "Made.");
  assert.deepEqual(order(h).slice(0, 3), ["A+", "P+", "A+"]);
  assert.deepEqual(h.model.requests.filter((request) => !isStrict(request)), []);
});
