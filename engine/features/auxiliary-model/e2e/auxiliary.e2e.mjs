// The auxiliary-model feature through the public API, on the scripted model, with a test feature standing in for
// the features that make auxiliary requests: a set model, the agent's own model, and Kilo Code's pick.
import assert from "node:assert/strict";
import { covers, harness, say, test } from "../../../testing/index.mjs";

/** A feature whose plugin answers the auxiliary route over a command. */
const consumer = {
  id: "auxiliary-fixture",
  title: "Auxiliary fixture",
  summary: "Asks the auxiliary model service for a route.",
  options: [],
  behaviors: [],
  compile: () => ({ root: [{ id: "littlewhale-auxiliary-fixture", name: new URL("./fixture-plugin.mjs", import.meta.url).href, config: {} }] }),
};

/** A lead whose models are `models`, answered by the scripted model whatever the model. */
const on = (t, auxiliaryModel, models = [{ providerId: "scripted", modelId: "lead" }]) =>
  harness(t, {
    agents: [{ models }],
    features: ["auxiliary-model", consumer],
    options: { "auxiliary-model": { auxiliaryModel } },
    script: [],
    routes: [{ match: () => true, respond: say("Done.") }],
  });

test("with an auxiliary model set, auxiliary requests go to it and the agent's do not", async (t) => {
  covers(t, "auxiliary-model#set-model-used", "auxiliary-model.auxiliaryModel:set");
  const h = await on(t, "scripted/tiny-helper");
  await h.send("Hello.");
  assert.deepEqual(await h.node.command("auxiliary-route"), { provider: "lw-scripted", model: "tiny-helper", source: "harness" });
  assert.deepEqual(h.model.requests.map((request) => request.model), ["lead"]);
});

test("with no auxiliary model, auxiliary requests go to the calling agent's current model", async (t) => {
  covers(t, "auxiliary-model#unset-uses-agent", "auxiliary-model.auxiliaryModel:empty");
  const h = await on(t, "");
  await h.send("Hello.");
  assert.deepEqual(await h.node.command("auxiliary-route"), { provider: "lw-scripted", model: "lead", source: "agent" });
});

test("with auto, an agent model whose id names Gemini Flash is picked", async (t) => {
  covers(t, "auxiliary-model#auto-picks-flash");
  const h = await on(t, "auto", [{ providerId: "scripted", modelId: "lead" }, { providerId: "scripted", modelId: "gemini-2.5-flash" }]);
  await h.send("Hello.");
  assert.deepEqual(await h.node.command("auxiliary-route"), { provider: "lw-scripted", model: "gemini-2.5-flash", source: "harness" });
});
