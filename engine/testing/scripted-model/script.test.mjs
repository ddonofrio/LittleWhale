// Which step answers a chat request: routes first, then the model's queue, then the exhaustion rule.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createScript } from "./script.mjs";
import { say } from "./steps.mjs";

const request = (model, text = "hi") => ({ model, body: { model, messages: [{ role: "user", content: text }] } });

test("each request consumes the next step of its model's queue", () => {
  const script = createScript({ models: { lead: { script: [say("one"), say("two")] }, helper: { script: [say("h")] } } });
  assert.equal(script.pending("lead"), 2);
  assert.deepEqual(script.choose(request("lead")), { step: say("one"), error: null });
  assert.deepEqual(script.choose(request("helper")), { step: say("h"), error: null });
  assert.deepEqual(script.choose(request("lead")), { step: say("two"), error: null });
  assert.equal(script.pending("lead"), 0);
  assert.deepEqual(script.leftovers(), []);
});

test("a route that matches answers before the queue and consumes nothing", () => {
  const script = createScript({
    models: { lead: { script: [say("queued")] } },
    routes: [{ match: (item) => item.body.messages[0].content.includes("Summarize"), respond: say("summary") }],
  });
  assert.equal(script.choose(request("lead", "Summarize this")).step.text, "summary");
  assert.equal(script.choose(request("other", "Summarize that")).step.text, "summary");
  assert.equal(script.pending("lead"), 1);
  assert.equal(script.choose(request("lead", "Go")).step.text, "queued");
});

test("a function step decides from the request", () => {
  const script = createScript({ models: { lead: { script: [(item) => say(`echo ${item.body.messages[0].content}`)] } } });
  assert.equal(script.choose(request("lead", "x")).step.text, "echo x");
});

test("an exhausted queue answers with an error by default", () => {
  const script = createScript({ models: { lead: { script: [] } } });
  const choice = script.choose(request("lead"));
  assert.equal(choice.step, null);
  assert.equal(choice.error, 'The script of model "lead" has no step left. Add a step to its script, or start the scripted model with onExhausted: "repeat-last".');
});

test("with repeat-last, an exhausted queue repeats its last step", () => {
  const script = createScript({ models: { lead: { script: [say("a"), say("b")] } }, onExhausted: "repeat-last" });
  script.choose(request("lead"));
  script.choose(request("lead"));
  assert.equal(script.choose(request("lead")).step.text, "b");
  assert.equal(script.choose(request("lead")).step.text, "b");
  const blank = createScript({ models: { lead: {} }, onExhausted: "repeat-last" });
  assert.match(blank.choose(request("lead")).error, /has no step left/);
});

test("a model with no script is reported by name", () => {
  const script = createScript({ models: { lead: { script: [] } } });
  assert.equal(script.choose(request("ghost")).error, 'No script for model "ghost". The scripted models are: lead.');
});

test("a function that returns no step is reported", () => {
  const script = createScript({ models: { lead: { script: [() => "oops"] } } });
  assert.equal(script.choose(request("lead")).error, 'A step function of model "lead" returned "oops", not a step. Return say(), call(), fail(), or another step.');
});

test("leftovers names each model with steps left", () => {
  const script = createScript({ models: { lead: { script: [say("a"), say("b")] }, helper: { script: [say("c")] }, idle: {} } });
  script.choose(request("helper"));
  assert.deepEqual(script.leftovers(), [{ model: "lead", steps: 2 }]);
});

test("the models' limits are kept", () => {
  const script = createScript({ models: { lead: { contextWindow: 32000, maxOutput: 4096 }, helper: {} } });
  assert.deepEqual(script.models(), [
    { id: "lead", contextWindow: 32000, maxOutput: 4096 },
    { id: "helper", contextWindow: null, maxOutput: null },
  ]);
  assert.equal(script.contextWindow("lead"), 32000);
  assert.equal(script.contextWindow("ghost"), null);
});

test("a script with a wrong option is refused", () => {
  assert.throws(() => createScript({ models: {}, onExhausted: "loop" }), /onExhausted must be "error" or "repeat-last"/);
  assert.throws(() => createScript({ models: { lead: { script: say("a") } } }), /The script of model "lead" must be an array of steps/);
  assert.throws(() => createScript({ models: {}, routes: [{ respond: say("a") }] }), /Route 0 needs a match function and a respond step/);
});
