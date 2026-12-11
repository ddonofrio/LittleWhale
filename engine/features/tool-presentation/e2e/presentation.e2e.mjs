// The tool-presentation feature through the public API: under ptc the model is offered only run_code and the
// system prompt declares the agent's own tools as the program's SDK; a program's call is logged under run_code;
// native offers each tool; and two agents of one harness each get their own presentation.
import assert from "node:assert/strict";
import { call, covers, harness, say, systemText, test, toolNames } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["tool-presentation", "agent-definition"];

const PTC = { "tool-presentation": { toolPresentation: "ptc" } };

test("under ptc, the request offers only run_code, and the prompt declares the agent's own tools as the SDK", async (t) => {
  covers(t, "tool-presentation.toolPresentation:ptc", "tool-presentation#ptc-offers-run-code");
  const h = await harness(t, { features: FEATURES, agents: [{ tools: ["read", "grep"] }], options: PTC, script: [say("Ready.")] });
  await h.send("Hello.");
  const [request] = h.requests();
  assert.deepEqual(toolNames(request), ["run_code"]);
  const system = systemText(request);
  assert.match(system, /`run_code` is the only tool you can call directly/);
  assert.match(system, /interface ToolArgsMap \{/);
  assert.match(system, /\n {2}read: \{/);
  assert.match(system, /\n {2}grep: \{/);
  // tool-fs-search registers glob beside grep; the agent was not given it, so the SDK does not declare it.
  assert.doesNotMatch(system, /\n {2}glob: /);
});

test("a tool a run_code program calls is logged under the run_code call", async (t) => {
  covers(t, "tool-presentation#nested-call-logged");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["read"] }],
    options: PTC,
    files: { "a.txt": "alpha" },
    script: [call("run_code", { code: "inspect(await tools.read({ file_path: 'a.txt' }))", description: "Read a.txt" }), say("It says alpha.")],
  });
  await h.send("Read a.txt.");
  const events = h.sessionEvents();
  const runCall = events.find((event) => event.type === "tool/call" && event.data.name === "run_code");
  const dispatched = events.filter((event) => event.type === "tool/ptc-dispatch");
  assert.equal(dispatched.length, 1);
  assert.equal(dispatched[0].data.name, "read");
  assert.equal(dispatched[0].data.parentCallId, runCall.data.callId);
  assert.equal(dispatched[0].data.isError, false);
  assert.match(h.lastToolResult().text, /alpha/);
});

test("under native, each tool is offered, and run_code named in the agent's tools is left out with a note", async (t) => {
  covers(t, "tool-presentation.toolPresentation:native");
  const h = await harness(t, { features: FEATURES, agents: [{ tools: ["read", "grep", "run_code"] }], script: [say("Ready.")] });
  await h.send("Hello.");
  assert.deepEqual(toolNames(h.requests()[0]).sort(), ["grep", "read"]);
  assert.ok(h.node.notes.includes("The tool run_code is not offered to Lead: its tools are presented natively. Set tool presentation to programs (ptc) for Lead to give it run_code over its other tools."));
});

test("two agents of one harness are presented each by its own setting", async (t) => {
  covers(t, "tool-presentation.toolPresentation:per-agent");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["read"] }, { id: "coder", tools: ["read"] }],
    swarm: { agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "coder", startOnLaunch: true }] },
    options: { "agent-definition": { startAgents: "all-marked" } },
    agentOptions: { coder: PTC },
    script: { lead: [say("Native.")], coder: [say("Programs.")] },
  });
  await h.send("Hello.");
  await h.requested(1, "coder");
  assert.deepEqual(toolNames(h.requests("lead")[0]), ["read"]);
  assert.deepEqual(toolNames(h.requests("coder")[0]), ["run_code"]);
});
