// The client-tools feature through the public API: a tool the client declares is offered to the lead; under
// round-trip a call becomes an interaction whose answer is the tool's result, a second answer is refused, and past
// the time-out the model reads that the client did not answer; under end-turn a call ends the turn and its answer
// reaches the agent with the next message; a tool named like an engine tool, or any tool with the feature off, is
// not offered and a note says so. An answer marked `finalAnswer` makes the agent's next request its final answer,
// without tools, through the step-limit feature's final pass, after every call of the step was answered.
import assert from "node:assert/strict";
import { call, calls, covers, harness, lastUserText, say, test, toolNames, toolResults } from "../../../testing/index.mjs";
import { notOfferedNote } from "../rules.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["client-tools"];

const LOCATION = { name: "get_location", description: "Get the user's location.", parameters: { type: "object", properties: { precision: { type: "string", description: "city or street" } } } };

const WEATHER = { name: "get_weather", description: "Get the weather where the user is.", parameters: { type: "object", properties: {} } };
/** The features of a test of finalAnswer: the final pass is the step-limit feature's. */
const WITH_FINAL_PASS = ["client-tools", "step-limit"];

/** Answers each tool interaction with what `respond` gives for it. */
const answering = (respond) => (request) => (request.kind === "tool" ? respond(request) : undefined);

test("under round-trip, a declared tool is offered, its call reaches the client, and the answer is the result", async (t) => {
  covers(t, "client-tools#offered", "client-tools#round-trip-result", "client-tools.clientToolMode:round-trip", "preset:littlewhale");
  const h = await harness(t, {
    features: FEATURES,
    client: { tools: [LOCATION] },
    answer: answering((request) => (request.arguments.precision === "street" ? { text: "The user did not allow it.", error: true } : { text: "Paris" })),
    script: [call("get_location", { precision: "city" }), call("get_location", { precision: "street" }), say("You are in Paris.")],
  });
  const answer = await h.send("Where am I?");
  assert.equal(answer.text, "You are in Paris.");
  assert.deepEqual(toolNames(h.requests()[0]), ["get_location"]);
  const [first] = h.eventsOf("interaction");
  assert.equal(first.kind, "tool");
  assert.equal(first.tool, "get_location");
  assert.equal(first.session, h.node.session);
  assert.deepEqual(first.arguments, { precision: "city" });
  assert.equal(toolResults(h.requests()[1]).at(-1).text, "Paris");
  assert.equal(toolResults(h.requests()[2]).at(-1).text, "Error: The user did not allow it.");
  assert.deepEqual(h.eventsOf("interaction-closed").map((event) => event.outcome), ["answered", "answered"]);
});

test("a second answer to the same call is refused", async (t) => {
  covers(t, "client-tools#second-answer-refused");
  const h = await harness(t, {
    features: FEATURES,
    client: { tools: [LOCATION] },
    answer: answering((request) => {
      h.answer(request.id, { text: "Paris" });
      assert.throws(() => h.answer(request.id, { text: "Rome" }), (error) => error.code === "INVALID_REQUEST");
      return undefined;
    }),
    script: [call("get_location", {}), say("Paris.")],
  });
  await h.send("Where am I?");
  assert.equal(toolResults(h.requests()[1]).at(-1).text, "Paris");
});

test("under round-trip, a call the client does not answer within the shortest time-out reads that it did not answer", async (t) => {
  covers(t, "client-tools#timeout", "client-tools.clientToolTimeoutSeconds:min");
  const h = await harness(t, {
    features: FEATURES,
    options: { "client-tools": { clientToolTimeoutSeconds: 30 } },
    client: { tools: [LOCATION] },
    answer: () => undefined,
    script: [call("get_location", {}), say("No answer.")],
  });
  const answer = await h.send("Where am I?");
  assert.equal(answer.text, "No answer.");
  assert.deepEqual(h.eventsOf("interaction-closed").map((event) => event.outcome), ["expired"]);
  assert.equal(toolResults(h.requests()[1]).at(-1).text, "The client did not answer the call to get_location within 30 seconds, so it did not run. Continue without its result, or call it again if it is needed.");
});

/** A round-trip call answered at once, whose interaction expires `seconds` after the send. */
async function expiresAfter(t, seconds) {
  const h = await harness(t, {
    features: FEATURES,
    options: { "client-tools": { clientToolTimeoutSeconds: seconds } },
    client: { tools: [LOCATION] },
    answer: answering(() => ({ text: "Paris" })),
    script: [call("get_location", {}), say("Paris.")],
  });
  const before = Date.now();
  await h.send("Where am I?");
  const expires = Date.parse(h.eventsOf("interaction")[0].expiresAt);
  assert.ok(Math.abs(expires - before - seconds * 1000) < 30_000, `expires ${expires - before} ms after the send`);
  assert.equal(toolResults(h.requests()[1]).at(-1).text, "Paris");
}

test("under round-trip, a call waits for the client as long as a time-out of 600 seconds says", async (t) => {
  covers(t, "client-tools.clientToolTimeoutSeconds:typical");
  await expiresAfter(t, 600);
});

test("the longest time-out is accepted, and a call waits for the client as long as it says", async (t) => {
  covers(t, "client-tools.clientToolTimeoutSeconds:max");
  await expiresAfter(t, 3600);
});

