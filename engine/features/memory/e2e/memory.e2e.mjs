// The memory feature through the public API: the remembered-facts block of the swarm's memory, its budget, a save
// of the value a key holds, answered as done, a memory at its size limit, memory off, and a digest of a turn written by a model.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { call, covers, harness, say, systemText, test, toolResults } from "../../../testing/index.mjs";
import { toolResultText } from "../../../testing/harness.mjs";
import { BLOCK_PREFIX, BLOCK_SUFFIX, FULL_TEXT, unchangedText } from "../rules.mjs";

/** The features this file's harnesses mount: the swarm's memory and its tools need agent-definition and swarm-shared-state. */
const FEATURES = ["agent-definition", "swarm-shared-state", "memory"];

/** Every text of a request, system and user. */
const textsOf = (request) => request.body.messages.map((message) => (typeof message.content === "string" ? message.content : (message.content ?? []).map((part) => part.text ?? "").join("")));

/** The latest remembered-facts block a request carries, or null: a changed block is sent again after the history. */
function blockOf(request) {
  const text = textsOf(request).findLast((item) => item.includes("<remembered_facts>"));
  if (!text) return null;
  return text.slice(text.indexOf("<remembered_facts>"), text.indexOf(BLOCK_SUFFIX) + BLOCK_SUFFIX.length);
}

/** Each tool result of the lead, in order: its text and whether it is an error. */
const resultsOf = (h) => h.sessionEvents().filter((event) => event.type === "tool/result").map((event) => ({ text: toolResultText(event.data), error: Boolean(event.data?.message?.isError) }));

/** A harness whose lead writes with memory_write, under the memory options given. */
const open = (t, memory, script, extra = {}) => harness(t, { features: FEATURES, agents: [{ tools: ["memory_write"] }], options: { memory }, script, ...extra });

test("facts in the swarm's memory reach the prompt as one scope.key: \"value\" line each, newest first", async (t) => {
  covers(t, "memory#facts-block", "memory.memoryMode:facts", "memory.memoryInjectBytes:min", "memory.memoryScopeBytes:typical");
  const h = await open(t, { memoryMode: "facts", memoryInjectBytes: 0, memoryScopeBytes: 2048 }, [
    call("memory_write", { key: "colour", value: "teal" }),
    call("memory_write", { key: "city", value: "Lyon" }),
    say("Saved."),
    say("You like teal."),
  ]);
  assert.equal(blockOf((await h.send("Remember teal and Lyon."), h.requests()[0])), null);
  await h.send("What do you remember?");
  assert.equal(blockOf(h.requests()[3]), `${BLOCK_PREFIX}main.city: "Lyon"\nmain.colour: "teal"\n${BLOCK_SUFFIX}`);
});

test("facts past the budget are left out, oldest first, and the client hears how many", async (t) => {
  covers(t, "memory#over-budget", "memory.memoryInjectBytes:typical", "memory.memoryInjectBytes:per-agent");
  const long = (word) => `${word} ${"x".repeat(60)}`;
  const h = await open(
    t,
    { memoryMode: "facts", memoryInjectBytes: 16384 },
    [call("memory_write", { key: "a", value: long("first") }), call("memory_write", { key: "b", value: long("second") }), call("memory_write", { key: "c", value: long("third") }), say("Saved."), say("Ok.")],
    { agentOptions: { lead: { memory: { memoryInjectBytes: 300 } } } },
  );
  await h.send("Remember three things.");
  await h.send("And?");
  const block = blockOf(h.requests().at(-1));
  assert.match(block, /main\.c: "third x+"/);
  assert.doesNotMatch(block, /main\.a:/);
  assert.ok(Buffer.byteLength(block) <= 300);
  const omitted = h.eventsOf("feature").filter((event) => event.name === "memory-omitted").map((event) => event.data.omitted);
  assert.ok(omitted.length > 0 && omitted.at(-1) >= 1);
});

