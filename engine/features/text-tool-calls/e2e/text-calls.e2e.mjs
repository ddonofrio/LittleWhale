// The text-tool-calls feature through the public API, on the scripted model: calls written as text in each dialect
// run as tool calls, their markup leaves the answer, prose streams, and what must stay text stays text.
import assert from "node:assert/strict";
import { call, covers, fail, harness, say, test, toolResults } from "../../../testing/index.mjs";
import { leftoverNote } from "../leftover.mjs";
import { overLimitText, REJECTION_NOTICE, TEXT_CALL_PREFIX } from "../rules.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["text-tool-calls"];

/** A harness whose lead reads, with `a.txt` in its folder, the feature's options over the littlewhale preset's. */
function reading(t, script, { options = {}, tools = ["read"], features = FEATURES, files = {} } = {}) {
  return harness(t, { features, agents: [{ tools }], files: { "a.txt": "alpha", ...files }, options: { "text-tool-calls": { textToolCalls: true, ...options } }, script });
}

/** The tool calls of the lead's logged assistant messages. */
const loggedCalls = (h) => h.sessionEvents().filter((event) => event.type === "assistant/message").flatMap((event) => event.data.message.content.filter((block) => block.type === "tool-call"));

/** The text of the lead's logged assistant messages. */
const loggedTexts = (h) => h.sessionEvents().filter((event) => event.type === "assistant/message").map((event) => event.data.message.content.filter((block) => block.type === "text").map((block) => block.text).join(""));

const HERMES = '<tool_call>{"name": "read", "arguments": {"file_path": "a.txt"}}</tool_call>';

test("a call written as <tool_call> JSON runs as a call of read, and its result comes back as a tool message", async (t) => {
  covers(t, "text-tool-calls#promoted-call-runs", "text-tool-calls.textToolCalls:on", "text-tool-calls.maxTextCallsPerStep:typical");
  const h = await reading(t, [say(HERMES), say("It says alpha.")], { options: { maxTextCallsPerStep: 8 } });
  const answer = await h.send("Read a.txt.");
  assert.equal(answer.text, "It says alpha.");
  const calls = loggedCalls(h);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, "read");
  assert.deepEqual(JSON.parse(calls[0].arguments), { file_path: "a.txt" });
  assert.ok(calls[0].id.startsWith(TEXT_CALL_PREFIX));
  assert.ok(h.sessionEvents().some((event) => event.type === "tool/result"));
  const results = toolResults(h.requests()[1]);
  assert.equal(results.length, 1);
  assert.equal(results[0].id, calls[0].id);
  assert.match(results[0].text, /alpha/);
  assert.ok(h.eventsOf("notice").some((event) => event.text.includes(HERMES)));
});

/** A call of read of a.txt in each dialect, as the models that use it write it. */
export const DIALECT_CALLS = {
  hermes: HERMES,
  "function-xml": "<tool_call>\n<function=read>\n<parameter=file_path>\na.txt\n</parameter>\n</function>\n</tool_call>",
  glm: "<tool_call>read\n<arg_key>file_path</arg_key>\n<arg_value>a.txt</arg_value>\n</tool_call>",
  gemma: '<|tool_call>call:read{file_path:<|"|>a.txt<|"|>}<tool_call|>',
  "python-tag": '<|python_tag|>{"name": "read", "parameters": {"file_path": "a.txt"}}',
  mistral: '[TOOL_CALLS][{"name": "read", "arguments": {"file_path": "a.txt"}}]',
  deepseek: "<｜tool▁calls▁begin｜><｜tool▁call▁begin｜>function<｜tool▁sep｜>read\n```json\n{\"file_path\": \"a.txt\"}\n```<｜tool▁call▁end｜><｜tool▁calls▁end｜>",
  kimi: '<|tool_calls_section_begin|><|tool_call_begin|>functions.read:0<|tool_call_argument_begin|>{"file_path": "a.txt"}<|tool_call_end|><|tool_calls_section_end|>',
  minimax: '<minimax:tool_call>\n<invoke name="read">\n<parameter name="file_path">a.txt</parameter>\n</invoke>\n</minimax:tool_call>',
  lfm: '<|tool_call_start|>[read(file_path="a.txt")]<|tool_call_end|>',
  "bare-json": '{"name": "read", "arguments": {"file_path": "a.txt"}}',
  "gemma-bare": 'call:read{file_path:<|"|>a.txt<|"|>}',
  rehearsal: 'read[ARGS]{"file_path": "a.txt"}',
};

