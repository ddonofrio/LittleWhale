// The output-sanitizer feature through the public API, on the scripted model: a text rule, a name rule, and an
// argument rule each cleaning what the model wrote before the runtime reads it; rules applied in order; a rule set
// for another agent; and the record each application leaves in the session.
import assert from "node:assert/strict";
import { call, covers, harness, say, test } from "../../../testing/index.mjs";
import sanitizer from "../feature.mjs";
import { RECORD } from "../plugin.mjs";

const ID = "output-sanitizer";
const rule = (where, match, replace = "", tool = "") => ({ where, tool, match, replace });
const END = rule("text", "<\\|im_end\\|>");

/** The records the feature left in a session. */
const records = (h, session = h.node.session) => h.sessionEvents(session).filter((event) => event.type === RECORD).map((event) => event.data);

/** The texts of the assistant messages a session logged. */
const loggedTexts = (h) =>
  h.sessionEvents(h.node.session).filter((event) => event.type === "assistant/message").flatMap((event) => event.data.message.content.filter((block) => block.type === "text").map((block) => block.text));

test("a text rule cleans the answer before it is read, logged, and returned", async (t) => {
  covers(t, "output-sanitizer#cleans-text", "output-sanitizer.rules:one");
  const h = await harness(t, { features: [sanitizer], options: { [ID]: { rules: [END] } }, script: [say("Done.<|im_end|>")] });
  const answer = await h.send("Hi.");
  assert.equal(answer.text, "Done.");
  assert.deepEqual(loggedTexts(h), ["Done."]);
});

test("with no rules the answer is left as the model wrote it", async (t) => {
  covers(t, "output-sanitizer.rules:empty");
  const h = await harness(t, { features: [sanitizer], options: { [ID]: { rules: [] } }, script: [say("Done.<|im_end|>")] });
  assert.equal((await h.send("Hi.")).text, "Done.<|im_end|>");
  assert.deepEqual(records(h), []);
});

test("a name rule makes a call of functions.write run write", async (t) => {
  covers(t, "output-sanitizer#cleans-tool-name");
  const h = await harness(t, {
    features: [sanitizer],
    agents: [{ tools: ["write"] }],
    options: { [ID]: { rules: [rule("tool-name", "^functions\\.")] } },
    script: [call("functions.write", { file_path: "a.md", content: "hi" }), say("Written.")],
  });
  await h.send("Write a.md.");
  assert.deepEqual(await h.files(), { "a.md": "hi" });
  assert.equal(h.lastToolResult().name, "write");
});

test("an argument rule for write renames path to file_path; a rule for write leaves a call of read as written", async (t) => {
  covers(t, "output-sanitizer#cleans-tool-arguments", "output-sanitizer.rules:many");
  const h = await harness(t, {
    features: [sanitizer],
    agents: [{ tools: ["write", "read"] }],
    files: { "b.md": "bee" },
    // Rule 2 would send read to a file that does not exist, were it applied to read's call.
    options: { [ID]: { rules: [rule("tool-arguments", "\"path\"", "\"file_path\"", "write"), rule("tool-arguments", "b\\.md", "missing.md", "write")] } },
    script: [call("write", { path: "a.md", content: "hi" }), call("read", { file_path: "b.md" }), say("Done.")],
  });
  await h.send("Write a.md, then read b.md.");
  assert.equal((await h.files())["a.md"], "hi");
  assert.equal(h.lastToolResult().name, "read");
  assert.equal(h.lastToolResult().error, false);
  assert.match(h.lastToolResult().text, /bee/);
  assert.deepEqual(records(h).map((item) => [item.rule, item.tool]), [[1, "write"]]);
});

test("the rules act on the answer the gateway's readers made: a call written as text is read before any rule", async (t) => {
  covers(t, "output-sanitizer#cleans-tool-arguments");
  const read = (name, args) => say(`<tool_call>{"name": "${name}", "arguments": ${JSON.stringify(args)}}</tool_call>`);
  const mount = (script, rules) =>
    harness(t, {
      features: ["text-tool-calls", sanitizer],
      agents: [{ tools: ["read"] }],
      files: { "a.txt": "alpha" },
      options: { "text-tool-calls": { textToolCalls: true }, [ID]: { rules } },
      script,
    });
  // A call written as text of a tool the request offers becomes a call, and the argument rule cleans that call.
  const promoted = await mount([read("read", { path: "a.txt" }), say("It says alpha.")], [rule("tool-arguments", "\"path\"", "\"file_path\"", "read")]);
  assert.equal((await promoted.send("Read a.txt.")).text, "It says alpha.");
  assert.match(promoted.lastToolResult().text, /alpha/);
  assert.deepEqual(records(promoted).map((item) => [item.rule, item.where]), [[1, "tool-arguments"]]);
  // A call written as text under a name the request does not offer stays text: no rule sees a call to rename.
  const written = '<tool_call>{"name": "functions.read", "arguments": {"file_path": "a.txt"}}</tool_call>';
  const unread = await mount([say(written)], [rule("tool-name", "^functions\\.")]);
  assert.equal((await unread.send("Read a.txt.")).text, written);
  assert.equal(unread.lastToolResult(), null);
  assert.deepEqual(records(unread), []);
});

test("a rule set for another agent changes nothing in this agent's answers; set for this agent, it does", async (t) => {
  covers(t, "output-sanitizer#other-agent-untouched", "output-sanitizer.rules:per-agent");
  const other = await harness(t, {
    features: [sanitizer],
    agents: [{}, { id: "helper" }],
    options: { [ID]: { rules: [] } },
    agentOptions: { helper: { [ID]: { rules: [END] } } },
    script: { lead: [say("Done.<|im_end|>")], helper: [] },
  });
  assert.equal((await other.send("Hi.")).text, "Done.<|im_end|>");
  assert.deepEqual(records(other), []);
  const own = await harness(t, { features: [sanitizer], options: { [ID]: { rules: [] } }, agentOptions: { lead: { [ID]: { rules: [END] } } }, script: [say("Done.<|im_end|>")] });
  assert.equal((await own.send("Hi.")).text, "Done.");
});

test("each application is a record in the session, with the rule, where, the tool, what it found, and a sentence", async (t) => {
  covers(t, "output-sanitizer#application-noted", "output-sanitizer.rules:many");
  const h = await harness(t, {
    features: [sanitizer],
    agents: [{ tools: ["write"] }],
    options: { [ID]: { rules: [END, rule("tool-name", "^functions\\.")] } },
    script: [call("functions.write", { file_path: "a.md", content: "hi" }), say("Done.<|im_end|><|im_end|>")],
  });
  await h.send("Write a.md.");
  assert.deepEqual(records(h), [
    { kind: "applied", turn: 1, step: 1, rule: 2, where: "tool-name", tool: "functions.write", found: ["functions."], before: "functions.write", after: "write", text: "The output sanitizer's rule 2 renamed the call functions.write to write." },
    { kind: "applied", turn: 1, step: 2, rule: 1, where: "text", tool: null, found: ["<|im_end|>", "<|im_end|>"], text: "The output sanitizer's rule 1 replaced 2 matches of /<\\|im_end\\|>/ in the answer's text with \"\"." },
  ]);
});
