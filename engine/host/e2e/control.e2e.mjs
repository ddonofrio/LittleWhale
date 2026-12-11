// Controlling a working node through the public API: steering the lead, stopping it, and interrupting every agent.
import assert from "node:assert/strict";
import { EngineError } from "../../index.mjs";
import { call, harness, hang, lastUserText, say, test } from "../../testing/index.mjs";

test("a steered message is in the model's next request of the same turn", async (t) => {
  // The model's first answer is held until the message has been steered in, so the lead is working when it arrives.
  const steered = Promise.withResolvers();
  const h = await harness(t, {
    agents: [{ tools: ["read"] }],
    files: { "a.txt": "x" },
    script: [call("read", { file_path: "a.txt" }, { until: () => steered.promise }), say("Noted.")],
  });
  const answered = h.send("Read a.txt.");
  await h.requested(1);
  assert.equal(await h.node.steer("lead", "Also mention the colour blue."), true);
  steered.resolve();
  const answer = await answered;
  assert.equal(answer.text, "Noted.");
  const [, second] = h.requests();
  assert.match(JSON.stringify(second.body.messages), /Also mention the colour blue\./);
  const turns = h.sessionEvents().filter((event) => event.type === "turn/start");
  assert.equal(turns.length, 1);
});

test("steering an agent that is not working resolves false", async (t) => {
  const h = await harness(t, { script: [] });
  assert.equal(await h.node.steer("lead", "Hello?"), false);
});

test("stopping the lead during a hanging stream ends the turn as stopped, and the next send carries the conversation", async (t) => {
  const h = await harness(t, { script: [hang(), say("Back again.")] });
  const answered = h.send("Start something long.");
  await h.requested(1);
  assert.equal(await h.node.stop("lead"), true);
  const answer = await answered;
  assert.equal(answer.reason, "stopped");
  assert.equal(answer.stopped, true);
  assert.equal(answer.error, false);
  assert.equal(h.node.status, "idle");
  const next = await h.send("Are you there?");
  assert.equal(next.text, "Back again.");
  const last = h.requests().at(-1);
  assert.equal(lastUserText(last), "Are you there?");
  assert.match(JSON.stringify(last.body.messages), /Start something long\./);
});

test("interrupting with a send waiting resolves both as interrupted, and the node works afterwards", async (t) => {
  const h = await harness(t, { script: [hang(), say("Working again.")] });
  const first = h.send("Start something long.");
  const second = h.send("And then this.");
  await h.requested(1);
  await h.node.interrupt();
  const [one, two] = await Promise.all([first, second]);
  assert.equal(one.interrupted, true);
  assert.equal(one.reason, "interrupted");
  assert.equal(two.interrupted, true);
  assert.equal(two.reason, "interrupted");
  const after = await h.send("Still there?");
  assert.equal(after.text, "Working again.");
  assert.equal(lastUserText(h.requests().at(-1)), "Still there?");
});

test("a command that fails rejects with an EngineError carrying the code its feature gave", async (t) => {
  const h = await harness(t, { features: ["project-workspace"], script: [] });
  const unknown = await h.node.command("no-such-command").catch((error) => error);
  assert.ok(unknown instanceof EngineError, `rejected with ${unknown?.name}`);
  assert.equal(unknown.code, "UNKNOWN_COMMAND");
  assert.equal(unknown.message, 'No feature of this node offers the command "no-such-command".');
  const refused = await h.node.command("working-directory", { session: "nobody" }).catch((error) => error);
  assert.ok(refused instanceof EngineError, `rejected with ${refused?.name}`);
  assert.equal(refused.code, "UNKNOWN_SESSION");
});
