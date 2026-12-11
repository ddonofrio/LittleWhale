import assert from "node:assert/strict";
import { test } from "node:test";
import { clientToolPlan, handedText, NO_PARAMETERS, notOfferedNote, resultMessage, timeoutText } from "./rules.mjs";

const DEFINITION = {
  agents: [{ id: "lead", models: [{ providerId: "p", modelId: "m" }] }, { id: "coder", models: [{ providerId: "p", modelId: "m" }] }],
  swarms: [{ agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "coder", startOnLaunch: false }] }],
};
const FAMILIES = [{ tools: [{ id: "read" }, { id: "bash" }] }];
const plan = (tools, mode = "round-trip") => clientToolPlan({ definition: DEFINITION, tools, mode, families: FAMILIES });

test("a client tool goes to the lead by default, and to the agents it names", () => {
  const { byAgent, notes } = plan([{ name: "where", description: "Where." }, { name: "pick", parameters: { type: "object", properties: { a: { type: "string" } } }, agents: ["coder", "lead"] }]);
  assert.deepEqual(notes, []);
  assert.deepEqual(byAgent.get("lead").map((tool) => tool.name), ["where", "pick"]);
  assert.deepEqual(byAgent.get("coder"), [{ name: "pick", description: "", parameters: { type: "object", properties: { a: { type: "string" } } } }]);
  assert.deepEqual(byAgent.get("lead")[0].parameters, NO_PARAMETERS);
});

test("a tool named like an engine tool, a reserved name, a repeat, or a malformed one is left out with a note", () => {
  const { byAgent, notes } = plan([{ name: "read" }, { name: "run_code" }, { name: "mcp__a__b" }, { name: "has space" }, { name: "ok" }, { name: "ok" }, { name: "bad", parameters: { type: "array" } }, { name: "lost", agents: ["nobody"] }]);
  assert.deepEqual(byAgent.get("lead").map((tool) => tool.name), ["ok"]);
  assert.deepEqual(notes, [
    notOfferedNote("read", "the engine has a tool of that name, which wins"),
    notOfferedNote("run_code", "the engine has a tool of that name, which wins"),
    notOfferedNote("mcp__a__b", "the engine has a tool of that name, which wins"),
    notOfferedNote("has space", "its name must hold 1 to 64 letters, digits, hyphens, or underscores"),
    notOfferedNote("ok", "the client declared a tool of that name already"),
    notOfferedNote("bad", 'its parameters must be a JSON schema of type "object"'),
    notOfferedNote("lost", "its agents must be ids of the definition's agents: lead, coder"),
  ]);
});

test("with the feature off, every client tool is left out with a note", () => {
  const { byAgent, notes } = plan([{ name: "where" }], "off");
  assert.equal(byAgent.size, 0);
  assert.deepEqual(notes, ["The client tool where is not offered: this harness does not offer the client's tools (clientToolMode is off)."]);
});

test("the texts the model reads", () => {
  assert.equal(handedText("where"), "The client runs where itself; its result will come with the next message. End your turn now.");
  assert.equal(resultMessage({ tool: "where", call: "c1", text: "Paris", error: false }), "The client ran where (call c1) and returned:\nParis");
  assert.equal(resultMessage({ tool: "where", call: "c1", text: "No.", error: true }), "The client ran where (call c1) and it failed:\nNo.");
  assert.equal(timeoutText("where", 30), "The client did not answer the call to where within 30 seconds, so it did not run. Continue without its result, or call it again if it is needed.");
});
