// The Workflow Creator Wizard's rules and its API, with the provider and the runtime replaced by stand-ins.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { WIZARD } from "../builtins.mjs";
import { MIN_CONTEXT, firstContext, firstMessage, modelProblems, sourceFolder, wizardApi, wizardRun } from "../wizard-api.mjs";

const SOURCE = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const PROVIDER = { id: "11111111-1111-4111-8111-111111111111", kind: "custom", name: "Local", baseURL: "http://localhost:1/v1", api: "openai" };

test("a model needs a context window of 100K tokens and tool calls", () => {
  assert.equal(MIN_CONTEXT, 100000);
  assert.deepEqual(modelProblems({ contextWindow: 128000, tools: true }), []);
  assert.match(modelProblems({ contextWindow: 32768, tools: true })[0], /32,768 tokens; the wizard needs at least 100,000/);
  assert.match(modelProblems({ contextWindow: null, tools: true })[0], /unknown/);
  assert.match(modelProblems({ contextWindow: 200000, tools: false })[0], /does not call tools/);
  assert.match(modelProblems({ contextWindow: 200000, tools: null, reason: "HTTP 500" })[0], /could not be confirmed\. HTTP 500/);
});

test("the wizard works only in LittleWhale's source folder", async () => {
  assert.deepEqual(await sourceFolder(SOURCE), { folder: SOURCE });
  assert.match((await sourceFolder("relative/path")).error, /absolute/);
  assert.match((await sourceFolder(join(SOURCE, "missing"))).error, /does not exist/);
  assert.match((await sourceFolder(join(SOURCE, "web"))).error, /LittleWhale's source/);
});

test("the first message is what the user asked; how to finish goes to the agent only", () => {
  assert.equal(firstMessage({ goal: " Compare agents ", description: "Same task, three agents." }), "**Compare agents**\n\nSame task, three agents.");
  const context = firstContext({ id: "w1", folder: SOURCE, url: "http://127.0.0.1:5173", model: { name: "Qwen", providerId: "p", modelId: "q" } });
  assert.match(context, /http:\/\/127\.0\.0\.1:5173\/api\/wizard\/w1\/finish/);
  assert.match(context, /Wizard id: w1/);
});

test("the wizard's run is the one in progress, else the latest", () => {
  const mine = (id, status) => ({ id, status, workflowId: WIZARD.workflowId });
  assert.equal(wizardRun([]), null);
  assert.equal(wizardRun([mine("a", "finished"), { id: "x", status: "running", workflowId: "other" }]).id, "a");
  assert.equal(wizardRun([mine("a", "finished"), mine("b", "running")]).id, "b");
});

/** The wizard API over a fake provider and a stand-in for the runs API that records what it is asked. */
function fakeWizard({ model, refuse = null, keep = null }) {
  const saved = { model: null, workflows: [{ id: "22222222-2222-4222-8222-222222222222" }] };
  const runs = [];
  const asked = [];
  const runsApi = {
    readRuns: async () => runs,
    readLogGroups: async () => [],
    readEnvironments: async () => [],
    activityOf: () => ({}),
    launch: async (body) => {
      asked.push(["launch", body]);
      if (refuse) return refuse;
      if (runs.some((run) => run.workflowId === body.workflowId && run.status === "running")) return { status: 409, error: "busy" };
      const run = { id: "44444444-4444-4444-8444-444444444444", workflowId: body.workflowId, status: "running", messages: [], outcome: null };
      runs.push(run);
      return { status: 201, run };
    },
    message: async (id, text, context) => {
      asked.push(["message", id, text, context]);
      return { status: 200, run: runs.find((run) => run.id === id) };
    },
    setOutcome: async (id, outcome) => {
      const run = runs.find((item) => item.id === id);
      run.outcome = outcome;
      return { status: 200, run };
    },
  };
  const handle = wizardApi({
    json: (res, status, value) => Object.assign(res, { status, value }),
    readJson: async (req) => req.body ?? null,
    runs: runsApi,
    readProviders: async () => [PROVIDER],
    readWorkflows: async () => saved.workflows,
    setWizardModel: async (value) => keep ?? { options: { model: (saved.model = value) } },
    check: async () => ({ online: true, models: [model] }),
    probe: async () => ({ tools: true, contextWindow: null, reason: null }),
  });
  const call = async (method, path, body) => {
    const res = {};
    await handle({ method, body }, res, path);
    return res;
  };
  return { call, asked, saved, runs };
}

test("a wizard launches the Workflow Wizard workflow as a run, and finishes on a workflow that exists", async () => {
  const wizard = fakeWizard({ model: { id: "qwen3", name: "Qwen3", vendor: "Qwen", contextWindow: 131072, tools: null } });
  const checked = await wizard.call("POST", "/api/wizard/check", { providerId: PROVIDER.id, modelId: "qwen3" });
  assert.equal(checked.value.ok, true);
  assert.equal(checked.value.tools, true);
  const started = await wizard.call("POST", "/api/wizard", { providerId: PROVIDER.id, modelId: "qwen3", folder: SOURCE, goal: "Compare agents", description: "Same task." });
  assert.equal(started.status, 201);
  assert.equal(wizard.saved.model.modelId, "qwen3");
  const [[, launched], [, runId, text, context]] = wizard.asked;
  assert.equal(launched.workflowId, WIZARD.workflowId);
  assert.deepEqual(launched.environment, { name: "LittleWhale source", folder: SOURCE });
  assert.deepEqual(launched.logGroup, { name: "Workflow Wizard" });
  assert.equal(text, "**Compare agents**\n\nSame task.");
  assert.match(context, new RegExp(`/api/wizard/${runId}/finish`));
  // A second wizard waits for the first to end.
  assert.equal((await wizard.call("POST", "/api/wizard", { providerId: PROVIDER.id, modelId: "qwen3", folder: SOURCE, goal: "Other" })).status, 409);
  assert.equal((await wizard.call("GET", "/api/wizard")).value.run.id, runId);
  // Finishing names a workflow that exists.
  assert.equal((await wizard.call("POST", `/api/wizard/${runId}/finish`, { workflowId: "33333333-3333-4333-8333-333333333333" })).status, 404);
  assert.equal((await wizard.call("POST", `/api/wizard/${runId}/finish`, { workflowId: "22222222-2222-4222-8222-222222222222" })).status, 200);
  assert.deepEqual(wizard.runs[0].outcome, { workflowId: "22222222-2222-4222-8222-222222222222" });
});

test("a launch refused for its model says why, and a model that cannot be kept stops the start", async () => {
  const model = { id: "qwen3", name: "Qwen3", vendor: "Qwen", contextWindow: 131072, tools: true };
  const start = { providerId: PROVIDER.id, modelId: "qwen3", folder: SOURCE, goal: "Compare agents" };
  const needsModel = { status: 409, error: "Workflow Wizard has agents without a model (Workflow Wizard). Choose the model they run on.", needsModel: true, agents: ["Workflow Wizard"] };
  const refused = await fakeWizard({ model, refuse: needsModel }).call("POST", "/api/wizard", start);
  assert.deepEqual([refused.status, refused.value.error], [409, needsModel.error]);
  const unkept = fakeWizard({ model, keep: { error: "The model is not well formed." } });
  const answer = await unkept.call("POST", "/api/wizard", start);
  assert.deepEqual([answer.status, answer.value.error], [400, "The model is not well formed."]);
  assert.deepEqual(unkept.asked, [], "nothing is launched");
});

test("a model with a small window does not start a wizard", async () => {
  const wizard = fakeWizard({ model: { id: "tiny", name: "Tiny", vendor: "Other", contextWindow: 8192, tools: true } });
  const checked = await wizard.call("POST", "/api/wizard/check", { providerId: PROVIDER.id, modelId: "tiny" });
  assert.equal(checked.value.ok, false);
  const started = await wizard.call("POST", "/api/wizard", { providerId: PROVIDER.id, modelId: "tiny", folder: SOURCE, goal: "Compare agents" });
  assert.equal(started.status, 400);
  assert.match(started.value.error, /8,192 tokens/);
  assert.deepEqual(wizard.asked, []);
});