test("saving the value a key holds, twice, three or ten times, is answered each time as done, with no new version; another value is saved", async (t) => {
  covers(t, "memory#unchanged-save", "memory.memoryInjectBytes:max", "memory.memoryScopeBytes:max");
  for (const times of [2, 3, 10]) {
    const writes = Array.from({ length: times }, () => call("memory_write", { key: "colour", value: "teal" }));
    const h = await open(t, { memoryMode: "facts", memoryInjectBytes: 16384, memoryScopeBytes: 65536 }, [...writes, call("memory_write", { key: "colour", value: "blue" }), say("Done.")]);
    await h.send(`Remember teal ${times} times, then blue.`);
    const results = resultsOf(h);
    assert.equal(results.length, times + 1);
    assert.deepEqual(results[0], { text: 'Set "colour".', error: false });
    for (const result of results.slice(1, times)) {
      assert.deepEqual(result, { text: unchangedText("colour"), error: false });
      assert.doesNotMatch(result.text, /main|Memory unchanged|Error/);
    }
    assert.deepEqual(results[times], { text: 'Set "colour".', error: false });
    assert.match(blockOf(h.requests()[times]), /main\.colour: "teal"/);
    const file = JSON.parse(await readFile(join(h.home, "swarm-memory", "main.json"), "utf8"));
    assert.equal(file.version, 2);
    assert.deepEqual(file.entries, { colour: "blue" });
  }
  assert.equal(unchangedText("colour"), '"colour" already holds this value; nothing changed.');
});

test("a save past the size limit is refused with the Memory is full sentence; with no limit it is saved", async (t) => {
  covers(t, "memory#scope-full", "memory.memoryScopeBytes:min", "memory.memoryScopeBytes:unlimited");
  for (const [limit, full] of [[256, true], [null, false]]) {
    const h = await open(t, { memoryMode: "facts", memoryScopeBytes: limit }, [call("memory_write", { key: "essay", value: "w".repeat(300) }), say("Done.")]);
    await h.send("Remember the essay.");
    const text = toolResults(h.requests()[1]).at(-1).text;
    if (full) assert.equal(text, `Error: ${FULL_TEXT}`);
    else assert.equal(text, 'Set "essay".');
  }
});

test("with memory off no block is sent and the same value is saved again; an agent's own mode overrides the harness's", async (t) => {
  covers(t, "memory#off-nothing", "memory.memoryMode:off", "memory.memoryMode:per-agent");
  const h = await open(t, { memoryMode: "facts" }, [call("memory_write", { key: "colour", value: "teal" }), call("memory_write", { key: "colour", value: "teal" }), say("Done.")], {
    agentOptions: { lead: { memory: { memoryMode: "off" } } },
  });
  await h.send("Remember teal twice.");
  assert.equal(toolResults(h.requests()[2]).at(-1).text, 'Set "colour".');
  for (const request of h.requests()) assert.equal(blockOf(request), null);
  assert.doesNotMatch(systemText(h.requests()[2]), /remembered_facts/);
});

test("in digest mode a model writes a redacted digest of the turn, which the next request's block holds", async (t) => {
  covers(t, "memory#digest-capture", "memory.memoryMode:digest", "memory.memoryCaptureModel:empty");
  const h = await open(t, { memoryMode: "digest", memoryCaptureModel: "" }, [
    say("I added the contact form."),
    say('{"topic": "Contact page", "summary": "Added the contact form; the key sk-abcdefghijklmnopqrstuvwxyz stays out. Next: tests."}'),
    say("We were on the contact page."),
  ]);
  await h.send("Add a contact form.");
  await h.seen("feature", (event) => event.name === "memory-digest");
  const digestRequest = h.requests()[1];
  assert.match(textsOf(digestRequest).join("\n"), /^You are Kilo's session digest updater\./);
  assert.match(textsOf(digestRequest).join("\n"), /User: Add a contact form\.\nAssistant: I added the contact form\./);
  await h.send("Where did we stop?");
  assert.equal(blockOf(h.requests()[2]), `${BLOCK_PREFIX}main.digest.lead: "Contact page: Added the contact form; the key [redacted] stays out. Next: tests."\n${BLOCK_SUFFIX}`);
});

test("a digest model named by provider and model id writes the digest", async (t) => {
  covers(t, "memory.memoryCaptureModel:set");
  // The digest model is the scripted provider's model of a second agent, which never runs itself.
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["memory_write"] }, { id: "digester" }],
    options: { memory: { memoryMode: "digest", memoryCaptureModel: "scripted/digester" } },
    agentOptions: { digester: { memory: { memoryMode: "off" } } },
    script: { lead: [say("Done."), say("Next.")], digester: [say('{"topic": "Setup", "summary": "Set up the project."}')] },
  });
  await h.send("Set up.");
  await h.seen("feature", (event) => event.name === "memory-digest");
  assert.equal(h.requests("digester").length, 1);
  await h.send("Next?");
  assert.match(blockOf(h.requests().at(-1)), /main\.digest\.lead: "Setup: Set up the project\."/);
});