test("a call of read written in each dialect runs", async (t) => {
  covers(t, "text-tool-calls#dialects");
  const texts = Object.values(DIALECT_CALLS);
  const h = await reading(t, [...texts.map((text) => say(text, { chunkSize: 7 })), say("Read it every way.")]);
  const answer = await h.send("Read a.txt in every dialect you know.");
  assert.equal(answer.text, "Read it every way.");
  const calls = loggedCalls(h);
  assert.deepEqual(calls.map((block) => block.name), texts.map(() => "read"));
  for (const block of calls) assert.deepEqual(JSON.parse(block.arguments), { file_path: "a.txt" });
  for (const [index, request] of h.requests().slice(1).entries()) assert.match(toolResults(request).at(-1).text, /alpha/, Object.keys(DIALECT_CALLS)[index]);
});

test("the markup of a call that ran leaves the answer, and the prose around it stays", async (t) => {
  covers(t, "text-tool-calls#markup-removed");
  const h = await reading(t, [say(`Let me look at the file.\n${HERMES}`, { chunkSize: 5 }), say("It says alpha.")]);
  await h.send("Read a.txt.");
  assert.equal(loggedTexts(h)[0], "Let me look at the file.");
  const streamed = h.eventsOf("stream").filter((event) => event.kind === "text").map((event) => event.text).join("");
  assert.ok(!streamed.includes("<tool_call"), streamed);
  assert.ok(streamed.includes("Let me look at the file."), streamed);
});

/** What a model that closes a call twice leaves in its answer's text. */
const LEFTOVER = "\n</function>\n</tool_call>";

test("closing markup left over beside a call reaches neither the client nor the model again, and a notice quotes it", async (t) => {
  covers(t, "text-tool-calls#leftover-dropped");
  const h = await reading(t, [call("read", { file_path: "a.txt" }, { text: LEFTOVER, chunkSize: 6 }), say("It says alpha.")]);
  const answer = await h.send("Read a.txt.");
  assert.equal(answer.text, "It says alpha.");
  assert.deepEqual(loggedCalls(h).map((block) => block.name), ["read"]);
  assert.equal(loggedTexts(h)[0], "");
  const streamed = h.eventsOf("stream").filter((event) => event.kind === "text").map((event) => event.text).join("");
  assert.equal(streamed, "It says alpha.");
  const next = h.requests()[1];
  assert.match(toolResults(next).at(-1).text, /alpha/);
  assert.ok(!JSON.stringify(next.body.messages).includes("</function>"), JSON.stringify(next.body.messages));
  assert.ok(h.eventsOf("notice").some((event) => event.text === leftoverNote(LEFTOVER)));
});

test("closing markup in an answer without a call stays the answer", async (t) => {
  covers(t, "text-tool-calls#leftover-dropped");
  const h = await reading(t, [say("</tool_call>")]);
  assert.equal((await h.send("What closes a tool call?")).text, "</tool_call>");
});

test("an answer with no call streams to the client while the model writes it", async (t) => {
  covers(t, "text-tool-calls#prose-streams");
  const prose = "The file holds one word, and the word is alpha; nothing else is in it.";
  const h = await reading(t, [say(prose, { chunkSize: 6, delayMs: 80 })]);
  const answer = await h.send("What is in a.txt?");
  assert.equal(answer.text, prose);
  const pieces = h.eventsOf("stream").filter((event) => event.kind === "text");
  assert.ok(pieces.length >= 3, `${pieces.length} stream events`);
});

test("a call naming a tool the agent does not have stays the answer", async (t) => {
  covers(t, "text-tool-calls#unknown-tool-stays-text");
  const text = '<tool_call>{"name": "write", "arguments": {"file_path": "b.txt", "content": "x"}}</tool_call>';
  const h = await reading(t, [say(text)]);
  const answer = await h.send("Write b.txt.");
  assert.equal(answer.text, text);
  assert.equal(loggedCalls(h).length, 0);
});

test("bare JSON naming bash stays text, and bare JSON naming read runs", async (t) => {
  covers(t, "text-tool-calls#markerless-execution-class");
  const bash = '{"name": "bash", "arguments": {"command": "echo hi > hi.txt"}}';
  const h = await reading(t, [say(bash), say(DIALECT_CALLS["bare-json"]), say("It says alpha.")], { tools: ["read", "bash"] });
  assert.equal((await h.send("Say hi.")).text, bash);
  assert.equal("hi.txt" in (await h.files()), false);
  assert.equal((await h.send("Read a.txt.")).text, "It says alpha.");
  assert.deepEqual(loggedCalls(h).map((block) => block.name), ["read"]);
});

