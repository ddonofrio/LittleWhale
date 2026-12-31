import assert from "node:assert/strict";
import { test } from "node:test";
import { PROMPT_TOKENS, TOKENS, promptColumns, sse, streamBytes, streamPayloads, token, wholeReply } from "./fake-upstream.mjs";
import { generatedLines, generationChecks, promptLines, readChecks, readReply } from "./parse.mjs";
import { ReplyStream, cleanBody } from "./strip.mjs";

const ASKED = { stream: true, logprobs: true, top_logprobs: 2, lwie_details: true, stream_options: { include_usage: true } };
const PLAIN = { stream: true, stream_options: { include_usage: true } };
const strip = (pieces) => {
  const stream = new ReplyStream();
  return Buffer.concat([...pieces.flatMap((piece) => stream.push(piece)), ...stream.end()]);
};
const checksOf = (bytes, stream = true) => generationChecks(readReply(bytes, { stream }));

test("a streamed reply split at any byte reaches the client as if nothing had been asked", () => {
  const bytes = streamBytes(ASKED);
  const expected = streamBytes(PLAIN).toString();
  for (let cut = 0; cut <= bytes.length; cut += 1) assert.equal(strip([bytes.subarray(0, cut), bytes.subarray(cut)]).toString(), expected, `cut at ${cut}`);
  assert.equal(strip([...bytes].map((byte) => Buffer.from([byte]))).toString(), expected);
});

test("a stream with CRLF line ends is cleaned too", () => {
  const crlf = (body) => Buffer.from(streamBytes(body).toString().replaceAll("\n", "\r\n"));
  const bytes = crlf(ASKED);
  for (let cut = 0; cut <= bytes.length; cut += 7) assert.equal(strip([bytes.subarray(0, cut), bytes.subarray(cut)]).toString(), crlf(PLAIN).toString());
});

test("events without recorder data keep their exact bytes, odd spacing included", () => {
  const odd = Buffer.from('event: x\ndata:{"a" : 1.0,\ndata: "text":"lwie_x"}\n\ndata: not json\n\n: comment\n\ndata: [DONE]\n\n');
  assert.deepEqual(strip([odd]), odd);
});

test("a stream cut inside the records chunk hands on none of it, and one cut inside another chunk hands that on", () => {
  const records = sse(streamPayloads(ASKED).filter((payload) => payload.lwie_sampling));
  assert.equal(strip([records.subarray(0, records.length - 40)]).length, 0);
  assert.equal(strip([Buffer.from('data: {"choices":[{"del')]).toString(), 'data: {"choices":[{"del');
});

test("a records chunk that also finishes the reply loses the records and keeps the finish", () => {
  const chunk = { choices: [{ index: 0, delta: {}, logprobs: { content: [] }, finish_reason: "stop" }], lwie_sampling: {} };
  assert.equal(strip([sse([chunk])]).toString(), sse([{ choices: [{ index: 0, delta: {}, logprobs: null, finish_reason: "stop" }] }]).toString());
});

test("a whole reply is cleaned, and one with nothing to clean keeps its bytes", () => {
  assert.deepEqual(JSON.parse(cleanBody(Buffer.from(JSON.stringify(wholeReply(ASKED))))), wholeReply({}));
  for (const text of ['{ "a": 1.0 }', "<html>"]) assert.equal(cleanBody(Buffer.from(text)).toString(), text);
});

test("the records of a stream become one line per generated token", () => {
  const lines = generatedLines(readReply(streamBytes(ASKED), { stream: true }));
  assert.equal(lines.length, TOKENS.length);
  assert.deepEqual(lines[4], {
    i: 4, id: 15, position: PROMPT_TOKENS + 4, token: "Hi ", bytes: [72, 105, 32], logprob: -0.25, rank: 1, entropy: 0.5, margin: 1.5, phase: "text",
    top: Array(2).fill({ id: 15, token: "Hi ", bytes: [72, 105, 32], logprob: -0.25 }),
  });
  assert.deepEqual(generatedLines(readReply(Buffer.from(JSON.stringify(wholeReply(ASKED))), { stream: false })), lines);
});

test("a sound reply passes the three checks, streamed or whole", () => {
  for (const checks of [checksOf(streamBytes(ASKED)), checksOf(Buffer.from(JSON.stringify(wholeReply(ASKED))), false)]) {
    assert.deepEqual(Object.entries(checks).map(([name, { ok }]) => [name, ok]), [["token_count", true], ["token_ids", true], ["text_bytes", true]]);
  }
});

