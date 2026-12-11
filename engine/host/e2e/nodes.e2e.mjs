// Opening and closing nodes through the public API: continuing a session, refusing what cannot be opened, and
// keeping two nodes of one engine apart.
import assert from "node:assert/strict";
import { harness, lastUserText, say, test } from "../../testing/index.mjs";

test("a closed node's session continues on a new node, and the next request carries the earlier conversation", async (t) => {
  const h = await harness(t, { script: [say("First answer."), say("Second answer.")] });
  await h.send("Remember the word teapot.");
  const session = h.node.session;
  await h.node.close();
  assert.equal(h.node.status, "closed");
  const again = await h.open({ session });
  assert.equal(again.session, session);
  const answer = await again.send({ text: "Which word?" });
  assert.equal(answer.text, "Second answer.");
  const last = h.requests().at(-1);
  assert.equal(lastUserText(last), "Which word?");
  assert.match(JSON.stringify(last.body.messages), /Remember the word teapot\./);
  assert.match(JSON.stringify(last.body.messages), /First answer\./);
  // The resumed lead keeps its preset: its persona is the system prompt again.
  assert.match(JSON.stringify(last.body.messages), /You are lead\./);
});

test("opening an unknown session is refused with SESSION_UNAVAILABLE", async (t) => {
  const h = await harness(t, { script: [] });
  await assert.rejects(h.open({ session: "session-does-not-exist" }), (error) => error.code === "SESSION_UNAVAILABLE" && /session-does-not-exist/.test(error.message));
});

test("a definition with problems is refused with DEFINITION_INVALID listing every problem", async (t) => {
  // The option's value is checked against the environment feature's choices, so the node mounts it.
  const h = await harness(t, { features: ["environment"], script: [] });
  const definition = { ...h.definition, name: 7, agents: [{ ...h.definition.agents[0], tools: ["no-such-tool"] }], options: { environment: { outside: "sometimes" } } };
  await assert.rejects(h.engine.open(h.request({ definition })), (error) => {
    assert.equal(error.code, "DEFINITION_INVALID");
    const paths = error.problems.map((problem) => problem.path);
    assert.ok(paths.includes("name"), paths.join(", "));
    assert.ok(paths.some((path) => path.startsWith("agents[0].tools")), paths.join(", "));
    assert.ok(paths.some((path) => path.startsWith("options.environment")), paths.join(", "));
    return true;
  });
});

/** A feature whose root row throws when it loads. */
const throwing = {
  id: "throws",
  title: "Throws",
  options: [],
  compile: () => ({ root: [{ id: "throwing-row", name: new URL("./fixtures/throwing-plugin.mjs", import.meta.url).href }] }),
};

/** A feature whose root row waits for a service nothing provides. */
const waiting = {
  id: "waits",
  title: "Waits",
  options: [],
  compile: () => ({ root: [{ id: "waiting-row", name: new URL("./fixtures/waiting-plugin.mjs", import.meta.url).href }] }),
};

test("a runtime with a throwing row and a plugin waiting for a missing service is refused with RUNTIME_UNHEALTHY naming each", async (t) => {
  await assert.rejects(harness(t, { script: [], features: [throwing, waiting] }), (error) => {
    assert.equal(error.code, "RUNTIME_UNHEALTHY");
    const rows = Object.fromEntries(error.rows.map((row) => [row.id, row]));
    assert.equal(rows["throwing-row"]?.state, "failed", JSON.stringify(error.rows));
    assert.match(rows["throwing-row"].error, /This row fails on purpose\./);
    assert.equal(rows["waiting-row"]?.state, "pending", JSON.stringify(error.rows));
    assert.match(rows["waiting-row"].error, /littlewhale-no-such-service/);
    return true;
  });
});

test("two nodes of one engine do not see each other's requests or events", async (t) => {
  const h = await harness(t, { script: [say("Answer one."), say("Answer two.")] });
  const other = await h.open();
  const otherEvents = [];
  other.on("*", (event) => otherEvents.push(event));
  const first = await h.send("Only for the first node.");
  const second = await other.send({ text: "Only for the second node." });
  assert.notEqual(first.session, second.session);
  const mine = h.eventsOf("session").map((event) => event.session);
  assert.ok(mine.length && mine.every((session) => session === h.node.session));
  assert.ok(otherEvents.filter((event) => event.type === "session").every((event) => event.session === other.session));
  assert.ok(!JSON.stringify(otherEvents).includes("Only for the first node."));
  const [one, two] = h.requests();
  assert.ok(!JSON.stringify(two.body.messages).includes("Only for the first node."));
  assert.ok(JSON.stringify(one.body.messages).includes("Only for the first node."));
  assert.ok(JSON.stringify(two.body.messages).includes("Only for the second node."));
});