test("a call written inside backticks is not run", async (t) => {
  covers(t, "text-tool-calls#code-not-promoted");
  const text = `To read a file, a model writes \`${HERMES}\` in its answer.`;
  const h = await reading(t, [say(text)]);
  assert.equal((await h.send("How do models call tools?")).text, text);
  assert.equal(loggedCalls(h).length, 0);
});

test("a call written inside a thought is not run", async (t) => {
  covers(t, "text-tool-calls#thought-not-run");
  const text = `<think>I could write ${HERMES} but I know the answer.</think>It is alpha.`;
  const h = await reading(t, [say(text)]);
  await h.send("What is in a.txt?");
  assert.equal(loggedCalls(h).length, 0);
});

/** Ten calls of read of a.txt in one answer. */
const TEN = Array.from({ length: 10 }, () => HERMES).join("\n");

test("of ten calls from text in one step, eight run and the other two get the note naming both", async (t) => {
  covers(t, "text-tool-calls#limit-per-step");
  const h = await reading(t, [say(TEN), say("Done.")], { options: { maxTextCallsPerStep: 8 } });
  await h.send("Read a.txt ten times.");
  const calls = loggedCalls(h);
  assert.equal(calls.length, 10);
  const results = toolResults(h.requests()[1]);
  assert.equal(results.length, 10);
  for (const result of results.slice(0, 8)) assert.match(result.text, /alpha/);
  const note = overLimitText(calls.slice(8).map((block) => ({ name: block.name, arguments: block.arguments })), 8);
  for (const result of results.slice(8)) assert.equal(result.text, `Error: ${note}`);
});

test("with a limit of one, the second call from text in a step is not run", async (t) => {
  covers(t, "text-tool-calls.maxTextCallsPerStep:min");
  const h = await reading(t, [say(`${HERMES}\n${HERMES}`), say("Done.")], { options: { maxTextCallsPerStep: 1 } });
  await h.send("Read a.txt twice.");
  const results = toolResults(h.requests()[1]);
  assert.match(results[0].text, /alpha/);
  assert.match(results[1].text, /^Error: 1 more tool call\(s\) in this batch were not executed because at most 1 tool calls run per turn/);
});

/** Ten calls of read in one step, all of which run under the given limit. */
async function allTenRun(t, value) {
  const h = await reading(t, [say(TEN), say("Done.")], { options: { maxTextCallsPerStep: value } });
  await h.send("Read a.txt ten times.");
  const results = toolResults(h.requests()[1]);
  assert.equal(results.length, 10);
  for (const result of results) assert.match(result.text, /alpha/);
}

test("with a limit of 64, ten calls from text in a step all run", async (t) => {
  covers(t, "text-tool-calls.maxTextCallsPerStep:max");
  await allTenRun(t, 64);
});

test("with no limit, ten calls from text in a step all run", async (t) => {
  covers(t, "text-tool-calls.maxTextCallsPerStep:unlimited");
  await allTenRun(t, null);
});

test("with the feature off, a call written as text ends the turn as the answer", async (t) => {
  covers(t, "text-tool-calls#off-stays-text", "text-tool-calls.textToolCalls:off");
  const h = await reading(t, [say(HERMES)], { options: { textToolCalls: false } });
  assert.equal((await h.send("Read a.txt.")).text, HERMES);
  assert.equal(loggedCalls(h).length, 0);
});

test("after the server says it could not parse the answer as tool calls, the step is asked again with tool_choice none and its text call runs", async (t) => {
  covers(t, "text-tool-calls#parse-rejection-retry");
  const rejection = fail(500, { message: "Failed to parse input at pos 0: <|python_tag|>read.call(file_path=\"a.txt\")" });
  const h = await reading(t, [rejection, say('<|python_tag|>read.call(file_path="a.txt")'), say("It says alpha.")]);
  const answer = await h.send("Read a.txt.");
  assert.equal(answer.text, "It says alpha.");
  const requests = h.requests();
  assert.equal(requests.length, 3);
  assert.equal(requests[0].body.tool_choice ?? null, null);
  assert.equal(requests[1].body.tool_choice, "none");
  assert.match(toolResults(requests[2]).at(-1).text, /alpha/);
  assert.ok(h.eventsOf("notice").some((event) => event.text === REJECTION_NOTICE));
});

test("a call from text passes the tool rules: one the environment refuses is refused", async (t) => {
  covers(t, "text-tool-calls#pipeline-rules-apply");
  const outside = '<tool_call>{"name": "read", "arguments": {"file_path": "/etc/hosts"}}</tool_call>';
  const h = await reading(t, [say(outside), say("I may not read it.")], { features: [...FEATURES, "environment"] });
  await h.send("Read /etc/hosts.");
  const result = h.lastToolResult();
  assert.equal(result.error, true);
  assert.match(result.text, /outside/);
});
