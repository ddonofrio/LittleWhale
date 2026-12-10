// The workflow family through the public API, on the scripted model: the lead runs a workflow script or a Ralph
// loop, and the children those start, which run on the lead's preset and model, are answered by routes.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";
import { answered, userText } from "./children.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["agent-definition", "subagents", "agent-messaging"];

/** A child that answers a workflow's `agent()` call with a fixed word, and repeats the word it was given. */
const ECHO = { match: (request) => /CHILD-TASK/.test(userText(request)), respond: (request) => say(/two/.test(userText(request)) ? "kelp two" : "kelp one") };

/** A Ralph worker that reports `status` through structured_output. */
function worker(marker, status) {
  const report = status === "complete" ? { status, summary: "made it", evidence: ["notes.txt exists"], nextSteps: [], blocker: "" } : { status, summary: "more to do", evidence: [], nextSteps: ["go on"], blocker: "" };
  return { match: (request) => userText(request).includes(marker), respond: (request) => (answered(request) ? say("Reported.") : call("structured_output", report)) };
}

/** Run the lead through `calls` with `tools`; resolve with the harness and each tool result's text. */
async function lead(t, calls, { tools = ["workflow", "ralph", "structured_output"], routes = [ECHO] } = {}) {
  const h = await harness(t, { features: FEATURES, agents: [{ tools }], routes, script: [...calls, say("Done.")] });
  await h.send("Run the workflow.");
  return { h, texts: toolResults(h.requests().at(-1)).map((result) => result.text) };
}

const META = { name: "fan-out", description: "Ask two children." };

test("workflow runs a script that starts children and returns what they said", async (t) => {
  covers(t, "tool.workflow:valid");
  const { h, texts } = await lead(t, [call("workflow", { meta: META, script: "const a = await agent('CHILD-TASK one'); return { a };" })]);
  assert.equal(texts[0], 'workflow "fan-out" completed (1 agent).\nReturn value:\n{\n  "a": "kelp one"\n}');
  assert.deepEqual(toolNames(h.requests()[0]).sort(), ["ralph", "workflow"]);
});

test("workflow hands its args to the script", async (t) => {
  covers(t, "tool.workflow:args");
  const { texts } = await lead(t, [call("workflow", { meta: META, script: "return await parallel([() => agent('CHILD-TASK one'), () => agent('CHILD-TASK ' + args.word)]);", args: { word: "two" } })]);
  assert.match(texts[0], /\[\n  "kelp one",\n  "kelp two"\n\]$/);
});

test("workflow runs in the background as a job the job tools read, and only for an agent that has them", async (t) => {
  covers(t, "tool.workflow:background");
  const { h, texts } = await lead(
    t,
    [
      call("workflow", { meta: META, script: "return await agent('CHILD-TASK one');", run_in_background: true }),
      (request) => call("job_output", { job_id: / as job (\S+)\./.exec(toolResults(request).at(-1).text)[1], wait: true }),
    ],
    { tools: ["workflow", "job_output"] },
  );
  assert.match(texts[0], /^workflow "fan-out" started in the background as job workflow-[0-9a-f]+\. /);
  assert.match(texts[1], /kelp one/);
  const schema = h.requests()[0].body.tools.find((tool) => tool.function.name === "workflow").function.parameters;
  assert.ok(schema.properties.run_in_background);

  const { h: alone } = await lead(t, [], { tools: ["workflow"] });
  assert.equal(alone.requests()[0].body.tools.find((tool) => tool.function.name === "workflow").function.parameters.properties.run_in_background, undefined);
});

test("workflow without its meta comes back as an error naming it", async (t) => {
  covers(t, "tool.workflow:invalid-arguments");
  const { texts } = await lead(t, [call("workflow", { script: "return 1" })]);
  assert.equal(texts[0], 'Error: invalid arguments: missing required property "meta"');
});

test("a script that does not parse, or throws, comes back as an error saying why", async (t) => {
  covers(t, "tool.workflow:failure");
  const { texts } = await lead(t, [call("workflow", { meta: META, script: "return (" }), call("workflow", { meta: META, script: "throw new Error('no kelp');" })]);
  assert.match(texts[0], /^Error: workflow script does not parse: SyntaxError: /);
  assert.match(texts[1], /^Error: workflow run failed: Error: no kelp/);
});

test("a workflow script reaches no file, process, network, or timer: only its children do work", async (t) => {
  covers(t, "tool.workflow:boundary");
  const { texts } = await lead(t, [call("workflow", { meta: META, script: "return [typeof process, typeof require, typeof fetch, typeof setTimeout];" })]);
  assert.match(texts[0], /\[\n  "undefined",\n  "undefined",\n  "undefined",\n  "undefined"\n\]$/);
});

test("ralph runs fresh workers until one reports the objective complete", async (t) => {
  covers(t, "tool.ralph:valid");
  const { texts } = await lead(t, [call("ralph", { objective: "RALPH-DONE write notes.txt" })], { routes: [worker("RALPH-DONE", "complete")] });
  assert.match(texts[0], /^Ralph worker reported completion after 1 round\.\nFinal report:\n/);
  assert.match(texts[0], /"summary": "made it"/);
});

test("ralph is not offered to an agent without structured_output", async (t) => {
  covers(t, "tool.ralph:valid");
  const { h } = await lead(t, [], { tools: ["workflow", "ralph"] });
  assert.deepEqual(toolNames(h.requests()[0]), ["workflow"]);
});

test("ralph with an empty objective comes back as an error", async (t) => {
  covers(t, "tool.ralph:invalid-arguments");
  const { texts } = await lead(t, [call("ralph", { objective: "" })]);
  assert.equal(texts[0], "Error: invalid arguments: Ralph objective must be a non-empty string");
});

test("a Ralph round whose worker never reports ends the loop with an error", async (t) => {
  covers(t, "tool.ralph:failure");
  const silent = { match: (request) => userText(request).includes("RALPH-MUTE"), respond: say("I will not report.") };
  const { texts } = await lead(t, [call("ralph", { objective: "RALPH-MUTE write notes.txt" })], { routes: [silent] });
  assert.match(texts[0], /^Error: Ralph round 1 child failed before producing a structured report\./);
});

test("ralph stops at its round limit, and a limit above the ceiling is refused", async (t) => {
  covers(t, "tool.ralph:limits");
  const { texts } = await lead(t, [call("ralph", { objective: "RALPH-MORE keep going", maxRounds: 2 }), call("ralph", { objective: "RALPH-MORE keep going", maxRounds: 1000 })], { routes: [worker("RALPH-MORE", "continue")] });
  assert.match(texts[0], /^Ralph reached its 2 rounds limit; the worker reported work remaining\./);
  assert.equal(texts[1], "Error: invalid arguments: Ralph maxRounds 1000 exceeds the deployment ceiling 64");
});
