// A node's turns through the public API: the answer and its fields, the events of a turn, the provider key's way
// through the gateway, the stream, sends in order, and how a cut or failed turn is answered.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { call, covers, fail, harness, say, SCRIPTED, test } from "../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["turn-lifecycle"];

test("a text turn answers with its text, and the node goes idle, working, then idle", async (t) => {
  covers(t, "preset:littlewhale");
  const h = await harness(t, { features: FEATURES, script: [say("Hello from the lead.")] });
  assert.equal(h.node.status, "idle");
  const answer = await h.send("Say hello.");
  assert.deepEqual(answer, {
    text: "Hello from the lead.",
    error: false,
    stopped: false,
    interrupted: false,
    reason: "completed",
    session: h.node.session,
    usage: answer.usage,
    cost: null,
  });
  assert.equal(h.node.session, answer.session);
  assert.deepEqual(h.eventsOf("status").map((event) => event.status), ["working", "idle"]);
  const types = h.sessionEvents().map((event) => event.type);
  assert.ok(types.indexOf("turn/start") < types.indexOf("assistant/message"));
  assert.ok(types.indexOf("assistant/message") < types.indexOf("turn/end"));
  for (const event of h.eventsOf("session")) assert.equal(typeof event.at, "number");
  h.model.assertDone();
});

test("the provider key reaches the model through the gateway, and neither the patch nor the runtime holds it", async (t) => {
  const h = await harness(t, { features: FEATURES, script: [say("Done.")] });
  await h.send("Go.");
  const [request] = h.requests();
  assert.equal(request.authorization, `Bearer ${SCRIPTED.key}`);
  const patch = await readFile(join(h.home, "nodes", h.node.id, "patch.cordis.yml"), "utf8");
  assert.ok(!patch.includes(SCRIPTED.key), "the patch file holds the key");
  assert.match(patch, /littlewhale-gateway|LITTLEWHALE_GATEWAY_KEY/);
  // The runtime's environment is checked by the host before the child starts; the patch names only the gateway's key variable.
  const route = JSON.parse(patch).find((row) => row.id === "llm-pi-ai").config.providers["lw-scripted"];
  assert.equal(route.apiKeyEnv, "LITTLEWHALE_GATEWAY_KEY");
  assert.match(route.baseURL, /^http:\/\/127\.0\.0\.1:\d+\/[\w-]+\/scripted$/);
});

test("reasoning and text stream before the answer resolves", async (t) => {
  const h = await harness(t, { features: FEATURES, script: [say("A streamed answer.", { reasoning: "Thinking first.", chunkSize: 4, delayMs: 5 })] });
  let resolvedAt = null;
  const answer = await h.send("Stream.").then((value) => {
    resolvedAt = h.events.length;
    return value;
  });
  const streamed = h.events.slice(0, resolvedAt).filter((event) => event.type === "stream");
  const text = (kind) => streamed.filter((event) => event.kind === kind).map((event) => event.text).join("");
  assert.equal(text("reasoning"), "Thinking first.");
  assert.equal(text("text"), "A streamed answer.");
  assert.equal(streamed[0].kind, "start");
  // The stream's closing event and the answer travel apart, so on a busy machine either may come first.
  await h.seen("stream", (event) => event.kind === "end");
  assert.equal(h.eventsOf("stream").at(-1).kind, "end");
  assert.equal(answer.text, "A streamed answer.");
});

test("two sends without waiting are answered in order, each by its own turn when messages wait for the next turn", async (t) => {
  const h = await harness(t, { features: FEATURES, options: { "turn-lifecycle": { incomingMessages: "next-turn" } }, script: [say("First answer.", { delayMs: 20, chunkSize: 3 }), say("Second answer.")] });
  const order = [];
  const first = h.send("One.").then((answer) => order.push(answer.text));
  const second = h.send("Two.").then((answer) => order.push(answer.text));
  await Promise.all([first, second]);
  assert.deepEqual(order, ["First answer.", "Second answer."]);
  const requests = h.requests();
  assert.equal(requests.length, 2);
  assert.match(JSON.stringify(requests[1].body.messages), /First answer\./);
});

test("the usage of an answer is what the provider reported, summed over the turn's steps", async (t) => {
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["read"] }],
    files: { "a.txt": "x" },
    script: [
      call("read", { file_path: "a.txt" }, { usage: { prompt_tokens: 120, completion_tokens: 7 } }),
      say("Read it.", { usage: { prompt_tokens: 150, completion_tokens: 3 } }),
    ],
  });
  const answer = await h.send("Read a.txt.");
  assert.deepEqual(answer.usage, { input: 270, output: 10, cached: 0 });
});

test("a turn cut by the token limit ends with reason max-tokens", async (t) => {
  const h = await harness(t, { features: FEATURES, script: [say("Half an ans", { finish: "length" })] });
  const answer = await h.send("Write a lot.");
  assert.equal(answer.reason, "max-tokens");
  assert.equal(answer.error, false);
  assert.equal(answer.text, "Half an ans");
});

test("a provider error that is not retried answers with error true and a sentence", async (t) => {
  const h = await harness(t, { features: FEATURES, script: [fail(400, { message: "The model does not exist." })] });
  const answer = await h.send("Hello?");
  assert.equal(answer.error, true);
  assert.equal(answer.reason, "error");
  assert.match(answer.text, /^The model request failed.*The model does not exist\.$/);
  assert.equal(h.node.status, "idle");
});