test("a thought left in the content, with its end mark, equals the bytes as they are", () => {
  const tokens = [token(1, "why", "thinking"), token(2, "</think>", "thinking"), token(3, "\n\nyes"), token(4, "", "end")];
  const payloads = streamPayloads(ASKED, { tokens }).map((payload) => {
    const at = tokens.findIndex(({ id }) => id === payload.lwie_token_id);
    return at < 0 || at === 3 ? payload : { ...payload, choices: [{ ...payload.choices[0], delta: { content: Buffer.from(tokens[at].bytes).toString() } }] };
  });
  assert.equal(checksOf(sse(payloads)).text_bytes.ok, true);
});

test("an unfinished call that LWIE hands back as text is found among the tokens of the call", () => {
  const tokens = [token(1, "Now: "), token(2, "<tool_call>\n<func", "tool_call"), token(3, "tion=write>", "tool_call")];
  const reply = (rest) => sse([...streamPayloads(ASKED, { tokens }).slice(0, -1), { choices: [{ index: 0, delta: { content: rest } }] }, "[DONE]"]);
  const { ok, compared } = checksOf(reply("<tool_call>\n<function=write>")).text_bytes;
  assert.deepEqual([ok, compared], [true, "with the text of an unfinished call"]);
  assert.equal(checksOf(reply("<tool_call>\n<function=read>")).text_bytes.ok, false);
});

test("a missing record, a wrong ID and a wrong text each fail their check and say where", () => {
  const change = (edit) => {
    const payloads = structuredClone(streamPayloads(ASKED));
    edit(payloads.find((payload) => payload.lwie_sampling).choices[0].logprobs.content);
    return checksOf(sse(payloads));
  };
  const missing = change((content) => content.pop());
  assert.deepEqual([missing.token_count.ok, missing.token_count.records, missing.token_count.completion_tokens], [false, 9, 10]);
  const wrong = change((content) => (content[3].lwie_id = 999));
  assert.deepEqual([wrong.token_count.ok, wrong.token_ids.ok, wrong.token_ids.first_difference], [true, false, 3]);
  const text = change((content) => (content[4].bytes = [74, 105, 32]));
  assert.equal(text.text_bytes.ok, false);
});

test("a complete reply without the records that were asked fails the count, and an unfinished one has no verdict", () => {
  const bytes = streamBytes({ ...ASKED, logprobs: false });
  assert.equal(checksOf(bytes).token_count.ok, false);
  const cut = checksOf(streamBytes(ASKED).subarray(0, 700));
  assert.deepEqual(Object.values(cut).map(({ ok }) => ok), [null, null, null]);
  assert.ok(Object.values(cut).every(({ why }) => why));
});

test("a reply without usage has no verdict on the count, and one that ends in an error keeps the error", () => {
  assert.equal(checksOf(streamBytes({ ...ASKED, stream_options: undefined })).token_count.ok, null);
  const failed = readReply(sse([{ error: { message: "stopped" } }, "[DONE]"]), { stream: true });
  assert.equal(failed.error, "stopped");
});

test("the read side becomes one line per position and must reach the prompt's last token", () => {
  const reply = (columns) => ({ ...readReply(Buffer.from(JSON.stringify(wholeReply({}))), { stream: false }), prompt: columns });
  assert.deepEqual(promptLines(reply(promptColumns(4)))[1], { position: 2, id: 101, text: "a", bytes: [97], logprob: -2, rank: 2, entropy: 0.1, margin: 0.2 });
  assert.equal(readChecks(reply(promptColumns(5)), { prompt_tokens: 5 }).read_positions.ok, true);
  assert.equal(readChecks(reply(promptColumns(4)), { prompt_tokens: 5 }).read_positions.ok, false);
  assert.equal(readChecks(reply({ ...promptColumns(5), rank: [1] }), { prompt_tokens: 5 }).read_positions.ok, false);
  assert.equal(readChecks(reply({ ...promptColumns(5), first_position: 0 }), { prompt_tokens: 5 }).read_positions.ok, false);
  assert.equal(readChecks(reply(promptColumns(5)), { prompt_tokens: 9 }).replay_prompt_tokens.ok, false);
  assert.equal(readChecks(reply(null), { prompt_tokens: 5 }).read_positions.ok, false);
});
