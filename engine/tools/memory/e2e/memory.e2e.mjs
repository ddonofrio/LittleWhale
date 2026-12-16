// The memory family's episodic-memory tools through the public API: writing, reading, and removing keys, the
// refusals a model reads (an empty key, a key too long), the read and the removal of a key the memory does not hold,
// answered as ordinary results, and a swarm whose table withholds a tool.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { call, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["agent-definition", "swarm-shared-state"];

/** The text of the tool result in a request of the lead. */
const resultAt = (h, index) => toolResults(h.requests()[index]).at(-1)?.text ?? "";

test("memory_write sets a key that memory_read returns, and the swarm's file holds it", async (t) => {
  covers(t, "tool.memory_write:valid", "tool.memory_read:valid");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["memory_write", "memory_read"] }],
    script: [call("memory_write", { key: "colour", value: "teal" }), call("memory_read", { key: "colour" }), call("memory_read", {}), say("Noted.")],
  });
  await h.send("Remember the colour teal.");
  assert.equal(resultAt(h, 1), 'Set "colour".');
  assert.equal(resultAt(h, 2), "teal");
  assert.equal(resultAt(h, 3), "colour: teal");
  const file = JSON.parse(await readFile(join(h.home, "swarm-memory", "main.json"), "utf8"));
  assert.deepEqual(file.entries, { colour: "teal" });
  assert.equal(file.changes[0].by, "lead");
});

test("memory_delete removes a key, and reading it then answers that the memory is empty", async (t) => {
  covers(t, "tool.memory_delete:valid", "tool.memory_read:absent");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["memory_write", "memory_read", "memory_delete"] }],
    script: [call("memory_write", { key: "draft", value: "v1" }), call("memory_delete", { key: "draft" }), call("memory_read", { key: "draft" }), say("Gone.")],
  });
  await h.send("Forget the draft.");
  assert.equal(resultAt(h, 2), 'Removed "draft".');
  assert.equal(h.lastToolResult().error, false);
  assert.equal(h.lastToolResult().text, '"draft" is not in the memory. The swarm\'s episodic memory is empty.');
});

test("memory_read of a key the memory does not hold is answered with the keys it holds, and a held key still reads its value", async (t) => {
  covers(t, "tool.memory_read:absent", "tool.memory_read:valid");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["memory_write", "memory_read"] }],
    script: [call("memory_write", { key: "T-9-criteria", value: "done" }), call("memory_write", { key: "T-10-plan", value: "two steps" }), call("memory_read", { key: "T-10-criteria" }), call("memory_read", { key: "T-10-plan" }), say("Read.")],
  });
  await h.send("Check the criteria of T-10.");
  assert.equal(resultAt(h, 3), '"T-10-criteria" is not in the memory. The keys it holds:\nT-9-criteria\nT-10-plan');
  assert.equal(resultAt(h, 4), "two steps");
  const results = h.sessionEvents().filter((event) => event.type === "tool/result");
  assert.equal(results.length, 4);
  for (const event of results) assert.equal(event.data.message.isError, false);
});

test("memory_delete of a key the memory does not hold is answered as done, and the memory is left as it was", async (t) => {
  covers(t, "tool.memory_delete:absent");
  const h = await harness(t, { features: FEATURES, agents: [{ tools: ["memory_delete"] }], script: [call("memory_delete", { key: "never" }), call("memory_delete", { key: "never" }), say("Nothing to remove.")] });
  await h.send("Forget never.");
  const results = h.sessionEvents().filter((event) => event.type === "tool/result");
  assert.equal(results.length, 2);
  for (const event of results) assert.equal(event.data.message.isError, false);
  assert.equal(h.lastToolResult().text, '"never" is not in the memory; nothing changed.');
  await assert.rejects(readFile(join(h.home, "swarm-memory", "main.json"), "utf8"), { code: "ENOENT" });
});

test("memory_delete of an empty key fails with a sentence", async (t) => {
  covers(t, "tool.memory_delete:failure");
  const h = await harness(t, { features: FEATURES, agents: [{ tools: ["memory_delete"] }], script: [call("memory_delete", { key: " " }), say("No key.")] });
  await h.send("Forget it.");
  assert.equal(h.lastToolResult().error, true);
  assert.match(h.lastToolResult().text, /The key is empty\./);
});

test("memory_write with a key past 128 characters is refused, and nothing is written", async (t) => {
  covers(t, "tool.memory_write:invalid-arguments");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["memory_write", "memory_read"] }],
    script: [call("memory_write", { key: "k".repeat(129), value: "x" }), call("memory_read", {}), say("Too long.")],
  });
  await h.send("Remember it.");
  assert.match(resultAt(h, 1), /The key is longer than 128 characters\./);
  assert.equal(resultAt(h, 2), "The swarm's episodic memory is empty.");
});

test("a swarm that gives read access only offers memory_read and withholds memory_write with a note", async (t) => {
  covers(t, "tool.memory_write:boundary", "tool.memory_read:boundary", "tool.read_dialogue:boundary");
  const memory = { fullContext: "none", compactedContext: "none", dialogue: "none", episodic: "read", plans: "none" };
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["memory_read", "memory_write", "read_dialogue"] }],
    swarm: { agents: [{ agentId: "lead", startOnLaunch: true, memory }] },
    script: [say("Read only.")],
  });
  await h.send("Hello.");
  assert.deepEqual(toolNames(h.requests()[0]), ["memory_read"]);
  assert.deepEqual(h.node.notes, [
    "The tool memory_write is not offered to Lead: its swarm does not give it Write access to Episodic Memory.",
    "The tool read_dialogue is not offered to Lead: its swarm does not give it Read access to Dialogue.",
  ]);
});
