// wireNode's opening on a branch of a saved session, with a client and a bridge that stand in for the runtime: what
// the node does when the runtime writes the branch but cannot continue it. The end-to-end tests of branching are in
// features/session-store/e2e/fork.e2e.mjs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createEventHub } from "./events.mjs";
import { wireNode } from "./node.mjs";

/** A client and a bridge whose runtime is healthy, writes the branch `branched`, and fails to resume it. */
function standIns({ branched = "session-branch", resume = () => Promise.reject(new Error("the log is damaged")) } = {}) {
  const calls = [];
  let handlers;
  const client = {
    options: {},
    subscribe: () => {
      // The subscription ends when it is closed, as the SDK client's does.
      let end;
      const ended = new Promise((resolve, reject) => (end = () => reject(new Error("closed"))));
      ended.catch(() => {});
      return { next: () => ended, close: () => end() };
    },
    start: () => {},
    onRequest: () => {},
    initialize: async () => {
      // The runtime reports healthy once it is started.
      queueMicrotask(() => handlers.onNotification("health", { ok: true }));
    },
    resumeSession: (id) => {
      calls.push(["resume", id]);
      return resume(id);
    },
    close: async () => calls.push(["close"]),
  };
  const bridge = {
    connected: Promise.resolve(),
    request: async (method, params) => {
      calls.push([method, params.session]);
      return { session: branched, from: params.session, inherited: 3 };
    },
  };
  const input = {
    id: "n1",
    client,
    bridge,
    setBridgeHandlers: (next) => (handlers = next),
    hub: createEventHub(),
    route: { cwd: "/work" },
    capabilities: {},
    notes: [],
    session: "session-saved",
    fork: true,
    models: {},
    release: async () => calls.push(["release"]),
  };
  return { input, calls };
}

test("a branch the runtime wrote but cannot continue is discarded, and the error names the saved session", async () => {
  const { input, calls } = standIns();
  const discarded = [];
  await assert.rejects(wireNode({ ...input, discard: async (id) => (discarded.push(id), calls.push(["discard", id])) }), (error) => {
    assert.equal(error.code, "SESSION_UNAVAILABLE");
    assert.equal(error.message, "The branch of session-saved cannot be continued: the log is damaged");
    return true;
  });
  assert.deepEqual(discarded, ["session-branch"]);
  // The runtime is closed before the branch's files are removed.
  const order = calls.map(([name]) => name);
  assert.ok(order.indexOf("close") >= 0 && order.indexOf("close") < order.indexOf("discard"));
});

test("a session continued without fork is never discarded when it cannot be continued", async () => {
  const { input } = standIns();
  const discarded = [];
  await assert.rejects(wireNode({ ...input, fork: false, discard: async (id) => discarded.push(id) }), (error) => {
    assert.equal(error.message, "The session session-saved cannot be continued: the log is damaged");
    return true;
  });
  assert.deepEqual(discarded, []);
});

test("a branch that cannot be discarded still fails with the error of its resume", async () => {
  const { input } = standIns();
  await assert.rejects(
    wireNode({
      ...input,
      discard: async () => {
        throw new Error("disk gone");
      },
    }),
    (error) => error.code === "SESSION_UNAVAILABLE" && /^The branch of session-saved cannot be continued/.test(error.message),
  );
});
