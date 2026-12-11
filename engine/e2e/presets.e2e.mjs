// The whole harness under each preset: every registered feature and tool family mounted, a definition that names
// the preset opens with the preset's values, and a turn in which the lead reads a file, writes one, runs a command
// that fails, and answers completes. The assertions are on what the harness did, with matchers that hold whatever
// notes the features add to a result.
import assert from "node:assert/strict";
import { call, covers, harness, say, systemText, test, toolResults } from "../testing/index.mjs";

/** A turn that reads a file, writes one, runs a command that fails, and answers. */
const SCRIPT = [
  call("read", { file_path: "notes.txt" }),
  call("write", { file_path: "copy.txt", content: "whales sing\n" }),
  call("bash", { description: "List a missing file", command: "ls no-such-file-lw" }),
  say("The notes are copied; the missing file is not there."),
];

/** Whether a request titles the session (session-titles), which a preset may make beside the turn's. */
const isTitle = (request) => /Create a concise title|You are a title generator/.test(systemText(request));

/** Open the whole harness under a preset and run the turn. */
async function turnUnder(t, preset) {
  const h = await harness(t, {
    features: "all",
    families: "all",
    preset,
    agents: [{ tools: ["read", "write", "bash"] }],
    files: { "notes.txt": "whales sing\n" },
    client: { approvals: true, questions: true },
    // Whatever a preset asks the user, the user allows it once.
    answer: (request) => (request.kind === "approval" ? { choice: "once" } : undefined),
    script: SCRIPT,
    routes: [{ match: isTitle, respond: say("Copying notes") }],
  });
  const answer = await h.send("Copy notes.txt to copy.txt, then list no-such-file-lw.");
  return { h, answer };
}

/** Check the turn: each call ran with its effect, the failure reached the model, and the turn completed. */
async function assertTurn(h, answer, preset) {
  const values = h.engine.presets().find((item) => item.id === preset).values;
  assert.deepEqual(h.engine.check(h.definition).definition.options, values);
  assert.equal(answer.error, false, answer.text);
  assert.equal(answer.reason, "completed");
  assert.equal(answer.text, "The notes are copied; the missing file is not there.");
  assert.equal((await h.files())["copy.txt"], "whales sing\n");
  const requests = h.requests().filter((request) => !isTitle(request));
  assert.equal(requests.length, 4);
  assert.match(toolResults(requests[1]).at(-1).text, /whales sing/);
  assert.match(toolResults(requests[3]).at(-1).text, /no-such-file-lw/);
  assert.match(toolResults(requests[3]).at(-1).text, /\[exit code: [1-9]\d*\]/);
  const calls = h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);
  assert.deepEqual(calls, ["read", "write", "bash"]);
}

test("under littlewhale, the whole harness opens with the preset's values and completes a turn of reads, writes, and a failed command", async (t) => {
  covers(t, "preset:littlewhale");
  const { h, answer } = await turnUnder(t, "littlewhale");
  await assertTurn(h, answer, "littlewhale");
});

test("under deepseek, the whole harness opens with the preset's values and completes a turn of reads, writes, and a failed command", async (t) => {
  covers(t, "preset:deepseek");
  const { h, answer } = await turnUnder(t, "deepseek");
  await assertTurn(h, answer, "deepseek");
});

test("under kilo, the whole harness opens with the preset's values and completes a turn of reads, writes, and a failed command", async (t) => {
  covers(t, "preset:kilo");
  const { h, answer } = await turnUnder(t, "kilo");
  await assertTurn(h, answer, "kilo");
});

test("under unsloth, the whole harness opens with the preset's values and completes a turn of reads, writes, and a failed command", async (t) => {
  covers(t, "preset:unsloth");
  const { h, answer } = await turnUnder(t, "unsloth");
  await assertTurn(h, answer, "unsloth");
});
