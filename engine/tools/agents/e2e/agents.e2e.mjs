// The agents family's own tools through the public API: set_model and set_reasoning_effort refuse what the agent
// does not have, and a swarm that does not let agents switch keeps both from them. Launching and messaging are
// tested with the subagents and agent-messaging features.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["agent-definition", "subagents", "agent-messaging"];

const MODELS = [{ providerId: "scripted", modelId: "lead" }, { providerId: "scripted", modelId: "big" }];

test("set_model lists the agent's models and refuses one it does not have, naming those it has", async (t) => {
  covers(t, "tool.set_model:unknown-model");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["set_model"], models: MODELS }, { id: "big" }],
    script: { lead: [call("set_model", { model: "huge" }), say("Kept.")] },
  });
  await h.send("Switch.");
  const tool = h.requests()[0].body.tools.find((item) => item.function.name === "set_model");
  assert.match(tool.function.description, /Your models:\nlead: lead \(lw-scripted\) \[current\]\nbig: big \(lw-scripted\)$/);
  assert.equal(toolResults(h.requests()[1]).at(-1).text, 'Error: "huge" is not one of your models: lead, big.');
});

test("set_reasoning_effort refuses a level the current model does not offer", async (t) => {
  covers(t, "tool.set_reasoning_effort:unknown-level");
  const h = await harness(t, { features: FEATURES, agents: [{ tools: ["set_reasoning_effort"] }], script: [call("set_reasoning_effort", { effort: "extreme" }), say("Kept.")] });
  await h.send("Think harder.");
  assert.match(toolResults(h.requests()[1]).at(-1).text, /Your current model has no reasoning levels to choose from\.|"extreme" is not a level of your current model/);
});

test("a swarm that does not let agents switch keeps set_model and set_reasoning_effort from them", async (t) => {
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["set_model", "set_reasoning_effort", "list_agents"], models: MODELS }, { id: "big" }],
    swarm: { switchModel: false, switchEffort: false },
    script: { lead: [say("Ok.")] },
  });
  await h.send("Hi.");
  assert.deepEqual(toolNames(h.requests()[0]), ["list_agents"]);
  assert.ok(h.node.notes.some((note) => note.startsWith("The tool set_reasoning_effort is not offered to Lead: its swarm does not let agents set their own reasoning effort")), h.node.notes.join("\n"));
});
