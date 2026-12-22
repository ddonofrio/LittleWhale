// The offline-wait feature through the public API, on the scripted model behind a TCP proxy the test opens and
// closes: a provider that goes away and comes back, one that stays away, and one that is slow but there; and on a
// scripted host that stays up and answers that it is not serving (a local model server restarting behind a front
// that stays up), one that keeps answering so, and one that is busy.
import assert from "node:assert/strict";
import { createServer, connect } from "node:net";
import { calls, covers, fail, harness, hang, rateLimit, raw, say, test } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["model-request-retry", "stream-timeouts", "offline-wait"];

const records = (h) => h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/offline-wait").map((event) => event.data);
/** The notice that the provider is back, which travels apart from the answer and may come after it. */
const backNotice = (h) => h.seen("notice", (event) => event.feature === "offline-wait" && /is back/.test(event.text));

/**
 * A TCP proxy to the scripted model that can go down (refusing connections) and come back on the same port.
 * @param {import("node:test").TestContext} t
 */
async function proxy(t) {
  let target = null;
  let port = 0;
  let server = null;
  const sockets = new Set();
  const up = () => new Promise((resolve) => {
    server = createServer((socket) => {
      const upstream = connect(target.port, target.hostname);
      sockets.add(socket).add(upstream);
      socket.pipe(upstream).pipe(socket);
      const close = () => (socket.destroy(), upstream.destroy());
      socket.on("error", close).on("close", close);
      upstream.on("error", close).on("close", close);
    });
    server.listen(port, "127.0.0.1", () => {
      port = server.address().port;
      resolve();
    });
  });
  const down = () => new Promise((resolve) => {
    for (const socket of sockets) socket.destroy();
    sockets.clear();
    server.close(() => resolve());
  });
  await up();
  t.after(() => (server.listening ? down() : undefined));
  return {
    url(baseURL) {
      target = new URL(baseURL);
      return `http://127.0.0.1:${port}${target.pathname}`;
    },
    up,
    down,
  };
}

/** A harness whose provider is reached through `gate`. */
const behind = (t, gate, offlineWait, script = [say("Done.")]) =>
  harness(t, { features: FEATURES, options: { "offline-wait": { offlineWait }, "model-request-retry": { modelRetries: 0 } }, script, providerURL: (url) => gate.url(url) });

/** Send while the provider is down, and bring it back once the agent waits for it. */
async function downThenBack(t, offlineWait) {
  const gate = await proxy(t);
  const h = await behind(t, gate, offlineWait);
  await gate.down();
  const sent = h.send("Hello.");
  await h.next("session", (event) => event.event.type === "plugin:littlewhale/offline-wait");
  await gate.up();
  const answer = await sent;
  return { h, answer };
}

test("a provider that goes away and comes back is waited for, and the turn completes", async (t) => {
  covers(t, "offline-wait#offline-then-restored", "offline-wait.offlineWait:typical");
  const { h, answer } = await downThenBack(t, 1);
  assert.equal(answer.text, "Done.");
  assert.deepEqual(records(h).map((record) => record.state), ["offline", "restored"]);
  await backNotice(h);
  const texts = h.eventsOf("notice").filter((event) => event.feature === "offline-wait").map((event) => event.text);
  assert.equal(texts.length, 2);
  assert.match(texts[0], /cannot be reached/);
});

test("the longest wait and no limit both wait for the provider", async (t) => {
  covers(t, "offline-wait.offlineWait:max", "offline-wait.offlineWait:unlimited");
  for (const offlineWait of [10080, null]) {
    const { h, answer } = await downThenBack(t, offlineWait);
    assert.equal(answer.text, "Done.", String(offlineWait));
    assert.equal(records(h).at(-1).state, "restored");
  }
});

test("with no wait, an unreachable provider ends the turn at once", async (t) => {
  covers(t, "offline-wait.offlineWait:min");
  const gate = await proxy(t);
  const h = await behind(t, gate, 0);
  await gate.down();
  const answer = await h.send("Hello.");
  assert.equal(answer.error, true);
  assert.deepEqual(records(h), []);
});

test("a provider that stays away past the wait ends the turn with OFFLINE", async (t) => {
  covers(t, "offline-wait#wait-expired");
  const gate = await proxy(t);
  const h = await behind(t, gate, 1);
  await gate.down();
  const answer = await h.send("Hello.");
  assert.equal(answer.error, true);
  assert.deepEqual(records(h).map((record) => record.state), ["offline", "expired"]);
  assert.ok(JSON.stringify(h.sessionEvents().filter((event) => event.type === "turn/end")).includes("OFFLINE"));
});

test("a provider that is slow but there never enters the offline wait", async (t) => {
  covers(t, "offline-wait#slow-is-not-offline");
  const gate = await proxy(t);
  const h = await harness(t, {
    features: FEATURES,
    options: { "offline-wait": { offlineWait: 1 }, "stream-timeouts": { firstTokenTimeout: 1, stallTimeout: 120, stallRetries: 0 }, "model-request-retry": { retryInitialDelayMs: 100 } },
    script: [hang(), say("Done.")],
    providerURL: (url) => gate.url(url),
  });
  const answer = await h.send("Hello.");
  assert.equal(answer.text, "Done.");
  assert.deepEqual(records(h), []);
});

const retryRecords = (h) => h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/model-request-retry").map((event) => event.data);

