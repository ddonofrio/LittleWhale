import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, withLateTools } from "./late-tools.mjs";

/** The plugin on a stand-in runtime with one agent, whose tools come and go with `offered`. */
function runtime() {
  const listeners = {};
  const disposers = [];
  const systemPrompt = { refreshContext: (assembly) => ({ ...assembly, refreshed: true }) };
  const refresh = systemPrompt.refreshContext;
  const sets = [];
  const ctx = {
    systemPrompt,
    offered: ["read"],
    on: (event, listener) => (listeners[event] ??= []).push(listener),
    effect: (setup) => disposers.push(setup()),
    provide: (name, service) => (ctx[name] = service),
    tools: {
      async resolve() {
        const set = { names: [...ctx.offered], disposed: false, dispose: () => (set.disposed = true) };
        sets.push(set);
        return set;
      },
      definitions: (_agent, set) => set.names.map((name) => ({ name, description: name, parameters: {} })),
    },
  };
  apply(ctx);
  const executed = [];
  const executor = withLateTools(ctx, { describe: (visible) => ({ schemas: visible }), execute: (input) => executed.push(input.toolSet) });
  const agent = { session: { id: "s1", surface: { contentGeneration: 0 } }, model: { current: () => ({ provider: "p", model: "m" }) } };
  /** Send a request of the prepared step: the tools it carries. */
  const request = async (assembly, compact = () => {}) => {
    await listeners["agent/request"][0]({ agent }, async () => compact());
    systemPrompt.refreshContext(assembly, { session: agent.session });
    return assembly.tools.map((tool) => tool.name);
  };
  const compact = () => {
    agent.session.surface.contentGeneration += 1;
    ctx.offered = ["read", "knowledge_search"];
  };
  const endStep = () => listeners["session/event"][0](agent.session, { type: "step/end" });
  return { ctx, agent, executor, executed, sets, request, compact, endStep, refresh, dispose: () => disposers.forEach((off) => off()) };
}

const step = () => ({ tools: [{ name: "read" }] });

test("a request after a compaction carries the tools offered now, and its calls are looked up in them until the step ends", async () => {
  const run = runtime();
  assert.deepEqual(await run.request(step()), ["read"]);
  run.endStep();
  const own = { own: true };
  assert.deepEqual(await run.request(step(), run.compact), ["knowledge_search", "read"], "a compaction inside the hook is seen");
  run.executor.execute({ agent: run.agent, toolSet: own });
  assert.deepEqual(run.executed[0].names, ["read", "knowledge_search"]);
  run.endStep();
  assert.ok(run.sets.every((set) => set.disposed));
  run.executor.execute({ agent: run.agent, toolSet: own });
  assert.equal(run.executed[1], own);
});

test("a request whose conversation was not rewritten since the one before keeps the step's own tools", async () => {
  const run = runtime();
  await run.request(step());
  run.endStep();
  run.ctx.offered = ["read", "write"];
  assert.deepEqual(await run.request(step()), ["read"]);
  assert.equal(run.sets.length, 1);
});

test("unloading gives the prompt registry its own method back", () => {
  const run = runtime();
  assert.notEqual(run.ctx.systemPrompt.refreshContext, run.refresh);
  run.dispose();
  assert.equal(run.ctx.systemPrompt.refreshContext, run.refresh);
});
