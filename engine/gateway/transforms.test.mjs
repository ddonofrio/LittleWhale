// Running a node's transforms over one exchange: which apply, their order, holding back and flushing, and failures.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createTransformRun } from "./transforms.mjs";

/** A run over `transforms` with a fresh context, and the failures it reported. */
function runOf(transforms, context = {}) {
  const failures = [];
  const run = createTransformRun(transforms, context, (id, phase, error) => failures.push({ id, phase, message: error.message }));
  return { run, failures, context };
}

test("request transforms run in order, may be async, and get the context", async () => {
  const { run } = runOf([
    { id: "a", request: (body, context) => ({ ...body, seen: [...body.seen, `a:${context.node}`] }) },
    { id: "b", request: async (body) => ({ ...body, seen: [...body.seen, "b"] }) },
  ], { node: "n1" });
  assert.deepEqual(await run.request({ seen: [] }), { seen: ["a:n1", "b"] });
});

test("a transform that returns nothing keeps the body it changed in place", async () => {
  const { run } = runOf([{ id: "a", request(body) { body.temperature = 0.2; } }]);
  assert.deepEqual(await run.request({ model: "m" }), { model: "m", temperature: 0.2 });
});

test("a transform whose applies returns false does not run", async () => {
  const { run } = runOf([{ id: "a", applies: (context) => context.model === "x", request: () => ({ changed: true }) }], { model: "y" });
  assert.deepEqual(await run.request({ same: true }), { same: true });
  assert.equal(run.has("request"), false);
});

test("a throwing transform is reported and the exchange goes on as if it were absent", async () => {
  const { run, failures } = runOf([
    { id: "bad", request(body) { body.half = true; throw new Error("boom"); }, response: () => ({ never: true }) },
    { id: "good", request: (body) => ({ ...body, good: true }) },
  ]);
  assert.deepEqual(await run.request({ x: 1 }), { x: 1, good: true });
  assert.deepEqual(failures, [{ id: "bad", phase: "request", message: "boom" }]);
  assert.deepEqual(await run.response({ y: 1 }), { y: 1 });
});

test("a throwing applies is reported and the transform does not run", async () => {
  const { run, failures } = runOf([{ id: "bad", applies() { throw new Error("no"); }, request: () => ({ changed: true }) }]);
  assert.deepEqual(await run.request({ x: 1 }), { x: 1 });
  assert.deepEqual(failures, [{ id: "bad", phase: "applies", message: "no" }]);
});

test("response transforms run in order on the answer", async () => {
  const { run } = runOf([
    { id: "a", response: (body) => ({ ...body, order: [...body.order, "a"] }) },
    { id: "b", response: (body) => ({ ...body, order: [...body.order, "b"] }) },
  ]);
  assert.deepEqual(await run.response({ order: [] }), { order: ["a", "b"] });
});

test("a stream transform may pass, replace, split, or hold back a chunk", async () => {
  const { run } = runOf([{
    id: "t",
    stream: () => ({
      chunk(payload) {
        if (payload.n === 1) return payload;
        if (payload.n === 2) return { n: 20 };
        if (payload.n === 3) return [{ n: 30 }, null, { n: 31 }];
        return null;
      },
    }),
  }]);
  const stream = run.stream();
  const out = [];
  for (const n of [1, 2, 3, 4]) out.push(...(await stream.chunk({ n })));
  out.push(...(await stream.end()));
  assert.deepEqual(out, [{ n: 1 }, { n: 20 }, { n: 30 }, { n: 31 }]);
});

test("chunks held back are flushed at the end, through the transforms after the one that held them", async () => {
  const { run } = runOf([
    {
      id: "hold",
      stream() {
        const held = [];
        return { chunk(payload) { held.push(payload); return null; }, end: () => held };
      },
    },
    { id: "tag", stream: () => ({ chunk: (payload) => ({ ...payload, tagged: true }), end: () => [{ last: true }] }) },
  ]);
  const stream = run.stream();
  assert.deepEqual(await stream.chunk({ n: 1 }), []);
  assert.deepEqual(await stream.chunk({ n: 2 }), []);
  assert.deepEqual(await stream.end(), [{ n: 1, tagged: true }, { n: 2, tagged: true }, { last: true }]);
});

test("stream transforms see each chunk in the order given", async () => {
  const seen = [];
  const { run } = runOf(["a", "b", "c"].map((id) => ({ id, stream: () => ({ chunk(payload) { seen.push(id); return payload; } }) })));
  await run.stream().chunk({});
  assert.deepEqual(seen, ["a", "b", "c"]);
});

test("a stream transform that throws passes the chunk on and is left out for the rest of the stream", async () => {
  let calls = 0;
  const { run, failures } = runOf([{
    id: "bad",
    stream: () => ({
      chunk(payload) {
        calls++;
        payload.touched = true;
        throw new Error("broken");
      },
      end: () => [{ never: true }],
    }),
  }]);
  const stream = run.stream();
  assert.deepEqual(await stream.chunk({ n: 1 }), [{ n: 1 }]);
  assert.deepEqual(await stream.chunk({ n: 2 }), [{ n: 2 }]);
  assert.deepEqual(await stream.end(), []);
  assert.equal(calls, 1);
  assert.deepEqual(failures, [{ id: "bad", phase: "chunk", message: "broken" }]);
});

test("a transform's stream function that throws is reported and skipped", async () => {
  const { run, failures } = runOf([{ id: "bad", stream() { throw new Error("cannot"); } }]);
  const stream = run.stream();
  assert.deepEqual(await stream.chunk({ n: 1 }), [{ n: 1 }]);
  assert.deepEqual(failures, [{ id: "bad", phase: "stream", message: "cannot" }]);
});

test("a transform may keep notes on the context under its id", async () => {
  const { run, context } = runOf([{
    id: "notes",
    request(body, context) { context.notes = { asked: body.model }; return body; },
    response(body, context) { return { ...body, asked: context.notes.asked }; },
  }]);
  await run.request({ model: "m" });
  assert.deepEqual(await run.response({}), { asked: "m" });
  assert.deepEqual(context.notes, { asked: "m" });
});
