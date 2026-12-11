// The offline-wait feature through the public API, on the scripted model behind a TCP proxy the test opens and
// closes: a provider that goes away and comes back, one that stays away, and one that is slow but there.
import assert from "node:assert/strict";
import { createServer, connect } from "node:net";
import { covers, harness, hang, say, test } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["model-request-retry", "stream-timeouts", "offline-wait"];

const records = (h) => h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/offline-wait").map((event) => event.data);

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
