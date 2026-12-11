// The real DeepSeek Harness runtime accepts the scripted model as an OpenAI Chat Completions provider: it starts
// `dsh --profile sdk` through the SDK client, as web/runtime/runner.mjs does, with a patch that adds an `llm-pi-ai`
// route of `api: "openai-completions"` pointing at the scripted model.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { call, callRaw, overflow, say, startScriptedModel, toolNames, toolResults } from "../index.mjs";

const VENDOR = fileURLToPath(new URL("../../../../vendor/deepseek/", import.meta.url));
const SDK_CLIENT = join(VENDOR, "packages/sdk/client/lib/index.js");
const DSH_BIN = join(VENDOR, "apps/cli/lib/bin.js");
/** The route name, model id, and key the runtime uses to reach the scripted model. */
const ROUTE = "scripted";
const MODEL = "lead";
const KEY = "sk-scripted";

/**
 * Start a scripted model with `script` and a DeepSeek Harness runtime that reaches it, run `prompt` in a new
 * session, and give `check` the run's result, its session events, and the scripted model. Everything is closed and
 * every temporary folder removed afterwards.
 */
async function runTurn(script, prompt, check) {
  const { DeepSeekHarness } = await import(SDK_CLIENT);
  const folder = await mkdtemp(join(tmpdir(), "lw-scripted-e2e-"));
  const model = await startScriptedModel({ models: { [MODEL]: { contextWindow: 32000, maxOutput: 4096, script } }, apiKey: KEY });
  const patch = join(folder, "scripted.cordis.patch.yml");
  const route = { api: "openai-completions", baseURL: model.baseURL, apiKeyEnv: "LITTLEWHALE_SCRIPTED_KEY", models: [{ id: MODEL, contextWindow: 32000, maxTokens: 4096 }] };
  // JSON is YAML.
  await writeFile(patch, JSON.stringify([{ id: "llm-pi-ai", config: { providers: { [ROUTE]: route } } }]));
  const dsh = new DeepSeekHarness({
    dshBin: DSH_BIN,
    profile: "sdk",
    patches: [patch],
    dshHome: join(folder, "dsh"),
    cwd: folder,
    processCwd: folder,
    provider: ROUTE,
    model: MODEL,
    env: { ...process.env, LITTLEWHALE_SCRIPTED_KEY: KEY, DSH_PERMISSION_MODE: "workspace-write" },
    initializeTimeoutMs: 60_000,
  });
  try {
    const events = [];
    const result = await dsh.session().run(prompt, {
      onNotification: (notification) => {
        if (notification.method === "session.event" && notification.params?.event) events.push(notification.params.event);
      },
    });
    await check({ result, events, model });
  } finally {
    await dsh.close().catch(() => {});
    await model.close();
    await rm(folder, { recursive: true, force: true });
  }
}

/** The data of the session's turn/end event. */
const turnEnd = (events) => events.findLast((event) => event.type === "turn/end")?.data;

test("a text turn returns the scripted text", async () => {
  await runTurn([say("Hello from the script.")], "Say hello.", ({ result, model }) => {
    assert.equal(result.finishReason, "completed");
    assert.equal(result.finalResponse, "Hello from the script.");
    const [request] = model.requestsFor(MODEL);
    assert.equal(request.authorization, `Bearer ${KEY}`);
    assert.equal(request.body.stream, true);
    model.assertDone();
  });
});

test("a reasoning answer reaches the runtime as reasoning before the text", async () => {
  await runTurn([say("The answer.", { reasoning: "Thinking it over." })], "Think, then answer.", ({ result, events, model }) => {
    assert.equal(result.finalResponse, "The answer.");
    const message = events.find((event) => event.type === "assistant/message").data.message;
    assert.deepEqual(message.content.map(({ type, text }) => ({ type, text })), [
      { type: "reasoning", text: "Thinking it over." },
      { type: "text", text: "The answer." },
    ]);
    model.assertDone();
  });
});

test("a scripted todo_write call runs, and its result reaches the model in the next request", async () => {
  const script = [call("todo_write", { todos: [{ content: "Write the file", status: "in_progress" }] }, { id: "call_todo" }), say("Planned.")];
  await runTurn(script, "Plan the work.", ({ result, events, model }) => {
    assert.equal(result.finalResponse, "Planned.");
    const [first, second] = model.requestsFor(MODEL);
    assert.ok(toolNames(first).includes("todo_write"));
    const toolResult = events.find((event) => event.type === "tool/result").data.message;
    assert.equal(toolResult.isError, false);
    assert.deepEqual(toolResults(second), [{ id: "call_todo", text: "Updated todo list: 0 pending, 1 in progress, 0 completed." }]);
    model.assertDone();
  });
});

test("a tool call with broken JSON arguments ends the turn with MALFORMED_RESPONSE, unretried", async () => {
  await runTurn([callRaw("todo_write", '{"todos": [')], "Plan the work.", ({ result, events, model }) => {
    assert.equal(result.finishReason, "error");
    assert.deepEqual(turnEnd(events).reason, {
      kind: "error",
      error: { code: "MALFORMED_RESPONSE", message: 'Tool call "todo_write": Unexpected end of JSON input\n\nReceived arguments:\n{"todos": [' },
    });
    assert.equal(events.some((event) => event.type === "tool/call"), false);
    assert.equal(model.requestsFor(MODEL).length, 1);
    model.assertDone();
  });
});

test("a context overflow is retried twice, then ends the turn with CONTEXT_WINDOW_EXCEEDED", async () => {
  await runTurn([overflow(), overflow(), overflow()], "Read everything.", ({ result, events, model }) => {
    assert.equal(result.finishReason, "error");
    const { error } = turnEnd(events).reason;
    assert.equal(error.code, "CONTEXT_WINDOW_EXCEEDED");
    assert.equal(error.status, 400);
    assert.match(error.message, /^400: .*"code":"context_length_exceeded"/);
    assert.match(error.message, /This model's maximum context length is 32000 tokens/);
    assert.equal(events.filter((event) => event.type === "llm/retry").length, 2);
    assert.equal(model.requestsFor(MODEL).length, 3);
    model.assertDone();
  });
});
