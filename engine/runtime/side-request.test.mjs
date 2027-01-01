import assert from "node:assert/strict";
import { test } from "node:test";
import { SIDE_END, SIDE_ERROR, SIDE_WAIT, sideAsker, timeLimit } from "./side-request.mjs";

/** An assembler of the text a stream wrote, with DeepSeek Harness's shape. */
function assembler() {
  let text = "";
  return {
    finish: { kind: "stop" },
    push(chunk) {
      if (chunk.type === "text-delta") text += chunk.text;
      if (chunk.type === "finish") this.finish = chunk.reason;
    },
    blocks: () => [{ type: "text", text }],
  };
}

const failed = (failure, before = []) => [...before, { type: "finish", reason: { kind: "error", failure } }];
const wrote = (text) => [{ type: "text-delta", index: 0, text }];
const AWAY = { code: "SERVER", status: 503, message: "503: engine is recovering" };
const REQUEST = { provider: "local", model: "small", messages: [{ role: "user", content: [] }], purpose: "test" };

/** A side asker on scripted attempts: arrays of chunks, or functions of the request. `decide` answers each failure. */
function open(attempts, decide = () => undefined) {
  const requests = [];
  const events = [];
  const ctx = {
    llm: {
      stream(request) {
        requests.push(request);
        const next = attempts.shift();
        return (async function* () {
          yield* typeof next === "function" ? next(request) : next;
        })();
      },
    },
    emit: (name, data) => events.push([name, data]),
    async waterfall(name, payload, last) {
      events.push([name, payload]);
      return (await decide(payload)) ?? last();
    },
  };
  const ask = sideAsker(ctx, assembler);
  return { requests, events, named: (name) => events.filter(([event]) => event === name).map(([, data]) => data), ask: (more = {}) => ask({ session: { id: "s1" }, who: "the planner of lead", request: REQUEST, ...more }) };
}

test("a failure the listeners wait for is never seen by who asks, and the same request is sent again", async () => {
  const side = open([failed(AWAY), failed(AWAY, wrote("half")), wrote("whole")], () => ({ kind: "retry" }));
  const answer = await side.ask();
  assert.deepEqual([answer.finish.kind, answer.blocks[0].text, answer.expired], ["stop", "whole", false]);
  const sent = side.requests.map(({ signal: _signal, ...request }) => request);
  assert.deepEqual(sent, [sent[0], sent[0], sent[0]]);
  assert.equal(sent[0].messages, REQUEST.messages);
  const failures = side.named(SIDE_ERROR);
  assert.deepEqual(failures.map((payload) => [payload.asker.who, payload.asker.id === failures[0].asker.id, payload.wroteOutput, payload.provider, payload.model]), [["the planner of lead", true, false, "local", "small"], ["the planner of lead", true, true, "local", "small"]]);
  assert.deepEqual(side.named(SIDE_WAIT).map((wait) => wait.waiting), [true, false, true, false]);
  assert.deepEqual(side.named(SIDE_END).map((end) => end.answered), [true]);
});

test("a failure no listener takes reaches who asks, and a listener may give another in its place", async () => {
  const refusal = { code: "INVALID_REQUEST", status: 400, message: "400: no such model" };
  const refused = open([failed(refusal)]);
  assert.deepEqual((await refused.ask()).finish, { kind: "error", failure: refusal });
  assert.equal(refused.requests.length, 1);
  assert.deepEqual(refused.named(SIDE_END).map((end) => end.answered), [false]);
  const offline = { code: "OFFLINE", message: "The provider was away for 1 min." };
  assert.deepEqual((await open([failed(AWAY)], () => ({ kind: "fail", failure: offline })).ask()).finish.failure, offline);
});

test("a failure tells the listeners the tools its request offered, and none when it offered none", async () => {
  const tools = [{ name: "let_through" }];
  const offered = open([failed(AWAY)]);
  await offered.ask({ request: { ...REQUEST, tools } });
  assert.deepEqual(offered.named(SIDE_ERROR).map((payload) => payload.tools), [tools]);
  const none = open([failed(AWAY)]);
  await none.ask();
  assert.deepEqual(none.named(SIDE_ERROR).map((payload) => payload.tools), [[]]);
});

test("a prompt too long goes back to who asks without asking the listeners", async () => {
  const side = open([failed({ code: "CONTEXT_WINDOW_EXCEEDED", status: 400, message: "too long" })], () => ({ kind: "retry" }));
  assert.equal((await side.ask()).finish.failure.code, "CONTEXT_WINDOW_EXCEEDED");
  assert.equal(side.named(SIDE_ERROR).length, 0);
});

test("a stop during the wait rejects with its reason, and nothing more is sent", async () => {
  const stop = new AbortController();
  const side = open([failed(AWAY), wrote("never")], () => {
    stop.abort(new Error("stopped"));
    return { kind: "retry" };
  });
  await assert.rejects(side.ask({ signal: stop.signal }), /stopped/);
  assert.equal(side.requests.length, 1);
  assert.deepEqual(side.named(SIDE_WAIT).map((wait) => wait.waiting), [true, false]);
  assert.deepEqual(side.named(SIDE_END).map((end) => end.answered), [false]);
});

/** An attempt that hangs until its signal ends it. */
const hang = async function* ({ signal }) {
  await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
  yield { type: "finish", reason: { kind: "aborted", failure: { code: "ABORTED", message: "aborted" } } };
};

test("an answer that takes longer than the limit ends as expired, and no listener is asked", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const side = open([hang], () => ({ kind: "retry" }));
  const asked = side.ask({ limit: timeLimit(1000) });
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(1000);
  assert.equal((await asked).expired, true);
  assert.equal(side.named(SIDE_ERROR).length, 0);
});

test("a time limit counts the attempts that brought an answer, not those that failed nor the time between", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  assert.equal(timeLimit(null), null);
  const limit = timeLimit(1000);
  const away = limit.start();
  t.mock.timers.tick(900);
  away.stop(false);
  t.mock.timers.tick(3_600_000);
  assert.equal(away.signal.aborted, false);
  const first = limit.start();
  t.mock.timers.tick(700);
  first.stop(true);
  const second = limit.start();
  t.mock.timers.tick(299);
  assert.equal(second.signal.aborted, false);
  t.mock.timers.tick(1);
  assert.equal(second.signal.aborted, true);
});