/** The answers a local model server gave while it restarted behind a front that stayed up, in the order they came. */
const SHUTTING_DOWN = raw([{ error: { message: "server is shutting down", type: "server_error" } }]);
const LOST_SERVER = fail(502, { message: "Lost connection to the model server. It may have crashed -- try reloading the model.", type: "api_error" });
const NO_MODEL = fail(400, { message: "No model loaded. Call POST /models/load first. Or enable Model auto-switch (Settings > API) to load a requested model automatically.", type: "invalid_request_error" });

test("a provider whose host answers that it is not serving is waited for through a restart, as one wait", async (t) => {
  covers(t, "offline-wait#not-serving-then-serving");
  const h = await harness(t, {
    features: FEATURES,
    options: { "offline-wait": { offlineWait: 5 }, "model-request-retry": { modelRetries: 4 } },
    script: [SHUTTING_DOWN, LOST_SERVER, NO_MODEL, say("Done.")],
  });
  const answer = await h.send("Hello.");
  assert.equal(answer.error, false);
  assert.equal(answer.text, "Done.");
  assert.deepEqual(records(h).map((record) => record.state), ["offline", "restored"]);
  assert.equal(records(h)[0].way, "not-serving");
  assert.deepEqual(retryRecords(h).filter((record) => record.kind === "give-up"), []);
  await backNotice(h);
  const texts = h.eventsOf("notice").filter((event) => event.feature === "offline-wait").map((event) => event.text);
  assert.equal(texts.length, 2);
  assert.match(texts[0], /not serving/);
});

test("a host that refuses connections, then answers that it has no model loaded, is one wait", async (t) => {
  covers(t, "offline-wait#not-serving-then-serving");
  const gate = await proxy(t);
  const h = await behind(t, gate, 5, [NO_MODEL, say("Done.")]);
  await gate.down();
  const sent = h.send("Hello.");
  await h.next("session", (event) => event.event.type === "plugin:littlewhale/offline-wait");
  await gate.up();
  const answer = await sent;
  assert.equal(answer.text, "Done.");
  assert.deepEqual(records(h).map((record) => [record.state, record.way]), [["offline", "unreachable"], ["restored", undefined]]);
});

test("a provider that keeps answering that it is not serving past the wait ends the turn with OFFLINE", async (t) => {
  covers(t, "offline-wait#not-serving-expired");
  const h = await harness(t, {
    features: FEATURES,
    options: { "offline-wait": { offlineWait: 1 }, "model-request-retry": { modelRetries: 0 } },
    script: [fail(503, { message: "Loading model", type: "unavailable_error" })],
    onExhausted: "repeat-last",
  });
  const answer = await h.send("Hello.");
  assert.equal(answer.error, true);
  assert.deepEqual(records(h).map((record) => record.state), ["offline", "expired"]);
  assert.ok(JSON.stringify(h.sessionEvents().filter((event) => event.type === "turn/end")).includes("OFFLINE"));
});

test("a provider that is busy is not away: its failures stay with the retries", async (t) => {
  covers(t, "offline-wait#busy-is-not-away");
  const h = await harness(t, {
    features: FEATURES,
    options: { "offline-wait": { offlineWait: 1 }, "model-request-retry": { modelRetries: 3, retryInitialDelayMs: 100 } },
    script: [rateLimit(1), fail(529, { message: "Overloaded", type: "overloaded_error" }), fail(503, { message: "The engine is currently overloaded, please try again later.", type: "server_error" }), say("Done.")],
  });
  const answer = await h.send("Hello.");
  assert.equal(answer.text, "Done.");
  assert.deepEqual(records(h), []);
  assert.equal(retryRecords(h).filter((record) => record.kind === "retry").length, 3);
});

test("two agents waiting for one provider are one outage to the person, and each has its own records", async (t) => {
  covers(t, "offline-wait#one-outage");
  // The provider serves again once it has refused both subagents.
  const refused = new Set();
  const respond = (request) => {
    const who = /Do (one|two)\./.exec(JSON.stringify(request.body.messages))[1];
    if (refused.size === 2) return say(`Did ${who}.`);
    refused.add(who);
    return fail(503, { message: "engine is recovering; retry shortly" });
  };
  const launch = (task) => ({ name: "subagent", args: { description: task, agent: "coder", prompt: `Do ${task}.` } });
  const h = await harness(t, {
    features: [...FEATURES, "agent-definition", "subagents", "agent-messaging"],
    agents: [{ tools: ["subagent"] }, { id: "coder", tools: [] }],
    swarm: { subagents: { enabled: true, agentIds: ["coder"], parallel: 2, serial: null, stopOthers: false } },
    options: { "offline-wait": { offlineWait: 5 }, "model-request-retry": { modelRetries: 0 } },
    routes: [{ match: (request) => request.model === "coder", respond }],
    script: { lead: [calls([launch("one"), launch("two")]), say("Both are done.")] },
  });
  assert.equal((await h.send("Have both done.")).text, "Both are done.");
  await backNotice(h);
  assert.deepEqual(h.eventsOf("notice").filter((event) => event.feature === "offline-wait").map((event) => /is back/.test(event.text)), [false, true]);
  const sessions = h.eventsOf("agent").filter((event) => event.agentId === "coder" && event.change === "started").map((event) => event.session);
  assert.equal(sessions.length, 2);
  const waited = sessions.map((session) => h.sessionEvents(session).filter((event) => event.type === "plugin:littlewhale/offline-wait").map((event) => event.data));
  for (const own of waited) assert.deepEqual(own.map((record) => record.state), ["offline", "restored"]);
  assert.deepEqual(waited.map((own) => own[0].who).sort(), ["coder-1", "coder-2"]);
});