test("under end-turn, a call ends the turn and reaches the client, and its answer reaches the agent with the next message", async (t) => {
  covers(t, "client-tools.clientToolMode:end-turn", "client-tools#end-turn-reports", "client-tools#end-turn-result-next", "preset:unsloth");
  const h = await harness(t, {
    features: FEATURES,
    preset: "unsloth",
    client: { tools: [LOCATION] },
    answer: () => undefined,
    script: [call("get_location", {}), say("You are in Paris.")],
  });
  const first = await h.send("Where am I?");
  assert.equal(first.error, false);
  assert.equal(h.requests().length, 1);
  const [interaction] = h.eventsOf("interaction");
  assert.equal(interaction.kind, "tool");
  assert.equal(interaction.expiresAt, null);
  assert.equal(h.lastToolResult().text, "The client runs get_location itself; its result will come with the next message. End your turn now.");
  h.answer(interaction.id, { text: "Paris" });
  const second = await h.send("Here is the result.");
  assert.equal(second.text, "You are in Paris.");
  const messages = h.requests()[1].body.messages.filter((message) => message.role === "user").map((message) => (typeof message.content === "string" ? message.content : message.content.map((part) => part.text).join("")));
  assert.ok(messages.includes(`The client ran get_location (call ${interaction.call}) and returned:\nParis`), messages.join(" | "));
  assert.match(lastUserText(h.requests()[1]), /Here is the result\.|The client ran get_location/);
});

test("a client tool named like a tool of the engine is not offered, and a note tells the client", async (t) => {
  covers(t, "client-tools#collision");
  const h = await harness(t, {
    features: FEATURES,
    families: ["files"],
    client: { tools: [{ name: "read", description: "Read something." }, { name: "mcp__x__y" }, LOCATION] },
    script: [say("Ready.")],
  });
  await h.send("Hello.");
  assert.deepEqual(toolNames(h.requests()[0]), ["get_location"]);
  assert.ok(h.node.notes.includes(notOfferedNote("read", "the engine has a tool of that name, which wins")));
  assert.ok(h.node.notes.includes(notOfferedNote("mcp__x__y", "the engine has a tool of that name, which wins")));
});

test("with client tools off, none is offered, and a note says so", async (t) => {
  covers(t, "client-tools.clientToolMode:off", "preset:deepseek");
  const h = await harness(t, { features: FEATURES, preset: "deepseek", client: { tools: [LOCATION] }, script: [say("Ready.")] });
  await h.send("Hello.");
  assert.deepEqual(toolNames(h.requests()[0]), []);
  assert.ok(h.node.notes.includes(notOfferedNote("get_location", "this harness does not offer the client's tools (clientToolMode is off)")));
});

test("under round-trip, an answer marked finalAnswer makes the next request the final pass, after the step's other calls are answered", async (t) => {
  covers(t, "client-tools#final-answer");
  const h = await harness(t, {
    features: WITH_FINAL_PASS,
    client: { tools: [LOCATION, WEATHER] },
    answer: answering((request) => (request.tool === "get_location" ? { text: "Paris. That is all you need: answer now.", finalAnswer: true } : { text: "Sunny" })),
    script: [calls([{ name: "get_location", args: {} }, { name: "get_weather", args: {} }]), say("You are in Paris, and it is sunny.")],
  });
  const answer = await h.send("Where am I, and what is the weather?");
  assert.equal(answer.text, "You are in Paris, and it is sunny.");
  assert.deepEqual(h.requests().map((request) => request.body.tool_choice ?? null), [null, "none"]);
  // Both calls of the step ran and were answered by the client.
  assert.deepEqual(h.eventsOf("interaction").map((event) => event.tool), ["get_location", "get_weather"]);
  assert.deepEqual(toolResults(h.requests()[1]).map((result) => result.text), ["Paris. That is all you need: answer now.", "Sunny"]);
  assert.equal(h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/step-limit" && event.data.kind === "final-pass").length, 1);
});

test("under round-trip, an answer marked finalAnswer and error is an error, and the next request is the final pass", async (t) => {
  covers(t, "client-tools#final-answer");
  const h = await harness(t, {
    features: WITH_FINAL_PASS,
    client: { tools: [LOCATION] },
    answer: answering(() => ({ text: "Your work is over. End your turn.", error: true, finalAnswer: true })),
    script: [call("get_location", {}), say("Done.")],
  });
  await h.send("Where am I?");
  assert.equal(toolResults(h.requests()[1]).at(-1).text, "Error: Your work is over. End your turn.");
  assert.equal(h.requests()[1].body.tool_choice, "none");
});

test("under round-trip, an answer without finalAnswer leaves the tools to the model", async (t) => {
  covers(t, "client-tools#final-answer");
  const h = await harness(t, {
    features: WITH_FINAL_PASS,
    client: { tools: [LOCATION] },
    answer: answering(() => ({ text: "Paris", finalAnswer: false })),
    script: [call("get_location", {}), call("get_location", {}), say("Paris.")],
  });
  await h.send("Where am I?");
  assert.deepEqual(h.requests().map((request) => request.body.tool_choice ?? null), [null, null, null]);
  assert.equal(h.eventsOf("interaction").length, 2);
});

test("an answer whose finalAnswer is not true or false is refused", async (t) => {
  covers(t, "client-tools#final-answer");
  const h = await harness(t, {
    features: FEATURES,
    client: { tools: [LOCATION] },
    answer: answering((request) => {
      assert.throws(() => h.answer(request.id, { text: "Paris", finalAnswer: "yes" }), (error) => error.code === "INVALID_REQUEST");
      return { text: "Paris" };
    }),
    script: [call("get_location", {}), say("Paris.")],
  });
  await h.send("Where am I?");
  assert.equal(toolResults(h.requests()[1]).at(-1).text, "Paris");
});
