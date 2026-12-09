// The Workflow Creator Wizard's rules and its API, with the provider and the runtime replaced by stand-ins.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { MIN_CONTEXT, firstMessage, modelProblems, sourceFolder, wizardApi } from "../wizard-api.mjs";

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

test("the first message carries the goal, the description, and how to finish", () => {
  const text = firstMessage({ id: "w1", goal: "Compare agents", description: "Same task, three agents.", folder: SOURCE, url: "http://127.0.0.1:5173", model: { name: "Qwen", providerId: "p", modelId: "q" } });
  assert.match(text, /^Workflow goal: Compare agents\n\nDescription:\nSame task, three agents\./);
  assert.match(text, /http:\/\/127\.0\.0\.1:5173\/api\/wizard\/w1\/finish/);
});

/** The wizard API over a temporary home, a fake provider, and a runtime that answers what it is told. */
async function fakeWizard({ model }) {
  const home = await mkdtemp(join(tmpdir(), "littlewhale-wizard-"));
  const sent = [];
  let answer = null;
  const saved = { model: null, workflows: [{ id: "22222222-2222-4222-8222-222222222222" }] };
  let queue = Promise.resolve();
  const handle = wizardApi({
    home,
    readJson: async (req) => req.body ?? null,
    json: (res, status, value) => Object.assign(res, { status, value }),
    writeState: async (file, value) => {
      const { writeFile } = await import("node:fs/promises");
      await writeFile(file, JSON.stringify(value));
    },
    serialize: (task) => (queue = queue.then(task)),
    readProviders: async () => [PROVIDER],
    readWorkflows: async () => saved.workflows,
    runtimeContext: async () => ({}),
    setWizardModel: async (value) => (saved.model = value),
    check: async () => ({ online: true, models: [model] }),
    probe: async () => ({ tools: true, contextWindow: null, reason: null }),
    createRunnerFn: ({ onAnswer }) => {
      answer = onAnswer;
      return { send: (run, node, text) => sent.push({ run, node, text }), close: async () => {}, busy: () => false, activityOf: () => ({}), closeAll: async () => {} };
    },
  });
  const call = async (method, path, body) => {
    const res = {};
    await handle({ method, body }, res, path);
    return res;
  };
  return { call, sent, saved, answer: (...args) => answer(...args), cleanup: () => rm(home, { recursive: true, force: true }) };
}

test("a wizard starts on a model that can run it, talks with the user, and finishes on a workflow", async () => {
  const wizard = await fakeWizard({ model: { id: "qwen3", name: "Qwen3", vendor: "Qwen", contextWindow: 131072, tools: null } });
  try {
    const checked = await wizard.call("POST", "/api/wizard/check", { providerId: PROVIDER.id, modelId: "qwen3" });
    assert.equal(checked.value.ok, true);
    assert.equal(checked.value.tools, true);
    const started = await wizard.call("POST", "/api/wizard", { providerId: PROVIDER.id, modelId: "qwen3", folder: SOURCE, goal: "Compare agents", description: "Same task." });
    assert.equal(started.status, 201);
    const { session } = started.value;
    assert.equal(session.status, "working");
    assert.equal(wizard.saved.model.modelId, "qwen3");
    assert.equal(wizard.sent[0].run.workflow.nodes[0].harnessId, "1e0a0000-0000-4000-8000-000000000003");
    assert.match(wizard.sent[0].text, /Workflow goal: Compare agents/);
    // A second wizard waits for the first to end.
    assert.equal((await wizard.call("POST", "/api/wizard", { providerId: PROVIDER.id, modelId: "qwen3", folder: SOURCE, goal: "Other" })).status, 409);
    // The user cannot write while the agent works; once it asks, the user answers.
    assert.equal((await wizard.call("POST", `/api/wizard/${session.id}/messages`, { text: "Hi" })).status, 409);
    await wizard.answer(session.id, "wizard", { text: "Which models?", error: false, sessionId: "s1" });
    let current = (await wizard.call("GET", "/api/wizard")).value.session;
    assert.equal(current.status, "waiting");
    assert.equal(current.sessionId, "s1");
    assert.equal((await wizard.call("POST", `/api/wizard/${session.id}/messages`, { text: "Qwen only" })).status, 200);
    assert.equal(wizard.sent.at(-1).text, "Qwen only");
    assert.equal(wizard.sent.at(-1).run.sessions.wizard, "s1");
    // Finishing names a workflow that exists.
    assert.equal((await wizard.call("POST", `/api/wizard/${session.id}/finish`, { workflowId: "33333333-3333-4333-8333-333333333333" })).status, 404);
    assert.equal((await wizard.call("POST", `/api/wizard/${session.id}/finish`, { workflowId: "22222222-2222-4222-8222-222222222222" })).status, 200);
    await wizard.answer(session.id, "wizard", { text: "Done: created …", error: false, sessionId: "s1" });
    current = (await wizard.call("GET", "/api/wizard")).value.session;
    assert.equal(current.status, "finished");
    assert.equal(current.workflowId, "22222222-2222-4222-8222-222222222222");
    assert.equal(current.messages.at(-1).text, "Done: created …");
  } finally {
    await wizard.cleanup();
  }
});

test("a model with a small window does not start a wizard", async () => {
  const wizard = await fakeWizard({ model: { id: "tiny", name: "Tiny", vendor: "Other", contextWindow: 8192, tools: true } });
  try {
    const checked = await wizard.call("POST", "/api/wizard/check", { providerId: PROVIDER.id, modelId: "tiny" });
    assert.equal(checked.value.ok, false);
    const started = await wizard.call("POST", "/api/wizard", { providerId: PROVIDER.id, modelId: "tiny", folder: SOURCE, goal: "Compare agents" });
    assert.equal(started.status, 400);
    assert.match(started.value.error, /8,192 tokens/);
    assert.deepEqual(wizard.sent, []);
  } finally {
    await wizard.cleanup();
  }
});
