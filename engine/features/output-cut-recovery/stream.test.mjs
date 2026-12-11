import assert from "node:assert/strict";
import { test } from "node:test";
import { joinAttempts, withoutReplay } from "./stream.mjs";

async function* chunks(list) {
  for (const chunk of list) yield chunk;
}
const collect = async (stream) => {
  const all = [];
  for await (const chunk of stream) all.push(chunk);
  return all;
};
const text = (index, value, finish = "max-tokens") => [
  { type: "block-start", index, blockType: "text" },
  { type: "text-delta", index, text: value },
  { type: "block-end", index, block: { type: "text", text: value } },
  { type: "usage", usage: { inputTokens: 10, outputTokens: value.length } },
  { type: "finish", reason: { kind: finish }, replayState: { response: {} } },
];

test("one attempt passes through unchanged", async () => {
  const list = text(0, "Done.", "stop");
  assert.deepEqual(await collect(joinAttempts(chunks(list), () => null)), list);
});

test("a continuation's blocks follow the cut attempt's under new indexes, with the last usage and finish", async () => {
  const seen = [];
  const joined = await collect(joinAttempts(chunks([{ type: "block-start", index: 0, blockType: "reasoning" }, { type: "reasoning-delta", index: 0, text: "hmm" }, ...text(1, "Half ")]), (end) => {
    seen.push(end);
    return end.attempt === 1 ? chunks(text(0, "and the rest.", "stop")) : null;
  }));
  assert.deepEqual(seen.map((end) => [end.attempt, end.finish.reason.kind, end.output]), [
    [1, "max-tokens", { text: "Half ", reasoning: "hmm", calls: 0 }],
    [2, "stop", { text: "Half and the rest.", reasoning: "hmm", calls: 0 }],
  ]);
  assert.deepEqual(joined.filter((chunk) => chunk.type === "text-delta").map((chunk) => [chunk.index, chunk.text]), [[1, "Half "], [2, "and the rest."]]);
  assert.deepEqual(joined.filter((chunk) => chunk.type === "usage"), [{ type: "usage", usage: { inputTokens: 10, outputTokens: 13 } }]);
  assert.deepEqual(joined.at(-1), { type: "finish", reason: { kind: "stop" } });
});

test("calls are counted once per block", async () => {
  let output;
  await collect(joinAttempts(chunks([
    { type: "block-start", index: 0, blockType: "tool-call" },
    { type: "tool-call-delta", index: 0, id: "c", name: "read", argumentsDelta: "{" },
    { type: "tool-call-delta", index: 0, id: "c", argumentsDelta: "}" },
    { type: "finish", reason: { kind: "tool-calls" } },
  ]), (end) => {
    output = end.output;
    return null;
  }));
  assert.equal(output.calls, 1);
});

test("a finish without replay metadata keeps everything else", () => {
  assert.deepEqual(withoutReplay({ type: "finish", reason: { kind: "stop" }, replayState: {} }), { type: "finish", reason: { kind: "stop" } });
});
